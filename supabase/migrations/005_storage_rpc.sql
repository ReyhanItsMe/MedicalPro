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
