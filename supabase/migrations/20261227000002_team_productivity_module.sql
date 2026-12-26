-- Team productivity / performance module (additive, org-scoped)

create table if not exists public.staff_work_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  log_date date not null default current_date,
  calls_made integer not null default 0 check (calls_made >= 0),
  leads_contacted integer not null default 0 check (leads_contacted >= 0),
  follow_ups_completed integer not null default 0 check (follow_ups_completed >= 0),
  meetings_conducted integer not null default 0 check (meetings_conducted >= 0),
  documents_verified integer not null default 0 check (documents_verified >= 0),
  applications_processed integer not null default 0 check (applications_processed >= 0),
  admissions_converted integer not null default 0 check (admissions_converted >= 0),
  other_activities text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, user_id, log_date)
);
create index if not exists staff_work_logs_org_date_idx on public.staff_work_logs (organization_id, log_date desc);
create index if not exists staff_work_logs_org_user_idx on public.staff_work_logs (organization_id, user_id, log_date desc);

create table if not exists public.performance_targets (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade, -- null = team target
  period_type text not null default 'monthly' check (period_type in ('daily','monthly')),
  period_start date not null,
  period_end date not null,
  metric text not null check (metric in ('lead_contacts','daily_calls','follow_ups','meetings','applications','admissions','revenue')),
  target_value numeric(12,2) not null default 0 check (target_value >= 0),
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, user_id, period_type, period_start, metric)
);
create index if not exists performance_targets_org_period_idx on public.performance_targets (organization_id, period_start, period_end);

create table if not exists public.approval_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  request_type text not null check (request_type in ('discount','fee_waiver','refund_exception','document_exception','special_admission')),
  title text not null,
  description text,
  amount numeric(12,2),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  requested_by uuid not null references auth.users(id) on delete cascade,
  approver_id uuid references auth.users(id) on delete set null,
  decision_comment text,
  decided_at timestamptz,
  lead_id uuid references public.leads(id) on delete set null,
  student_id uuid references public.students(id) on delete set null,
  application_id uuid references public.applications(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists approval_requests_org_status_idx on public.approval_requests (organization_id, status, created_at desc);

create table if not exists public.approval_actions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  approval_request_id uuid not null references public.approval_requests(id) on delete cascade,
  action text not null,
  actor_id uuid references auth.users(id) on delete set null,
  comment text,
  created_at timestamptz not null default now()
);
create index if not exists approval_actions_request_idx on public.approval_actions (approval_request_id, created_at);

create table if not exists public.internal_comments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  entity_type text not null check (entity_type in ('lead','student','application')),
  entity_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  comment text not null,
  created_at timestamptz not null default now()
);
create index if not exists internal_comments_entity_idx on public.internal_comments (organization_id, entity_type, entity_id, created_at desc);

create table if not exists public.activity_history (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  entity_type text not null,
  entity_id uuid,
  action text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists activity_history_org_idx on public.activity_history (organization_id, created_at desc);
create index if not exists activity_history_entity_idx on public.activity_history (organization_id, entity_type, entity_id, created_at desc);

-- updated_at triggers
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='staff_work_logs_set_updated_at') THEN
    CREATE TRIGGER staff_work_logs_set_updated_at BEFORE UPDATE ON public.staff_work_logs FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='performance_targets_set_updated_at') THEN
    CREATE TRIGGER performance_targets_set_updated_at BEFORE UPDATE ON public.performance_targets FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='approval_requests_set_updated_at') THEN
    CREATE TRIGGER approval_requests_set_updated_at BEFORE UPDATE ON public.approval_requests FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
  END IF;
END $$;

alter table public.staff_work_logs enable row level security;
alter table public.performance_targets enable row level security;
alter table public.approval_requests enable row level security;
alter table public.approval_actions enable row level security;
alter table public.internal_comments enable row level security;
alter table public.activity_history enable row level security;

-- work logs: user sees own; admin sees org; user inserts/updates own only
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='staff_work_logs' AND policyname='staff_work_logs_select') THEN
    CREATE POLICY staff_work_logs_select ON public.staff_work_logs FOR SELECT TO authenticated
      USING (organization_id = any(public.current_user_organizations()) AND (user_id = auth.uid() OR public.user_is_org_admin(organization_id)));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='staff_work_logs' AND policyname='staff_work_logs_insert') THEN
    CREATE POLICY staff_work_logs_insert ON public.staff_work_logs FOR INSERT TO authenticated
      WITH CHECK (organization_id = any(public.current_user_organizations()) AND user_id = auth.uid());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='staff_work_logs' AND policyname='staff_work_logs_update') THEN
    CREATE POLICY staff_work_logs_update ON public.staff_work_logs FOR UPDATE TO authenticated
      USING (organization_id = any(public.current_user_organizations()) AND user_id = auth.uid())
      WITH CHECK (organization_id = any(public.current_user_organizations()) AND user_id = auth.uid());
  END IF;
END $$;

-- targets: admin manages; org members can read
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='performance_targets' AND policyname='performance_targets_select') THEN
    CREATE POLICY performance_targets_select ON public.performance_targets FOR SELECT TO authenticated
      USING (organization_id = any(public.current_user_organizations()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='performance_targets' AND policyname='performance_targets_manage') THEN
    CREATE POLICY performance_targets_manage ON public.performance_targets FOR ALL TO authenticated
      USING (public.user_is_org_admin(organization_id)) WITH CHECK (public.user_is_org_admin(organization_id));
  END IF;
END $$;

-- approvals: requester can create/read own; admins can read/update org
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='approval_requests' AND policyname='approval_requests_select') THEN
    CREATE POLICY approval_requests_select ON public.approval_requests FOR SELECT TO authenticated
      USING (organization_id = any(public.current_user_organizations()) AND (requested_by = auth.uid() OR public.user_is_org_admin(organization_id)));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='approval_requests' AND policyname='approval_requests_insert') THEN
    CREATE POLICY approval_requests_insert ON public.approval_requests FOR INSERT TO authenticated
      WITH CHECK (organization_id = any(public.current_user_organizations()) AND requested_by = auth.uid());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='approval_requests' AND policyname='approval_requests_update') THEN
    CREATE POLICY approval_requests_update ON public.approval_requests FOR UPDATE TO authenticated
      USING (organization_id = any(public.current_user_organizations()) AND public.user_is_org_admin(organization_id))
      WITH CHECK (organization_id = any(public.current_user_organizations()) AND public.user_is_org_admin(organization_id));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='approval_actions' AND policyname='approval_actions_select') THEN
    CREATE POLICY approval_actions_select ON public.approval_actions FOR SELECT TO authenticated USING (organization_id = any(public.current_user_organizations()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='approval_actions' AND policyname='approval_actions_insert') THEN
    CREATE POLICY approval_actions_insert ON public.approval_actions FOR INSERT TO authenticated WITH CHECK (organization_id = any(public.current_user_organizations()));
  END IF;
END $$;

-- internal comments: org members read/create
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='internal_comments' AND policyname='internal_comments_select') THEN
    CREATE POLICY internal_comments_select ON public.internal_comments FOR SELECT TO authenticated USING (organization_id = any(public.current_user_organizations()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='internal_comments' AND policyname='internal_comments_insert') THEN
    CREATE POLICY internal_comments_insert ON public.internal_comments FOR INSERT TO authenticated WITH CHECK (organization_id = any(public.current_user_organizations()) AND user_id = auth.uid());
  END IF;
END $$;

-- activity history: org members read; inserts by authenticated members of org (server logs)
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='activity_history' AND policyname='activity_history_select') THEN
    CREATE POLICY activity_history_select ON public.activity_history FOR SELECT TO authenticated USING (organization_id = any(public.current_user_organizations()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='activity_history' AND policyname='activity_history_insert') THEN
    CREATE POLICY activity_history_insert ON public.activity_history FOR INSERT TO authenticated WITH CHECK (organization_id = any(public.current_user_organizations()));
  END IF;
END $$;

grant select, insert, update, delete on public.staff_work_logs to authenticated, service_role;
grant select, insert, update, delete on public.performance_targets to authenticated, service_role;
grant select, insert, update, delete on public.approval_requests to authenticated, service_role;
grant select, insert, update, delete on public.approval_actions to authenticated, service_role;
grant select, insert, update, delete on public.internal_comments to authenticated, service_role;
grant select, insert, update, delete on public.activity_history to authenticated, service_role;
