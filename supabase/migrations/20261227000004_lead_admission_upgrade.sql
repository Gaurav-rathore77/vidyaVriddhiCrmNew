-- Lead/admission CRM upgrade (additive)

alter table public.leads
  add column if not exists lost_reason text,
  add column if not exists won_reason text,
  add column if not exists first_contacted_at timestamptz,
  add column if not exists captured_via text,
  add column if not exists external_ref text,
  add column if not exists course_interest text,
  add column if not exists country_preference text;

create index if not exists leads_org_source_idx on public.leads (organization_id, source);
create index if not exists leads_org_counselor_idx on public.leads (organization_id, counselor_name);
create index if not exists leads_org_followup_idx on public.leads (organization_id, next_follow_up_date);

create table if not exists public.lead_scoring_settings (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  enabled boolean not null default true,
  hot_threshold integer not null default 70,
  warm_threshold integer not null default 45,
  weights jsonb not null default '{"source":10,"budget":10,"email":5,"destination":5,"follow_up":10,"whatsapp":10,"engagement":10,"application_intent":15}'::jsonb,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table if not exists public.lead_stage_history (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  lead_id uuid not null references public.leads(id) on delete cascade,
  from_status text,
  to_status text not null,
  reason text,
  changed_by uuid references auth.users(id) on delete set null,
  changed_at timestamptz not null default now()
);
create index if not exists lead_stage_history_lead_idx on public.lead_stage_history (lead_id, changed_at desc);
create index if not exists lead_stage_history_org_idx on public.lead_stage_history (organization_id, changed_at desc);

create table if not exists public.lead_capture_forms (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  slug text not null,
  public_key text not null unique,
  is_active boolean not null default true,
  default_source text,
  default_counselor_name text,
  welcome_template_name text,
  welcome_template_language text,
  fields_json jsonb not null default '[]'::jsonb,
  mapping_json jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, slug)
);

create table if not exists public.lead_capture_submissions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  form_id uuid references public.lead_capture_forms(id) on delete set null,
  source_type text not null check (source_type in ('form','api','webhook','facebook','manual','import')),
  payload_json jsonb not null default '{}'::jsonb,
  lead_id uuid references public.leads(id) on delete set null,
  status text not null default 'received' check (status in ('received','processed','duplicate','failed')),
  error_message text,
  idempotency_key text,
  created_at timestamptz not null default now()
);
create index if not exists lead_capture_submissions_org_idx on public.lead_capture_submissions (organization_id, created_at desc);
create unique index if not exists lead_capture_submissions_idempotency_idx on public.lead_capture_submissions (organization_id, idempotency_key) where idempotency_key is not null;

create table if not exists public.crm_merge_audit (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  entity_type text not null,
  master_id uuid not null,
  merged_id uuid not null,
  merged_snapshot jsonb not null default '{}'::jsonb,
  merged_by uuid references auth.users(id) on delete set null,
  merged_at timestamptz not null default now()
);

alter table public.lead_scoring_settings enable row level security;
alter table public.lead_stage_history enable row level security;
alter table public.lead_capture_forms enable row level security;
alter table public.lead_capture_submissions enable row level security;
alter table public.crm_merge_audit enable row level security;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='lead_scoring_settings' AND policyname='lead_scoring_settings_select') THEN
    CREATE POLICY lead_scoring_settings_select ON public.lead_scoring_settings FOR SELECT TO authenticated USING (organization_id = any(public.current_user_organizations()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='lead_scoring_settings' AND policyname='lead_scoring_settings_manage') THEN
    CREATE POLICY lead_scoring_settings_manage ON public.lead_scoring_settings FOR ALL TO authenticated USING (public.user_is_org_admin(organization_id)) WITH CHECK (public.user_is_org_admin(organization_id));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='lead_stage_history' AND policyname='lead_stage_history_select') THEN
    CREATE POLICY lead_stage_history_select ON public.lead_stage_history FOR SELECT TO authenticated USING (organization_id = any(public.current_user_organizations()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='lead_stage_history' AND policyname='lead_stage_history_insert') THEN
    CREATE POLICY lead_stage_history_insert ON public.lead_stage_history FOR INSERT TO authenticated WITH CHECK (organization_id = any(public.current_user_organizations()));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='lead_capture_forms' AND policyname='lead_capture_forms_select') THEN
    CREATE POLICY lead_capture_forms_select ON public.lead_capture_forms FOR SELECT TO authenticated USING (organization_id = any(public.current_user_organizations()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='lead_capture_forms' AND policyname='lead_capture_forms_manage') THEN
    CREATE POLICY lead_capture_forms_manage ON public.lead_capture_forms FOR ALL TO authenticated USING (public.user_is_org_admin(organization_id)) WITH CHECK (public.user_is_org_admin(organization_id));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='lead_capture_submissions' AND policyname='lead_capture_submissions_select') THEN
    CREATE POLICY lead_capture_submissions_select ON public.lead_capture_submissions FOR SELECT TO authenticated USING (organization_id = any(public.current_user_organizations()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='lead_capture_submissions' AND policyname='lead_capture_submissions_insert') THEN
    CREATE POLICY lead_capture_submissions_insert ON public.lead_capture_submissions FOR INSERT TO authenticated WITH CHECK (organization_id = any(public.current_user_organizations()));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='crm_merge_audit' AND policyname='crm_merge_audit_select') THEN
    CREATE POLICY crm_merge_audit_select ON public.crm_merge_audit FOR SELECT TO authenticated USING (organization_id = any(public.current_user_organizations()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='crm_merge_audit' AND policyname='crm_merge_audit_insert') THEN
    CREATE POLICY crm_merge_audit_insert ON public.crm_merge_audit FOR INSERT TO authenticated WITH CHECK (organization_id = any(public.current_user_organizations()));
  END IF;
END $$;

grant select, insert, update, delete on public.lead_scoring_settings to authenticated, service_role;
grant select, insert on public.lead_stage_history to authenticated, service_role;
grant select, insert, update, delete on public.lead_capture_forms to authenticated, service_role;
grant select, insert, update on public.lead_capture_submissions to authenticated, service_role;
grant select, insert on public.crm_merge_audit to authenticated, service_role;
