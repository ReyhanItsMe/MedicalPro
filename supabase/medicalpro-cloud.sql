-- MedicalPro Cloud — gabungan seluruh migrasi (idempoten, aman dijalankan ulang).
-- Hasil akhir: 31 tabel, 117 policy RLS, 1 bucket storage, 13 fungsi/RPC.
-- MedicalPro Cloud (Supabase) — bagian 1: sekolah, anggota, perangkat, lisensi, pengaturan.
-- Semua tabel domain memakai pola: id uuid (kunci cloud), school_id (tenant),
-- local_id (id INTEGER dari SQLite di perangkat), updated_at + deleted_at (sinkronisasi).

create extension if not exists pgcrypto;

create or replace function public.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- Profil sekolah (satu baris per UKS/sekolah/instansi).
create table if not exists public.schools (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  level text not null check (level in ('SD','SMP','SMA','SMK','KULIAH')),
  academic_year text,
  advisor_name text,
  city text,
  address text,
  logo_path text,
  license_code text,
  license_tier text check (license_tier in ('SCHOOL','PMR')),
  cloud_plan text not null default 'OFFLINE' check (cloud_plan in ('OFFLINE','CLOUD')),
  cloud_active_until timestamptz,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

-- Anggota sekolah: menautkan akun Supabase Auth ke sekolah.
create table if not exists public.school_members (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'VOLUNTEER' check (role in ('OWNER','ADVISOR','VOLUNTEER')),
  display_name text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (school_id, user_id)
);
create index if not exists idx_members_user on public.school_members(user_id);
create index if not exists idx_members_school on public.school_members(school_id);

-- Perangkat yang ikut sinkron (Host laptop UKS / HP relawan / web).
create table if not exists public.devices (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  device_name text not null,
  platform text check (platform in ('ANDROID','WINDOWS','LINUX','MACOS','WEB')),
  device_role text not null default 'CLIENT' check (device_role in ('HOST','CLIENT')),
  app_version text,
  user_id uuid references auth.users(id) on delete set null,
  last_seen_at timestamptz not null default now(),
  is_revoked boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (school_id, device_name)
);

-- Riwayat kode lisensi per sekolah (kode asli Ed25519 disimpan apa adanya).
create table if not exists public.licenses (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  code text not null,
  license_id text,
  tier text not null check (tier in ('SCHOOL','PMR')),
  issued_at date,
  activated_at timestamptz not null default now(),
  activated_by uuid references auth.users(id) on delete set null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (school_id, code)
);

-- app_settings lokal (key/value) jadi per sekolah.
create table if not exists public.school_settings (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  key text not null,
  value text,
  updated_at timestamptz not null default now(),
  unique (school_id, key)
);

-- Posisi sinkronisasi tiap perangkat per tabel.
create table if not exists public.sync_state (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  device_id uuid references public.devices(id) on delete cascade,
  table_name text not null,
  last_local_id bigint,
  last_synced_at timestamptz not null default now(),
  unique (device_id, table_name)
);

-- ---------- helper keamanan (dipakai RLS) ----------
create or replace function public.is_school_member(target_school uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.school_members m
    where m.school_id = target_school
      and m.user_id = auth.uid()
      and m.is_active
  );
$$;

create or replace function public.is_school_admin(target_school uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.school_members m
    where m.school_id = target_school
      and m.user_id = auth.uid()
      and m.is_active
      and m.role in ('OWNER','ADVISOR')
  );
$$;

create or replace function public.my_school_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select m.school_id from public.school_members m
  where m.user_id = auth.uid() and m.is_active;
$$;

create or replace function public.my_school_id() returns uuid
language sql stable security definer set search_path = public as $$
  select m.school_id from public.school_members m
  where m.user_id = auth.uid() and m.is_active
  order by m.created_at
  limit 1;
$$;

create trigger trg_schools_updated before update on public.schools
  for each row execute function public.set_updated_at();
create trigger trg_members_updated before update on public.school_members
  for each row execute function public.set_updated_at();
create trigger trg_devices_updated before update on public.devices
  for each row execute function public.set_updated_at();
create trigger trg_licenses_updated before update on public.licenses
  for each row execute function public.set_updated_at();
create trigger trg_settings_updated before update on public.school_settings
  for each row execute function public.set_updated_at();
-- MedicalPro Cloud — bagian 2: kelas, pasien, kunjungan, relawan/piket, inventaris, alat medis.
-- Catatan sinkronisasi: relasi memakai uuid (kunci cloud) + kolom `<relasi>_local_id`
-- (nilai INTEGER dari SQLite di perangkat) supaya sync bisa berjalan bertahap.

-- ---------- Kelas & pasien ----------
create table if not exists public.classes (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  local_id bigint,
  name text not null,
  grade text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create unique index if not exists uq_classes_local on public.classes(school_id, local_id) where local_id is not null;
create unique index if not exists uq_classes_name on public.classes(school_id, lower(name)) where deleted_at is null;

create table if not exists public.patients (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  local_id bigint,
  class_id uuid references public.classes(id) on delete set null,
  class_local_id bigint,
  qr_code text,
  full_name text not null,
  allergies text,
  emergency_contact text,
  blood_type text,
  medical_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create unique index if not exists uq_patients_local on public.patients(school_id, local_id) where local_id is not null;
create unique index if not exists uq_patients_qr on public.patients(school_id, qr_code) where qr_code is not null;
create index if not exists idx_patients_school on public.patients(school_id, updated_at);
create index if not exists idx_patients_class on public.patients(class_id);

create table if not exists public.patient_flags (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  local_id bigint,
  patient_id uuid references public.patients(id) on delete cascade,
  patient_local_id bigint,
  kind text not null check (kind in ('DOCTOR','OBSERVE','ALLERGY','OTHER')),
  note text,
  created_at timestamptz not null default now(),
  cleared_at timestamptz,
  cleared_by text,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create unique index if not exists uq_pflags_local on public.patient_flags(school_id, local_id) where local_id is not null;
create index if not exists idx_pflags_patient on public.patient_flags(patient_id, cleared_at);

-- ---------- Kunjungan / rekam medis ----------
create table if not exists public.treatments (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  local_id bigint,
  patient_id uuid references public.patients(id) on delete cascade,
  patient_local_id bigint,
  complaint text not null,
  action_note text,
  check_in_at timestamptz not null,
  check_out_at timestamptz,
  duration_minutes integer,
  status text not null default 'RESTING' check (status in ('RESTING','DONE')),
  created_by_device text,
  spo2 integer,
  systolic integer,
  diastolic integer,
  pulse integer,
  temperature numeric(4,1),
  respiration integer,
  triage text check (triage in ('RINGAN','SEDANG','BERAT','RUJUK')),
  referral text,
  vitals_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create unique index if not exists uq_treatments_local on public.treatments(school_id, local_id) where local_id is not null;
create index if not exists idx_treatments_checkin on public.treatments(school_id, check_in_at desc);
create index if not exists idx_treatments_patient on public.treatments(patient_id);
create index if not exists idx_treatments_status on public.treatments(school_id, status);

create table if not exists public.treatment_items (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  local_id bigint,
  treatment_id uuid references public.treatments(id) on delete cascade,
  treatment_local_id bigint,
  item_id uuid,
  item_local_id bigint,
  qty_used numeric(14,3) not null check (qty_used > 0),
  unit text,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create unique index if not exists uq_titems_local on public.treatment_items(school_id, local_id) where local_id is not null;
create index if not exists idx_titems_treatment on public.treatment_items(treatment_id);

create table if not exists public.volunteers (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  local_id bigint,
  patient_id uuid references public.patients(id) on delete set null,
  patient_local_id bigint,
  qr_code text,
  full_name text not null,
  whatsapp text,
  photo_path text,
  role_title text,
  grade_level text,
  is_advisor boolean not null default false,
  advisor_note text,
  joined_at date,
  notes text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create unique index if not exists uq_volunteers_local on public.volunteers(school_id, local_id) where local_id is not null;
create unique index if not exists uq_volunteers_qr on public.volunteers(school_id, qr_code) where qr_code is not null;

create table if not exists public.treatment_handlers (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  treatment_id uuid references public.treatments(id) on delete cascade,
  treatment_local_id bigint,
  volunteer_id uuid references public.volunteers(id) on delete cascade,
  volunteer_local_id bigint,
  updated_at timestamptz not null default now(),
  unique (treatment_id, volunteer_id)
);

-- ---------- Piket & presensi ----------
create table if not exists public.duty_schedules (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  local_id bigint,
  volunteer_id uuid references public.volunteers(id) on delete cascade,
  volunteer_local_id bigint,
  day_of_week integer not null check (day_of_week between 1 and 7),
  start_time text not null,
  end_time text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (volunteer_id, day_of_week)
);

create table if not exists public.duty_attendances (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  local_id bigint,
  volunteer_id uuid references public.volunteers(id) on delete cascade,
  volunteer_local_id bigint,
  date date not null,
  status text not null check (status in ('PRESENT','LATE','EXCUSED','SWAPPED','ABSENT')),
  scanned_at timestamptz,
  note text,
  swap_with_id uuid references public.volunteers(id) on delete set null,
  is_auto boolean not null default false,
  cleared boolean not null default false,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (volunteer_id, date)
);
create index if not exists idx_attendance_date on public.duty_attendances(school_id, date desc);

create table if not exists public.duty_active_days (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  date date not null,
  updated_at timestamptz not null default now(),
  unique (school_id, date)
);

create table if not exists public.duty_holidays (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  date date not null,
  note text,
  updated_at timestamptz not null default now(),
  unique (school_id, date)
);

create table if not exists public.sanction_logs (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  local_id bigint,
  volunteer_id uuid references public.volunteers(id) on delete cascade,
  volunteer_local_id bigint,
  period_key text not null,
  absence_count integer not null,
  level text not null check (level in ('LIGHT','MEDIUM','HEAVY')),
  sanction_text text not null,
  resolved boolean not null default false,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create unique index if not exists uq_sanctions_local on public.sanction_logs(school_id, local_id) where local_id is not null;
create index if not exists idx_sanctions_vol on public.sanction_logs(volunteer_id, period_key);

-- ---------- Inventaris (FEFO) ----------
create table if not exists public.inventory_items (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  local_id bigint,
  name text not null,
  category text not null,
  unit text not null,
  conversion_note text,
  unit_price bigint not null default 0 check (unit_price >= 0),
  min_stock numeric(14,3) not null default 0 check (min_stock >= 0),
  photo_path text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create unique index if not exists uq_items_local on public.inventory_items(school_id, local_id) where local_id is not null;
create index if not exists idx_items_school on public.inventory_items(school_id, category);

create table if not exists public.inventory_batches (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  local_id bigint,
  item_id uuid references public.inventory_items(id) on delete cascade,
  item_local_id bigint,
  batch_code text,
  qty_remaining numeric(14,3) not null default 0 check (qty_remaining >= 0),
  expired_date date,
  received_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create unique index if not exists uq_batches_local on public.inventory_batches(school_id, local_id) where local_id is not null;
create index if not exists idx_batches_fefo on public.inventory_batches(item_id, expired_date);

create table if not exists public.stock_mutations (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  local_id bigint,
  item_id uuid references public.inventory_items(id) on delete cascade,
  item_local_id bigint,
  batch_id uuid references public.inventory_batches(id) on delete set null,
  batch_local_id bigint,
  type text not null check (type in ('IN','OUT','ADJUST','RAB','DISPOSE')),
  qty numeric(14,3) not null,
  ref_id bigint,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create unique index if not exists uq_mutations_local on public.stock_mutations(school_id, local_id) where local_id is not null;
create index if not exists idx_mutations_item on public.stock_mutations(item_id, created_at desc);
create index if not exists idx_mutations_date on public.stock_mutations(school_id, created_at desc);

create table if not exists public.medical_assets (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  local_id bigint,
  name text not null,
  kind text not null check (kind in ('OKSIGEN','ALAT','LAIN')),
  qty numeric(14,3) not null default 0 check (qty >= 0),
  unit text not null default 'unit',
  min_qty numeric(14,3) not null default 1,
  capacity_note text,
  location text,
  note text,
  last_checked_at timestamptz,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create unique index if not exists uq_assets_local on public.medical_assets(school_id, local_id) where local_id is not null;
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
-- MedicalPro Cloud — bagian 4: Row Level Security.
-- Aturan: anggota sekolah boleh baca/tulis data sekolahnya; hapus permanen &
-- perubahan identitas sekolah hanya untuk OWNER/ADVISOR. Peran anon ditutup total.

-- ---------- tabel domain (memakai kolom school_id) ----------
do $$
declare
  t text;
begin
  foreach t in array array[
    'classes','patients','patient_flags','treatments','treatment_items','treatment_handlers',
    'volunteers','duty_schedules','duty_attendances','duty_active_days','duty_holidays','sanction_logs',
    'inventory_items','inventory_batches','stock_mutations','medical_assets',
    'rab_plans','rab_items','cash_transactions','emergency_contacts','calendar_events',
    'notifications','photos','school_settings','sync_state','devices'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_baca', t);
    execute format('drop policy if exists %I on public.%I', t || '_tambah', t);
    execute format('drop policy if exists %I on public.%I', t || '_ubah', t);
    execute format('drop policy if exists %I on public.%I', t || '_hapus', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.is_school_member(school_id))', t || '_baca', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (public.is_school_member(school_id))', t || '_tambah', t);
    execute format('create policy %I on public.%I for update to authenticated using (public.is_school_member(school_id)) with check (public.is_school_member(school_id))', t || '_ubah', t);
    execute format('create policy %I on public.%I for delete to authenticated using (public.is_school_admin(school_id))', t || '_hapus', t);
  end loop;
end $$;

-- audit_logs: hanya boleh ditambah & dibaca, tidak boleh diubah/dihapus anggota.
alter table public.audit_logs enable row level security;
drop policy if exists audit_logs_baca on public.audit_logs;
drop policy if exists audit_logs_tambah on public.audit_logs;
create policy audit_logs_baca on public.audit_logs
  for select to authenticated using (public.is_school_member(school_id));
create policy audit_logs_tambah on public.audit_logs
  for insert to authenticated with check (public.is_school_member(school_id));

-- ---------- schools ----------
alter table public.schools enable row level security;
drop policy if exists schools_baca on public.schools;
drop policy if exists schools_ubah on public.schools;
create policy schools_baca on public.schools
  for select to authenticated using (public.is_school_member(id));
create policy schools_ubah on public.schools
  for update to authenticated using (public.is_school_admin(id)) with check (public.is_school_admin(id));

-- ---------- school_members ----------
alter table public.school_members enable row level security;
drop policy if exists members_baca on public.school_members;
drop policy if exists members_ubah on public.school_members;
drop policy if exists members_tambah on public.school_members;
drop policy if exists members_hapus on public.school_members;
create policy members_baca on public.school_members
  for select to authenticated using (public.is_school_member(school_id) or user_id = auth.uid());
create policy members_tambah on public.school_members
  for insert to authenticated with check (public.is_school_admin(school_id));
create policy members_ubah on public.school_members
  for update to authenticated using (public.is_school_admin(school_id)) with check (public.is_school_admin(school_id));
create policy members_hapus on public.school_members
  for delete to authenticated using (public.is_school_admin(school_id) and user_id <> auth.uid());

-- ---------- licenses ----------
alter table public.licenses enable row level security;
drop policy if exists licenses_baca on public.licenses;
drop policy if exists licenses_tambah on public.licenses;
drop policy if exists licenses_ubah on public.licenses;
create policy licenses_baca on public.licenses
  for select to authenticated using (public.is_school_member(school_id));
create policy licenses_tambah on public.licenses
  for insert to authenticated with check (public.is_school_admin(school_id));
create policy licenses_ubah on public.licenses
  for update to authenticated using (public.is_school_admin(school_id)) with check (public.is_school_admin(school_id));

-- ---------- hak akses tabel ----------
revoke all on all tables in schema public from anon;
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
-- MedicalPro Cloud — bagian 5: Storage (foto privat) + fungsi bantu (RPC) untuk app.

-- ---------- Storage: bucket privat, path wajib diawali <school_id>/ ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('medicalpro-photos', 'medicalpro-photos', false, 5242880,
        array['image/jpeg','image/png','image/webp'])
on conflict (id) do update
  set public = false, file_size_limit = 5242880,
      allowed_mime_types = array['image/jpeg','image/png','image/webp'];

create or replace function public.storage_school_id(object_name text) returns uuid
language plpgsql immutable as $$
declare
  head text;
begin
  head := split_part(object_name, '/', 1);
  begin
    return head::uuid;
  exception when others then
    return null;
  end;
end;
$$;

drop policy if exists photos_obj_baca on storage.objects;
drop policy if exists photos_obj_unggah on storage.objects;
drop policy if exists photos_obj_ubah on storage.objects;
drop policy if exists photos_obj_hapus on storage.objects;

create policy photos_obj_baca on storage.objects
  for select to authenticated
  using (bucket_id = 'medicalpro-photos' and public.is_school_member(public.storage_school_id(name)));
create policy photos_obj_unggah on storage.objects
  for insert to authenticated
  with check (bucket_id = 'medicalpro-photos' and public.is_school_member(public.storage_school_id(name)));
create policy photos_obj_ubah on storage.objects
  for update to authenticated
  using (bucket_id = 'medicalpro-photos' and public.is_school_member(public.storage_school_id(name)))
  with check (bucket_id = 'medicalpro-photos' and public.is_school_member(public.storage_school_id(name)));
create policy photos_obj_hapus on storage.objects
  for delete to authenticated
  using (bucket_id = 'medicalpro-photos' and public.is_school_admin(public.storage_school_id(name)));

-- ---------- RPC: buat sekolah baru (user otomatis jadi OWNER) ----------
create or replace function public.create_school(
  p_name text,
  p_level text,
  p_city text default null,
  p_advisor text default null,
  p_academic_year text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  new_id uuid;
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'harus login' using errcode = '42501';
  end if;
  if p_level not in ('SD','SMP','SMA','SMK','KULIAH') then
    raise exception 'jenjang tidak valid: %', p_level using errcode = '22023';
  end if;

  insert into public.schools (name, level, city, advisor_name, academic_year)
  values (p_name, p_level, p_city, p_advisor, p_academic_year)
  returning id into new_id;

  insert into public.school_members (school_id, user_id, role, display_name)
  values (new_id, uid, 'OWNER', coalesce(p_advisor, split_part(auth.email(), '@', 1)));

  insert into public.school_settings (school_id, key, value) values
    (new_id, 'scanner_mode', 'PATIENT'),
    (new_id, 'capacity_warning', 'true'),
    (new_id, 'fefo_enabled', 'true');

  return new_id;
end;
$$;

-- ---------- RPC: gabung sekolah dengan kode lisensi aktif ----------
create or replace function public.join_school_with_code(p_code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  target uuid;
begin
  if uid is null then
    raise exception 'harus login' using errcode = '42501';
  end if;

  select school_id into target
  from public.licenses
  where code = p_code and is_active
  order by activated_at desc
  limit 1;

  if target is null then
    raise exception 'kode lisensi tidak aktif' using errcode = '22023';
  end if;

  insert into public.school_members (school_id, user_id, role, display_name)
  values (target, uid, 'VOLUNTEER', split_part(auth.email(), '@', 1))
  on conflict (school_id, user_id) do nothing;

  return target;
end;
$$;

-- ---------- RPC: daftar sekolah milik user ----------
create or replace function public.my_schools()
returns table (id uuid, name text, level text, role text, cloud_plan text, cloud_active_until timestamptz)
language sql stable security definer set search_path = public as $$
  select s.id, s.name, s.level, m.role, s.cloud_plan, s.cloud_active_until
  from public.schools s
  join public.school_members m on m.school_id = s.id
  where m.user_id = auth.uid() and m.is_active and s.deleted_at is null
  order by s.name;
$$;

-- ---------- RPC: ringkasan dasbor (dipakai kartu statistik) ----------
create or replace function public.school_summary(p_school uuid)
returns json
language plpgsql stable security definer set search_path = public as $$
declare
  result json;
begin
  if not public.is_school_member(p_school) then
    raise exception 'akses ditolak' using errcode = '42501';
  end if;

  select json_build_object(
    'patients', (select count(*) from public.patients where school_id = p_school and deleted_at is null),
    'volunteers', (select count(*) from public.volunteers where school_id = p_school and is_active and deleted_at is null),
    'treatments_total', (select count(*) from public.treatments where school_id = p_school and deleted_at is null),
    'treatments_today', (select count(*) from public.treatments
                          where school_id = p_school and deleted_at is null
                            and check_in_at >= date_trunc('day', now())),
    'resting', (select count(*) from public.treatments
                 where school_id = p_school and status = 'RESTING' and deleted_at is null),
    'items', (select count(*) from public.inventory_items where school_id = p_school and deleted_at is null),
    'low_stock', (
      select count(*) from (
        select i.id
        from public.inventory_items i
        left join public.inventory_batches b on b.item_id = i.id and b.deleted_at is null
        where i.school_id = p_school and i.deleted_at is null
        group by i.id, i.min_stock
        having coalesce(sum(b.qty_remaining), 0) <= i.min_stock
      ) s),
    'expiring_30d', (select count(*) from public.inventory_batches
                      where school_id = p_school and deleted_at is null and qty_remaining > 0
                        and expired_date is not null
                        and expired_date <= (current_date + interval '30 days')),
    'cash_balance', (
      select coalesce(sum(case when type = 'INCOME' then amount else -amount end), 0)
      from public.cash_transactions where school_id = p_school and deleted_at is null),
    'rab_pending', (select count(*) from public.rab_plans where school_id = p_school and status = 'DRAFT' and deleted_at is null),
    'unread_notifications', (select count(*) from public.notifications
                              where school_id = p_school and read_at is null and deleted_at is null),
    'generated_at', now()
  ) into result;

  return result;
end;
$$;

grant execute on function public.create_school(text, text, text, text, text) to authenticated;
grant execute on function public.join_school_with_code(text) to authenticated;
grant execute on function public.my_schools() to authenticated;
grant execute on function public.school_summary(uuid) to authenticated;
-- MedicalPro Cloud — bagian 6: idempotensi sinkronisasi + realtime multi-perangkat.

-- processed_requests: kunci idempoten agar satu kiriman sync tidak diproses dua kali
-- saat perangkat online/offline bergantian (mirror tabel lokal processed_requests).
create table if not exists public.processed_requests (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  request_id text not null,
  device_name text,
  action text not null,
  status text not null default 'DONE' check (status in ('DONE','FAILED')),
  payload_hash text,
  created_at timestamptz not null default now()
);
create unique index if not exists uq_processed_request on public.processed_requests(school_id, request_id);
create index if not exists idx_processed_created on public.processed_requests(school_id, created_at desc);
alter table public.processed_requests enable row level security;
drop policy if exists processed_baca on public.processed_requests;
drop policy if exists processed_tambah on public.processed_requests;
create policy processed_baca on public.processed_requests
  for select to authenticated using (public.is_school_member(school_id));
create policy processed_tambah on public.processed_requests
  for insert to authenticated with check (public.is_school_member(school_id));

-- Realtime: perubahan langsung tersiar ke perangkat lain dalam satu sekolah.
do $$
declare
  t text;
begin
  foreach t in array array[
    'treatments','patients','duty_attendances','inventory_batches','stock_mutations',
    'cash_transactions','notifications','medical_assets','volunteers'
  ]
  loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
              when others then null;
    end;
  end loop;
end $$;
-- MedicalPro Cloud — bagian 7: alur "client" (perangkat kedua dan seterusnya).
-- Owner membuat sekolah + mengaktifkan kode lisensi; perangkat lain (client) login,
-- bergabung memakai kode lisensi itu, lalu mendaftarkan dirinya sebagai CLIENT.

-- ---------- aktivasi kode lisensi oleh OWNER/ADVISOR ----------
create or replace function public.activate_license(
  p_code text,
  p_tier text default 'SCHOOL',
  p_license_id text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  sid uuid;
  lic_id uuid;
begin
  if uid is null then
    raise exception 'harus login' using errcode = '42501';
  end if;

  sid := public.my_school_id();
  if sid is null then
    raise exception 'akun belum terhubung ke sekolah' using errcode = '22023';
  end if;
  if not public.is_school_admin(sid) then
    raise exception 'hanya OWNER/ADVISOR yang boleh mengaktifkan lisensi' using errcode = '42501';
  end if;
  if p_tier not in ('SCHOOL','PMR') then
    raise exception 'tier tidak valid: %', p_tier using errcode = '22023';
  end if;
  if coalesce(trim(p_code), '') = '' then
    raise exception 'kode lisensi kosong' using errcode = '22023';
  end if;

  insert into public.licenses (school_id, code, license_id, tier, activated_by)
  values (sid, trim(p_code), p_license_id, p_tier, uid)
  on conflict (school_id, code) do update
    set is_active = true, tier = excluded.tier,
        license_id = coalesce(excluded.license_id, public.licenses.license_id)
  returning id into lic_id;

  update public.schools
     set license_code = trim(p_code), license_tier = p_tier
   where id = sid;

  return lic_id;
end;
$$;

-- ---------- pendaftaran perangkat client ----------
-- Upsert berdasarkan nama perangkat, jadi HP yang sama tidak menumpuk baris baru.
create or replace function public.register_device(
  p_device_name text,
  p_platform text default 'ANDROID'
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  sid uuid;
  did uuid;
  nama text := nullif(trim(p_device_name), '');
begin
  if uid is null then
    raise exception 'harus login' using errcode = '42501';
  end if;

  sid := public.my_school_id();
  if sid is null then
    raise exception 'akun belum terhubung ke sekolah' using errcode = '22023';
  end if;
  if p_platform not in ('ANDROID','WINDOWS','LINUX','MACOS','WEB') then
    raise exception 'platform tidak valid: %', p_platform using errcode = '22023';
  end if;
  if nama is null then
    raise exception 'nama perangkat kosong' using errcode = '22023';
  end if;

  insert into public.devices (school_id, device_name, platform, device_role, user_id, last_seen_at)
  values (sid, nama, p_platform, 'CLIENT', uid, now())
  on conflict (school_id, device_name) do update
    set platform = excluded.platform,
        user_id = excluded.user_id,
        device_role = case when public.devices.device_role = 'HOST' then 'HOST' else 'CLIENT' end,
        last_seen_at = now(),
        is_revoked = false
  returning id into did;

  return did;
end;
$$;

-- ---------- satu panggilan untuk client setelah login ----------
create or replace function public.client_bootstrap()
returns json
language plpgsql stable security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  sid uuid;
  hasil json;
begin
  if uid is null then
    raise exception 'harus login' using errcode = '42501';
  end if;
  sid := public.my_school_id();
  if sid is null then
    raise exception 'akun belum terhubung ke sekolah' using errcode = '22023';
  end if;

  select json_build_object(
    'school_id', s.id,
    'school_name', s.name,
    'level', s.level,
    'role', m.role,
    'cloud_plan', s.cloud_plan,
    'license_tier', s.license_tier,
    'settings', coalesce((
      select json_object_agg(k.key, k.value) from public.school_settings k where k.school_id = s.id
    ), '{}'::json),
    'devices', coalesce((
      select json_agg(json_build_object('name', d.device_name, 'platform', d.platform,
                                        'role', d.device_role, 'last_seen_at', d.last_seen_at)
                      order by d.last_seen_at desc)
      from public.devices d where d.school_id = s.id and d.is_revoked = false
    ), '[]'::json)
  )
  into hasil
  from public.schools s
  join public.school_members m on m.school_id = s.id
  where s.id = sid and m.user_id = uid and m.is_active;

  return hasil;
end;
$$;

grant execute on function public.activate_license(text, text, text) to authenticated;
grant execute on function public.register_device(text, text) to authenticated;
grant execute on function public.client_bootstrap() to authenticated;
-- MedicalPro Cloud — bagian 8: identitas perangkat per akun.
-- Sebelumnya `devices` unik pada (school_id, device_name), sehingga dua relawan yang
-- memakai browser/HP dengan nama sama saling menimpa. Identitas perangkat kini
-- memperhitungkan akun pemakainya: (school_id, device_name, user_id).

alter table public.devices drop constraint if exists devices_school_id_device_name_key;

alter table public.devices
  add constraint devices_identitas unique nulls not distinct (school_id, device_name, user_id);

create or replace function public.register_device(
  p_device_name text,
  p_platform text default 'ANDROID'
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  sid uuid;
  did uuid;
  nama text := nullif(trim(p_device_name), '');
begin
  if uid is null then
    raise exception 'harus login' using errcode = '42501';
  end if;

  sid := public.my_school_id();
  if sid is null then
    raise exception 'akun belum terhubung ke sekolah' using errcode = '22023';
  end if;
  if p_platform not in ('ANDROID','WINDOWS','LINUX','MACOS','WEB') then
    raise exception 'platform tidak valid: %', p_platform using errcode = '22023';
  end if;
  if nama is null then
    raise exception 'nama perangkat kosong' using errcode = '22023';
  end if;

  insert into public.devices (school_id, device_name, platform, device_role, user_id, last_seen_at)
  values (sid, nama, p_platform, 'CLIENT', uid, now())
  on conflict (school_id, device_name, user_id) do update
    set platform = excluded.platform,
        device_role = case when public.devices.device_role = 'HOST' then 'HOST' else 'CLIENT' end,
        last_seen_at = now(),
        is_revoked = false
  returning id into did;

  return did;
end;
$$;

grant execute on function public.register_device(text, text) to authenticated;

-- ===========================================================================
-- Bagian 11 (v1.10.0): klaim lisensi cloud tanpa login email + school_key().
-- Sumber kebenaran: supabase/migrations/010_klaim_lisensi_cloud.sql
-- ===========================================================================
create or replace function public.school_key(p text)
returns text language sql immutable as $$
  select regexp_replace(lower(coalesce(p, '')), '[^a-z0-9]+', '', 'g');
$$;

create or replace function public.cloud_redeem_code(
  p_code text,
  p_offline_id text default null,
  p_school_name text default null,
  p_display text default null
) returns json
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  kode text := upper(trim(coalesce(p_code, '')));
  off text := lower(trim(coalesce(p_offline_id, '')));
  sid uuid;
  nm text;
  ada_owner boolean;
begin
  if uid is null then
    raise exception 'harus login' using errcode = '42501';
  end if;
  if kode = '' and off = '' then
    raise exception 'kode lisensi cloud kosong' using errcode = '22023';
  end if;

  -- 1. ID lisensi offline yang terdaftar pada sekolah (identitas paling kuat:
  --    nilainya tertanam di dalam kode lisensi offline yang sudah diverifikasi
  --    tanda tangannya di perangkat).
  if off <> '' then
    select id into sid from public.schools
     where lower(trim(coalesce(offline_license_id, ''))) = off
     limit 1;
  end if;

  -- 2. Kode lisensi offline yang sudah dicerminkan ke tabel `licenses`.
  if sid is null and kode <> '' then
    select school_id into sid from public.licenses
     where upper(trim(code)) = kode and is_active
     order by activated_at desc
     limit 1;
  end if;

  -- 3. Kode lisensi cloud yang dibuat admin.
  if sid is null and kode <> '' then
    select school_id into sid from public.cloud_licenses
     where (upper(trim(code)) = kode or lower(trim(coalesce(offline_license_id, ''))) = off)
       and school_id is not null
     order by expires_at desc nulls last
     limit 1;
  end if;

  if sid is null then
    return json_build_object('claimed', false);
  end if;

  select name into nm from public.schools where id = sid;

  -- Nama sekolah wajib cocok supaya perangkat tidak masuk ke sekolah lain.
  if coalesce(trim(p_school_name), '') <> '' and public.school_key(p_school_name) <> public.school_key(nm) then
    raise exception 'nama sekolah tidak cocok dengan kode lisensi (%)', nm using errcode = '22023';
  end if;

  if not public.is_school_member(sid) then
    select exists (
      select 1 from public.school_members m
       where m.school_id = sid and m.role = 'OWNER' and m.is_active
    ) into ada_owner;

    if ada_owner then
      raise exception 'sekolah % sudah memiliki Akun Pusat lain; hubungi admin cloud untuk memindahkan perangkat ini', nm
        using errcode = '42501';
    end if;

    insert into public.school_members (school_id, user_id, role, display_name)
    values (
      sid,
      uid,
      'OWNER',
      coalesce(nullif(trim(coalesce(p_display, '')), ''), split_part(auth.email(), '@', 1))
    )
    on conflict (school_id, user_id) do nothing;
  end if;

  return json_build_object(
    'claimed', true,
    'school_id', sid,
    'school_name', nm,
    'role', case when public.is_supervisor(sid) then 'supervisor' else 'client' end
  );
end;
$$;

grant execute on function public.cloud_redeem_code(text, text, text, text) to authenticated;
