-- ============================================================================
-- WhatsApp Business Shared Inbox
-- ----------------------------------------------------------------------------
-- Additive migration. Apply after:
--   1. supabase/schema.sql
--   2. supabase/migrations/20261023000000_multi_tenant_crm.sql
--
-- This migration:
--   * reuses organizations, organization_members, auth.users, leads, students
--   * keeps the existing whatsapp_message_logs table untouched
--   * stores only encrypted access-token material (never plaintext)
--   * stores webhook references/hashes, not raw webhook payloads
--   * enforces tenant isolation with RLS and composite tenant foreign keys
--
-- It contains no DROP TABLE, TRUNCATE, DELETE or data rewrite of existing
-- CRM tables. Test on a staging copy first and take a backup before applying
-- to production.
-- ============================================================================

-- Fail clearly if the base schema or multi-tenant migration is missing.
do $$
begin
  if to_regclass('public.organizations') is null
     or to_regclass('public.organization_members') is null
     or to_regclass('public.leads') is null
     or to_regclass('public.students') is null
     or to_regclass('auth.users') is null
     or to_regprocedure('auth.uid()') is null
     or to_regprocedure('public.set_updated_at()') is null
     or to_regprocedure('public.current_user_organizations()') is null
     or to_regprocedure('public.user_is_org_admin(uuid)') is null then
    raise exception
      'Apply supabase/schema.sql and 20261023000000_multi_tenant_crm.sql before the WhatsApp inbox migration.';
  end if;
end $$;

-- ============================================================================
-- 1. WhatsApp accounts (one row per business phone number / WABA connection)
-- ============================================================================

create table if not exists public.whatsapp_accounts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  business_account_id text not null
    check (length(btrim(business_account_id)) between 1 and 128),
  phone_number_id text not null
    check (length(btrim(phone_number_id)) between 1 and 128),
  display_phone_number text not null
    check (length(btrim(display_phone_number)) between 3 and 32),
  verified_name text
    check (verified_name is null or length(btrim(verified_name)) <= 160),
  access_token_ciphertext text,
  access_token_iv text,
  access_token_tag text,
  token_key_version integer not null default 1 check (token_key_version >= 1),
  token_expires_at timestamptz,
  connection_status text not null default 'pending'
    check (connection_status in ('pending', 'connected', 'expired', 'disconnected', 'error')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint whatsapp_accounts_token_parts_check check (
    (access_token_ciphertext is null and access_token_iv is null and access_token_tag is null)
    or (
      length(access_token_ciphertext) > 0
      and length(access_token_iv) > 0
      and length(access_token_tag) > 0
    )
  ),
  constraint whatsapp_accounts_connected_token_check check (
    connection_status <> 'connected' or access_token_ciphertext is not null
  )
);

create unique index if not exists whatsapp_accounts_phone_number_id_unique
  on public.whatsapp_accounts (phone_number_id);
create unique index if not exists whatsapp_accounts_org_id_unique
  on public.whatsapp_accounts (organization_id, id);
create index if not exists whatsapp_accounts_org_status_idx
  on public.whatsapp_accounts (organization_id, connection_status);
create index if not exists whatsapp_accounts_org_waba_idx
  on public.whatsapp_accounts (organization_id, business_account_id);
create index if not exists whatsapp_accounts_token_expiry_idx
  on public.whatsapp_accounts (token_expires_at)
  where token_expires_at is not null;

-- ============================================================================
-- 2. WhatsApp contacts (links to the existing lead/student models)
-- ============================================================================

create table if not exists public.whatsapp_contacts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  whatsapp_account_id uuid not null,
  phone_number text not null check (phone_number ~ '^\+?[0-9]{7,15}$'),
  wa_id text generated always as (regexp_replace(phone_number, '[^0-9]', '', 'g')) stored,
  name text check (name is null or length(btrim(name)) <= 160),
  profile_picture_url text
    check (profile_picture_url is null or profile_picture_url ~ '^https://'),
  lead_id uuid references public.leads(id) on delete set null,
  student_id uuid references public.students(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint whatsapp_contacts_account_fk
    foreign key (organization_id, whatsapp_account_id)
    references public.whatsapp_accounts (organization_id, id)
    on delete cascade
);

create unique index if not exists whatsapp_contacts_wa_id_unique
  on public.whatsapp_contacts (organization_id, whatsapp_account_id, wa_id);
create unique index if not exists whatsapp_contacts_org_id_unique
  on public.whatsapp_contacts (organization_id, id);
create index if not exists whatsapp_contacts_org_phone_idx
  on public.whatsapp_contacts (organization_id, wa_id);
create index if not exists whatsapp_contacts_org_lead_idx
  on public.whatsapp_contacts (organization_id, lead_id)
  where lead_id is not null;
create index if not exists whatsapp_contacts_org_student_idx
  on public.whatsapp_contacts (organization_id, student_id)
  where student_id is not null;

-- A WhatsApp contact may link to a lead/student only from the same tenant.
create or replace function public.validate_whatsapp_contact_links()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  linked_org uuid;
begin
  if new.lead_id is not null then
    select l.organization_id into linked_org
    from public.leads l
    where l.id = new.lead_id;
    if linked_org is distinct from new.organization_id then
      raise exception 'WhatsApp contact lead must belong to the same organization';
    end if;
  end if;

  if new.student_id is not null then
    select s.organization_id into linked_org
    from public.students s
    where s.id = new.student_id;
    if linked_org is distinct from new.organization_id then
      raise exception 'WhatsApp contact student must belong to the same organization';
    end if;
  end if;

  return new;
end;
$$;
revoke all on function public.validate_whatsapp_contact_links() from public;

drop trigger if exists whatsapp_contacts_validate_links on public.whatsapp_contacts;
create trigger whatsapp_contacts_validate_links
  before insert or update of organization_id, lead_id, student_id
  on public.whatsapp_contacts
  for each row execute function public.validate_whatsapp_contact_links();

-- ============================================================================
-- 3. WhatsApp conversations
-- ============================================================================

create table if not exists public.whatsapp_conversations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  whatsapp_account_id uuid not null,
  contact_id uuid not null,
  assigned_user_id uuid references auth.users(id) on delete set null,
  status text not null default 'open' check (status in ('open', 'pending', 'closed')),
  last_message_at timestamptz,
  unread_count integer not null default 0 check (unread_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint whatsapp_conversations_account_fk
    foreign key (organization_id, whatsapp_account_id)
    references public.whatsapp_accounts (organization_id, id)
    on delete cascade,
  constraint whatsapp_conversations_contact_fk
    foreign key (organization_id, contact_id)
    references public.whatsapp_contacts (organization_id, id)
    on delete cascade
);

create unique index if not exists whatsapp_conversations_open_unique
  on public.whatsapp_conversations (organization_id, whatsapp_account_id, contact_id)
  where status <> 'closed';
create unique index if not exists whatsapp_conversations_org_id_unique
  on public.whatsapp_conversations (organization_id, id);
create index if not exists whatsapp_conversations_org_status_idx
  on public.whatsapp_conversations (organization_id, status, last_message_at desc nulls last);
create index if not exists whatsapp_conversations_org_assignee_idx
  on public.whatsapp_conversations (organization_id, assigned_user_id, status);
create index if not exists whatsapp_conversations_org_contact_idx
  on public.whatsapp_conversations (organization_id, contact_id);

-- Assignment must point at a member of the same organization.
create or replace function public.validate_whatsapp_conversation_assignment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.assigned_user_id is not null and not exists (
    select 1
    from public.organization_members m
    where m.organization_id = new.organization_id
      and m.user_id = new.assigned_user_id
  ) then
    raise exception 'Assigned WhatsApp agent must be a member of the organization';
  end if;
  return new;
end;
$$;
revoke all on function public.validate_whatsapp_conversation_assignment() from public;

drop trigger if exists whatsapp_conversations_validate_assignment on public.whatsapp_conversations;
create trigger whatsapp_conversations_validate_assignment
  before insert or update of organization_id, assigned_user_id
  on public.whatsapp_conversations
  for each row execute function public.validate_whatsapp_conversation_assignment();

-- ============================================================================
-- 4. WhatsApp messages
-- ============================================================================

create table if not exists public.whatsapp_messages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  conversation_id uuid not null,
  whatsapp_message_id text
    check (whatsapp_message_id is null or length(btrim(whatsapp_message_id)) between 1 and 256),
  direction text not null check (direction in ('inbound', 'outbound')),
  message_type text not null default 'text'
    check (message_type in ('text', 'image', 'document', 'audio', 'video', 'template', 'interactive', 'location', 'contact', 'sticker', 'unknown')),
  content jsonb not null default '{}'::jsonb
    check (jsonb_typeof(content) = 'object'),
  media_id text,
  media_url text check (media_url is null or media_url ~ '^https://'),
  media_storage_path text
    check (media_storage_path is null or length(btrim(media_storage_path)) between 1 and 512),
  status text not null default 'received'
    check (status in ('received', 'queued', 'sent', 'delivered', 'read', 'failed')),
  message_timestamp timestamptz not null,
  error_details jsonb
    check (error_details is null or jsonb_typeof(error_details) = 'object'),
  sender_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint whatsapp_messages_conversation_fk
    foreign key (organization_id, conversation_id)
    references public.whatsapp_conversations (organization_id, id)
    on delete cascade,
  constraint whatsapp_messages_direction_status_check check (
    (direction = 'inbound' and status in ('received', 'failed'))
    or (direction = 'outbound' and status in ('queued', 'sent', 'delivered', 'read', 'failed'))
  )
);

-- Meta's wamid is globally unique. Nullable for a not-yet-accepted outbound row.
create unique index if not exists whatsapp_messages_provider_id_unique
  on public.whatsapp_messages (whatsapp_message_id)
  where whatsapp_message_id is not null;
create index if not exists whatsapp_messages_org_conversation_idx
  on public.whatsapp_messages (organization_id, conversation_id, message_timestamp desc, id desc);
create index if not exists whatsapp_messages_org_direction_idx
  on public.whatsapp_messages (organization_id, direction, message_timestamp desc);
create index if not exists whatsapp_messages_org_status_idx
  on public.whatsapp_messages (organization_id, status)
  where status in ('queued', 'failed');

-- Tenant and provider identity are immutable after insert.
create or replace function public.protect_whatsapp_message_identity()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.organization_id is distinct from old.organization_id
     or new.conversation_id is distinct from old.conversation_id
     or new.whatsapp_message_id is distinct from old.whatsapp_message_id
     or new.direction is distinct from old.direction
     or new.message_timestamp is distinct from old.message_timestamp then
    raise exception 'WhatsApp message identity cannot be changed';
  end if;
  return new;
end;
$$;
revoke all on function public.protect_whatsapp_message_identity() from public;

drop trigger if exists whatsapp_messages_protect_identity on public.whatsapp_messages;
create trigger whatsapp_messages_protect_identity
  before update on public.whatsapp_messages
  for each row execute function public.protect_whatsapp_message_identity();

-- ============================================================================
-- 5. WhatsApp internal notes
-- ============================================================================

create table if not exists public.whatsapp_internal_notes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  conversation_id uuid not null,
  user_id uuid references auth.users(id) on delete set null,
  content text not null check (length(btrim(content)) between 1 and 8000),
  created_at timestamptz not null default now(),
  constraint whatsapp_internal_notes_conversation_fk
    foreign key (organization_id, conversation_id)
    references public.whatsapp_conversations (organization_id, id)
    on delete cascade
);

create index if not exists whatsapp_internal_notes_org_conversation_idx
  on public.whatsapp_internal_notes (organization_id, conversation_id, created_at desc);

-- ============================================================================
-- 6. WhatsApp webhook events (deduplication + redacted processing audit)
-- ============================================================================

create table if not exists public.whatsapp_webhook_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid references public.organizations(id) on delete cascade,
  event_key text not null check (length(btrim(event_key)) between 1 and 256),
  event_type text check (event_type is null or length(btrim(event_type)) <= 120),
  payload_reference text
    check (payload_reference is null or length(btrim(payload_reference)) <= 512),
  payload_hash text check (payload_hash is null or payload_hash ~ '^[a-f0-9]{64}$'),
  processing_status text not null default 'received'
    check (processing_status in ('received', 'processing', 'processed', 'failed', 'ignored')),
  error_summary text check (error_summary is null or length(error_summary) <= 2000),
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint whatsapp_webhook_events_processed_at_check check (
    processing_status <> 'processed' or processed_at is not null
  )
);

create unique index if not exists whatsapp_webhook_events_event_key_unique
  on public.whatsapp_webhook_events (event_key);
create index if not exists whatsapp_webhook_events_org_received_idx
  on public.whatsapp_webhook_events (organization_id, received_at desc);
create index if not exists whatsapp_webhook_events_status_received_idx
  on public.whatsapp_webhook_events (processing_status, received_at);

-- ============================================================================
-- 7. WhatsApp templates
-- ============================================================================

create table if not exists public.whatsapp_templates (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  whatsapp_account_id uuid not null,
  template_name text not null check (length(btrim(template_name)) between 1 and 512),
  language text not null check (length(btrim(language)) between 2 and 20),
  category text not null check (category in ('marketing', 'utility', 'authentication')),
  approval_status text not null default 'pending'
    check (approval_status in ('pending', 'approved', 'rejected', 'paused', 'disabled')),
  components jsonb not null default '[]'::jsonb
    check (jsonb_typeof(components) in ('array', 'object')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint whatsapp_templates_account_fk
    foreign key (organization_id, whatsapp_account_id)
    references public.whatsapp_accounts (organization_id, id)
    on delete cascade
);

create unique index if not exists whatsapp_templates_account_name_language_unique
  on public.whatsapp_templates (organization_id, whatsapp_account_id, template_name, language);
create index if not exists whatsapp_templates_org_status_idx
  on public.whatsapp_templates (organization_id, approval_status);

-- ============================================================================
-- 8. updated_at triggers (reuse the existing set_updated_at function)
-- ============================================================================

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'whatsapp_accounts',
    'whatsapp_contacts',
    'whatsapp_conversations',
    'whatsapp_messages',
    'whatsapp_templates'
  ] loop
    execute format('drop trigger if exists set_updated_at on public.%I', table_name);
    execute format(
      'create trigger set_updated_at before update on public.%I for each row execute function public.set_updated_at()',
      table_name
    );
  end loop;
end $$;

-- ============================================================================
-- 9. Row-level security and tenant isolation
-- ============================================================================

alter table public.whatsapp_accounts enable row level security;
alter table public.whatsapp_contacts enable row level security;
alter table public.whatsapp_conversations enable row level security;
alter table public.whatsapp_messages enable row level security;
alter table public.whatsapp_internal_notes enable row level security;
alter table public.whatsapp_webhook_events enable row level security;
alter table public.whatsapp_templates enable row level security;

-- Accounts: members may read non-secret metadata; writes are server-side only.
drop policy if exists "Organization members read WhatsApp accounts" on public.whatsapp_accounts;
create policy "Organization members read WhatsApp accounts"
  on public.whatsapp_accounts for select to authenticated
  using (organization_id = any(public.current_user_organizations()));

-- Contacts: members read/write, admins delete.
drop policy if exists "Organization members read WhatsApp contacts" on public.whatsapp_contacts;
create policy "Organization members read WhatsApp contacts"
  on public.whatsapp_contacts for select to authenticated
  using (organization_id = any(public.current_user_organizations()));
drop policy if exists "Organization members create WhatsApp contacts" on public.whatsapp_contacts;
create policy "Organization members create WhatsApp contacts"
  on public.whatsapp_contacts for insert to authenticated
  with check (organization_id = any(public.current_user_organizations()));
drop policy if exists "Organization members update WhatsApp contacts" on public.whatsapp_contacts;
create policy "Organization members update WhatsApp contacts"
  on public.whatsapp_contacts for update to authenticated
  using (organization_id = any(public.current_user_organizations()))
  with check (organization_id = any(public.current_user_organizations()));
drop policy if exists "Organization admins delete WhatsApp contacts" on public.whatsapp_contacts;
create policy "Organization admins delete WhatsApp contacts"
  on public.whatsapp_contacts for delete to authenticated
  using (
    organization_id = any(public.current_user_organizations())
    and public.user_is_org_admin(organization_id)
  );

-- Conversations: members read/write, admins delete.
drop policy if exists "Organization members read WhatsApp conversations" on public.whatsapp_conversations;
create policy "Organization members read WhatsApp conversations"
  on public.whatsapp_conversations for select to authenticated
  using (organization_id = any(public.current_user_organizations()));
drop policy if exists "Organization members create WhatsApp conversations" on public.whatsapp_conversations;
create policy "Organization members create WhatsApp conversations"
  on public.whatsapp_conversations for insert to authenticated
  with check (organization_id = any(public.current_user_organizations()));
drop policy if exists "Organization members update WhatsApp conversations" on public.whatsapp_conversations;
create policy "Organization members update WhatsApp conversations"
  on public.whatsapp_conversations for update to authenticated
  using (organization_id = any(public.current_user_organizations()))
  with check (organization_id = any(public.current_user_organizations()));
drop policy if exists "Organization admins delete WhatsApp conversations" on public.whatsapp_conversations;
create policy "Organization admins delete WhatsApp conversations"
  on public.whatsapp_conversations for delete to authenticated
  using (
    organization_id = any(public.current_user_organizations())
    and public.user_is_org_admin(organization_id)
  );

-- Messages: members may read. Only the server-side webhook/send routes write.
drop policy if exists "Organization members read WhatsApp messages" on public.whatsapp_messages;
create policy "Organization members read WhatsApp messages"
  on public.whatsapp_messages for select to authenticated
  using (organization_id = any(public.current_user_organizations()));

-- Internal notes: members read all, write their own, admins can moderate.
drop policy if exists "Organization members read WhatsApp notes" on public.whatsapp_internal_notes;
create policy "Organization members read WhatsApp notes"
  on public.whatsapp_internal_notes for select to authenticated
  using (organization_id = any(public.current_user_organizations()));
drop policy if exists "Organization members create their WhatsApp notes" on public.whatsapp_internal_notes;
create policy "Organization members create their WhatsApp notes"
  on public.whatsapp_internal_notes for insert to authenticated
  with check (
    organization_id = any(public.current_user_organizations())
    and user_id = (select auth.uid())
  );
drop policy if exists "Authors and admins update WhatsApp notes" on public.whatsapp_internal_notes;
create policy "Authors and admins update WhatsApp notes"
  on public.whatsapp_internal_notes for update to authenticated
  using (
    organization_id = any(public.current_user_organizations())
    and (user_id = (select auth.uid()) or public.user_is_org_admin(organization_id))
  )
  with check (
    organization_id = any(public.current_user_organizations())
    and (user_id = (select auth.uid()) or public.user_is_org_admin(organization_id))
  );
drop policy if exists "Authors and admins delete WhatsApp notes" on public.whatsapp_internal_notes;
create policy "Authors and admins delete WhatsApp notes"
  on public.whatsapp_internal_notes for delete to authenticated
  using (
    organization_id = any(public.current_user_organizations())
    and (user_id = (select auth.uid()) or public.user_is_org_admin(organization_id))
  );

-- Templates: members read. Syncing from Meta is a server-side operation.
drop policy if exists "Organization members read WhatsApp templates" on public.whatsapp_templates;
create policy "Organization members read WhatsApp templates"
  on public.whatsapp_templates for select to authenticated
  using (organization_id = any(public.current_user_organizations()));

-- Webhook events intentionally have no authenticated policies. service_role only.

-- ============================================================================
-- 10. Privileges
-- ============================================================================

revoke all on public.whatsapp_accounts from anon, authenticated;
grant select (
  id,
  organization_id,
  business_account_id,
  phone_number_id,
  display_phone_number,
  verified_name,
  token_expires_at,
  connection_status,
  created_by,
  created_at,
  updated_at
) on public.whatsapp_accounts to authenticated;
grant all on public.whatsapp_accounts to service_role;

revoke all on public.whatsapp_contacts from anon, authenticated;
grant select, insert, update, delete on public.whatsapp_contacts to authenticated;
grant all on public.whatsapp_contacts to service_role;

revoke all on public.whatsapp_conversations from anon, authenticated;
grant select, insert, update, delete on public.whatsapp_conversations to authenticated;
grant all on public.whatsapp_conversations to service_role;

revoke all on public.whatsapp_messages from anon, authenticated;
grant select on public.whatsapp_messages to authenticated;
grant all on public.whatsapp_messages to service_role;

revoke all on public.whatsapp_internal_notes from anon, authenticated;
grant select, insert, update, delete on public.whatsapp_internal_notes to authenticated;
grant all on public.whatsapp_internal_notes to service_role;

revoke all on public.whatsapp_webhook_events from anon, authenticated;
grant all on public.whatsapp_webhook_events to service_role;

revoke all on public.whatsapp_templates from anon, authenticated;
grant select on public.whatsapp_templates to authenticated;
grant all on public.whatsapp_templates to service_role;

-- ============================================================================
-- 11. Documentation
-- ============================================================================

comment on table public.whatsapp_accounts is
  'Tenant-owned WhatsApp Cloud API phone-number connections. Access tokens are encrypted application-side.';
comment on column public.whatsapp_accounts.access_token_ciphertext is
  'AES-256-GCM ciphertext only. Never store or log the plaintext token. The encryption key lives in a server-side secret manager.';
comment on column public.whatsapp_accounts.access_token_iv is
  'Initialization vector for access_token_ciphertext.';
comment on column public.whatsapp_accounts.access_token_tag is
  'Authentication tag for access_token_ciphertext.';
comment on column public.whatsapp_accounts.token_key_version is
  'Encryption-key version used for rotation.';

comment on table public.whatsapp_contacts is
  'WhatsApp identities scoped to a tenant and phone number. Optionally linked to existing leads/students.';
comment on column public.whatsapp_contacts.wa_id is
  'Digits-only WhatsApp identity derived from phone_number.';

comment on table public.whatsapp_conversations is
  'Tenant-scoped WhatsApp conversation threads.';
comment on table public.whatsapp_messages is
  'Parsed WhatsApp messages only. Raw webhook payloads must not be stored here.';
comment on column public.whatsapp_messages.media_url is
  'Only an app-owned safe HTTPS URL. Do not store Meta expiring media URLs; prefer media_storage_path.';
comment on column public.whatsapp_messages.media_storage_path is
  'Private storage object path for downloaded media.';

comment on table public.whatsapp_internal_notes is
  'Private team notes on a WhatsApp conversation.';
comment on table public.whatsapp_webhook_events is
  'Deduplication and redacted processing audit for Meta webhooks. Raw payloads are not stored.';
comment on column public.whatsapp_webhook_events.payload_reference is
  'Reference to a private, redacted payload artifact; never the raw webhook body.';
comment on column public.whatsapp_webhook_events.payload_hash is
  'SHA-256 hex digest of the raw payload for correlation without retaining it.';
comment on table public.whatsapp_templates is
  'Meta message templates synced per tenant WhatsApp account.';

notify pgrst, 'reload schema';
