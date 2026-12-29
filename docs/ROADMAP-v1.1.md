# Roadmap fitur MedicalPro v1.1

Daftar permintaan pengguna (17 poin) dan status pengerjaannya — **semua selesai per v1.3.0**.
Status: ✅ selesai · 🚧 sebagian · ⏳ berikutnya

| # | Permintaan | Status | Catatan |
|---|------------|--------|---------|
| 1 | Mode opsional di pemindai: Absen Relawan / Scan Sakit | ✅ | Tombol mode di atas kamera; bawaan **Scan Sakit**. Hasil QR otomatis diarahkan ke `duty.scan` atau alur pasien. Scanner dari dalam form tetap tanpa pilihan mode agar tidak salah catat. |
| 2 | Hilangkan border fokus (kuning) pada grafik | ✅ | `.recharts-*` di `theme.css`: `outline/box-shadow: none`, tooltip detail tetap muncul saat diklik/hover. |
| 3 | Statistik lengkap & transparan (semua kategori, bukan hanya keluhan/kelas) | ✅ | Halaman **Statistik Lengkap**: kunjungan per hari/jam/hari-pekan/kelas, semua keluhan, triage, relawan penanganan, pemakaian obat, presensi, rujukan, dan tabel seluruh kunjungan (tab **Data Transparan**). |
| 4 | Siswa paling sering sakit + keluhan + tanda "suruh periksa dokter" | ✅ | Daftar siswa dengan ≥2 kunjungan pada rentang + keluhan; tombol **Periksa Dokter** (tanda) dan **Hapus Tanda**. |
| 5 | Ketersediaan alat medis (oksigen, oximeter, dll) | ✅ | Panel **Alat Medis & Oksigen** di halaman Inventaris: sisa isi (liter/unit/%), batas minimal, lokasi, tombol catat pemakaian & isi ulang, peringatan habis/menipis. |
| 6 | Detail & edit riwayat | ✅ | Riwayat menampilkan seluruh detail (keluhan, tanda vital, obat/alat, relawan, rujukan) dan bisa langsung diedit dari profil pasien maupun tabel riwayat. |
| 7 | Detail penanganan: tanda vital berubah (pusing → sesak, SpO₂ turun, TD) | ✅ | Form penanganan punya SpO₂, TD, nadi, suhu, napas, triage, catatan, rujukan; tersimpan per kunjungan dan tampil di riwayat. |
| 8 | Semua catatan masuk statistik | ✅ | Tanda vital, triage, rujukan, relawan penanganan, dan pemakaian obat ikut terhitung & tampil. |
| 9 | Kapasitas maksimal UKS + peringatan sedang/berat (tetap bisa masuk) | ✅ | Setelan **Kapasitas Maksimal UKS**; banner peringatan sedang (≥80%) dan tinggi (>kapasitas) di Beranda, halaman Statistik, dan form penanganan — pencatatan tetap diizinkan. |
| 10 | Indikator koneksi bertulisan Online/Offline | ✅ | Header menampilkan teks **Online/Offline** (selain titik warna). |
| 11 | Kalender pengingat + ikon di header + tandai hari libur | ✅ | Ikon **Kalender** di header: grid bulanan, tambah pengingat, tandai **hari libur** (presensi jaga otomatis libur), pengingat otomatis obat mendekati kedaluwarsa. |
| 12 | Info relawan: WhatsApp, foto, role, tingkatan, catatan pembimbing | ✅ | Form relawan + kartu & halaman detail; tombol WhatsApp/telepon. |
| 13 | Halaman khusus relawan (detail lengkap) | ✅ | Tombol **Detail** pada kartu relawan: profil, jadwal, rekap presensi, riwayat penanganan. |
| 14 | Relawan penanganan (bisa >1, shift pagi/siang) | ✅ | Multi-select relawan di form penanganan, tampil di riwayat sebagai "Ditangani: …". |
| 15 | Kontak darurat (WA/telepon, guru/kepsek/pembimbing/ambulans) | ✅ | Pengaturan → **Kontak Darurat**, CRUD + tombol WhatsApp/telepon langsung. |
| 16 | Perbaikan UI offside + responsif lebar/desktop | ✅ | Pencegahan teks keluar kartu (`overflow-wrap`, `min-width:0`, `overflow-x`), tabel tidak melebar, grid 3 kolom di layar ≥1536px, kontainer 1500px. |
| 17 | Halaman notifikasi + notifikasi native OS | ✅ | Halaman **Notifikasi** (badge belum dibaca di header, filter, tandai dibaca, tombol uji) + `tauri-plugin-notification` untuk notifikasi native Android (izin diminta otomatis). Sinkronisasi kondisi: kapasitas, stok, kedaluwarsa, tindak lanjut siswa, agenda hari ini. |

## Skema database
Migrasi v3 (`src-tauri/src/db/schema_v3.sql`) menambahkan:
tanda vital & rujukan pada `treatments`, `treatment_handlers`, kolom profil `volunteers`,
`emergency_contacts`, `patient_flags`, `calendar_events`, `notifications`.

## Tambahan v1.4.0

| # | Permintaan | Status | Catatan |
|---|------------|--------|---------|
| 18 | Satuan jadi pilihan (ml, L, g, kg, pcs, tablet, …) dengan sistem perhitungan berbeda | ✅ | `src/lib/units.ts`: keluarga VOLUME/MASS/COUNT + faktor konversi. Dipakai di alat medis (oksigen) dan satuan inventaris. Ganti satuan otomatis mengonversi angka. |
| 19 | Angka bisa diketuk untuk input langsung (2000 ml tanpa klik 2000×) | ✅ | Ketuk angka pada kartu alat medis → kolom isian; tombol +/− memakai langkah wajar per satuan (ml: 100, L: 0,5). |
| 20 | Statistik tidak dipaksa satu layar | ✅ | Grafik batang & area memakai lebar tetap per titik dan wadah `overflow-x-auto` (geser horizontal), chip triage juga bisa digeser. |

## Tambahan v1.5.0 — Lisensi offline per sekolah

- [x] Modul `license.rs` (Ed25519): public key tertanam, kode `MEDPRO.<payload>.<signature>`.
- [x] Kode lisensi mengikat **nama sekolah**, tier (`SCHOOL` / `PMR`), tanggal terbit, dan ID lisensi.
- [x] Guard: pembuatan Akun Pusat/Host wajib lisensi aktif; perangkat Client tidak perlu lisensi.
- [x] `tools/keygen` (crate terpisah): `init` membuat keypair, `sign` menerbitkan kode per sekolah.
- [x] Workflow manual `.github/workflows/licensed-build.yml`: isi nama sekolah + tier → kode lisensi,
      lintas periksa (bentuk, isi, tanda tangan vs public key tertanam, nama sekolah, tier, unit test),
      lalu build APK universal bertanda tangan dalam satu kali jalan.
- [x] `scripts/license-check.mjs` memverifikasi tanda tangan Ed25519 dengan public key yang benar-benar
      tertanam di aplikasi (bukan hanya bentuk teksnya).
- [x] Dokumen `docs/LISENSI.md` + secret `LICENSE_PRIVATE_KEY`.

## Tambahan v1.6.0 — Pembaruan dependensi & kesiapan Cloud

- [x] Frontend: Vite 7.3 → **8.4.6** (Rolldown), TypeScript 5.9 → **6.0.3**,
      Vitest 4.1 → **5.1.2**, ESLint 9.39 → **10.17**, `@eslint/js` 10, `typescript-eslint` 8.79,
      `@vitejs/plugin-react` 5.2 → **6.4**, `framer-motion` 12 → **15**.
      (TypeScript belum ke 7 karena `typescript-eslint` masih membatasi `<6.1`.)
- [x] Rust: `rusqlite` 0.32 → **0.44**, `zip` 2 → **9**, `rand` 0.8 → **0.10**,
      `sha2` 0.10 → **0.11**, `base64` 0.22 → **0.23**, `ed25519-dalek` 2 → **3**,
      `argon2` 0.5 → **0.6**, `reqwest` 0.12 → **0.13**, `tokio-tungstenite` 0.26 → **0.30**,
      `tower-http` 0.6 → **0.7**. Satu penyesuaian kode: `rand::thread_rng()` → `rand::rng()`.
- [x] `engines.node >= 22.12.0` (Vitest 5 & Vite 8 mensyaratkan Node 22 modern);
      CI sudah memakai Node 22.
- [x] CSP aplikasi mengizinkan koneksi ke project Supabase `MedicalPro`
      (`https://…supabase.co` + `wss://…supabase.co`) sebagai persiapan sinkronisasi cloud.
- [x] Skema cloud Supabase (31 tabel, RLS, storage, RPC) masuk repo di `supabase/`.

## Tambahan v1.7.0 — Akses Online (cloud) dari aplikasi client

- Halaman **Akses Online** di dalam APK (`src/components/pages/CloudPage`): login email sekolah,
  gabung pakai kode lisensi, daftarkan sekolah, ringkasan, tambah pasien & kunjungan, daftar perangkat.
- `src/services/cloud.ts` — klien Supabase berbasis `fetch` (kunci publishable, sesi disimpan lokal,
  refresh token otomatis, pesan galat berbahasa Indonesia).
- `src/stores/cloud.ts` — status sesi/sekolah + aksi; perangkat mendaftar sendiri sekali per sesi.
- Pintu masuk: layar awal onboarding, layar *Hubungkan ke Host*, dan Pengaturan → Jaringan.
- Perangkat client **tidak** butuh Akun Pusat lokal untuk mode ini (`status.mode === 'none'` + sesi cloud
  langsung membuka layar Akses Online).
