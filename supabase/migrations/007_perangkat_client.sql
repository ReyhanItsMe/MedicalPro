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
