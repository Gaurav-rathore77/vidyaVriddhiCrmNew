-- ============================================================================
-- WhatsApp Inbox query performance indexes
-- ----------------------------------------------------------------------------
-- Additive migration. No data is rewritten.
-- ============================================================================

-- The main inbox list filters by tenant and orders by latest activity.
create index if not exists whatsapp_conversations_org_last_message_idx
  on public.whatsapp_conversations (organization_id, last_message_at desc nulls last, id desc);

-- Unread counts and the Unread view.
create index if not exists whatsapp_conversations_org_unread_idx
  on public.whatsapp_conversations (organization_id)
  where unread_count > 0;

-- The inbound automation engine loads enabled rules for one tenant.
create index if not exists whatsapp_automation_rules_org_enabled_idx
  on public.whatsapp_automation_rules (organization_id, enabled);

comment on index public.whatsapp_conversations_org_last_message_idx is
  'Serves the tenant conversation list ordered by last_message_at.';

notify pgrst, 'reload schema';
