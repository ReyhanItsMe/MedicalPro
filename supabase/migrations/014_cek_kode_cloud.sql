-- MedicalPro Cloud — bagian 14: pemeriksa kode tanpa login.
--
-- Kenapa perlu: aplikasi menurunkan identitas akun cloud secara deterministik dari
-- kode lisensi, jadi untuk kode yang benar-benar baru akunnya belum ada dan harus
-- dibuat (sign_up) sebelum `cloud_redeem_code` bisa dipanggil. Tanpa pemeriksaan,
-- kode asal-asalan pun membuat akun baru di `auth.users` ("akun sampah") sebelum
-- akhirnya ditolak.
--
-- Fungsi ini menjawab satu pertanyaan saja: "kode ini terdaftar atau tidak".
-- Aman untuk `anon` karena hanya mengembalikan boolean, tanpa membocorkan nama
-- sekolah, pemilik, atau masa berlaku.

create or replace function public.cloud_cek_kode(p_code text) returns boolean
language sql
stable
security definer
set search_path = public
as $$
  with k as (select upper(trim(coalesce(p_code, ''))) as kode)
  select exists (
      select 1 from public.cloud_licenses l, k
       where k.kode <> '' and upper(trim(l.code)) = k.kode and l.school_id is not null
    )
    or exists (
      select 1 from public.licenses li, k
       where k.kode <> '' and upper(trim(li.code)) = k.kode and li.is_active
    );
$$;

revoke all on function public.cloud_cek_kode(text) from public;
grant execute on function public.cloud_cek_kode(text) to anon, authenticated;

comment on function public.cloud_cek_kode(text) is
  'Cek keberadaan kode lisensi cloud tanpa login (dipakai aplikasi sebelum mendaftar akun).';
