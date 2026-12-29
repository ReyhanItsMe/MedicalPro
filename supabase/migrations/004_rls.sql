-- MedicalPro Cloud — bagian 4: Row Level Security.
-- Aturan: anggota sekolah boleh baca/tulis data sekolahnya; hapus permanen &
-- perubahan identitas sekolah hanya untuk OWNER/ADVISOR. Peran anon ditutup total.

-- ---------- tabel domain (memakai kolom school_id) ----------
do $$
declare
  t text;
begin
  foreach t in array array[
    'classes','patients','patient_flags','treatments','treatment_items','treatment_handlers',
    'volunteers','duty_schedules','duty_attendances','duty_active_days','duty_holidays','sanction_logs',
    'inventory_items','inventory_batches','stock_mutations','medical_assets',
    'rab_plans','rab_items','cash_transactions','emergency_contacts','calendar_events',
    'notifications','photos','school_settings','sync_state','devices'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_baca', t);
    execute format('drop policy if exists %I on public.%I', t || '_tambah', t);
    execute format('drop policy if exists %I on public.%I', t || '_ubah', t);
    execute format('drop policy if exists %I on public.%I', t || '_hapus', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.is_school_member(school_id))', t || '_baca', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (public.is_school_member(school_id))', t || '_tambah', t);
    execute format('create policy %I on public.%I for update to authenticated using (public.is_school_member(school_id)) with check (public.is_school_member(school_id))', t || '_ubah', t);
    execute format('create policy %I on public.%I for delete to authenticated using (public.is_school_admin(school_id))', t || '_hapus', t);
  end loop;
end $$;

-- audit_logs: hanya boleh ditambah & dibaca, tidak boleh diubah/dihapus anggota.
alter table public.audit_logs enable row level security;
drop policy if exists audit_logs_baca on public.audit_logs;
drop policy if exists audit_logs_tambah on public.audit_logs;
create policy audit_logs_baca on public.audit_logs
  for select to authenticated using (public.is_school_member(school_id));
create policy audit_logs_tambah on public.audit_logs
  for insert to authenticated with check (public.is_school_member(school_id));

-- ---------- schools ----------
alter table public.schools enable row level security;
drop policy if exists schools_baca on public.schools;
drop policy if exists schools_ubah on public.schools;
create policy schools_baca on public.schools
  for select to authenticated using (public.is_school_member(id));
create policy schools_ubah on public.schools
  for update to authenticated using (public.is_school_admin(id)) with check (public.is_school_admin(id));

-- ---------- school_members ----------
alter table public.school_members enable row level security;
drop policy if exists members_baca on public.school_members;
drop policy if exists members_ubah on public.school_members;
drop policy if exists members_tambah on public.school_members;
drop policy if exists members_hapus on public.school_members;
create policy members_baca on public.school_members
  for select to authenticated using (public.is_school_member(school_id) or user_id = auth.uid());
create policy members_tambah on public.school_members
  for insert to authenticated with check (public.is_school_admin(school_id));
create policy members_ubah on public.school_members
  for update to authenticated using (public.is_school_admin(school_id)) with check (public.is_school_admin(school_id));
create policy members_hapus on public.school_members
  for delete to authenticated using (public.is_school_admin(school_id) and user_id <> auth.uid());

-- ---------- licenses ----------
alter table public.licenses enable row level security;
drop policy if exists licenses_baca on public.licenses;
drop policy if exists licenses_tambah on public.licenses;
drop policy if exists licenses_ubah on public.licenses;
create policy licenses_baca on public.licenses
  for select to authenticated using (public.is_school_member(school_id));
create policy licenses_tambah on public.licenses
  for insert to authenticated with check (public.is_school_admin(school_id));
create policy licenses_ubah on public.licenses
  for update to authenticated using (public.is_school_admin(school_id)) with check (public.is_school_admin(school_id));

-- ---------- hak akses tabel ----------
revoke all on all tables in schema public from anon;
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
