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
