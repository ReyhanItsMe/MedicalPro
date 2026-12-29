# AGENTS.md — Panduan Kerja Agent & Developer MedicalPro

Dokumen ini adalah kontrak aturan teknis dan alur kerja untuk setiap AI coding agent maupun developer yang mengerjakan repositori **MedicalPro**. Baca dokumen ini bersama `PRD.md` dan `DESIGN.md` sebelum membuat perubahan kode apa pun.

---

## 1. Konteks Proyek

- **Produk**: **MedicalPro** — aplikasi manajemen UKS sekolah mandiri (terpisah dari sistem sekolah).
- **Platform**: **Tauri v2** lintas platform: **Windows** (`.msi`/`.exe`), **Linux** (`.AppImage`/`.deb`), dan **Android** (**1 APK universal** berisi 32-bit `armeabi-v7a` + 64-bit `arm64-v8a`).
- **Arsitektur Data**: **Local-First** (SQLite + foto lokal terkompresi di perangkat) sebagai sumber utama.
  **Akses Online (cloud) bersifat opsional**: perangkat client dapat login email sekolah lalu
  membaca/menulis pasien & kunjungan langsung ke Supabase tanpa Akun Pusat. Tidak boleh menambahkan
  ketergantungan API eksternal berbayar.
- **Dua jalur client** (jangan dicampur): (a) **LAN** — QR Pairing ke Akun Pusat, tanpa internet;
  (b) **Cloud** — `src/services/cloud.ts` + `src/stores/cloud.ts` + `pages/CloudPage`, butuh internet.
  Jalur cloud hanya memakai kunci *publishable* di klien; izin ditegakkan RLS Supabase.
- **Model Akses**: Pengurus tepercaya (ketua, wakil, bendahara) memegang akses penuh. **Jangan tambahkan sistem RBAC/role bertingkat yang rumit.** Cukup gunakan dua mode koneksi: **Akun Pusat (Host)** dan **Perangkat Terhubung (Client)**.
- **Build & Rilis**: Otomatis melalui **GitHub Actions** (tag rilis `v*.*.*` atau `workflow_dispatch`).

---

## 2. Tech Stack & Struktur Repositori

- **Frontend**: React + Vite + TypeScript (strict) + Tailwind CSS + `framer-motion` + `lucide-react`.
- **Audio / SFX**: Web Audio API sintetis (`SoundEngine`) — **tanpa file `.mp3`/`.wav` eksternal**.
- **Backend (Tauri v2 / Rust)**: `rusqlite` atau `sqlx` (SQLite + migrasi otomatis), `axum` + `tokio` (HTTP/WebSocket server lokal khusus mode Host), `argon2` (hashing password), `zip` (backup/restore), `local-ip-address` (deteksi IP LAN/Hotspot).
- **QR Scanner**:
  - Android: `tauri-plugin-barcode-scanner` (kamera native).
  - Desktop (Windows/Linux): webcam (`html5-qrcode` / `@zxing/browser`) + dukungan USB QR Scanner (mode keyboard HID).

```text
medicalpro/
├── .github/workflows/          # CI/CD build Windows, Linux, Android Universal APK
├── PRD.md                      # Sumber kebenaran fitur & bisnis
├── DESIGN.md                   # Sumber kebenaran warna, UI kustom, animasi, SFX
├── AGENTS.md                   # Dokumen aturan ini
├── README.md                   # Panduan build, rilis & signing
├── src/
│   ├── design-system/
│   │   ├── tokens/             # CSS variables tema terang + merah PMI (#C8102E)
│   │   ├── sound/              # SoundEngine (Web Audio API) & hook useSfx()
│   │   └── motion/             # Preset spring/easing Framer Motion
│   ├── components/
│   │   ├── atoms/              # Komponen dasar full custom
│   │   ├── molecules/          # CustomSelect, NumericStepper, DatePicker, dll.
│   │   ├── organisms/          # Modal/BottomSheet, QrScannerOverlay, DataTable, dll.
│   │   ├── templates/          # AppShellTemplate, AuthTemplate
│   │   └── pages/              # Onboarding, Dashboard, Patients, Inventory, Duty, CashRab, Settings
│   ├── services/               # IPC invoke Tauri, HTTP/WS Client sync, offline queue
│   ├── stores/                 # State management lokal
│   └── types/                  # Kontrak TypeScript (sinkron dengan Rust structs)
└── src-tauri/
    ├── src/
    │   ├── db/                 # Koneksi SQLite, migrasi, query atomik
    │   ├── network/            # Axum server, WebSocket broadcast, QR pairing, session auth
    │   ├── backup/             # Export/import arsip .zip / .medpro-backup + foto
    │   ├── commands/           # Tauri IPC commands
    │   └── utils/              # Validasi, deteksi IP lokal, kompresi gambar
    └── gen/android/            # Konfigurasi Gradle (universal APK 32 + 64 bit)
```

---

## 3. Aturan Wajib UI, Atomic Design, Animasi & SFX

1. **Dilarang memakai UI native browser/OS**: Jangan gunakan `<select>`, `<input type="checkbox">`, `<input type="radio">`, `<input type="date">`, `<input type="time">`, `window.alert()`, `window.confirm()`, atau tooltip bawaan browser. Selalu gunakan komponen full custom dari `src/components/`.
2. **Patuhi Atomic Design**:
   - Komponen kecil tanpa logika bisnis → `atoms/`.
   - Gabungan beberapa atom → `molecules/`.
   - Modul UI kompleks → `organisms/`.
   - Tata letak tanpa data bisnis → `templates/`.
   - Jangan menulis ulang tombol/modal/dropdown di dalam file halaman (`pages/`).
3. **Tema & Token Warna**:
   - Wajib tema terang (`#FFFFFF`) dengan warna utama **merah khas PMI (`#C8102E`)**.
   - Gunakan CSS variables/token dari `src/design-system/tokens/`. Hindari hardcode hex acak di komponen.
   - Pastikan kontras teks minimal **4.5:1** dan gunakan `tabular-nums` untuk angka stok, harga, kas, dan timer.
   - **100% Offline Asset**: Bundle font (`Plus Jakarta Sans`/`Inter`, `JetBrains Mono`) secara lokal. Jangan pernah memuat font/CSS/skrip dari CDN internet.
4. **Animasi & SFX**:
   - Bungkus root aplikasi dengan `<MotionConfig reducedMotion="user">`.
   - Animasikan hanya properti GPU-friendly (`transform`, `opacity`, `clip-path`).
   - Panggil SFX melalui hook `useSfx()` (dengan cooldown minimal `50ms`, menghormati toggle mute dan slider volume pengguna di Pengaturan).
5. **Responsif & Sentuhan Android**:
   - Area sentuh minimum **44×44 px** untuk tombol dan opsi dropdown.
   - Terapkan `env(safe-area-inset-top)` / `env(safe-area-inset-bottom)` di Android.
   - Gunakan `user-select: none` pada kontrol navigasi/tombol, namun biarkan input, IP, QR, dan angka laporan tetap bisa disalin.

---

## 4. Aturan Wajib Backend, Database & Jaringan Lokal

1. **Transaksi Atomik untuk Stok & Kas**:
   - Pemakaian obat/alat pada kunjungan berobat **wajib** memakai transaksi database SQLite atomik (potong stok FEFO berdasarkan `expired_date` terdekat + catat `stock_mutations`).
   - Realisasi RAB ke kas dan stok **wajib** atomik agar tidak terjadi stok bertambah tanpa pengeluaran kas (atau sebaliknya).
2. **Aturan Bisnis Inti**:
   - Kelas pasien **wajib** dipilih dari master tabel `classes` (bukan free text).
   - Simpan string QR kartu pelajar secara mentah apa adanya (dukung NIS, URL, angka, atau teks).
   - Sistem presensi jaga menggunakan QR yang sama dengan pasien; status `EXCUSED` (*Izin*) dan `SWAPPED` (*Tukar Shift*) **tidak boleh** memicu sanksi otomatis.
   - Sanksi 1x–3x tidak hadir dan periode reset pelanggaran harus selalu dibaca dari tabel `app_settings` (tidak di-hardcode).
3. **Jaringan LAN / Hotspot / WiFi Router**:
   - **Jangan pernah** mengasumsikan `127.0.0.1` bisa diakses perangkat lain. Selalu deteksi IP LAN/Hotspot aktif dan tampilkan bersama kode **QR Pairing**.
   - Hash semua password akun sekolah dengan **`argon2`**. Token sesi Client wajib diverifikasi di setiap request HTTP/WebSocket ke Host.
   - Setiap mutasi data dari Host maupun Client **wajib** dicatat ke tabel `audit_logs` (nama perangkat, aksi, tabel target, waktu).
   - Sediakan antrean offline sementara (*offline queue*) di Client apabila koneksi terputus di tengah input.
4. **Izin Perangkat**: izin kamera diminta di awal lewat `src/services/permissions.ts`
   (dipanggil `AppShellTemplate`), dan statusnya dapat diperiksa di Pengaturan → Perangkat.
   Jangan memanggil plugin barcode-scanner langsung tanpa melewati helper tersebut.
5. **Akses Online (Cloud)**:
   - Klien cloud ada di `src/services/cloud.ts` (fetch biasa, tanpa SDK) dan hanya boleh memakai
     kunci publishable `sb_publishable_...`; jangan pernah menulis `service_role`/`sb_secret_...` di repo.
   - Alur wajib: `signIn/signUp` → `client_bootstrap` → (bila belum ada sekolah) `create_school`
     atau `join_school_with_code` → `register_device` → baca/tulis `patients` & `treatments` sesuai RLS.
   - `device_name` + platform boleh sama antar akun; identitas perangkat unik pada
     `(school_id, device_name, user_id)` — jangan mengembalikan constraint lama.
   - CSP `connect-src` di `src-tauri/tauri.conf.json` wajib memuat domain Supabase bila menambah
     endpoint baru.
6. **Kompatibilitas Backup & Foto**:
   - Kompres foto barang yang diunggah (maks lebar `1024px`, format JPEG/WebP) sebelum disimpan ke folder aplikasi lokal.
   - Setiap perubahan skema database baru **wajib** menyertakan migrasi yang tidak merusak file restore backup lama (`.zip` / `.medpro-backup`).
  Migrasi ditambahkan sebagai entri baru pada `MIGRATIONS` di `src-tauri/src/db/mod.rs` (contoh: `schema_v2.sql`
  yang menambah `patients.blood_type` dan `patients.medical_notes`) — jangan pernah mengubah entri lama.

---

## 5. Aturan Build Android 32-bit & 64-bit (GitHub Actions)

- Pastikan job Android di GitHub Actions memasang **kedua target Rust**:
  - `aarch64-linux-android` (`arm64-v8a`, 64-bit)
  - `armv7-linux-androideabi` (`armeabi-v7a`, 32-bit)
- Build **1 file APK universal** dengan:
  `npm run tauri android build -- --apk --target aarch64 armv7`
- Sebelum build, workflow **wajib** menjalankan `node scripts/prepare-android-assets.mjs`
  (menyalin `src-tauri/icons/android/**` ke proyek Gradle + menyuntikkan aturan ProGuard ML Kit)
  dan `node scripts/patch-android-signing.mjs`.
  Template Gradle Tauri v2 tidak menyertakan `signingConfigs`, sehingga tanpa patch ini APK
  keluar sebagai `app-universal-release-unsigned.apk` dan Android menolak instalasinya
  ("Paket tampaknya tidak valid").
- `src-tauri/android/proguard-rules.pro` **tidak boleh dihapus/dipertipis**: R8 full mode di build
  rilis memangkas konstruktor registrar ML Kit, dan tanpa keep rules tersebut kamera QR menyebabkan
  aplikasi force close (NullPointerException di `InputImage.fromMediaImage`).
- Ikon aplikasi **tidak** diambil dari template Tauri. Sumbernya `src-tauri/icons/source.png`
  (logo berlatar) dan `public/logo.png` (logo transparan untuk layer adaptive Android); regenerasi
  Android lewat `python3 scripts/android-adaptive-icons.py`.
- **Jangan** aktifkan `--split-per-abi` atau `splits.abi.isEnable = true` di Gradle yang memecah APK menjadi banyak file.
- Keystore rilis Android hanya boleh dibaca dari **GitHub Secrets**. **Dilarang keras** meng-commit file `.jks`/`.keystore` atau password ke repositori.
- Workflow utama (`.github/workflows/build.yml`) fokus pada **Android**; build Windows/Linux dipindah ke `desktop-optional.yml` (manual) tanpa menghapus dukungan Tauri desktop di `tauri.conf.json`.

### 5.1 Kontrak Signing Android (wajib dipatuhi)

- Secret yang dipakai workflow: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.
- Step CI men-decode keystore ke `src-tauri/gen/android/release.keystore` lalu membuat `src-tauri/gen/android/keystore.properties` dengan **`storeFile` berupa path absolut** (agar tidak bergantung direktori kerja Gradle) serta key `password`, `keyAlias` sesuai dokumentasi Tauri. Bila Gradle tetap menghasilkan APK unsigned, CI menandatanganinya dengan `zipalign` + `apksigner` lalu memverifikasinya (`apksigner verify`) sebagai gate wajib.
- **Keystore rilis bersifat permanen**: sekali dipakai merilis, jangan pernah diganti/dibuat ulang. Keystore berbeda = Android menolak `INSTALL_FAILED_UPDATE_INCOMPATIBLE` dan pengguna harus uninstall (data lokal hilang).
- Setiap rilis APK baru **wajib menaikkan `version`** di `src-tauri/tauri.conf.json` (dan `package.json`) karena `versionCode` Android diturunkan dari nilai tersebut; tanpa kenaikan versi, update di atas APK lama akan ditolak.
- `identifier` `tauri.conf.json` (`com.prixmastudio.medicalpro`) juga tidak boleh diubah setelah rilis pertama.

---

## 6. Protokol Kerja Agent (Quality Gates)

Saat menerima tugas pengembangan fitur atau perbaikan bug:
1. **Baca konteks terkait**: Periksa bagian relevan di `PRD.md`, `DESIGN.md`, dan modul yang akan diubah.
2. **Perubahan minimal & terfokus**: Jangan mengubah fitur yang sudah berjalan di luar ruang lingkup tugas tanpa alasan jelas.
3. **Sinkronisasi tipe**: Setiap perubahan payload Tauri IPC (`src-tauri/src/commands/`) wajib langsung memperbarui interface TypeScript di `src/types/`.
4. **Verifikasi sebelum selesai**:
   - Cek tipe & lint frontend (`tsc --noEmit`, `npm run lint` / `npm run build`).
   - Cek kompilasi Rust (`cargo check` / `cargo test` di dalam `src-tauri/` jika tersedia).
   - Pastikan tidak ada elemen form native, tidak ada URL CDN eksternal, dan tidak ada secret yang ikut ter-commit.
5. **Laporan ringkas**: Sebutkan file yang diubah, perubahan utama, hasil verifikasi, dan hal yang masih perlu diuji di perangkat nyata (misalnya kamera QR Android atau koneksi hotspot 2 perangkat).

## Catatan skema & fitur (v1.1)

- Migrasi baru **selalu** ditambahkan sebagai berkas `schema_vN.sql` + entri di `MIGRATIONS`
  (`src-tauri/src/db/mod.rs`). Jangan mengubah berkas migrasi lama: backup versi lama harus
  tetap bisa dipulihkan.
- `schema_v3.sql` menambah tanda vital pada `treatments`, `treatment_handlers`,
  profil relawan (WhatsApp/foto/jabatan/tingkatan/pembimbing), `emergency_contacts`,
  `patient_flags`, `calendar_events`, dan `notifications`.
- Membuka tautan luar (WhatsApp/telepon) memakai `@tauri-apps/plugin-opener` lewat
  `src/services/links.ts`; jangan memakai `window.open` langsung sebagai jalur utama.

## v1.3 — alat medis, kalender, notifikasi

- `schema_v4.sql`: tabel `medical_assets` + kolom `notifications.dedupe_key` (unik per hari).
- Modul DB baru: `assets.rs` (alat medis/oksigen), `calendar.rs` (pengingat & hari libur yang
  tersinkron ke `duty_holidays`), `notify.rs` (inbox + `sync` yang membuat notifikasi dari
  kondisi nyata: kapasitas, stok menipis, kedaluwarsa, tanda dokter, agenda hari ini).
- Notifikasi native memakai `@tauri-apps/plugin-notification` lewat `src/services/notify.ts`;
  jangan memanggil plugin langsung dari komponen agar izin & kegagalan ditangani satu tempat.

## Satuan & angka (v1.4)

- Semua tampilan jumlah wajib lewat `src/lib/units.ts` (`formatQty`, `displayQty`, `parseQty`),
  jangan menulis `${qty} ${unit}` manual — supaya 1.600 ml tampil "1,6 L".
- Satuan baru cukup ditambahkan ke `UNITS` (id, label, short, family, factor, step); konversi
  antar satuan hanya berlaku di dalam keluarga yang sama (volume / massa / jumlah).
- Input angka memakai `parseQty` agar "1,6", "1.6", "2.000", dan "2000 ml" dibaca benar.
- Grafik/daftar panjang tidak boleh dipaksa satu layar: gunakan wadah `overflow-x-auto` dengan
  lebar tetap per titik data.
