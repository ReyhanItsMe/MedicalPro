-- Uji isolasi RLS antar sekolah (Tingkat 4 no.10).
-- Jalankan sebagai service_role (SQL Editor Supabase). Ganti UUID di bawah
-- dengan sekolah & user dari data `schools`/`school_members` Anda.
-- Semua pernyataan berada dalam satu transaksi; rollback mengembalikan keadaan.

-- 0. (opsional) buat baris uji di sekolah B sebagai service_role
-- insert into public.patients (school_id, full_name, created_at)
--   values ('<SCHOOL_B>', 'UJI-RLS-JANGAN-DIPAKAI', now());

begin;

select set_config('role', 'authenticated', true);
select set_config(
  'request.jwt.claims',
  '{"sub":"<USER_A_UUID>","role":"authenticated","email":"host@cloud.medicalpro.id"}',
  true
);

-- 1. Baca sekolah B dari user sekolah A → wajib 0
select 'baca_sekolah_lain' as uji, count(*) as hasil
  from public.patients where school_id = '<SCHOOL_B>';

-- 2. Baca data sekolah sendiri → wajib sesuai isi nyata
select 'baca_sekolah_sendiri' as uji, count(*) as hasil from public.calendar_events;

-- 3. Daftar sekolah → wajib hanya sekolah sendiri (1)
select 'daftar_sekolah' as uji, count(*) as hasil from public.schools;

-- 4. Tulis ke sekolah B dari user sekolah A → wajib GAGAL (42501 RLS)
--    (biarkan baris insert aktif untuk melihat errornya)
insert into public.patients (school_id, full_name, created_at)
  values ('<SCHOOL_B>', 'UJI-TULIS-LINTAS', now());

rollback;

-- 5. bersihkan baris uji (sebagai service_role)
-- delete from public.patients where full_name = 'UJI-RLS-JANGAN-DIPAKAI';
