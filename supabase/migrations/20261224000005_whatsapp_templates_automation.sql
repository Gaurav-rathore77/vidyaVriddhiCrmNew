-- ============================================================================
-- WhatsApp templates + basic inbox automation
-- ----------------------------------------------------------------------------
-- Additive migration. Extends the existing WhatsApp template table and adds
-- tenant-scoped automation rules and execution logs.
-- ============================================================================

alter table public.whatsapp_templates
  add column if not exists meta_template_id text,
  add column if not exists quality_score text,
  add column if not exists rejected_reason text,
  add column if not exists last_synced_at timestamptz;

create unique index if not exists whatsapp_templates_meta_id_unique
  on public.whatsapp_templates (organization_id, whatsapp_account_id, meta_template_id)
  where meta_template_id is not null;

create table if not exists public.whatsapp_automation_rules (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  rule_key text not null check (rule_key in (
    'welcome_message',
    'business_hours_response',
    'away_message',
    'keyword_response',
    'lead_assignment',
    'follow_up_reminder',
    'lead_creation'
  )),
  enabled boolean not null default false,
  config jsonb not null default '{}'::jsonb
    check (jsonb_typeof(config) = 'object'),
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, rule_key)
);

create table if not exists public.whatsapp_automation_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  rule_key text not null,
  conversation_id uuid not null references public.whatsapp_conversations(id) on delete cascade,
  message_id uuid references public.whatsapp_messages(id) on delete set null,
  dedupe_key text not null,
  status text not null default 'processing'
    check (status in ('processing', 'sent', 'skipped', 'failed')),
  detail text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, dedupe_key)
);

create index if not exists whatsapp_automation_logs_org_created_idx
  on public.whatsapp_automation_logs (organization_id, created_at desc);
create index if not exists whatsapp_automation_logs_conversation_idx
  on public.whatsapp_automation_logs (organization_id, conversation_id, created_at desc);
create index if not exists whatsapp_automation_logs_status_idx
  on public.whatsapp_automation_logs (organization_id, status, created_at desc);

do $$
declare
  table_name text;
begin
  foreach table_name in array array['whatsapp_automation_rules', 'whatsapp_automation_logs']
  loop
    execute format('drop trigger if exists set_updated_at on public.%I', table_name);
    execute format(
      'create trigger set_updated_at before update on public.%I for each row execute function public.set_updated_at()',
      table_name
    );
  end loop;
end $$;

alter table public.whatsapp_automation_rules enable row level security;
alter table public.whatsapp_automation_logs enable row level security;

drop policy if exists "Organization members read WhatsApp automation rules" on public.whatsapp_automation_rules;
create policy "Organization members read WhatsApp automation rules"
  on public.whatsapp_automation_rules for select to authenticated
  using (organization_id = any(public.current_user_organizations()));

drop policy if exists "Organization admins create WhatsApp automation rules" on public.whatsapp_automation_rules;
create policy "Organization admins create WhatsApp automation rules"
  on public.whatsapp_automation_rules for insert to authenticated
  with check (public.user_is_org_admin(organization_id));

drop policy if exists "Organization admins update WhatsApp automation rules" on public.whatsapp_automation_rules;
create policy "Organization admins update WhatsApp automation rules"
  on public.whatsapp_automation_rules for update to authenticated
  using (public.user_is_org_admin(organization_id))
  with check (public.user_is_org_admin(organization_id));

drop policy if exists "Organization admins delete WhatsApp automation rules" on public.whatsapp_automation_rules;
create policy "Organization admins delete WhatsApp automation rules"
  on public.whatsapp_automation_rules for delete to authenticated
  using (public.user_is_org_admin(organization_id));

drop policy if exists "Organization admins read WhatsApp automation logs" on public.whatsapp_automation_logs;
create policy "Organization admins read WhatsApp automation logs"
  on public.whatsapp_automation_logs for select to authenticated
  using (public.user_is_org_admin(organization_id));

revoke all on public.whatsapp_automation_rules from anon, authenticated;
grant select, insert, update, delete on public.whatsapp_automation_rules to authenticated;
grant all on public.whatsapp_automation_rules to service_role;

revoke all on public.whatsapp_automation_logs from anon, authenticated;
grant select on public.whatsapp_automation_logs to authenticated;
grant all on public.whatsapp_automation_logs to service_role;

comment on table public.whatsapp_automation_rules is
  'Tenant-scoped WhatsApp inbox automation configuration.';
comment on table public.whatsapp_automation_logs is
  'Deduplicated automation execution log. One dedupe_key is processed at most once per tenant.';
comment on column public.whatsapp_templates.meta_template_id is
  'Meta template ID used for reconciliation during sync.';

notify pgrst, 'reload schema';
