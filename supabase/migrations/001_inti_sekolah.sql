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
