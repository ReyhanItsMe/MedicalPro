-- MedicalPro Cloud — bagian 3: kas & RAB, kontak darurat, kalender, notifikasi,
-- audit log, metadata foto, plus trigger updated_at untuk seluruh tabel domain.

create table if not exists public.rab_plans (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  local_id bigint,
  title text not null,
  status text not null default 'DRAFT' check (status in ('DRAFT','APPROVED','REALIZED')),
  total_amount bigint not null default 0,
  created_at timestamptz not null default now(),
  realized_at timestamptz,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create unique index if not exists uq_rab_local on public.rab_plans(school_id, local_id) where local_id is not null;

create table if not exists public.rab_items (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  local_id bigint,
  rab_id uuid references public.rab_plans(id) on delete cascade,
  rab_local_id bigint,
  item_id uuid references public.inventory_items(id) on delete set null,
  item_local_id bigint,
  item_name text not null,
  category text not null,
  unit text not null,
  qty numeric(14,3) not null check (qty > 0),
  unit_price bigint not null check (unit_price >= 0),
  subtotal bigint not null,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create unique index if not exists uq_rabitems_local on public.rab_items(school_id, local_id) where local_id is not null;
create index if not exists idx_rabitems_rab on public.rab_items(rab_id);

create table if not exists public.cash_transactions (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  local_id bigint,
  type text not null check (type in ('INCOME','EXPENSE')),
  category text not null,
  amount bigint not null check (amount > 0),
  description text,
  date date not null,
  ref_rab_id uuid references public.rab_plans(id) on delete set null,
  ref_rab_local_id bigint,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create unique index if not exists uq_cash_local on public.cash_transactions(school_id, local_id) where local_id is not null;
create index if not exists idx_cash_date on public.cash_transactions(school_id, date desc);

create table if not exists public.emergency_contacts (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  local_id bigint,
  name text not null,
  role text,
  channel text not null check (channel in ('WA','CALL')),
  phone text not null,
  note text,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create unique index if not exists uq_econtacts_local on public.emergency_contacts(school_id, local_id) where local_id is not null;
create index if not exists idx_econtacts_order on public.emergency_contacts(school_id, sort_order);

create table if not exists public.calendar_events (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  local_id bigint,
  date date not null,
  title text not null,
  kind text not null check (kind in ('HOLIDAY','REMINDER')),
  note text,
  done boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create unique index if not exists uq_events_local on public.calendar_events(school_id, local_id) where local_id is not null;
create index if not exists idx_events_date on public.calendar_events(school_id, date);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  local_id bigint,
  kind text not null check (kind in ('WARNING','INFO','SUCCESS')),
  title text not null,
  body text,
  page text,
  read_at timestamptz,
  dedupe_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create unique index if not exists uq_notif_local on public.notifications(school_id, local_id) where local_id is not null;
create unique index if not exists uq_notif_dedupe on public.notifications(school_id, dedupe_key) where dedupe_key is not null;
create index if not exists idx_notif_created on public.notifications(school_id, created_at desc);

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  local_id bigint,
  device_name text,
  action text not null,
  target_table text,
  target_id bigint,
  summary text,
  user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists idx_audit_school on public.audit_logs(school_id, created_at desc);
create index if not exists idx_audit_action on public.audit_logs(school_id, action);

-- Metadata foto (berkas fisiknya di Supabase Storage, bucket medicalpro-photos).
create table if not exists public.photos (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  storage_path text not null,
  owner_table text not null,
  owner_id uuid,
  owner_local_id bigint,
  mime_type text not null default 'image/jpeg',
  size_bytes bigint,
  width integer,
  height integer,
  uploaded_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (school_id, storage_path)
);
create index if not exists idx_photos_owner on public.photos(school_id, owner_table, owner_id);

-- ---------- trigger updated_at untuk semua tabel domain ----------
do $$
declare
  t text;
begin
  foreach t in array array[
    'classes','patients','patient_flags','treatments','treatment_items','treatment_handlers',
    'volunteers','duty_schedules','duty_attendances','duty_active_days','duty_holidays','sanction_logs',
    'inventory_items','inventory_batches','stock_mutations','medical_assets',
    'rab_plans','rab_items','cash_transactions','emergency_contacts','calendar_events','notifications'
  ]
  loop
    execute format('drop trigger if exists trg_%s_updated on public.%I', t, t);
    execute format('create trigger trg_%s_updated before update on public.%I for each row execute function public.set_updated_at()', t, t);
  end loop;
end $$;
