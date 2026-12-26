-- Staff Attendance & Leave Management (additive, org-scoped)
-- Safe to re-run where possible.

create table if not exists public.attendance_settings (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  workday_start time not null default '09:30',
  workday_end time not null default '18:00',
  grace_minutes integer not null default 15 check (grace_minutes between 0 and 240),
  half_day_hours numeric(4,2) not null default 4.00 check (half_day_hours >= 0 and half_day_hours <= 24),
  full_day_hours numeric(4,2) not null default 8.00 check (full_day_hours >= 0 and full_day_hours <= 24),
  auto_absent_enabled boolean not null default true,
  ip_allowlist text[] not null default '{}',
  location_required boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.shifts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  start_time time not null,
  end_time time not null,
  break_minutes integer not null default 0 check (break_minutes between 0 and 600),
  weekly_offs integer[] not null default '{0}' check (array_length(weekly_offs, 1) is null or array_length(weekly_offs, 1) <= 7),
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint shifts_org_name_unique unique (organization_id, name)
);

create table if not exists public.shift_assignments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  shift_id uuid not null references public.shifts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  effective_from date not null default current_date,
  effective_to date,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint shift_assignments_range_check check (effective_to is null or effective_to >= effective_from)
);
create index if not exists shift_assignments_org_user_idx on public.shift_assignments (organization_id, user_id, effective_from desc);

create table if not exists public.organization_holidays (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  holiday_date date not null,
  name text not null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint organization_holidays_org_date_unique unique (organization_id, holiday_date)
);

create table if not exists public.attendance_days (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  attendance_date date not null,
  status text not null default 'present' check (status in ('present','absent','half_day','late','on_leave')),
  first_check_in_at timestamptz,
  last_check_out_at timestamptz,
  work_minutes integer not null default 0 check (work_minutes >= 0),
  break_minutes integer not null default 0 check (break_minutes >= 0),
  late_minutes integer not null default 0 check (late_minutes >= 0),
  is_late boolean not null default false,
  is_early_departure boolean not null default false,
  notes text,
  source text not null default 'web' check (source in ('web','manual','system')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint attendance_days_org_user_date_unique unique (organization_id, user_id, attendance_date)
);
create index if not exists attendance_days_org_date_idx on public.attendance_days (organization_id, attendance_date desc);
create index if not exists attendance_days_org_user_date_idx on public.attendance_days (organization_id, user_id, attendance_date desc);

create table if not exists public.attendance_sessions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  attendance_day_id uuid not null references public.attendance_days(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  check_in_at timestamptz not null default now(),
  check_out_at timestamptz,
  check_in_ip text,
  check_out_ip text,
  check_in_location jsonb,
  check_out_location jsonb,
  break_minutes integer not null default 0 check (break_minutes >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint attendance_sessions_checkout_check check (check_out_at is null or check_out_at >= check_in_at)
);
create index if not exists attendance_sessions_org_user_idx on public.attendance_sessions (organization_id, user_id, check_in_at desc);
create index if not exists attendance_sessions_day_idx on public.attendance_sessions (attendance_day_id);

create table if not exists public.leave_types (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  code text not null check (code in ('casual','sick','unpaid','other')),
  annual_quota numeric(6,2) not null default 0 check (annual_quota >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint leave_types_org_code_unique unique (organization_id, code)
);

create table if not exists public.leave_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  leave_type_id uuid not null references public.leave_types(id) on delete restrict,
  start_date date not null,
  end_date date not null,
  reason text not null,
  attachment_url text,
  status text not null default 'pending' check (status in ('pending','approved','rejected','cancelled')),
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  review_comment text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint leave_requests_range_check check (end_date >= start_date)
);
create index if not exists leave_requests_org_user_idx on public.leave_requests (organization_id, user_id, start_date desc);
create index if not exists leave_requests_org_status_idx on public.leave_requests (organization_id, status, start_date desc);

create table if not exists public.leave_balances (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  leave_type_id uuid not null references public.leave_types(id) on delete cascade,
  year integer not null check (year between 2000 and 2100),
  allocated numeric(6,2) not null default 0 check (allocated >= 0),
  used numeric(6,2) not null default 0 check (used >= 0),
  updated_at timestamptz not null default now(),
  constraint leave_balances_unique unique (organization_id, user_id, leave_type_id, year)
);

-- updated_at triggers
do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'attendance_settings_set_updated_at') then
    create trigger attendance_settings_set_updated_at before update on public.attendance_settings
      for each row execute function public.set_updated_at();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'shifts_set_updated_at') then
    create trigger shifts_set_updated_at before update on public.shifts
      for each row execute function public.set_updated_at();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'attendance_days_set_updated_at') then
    create trigger attendance_days_set_updated_at before update on public.attendance_days
      for each row execute function public.set_updated_at();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'attendance_sessions_set_updated_at') then
    create trigger attendance_sessions_set_updated_at before update on public.attendance_sessions
      for each row execute function public.set_updated_at();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'leave_requests_set_updated_at') then
    create trigger leave_requests_set_updated_at before update on public.leave_requests
      for each row execute function public.set_updated_at();
  end if;
end $$;

-- RLS
alter table public.attendance_settings enable row level security;
alter table public.shifts enable row level security;
alter table public.shift_assignments enable row level security;
alter table public.organization_holidays enable row level security;
alter table public.attendance_days enable row level security;
alter table public.attendance_sessions enable row level security;
alter table public.leave_types enable row level security;
alter table public.leave_requests enable row level security;
alter table public.leave_balances enable row level security;

-- Settings/masters: members read, admins manage
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='attendance_settings' AND policyname='attendance_settings_select') THEN
    CREATE POLICY attendance_settings_select ON public.attendance_settings FOR SELECT TO authenticated
      USING (organization_id = ANY(public.current_user_organizations()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='attendance_settings' AND policyname='attendance_settings_manage') THEN
    CREATE POLICY attendance_settings_manage ON public.attendance_settings FOR ALL TO authenticated
      USING (public.user_is_org_admin(organization_id)) WITH CHECK (public.user_is_org_admin(organization_id));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='shifts' AND policyname='shifts_select') THEN
    CREATE POLICY shifts_select ON public.shifts FOR SELECT TO authenticated USING (organization_id = ANY(public.current_user_organizations()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='shifts' AND policyname='shifts_manage') THEN
    CREATE POLICY shifts_manage ON public.shifts FOR ALL TO authenticated USING (public.user_is_org_admin(organization_id)) WITH CHECK (public.user_is_org_admin(organization_id));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='shift_assignments' AND policyname='shift_assignments_select') THEN
    CREATE POLICY shift_assignments_select ON public.shift_assignments FOR SELECT TO authenticated USING (organization_id = ANY(public.current_user_organizations()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='shift_assignments' AND policyname='shift_assignments_manage') THEN
    CREATE POLICY shift_assignments_manage ON public.shift_assignments FOR ALL TO authenticated USING (public.user_is_org_admin(organization_id)) WITH CHECK (public.user_is_org_admin(organization_id));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='organization_holidays' AND policyname='organization_holidays_select') THEN
    CREATE POLICY organization_holidays_select ON public.organization_holidays FOR SELECT TO authenticated USING (organization_id = ANY(public.current_user_organizations()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='organization_holidays' AND policyname='organization_holidays_manage') THEN
    CREATE POLICY organization_holidays_manage ON public.organization_holidays FOR ALL TO authenticated USING (public.user_is_org_admin(organization_id)) WITH CHECK (public.user_is_org_admin(organization_id));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='leave_types' AND policyname='leave_types_select') THEN
    CREATE POLICY leave_types_select ON public.leave_types FOR SELECT TO authenticated USING (organization_id = ANY(public.current_user_organizations()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='leave_types' AND policyname='leave_types_manage') THEN
    CREATE POLICY leave_types_manage ON public.leave_types FOR ALL TO authenticated USING (public.user_is_org_admin(organization_id)) WITH CHECK (public.user_is_org_admin(organization_id));
  END IF;
END $$;

-- Attendance: members manage own, admins manage org
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='attendance_days' AND policyname='attendance_days_select') THEN
    CREATE POLICY attendance_days_select ON public.attendance_days FOR SELECT TO authenticated
      USING (organization_id = ANY(public.current_user_organizations()) AND (user_id = auth.uid() OR public.user_is_org_admin(organization_id)));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='attendance_days' AND policyname='attendance_days_insert') THEN
    CREATE POLICY attendance_days_insert ON public.attendance_days FOR INSERT TO authenticated
      WITH CHECK (organization_id = ANY(public.current_user_organizations()) AND (user_id = auth.uid() OR public.user_is_org_admin(organization_id)));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='attendance_days' AND policyname='attendance_days_update') THEN
    CREATE POLICY attendance_days_update ON public.attendance_days FOR UPDATE TO authenticated
      USING (organization_id = ANY(public.current_user_organizations()) AND (user_id = auth.uid() OR public.user_is_org_admin(organization_id)))
      WITH CHECK (organization_id = ANY(public.current_user_organizations()) AND (user_id = auth.uid() OR public.user_is_org_admin(organization_id)));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='attendance_sessions' AND policyname='attendance_sessions_select') THEN
    CREATE POLICY attendance_sessions_select ON public.attendance_sessions FOR SELECT TO authenticated
      USING (organization_id = ANY(public.current_user_organizations()) AND (user_id = auth.uid() OR public.user_is_org_admin(organization_id)));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='attendance_sessions' AND policyname='attendance_sessions_insert') THEN
    CREATE POLICY attendance_sessions_insert ON public.attendance_sessions FOR INSERT TO authenticated
      WITH CHECK (organization_id = ANY(public.current_user_organizations()) AND (user_id = auth.uid() OR public.user_is_org_admin(organization_id)));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='attendance_sessions' AND policyname='attendance_sessions_update') THEN
    CREATE POLICY attendance_sessions_update ON public.attendance_sessions FOR UPDATE TO authenticated
      USING (organization_id = ANY(public.current_user_organizations()) AND (user_id = auth.uid() OR public.user_is_org_admin(organization_id)))
      WITH CHECK (organization_id = ANY(public.current_user_organizations()) AND (user_id = auth.uid() OR public.user_is_org_admin(organization_id)));
  END IF;
END $$;

-- Leaves: members manage own requests, admins review/org-wide
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='leave_requests' AND policyname='leave_requests_select') THEN
    CREATE POLICY leave_requests_select ON public.leave_requests FOR SELECT TO authenticated
      USING (organization_id = ANY(public.current_user_organizations()) AND (user_id = auth.uid() OR public.user_is_org_admin(organization_id)));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='leave_requests' AND policyname='leave_requests_insert') THEN
    CREATE POLICY leave_requests_insert ON public.leave_requests FOR INSERT TO authenticated
      WITH CHECK (organization_id = ANY(public.current_user_organizations()) AND user_id = auth.uid());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='leave_requests' AND policyname='leave_requests_update') THEN
    CREATE POLICY leave_requests_update ON public.leave_requests FOR UPDATE TO authenticated
      USING (organization_id = ANY(public.current_user_organizations()) AND (user_id = auth.uid() OR public.user_is_org_admin(organization_id)))
      WITH CHECK (organization_id = ANY(public.current_user_organizations()) AND (user_id = auth.uid() OR public.user_is_org_admin(organization_id)));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='leave_balances' AND policyname='leave_balances_select') THEN
    CREATE POLICY leave_balances_select ON public.leave_balances FOR SELECT TO authenticated
      USING (organization_id = ANY(public.current_user_organizations()) AND (user_id = auth.uid() OR public.user_is_org_admin(organization_id)));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='leave_balances' AND policyname='leave_balances_manage') THEN
    CREATE POLICY leave_balances_manage ON public.leave_balances FOR ALL TO authenticated
      USING (public.user_is_org_admin(organization_id)) WITH CHECK (public.user_is_org_admin(organization_id));
  END IF;
END $$;

-- Grants (RLS still applies)
grant select, insert, update, delete on public.attendance_settings to authenticated, service_role;
grant select, insert, update, delete on public.shifts to authenticated, service_role;
grant select, insert, update, delete on public.shift_assignments to authenticated, service_role;
grant select, insert, update, delete on public.organization_holidays to authenticated, service_role;
grant select, insert, update, delete on public.attendance_days to authenticated, service_role;
grant select, insert, update, delete on public.attendance_sessions to authenticated, service_role;
grant select, insert, update, delete on public.leave_types to authenticated, service_role;
grant select, insert, update, delete on public.leave_requests to authenticated, service_role;
grant select, insert, update, delete on public.leave_balances to authenticated, service_role;

-- Seed default leave types per org (idempotent)
insert into public.leave_types (organization_id, name, code, annual_quota)
select o.id, v.name, v.code, v.quota
from public.organizations o
cross join (values ('Casual Leave','casual',12.00), ('Sick Leave','sick',10.00), ('Unpaid Leave','unpaid',0.00), ('Other Leave','other',0.00)) as v(name,code,quota)
on conflict (organization_id, code) do nothing;

insert into public.attendance_settings (organization_id)
select id from public.organizations
on conflict (organization_id) do nothing;
