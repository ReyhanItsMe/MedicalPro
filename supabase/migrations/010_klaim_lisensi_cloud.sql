-- MedicalPro Cloud — bagian 11: klaim lisensi cloud tanpa login email.
--
-- Alur baru (v1.10.0): perangkat sekolah/relawan TIDAK lagi mengisi email dan
-- password cloud. Kode lisensi cloud (atau token QR Pairing Cloud) dipakai
-- sebagai kredensial: Rust menurunkan identitas akun secara deterministik dari
-- kode tersebut, lalu server memverifikasi bahwa kode itu memang terdaftar
-- (sumber kebenaran tetap Supabase: tabel `cloud_licenses` / `licenses`).
--
-- Fungsi ini:
--   1. mencari kode pada `cloud_licenses` (kode cloud) atau `licenses` (kode
--      lisensi offline yang dicerminkan ke cloud);
--   2. mengembalikan `{"claimed": false}` bila kode tidak dikenali (aplikasi
--      memutuskan apakah perlu membuat sekolah baru);
--   3. bila dikenali, mendaftarkan pemanggil sebagai anggota sekolah — menjadi
--      OWNER hanya jika sekolah itu belum punya OWNER aktif (perangkat Host
--      pertama), sehingga nama sekolah tidak bisa "dibajak" kode orang lain.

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

-- ---------------------------------------------------------------------------
-- Normalisasi nama sekolah: huruf kecil, hanya a-z0-9.
-- Menyamakan "SMK Al-Marwah Pamengpeuk" (lisensi) dengan
-- "SMK Almarwah Pamengpeuk" (ketikan sekolah) supaya tidak salah tolak.
-- ---------------------------------------------------------------------------
create or replace function public.school_key(p text)
returns text language sql immutable as $$
  select regexp_replace(lower(coalesce(p, '')), '[^a-z0-9]+', '', 'g');
$$;

-- ---------------------------------------------------------------------------
-- cloud_activate_license: perbandingan nama sekolah memakai school_key()
-- (perilaku lain sama persis dengan versi 009).
-- ---------------------------------------------------------------------------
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
  if uid is null then raise exception 'harus login' using errcode = '42501'; end if;
  if coalesce(kode, '') = '' then raise exception 'kode lisensi cloud kosong' using errcode = '22023'; end if;
  if p_plan not in ('SCHOOL','PMR') then raise exception 'plan tidak valid: %', p_plan using errcode = '22023'; end if;
  if p_duration_days is null or p_duration_days < 1 or p_duration_days > 3650 then
    raise exception 'durasi lisensi tidak valid' using errcode = '22023';
  end if;
  sid := public.my_school_id();
  if sid is null then raise exception 'akun belum terhubung ke sekolah' using errcode = '22023'; end if;
  if not public.is_supervisor(sid) then
    raise exception 'hanya supervisor (Host) yang boleh mengaktifkan lisensi cloud' using errcode = '42501';
  end if;
  select * into s from public.schools where id = sid;
  if public.school_key(p_school_name) <> public.school_key(s.name) then
    raise exception 'nama sekolah tidak cocok dengan akun Host (%)', s.name using errcode = '22023';
  end if;
  if coalesce(trim(p_username), '') = '' then raise exception 'username akun Host wajib diisi' using errcode = '22023'; end if;
  if coalesce(trim(p_offline_license_id), '') = '' then
    raise exception 'ID lisensi offline wajib diisi' using errcode = '22023';
  end if;
  select * into lama from public.cloud_licenses where code = kode;
  if lama.id is not null and lama.school_id <> sid then
    raise exception 'kode lisensi cloud sudah dipakai sekolah lain' using errcode = '22023';
  end if;
  select * into l from public.cloud_licenses where school_id = sid order by expires_at desc limit 1;
  if s.offline_license_id is not null and s.offline_license_id <> trim(p_offline_license_id) then
    raise exception 'lisensi offline tidak cocok dengan yang terdaftar di cloud' using errcode = '22023';
  end if;
  dasar := greatest(now(), coalesce(l.expires_at, now()));
  insert into public.cloud_licenses
    (code, school_id, offline_license_id, username, school_name, plan, duration_days, starts_at, expires_at, grace_until, status, activated_by)
  values
    (kode, sid, trim(p_offline_license_id), trim(p_username), s.name, p_plan, p_duration_days, now(),
     dasar + make_interval(days => p_duration_days),
     dasar + make_interval(days => p_duration_days) + interval '7 days', 'ACTIVE', uid)
  on conflict (code) do update
    set school_id = excluded.school_id, offline_license_id = excluded.offline_license_id,
        username = excluded.username, school_name = excluded.school_name, plan = excluded.plan,
        duration_days = excluded.duration_days,
        expires_at = dasar + make_interval(days => p_duration_days),
        grace_until = dasar + make_interval(days => p_duration_days) + interval '7 days',
        status = 'ACTIVE', renewed_count = public.cloud_licenses.renewed_count + 1,
        activated_by = uid, updated_at = now();
  update public.schools
     set is_cloud = true, cloud_plan = 'CLOUD', license_tier = p_plan, license_code = kode,
         offline_license_id = trim(p_offline_license_id), username = trim(p_username)
   where id = sid;
  perform public.cloud_refresh_subscription(sid);
  return public.school_subscription(sid);
end $$;

grant execute on function public.cloud_activate_license(text, text, text, text, text, integer) to authenticated;
