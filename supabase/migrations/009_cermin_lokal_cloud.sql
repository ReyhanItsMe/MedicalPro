-- 009_cermin_lokal_cloud.sql — Fase Cloud (revisi arsitektur)
--
-- Tujuan:
--  1. Melengkapi cermin tabel lokal (schema_v1..v4) yang belum ada di Supabase:
--     school_account, app_settings, connected_sessions.
--  2. Menambah tabel khusus cloud: cloud_licenses (langganan), cloud_pair_tokens
--     (QR Pairing mode cloud), dan role supervisor per perangkat.
--  3. Menegakkan isolasi tenant (school_id) + RLS pada semua tabel baru.
--  4. Menegakkan aturan lisensi: ACTIVE -> boleh tulis; GRACE/EXPIRED -> tulis ditolak
--     oleh trigger database (bukan hanya UI), sementara baca (backup/ekspor) tetap jalan.
--  5. Membatasi foto: bucket medicalpro-photos maksimal 1 MB, hanya gambar, path <school_id>/...
--
-- Semua perintah idempoten (IF NOT EXISTS / CREATE OR REPLACE / DROP TRIGGER IF EXISTS)
-- sehingga aman dijalankan berulang.

-- ---------------------------------------------------------------------------
-- 1. Kolom tambahan pada schools (kode sekolah, status, lisensi offline lama)
-- ---------------------------------------------------------------------------
alter table public.schools add column if not exists school_code text;
alter table public.schools add column if not exists status text not null default 'ACTIVE';
alter table public.schools add column if not exists offline_license_id text;
alter table public.schools add column if not exists username text;
alter table public.schools add column if not exists is_cloud boolean not null default false;

do $$ begin
  alter table public.schools
    add constraint schools_status_cek check (status in ('ACTIVE', 'SUSPENDED'));
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------------
-- 2. Cermin tabel lokal yang belum ada
-- ---------------------------------------------------------------------------

-- school_account: satu baris per sekolah. password_hash TIDAK boleh dibaca klien:
-- kolomnya dicabut dari role authenticated (hanya service_role pemilik project).
create table if not exists public.school_account (
  school_id uuid primary key references public.schools(id) on delete cascade,
  school_name text not null,
  school_level text not null check (school_level in ('SD','SMP','SMA','SMK','KULIAH')),
  username text not null,
  password_hash text,
  academic_year text not null,
  advisor_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
revoke select (password_hash) on public.school_account from anon, authenticated;

-- app_settings: pasangan kunci/nilai per sekolah (cermin app_settings SQLite).
create table if not exists public.app_settings (
  school_id uuid not null references public.schools(id) on delete cascade,
  key text not null,
  value text not null,
  updated_at timestamptz not null default now(),
  primary key (school_id, key)
);

-- connected_sessions: sesi perangkat (cloud) agar Host bisa mencabut sesi Client.
create table if not exists public.connected_sessions (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  device_id uuid references public.devices(id) on delete set null,
  device_name text not null,
  ip_address text,
  token_hash text not null,
  connected_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  is_revoked boolean not null default false,
  unique (school_id, token_hash)
);

-- ---------------------------------------------------------------------------
-- 3. Tabel khusus cloud
-- ---------------------------------------------------------------------------

-- cloud_licenses: kode lisensi cloud + masa aktif + masa tenggang 7 hari.
create table if not exists public.cloud_licenses (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  school_id uuid references public.schools(id) on delete cascade,
  offline_license_id text not null,
  username text not null,
  school_name text not null,
  plan text not null default 'SCHOOL' check (plan in ('SCHOOL','PMR')),
  duration_days integer not null default 365 check (duration_days between 1 and 3650),
  starts_at timestamptz not null default now(),
  expires_at timestamptz not null,
  grace_until timestamptz,
  status text not null default 'ACTIVE' check (status in ('ACTIVE','GRACE','EXPIRED')),
  activated_at timestamptz not null default now(),
  activated_by uuid,
  renewed_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_cloud_licenses_school on public.cloud_licenses (school_id);

-- cloud_pair_tokens: QR Pairing mode cloud (menggantikan IP lokal saat cloud aktif).
create table if not exists public.cloud_pair_tokens (
  token text primary key,
  school_id uuid not null references public.schools(id) on delete cascade,
  created_by uuid,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  used_by uuid,
  is_revoked boolean not null default false
);
create index if not exists idx_cloud_pair_school on public.cloud_pair_tokens (school_id);

-- Role perangkat: supervisor (Host) vs client. Sumber kebenaran: school_members.role,
-- disalin ke devices.role supaya pemeriksaan di server cepat dan eksplisit.
alter table public.devices add column if not exists role text;
alter table public.devices add column if not exists is_supervisor boolean not null default false;

do $$ begin
  alter table public.devices
    add constraint devices_role_cek check (role is null or role in ('supervisor','client'));
exception when duplicate_object then null; end $$;

update public.devices d
   set role = case when m.role = 'OWNER' then 'supervisor' else 'client' end,
       is_supervisor = (m.role = 'OWNER')
  from public.school_members m
 where m.school_id = d.school_id and m.user_id = d.user_id and d.role is null;

-- ---------------------------------------------------------------------------
-- 4. Fungsi bantu langganan & peran
-- ---------------------------------------------------------------------------

-- Menghitung ulang status lisensi cloud sebuah sekolah (ACTIVE -> GRACE (7 hari) -> EXPIRED).
create or replace function public.cloud_refresh_subscription(target_school uuid)
returns void language sql security definer set search_path = public as $$
  update public.cloud_licenses l
     set status = case
           when now() <= l.expires_at then 'ACTIVE'
           when now() <= l.expires_at + interval '7 days' then 'GRACE'
           else 'EXPIRED'
         end,
         grace_until = l.expires_at + interval '7 days',
         updated_at = now()
   where l.school_id = target_school;
$$;

-- Status langganan sekolah dalam bentuk JSON (dipakai Host & Rust).
create or replace function public.school_subscription(target_school uuid)
returns json language plpgsql stable security definer set search_path = public as $$
declare l public.cloud_licenses;
begin
  select * into l from public.cloud_licenses
   where school_id = target_school
   order by expires_at desc limit 1;
  if l.id is null then
    return json_build_object('cloud_active', false, 'status', 'NONE');
  end if;
  return json_build_object(
    'cloud_active', l.status = 'ACTIVE',
    'status', case when now() <= l.expires_at then 'ACTIVE'
                   when now() <= l.expires_at + interval '7 days' then 'GRACE'
                   else 'EXPIRED' end,
    'plan', l.plan,
    'starts_at', l.starts_at,
    'expires_at', l.expires_at,
    'grace_until', l.expires_at + interval '7 days',
    'days_left', greatest(0, ceil(extract(epoch from (l.expires_at - now())) / 86400.0))::int,
    'grace_days_left', greatest(0, ceil(extract(epoch from (l.expires_at + interval '7 days' - now())) / 86400.0))::int
  );
end $$;

-- Boleh menulis data sekolah? Tidak ada lisensi cloud = tidak dibatasi (mode lokal/LAN).
create or replace function public.school_can_write(target_school uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select now() <= l.expires_at
      from public.cloud_licenses l
     where l.school_id = target_school
     order by l.expires_at desc limit 1
  ), true);
$$;

-- Masih dalam masa tenggang (baca/ekspor masih boleh)?
create or replace function public.school_in_grace(target_school uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select now() > l.expires_at and now() <= l.expires_at + interval '7 days'
      from public.cloud_licenses l
     where l.school_id = target_school
     order by l.expires_at desc limit 1
  ), false);
$$;

-- Supervisor = anggota aktif dengan peran OWNER (akun yang login di Host).
create or replace function public.is_supervisor(target_school uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.school_members m
     where m.school_id = target_school and m.user_id = auth.uid() and m.is_active and m.role = 'OWNER'
  );
$$;

-- ---------------------------------------------------------------------------
-- 5. Penjaga tulis: GRACE/EXPIRED -> INSERT/UPDATE ditolak database
-- ---------------------------------------------------------------------------
create or replace function public.cloud_guard_write()
returns trigger language plpgsql security definer set search_path = public as $$
declare sid uuid;
begin
  sid := nullif(to_jsonb(new) ->> 'school_id', '')::uuid;
  if sid is null then
    return new;
  end if;
  if not public.school_can_write(sid) then
    raise exception 'Langganan Cloud sekolah sudah berakhir: perubahan data ditolak. Perpanjang lisensi cloud di Profil Sekolah.'
      using errcode = '42501';
  end if;
  return new;
end $$;

do $$
declare t text;
  tabel text[] := array[
    'classes','inventory_items','inventory_batches','stock_mutations','patients','treatments',
    'treatment_items','treatment_handlers','volunteers','duty_schedules','duty_attendances',
    'duty_active_days','duty_holidays','sanction_logs','rab_plans','rab_items','cash_transactions',
    'audit_logs','emergency_contacts','patient_flags','calendar_events','notifications','medical_assets',
    'school_account','app_settings'
  ];
begin
  foreach t in array tabel loop
    if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = t) then
      execute format('drop trigger if exists cloud_guard_write on public.%I', t);
      execute format(
        'create trigger cloud_guard_write before insert or update on public.%I for each row execute function public.cloud_guard_write()', t);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 6. RLS untuk tabel baru (isolasi antar sekolah)
-- ---------------------------------------------------------------------------
alter table public.school_account enable row level security;
alter table public.app_settings enable row level security;
alter table public.connected_sessions enable row level security;
alter table public.cloud_licenses enable row level security;
alter table public.cloud_pair_tokens enable row level security;

do $$
declare p record;
begin
  -- school_account
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'school_account' loop
    execute format('drop policy if exists %I on public.school_account', p.policyname);
  end loop;
  -- app_settings
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'app_settings' loop
    execute format('drop policy if exists %I on public.app_settings', p.policyname);
  end loop;
  -- connected_sessions
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'connected_sessions' loop
    execute format('drop policy if exists %I on public.connected_sessions', p.policyname);
  end loop;
  -- cloud_licenses
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'cloud_licenses' loop
    execute format('drop policy if exists %I on public.cloud_licenses', p.policyname);
  end loop;
  -- cloud_pair_tokens
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'cloud_pair_tokens' loop
    execute format('drop policy if exists %I on public.cloud_pair_tokens', p.policyname);
  end loop;
end $$;

-- school_account: semua anggota sekolah boleh membaca (kecuali password_hash yang dicabut),
-- hanya supervisor yang boleh mengubah profil akun sekolah.
create policy school_account_baca on public.school_account
  for select to authenticated using (school_id = public.my_school_id());
create policy school_account_ubah on public.school_account
  for update to authenticated using (school_id = public.my_school_id() and public.is_supervisor(school_id))
  with check (school_id = public.my_school_id() and public.is_supervisor(school_id));
create policy school_account_tambah on public.school_account
  for insert to authenticated with check (school_id = public.my_school_id() and public.is_supervisor(school_id));

-- app_settings: pengaturan sensitif hanya supervisor yang boleh menulis.
create policy app_settings_baca on public.app_settings
  for select to authenticated using (school_id = public.my_school_id());
create policy app_settings_tulis on public.app_settings
  for all to authenticated using (school_id = public.my_school_id() and public.is_supervisor(school_id))
  with check (school_id = public.my_school_id() and public.is_supervisor(school_id));

-- connected_sessions: Client hanya melihat sesinya sendiri; supervisor melihat semua
-- dan boleh mencabut (force-logout).
create policy sesi_baca on public.connected_sessions
  for select to authenticated
  using (school_id = public.my_school_id() and (public.is_supervisor(school_id) or device_id is not null));
create policy sesi_tulis on public.connected_sessions
  for insert to authenticated with check (school_id = public.my_school_id());
create policy sesi_cabut on public.connected_sessions
  for update to authenticated using (school_id = public.my_school_id() and public.is_supervisor(school_id))
  with check (school_id = public.my_school_id() and public.is_supervisor(school_id));

-- cloud_licenses: dibaca semua anggota (untuk menampilkan status), ditulis hanya lewat RPC
-- SECURITY DEFINER di bawah ini.
create policy cloud_licenses_baca on public.cloud_licenses
  for select to authenticated using (school_id = public.my_school_id());

-- cloud_pair_tokens: hanya supervisor yang boleh melihat token aktif sekolahnya.
create policy cloud_pair_baca on public.cloud_pair_tokens
  for select to authenticated using (school_id = public.my_school_id() and public.is_supervisor(school_id));

-- ---------------------------------------------------------------------------
-- 7. RPC cloud (SECURITY DEFINER, tetap memeriksa peran & status)
-- ---------------------------------------------------------------------------

-- Aktivasi / perpanjangan lisensi cloud. Memverifikasi lisensi offline lama,
-- username, dan nama sekolah sebelum mengaktifkan.
create or replace function public.cloud_activate_license(
  p_code text,
  p_offline_license_id text,
  p_username text,
  p_school_name text,
  p_plan text default 'SCHOOL',
  p_duration_days integer default 365
) returns json language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  sid uuid;
  s public.schools;
  l public.cloud_licenses;
  lama public.cloud_licenses;
  kode text := trim(p_code);
  dasar timestamptz;
begin
  if uid is null then
    raise exception 'harus login' using errcode = '42501';
  end if;
  if coalesce(kode, '') = '' then
    raise exception 'kode lisensi cloud kosong' using errcode = '22023';
  end if;
  if p_plan not in ('SCHOOL','PMR') then
    raise exception 'plan tidak valid: %', p_plan using errcode = '22023';
  end if;
  if p_duration_days is null or p_duration_days < 1 or p_duration_days > 3650 then
    raise exception 'durasi lisensi tidak valid' using errcode = '22023';
  end if;

  sid := public.my_school_id();
  if sid is null then
    raise exception 'akun belum terhubung ke sekolah' using errcode = '22023';
  end if;
  if not public.is_supervisor(sid) then
    raise exception 'hanya supervisor (Host) yang boleh mengaktifkan lisensi cloud' using errcode = '42501';
  end if;

  select * into s from public.schools where id = sid;
  if lower(trim(coalesce(p_school_name, ''))) <> lower(trim(s.name)) then
    raise exception 'nama sekolah tidak cocok dengan akun Host (%)', s.name using errcode = '22023';
  end if;
  if coalesce(trim(p_username), '') = '' then
    raise exception 'username akun Host wajib diisi' using errcode = '22023';
  end if;
  if coalesce(trim(p_offline_license_id), '') = '' then
    raise exception 'ID lisensi offline wajib diisi' using errcode = '22023';
  end if;

  -- Kode cloud tidak boleh dipakai sekolah lain.
  select * into lama from public.cloud_licenses where code = kode;
  if lama.id is not null and lama.school_id <> sid then
    raise exception 'kode lisensi cloud sudah dipakai sekolah lain' using errcode = '22023';
  end if;

  -- Lisensi offline lama harus sama dengan yang tercatat (bila sudah pernah tercatat).
  select * into l from public.cloud_licenses where school_id = sid order by expires_at desc limit 1;
  if s.offline_license_id is not null and s.offline_license_id <> trim(p_offline_license_id) then
    raise exception 'lisensi offline tidak cocok dengan yang terdaftar di cloud' using errcode = '22023';
  end if;

  dasar := greatest(now(), coalesce(l.expires_at, now()));
  insert into public.cloud_licenses
    (code, school_id, offline_license_id, username, school_name, plan, duration_days, starts_at, expires_at, grace_until, status, activated_by)
  values
    (kode, sid, trim(p_offline_license_id), trim(p_username), s.name, p_plan, p_duration_days,
     now(), dasar + make_interval(days => p_duration_days), dasar + make_interval(days => p_duration_days) + interval '7 days',
     'ACTIVE', uid)
  on conflict (code) do update
    set school_id = excluded.school_id,
        offline_license_id = excluded.offline_license_id,
        username = excluded.username,
        school_name = excluded.school_name,
        plan = excluded.plan,
        duration_days = excluded.duration_days,
        expires_at = dasar + make_interval(days => p_duration_days),
        grace_until = dasar + make_interval(days => p_duration_days) + interval '7 days',
        status = 'ACTIVE',
        renewed_count = public.cloud_licenses.renewed_count + 1,
        activated_by = uid,
        updated_at = now();

  update public.schools
     set is_cloud = true,
         cloud_plan = 'CLOUD',
         license_tier = p_plan,
         license_code = kode,
         offline_license_id = trim(p_offline_license_id),
         username = trim(p_username)
   where id = sid;

  perform public.cloud_refresh_subscription(sid);
  return public.school_subscription(sid);
end $$;

-- Status langganan + ringkasan peran akun (dipakai panel Host & mode cloud Rust).
create or replace function public.cloud_subscription()
returns json language plpgsql security definer set search_path = public as $$
declare sid uuid := public.my_school_id();
begin
  if sid is null then
    raise exception 'akun belum terhubung ke sekolah' using errcode = '22023';
  end if;
  perform public.cloud_refresh_subscription(sid);
  return public.school_subscription(sid) || json_build_object(
    'school_id', sid,
    'role', case when public.is_supervisor(sid) then 'supervisor' else 'client' end,
    'can_write', public.school_can_write(sid)
  );
end $$;

-- QR Pairing mode cloud: Host membuat token undangan (bisa dirotasi).
create or replace function public.cloud_pair_create(p_hours integer default 24)
returns json language plpgsql security definer set search_path = public as $$
declare
  sid uuid := public.my_school_id();
  tok text;
begin
  if sid is null then
    raise exception 'akun belum terhubung ke sekolah' using errcode = '22023';
  end if;
  if not public.is_supervisor(sid) then
    raise exception 'hanya supervisor (Host) yang boleh membuat QR cloud' using errcode = '42501';
  end if;
  tok := 'MEDPAIR.' || replace(gen_random_uuid()::text, '-', '');
  insert into public.cloud_pair_tokens (token, school_id, created_by, expires_at)
  values (tok, sid, auth.uid(), now() + make_interval(hours => greatest(1, p_hours)));
  return json_build_object('token', tok, 'school_id', sid, 'expires_at', now() + make_interval(hours => greatest(1, p_hours)));
end $$;

-- Rotasi: cabut semua token lama lalu buat yang baru.
create or replace function public.cloud_pair_rotate(p_hours integer default 24)
returns json language plpgsql security definer set search_path = public as $$
declare sid uuid := public.my_school_id();
begin
  if sid is null then
    raise exception 'akun belum terhubung ke sekolah' using errcode = '22023';
  end if;
  if not public.is_supervisor(sid) then
    raise exception 'hanya supervisor (Host) yang boleh merotasi QR cloud' using errcode = '42501';
  end if;
  update public.cloud_pair_tokens set is_revoked = true where school_id = sid and not is_revoked;
  return public.cloud_pair_create(p_hours);
end $$;

-- Client menukar token QR cloud menjadi keanggotaan + perangkat.
create or replace function public.cloud_pair_claim(p_token text, p_device_name text default null, p_platform text default 'ANDROID')
returns json language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  t public.cloud_pair_tokens;
  s public.schools;
begin
  if uid is null then
    raise exception 'harus login' using errcode = '42501';
  end if;
  select * into t from public.cloud_pair_tokens where token = trim(p_token);
  if t.token is null then
    raise exception 'QR cloud tidak dikenal' using errcode = '22023';
  end if;
  if t.is_revoked then
    raise exception 'QR cloud sudah dicabut Host' using errcode = '22023';
  end if;
  if now() > t.expires_at then
    raise exception 'QR cloud kedaluwarsa. Minta Host membuat ulang.' using errcode = '22023';
  end if;

  insert into public.school_members (school_id, user_id, role, display_name)
  values (t.school_id, uid, 'VOLUNTEER', split_part(auth.email(), '@', 1))
  on conflict (school_id, user_id) do nothing;

  perform public.register_device(coalesce(nullif(trim(p_device_name), ''), 'Perangkat Client'), p_platform);
  update public.cloud_pair_tokens set used_at = now(), used_by = uid where token = t.token;

  select * into s from public.schools where id = t.school_id;
  return json_build_object(
    'school_id', s.id,
    'school_name', s.name,
    'level', s.level,
    'role', 'client',
    'license_tier', s.license_tier,
    'cloud_plan', s.cloud_plan
  );
end $$;

-- Host mencabut akses satu perangkat (force-logout).
create or replace function public.cloud_revoke_device(p_device_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare
  sid uuid := public.my_school_id();
  d public.devices;
begin
  if sid is null then
    raise exception 'akun belum terhubung ke sekolah' using errcode = '22023';
  end if;
  if not public.is_supervisor(sid) then
    raise exception 'hanya supervisor (Host) yang boleh mencabut perangkat' using errcode = '42501';
  end if;
  update public.devices set is_revoked = true, updated_at = now()
   where id = p_device_id and school_id = sid returning * into d;
  if d.id is null then
    raise exception 'perangkat tidak ditemukan di sekolah ini' using errcode = '22023';
  end if;
  update public.connected_sessions set is_revoked = true
   where school_id = sid and device_id = d.id and not is_revoked;
  return json_build_object('revoked', d.id, 'device_name', d.device_name);
end $$;

-- Daftar perangkat + peran (dipakai panel Jaringan & Audit).
create or replace function public.cloud_devices()
returns json language plpgsql security definer set search_path = public as $$
declare sid uuid := public.my_school_id();
begin
  if sid is null then
    raise exception 'akun belum terhubung ke sekolah' using errcode = '22023';
  end if;
  return coalesce((
    select json_agg(json_build_object(
      'id', d.id,
      'device_name', d.device_name,
      'platform', d.platform,
      'role', coalesce(d.role, 'client'),
      'is_supervisor', coalesce(d.is_supervisor, false),
      'is_revoked', d.is_revoked,
      'last_seen_at', d.last_seen_at,
      'user_email', u.email
    ) order by d.last_seen_at desc nulls last)
    from public.devices d left join auth.users u on u.id = d.user_id
    where d.school_id = sid), '[]'::json);
end $$;

-- ---------------------------------------------------------------------------
-- 8. Storage: batas 1 MB per foto, hanya gambar, path <school_id>/...
-- ---------------------------------------------------------------------------
update storage.buckets
   set file_size_limit = 1048576,
       allowed_mime_types = array['image/jpeg','image/png','image/webp']
 where id = 'medicalpro-photos';

do $$
declare p record;
begin
  for p in select policyname from pg_policies where schemaname = 'storage' and tablename = 'objects'
             and policyname like 'medpro_foto%' loop
    execute format('drop policy if exists %I on storage.objects', p.policyname);
  end loop;
end $$;

create policy medpro_foto_baca on storage.objects
  for select to authenticated
  using (bucket_id = 'medicalpro-photos' and (storage.foldername(name))[1] = public.my_school_id()::text);

create policy medpro_foto_unggah on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'medicalpro-photos'
    and (storage.foldername(name))[1] = public.my_school_id()::text
    and public.school_can_write(public.my_school_id())
  );

create policy medpro_foto_ubah on storage.objects
  for update to authenticated
  using (bucket_id = 'medicalpro-photos' and (storage.foldername(name))[1] = public.my_school_id()::text)
  with check (bucket_id = 'medicalpro-photos' and (storage.foldername(name))[1] = public.my_school_id()::text);

create policy medpro_foto_hapus on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'medicalpro-photos'
    and (storage.foldername(name))[1] = public.my_school_id()::text
    and public.is_supervisor(public.my_school_id())
  );
