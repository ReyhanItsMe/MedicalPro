-- Migrasi 011: dasar halaman admin web (/addschoolpage).
-- 1) Tabel penyimpanan status TOTP admin (rahasia terenkripsi, ditulis server Vercel
--    memakai service role; RLS aktif tanpa policy = tidak bisa diakses klien).
-- 2) Fungsi pembuatan/perpanjangan lisensi Cloud yang HANYA boleh dipanggil service role.

create table if not exists public.admin_state (
  id integer primary key check (id = 1),
  totp_secret_enc text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.admin_state enable row level security;
revoke all on public.admin_state from anon, authenticated;

-- Pratinjau: dipakai halaman admin untuk menampilkan ringkasan sebelum konfirmasi.
create or replace function public.admin_license_preview(
  p_school_name text,
  p_offline_license_id text,
  p_duration_days integer default 365
) returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := trim(coalesce(p_school_name, ''));
  v_off text := trim(coalesce(p_offline_license_id, ''));
  v_days integer := greatest(coalesce(p_duration_days, 365), 1);
  v_school public.schools;
  v_lic public.cloud_licenses;
  v_base timestamptz;
  v_action text;
begin
  if v_name = '' then
    raise exception 'Nama sekolah pada lisensi kosong';
  end if;
  if v_off = '' then
    raise exception 'ID lisensi offline kosong';
  end if;

  select * into v_school from public.schools s
   where lower(trim(s.name)) = lower(v_name) and s.deleted_at is null
   limit 1;

  select * into v_lic from public.cloud_licenses l
   where l.offline_license_id = v_off or (v_school.id is not null and l.school_id = v_school.id)
   order by l.expires_at desc nulls last
   limit 1;

  if v_school.id is null or v_lic.id is null then
    v_action := 'CREATE';
    v_base := now();
  else
    v_action := 'RENEW';
    v_base := greatest(now(), coalesce(v_lic.expires_at, now()));
  end if;

  return json_build_object(
    'action', v_action,
    'school_name', v_name,
    'school_id', v_school.id,
    'license_id', v_lic.id,
    'current_expires_at', v_lic.expires_at,
    'base_at', v_base,
    'new_expires_at', v_base + make_interval(days => v_days),
    'new_grace_until', v_base + make_interval(days => v_days) + interval '7 days',
    'duration_days', v_days,
    'plan', coalesce(v_lic.plan, 'SCHOOL')
  );
end;
$$;

-- Eksekusi: buat sekolah + lisensi baru, atau perpanjang dari tanggal berjalan.
create or replace function public.admin_grant_cloud_license(
  p_school_name text,
  p_offline_license_id text,
  p_username text default 'admin-uks',
  p_plan text default 'SCHOOL',
  p_duration_days integer default 365,
  p_level text default 'SMA'
) returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := trim(coalesce(p_school_name, ''));
  v_off text := trim(coalesce(p_offline_license_id, ''));
  v_user text := trim(coalesce(nullif(p_username, ''), 'admin-uks'));
  v_plan text := upper(coalesce(nullif(p_plan, ''), 'SCHOOL'));
  v_days integer := greatest(coalesce(p_duration_days, 365), 1);
  v_level text := upper(coalesce(nullif(p_level, ''), 'SMA'));
  v_school public.schools;
  v_lic public.cloud_licenses;
  v_base timestamptz;
  v_expires timestamptz;
  v_grace timestamptz;
  v_action text;
  v_plan_lama text;
begin
  if v_name = '' then
    raise exception 'Nama sekolah pada lisensi kosong';
  end if;
  if v_off = '' then
    raise exception 'ID lisensi offline kosong';
  end if;
  if v_plan not in ('SCHOOL', 'PMR') then
    raise exception 'Paket % tidak dikenal', v_plan;
  end if;
  if v_level not in ('SD', 'SMP', 'SMA', 'SMK', 'KULIAH') then
    v_level := 'SMA';
  end if;

  select * into v_school from public.schools s
   where lower(trim(s.name)) = lower(v_name) and s.deleted_at is null
   limit 1;

  if v_school.id is null then
    insert into public.schools(name, level)
    values (v_name, v_level)
    returning * into v_school;
  end if;

  select * into v_lic from public.cloud_licenses l
   where l.offline_license_id = v_off or l.school_id = v_school.id
   order by l.expires_at desc nulls last
   limit 1;

  if v_lic.id is null then
    v_action := 'CREATE';
    v_base := now();
  else
    v_action := 'RENEW';
    v_plan_lama := v_lic.plan;
    v_base := greatest(now(), coalesce(v_lic.expires_at, now()));
  end if;

  v_expires := v_base + make_interval(days => v_days);
  v_grace := v_expires + interval '7 days';

  if v_lic.id is null then
    insert into public.cloud_licenses(code, school_id, offline_license_id, username, school_name,
      plan, duration_days, starts_at, expires_at, grace_until, status, renewed_count)
    values ('ADMIN:' || v_off, v_school.id, v_off, v_user, v_name,
      v_plan, v_days, v_base, v_expires, v_grace, 'ACTIVE', 0)
    returning * into v_lic;
  else
    update public.cloud_licenses l set
      school_id = v_school.id,
      offline_license_id = v_off,
      username = v_user,
      school_name = v_name,
      plan = v_plan,
      duration_days = v_days,
      expires_at = v_expires,
      grace_until = v_grace,
      status = 'ACTIVE',
      renewed_count = l.renewed_count + 1,
      updated_at = now()
     where l.id = v_lic.id
     returning * into v_lic;
  end if;

  update public.schools s set
    is_cloud = true,
    status = 'ACTIVE',
    offline_license_id = v_off,
    username = v_user,
    cloud_plan = 'CLOUD',
    cloud_active_until = v_expires,
    school_code = coalesce(s.school_code, upper(substr(md5(v_off), 1, 8))),
    updated_at = now()
   where s.id = v_school.id
   returning * into v_school;

  return json_build_object(
    'action', v_action,
    'school_id', v_school.id,
    'school_name', v_school.name,
    'license_id', v_lic.id,
    'plan', v_lic.plan,
    'duration_days', v_lic.duration_days,
    'starts_at', v_base,
    'expires_at', v_expires,
    'grace_until', v_grace,
    'renewed_count', v_lic.renewed_count,
    'previous_plan', v_plan_lama
  );
end;
$$;

-- Kunci akses: hanya service role (server Vercel) yang boleh memanggil.
revoke all on function public.admin_license_preview(text, text, integer) from public, anon, authenticated;
revoke all on function public.admin_grant_cloud_license(text, text, text, text, integer, text) from public, anon, authenticated;
grant execute on function public.admin_license_preview(text, text, integer) to service_role;
grant execute on function public.admin_grant_cloud_license(text, text, text, text, integer, text) to service_role;
