-- Integrations: email, calls, API keys, webhooks (additive)

create table if not exists public.email_templates (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  subject text not null,
  body_html text,
  body_text text,
  variables jsonb not null default '[]'::jsonb,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.email_messages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  to_email text not null,
  subject text not null,
  body_html text,
  body_text text,
  status text not null default 'queued' check (status in ('queued','sent','failed','scheduled')),
  provider text,
  provider_message_id text,
  error_message text,
  lead_id uuid references public.leads(id) on delete set null,
  student_id uuid references public.students(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  scheduled_at timestamptz,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists email_messages_org_idx on public.email_messages (organization_id, created_at desc);

create table if not exists public.call_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  direction text not null check (direction in ('inbound','outbound')),
  status text not null default 'logged' check (status in ('logged','completed','missed','failed','scheduled')),
  phone_number text not null,
  duration_seconds integer not null default 0,
  notes text,
  recording_url text,
  provider text,
  provider_call_id text,
  lead_id uuid references public.leads(id) on delete set null,
  student_id uuid references public.students(id) on delete set null,
  counselor_user_id uuid references auth.users(id) on delete set null,
  next_follow_up_at timestamptz,
  started_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists call_logs_org_idx on public.call_logs (organization_id, created_at desc);

create table if not exists public.api_keys (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  key_prefix text not null,
  key_hash text not null,
  scopes jsonb not null default '[]'::jsonb,
  is_active boolean not null default true,
  last_used_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);
create index if not exists api_keys_org_idx on public.api_keys (organization_id, created_at desc);

create table if not exists public.webhook_endpoints (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  url text not null,
  secret text,
  events jsonb not null default '[]'::jsonb,
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.webhook_deliveries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  endpoint_id uuid not null references public.webhook_endpoints(id) on delete cascade,
  event_type text not null,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending','sent','failed')),
  response_status integer,
  response_body text,
  attempt_count integer not null default 0,
  last_attempt_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists webhook_deliveries_org_idx on public.webhook_deliveries (organization_id, created_at desc);

alter table public.email_templates enable row level security;
alter table public.email_messages enable row level security;
alter table public.call_logs enable row level security;
alter table public.api_keys enable row level security;
alter table public.webhook_endpoints enable row level security;
alter table public.webhook_deliveries enable row level security;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='email_templates' AND policyname='email_templates_select') THEN
    CREATE POLICY email_templates_select ON public.email_templates FOR SELECT TO authenticated USING (organization_id = any(public.current_user_organizations()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='email_templates' AND policyname='email_templates_manage') THEN
    CREATE POLICY email_templates_manage ON public.email_templates FOR ALL TO authenticated USING (public.user_is_org_admin(organization_id)) WITH CHECK (public.user_is_org_admin(organization_id));
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='email_messages' AND policyname='email_messages_select') THEN
    CREATE POLICY email_messages_select ON public.email_messages FOR SELECT TO authenticated USING (organization_id = any(public.current_user_organizations()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='email_messages' AND policyname='email_messages_insert') THEN
    CREATE POLICY email_messages_insert ON public.email_messages FOR INSERT TO authenticated WITH CHECK (organization_id = any(public.current_user_organizations()));
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='call_logs' AND policyname='call_logs_select') THEN
    CREATE POLICY call_logs_select ON public.call_logs FOR SELECT TO authenticated USING (organization_id = any(public.current_user_organizations()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='call_logs' AND policyname='call_logs_insert') THEN
    CREATE POLICY call_logs_insert ON public.call_logs FOR INSERT TO authenticated WITH CHECK (organization_id = any(public.current_user_organizations()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='call_logs' AND policyname='call_logs_update') THEN
    CREATE POLICY call_logs_update ON public.call_logs FOR UPDATE TO authenticated USING (organization_id = any(public.current_user_organizations())) WITH CHECK (organization_id = any(public.current_user_organizations()));
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='api_keys' AND policyname='api_keys_select') THEN
    CREATE POLICY api_keys_select ON public.api_keys FOR SELECT TO authenticated USING (public.user_is_org_admin(organization_id));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='api_keys' AND policyname='api_keys_manage') THEN
    CREATE POLICY api_keys_manage ON public.api_keys FOR ALL TO authenticated USING (public.user_is_org_admin(organization_id)) WITH CHECK (public.user_is_org_admin(organization_id));
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='webhook_endpoints' AND policyname='webhook_endpoints_manage') THEN
    CREATE POLICY webhook_endpoints_manage ON public.webhook_endpoints FOR ALL TO authenticated USING (public.user_is_org_admin(organization_id)) WITH CHECK (public.user_is_org_admin(organization_id));
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='webhook_deliveries' AND policyname='webhook_deliveries_select') THEN
    CREATE POLICY webhook_deliveries_select ON public.webhook_deliveries FOR SELECT TO authenticated USING (public.user_is_org_admin(organization_id));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='webhook_deliveries' AND policyname='webhook_deliveries_insert') THEN
    CREATE POLICY webhook_deliveries_insert ON public.webhook_deliveries FOR INSERT TO authenticated WITH CHECK (public.user_is_org_admin(organization_id));
  END IF;
END $$;

grant select, insert, update, delete on public.email_templates to authenticated, service_role;
grant select, insert on public.email_messages to authenticated, service_role;
grant select, insert, update on public.call_logs to authenticated, service_role;
grant select, insert, update, delete on public.api_keys to authenticated, service_role;
grant select, insert, update, delete on public.webhook_endpoints to authenticated, service_role;
grant select, insert, update on public.webhook_deliveries to authenticated, service_role;
