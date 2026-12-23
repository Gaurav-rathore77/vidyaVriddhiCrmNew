-- ============================================================================
-- WhatsApp media messaging
-- ----------------------------------------------------------------------------
-- Additive migration. Adds media metadata to inbox messages and a private
-- storage bucket for downloaded/uploaded WhatsApp media.
--
-- Object paths are organization-scoped:
--   <organization_id>/<incoming|outgoing>/<conversation_id>/<message_id>/<file>
-- ============================================================================

alter table public.whatsapp_messages
  add column if not exists media_mime_type text,
  add column if not exists media_filename text,
  add column if not exists media_size bigint
    check (media_size is null or media_size >= 0),
  add column if not exists media_status text not null default 'none'
    check (media_status in ('none', 'pending', 'stored', 'failed')),
  add column if not exists media_error text;

create index if not exists whatsapp_messages_org_media_status_idx
  on public.whatsapp_messages (organization_id, media_status)
  where media_status in ('pending', 'failed');

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'whatsapp-media',
  'whatsapp-media',
  false,
  104857600,
  array[
    'image/jpeg',
    'image/png',
    'image/webp',
    'application/pdf',
    'text/plain',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'audio/aac',
    'audio/amr',
    'audio/mpeg',
    'audio/mp4',
    'audio/ogg',
    'audio/opus',
    'video/3gpp',
    'video/mp4'
  ]
)
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Organization members can read WhatsApp media" on storage.objects;
create policy "Organization members can read WhatsApp media"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'whatsapp-media'
    and ((storage.foldername(name))[1])::uuid = any(public.current_user_organizations())
  );

drop policy if exists "Organization members can upload WhatsApp media" on storage.objects;
create policy "Organization members can upload WhatsApp media"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'whatsapp-media'
    and ((storage.foldername(name))[1])::uuid = any(public.current_user_organizations())
  );

drop policy if exists "Organization admins can update WhatsApp media" on storage.objects;
create policy "Organization admins can update WhatsApp media"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'whatsapp-media'
    and public.user_is_org_admin(((storage.foldername(name))[1])::uuid)
  )
  with check (
    bucket_id = 'whatsapp-media'
    and public.user_is_org_admin(((storage.foldername(name))[1])::uuid)
  );

drop policy if exists "Organization admins can delete WhatsApp media" on storage.objects;
create policy "Organization admins can delete WhatsApp media"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'whatsapp-media'
    and public.user_is_org_admin(((storage.foldername(name))[1])::uuid)
  );

comment on column public.whatsapp_messages.media_status is
  'none, pending, stored or failed. Signed URLs are generated on read and never stored.';
comment on column public.whatsapp_messages.media_filename is
  'Sanitized display filename. The storage path is separate.';

notify pgrst, 'reload schema';
