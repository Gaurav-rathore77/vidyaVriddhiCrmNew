-- Vidyavriddhi CRM — scheduled automation
-- Run this once in the Supabase SQL Editor after schema.sql and the
-- multi-tenant migration.
--
-- What it does (daily, even when nobody has the CRM open):
--   1. Scores active leads and escalates priority when intent is high.
--   2. Marks pending fees past their due date as Overdue.
--   3. Escalates follow-ups that are more than two days overdue.
--   4. Creates first-contact, hot-lead, and stale-lead re-engagement tasks.
--   5. Creates fee reminders for outstanding fees due within three days.
--   6. Creates verification tasks for documents pending for more than two days.
--   7. Creates check-in tasks for applications that have not moved for 14 days.
--   8. Keeps each lead's next_follow_up_date aligned with its earliest open task.
--
-- Safe to re-run: the job is replaced instead of duplicated, and every insert
-- is skipped when the same open follow-up already exists.

create extension if not exists pg_cron;

alter table public.leads add column if not exists lead_score integer
  check (lead_score is null or lead_score between 0 and 100);

-- The return columns changed in this release; PostgreSQL cannot replace a
-- function with a different result type, so recreate it cleanly.
drop function if exists public.run_crm_automations();

create or replace function public.run_crm_automations()
returns table (
  overdue_payments integer,
  lead_tasks integer,
  payment_tasks integer,
  document_tasks integer,
  application_tasks integer,
  reengagement_tasks integer,
  escalated_tasks integer,
  scored_leads integer,
  synced_lead_dates integer
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_overdue integer := 0;
  v_leads integer := 0;
  v_payments integer := 0;
  v_documents integer := 0;
  v_applications integer := 0;
  v_reengagement integer := 0;
  v_escalated integer := 0;
  v_scored integer := 0;
  v_synced integer := 0;
begin
  -- 1. Lead scoring (never downgrades a manually chosen higher priority).
  with scored as (
    select
      l.id,
      least(100,
        5
        + case l.source
            when 'Referral' then 25
            when 'Walk-in' then 20
            when 'Website' then 15
            when 'Google' then 12
            when 'Instagram' then 10
            when 'Facebook' then 8
            else 5
          end
        + case
            when l.budget is null or l.budget <= 0 then 0
            when l.budget >= 1500000 then 25
            when l.budget >= 1000000 then 20
            when l.budget >= 700000 then 15
            when l.budget >= 500000 then 10
            else 5
          end
        + case when l.email is not null and btrim(l.email) <> '' then 10 else 0 end
        + case when l.preferred_destination is not null and btrim(l.preferred_destination) <> '' then 10 else 0 end
        + case when l.next_follow_up_date is not null then 5 else 0 end
      )::integer as score
    from public.leads l
    where l.status not in ('Admitted', 'Payment complete')
  )
  update public.leads l
     set lead_score = scored.score,
         updated_at = now()
    from scored
   where l.id = scored.id
     and l.lead_score is distinct from scored.score;
  get diagnostics v_scored = row_count;

  update public.leads
     set priority = case
       when lead_score >= 70 then 'Hot'
       when lead_score >= 45 and priority = 'Cold' then 'Warm'
       else priority
     end,
         updated_at = now()
   where status not in ('Admitted', 'Payment complete')
     and lead_score is not null
     and (
       (lead_score >= 70 and priority <> 'Hot')
       or (lead_score >= 45 and lead_score < 70 and priority = 'Cold')
     );

  -- 2. Overdue fees.
  update public.payments
     set status = 'Overdue',
         updated_at = now()
   where status in ('Pending', 'Partially paid')
     and due_date is not null
     and due_date < current_date;
  get diagnostics v_overdue = row_count;

  -- 3. Escalate follow-ups that are more than two days overdue.
  update public.follow_ups
     set priority = 'High',
         updated_at = now()
   where status = 'Open'
     and priority <> 'High'
     and due_at < now() - interval '2 days';
  get diagnostics v_escalated = row_count;

  -- 4a. Hot-lead callbacks and untouched new leads.
  insert into public.follow_ups (
    user_id, organization_id, title, contact_name, channel, due_at, priority, status, notes
  )
  select
    l.user_id,
    l.organization_id,
    case
      when l.priority = 'Hot' then 'Call hot lead · ' || l.full_name
      else 'First contact · ' || l.full_name
    end,
    l.full_name,
    'Call',
    now() + interval '1 day',
    case when l.priority = 'Hot' then 'High' else 'Medium' end,
    'Open',
    'Auto-created by scheduled CRM automation. Drip step 1/4.'
  from public.leads l
  where l.status not in ('Admitted', 'Payment complete')
    and (
      (l.priority = 'Hot' and (l.next_follow_up_date is null or l.next_follow_up_date <= current_date))
      or (l.status = 'New' and l.created_at < now() - interval '1 day')
    )
    and not exists (
      select 1
      from public.follow_ups f
      where f.organization_id = l.organization_id
        and f.contact_name = l.full_name
        and (
          f.status in ('Open', 'Snoozed')
          or (
            f.title = case
              when l.priority = 'Hot' then 'Call hot lead · ' || l.full_name
              else 'First contact · ' || l.full_name
            end
            and f.updated_at > now() - interval '2 days'
          )
        )
    );
  get diagnostics v_leads = row_count;

  -- 4b. Re-engage early-stage leads that have been quiet for a week.
  insert into public.follow_ups (
    user_id, organization_id, title, contact_name, channel, due_at, priority, status, notes
  )
  select
    l.user_id,
    l.organization_id,
    'Re-engagement · ' || l.full_name,
    l.full_name,
    'WhatsApp',
    now() + interval '1 day',
    case when touchinfo.touch_at < now() - interval '21 days' then 'High' else 'Medium' end,
    'Open',
    'Auto-created by scheduled CRM automation because this lead has gone quiet.'
  from public.leads l
  cross join lateral (
    select greatest(
      l.updated_at,
      coalesce(
        (select max(a.created_at)
           from public.activities a
          where a.organization_id = l.organization_id
            and a.student_name = l.full_name),
        l.updated_at
      )
    ) as touch_at
  ) touchinfo
  where l.status in ('New', 'Contacted', 'Interested')
    and touchinfo.touch_at < now() - interval '7 days'
    and not exists (
      select 1
      from public.follow_ups f
      where f.organization_id = l.organization_id
        and f.contact_name = l.full_name
        and (
          f.status in ('Open', 'Snoozed')
          or (
            f.title = 'Re-engagement · ' || l.full_name
            and f.updated_at > now() - interval '7 days'
          )
        )
    );
  get diagnostics v_reengagement = row_count;

  -- 5. Fee reminders.
  insert into public.follow_ups (
    user_id, organization_id, title, contact_name, channel, due_at, priority, status, notes
  )
  select
    p.user_id,
    p.organization_id,
    'Payment reminder · ' || p.student_name || ' · ' || p.fee_type || ' · ' || p.due_date,
    p.student_name,
    'Call',
    now() + interval '1 day',
    case when p.status = 'Overdue' or p.due_date < current_date then 'High' else 'Medium' end,
    'Open',
    'Auto-created by scheduled CRM automation.'
  from public.payments p
  where p.status in ('Pending', 'Partially paid', 'Overdue')
    and p.due_date is not null
    and p.due_date <= current_date + 3
    and not exists (
      select 1
      from public.follow_ups f
      where f.organization_id = p.organization_id
        and f.title = 'Payment reminder · ' || p.student_name || ' · ' || p.fee_type || ' · ' || p.due_date
        and (
          f.status in ('Open', 'Snoozed')
          or f.updated_at > now() - interval '2 days'
        )
    );
  get diagnostics v_payments = row_count;

  -- 6. Pending document verification.
  insert into public.follow_ups (
    user_id, organization_id, title, contact_name, channel, due_at, priority, status, notes
  )
  select
    d.user_id,
    d.organization_id,
    'Verify document · ' || d.student_name || ' · ' || d.document_type,
    d.student_name,
    'WhatsApp',
    now() + interval '1 day',
    'Medium',
    'Open',
    'Auto-created by scheduled CRM automation.'
  from public.documents d
  where d.verification_status = 'Pending'
    and d.created_at < now() - interval '2 days'
    and not exists (
      select 1
      from public.follow_ups f
      where f.organization_id = d.organization_id
        and f.title = 'Verify document · ' || d.student_name || ' · ' || d.document_type
        and (
          f.status in ('Open', 'Snoozed')
          or f.updated_at > now() - interval '2 days'
        )
    );
  get diagnostics v_documents = row_count;

  -- 7. Stalled applications.
  insert into public.follow_ups (
    user_id, organization_id, title, contact_name, channel, due_at, priority, status, notes
  )
  select
    a.user_id,
    a.organization_id,
    'Application check-in · ' || a.student_name,
    a.student_name,
    'Call',
    now() + interval '1 day',
    'Medium',
    'Open',
    'Auto-created by scheduled CRM automation.'
  from public.applications a
  where a.status not in ('Admitted', 'Rejected')
    and a.last_updated < current_date - 14
    and not exists (
      select 1
      from public.follow_ups f
      where f.organization_id = a.organization_id
        and f.title = 'Application check-in · ' || a.student_name
        and (
          f.status in ('Open', 'Snoozed')
          or f.updated_at > now() - interval '7 days'
        )
    );
  get diagnostics v_applications = row_count;

  -- 8. Keep each lead's next follow-up date aligned with its earliest open task.
  with next_due as (
    select
      f.organization_id,
      f.contact_name,
      min(f.due_at)::date as due_date
    from public.follow_ups f
    where f.status in ('Open', 'Snoozed')
    group by f.organization_id, f.contact_name
  )
  update public.leads l
     set next_follow_up_date = next_due.due_date,
         updated_at = now()
    from next_due
   where l.organization_id = next_due.organization_id
     and l.full_name = next_due.contact_name
     and l.next_follow_up_date is distinct from next_due.due_date;
  get diagnostics v_synced = row_count;

  return query select
    v_overdue,
    v_leads,
    v_payments,
    v_documents,
    v_applications,
    v_reengagement,
    v_escalated,
    v_scored,
    v_synced;
end;
$$;

revoke all on function public.run_crm_automations() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'vidyavriddhi-crm-automations') then
    perform cron.unschedule('vidyavriddhi-crm-automations');
  end if;
end;
$$;

select cron.schedule(
  'vidyavriddhi-crm-automations',
  '15 1 * * *',
  $$select public.run_crm_automations();$$
);
