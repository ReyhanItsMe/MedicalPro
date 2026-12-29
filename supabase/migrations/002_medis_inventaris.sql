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
