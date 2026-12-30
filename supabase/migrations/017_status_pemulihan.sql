-- MedicalPro Cloud — bagian 17: status pemulihan data (restore) di sekolah.
--
-- Kenapa perlu: pemulihan backup hanya dilakukan Akun Pusat (Host). Selama proses
-- itu, data di Server Pusat belum final. Perangkat Client perlu tahu agar tidak
-- menulis/menarik data setengah jadi, dan perlu tahu kapan selesai supaya bisa
-- menarik ulang data terbaru.
--
-- Satu baris per sekolah (`school_id` = kunci utama). Status yang dipakai:
--   RUNNING   : Host sedang memulihkan data (Client menunggu, tidak menulis)
--   DONE      : pemulihan selesai, Client wajib menarik ulang data
--   CANCELLED : pemulihan dibatalkan, Client boleh lanjut seperti biasa
--
-- Semua penulisan lewat RPC SECURITY DEFINER di bawah ini (peran Host diperiksa).

create table if not exists public.cloud_restores (
  school_id uuid primary key references public.schools(id) on delete cascade,
  status text not null default 'RUNNING',
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  device_name text,
  updated_at timestamptz not null default now()
);

alter table public.cloud_restores enable row level security;

drop policy if exists restore_baca on public.cloud_restores;
create policy restore_baca on public.cloud_restores
  for select to authenticated
  using (school_id = public.my_school_id());

-- ---------- mulai pemulihan (Host saja) ----------
create or replace function public.cloud_restore_mulai(p_device text default null)
returns json language plpgsql security definer set search_path = public as $$
declare
  sid uuid := public.my_school_id();
  nama text := nullif(trim(coalesce(p_device, '')), '');
begin
  if sid is null then
    raise exception 'akun belum terhubung ke sekolah' using errcode = '22023';
  end if;
  if not public.is_supervisor(sid) then
    raise exception 'hanya supervisor (Host) yang boleh memulihkan data' using errcode = '42501';
  end if;

  insert into public.cloud_restores (school_id, status, started_at, finished_at, device_name, updated_at)
  values (sid, 'RUNNING', now(), null, coalesce(nama, 'Akun Pusat'), now())
  on conflict (school_id) do update
    set status = 'RUNNING',
        started_at = now(),
        finished_at = null,
        device_name = coalesce(nama, public.cloud_restores.device_name),
        updated_at = now();

  return json_build_object('status', 'RUNNING', 'started_at', now());
end $$;

-- ---------- selesai / batal (Host saja) ----------
create or replace function public.cloud_restore_selesai(p_status text default 'DONE')
returns json language plpgsql security definer set search_path = public as $$
declare
  sid uuid := public.my_school_id();
  st text := upper(trim(coalesce(p_status, 'DONE')));
begin
  if sid is null then
    raise exception 'akun belum terhubung ke sekolah' using errcode = '22023';
  end if;
  if not public.is_supervisor(sid) then
    raise exception 'hanya supervisor (Host) yang boleh menutup status pemulihan' using errcode = '42501';
  end if;
  if st not in ('DONE', 'CANCELLED') then
    raise exception 'status pemulihan tidak valid: %', p_status using errcode = '22023';
  end if;

  update public.cloud_restores
     set status = st, finished_at = now(), updated_at = now()
   where school_id = sid;

  return json_build_object('status', st, 'finished_at', now());
end $$;

-- ---------- baca status (semua anggota sekolah) ----------
create or replace function public.cloud_restore_status()
returns json language plpgsql stable security definer set search_path = public as $$
declare
  sid uuid := public.my_school_id();
  r public.cloud_restores;
begin
  if sid is null then
    raise exception 'akun belum terhubung ke sekolah' using errcode = '22023';
  end if;

  select * into r from public.cloud_restores where school_id = sid;
  if r.school_id is null then
    return json_build_object('status', 'NONE');
  end if;

  return json_build_object(
    'status', r.status,
    'started_at', r.started_at,
    'finished_at', r.finished_at,
    'device_name', r.device_name
  );
end $$;

revoke all on function public.cloud_restore_mulai(text) from public;
revoke all on function public.cloud_restore_selesai(text) from public;
revoke all on function public.cloud_restore_status() from public;

grant execute on function public.cloud_restore_mulai(text) to authenticated;
grant execute on function public.cloud_restore_selesai(text) to authenticated;
grant execute on function public.cloud_restore_status() to authenticated;

comment on table public.cloud_restores is
  'Status pemulihan data per sekolah: dipakai Client agar menunggu saat Host memulihkan data.';
