-- Application / Document / Payment module upgrade (additive)

-- Applications
alter table public.applications
  add column if not exists student_id uuid references public.students(id) on delete set null,
  add column if not exists lead_id uuid references public.leads(id) on delete set null,
  add column if not exists counselor_name text,
  add column if not exists intake text,
  add column if not exists application_reference text,
  add column if not exists university_name text;
create index if not exists applications_org_student_idx on public.applications (organization_id, student_id);
create index if not exists applications_org_ref_idx on public.applications (organization_id, application_reference);

-- Documents
alter table public.documents
  add column if not exists student_id uuid references public.students(id) on delete set null,
  add column if not exists application_id uuid references public.applications(id) on delete set null,
  add column if not exists category text,
  add column if not exists rejection_reason text,
  add column if not exists verified_by uuid references auth.users(id) on delete set null,
  add column if not exists verified_at timestamptz,
  add column if not exists expiry_date date,
  add column if not exists uploaded_by uuid references auth.users(id) on delete set null,
  add column if not exists mime_type text,
  add column if not exists size_bytes bigint,
  add column if not exists storage_bucket text default 'student-documents';
create index if not exists documents_org_student_idx on public.documents (organization_id, student_id);
create index if not exists documents_org_application_idx on public.documents (organization_id, application_id);
create index if not exists documents_org_expiry_idx on public.documents (organization_id, expiry_date);

-- Payments
alter table public.payments
  add column if not exists student_id uuid references public.students(id) on delete set null,
  add column if not exists application_id uuid references public.applications(id) on delete set null,
  add column if not exists payment_method text,
  add column if not exists transaction_reference text,
  add column if not exists collected_amount numeric(12,2),
  add column if not exists outstanding_amount numeric(12,2),
  add column if not exists total_fee numeric(12,2),
  add column if not exists refund_amount numeric(12,2) default 0,
  add column if not exists refund_reason text,
  add column if not exists installment_plan_id uuid,
  add column if not exists installment_number integer;
create index if not exists payments_org_student_idx on public.payments (organization_id, student_id);
create index if not exists payments_org_due_idx on public.payments (organization_id, due_date);

-- Colleges
alter table public.colleges
  add column if not exists duration text,
  add column if not exists intake text,
  add column if not exists commission_notes text;

-- Configurable application stages
create table if not exists public.application_stages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  sort_order integer not null default 0,
  is_default boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, name)
);

-- Document checklist
create table if not exists public.document_checklists (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  course text,
  destination text,
  document_type text not null,
  is_required boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists document_checklists_org_idx on public.document_checklists (organization_id, course, destination);

-- Installment plans
create table if not exists public.payment_installments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  student_id uuid references public.students(id) on delete set null,
  application_id uuid references public.applications(id) on delete set null,
  label text not null,
  amount numeric(12,2) not null default 0,
  due_date date,
  status text not null default 'Pending' check (status in ('Pending','Paid','Overdue','Partially paid','Waived')),
  paid_amount numeric(12,2) not null default 0,
  payment_id uuid references public.payments(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists payment_installments_org_student_idx on public.payment_installments (organization_id, student_id, due_date);

-- Organization billing/GST settings (for receipts)
create table if not exists public.organization_billing_settings (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  legal_name text,
  address text,
  phone text,
  email text,
  gst_registered boolean not null default false,
  gstin text,
  tax_rate numeric(5,2) not null default 0,
  invoice_prefix text default 'VV',
  next_receipt_number integer not null default 1,
  updated_at timestamptz not null default now()
);

alter table public.application_stages enable row level security;
alter table public.document_checklists enable row level security;
alter table public.payment_installments enable row level security;
alter table public.organization_billing_settings enable row level security;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='application_stages' AND policyname='application_stages_select') THEN
    CREATE POLICY application_stages_select ON public.application_stages FOR SELECT TO authenticated USING (organization_id = any(public.current_user_organizations()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='application_stages' AND policyname='application_stages_manage') THEN
    CREATE POLICY application_stages_manage ON public.application_stages FOR ALL TO authenticated USING (public.user_is_org_admin(organization_id)) WITH CHECK (public.user_is_org_admin(organization_id));
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='document_checklists' AND policyname='document_checklists_select') THEN
    CREATE POLICY document_checklists_select ON public.document_checklists FOR SELECT TO authenticated USING (organization_id = any(public.current_user_organizations()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='document_checklists' AND policyname='document_checklists_manage') THEN
    CREATE POLICY document_checklists_manage ON public.document_checklists FOR ALL TO authenticated USING (public.user_is_org_admin(organization_id)) WITH CHECK (public.user_is_org_admin(organization_id));
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='payment_installments' AND policyname='payment_installments_select') THEN
    CREATE POLICY payment_installments_select ON public.payment_installments FOR SELECT TO authenticated USING (organization_id = any(public.current_user_organizations()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='payment_installments' AND policyname='payment_installments_manage') THEN
    CREATE POLICY payment_installments_manage ON public.payment_installments FOR ALL TO authenticated USING (organization_id = any(public.current_user_organizations())) WITH CHECK (organization_id = any(public.current_user_organizations()));
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='organization_billing_settings' AND policyname='organization_billing_settings_select') THEN
    CREATE POLICY organization_billing_settings_select ON public.organization_billing_settings FOR SELECT TO authenticated USING (organization_id = any(public.current_user_organizations()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='organization_billing_settings' AND policyname='organization_billing_settings_manage') THEN
    CREATE POLICY organization_billing_settings_manage ON public.organization_billing_settings FOR ALL TO authenticated USING (public.user_is_org_admin(organization_id)) WITH CHECK (public.user_is_org_admin(organization_id));
  END IF;
END $$;

grant select, insert, update, delete on public.application_stages to authenticated, service_role;
grant select, insert, update, delete on public.document_checklists to authenticated, service_role;
grant select, insert, update, delete on public.payment_installments to authenticated, service_role;
grant select, insert, update, delete on public.organization_billing_settings to authenticated, service_role;

-- Default stages per org
insert into public.application_stages (organization_id, name, sort_order, is_default)
select o.id, v.name, v.sort_order, true
from public.organizations o
cross join (values
  ('Enquiry',1),('Counseling',2),('Application Started',3),('Documents Pending',4),('Documents Verified',5),
  ('Application Submitted',6),('Offer Received',7),('Visa Process',8),('Admission Confirmed',9),('Enrolled',10),('Rejected / Withdrawn',11)
) as v(name,sort_order)
on conflict (organization_id, name) do nothing;

-- ensure private bucket exists (idempotent)
insert into storage.buckets (id, name, public)
values ('student-documents', 'student-documents', false)
on conflict (id) do nothing;
