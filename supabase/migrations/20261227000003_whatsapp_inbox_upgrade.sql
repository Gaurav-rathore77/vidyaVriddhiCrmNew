-- WhatsApp inbox upgrade (additive): tags, quick replies, campaigns, SLA/assignment helpers, opt-outs

alter table public.whatsapp_conversations
  add column if not exists tags text[] not null default '{}'::text[],
  add column if not exists first_response_at timestamptz,
  add column if not exists last_inbound_at timestamptz,
  add column if not exists last_outbound_at timestamptz,
  add column if not exists assigned_at timestamptz,
  add column if not exists ai_handoff boolean not null default false;

create index if not exists whatsapp_conversations_org_tags_idx on public.whatsapp_conversations using gin (tags);
create index if not exists whatsapp_conversations_org_account_idx on public.whatsapp_conversations (organization_id, whatsapp_account_id, last_message_at desc nulls last);

create table if not exists public.whatsapp_quick_replies (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  title text not null,
  shortcut text,
  body text not null,
  category text,
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists whatsapp_quick_replies_org_idx on public.whatsapp_quick_replies (organization_id, is_active, title);

create table if not exists public.whatsapp_contact_opt_outs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  wa_id text not null,
  phone_number text,
  reason text,
  source text not null default 'manual',
  opted_out_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  unique (organization_id, wa_id)
);
create index if not exists whatsapp_contact_opt_outs_org_idx on public.whatsapp_contact_opt_outs (organization_id, opted_out_at desc);

create table if not exists public.whatsapp_campaigns (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  whatsapp_account_id uuid not null references public.whatsapp_accounts(id) on delete restrict,
  name text not null,
  status text not null default 'draft' check (status in ('draft','scheduled','running','completed','failed','cancelled')),
  audience_type text not null default 'leads' check (audience_type in ('leads','students','manual')),
  audience_filter jsonb not null default '{}'::jsonb,
  template_name text not null,
  template_language text not null,
  template_variables jsonb not null default '{}'::jsonb,
  scheduled_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  total_count integer not null default 0,
  sent_count integer not null default 0,
  delivered_count integer not null default 0,
  read_count integer not null default 0,
  failed_count integer not null default 0,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists whatsapp_campaigns_org_idx on public.whatsapp_campaigns (organization_id, created_at desc);

create table if not exists public.whatsapp_campaign_recipients (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  campaign_id uuid not null references public.whatsapp_campaigns(id) on delete cascade,
  lead_id uuid references public.leads(id) on delete set null,
  student_id uuid references public.students(id) on delete set null,
  contact_id uuid references public.whatsapp_contacts(id) on delete set null,
  wa_id text not null,
  name text,
  status text not null default 'pending' check (status in ('pending','skipped','sent','delivered','read','failed')),
  skip_reason text,
  message_id uuid references public.whatsapp_messages(id) on delete set null,
  provider_message_id text,
  error_message text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  unique (campaign_id, wa_id)
);
create index if not exists whatsapp_campaign_recipients_campaign_idx on public.whatsapp_campaign_recipients (campaign_id, status);

create table if not exists public.whatsapp_assignment_rules (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  rule_type text not null default 'round_robin' check (rule_type in ('round_robin','course','counselor')),
  is_active boolean not null default true,
  config jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists whatsapp_assignment_rules_org_idx on public.whatsapp_assignment_rules (organization_id, is_active);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='whatsapp_quick_replies_set_updated_at') THEN
    CREATE TRIGGER whatsapp_quick_replies_set_updated_at BEFORE UPDATE ON public.whatsapp_quick_replies FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='whatsapp_campaigns_set_updated_at') THEN
    CREATE TRIGGER whatsapp_campaigns_set_updated_at BEFORE UPDATE ON public.whatsapp_campaigns FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='whatsapp_assignment_rules_set_updated_at') THEN
    CREATE TRIGGER whatsapp_assignment_rules_set_updated_at BEFORE UPDATE ON public.whatsapp_assignment_rules FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
  END IF;
END $$;

alter table public.whatsapp_quick_replies enable row level security;
alter table public.whatsapp_contact_opt_outs enable row level security;
alter table public.whatsapp_campaigns enable row level security;
alter table public.whatsapp_campaign_recipients enable row level security;
alter table public.whatsapp_assignment_rules enable row level security;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='whatsapp_quick_replies' AND policyname='whatsapp_quick_replies_select') THEN
    CREATE POLICY whatsapp_quick_replies_select ON public.whatsapp_quick_replies FOR SELECT TO authenticated USING (organization_id = any(public.current_user_organizations()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='whatsapp_quick_replies' AND policyname='whatsapp_quick_replies_insert') THEN
    CREATE POLICY whatsapp_quick_replies_insert ON public.whatsapp_quick_replies FOR INSERT TO authenticated WITH CHECK (organization_id = any(public.current_user_organizations()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='whatsapp_quick_replies' AND policyname='whatsapp_quick_replies_update') THEN
    CREATE POLICY whatsapp_quick_replies_update ON public.whatsapp_quick_replies FOR UPDATE TO authenticated USING (organization_id = any(public.current_user_organizations())) WITH CHECK (organization_id = any(public.current_user_organizations()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='whatsapp_quick_replies' AND policyname='whatsapp_quick_replies_delete') THEN
    CREATE POLICY whatsapp_quick_replies_delete ON public.whatsapp_quick_replies FOR DELETE TO authenticated USING (public.user_is_org_admin(organization_id) OR created_by = auth.uid());
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='whatsapp_contact_opt_outs' AND policyname='whatsapp_contact_opt_outs_select') THEN
    CREATE POLICY whatsapp_contact_opt_outs_select ON public.whatsapp_contact_opt_outs FOR SELECT TO authenticated USING (organization_id = any(public.current_user_organizations()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='whatsapp_contact_opt_outs' AND policyname='whatsapp_contact_opt_outs_manage') THEN
    CREATE POLICY whatsapp_contact_opt_outs_manage ON public.whatsapp_contact_opt_outs FOR ALL TO authenticated USING (organization_id = any(public.current_user_organizations())) WITH CHECK (organization_id = any(public.current_user_organizations()));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='whatsapp_campaigns' AND policyname='whatsapp_campaigns_select') THEN
    CREATE POLICY whatsapp_campaigns_select ON public.whatsapp_campaigns FOR SELECT TO authenticated USING (organization_id = any(public.current_user_organizations()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='whatsapp_campaigns' AND policyname='whatsapp_campaigns_manage') THEN
    CREATE POLICY whatsapp_campaigns_manage ON public.whatsapp_campaigns FOR ALL TO authenticated USING (public.user_is_org_admin(organization_id)) WITH CHECK (public.user_is_org_admin(organization_id));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='whatsapp_campaign_recipients' AND policyname='whatsapp_campaign_recipients_select') THEN
    CREATE POLICY whatsapp_campaign_recipients_select ON public.whatsapp_campaign_recipients FOR SELECT TO authenticated USING (organization_id = any(public.current_user_organizations()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='whatsapp_campaign_recipients' AND policyname='whatsapp_campaign_recipients_manage') THEN
    CREATE POLICY whatsapp_campaign_recipients_manage ON public.whatsapp_campaign_recipients FOR ALL TO authenticated USING (public.user_is_org_admin(organization_id)) WITH CHECK (public.user_is_org_admin(organization_id));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='whatsapp_assignment_rules' AND policyname='whatsapp_assignment_rules_select') THEN
    CREATE POLICY whatsapp_assignment_rules_select ON public.whatsapp_assignment_rules FOR SELECT TO authenticated USING (organization_id = any(public.current_user_organizations()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='whatsapp_assignment_rules' AND policyname='whatsapp_assignment_rules_manage') THEN
    CREATE POLICY whatsapp_assignment_rules_manage ON public.whatsapp_assignment_rules FOR ALL TO authenticated USING (public.user_is_org_admin(organization_id)) WITH CHECK (public.user_is_org_admin(organization_id));
  END IF;
END $$;

grant select, insert, update, delete on public.whatsapp_quick_replies to authenticated, service_role;
grant select, insert, update, delete on public.whatsapp_contact_opt_outs to authenticated, service_role;
grant select, insert, update, delete on public.whatsapp_campaigns to authenticated, service_role;
grant select, insert, update, delete on public.whatsapp_campaign_recipients to authenticated, service_role;
grant select, insert, update, delete on public.whatsapp_assignment_rules to authenticated, service_role;
