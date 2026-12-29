# MedicalPro Cloud (Supabase)

Skema basis data **versi online** untuk aplikasi MedicalPro (Tauri v2 + React).
Aplikasi tetap *local-first* memakai SQLite di perangkat; Supabase dipakai saat
sekolah mengaktifkan paket **Cloud** (sinkronisasi multi-perangkat, cadangan,
dasbor daring). Tidak ada tabel lokal yang dibuang — tabel cloud ini adalah
pasangan (mirror) dari 27 tabel SQLite `schema_v1..v4.sql`.

| Item | Nilai |
| --- | --- |
| Project | `MedicalPro` |
| Ref | `wzvdlkjeimocececclsy` |
| Region | `ap-southeast-1` (Singapore) |
| PostgreSQL | 17.12 |
| Status | ACTIVE_HEALTHY, 8 migrasi ter-apply, 31 tabel, 117 policy RLS, 13 fungsi/RPC |
| URL API | `https://wzvdlkjeimocececclsy.supabase.co` |
| Migrasi | 8 (001–008) |
| Kunci klien | `sb_publishable_WhBG-iog8lwSKOHVg4_o5g_KClpOvYl` |

## 1. Struktur folder

```
supabase/
├── migrations/
│   ├── 001_inti_sekolah.sql        sekolah, anggota, lisensi, perangkat, sync_state, helper RLS
│   ├── 002_medis_inventaris.sql    kelas, pasien, kunjungan, relawan/piket, inventaris FEFO, alat medis
│   ├── 003_keuangan_kontak.sql     RAB, kas, kontak darurat, kalender, notifikasi, audit, foto
│   ├── 004_rls.sql                 Row Level Security + hak akses peran
│   ├── 005_storage_rpc.sql         bucket foto privat + fungsi create_school/join_school_with_code/my_schools/school_summary
│   ├── 006_idempotensi_realtime.sql processed_requests + publikasi realtime
│   ├── 007_perangkat_client.sql    activate_license, register_device, client_bootstrap
│   └── 008_identitas_perangkat.sql identitas perangkat per akun (school_id, device_name, user_id)
├── medicalpro-cloud.sql            gabungan semua migrasi (untuk dijalankan manual di SQL Editor)
├── SKEMA.md                        kamus data: 31 tabel + kolom
├── .env.example                    contoh variabel lingkungan
└── README.md
```

## 2. Pola desain tabel

Setiap tabel domain memakai pola yang sama supaya sinkronisasi mudah:

| Kolom | Guna |
| --- | --- |
| `id uuid` | kunci primer cloud (`gen_random_uuid()`), stabil saat data pindah perangkat |
| `school_id uuid` | **tenant** — semua data dipisah per sekolah, dasar seluruh policy RLS |
| `local_id bigint` | id `INTEGER` dari SQLite perangkat asal, untuk memetakan data lama |
| `<relasi>_local_id` | nilai relasi versi lokal, sehingga sync bisa jalan bertahap |
| `updated_at` | diisi otomatis oleh trigger `set_updated_at()` |
| `deleted_at` | hapus lunak (data tidak benar-benar hilang saat sync) |

Tabel anak yang butuh relasi memakai dua kolom: `patient_id uuid` (kunci cloud)
**dan** `patient_local_id bigint` (kunci perangkat). Pemetaan
`(school_id, local_id) -> id` dibuat unik lewat indeks `uq_<tabel>_local`.

## 3. Pemetaan 27 tabel lokal → tabel cloud

| Tabel SQLite lokal | Tabel cloud |
| --- | --- |
| `school_account` | `schools` + `school_members` |
| `app_settings` | `school_settings` (key/value) |
| `connected_sessions` | `devices` |
| `processed_requests` | `processed_requests` |
| `classes`, `patients`, `patient_flags` | sama |
| `treatments`, `treatment_items`, `treatment_handlers` | sama |
| `volunteers`, `duty_schedules`, `duty_attendances`, `duty_active_days`, `duty_holidays`, `sanction_logs` | sama |
| `inventory_items`, `inventory_batches`, `stock_mutations` | sama |
| `rab_plans`, `rab_items`, `cash_transactions` | sama |
| `emergency_contacts`, `calendar_events`, `notifications`, `audit_logs`, `medical_assets` | sama |
| *(baru di cloud)* | `licenses`, `sync_state`, `photos` |

`photos` adalah tabel baru: metadata foto (pasien/relawan/barang). Berkas
fisiknya disimpan di Storage, bukan di database.

## 4. Aturan akses (RLS)

Semua 31 tabel memakai `ENABLE ROW LEVEL SECURITY`; peran `anon` dicabut total.

| Peran | Hak |
| --- | --- |
| `anon` (tanpa login) | tidak bisa membaca/menulis apa pun |
| `authenticated` + anggota sekolah | baca & tulis data sekolahnya sendiri (`is_school_member`) |
| `authenticated` + OWNER/ADVISOR | hapus permanen, ubah sekolah, kelola anggota & lisensi (`is_school_admin`) |
| `service_role` | hanya di server/CI, melewati RLS — **jangan pernah dibundel ke APK** |

Helper SQL yang tersedia: `is_school_member(uuid)`, `is_school_admin(uuid)`,
`my_school_id()`, `my_school_ids()`. Semuanya `security definer` dengan
`search_path` tetap, jadi aman dari rekursi policy.

## 5. Fungsi RPC (dipanggil dari app)

```ts
// daftarkan sekolah baru — pemanggil otomatis jadi OWNER
const { data: schoolId } = await supabase.rpc('create_school', {
  p_name: 'SMK Al-Marwah Pamengpeuk',
  p_level: 'SMK',
  p_city: 'Garut',
  p_advisor: 'Bu Rina',
  p_academic_year: '2026/2027',
})

// gabung ke sekolah memakai kode lisensi Ed25519 yang sudah aktif
await supabase.rpc('join_school_with_code', { p_code: 'MEDPRO.xxxx.yyyy' })

// daftar sekolah yang boleh diakses akun ini + perannya
const { data: schools } = await supabase.rpc('my_schools')

// aktifkan kode lisensi (hanya OWNER/ADVISOR) supaya perangkat lain bisa gabung
await supabase.rpc('activate_license', { p_code: kodeLisensi, p_tier: 'SCHOOL' })

// perangkat ini mendaftar sebagai CLIENT (upsert per akun+sekolah)
await supabase.rpc('register_device', { p_device_name: 'HP Relawan 1', p_platform: 'ANDROID' })

// satu panggilan setelah login: informasi sekolah, peran, settings, daftar perangkat
const { data: bootstrap } = await supabase.rpc('client_bootstrap')

// kartu statistik dasbor dalam satu panggilan
const { data: ringkasan } = await supabase.rpc('school_summary', { p_school: schoolId })
// -> { patients, volunteers, treatments_today, resting, low_stock,
//      expiring_30d, cash_balance, rab_pending, unread_notifications, ... }
```

## 5b. Alur client (perangkat kedua dan seterusnya)

```
HP 1 (OWNER)                         Supabase                          HP 2 (CLIENT)
─────────────                        ────────                          ─────────────
daftar akun  ─────────────────────▶  auth.users
create_school ─────────────────────▶  schools + school_members(OWNER)
activate_license(kode) ────────────▶  licenses (aktif)
register_device ───────────────────▶  devices (CLIENT)
                                                                       daftar akun ──▶ auth.users
                                                                       join_school_with_code(kode)
                                                                          └─────────▶ school_members(VOLUNTEER)
                                                                       register_device ─▶ devices (CLIENT)
                                                                       client_bootstrap ◀─ sekolah + peran + settings
```

- Kode lisensi adalah kunci masuk perangkat lain. Kode **harus** sudah diaktifkan OWNER
  (`activate_license`); tanpa itu `join_school_with_code` menolak.
- Verifikasi tanda tangan lisensi tetap dilakukan **offline di aplikasi** (Ed25519). Cloud
  hanya menyimpan kode yang diaktifkan sebagai syarat bergabung.
- Identitas perangkat unik pada `(school_id, device_name, user_id)` — dua relawan yang
  memakai browser/HP bernama sama tidak lagi saling menimpa.
- Peran `VOLUNTEER` boleh mencatat pasien/kunjungan/piket, tetapi tidak boleh mengubah
  identitas sekolah, mengaktifkan lisensi, atau menghapus data permanen.

## 6. Storage foto

Bucket `medicalpro-photos` bersifat **privat**, batas 5 MB, hanya
`image/jpeg|png|webp`. Aturan path: `<school_id>/<folder>/<nama-berkas>`.
Policy Storage memakai prefiks folder sebagai penentu sekolah, jadi sekolah A
tidak mungkin membaca foto sekolah B.

```ts
await supabase.storage
  .from('medicalpro-photos')
  .upload(`${schoolId}/patients/${patientId}.jpg`, file, { upsert: true })
```

## 7. Cara memakai dari aplikasi

1. Isi variabel lingkungan dari `.env.example` (lihat juga `.env.example` di root repo).
2. `npm i @supabase/supabase-js`
3. Pola klien yang disarankan (satu instance, sesi disimpan oleh SDK):

```ts
import { createClient } from '@supabase/supabase-js'

export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY,
  { auth: { persistSession: true, autoRefreshToken: true } },
)
```

4. Alur login → `supabase.auth.signInWithPassword` → `rpc('my_schools')` →
   simpan `school_id` aktif di store lokal → semua query otomatis tersaring RLS.
5. Sinkronisasi: kirim data lokal bertanda `dirty`, tulis dengan `local_id`
   sebagai kunci idempoten, catat `request_id` di `processed_requests` agar satu
   kiriman tidak diproses dua kali.

## 8. Hasil pengujian (bukan asumsi)

Diuji langsung di project dengan transaksi uji yang dibatalkan/dibersihkan
sesudahnya (0 baris sisa):

| # | Uji | Hasil |
| --- | --- | --- |
| 1 | `create_school` sebagai user login | ok, pemanggil jadi OWNER |
| 2 | `my_schools()` | 1 sekolah terdaftar |
| 3 | tulis kelas/pasien/kunjungan/batch/kas/item/notifikasi | ok |
| 4 | `school_summary()` | `patients=1, treatments_today=1, low_stock=1, expiring_30d=1, cash_balance=50000` |
| 5 | hapus data sebagai OWNER | ok |
| 6 | baca `patients` sebagai non-anggota | 0 baris |
| 7 | baca `schools` sebagai non-anggota | 0 baris |
| 8 | `school_summary` sebagai non-anggota | ditolak |
| 9 | insert `patients` sebagai non-anggota | ditolak RLS |
| 10 | baca sebagai `anon` | ditolak (42501) |
| 11 | trigger `updated_at` | 27 trigger aktif |
| 12 | publikasi realtime | 9 tabel (`treatments`, `patients`, `duty_attendances`, `inventory_batches`, `stock_mutations`, `cash_transactions`, `notifications`, `medical_assets`, `volunteers`) |

## 9. Catatan operasional

- **Jangan** menyimpan `service_role` di aplikasi. Hanya `publishable`/anon.
- `processed_requests` wajib dipakai sebelum menulis hasil sync, supaya kiriman
  ganda (offline → online) tidak membuat data dobel.
- Semua penghapusan di aplikasi = `deleted_at` (hapus lunak). Penghapusan keras
  hanya oleh OWNER/ADVISOR.
- Lisensi tetap diverifikasi **offline** di aplikasi (Ed25519, kunci privat di
  GitHub Secrets). Tabel `licenses` cloud hanya untuk mendata aktivasi dan
  memvalidasi `join_school_with_code`, bukan menggantikan verifikasi tanda tangan.
- Migrasi berikutnya: tambahkan file `009_*.sql` dan jalankan
  `supabase db push` atau tempel ke SQL Editor (semua migrasi bersifat idempoten:
  `create table if not exists`, `drop policy if exists`).

## 10. Nilai proyek yang perlu diingat

- ref: `wzvdlkjeimocececclsy` — host DB: `db.wzvdlkjeimocececclsy.supabase.co`
- anon (legacy JWT) tersedia bila SDK lama dipakai; kunci baru
  `sb_publishable_...` disarankan untuk kode baru.
