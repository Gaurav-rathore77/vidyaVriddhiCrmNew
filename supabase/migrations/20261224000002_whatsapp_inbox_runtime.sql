-- ============================================================================
-- WhatsApp Inbox runtime fields
-- ----------------------------------------------------------------------------
-- Additive migration for the live inbox UI and customer-service-window rules.
-- No existing CRM table is modified.
-- ============================================================================

alter table public.whatsapp_conversations
  add column if not exists last_inbound_at timestamptz,
  add column if not exists service_window_expires_at timestamptz,
  add column if not exists last_message_preview text
    check (last_message_preview is null or length(last_message_preview) <= 500),
  add column if not exists last_message_direction text
    check (last_message_direction is null or last_message_direction in ('inbound', 'outbound')),
  add column if not exists closed_at timestamptz;

create index if not exists whatsapp_conversations_service_window_idx
  on public.whatsapp_conversations (organization_id, service_window_expires_at);

alter table public.whatsapp_contacts
  add column if not exists opt_in_status text not null default 'unknown'
    check (opt_in_status in ('unknown', 'opted_in', 'opted_out')),
  add column if not exists opt_in_source text,
  add column if not exists opt_in_at timestamptz,
  add column if not exists opt_out_at timestamptz;

create index if not exists whatsapp_contacts_org_opt_in_idx
  on public.whatsapp_contacts (organization_id, opt_in_status);

comment on column public.whatsapp_conversations.service_window_expires_at is
  'End of the 24-hour customer service window: last inbound message + 24 hours.';
comment on column public.whatsapp_conversations.last_message_preview is
  'Short preview maintained by the send and webhook flows.';
comment on column public.whatsapp_contacts.opt_in_status is
  'WhatsApp consent state used before sending templates or business-initiated messages.';

notify pgrst, 'reload schema';
