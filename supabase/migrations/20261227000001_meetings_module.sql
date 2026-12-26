-- Meetings / Appointments module (additive, org-scoped)

create table if not exists public.meetings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  title text not null,
  description text,
  meeting_date date not null,
  start_at timestamptz not null,
  end_at timestamptz not null,
  meeting_type text not null default 'Counseling',
  host_user_id uuid references auth.users(id) on delete set null, -- counselor/owner
  lead_id uuid references public.leads(id) on delete set null,
  student_id uuid references public.students(id) on delete set null,
  mode text not null default 'Call' check (mode in ('Call','WhatsApp','Office','Google Meet','Video','Other')),
  location text,
  meeting_url text,
  attachment_url text,
  status text not null default 'scheduled' check (status in ('scheduled','completed','no_show','cancelled','rescheduled')),
  outcome text,
  summary text,
  discussion_notes text,
  next_action text,
  follow_up_date date,
  reminder_minutes integer not null default 30 check (reminder_minutes >= 0),
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint meetings_time_check check (end_at > start_at)
);
create index if not exists meetings_org_start_idx on public.meetings (organization_id, start_at);
create index if not exists meetings_org_host_idx on public.meetings (organization_id, host_user_id, start_at);
create index if not exists meetings_org_status_idx on public.meetings (organization_id, status, start_at);

create table if not exists public.meeting_participants (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  meeting_id uuid not null references public.meetings(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  name text,
  email text,
  phone text,
  role text not null default 'participant',
  created_at timestamptz not null default now()
);
create index if not exists meeting_participants_meeting_idx on public.meeting_participants (meeting_id);

create table if not exists public.counselor_availability (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  weekday integer not null check (weekday between 0 and 6), -- 0=Sun
  start_time time not null,
  end_time time not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint counselor_availability_time_check check (end_time > start_time)
);
create index if not exists counselor_availability_org_user_idx on public.counselor_availability (organization_id, user_id, weekday);

create table if not exists public.meeting_booking_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  host_user_id uuid not null references auth.users(id) on delete cascade,
  lead_id uuid references public.leads(id) on delete set null,
  student_id uuid references public.students(id) on delete set null,
  requested_start_at timestamptz not null,
  requested_end_at timestamptz not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected','cancelled')),
  note text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint meeting_booking_requests_time_check check (requested_end_at > requested_start_at)
);

do $$ begin
  if not exists (select 1 from pg_trigger where tgname='meetings_set_updated_at') then
    create trigger meetings_set_updated_at before update on public.meetings for each row execute function public.set_updated_at();
  end if;
end $$;

alter table public.meetings enable row level security;
alter table public.meeting_participants enable row level security;
alter table public.counselor_availability enable row level security;
alter table public.meeting_booking_requests enable row level security;

do $$ begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='meetings' and policyname='meetings_select') then
    create policy meetings_select on public.meetings for select to authenticated
      using (organization_id = any(public.current_user_organizations()) and (host_user_id = auth.uid() or created_by = auth.uid() or public.user_is_org_admin(organization_id)));
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='meetings' and policyname='meetings_insert') then
    create policy meetings_insert on public.meetings for insert to authenticated
      with check (organization_id = any(public.current_user_organizations()) and created_by = auth.uid());
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='meetings' and policyname='meetings_update') then
    create policy meetings_update on public.meetings for update to authenticated
      using (organization_id = any(public.current_user_organizations()) and (host_user_id = auth.uid() or created_by = auth.uid() or public.user_is_org_admin(organization_id)))
      with check (organization_id = any(public.current_user_organizations()) and (host_user_id = auth.uid() or created_by = auth.uid() or public.user_is_org_admin(organization_id)));
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='meetings' and policyname='meetings_delete') then
    create policy meetings_delete on public.meetings for delete to authenticated
      using (organization_id = any(public.current_user_organizations()) and (created_by = auth.uid() or public.user_is_org_admin(organization_id)));
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='meeting_participants' and policyname='meeting_participants_select') then
    create policy meeting_participants_select on public.meeting_participants for select to authenticated using (organization_id = any(public.current_user_organizations()));
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='meeting_participants' and policyname='meeting_participants_insert') then
    create policy meeting_participants_insert on public.meeting_participants for insert to authenticated with check (organization_id = any(public.current_user_organizations()));
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='meeting_participants' and policyname='meeting_participants_delete') then
    create policy meeting_participants_delete on public.meeting_participants for delete to authenticated using (organization_id = any(public.current_user_organizations()));
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='counselor_availability' and policyname='counselor_availability_select') then
    create policy counselor_availability_select on public.counselor_availability for select to authenticated using (organization_id = any(public.current_user_organizations()));
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='counselor_availability' and policyname='counselor_availability_manage') then
    create policy counselor_availability_manage on public.counselor_availability for all to authenticated
      using (public.user_is_org_admin(organization_id) or user_id = auth.uid()) with check (public.user_is_org_admin(organization_id) or user_id = auth.uid());
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='meeting_booking_requests' and policyname='meeting_booking_requests_select') then
    create policy meeting_booking_requests_select on public.meeting_booking_requests for select to authenticated
      using (organization_id = any(public.current_user_organizations()) and (created_by = auth.uid() or host_user_id = auth.uid() or public.user_is_org_admin(organization_id)));
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='meeting_booking_requests' and policyname='meeting_booking_requests_insert') then
    create policy meeting_booking_requests_insert on public.meeting_booking_requests for insert to authenticated
      with check (organization_id = any(public.current_user_organizations()) and created_by = auth.uid());
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='meeting_booking_requests' and policyname='meeting_booking_requests_update') then
    create policy meeting_booking_requests_update on public.meeting_booking_requests for update to authenticated
      using (organization_id = any(public.current_user_organizations()) and (host_user_id = auth.uid() or public.user_is_org_admin(organization_id)));
  end if;
end $$;

grant select, insert, update, delete on public.meetings to authenticated, service_role;
grant select, insert, update, delete on public.meeting_participants to authenticated, service_role;
grant select, insert, update, delete on public.counselor_availability to authenticated, service_role;
grant select, insert, update, delete on public.meeting_booking_requests to authenticated, service_role;
