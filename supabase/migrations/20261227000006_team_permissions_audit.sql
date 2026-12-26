-- Team management / granular permissions / audit log (additive, preserves existing access)

alter table public.organization_members
  add column if not exists department text,
  add column if not exists manager_user_id uuid references auth.users(id) on delete set null,
  add column if not exists status text not null default 'active' check (status in ('active','inactive')),
  add column if not exists title text,
  add column if not exists invited_at timestamptz,
  add column if not exists joined_at timestamptz,
  add column if not exists updated_at timestamptz not null default now();

alter table public.organization_invitations
  add column if not exists department text,
  add column if not exists manager_user_id uuid references auth.users(id) on delete set null,
  add column if not exists status text not null default 'pending' check (status in ('pending','accepted','revoked','expired')),
  add column if not exists invited_by uuid references auth.users(id) on delete set null,
  add column if not exists revoked_at timestamptz,
  add column if not exists accepted_at timestamptz,
  add column if not exists expires_at timestamptz;

create table if not exists public.permission_roles (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  slug text not null,
  description text,
  is_system boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, slug)
);

create table if not exists public.permission_role_grants (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  role_id uuid not null references public.permission_roles(id) on delete cascade,
  module text not null,
  action text not null,
  scope text not null default 'organization' check (scope in ('own','assigned','team','organization')),
  created_at timestamptz not null default now(),
  unique (role_id, module, action, scope)
);
create index if not exists permission_role_grants_role_idx on public.permission_role_grants (role_id);

create table if not exists public.organization_member_permissions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  module text not null,
  action text not null,
  scope text not null default 'organization' check (scope in ('own','assigned','team','organization')),
  allow boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (organization_id, user_id, module, action, scope)
);
create index if not exists organization_member_permissions_user_idx on public.organization_member_permissions (organization_id, user_id);

-- append-only audit log
create table if not exists public.crm_audit_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  entity_type text not null,
  entity_id uuid,
  action text not null,
  old_values jsonb,
  new_values jsonb,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists crm_audit_logs_org_created_idx on public.crm_audit_logs (organization_id, created_at desc);
create index if not exists crm_audit_logs_entity_idx on public.crm_audit_logs (organization_id, entity_type, entity_id, created_at desc);

alter table public.permission_roles enable row level security;
alter table public.permission_role_grants enable row level security;
alter table public.organization_member_permissions enable row level security;
alter table public.crm_audit_logs enable row level security;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='permission_roles' AND policyname='permission_roles_select') THEN
    CREATE POLICY permission_roles_select ON public.permission_roles FOR SELECT TO authenticated USING (organization_id = any(public.current_user_organizations()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='permission_roles' AND policyname='permission_roles_manage') THEN
    CREATE POLICY permission_roles_manage ON public.permission_roles FOR ALL TO authenticated USING (public.user_is_org_admin(organization_id)) WITH CHECK (public.user_is_org_admin(organization_id));
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='permission_role_grants' AND policyname='permission_role_grants_select') THEN
    CREATE POLICY permission_role_grants_select ON public.permission_role_grants FOR SELECT TO authenticated USING (organization_id = any(public.current_user_organizations()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='permission_role_grants' AND policyname='permission_role_grants_manage') THEN
    CREATE POLICY permission_role_grants_manage ON public.permission_role_grants FOR ALL TO authenticated USING (public.user_is_org_admin(organization_id)) WITH CHECK (public.user_is_org_admin(organization_id));
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='organization_member_permissions' AND policyname='organization_member_permissions_select') THEN
    CREATE POLICY organization_member_permissions_select ON public.organization_member_permissions FOR SELECT TO authenticated
      USING (organization_id = any(public.current_user_organizations()) AND (user_id = auth.uid() OR public.user_is_org_admin(organization_id)));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='organization_member_permissions' AND policyname='organization_member_permissions_manage') THEN
    CREATE POLICY organization_member_permissions_manage ON public.organization_member_permissions FOR INSERT TO authenticated
      WITH CHECK (public.user_is_org_admin(organization_id) AND user_id <> auth.uid());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='organization_member_permissions' AND policyname='organization_member_permissions_update') THEN
    CREATE POLICY organization_member_permissions_update ON public.organization_member_permissions FOR UPDATE TO authenticated
      USING (public.user_is_org_admin(organization_id) AND user_id <> auth.uid())
      WITH CHECK (public.user_is_org_admin(organization_id) AND user_id <> auth.uid());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='organization_member_permissions' AND policyname='organization_member_permissions_delete') THEN
    CREATE POLICY organization_member_permissions_delete ON public.organization_member_permissions FOR DELETE TO authenticated
      USING (public.user_is_org_admin(organization_id) AND user_id <> auth.uid());
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='crm_audit_logs' AND policyname='crm_audit_logs_select') THEN
    CREATE POLICY crm_audit_logs_select ON public.crm_audit_logs FOR SELECT TO authenticated
      USING (organization_id = any(public.current_user_organizations()) AND public.user_is_org_admin(organization_id));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='crm_audit_logs' AND policyname='crm_audit_logs_insert') THEN
    CREATE POLICY crm_audit_logs_insert ON public.crm_audit_logs FOR INSERT TO authenticated
      WITH CHECK (organization_id = any(public.current_user_organizations()));
  END IF;
  -- no update/delete policies: append-only for authenticated users
END $$;

grant select, insert, update, delete on public.permission_roles to authenticated, service_role;
grant select, insert, update, delete on public.permission_role_grants to authenticated, service_role;
grant select, insert, update, delete on public.organization_member_permissions to authenticated, service_role;
grant select, insert on public.crm_audit_logs to authenticated, service_role;

-- Backfill existing members (preserve access)
update public.organization_members set status = 'active' where status is null;
update public.organization_members set joined_at = coalesce(joined_at, created_at) where joined_at is null;

-- Seed default roles per org (idempotent)
insert into public.permission_roles (organization_id, name, slug, description, is_system)
select o.id, v.name, v.slug, v.description, true
from public.organizations o
cross join (values
  ('Owner','owner','Full organization access'),
  ('Admin','admin','Administrative access'),
  ('Manager','manager','Team management access'),
  ('Counselor','counselor','Assigned records access'),
  ('Staff','staff','Limited staff access')
) as v(name,slug,description)
on conflict (organization_id, slug) do nothing;

-- Owner/Admin grants: full manage access (matches existing behavior)
insert into public.permission_role_grants (organization_id, role_id, module, action, scope)
select r.organization_id, r.id, m.module, a.action, 'organization'
from public.permission_roles r
cross join (values ('dashboard'),('leads'),('students'),('applications'),('documents'),('payments'),('whatsapp'),('attendance'),('leave'),('tasks'),('meetings'),('reports'),('team'),('settings')) as m(module)
cross join (values ('view'),('create'),('edit'),('delete'),('export'),('approve'),('assign'),('manage')) as a(action)
where r.slug in ('owner','admin')
on conflict (role_id, module, action, scope) do nothing;

-- Manager grants (team scope)
insert into public.permission_role_grants (organization_id, role_id, module, action, scope)
select r.organization_id, r.id, m.module, a.action, 'team'
from public.permission_roles r
cross join (values ('dashboard'),('leads'),('students'),('applications'),('documents'),('payments'),('whatsapp'),('attendance'),('leave'),('tasks'),('meetings'),('reports'),('team')) as m(module)
cross join (values ('view'),('create'),('edit'),('export'),('approve'),('assign')) as a(action)
where r.slug = 'manager'
on conflict (role_id, module, action, scope) do nothing;

-- Counselor/Staff base grants (assigned/own scope) - non-destructive defaults
insert into public.permission_role_grants (organization_id, role_id, module, action, scope)
select r.organization_id, r.id, m.module, a.action, 'assigned'
from public.permission_roles r
cross join (values ('leads'),('students'),('applications'),('documents'),('tasks'),('meetings'),('whatsapp')) as m(module)
cross join (values ('view'),('create'),('edit')) as a(action)
where r.slug in ('counselor','staff')
on conflict (role_id, module, action, scope) do nothing;
