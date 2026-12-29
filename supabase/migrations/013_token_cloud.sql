-- MedicalPro Cloud — bagian 12: token Cloud siap dibagikan (pembaruan setelah v1.10.0).
--
-- Tujuan: admin di `/addschoolpage` perlu menampilkan **satu token** yang bisa
-- disalin dan dikirim ke sekolah. Sebelumnya kolom `cloud_licenses.code` diisi
-- `'ADMIN:' || offline_license_id` (tidak layak dibagikan), dan aplikasi hanya
-- mencocokkan lewat ID lisensi offline.
--
-- Perubahan:
--   1. Saat **menerbitkan baru**, dibuat token `CLOUD-XXXX-XXXX-XXXX` acak.
--   2. Saat **memperpanjang**, token lama dipertahankan supaya perangkat yang
--      sudah terhubung tidak perlu verifikasi ulang.
--   3. Hasil RPC menyertakan `cloud_token` + `grace_days` agar halaman admin
--      bisa menampilkan kartu ringkasan siap-screenshot.
--   4. Kode lama berawalan `ADMIN:` dimigrasikan ke token baru.

create or replace function public.cloud_token_baru()
returns text language sql volatile as $$
  select 'CLOUD-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 4))
      || '-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 4))
      || '-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 4));
$$;

create or replace function public.admin_grant_cloud_license(
  p_school_name text,
  p_offline_license_id text,
  p_username text default 'admin-uks',
  p_plan text default 'SCHOOL',
  p_duration_days integer default 365,
  p_level text default 'SMA'
) returns json
language plpgsql security definer set search_path = public as $$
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
  v_token text;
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
    v_token := public.cloud_token_baru();
    insert into public.cloud_licenses(code, school_id, offline_license_id, username, school_name,
      plan, duration_days, starts_at, expires_at, grace_until, status, renewed_count)
    values (v_token, v_school.id, v_off, v_user, v_name,
      v_plan, v_days, v_base, v_expires, v_grace, 'ACTIVE', 0)
    returning * into v_lic;
  else
    -- Token lama dipertahankan; hanya kode lama 'ADMIN:…' yang diganti.
    v_token := case
      when v_lic.code is null or v_lic.code like 'ADMIN:%' or trim(v_lic.code) = ''
        then public.cloud_token_baru()
      else v_lic.code
    end;
    update public.cloud_licenses l set
      code = v_token,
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
    'grace_days', 7,
    'renewed_count', v_lic.renewed_count,
    'previous_plan', v_plan_lama,
    'cloud_token', v_token
  );
end;
$$;

grant execute on function public.admin_grant_cloud_license(text, text, text, text, integer, text) to service_role;

-- Migrasi kode lama 'ADMIN:…' milik sekolah yang sudah terdaftar.
update public.cloud_licenses l
   set code = public.cloud_token_baru(), updated_at = now()
 where l.code like 'ADMIN:%';
