-- Student portal (additive, integrated with existing CRM)

create table if not exists public.student_portal_accounts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  auth_user_id uuid not null references auth.users(id) on delete cascade,
  email text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (student_id),
  unique (auth_user_id)
);
create index if not exists student_portal_accounts_org_idx on public.student_portal_accounts (organization_id, auth_user_id);

create table if not exists public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  created_by_auth_user_id uuid references auth.users(id) on delete set null,
  category text not null default 'General',
  priority text not null default 'Medium' check (priority in ('Low','Medium','High','Urgent')),
  subject text not null,
  description text,
  status text not null default 'open' check (status in ('open','in_progress','resolved','closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists support_tickets_student_idx on public.support_tickets (organization_id, student_id, created_at desc);

create table if not exists public.support_ticket_messages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  ticket_id uuid not null references public.support_tickets(id) on delete cascade,
  sender_type text not null check (sender_type in ('student','staff')),
  sender_auth_user_id uuid references auth.users(id) on delete set null,
  message text not null,
  attachment_url text,
  created_at timestamptz not null default now()
);

create table if not exists public.meeting_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  meeting_id uuid references public.meetings(id) on delete set null,
  request_type text not null check (request_type in ('reschedule','cancel')),
  requested_start_at timestamptz,
  requested_end_at timestamptz,
  note text,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  created_at timestamptz not null default now()
);

alter table public.student_portal_accounts enable row level security;
alter table public.support_tickets enable row level security;
alter table public.support_ticket_messages enable row level security;
alter table public.meeting_requests enable row level security;

-- Student can read own portal account
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='student_portal_accounts' AND policyname='student_portal_accounts_self_select') THEN
    CREATE POLICY student_portal_accounts_self_select ON public.student_portal_accounts FOR SELECT TO authenticated
      USING (auth_user_id = auth.uid());
  END IF;
END $$;

-- Support tickets: student owns their tickets; org staff can read/manage
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='support_tickets' AND policyname='support_tickets_student_select') THEN
    CREATE POLICY support_tickets_student_select ON public.support_tickets FOR SELECT TO authenticated
      USING (exists (select 1 from public.student_portal_accounts spa where spa.student_id = support_tickets.student_id and spa.auth_user_id = auth.uid() and spa.is_active=true)
        OR organization_id = any(public.current_user_organizations()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='support_tickets' AND policyname='support_tickets_student_insert') THEN
    CREATE POLICY support_tickets_student_insert ON public.support_tickets FOR INSERT TO authenticated
      WITH CHECK (exists (select 1 from public.student_portal_accounts spa where spa.student_id = support_tickets.student_id and spa.auth_user_id = auth.uid() and spa.organization_id = support_tickets.organization_id and spa.is_active=true));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='support_tickets' AND policyname='support_tickets_staff_update') THEN
    CREATE POLICY support_tickets_staff_update ON public.support_tickets FOR UPDATE TO authenticated
      USING (organization_id = any(public.current_user_organizations()));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='support_ticket_messages' AND policyname='support_ticket_messages_select') THEN
    CREATE POLICY support_ticket_messages_select ON public.support_ticket_messages FOR SELECT TO authenticated
      USING (exists (select 1 from public.support_tickets t join public.student_portal_accounts spa on spa.student_id=t.student_id and spa.auth_user_id=auth.uid() where t.id=support_ticket_messages.ticket_id)
        OR organization_id = any(public.current_user_organizations()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='support_ticket_messages' AND policyname='support_ticket_messages_insert') THEN
    CREATE POLICY support_ticket_messages_insert ON public.support_ticket_messages FOR INSERT TO authenticated
      WITH CHECK (organization_id = any(public.current_user_organizations()) OR exists (select 1 from public.support_tickets t join public.student_portal_accounts spa on spa.student_id=t.student_id and spa.auth_user_id=auth.uid() where t.id=support_ticket_messages.ticket_id));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='meeting_requests' AND policyname='meeting_requests_select') THEN
    CREATE POLICY meeting_requests_select ON public.meeting_requests FOR SELECT TO authenticated
      USING (exists (select 1 from public.student_portal_accounts spa where spa.student_id = meeting_requests.student_id and spa.auth_user_id = auth.uid())
        OR organization_id = any(public.current_user_organizations()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='meeting_requests' AND policyname='meeting_requests_insert') THEN
    CREATE POLICY meeting_requests_insert ON public.meeting_requests FOR INSERT TO authenticated
      WITH CHECK (exists (select 1 from public.student_portal_accounts spa where spa.student_id = meeting_requests.student_id and spa.auth_user_id = auth.uid() and spa.organization_id = meeting_requests.organization_id));
  END IF;
END $$;

grant select on public.student_portal_accounts to authenticated, service_role;
grant insert, update, delete on public.student_portal_accounts to service_role;
grant select, insert, update on public.support_tickets to authenticated, service_role;
grant select, insert on public.support_ticket_messages to authenticated, service_role;
grant select, insert on public.meeting_requests to authenticated, service_role;
