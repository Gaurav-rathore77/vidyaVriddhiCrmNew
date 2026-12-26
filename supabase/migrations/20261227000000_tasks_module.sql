-- Tasks / To-Do module (additive, org-scoped)

create table if not exists public.task_categories (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  slug text not null,
  is_default boolean not null default false,
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (organization_id, slug)
);

create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  title text not null,
  description text,
  category_id uuid references public.task_categories(id) on delete set null,
  priority text not null default 'Medium' check (priority in ('Low','Medium','High','Urgent')),
  status text not null default 'todo' check (status in ('todo','in_progress','review','done','cancelled')),
  due_at timestamptz,
  assigned_to uuid references auth.users(id) on delete set null,
  created_by uuid not null references auth.users(id) on delete cascade,
  attachment_url text,
  -- links to existing CRM records
  lead_id uuid references public.leads(id) on delete set null,
  student_id uuid references public.students(id) on delete set null,
  application_id uuid references public.applications(id) on delete set null,
  payment_id uuid references public.payments(id) on delete set null,
  conversation_id uuid references public.whatsapp_conversations(id) on delete set null,
  -- recurrence
  is_recurring boolean not null default false,
  recurrence_type text check (recurrence_type in ('daily','weekly','monthly','custom')),
  recurrence_interval integer check (recurrence_interval is null or recurrence_interval > 0),
  recurrence_end_at date,
  next_recurrence_at timestamptz,
  parent_task_id uuid references public.tasks(id) on delete set null,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists tasks_org_status_due_idx on public.tasks (organization_id, status, due_at);
create index if not exists tasks_org_assignee_idx on public.tasks (organization_id, assigned_to, due_at);
create index if not exists tasks_org_created_idx on public.tasks (organization_id, created_at desc);
create index if not exists tasks_org_category_idx on public.tasks (organization_id, category_id);

create table if not exists public.task_comments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  task_id uuid not null references public.tasks(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  comment text not null,
  created_at timestamptz not null default now()
);
create index if not exists task_comments_task_idx on public.task_comments (task_id, created_at);

create table if not exists public.task_activity (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  task_id uuid not null references public.tasks(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  action text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists task_activity_task_idx on public.task_activity (task_id, created_at desc);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null,
  title text not null,
  body text,
  entity_type text,
  entity_id uuid,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists notifications_user_unread_idx on public.notifications (organization_id, user_id, read_at, created_at desc);

-- updated_at trigger
do $$ begin
  if not exists (select 1 from pg_trigger where tgname='tasks_set_updated_at') then
    create trigger tasks_set_updated_at before update on public.tasks for each row execute function public.set_updated_at();
  end if;
end $$;

-- RLS
alter table public.task_categories enable row level security;
alter table public.tasks enable row level security;
alter table public.task_comments enable row level security;
alter table public.task_activity enable row level security;
alter table public.notifications enable row level security;

do $$ begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='task_categories' and policyname='task_categories_select') then
    create policy task_categories_select on public.task_categories for select to authenticated using (organization_id = any(public.current_user_organizations()));
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='task_categories' and policyname='task_categories_manage') then
    create policy task_categories_manage on public.task_categories for all to authenticated using (public.user_is_org_admin(organization_id)) with check (public.user_is_org_admin(organization_id));
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='tasks' and policyname='tasks_select') then
    create policy tasks_select on public.tasks for select to authenticated
      using (organization_id = any(public.current_user_organizations()) and (assigned_to = auth.uid() or created_by = auth.uid() or public.user_is_org_admin(organization_id)));
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='tasks' and policyname='tasks_insert') then
    create policy tasks_insert on public.tasks for insert to authenticated
      with check (organization_id = any(public.current_user_organizations()) and created_by = auth.uid());
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='tasks' and policyname='tasks_update') then
    create policy tasks_update on public.tasks for update to authenticated
      using (organization_id = any(public.current_user_organizations()) and (assigned_to = auth.uid() or created_by = auth.uid() or public.user_is_org_admin(organization_id)))
      with check (organization_id = any(public.current_user_organizations()) and (assigned_to = auth.uid() or created_by = auth.uid() or public.user_is_org_admin(organization_id)));
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='tasks' and policyname='tasks_delete') then
    create policy tasks_delete on public.tasks for delete to authenticated
      using (organization_id = any(public.current_user_organizations()) and (created_by = auth.uid() or public.user_is_org_admin(organization_id)));
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='task_comments' and policyname='task_comments_select') then
    create policy task_comments_select on public.task_comments for select to authenticated using (organization_id = any(public.current_user_organizations()));
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='task_comments' and policyname='task_comments_insert') then
    create policy task_comments_insert on public.task_comments for insert to authenticated with check (organization_id = any(public.current_user_organizations()) and user_id = auth.uid());
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='task_activity' and policyname='task_activity_select') then
    create policy task_activity_select on public.task_activity for select to authenticated using (organization_id = any(public.current_user_organizations()));
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='task_activity' and policyname='task_activity_insert') then
    create policy task_activity_insert on public.task_activity for insert to authenticated with check (organization_id = any(public.current_user_organizations()));
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='notifications' and policyname='notifications_select') then
    create policy notifications_select on public.notifications for select to authenticated using (organization_id = any(public.current_user_organizations()) and user_id = auth.uid());
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='notifications' and policyname='notifications_update') then
    create policy notifications_update on public.notifications for update to authenticated using (organization_id = any(public.current_user_organizations()) and user_id = auth.uid());
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='notifications' and policyname='notifications_insert') then
    create policy notifications_insert on public.notifications for insert to authenticated with check (organization_id = any(public.current_user_organizations()));
  end if;
end $$;

grant select, insert, update, delete on public.task_categories to authenticated, service_role;
grant select, insert, update, delete on public.tasks to authenticated, service_role;
grant select, insert, update, delete on public.task_comments to authenticated, service_role;
grant select, insert, update, delete on public.task_activity to authenticated, service_role;
grant select, insert, update, delete on public.notifications to authenticated, service_role;

-- default categories per org
insert into public.task_categories (organization_id, name, slug, is_default)
select o.id, v.name, v.slug, true
from public.organizations o
cross join (values
  ('Lead follow-up','lead-follow-up'),
  ('Student follow-up','student-follow-up'),
  ('Document verification','document-verification'),
  ('Payment collection','payment-collection'),
  ('Admission work','admission-work'),
  ('Calling','calling'),
  ('Meeting','meeting'),
  ('Internal admin task','internal-admin-task')
) as v(name,slug)
on conflict (organization_id, slug) do nothing;
