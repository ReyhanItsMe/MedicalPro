# MedicalPro

Aplikasi manajemen **Unit Kesehatan Sekolah (UKS)** mandiri lintas platform (**Windows**, **Linux**, dan **Android Universal APK**) berbasis **Tauri v2**, **React + TypeScript + Tailwind CSS**, dan **100% Local-First SQLite**.

## Dokumen Utama
- [`PRD.md`](PRD.md) — Spesifikasi fitur, alur bisnis, dan skema database.
- [`DESIGN.md`](DESIGN.md) — Sistem desain (tema terang + merah PMI `#C8102E`), Atomic Design, animasi, dan SFX sintetis Web Audio API.
- [`AGENTS.md`](AGENTS.md) — Aturan teknis dan kontrak kerja repositori.

## Stack & versi

| Bagian | Versi |
| --- | --- |
| Tauri | v2 (`@tauri-apps/api` 2.13, CLI 2.13) |
| React / TypeScript | 19.3 / 6.0.3 (strict) |
| Vite | 8.4.6 (Rolldown) |
| Vitest / ESLint | 5.1.2 / 10.17 |
| Node (wajib) | >= 22.12 (lihat `engines` di `package.json`) |
| SQLite (Rust) | `rusqlite` 0.44 (bundled) |

Database online (opsional, paket Cloud) memakai Supabase: skema lengkap ada di
`supabase/` (31 tabel, RLS, storage privat, RPC `create_school` /
`join_school_with_code` / `school_summary`). Aplikasi tetap local-first: SQLite
di perangkat adalah sumber utama, cloud hanya untuk sinkronisasi & cadangan.

## Pengembangan Lokal

```bash
npm install
npm run typecheck
npm run lint      # ESLint + scripts/check-rules.mjs
npm test
npm run build
```

### Pengujian Inti Rust (tanpa WebKit/GTK)

```bash
cd src-tauri
cargo test --no-default-features
```

### Preview di Browser dengan Devserver Rust

```bash
npm run build
cd src-tauri
cargo run --no-default-features --example devserver -- /tmp/medpro-dev 1430
```

Buka `http://127.0.0.1:1430` di browser.

### Preview Frontend-Only tanpa Backend Rust (Mode Mock)

```bash
npm run dev:mock   # vite --mode mock (VITE_MOCK_BACKEND=1 dari .env.mock)
```

Buka `http://localhost:1420` — semua perintah inti dijawab data dummy rapi
(`src/services/mock.ts`) tanpa menyentuh port 1430. Bila browser masih
memanggil `/dev/invoke` (bundel lama ter-cache), paksa dengan
`http://localhost:1420/?mock` dan cek DevTools untuk penanda
`[MedicalPro] Mode preview mock aktif`.

## Build & Rilis (Fokus Android)

Pipeline utama ada di `.github/workflows/build.yml` dan hanya membangun **Android universal APK**.

| Pemicu | Yang terjadi |
| --- | --- |
| Push tag `v*.*.*` | Build APK + lampirkan ke GitHub Release (draft) |
| Manual `workflow_dispatch` (branch `main`) | Build APK, hasil hanya **artifact** (release tidak disentuh) |

- **Android**: **1 file `MedicalPro-universal.apk`** berisi `armeabi-v7a` (32-bit) + `arm64-v8a` (64-bit), `applicationId` **`com.prixmastudio.medicalpro`**.
- Build **Windows** (`.msi`/`.exe`) dan **Linux** (`.AppImage`/`.deb`) tidak dihapus — dipindah ke
  `.github/workflows/desktop-optional.yml` dan hanya berjalan bila dijalankan manual dari tab Actions.
  Konfigurasi `bundle` di `src-tauri/tauri.conf.json` tetap utuh, jadi `npm run tauri build` masih bisa
  dipakai lokal kapan saja.

### GitHub Secrets untuk Signing Android

Tambahkan secret berikut di repositori GitHub (jangan pernah commit `.jks`/`.keystore` atau password ke repo):

| Secret | Isi |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | Hasil `base64 -w0 medicalpro-release.jks` |
| `ANDROID_KEYSTORE_PASSWORD` | Password keystore (store & key password sama) |
| `ANDROID_KEY_ALIAS` | Alias kunci (mis. `medicalpro`) |
| `ANDROID_KEY_PASSWORD` | Password kunci |

Alur persiapan APK di CI:
0. `tauri android init` menyiapkan proyek Gradle.
0b. `node scripts/prepare-android-assets.mjs` menyalin **ikon** kita ke proyek Gradle
   (template Tauri memakai ikon default-nya sendiri) dan menyuntikkan **aturan ProGuard ML Kit**
   (tanpa ini kamera QR force close di build rilis karena R8 memangkas registrar ML Kit).
2. `node scripts/patch-android-signing.mjs` menyuntikkan blok `signingConfigs` + `signingConfig`
   ke `app/build.gradle.kts` (template Tauri v2 tidak memuatnya — tanpa ini APK keluar **unsigned**
   dan Android menolak dengan *"Paket tampaknya tidak valid"*).
3. CI menulis `keystore.properties` (dengan `storeFile` absolut) dari secret.
4. Bila Gradle tetap menghasilkan `*-unsigned.apk`, CI menandatangani manual dengan
   `zipalign` + `apksigner`.
5. `apksigner verify --print-certs` menjadi **gate wajib**, lalu kedua ABI diverifikasi ada di dalam APK.

### Izin kamera & pemindai QR (Android)

- Izin kamera diminta **saat aplikasi dibuka** (`AppShellTemplate` → `services/permissions.ts`),
  jadi pemindai tidak gagal pada pemakaian pertama.
- Status izin bisa dilihat dan diminta ulang di **Pengaturan → Perangkat → Izin Kamera**
  (termasuk tombol "Buka Pengaturan Android" bila izin ditolak permanen).
- Pemindai Android memakai mode `windowed`: kamera native tampil **di belakang WebView**. Saat
  memindai, `html.scanning` membuat latar transparan **dan menyembunyikan `#root`**
  (`visibility: hidden`, state form tetap aman) — tanpa ini, lubang bidik akan memperlihatkan
  halaman di belakangnya, bukan feed kamera. Overlay pemindai dirender lewat portal ke
  `document.body`, jadi tetap terlihat.
- Area gelap pemindai = `box-shadow` raksasa pada elemen lubang bidik (`.qr-scanner-hole`), sehingga
  posisi & radius dalamnya (token `xl` = 24px) selalu presisi terhadap bingkai merah.
- Pemindai punya mode opsional di atas kamera: **Scan Sakit** (bawaan) atau **Absen Relawan**;
  hasil QR otomatis diarahkan ke alur pasien atau `duty.scan`.
- Selama memindai, **semua lapisan UI ditutup** (`html.scanning body > *` disembunyikan, kecuali
  `.qr-scanner-root`): modal, bottom sheet, popover, dan toast ikut hilang walau dirender lewat
  portal ke `<body>`. Karena memakai `visibility` (bukan unmount), isian form kembali utuh setelah
  pemindai ditutup. Bila kamera gagal,
  muncul pesan penyebab asli + tombol **Coba Lagi** dan input manual sebagai jalan terakhir.

### Data siswa (tanpa harus berobat)

Tab **Data Pasien → Tambah Siswa** menyimpan profil siswa lengkap dengan detail medis
(nama, kelas dari Master Kelas, kode QR kartu, alergi, golongan darah, kontak darurat, catatan medis).
Tombol **Scan** di formulir membaca QR kartu: bila kartu sudah terdaftar, profilnya langsung dibuka
untuk diedit; bila belum, string QR dipakai untuk siswa baru. Kolom `blood_type` dan `medical_notes`
ditambahkan lewat migrasi `schema_v2.sql` sehingga database/backup lama tetap bisa dipulihkan.

### Catatan R8/ProGuard (penting)

Build rilis memakai R8 full mode. Tanpa aturan keep di `src-tauri/android/proguard-rules.pro`,
R8 membuang konstruktor registrar ML Kit sehingga `BarcodeScanning.getClient()` gagal dan
aplikasi **force close** tepat saat kamera QR dibuka (hanya di build rilis; debug tidak terpengaruh).
Aturan tersebut otomatis disalin ke proyek Gradle oleh `scripts/prepare-android-assets.mjs`.

### Aturan agar APK bisa langsung di-update (tanpa uninstall)

1. **Keystore rilis permanen** — jangan pernah membuat ulang/mengganti keystore setelah rilis pertama.
   Signature berbeda membuat Android menolak instalasi dengan `INSTALL_FAILED_UPDATE_INCOMPATIBLE`.
2. **Naikkan versi setiap rilis** — ubah `version` di `src-tauri/tauri.conf.json` dan `package.json`
   (mis. `1.0.0` → `1.1.0`). `versionCode` Android diturunkan dari nilai ini, sehingga versi yang sama
   tidak bisa menimpa APK terpasang.
3. **Jangan ubah `identifier`** (`com.prixmastudio.medicalpro`) setelah rilis pertama.
4. Simpan salinan aman `medicalpro-release.jks` + password-nya di tempat rahasia (password manager/arsip
   terenkripsi). Jika keystore hilang, rilis berikutnya tidak bisa menjadi update bagi pengguna lama.

### Alur rilis yang disarankan

```bash
# 1. verifikasi lokal
npm run typecheck && npm run lint && npm test && npm run build

# 2. naikkan versi di src-tauri/tauri.conf.json + package.json, commit
git tag v1.1.0 && git push origin main --tags   # -> build + draft release

# 3. buka GitHub > Releases, periksa artefak, lalu Publish release (draft -> published)
```

Pemicu manual tanpa tag: tab **Actions** → **Build MedicalPro (Android Universal APK)** → **Run workflow**.

### Aset ikon

- `src-tauri/icons/source.png` — logo aplikasi (latar merah PMI) → ikon legacy Windows/Linux/Android.
- `public/logo.png` — logo transparan (tanpa background) → favicon + layer foreground ikon adaptif Android.

```bash
# 1. Ikon desktop (ico/icns/png) dari logo berlatar
npx tauri icon src-tauri/icons/source.png -o src-tauri/icons
rm -rf src-tauri/icons/ios            # iOS tidak dipakai

# 2. Ikon Android (legacy + adaptive: foreground transparan, latar #C8102E)
pip install pillow
python3 scripts/android-adaptive-icons.py
```

Ikon Android yang dihasilkan: `ic_launcher` (legacy), `ic_launcher_round`, `ic_launcher_foreground`
(layer adaptive, logo di dalam safe zone 62%), `mipmap-anydpi-v26/*.xml`, dan
`values/ic_launcher_background.xml`. Semuanya disalin ke proyek Gradle oleh
`scripts/prepare-android-assets.mjs` saat build — **jangan** mengandalkan `tauri android init`
karena template-nya memakai ikon default Tauri.

## Rekam medis & relawan

- Setiap kunjungan dapat menyimpan tanda vital: SpO₂, tekanan darah, nadi, suhu, laju napas,
  tingkat kegawatan (ringan/sedang/berat), catatan, dan rujukan. Semua tampil di riwayat.
- Kunjungan bisa mencantumkan **lebih dari satu relawan penanganan** (shift pagi/siang).
- Profil relawan: WhatsApp, foto, jabatan, tingkatan bebas, dan penanda pembimbing beserta
  catatan khususnya. Kartu relawan punya halaman **Detail** (jadwal, rekap presensi, riwayat).
- Pengaturan → **Kontak Darurat**: CRUD kontak (guru, kepala sekolah, pembimbing, ambulans)
  dengan jalur bawaan WhatsApp atau telepon; tombolnya membuka aplikasi terkait lewat
  `tauri-plugin-opener`.
- Halaman **Statistik Lengkap** memuat semua angka apa adanya: kunjungan per hari/jam/kelas,
  seluruh keluhan, tingkat kegawatan, tanda vital (SpO₂ rendah, demam, tekanan darah tinggi),
  relawan penanganan, pemakaian obat, presensi, rujukan, daftar siswa yang sering kembali ke UKS
  (dengan tanda **Periksa Dokter**), dan tabel seluruh kunjungan untuk audit.
- **Kapasitas UKS** diatur di Pengaturan → Operasional. Peringatan *sedang* muncul saat ruang
  terisi ≥80% dan *tinggi* saat melebihi kapasitas; pasien baru tetap boleh dicatat.
- Panel **Alat Medis & Oksigen** (Inventaris) memantau sisa isi tabung oksigen/alat medis beserta batas minimal.
- **Kalender UKS** (ikon di header) untuk pengingat & penanda hari libur; hari libur otomatis
  meliburkan presensi jaga. Pengingat obat mendekati kedaluwarsa muncul otomatis.
- Halaman **Notifikasi** (ikon lonceng + badge) berisi peringatan kapasitas, stok, kedaluwarsa,
  tindak lanjut siswa, dan agenda hari ini. Notifikasi juga dikirim ke sistem operasi lewat
  `@tauri-apps/plugin-notification` (izin diminta saat pertama dipakai).
- **Sistem satuan** (`src/lib/units.ts`): satuan dikelompokkan per keluarga — cairan (ml, L),
  massa (g, kg), dan jumlah (pcs, tablet, strip, botol, dst). Angka dikonversi otomatis
  (1.600 ml = **1,6 L**) dan tampilan memilih satuan terbesar yang masih ≥ 1. Angka pada kartu
  alat medis bisa diketuk untuk mengetik jumlah persis; tombol +/− memakai langkah sesuai satuan.
- Grafik statistik bisa **digeser horizontal** bila kelas/opsinya banyak (tidak dipaksa satu layar).
- **Lisensi offline Ed25519** (v1.5): kode per sekolah dibuat lewat workflow manual
  `.github/workflows/licensed-build.yml` — isi nama sekolah + tier, sistem menerbitkan kode
  lisensi dan melakukan lintas periksa (tanpa build APK; APK dibangun workflow terpisah).
  Panduan: `docs/LISENSI.md`.
- Status permintaan fitur ada di `docs/ROADMAP-v1.1.md` (termasuk tambahan v1.4).

## Ringkasan v1.9.0 (perbaikan bug & UX)

- **Lisensi ditegakkan**: mode **Akun Pusat** tanpa lisensi aktif tidak bisa menambah/mengubah data
  (pesan jelas + tombol ke `https://medicalpro.prixmastudio.web.id`), sedangkan **Client QR Pairing
  tetap gratis** karena hanya menumpang Host berlisensi.
- **Angka desimal rapi**: suhu tampil `34.5` (bukan `34.5000000004`); Rust menormalkan kolom `REAL`
  di `rows()` sehingga UI, Excel, PDF, CSV, dan JSON ikut bersih.
- **Notifikasi pasien lama**: pasien berstatus `RESTING` lebih dari **7 jam** memicu notifikasi
  (halaman Notifikasi + notifikasi OS), dicek tiap 5 menit dengan dedupe sekali per kunjungan.
- **Editor foto**: bingkai potong dengan **4 handle pojok** + area luar gelap, garis sepertiga,
  tombol *Seluruh Foto*, hasil tetap JPEG ≤1 MB.
- **Grafik & responsivitas**: label sumbu X memakai `29/12` dengan jarak adaptif (tidak bertumpuk),
  teks audit panjang dipotong aman, dan kartu statistik punya area sentuh ≥44 px.
- **Navigasi dari kartu statistik**: kartu Dashboard/Statistik bisa diklik ke halaman sumber datanya
  (Kas → Kas & RAB, Inventaris → Inventaris, Sanksi/Presensi → Jaga & Presensi, dst.).
- **Toast maksimal 3**; toast ke-4 membuang yang paling lama.
- **Android**: status bar & navigation bar **gelap dengan ikon terang** (tema XML + `MainActivity.kt`
  lewat `scripts/prepare-android-assets.mjs`).
- **Halaman Perangkat**: status & tombol izin **Notifikasi**, penjelasan izin runtime lain, serta
  tombol **Periksa Update** (`latest.json` GitHub Releases).
- Perbaikan bug: format waktu backup `2026-12-29 07:49:00` kini diterima (`parse_dt` menerima spasi
  maupun `T`), dan bug sesi `/addschoolpage` di repo web (cookie sesi tertimpa) sudah diperbaiki.

## Ringkasan v1.8.0 (rilis Android universal)

- **Editor foto** sebelum simpan (potong, putar 90°, balik H/V) untuk foto obat & foto relawan;
  hasil akhir tetap dikompres dan **tidak pernah melebihi 1 MB** (Rust `utils/image.rs` + bucket Storage).
- **Data siswa langsung jadi relawan**: tombol **Jadi Relawan** di detail pasien memakai `patient_id`,
  jadi nama dan QR kartu pelajar terisi otomatis (tanpa input ulang).
- **GRACE / EXPIRED**: Host kembali menampilkan **QR Pairing lokal** dan tetap boleh membaca/membackup
  Cloud selama masa tenggang 7 hari; Client otomatis logout + notifikasi dan wajib memindai QR lokal lagi.
- **Antrean sinkronisasi** Host (`sync_queue`) dengan urutan **pull-then-push** (Cloud ditarik dulu, baru
  antrean lokal dikirim) — Client tidak pernah menulis offline.
- **Backup Cloud → Lokal** menghasilkan berkas `.medpro-backup` (tetap bisa dibuat saat GRACE).
- Perapian UI: teks panjang (`IP:PORT@username`, token pairing, ID lisensi) memakai
  `min-w-0` + `overflow-x-auto whitespace-nowrap` agar tidak keluar layar.
- Database lokal: `schema_v5.sql` (indeks `treatments(status, check_in_at DESC)`, `patients(class_id,
  is_deleted, full_name COLLATE NOCASE)`, dll.) + PRAGMA `synchronous=NORMAL`, `temp_store=MEMORY`,
  `cache_size=-16000`, dan filter tanggal berbentuk rentang `>= ?1 AND < ?2`.

## Akses Online (Cloud) — v1.7.0

Selain mode LAN (Host + Client lewat QR Pairing), aplikasi kini punya **mode cloud** untuk perangkat
client yang tidak satu jaringan:

| Langkah | Perangkat 1 (OWNER) | Perangkat 2+ (CLIENT) |
| --- | --- | --- |
| 1 | Layar awal → **Akses Online (Cloud)** → Daftar akun (email sekolah) | Sama: Daftar akun dengan email berbeda |
| 2 | Tab **Daftarkan sekolah** → isi nama/tingkat/kota | Tab **Gabung pakai kode** → tempel kode lisensi |
| 3 | Tab **Akun** → **Aktifkan kode lisensi** (SCHOOL/PMR) | Perangkat otomatis tercatat, masuk sebagai VOLUNTEER |
| 4 | Tambah kelas, pasien, kunjungan dari tab yang tersedia | Bisa menambah pasien/kunjungan; panel lisensi tersembunyi |

- Butuh internet; data lokal SQLite tidak terpengaruh.
- Klien cloud: `src/services/cloud.ts`, state `src/stores/cloud.ts`, UI `src/components/pages/CloudPage`.
- Hanya kunci `sb_publishable_...` yang dibundel; izin ditegakkan RLS Supabase (31 tabel).
- Uji cepat tanpa aplikasi: `node --experimental-strip-types` pada skrip yang mengimpor
  `src/services/cloud.ts` (lihat `supabase/README.md` bagian alur client).
