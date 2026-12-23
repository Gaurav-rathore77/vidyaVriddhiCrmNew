-- ============================================================================
-- WhatsApp Team Inbox audit log
-- ----------------------------------------------------------------------------
-- Additive migration. Records assignment and status changes at the database
-- layer so API changes cannot bypass the audit trail.
-- ============================================================================

create table if not exists public.whatsapp_conversation_audit (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  conversation_id uuid not null,
  actor_user_id uuid references auth.users(id) on delete set null,
  action text not null check (
    action in ('assigned', 'reassigned', 'unassigned', 'closed', 'reopened', 'status_changed')
  ),
  old_assigned_user_id uuid references auth.users(id) on delete set null,
  new_assigned_user_id uuid references auth.users(id) on delete set null,
  old_status text,
  new_status text,
  created_at timestamptz not null default now(),
  constraint whatsapp_conversation_audit_conversation_fk
    foreign key (organization_id, conversation_id)
    references public.whatsapp_conversations (organization_id, id)
    on delete cascade
);

create index if not exists whatsapp_conversation_audit_org_conversation_idx
  on public.whatsapp_conversation_audit (organization_id, conversation_id, created_at desc);
create index if not exists whatsapp_conversation_audit_org_actor_idx
  on public.whatsapp_conversation_audit (organization_id, actor_user_id, created_at desc);

create or replace function public.audit_whatsapp_conversation_changes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
begin
  if new.assigned_user_id is distinct from old.assigned_user_id then
    insert into public.whatsapp_conversation_audit (
      organization_id, conversation_id, actor_user_id, action,
      old_assigned_user_id, new_assigned_user_id
    ) values (
      new.organization_id,
      new.id,
      actor,
      case
        when old.assigned_user_id is null then 'assigned'
        when new.assigned_user_id is null then 'unassigned'
        else 'reassigned'
      end,
      old.assigned_user_id,
      new.assigned_user_id
    );
  end if;

  if new.status is distinct from old.status then
    insert into public.whatsapp_conversation_audit (
      organization_id, conversation_id, actor_user_id, action,
      old_status, new_status
    ) values (
      new.organization_id,
      new.id,
      actor,
      case
        when new.status = 'closed' then 'closed'
        when old.status = 'closed' then 'reopened'
        else 'status_changed'
      end,
      old.status,
      new.status
    );
  end if;

  return new;
end;
$$;
revoke all on function public.audit_whatsapp_conversation_changes() from public;

drop trigger if exists whatsapp_conversations_audit_changes on public.whatsapp_conversations;
create trigger whatsapp_conversations_audit_changes
  after update of assigned_user_id, status
  on public.whatsapp_conversations
  for each row execute function public.audit_whatsapp_conversation_changes();

alter table public.whatsapp_conversation_audit enable row level security;

drop policy if exists "Organization admins read WhatsApp conversation audit" on public.whatsapp_conversation_audit;
create policy "Organization admins read WhatsApp conversation audit"
  on public.whatsapp_conversation_audit for select to authenticated
  using (public.user_is_org_admin(organization_id));

revoke all on public.whatsapp_conversation_audit from anon, authenticated;
grant select on public.whatsapp_conversation_audit to authenticated;
grant all on public.whatsapp_conversation_audit to service_role;

comment on table public.whatsapp_conversation_audit is
  'Tenant-scoped audit of WhatsApp conversation assignment and status changes.';
comment on column public.whatsapp_conversation_audit.actor_user_id is
  'Authenticated CRM user who made the change; null for system/service changes.';

notify pgrst, 'reload schema';
