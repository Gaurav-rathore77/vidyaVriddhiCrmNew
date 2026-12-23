-- ============================================================================
-- WhatsApp webhook recovery metadata
-- ----------------------------------------------------------------------------
-- Additive migration for the shared-inbox webhook pipeline.
--
-- event_payload stores only the normalized, minimal event needed for an
-- idempotent retry. It is never the raw Meta webhook body. The table has RLS
-- enabled with no authenticated policies; only service_role can read it.
-- ============================================================================

alter table public.whatsapp_webhook_events
  add column if not exists event_payload jsonb
    check (event_payload is null or jsonb_typeof(event_payload) = 'object'),
  add column if not exists attempt_count integer not null default 0
    check (attempt_count >= 0),
  add column if not exists last_attempt_at timestamptz;

create index if not exists whatsapp_webhook_events_retry_idx
  on public.whatsapp_webhook_events (processing_status, last_attempt_at nulls first)
  where processing_status in ('received', 'failed', 'processing');

comment on column public.whatsapp_webhook_events.event_payload is
  'Minimal normalized webhook event used for idempotent retry; never the raw Meta payload.';
comment on column public.whatsapp_webhook_events.attempt_count is
  'Number of processing attempts for this event.';
comment on column public.whatsapp_webhook_events.last_attempt_at is
  'When processing was last claimed; used to recover stale processing rows.';

notify pgrst, 'reload schema';
