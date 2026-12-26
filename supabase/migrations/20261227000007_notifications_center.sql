-- Notifications center upgrade (additive)

alter table public.notifications
  add column if not exists dedupe_key text,
  add column if not exists link text,
  add column if not exists priority text not null default 'normal',
  add column if not exists metadata jsonb not null default '{}'::jsonb;

create unique index if not exists notifications_org_user_dedupe_idx
  on public.notifications (organization_id, user_id, dedupe_key)
  where dedupe_key is not null;

create table if not exists public.notification_preferences (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null,
  in_app boolean not null default true,
  email boolean not null default false,
  whatsapp boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, user_id, type)
);

create table if not exists public.notification_delivery_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  notification_id uuid references public.notifications(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  channel text not null check (channel in ('in_app','email','whatsapp')),
  status text not null check (status in ('pending','sent','failed','skipped')),
  error_message text,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists notification_delivery_logs_notif_idx on public.notification_delivery_logs (notification_id, created_at desc);

alter table public.notification_preferences enable row level security;
alter table public.notification_delivery_logs enable row level security;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='notification_preferences' AND policyname='notification_preferences_select') THEN
    CREATE POLICY notification_preferences_select ON public.notification_preferences FOR SELECT TO authenticated
      USING (organization_id = any(public.current_user_organizations()) AND user_id = auth.uid());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='notification_preferences' AND policyname='notification_preferences_manage') THEN
    CREATE POLICY notification_preferences_manage ON public.notification_preferences FOR ALL TO authenticated
      USING (organization_id = any(public.current_user_organizations()) AND user_id = auth.uid())
      WITH CHECK (organization_id = any(public.current_user_organizations()) AND user_id = auth.uid());
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='notification_delivery_logs' AND policyname='notification_delivery_logs_select') THEN
    CREATE POLICY notification_delivery_logs_select ON public.notification_delivery_logs FOR SELECT TO authenticated
      USING (organization_id = any(public.current_user_organizations()) AND (user_id = auth.uid() OR public.user_is_org_admin(organization_id)));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='notification_delivery_logs' AND policyname='notification_delivery_logs_insert') THEN
    CREATE POLICY notification_delivery_logs_insert ON public.notification_delivery_logs FOR INSERT TO authenticated
      WITH CHECK (organization_id = any(public.current_user_organizations()));
  END IF;
END $$;

grant select, insert, update, delete on public.notification_preferences to authenticated, service_role;
grant select, insert on public.notification_delivery_logs to authenticated, service_role;
