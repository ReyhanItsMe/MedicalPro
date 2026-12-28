# PRD — MedicalPro (Aplikasi Manajemen UKS Mandiri)

| Informasi Dokumen | Detail |
| --- | --- |
| **Nama Produk** | MedicalPro |
| **Versi Dokumen** | 1.0 (Draft Siap Pengembangan) |
| **Tanggal** | 28 Desember 2026 |
| **Platform & Build** | Tauri v2 (Windows, Linux, Android Universal 32-bit + 64-bit APK) via GitHub Actions |
| **Model Penyimpanan** | 100% Local-First (SQLite + file lokal di perangkat, tanpa cloud server) |
| **Model Akses** | Terpusat & berbasis kepercayaan pengurus (tanpa sistem RBAC rumit) |
| **Biaya Operasional** | Gratis (tanpa langganan server) |

---

## 1. Ringkasan Eksekutif & Tujuan Produk

**MedicalPro** adalah aplikasi manajemen Unit Kesehatan Sekolah (UKS) yang berdiri sendiri (terpisah dari sistem informasi sekolah utama) dan dirancang agar mudah dioperasikan langsung oleh murid/pengurus UKS (ketua, wakil, bendahara, dan relawan tepercaya).

Tujuan utama produk:
1. Mendata seluruh inventaris UKS (obat, alat P3K, bahan habis pakai, foto, harga, batch, dan kedaluwarsa) secara rapi dan bebas biaya server.
2. Mempercepat pelayanan pasien melalui pemindaian QR kartu pelajar, pemilihan kelas terstruktur, pencatatan durasi istirahat otomatis, serta pemotongan stok langsung.
3. Memungkinkan kolaborasi antar perangkat di area sekolah melalui jaringan lokal (**LAN, Hotspot, atau WiFi Router**) dengan satu **Akun Pusat (Host)** sebagai sumber kebenaran database.
4. Mengelola jadwal jaga relawan, presensi QR, sanksi bertingkat yang dapat dikonfigurasi, arus kas UKS, dan penyusunan Rencana Anggaran Biaya (RAB) dalam satu aplikasi lintas platform (Windows, Linux, dan Android).

---

## 2. Target Pengguna & Model Akses

Aplikasi ini **tidak menggunakan sistem role/izin kompleks (RBAC)**. Seluruh kontrol utama dipegang penuh oleh pengurus tepercaya (ketua, wakil, bendahara, atau penanggung jawab UKS).

Model akses disederhanakan menjadi dua mode koneksi:

| Mode | Deskripsi | Kemampuan Utama |
| --- | --- | --- |
| **Akun Pusat (Host)** | Perangkat utama yang menyimpan database SQLite asli, folder foto, dan menjalankan server lokal (HTTP/WebSocket) saat mode online aktif. | Akses penuh semua data, mengaktifkan/mematikan jaringan lokal, menampilkan IP & QR Pairing, memantau **Audit Log**, dan memutus sesi perangkat (*kick*). |
| **Perangkat Terhubung (Client)** | Perangkat anggota/pengurus lain yang terhubung ke Akun Pusat dalam satu jaringan lokal menggunakan IP/QR Pairing + kredensial sekolah. | Menggunakan & memperbarui data bersama secara real-time (inventaris, berobat, jaga, kas, RAB) sesuai sinkronisasi dari Akun Pusat. |

---

## 3. Alur Onboarding, Login & Register

Saat pertama kali membuka aplikasi (atau belum memiliki sesi aktif):
1. Pengguna masuk ke layar **Login / Register**.
2. Setelah memilih daftar/masuk, pengguna diberikan dua pilihan:
   - **Buat Akun Pusat Baru (Host)**
   - **Hubungkan ke Akun Pusat yang Sudah Ada (Client)**

### 3.1 Alur Buat Akun Pusat Baru
Pengguna mengisi formulir inisialisasi:
- **Nama Sekolah** (contoh: *SMK Contoh A*)
- **Tingkat Sekolah** (pilihan: `SD`, `SMP`, `SMA`, `SMK`, `KULIAH`)
- **Username Akun** (identifier unik sekolah, misalnya `ukssekolahA`)
- **Password Akun** (disimpan dalam bentuk hash `argon2`)
- **Data Pendukung Awal**: Tahun ajaran, nama pembina (opsional), dan **Daftar Kelas Awal** (digunakan nanti pada dropdown kelas pasien).

Setelah selesai, database SQLite lokal dibuat di perangkat dan pengguna langsung masuk ke Dashboard utama sebagai **Host**.

### 3.2 Alur Hubungkan ke Akun Pusat
Pengguna memiliki dua cara koneksi cepat:
1. **Manual**: Memasukkan alamat dengan format `IP[:PORT]@username_akun` (contoh: `192.168.43.1@ukssekolahA`) dan **Password Akun**.
2. **Scan QR Pairing**: Memindai kode QR yang ditampilkan di layar Pengaturan / Jaringan Akun Pusat (QR berisi IP lokal, port, dan username sekolah), lalu memasukkan password jika diperlukan.

---

## 4. Arsitektur Jaringan Lokal (LAN / Hotspot / WiFi Router)

Untuk memenuhi prinsip **gratis tanpa server cloud**, fitur online berjalan murni di jaringan lokal:

- **Pilihan Mode Koneksi**:
  - **LAN**: Semua perangkat terhubung ke switch/router kabel yang sama.
  - **Hotspot**: Perangkat Host mengaktifkan hotspot seluler/portable, lalu perangkat Client menyambung ke hotspot tersebut.
  - **WiFi Router Lokal**: Seluruh perangkat menyambung ke jaringan WiFi lokal sekolah yang sama (tidak wajib ada kuota internet).
- **Deteksi IP Otomatis**: Backend Rust otomatis mendeteksi IP LAN/Hotspot aktif (bukan `127.0.0.1`) dan menampilkannya bersama kode **QR Pairing** di header/panel jaringan Host.
- **Real-Time Sync**: Backend Host menjalankan server HTTP + WebSocket ringan (di dalam proses Tauri menggunakan `axum` + `tokio`). Setiap perubahan data (pasien masuk, stok berkurang, presensi jaga, kas) disiarkan ke seluruh Client yang sedang terhubung.
- **Indikator Status & Antrean Offline**:
  - UI selalu menampilkan indikator status: **Host Aktif**, **Terhubung**, atau **Terputus**.
  - Apabila koneksi hotspot putus di tengah pengisian data, input disimpan sementara di antrean lokal Client dan otomatis dikirim ulang (*retry*) saat koneksi kembali tersambung.
- **Audit Log & Kontrol Sesi (Khusus Host)**:
  - Host dapat melihat daftar perangkat yang sedang login (nama perangkat/IP, waktu login, status aktif).
  - Tersedia riwayat aktivitas (**Audit Log**): siapa mengakses/mengubah/menghapus data apa dan kapan.
  - Host memiliki tombol **Putus Sesi (*Kick*)** untuk memutuskan perangkat yang tidak dikenal.

---

## 5. Spesifikasi Fitur & Halaman Aplikasi

Struktur navigasi utama aplikasi terdiri dari 6 halaman inti:
1. **Pasien & Berobat**
2. **Daftar Inventaris (Obat, Alat, Bahan)**
3. **Jaga & Presensi Relawan**
4. **Kas & RAB**
5. **Statistik & Laporan**
6. **Profile & Pengaturan**

### 5.1 Halaman Daftar Inventaris (Obat, Alat P3K, Bahan Habis Pakai)
- **CRUD Item Bebas**: Tambah, edit, dan hapus item untuk kategori fleksibel (obat minum, obat luar, alat pertolongan pertama, bahan habis pakai, atau kategori kustom).
- **Atribut Item**: Nama barang, kategori, foto item (kamera/galeri/file lokal), harga satuan, stok total, satuan dasar (plus opsi catatan konversi, misalnya 1 box = 10 strip), dosis/catatan pemakaian, dan ambang batas stok menipis (*low stock threshold*).
- **Tracking Batch & Kedaluwarsa (FEFO)**:
  - Setiap stok masuk dapat memiliki nomor batch opsional dan **tanggal kedaluwarsa (*expired date*)**.
  - Sistem memberi badge peringatan otomatis saat stok mendekati tanggal kedaluwarsa (default H-30, dapat diubah di pengaturan) atau berada di bawah stok minimum.
- **Riwayat Mutasi Stok**: Mencatat setiap pergerakan barang (*Stok Masuk*, *Pemakaian Pasien*, *Realisasi RAB*, *Penyesuaian/Opname*, *Dibuang/Kedaluwarsa*).

### 5.2 Halaman Pasien & Sistem Berobat (QR Kartu Pelajar)
- **Dua Cara Input Pasien**:
  - **Scan QR Kartu Pelajar**: Mendukung string QR mentah apa adanya (NIS, URL profil, angka acak, atau teks). Jika kode QR sudah terdaftar, nama, kelas, alergi, dan kontak darurat otomatis terisi. Jika belum terdaftar, pengguna diarahkan melengkapi profil pasien satu kali dan kode QR otomatis tersimpan.
  - **Input Manual**: Pengisian data pasien tanpa kartu pelajar.
- **Data Profil Pasien**:
  - Nama Lengkap
  - **Kelas** (**wajib menggunakan *Select/Dropdown*** yang sumber datanya berasal dari Master Daftar Kelas di Pengaturan — tidak boleh ketik bebas agar statistik rapi)
  - Kode QR Kartu Pelajar (opsional, plus tombol buat/tampilkan QR sementara jika kartu hilang)
  - Riwayat Alergi Obat (opsional — ditampilkan menonjol saat melayani berobat)
  - Kontak Darurat / Wali Kelas (opsional)
- **Pencatatan Kunjungan / Berobat**:
  - Keluhan pasien & catatan tindakan petugas.
  - **Timer Istirahat (Check-in & Check-out)**: Tombol *Masuk* mencatat waktu mulai istirahat dan tombol *Keluar* otomatis menghitung total durasi istirahat (tetap menyediakan opsi koreksi manual jam/durasi). Tampilkan daftar/penanda pasien yang **masih berada di UKS**, plus peringatan jika durasi melebihi batas jam istirahat (misal > 2 jam).
  - **Pemakaian Obat/Alat**: Pilih satu atau lebih barang dari Inventaris dan jumlahnya. Saat transaksi disimpan, stok otomatis terpotong (memprioritaskan batch kedaluwarsa terdekat / FEFO) dan tercatat di riwayat mutasi.

### 5.3 Halaman Jaga & Presensi Relawan
- **Data Relawan & Jadwal Harian**: Relawan/penjaga didaftarkan menggunakan **kode QR Kartu Pelajar yang sama** seperti data pasien (atau ditautkan langsung dari profil siswa). Setiap hari (Senin–Minggu) dapat diisi daftar relawan bertugas.
- **Presensi Jaga**: Relawan wajib scan QR kartu pelajar untuk mencatat status **Hadir** sesuai hari jadwalnya.
- **Status Pengecualian (Izin / Tukar Shift)**: Pengurus dapat menandai relawan sebagai **Izin** atau **Tukar Shift** agar tidak otomatis terkena sanksi saat berhalangan sah.
- **Sistem Peringatan & Sanksi Otomatis**:
  - Jika relawan terjadwal belum scan hadir melewati batas waktu jaga, sistem memunculkan peringatan.
  - **1x Tidak Hadir**: Peringatan ringan + label sanksi ringan (teks/bentuk sanksi diatur di Pengaturan).
  - **2x Tidak Hadir**: Peringatan sedang (opsi sanksi dapat diatur di Pengaturan).
  - **3x Tidak Hadir**: **Peringatan Berat** + sanksi berat (teks/bentuk sanksi diatur di Pengaturan).
  - **Periode Reset Pelanggaran**: Dapat disetel di Pengaturan (reset per bulan, per semester, atau manual oleh pengurus).

### 5.4 Halaman Kas & Pembuatan RAB
- **Buku Kas UKS**:
  - Pencatatan pemasukan (dana sekolah, iuran anggota, kas rutin, dll.), pengeluaran (belanja stok, perlengkapan), tanggal, keterangan, dan saldo berjalan otomatis.
- **Pembuatan RAB Interaktif**:
  - Tambah daftar barang/stok yang ingin dibeli (pilih dari inventaris yang ada atau tambah item baru).
  - Input harga satuan estimasi.
  - Tombol **`+`** dan **`-`** cepat untuk menambah/mengurangi kuantitas sesuai kebutuhan.
  - Kalkulasi otomatis: **subtotal per item**, **total per jenis/kategori**, dan **total keseluruhan RAB**.
- **Realisasi RAB ke Stok & Kas**:
  - RAB yang sudah disetujui dapat dikonversi sekali klik menjadi transaksi **Realisasi**: otomatis mencatat pengeluaran di Buku Kas dan menambahkan stok (beserta batch & tanggal kedaluwarsa) ke Inventaris tanpa input ulang.

### 5.5 Halaman Statistik & Laporan
- **Dashboard Analitik Ringkas**:
  - Total kunjungan pasien (harian, mingguan, bulanan).
  - Daftar keluhan paling sering & kelas dengan kunjungan terbanyak.
  - Obat/alat paling sering digunakan.
  - Status inventaris (total jenis barang, stok menipis, mendekati kedaluwarsa, nilai aset stok).
  - Rekap kehadiran relawan & jumlah pelanggaran/sanksi aktif.
  - Ringkasan arus kas (pemasukan, pengeluaran, saldo akhir).
- **Ekspor Data**:
  - **Excel (`.xlsx`) Multi-Sheet**: Sheet terpisah untuk *Data Pasien & Berobat*, *Inventaris*, *Mutasi Stok*, *Presensi Jaga & Sanksi*, dan *Kas & RAB*.
  - **PDF Siap Cetak**: Format laporan rapi dengan header nama sekolah, periode, ringkasan tabel, dan kolom tanda tangan ketua/pembina UKS.
  - Opsi ekspor CSV/JSON untuk kebutuhan pengolahan lanjutan.

### 5.6 Halaman Profile, Pengaturan & Backup
- **Profile Sekolah & Akun**: Edit nama sekolah, tingkat (`SD`/`SMP`/`SMA`/`SMK`/`KULIAH`), tahun ajaran, username, dan ubah password akun.
- **Master Daftar Kelas**: Tambah, edit, hapus, atau impor cepat daftar kelas (sumber dropdown wajib pada form pasien).
- **Pengaturan Operasional**:
  - Konfigurasi sanksi jaga (1x ringan, 2x sedang, 3x berat) dan periode reset pelanggaran.
  - Batas hari peringatan kedaluwarsa (default 30 hari) dan batas jam istirahat UKS (default 2 jam).
  - Batas jam telat/absen otomatis jadwal jaga.
- **Pengaturan Jaringan & Keamanan**:
  - Pilih mode jaringan (LAN/Hotspot/WiFi Router), tombol aktif/matikan Host Server, IP lokal, QR Pairing, daftar perangkat terhubung + tombol *Kick*, dan peninjauan **Audit Log**.
- **Backup & Restore Lokal**:
  - **Export Backup 1-Klik**: Mengemas database SQLite + seluruh folder foto barang ke satu file arsip (`.zip` / `.medpro-backup`).
  - **Restore Backup**: Memulihkan data dari file arsip lokal.
  - **Pengingat Backup Berkala**: Notifikasi dalam aplikasi jika pengguna belum melakukan backup dalam rentang waktu yang disetel (misal 7 hari).

---

## 6. Gambaran Skema Database (SQLite Lokal)

| Tabel | Fungsi & Field Kunci |
| --- | --- |
| `school_account` | `id`, `school_name`, `school_level`, `username`, `password_hash`, `academic_year`, `created_at` |
| `classes` | `id`, `name` (mis. `X RPL 1`), `grade`, `is_active` |
| `inventory_items` | `id`, `name`, `category`, `unit`, `unit_price`, `min_stock`, `photo_path`, `notes`, `updated_at` |
| `inventory_batches` | `id`, `item_id`, `batch_code`, `qty_remaining`, `expired_date`, `received_at` |
| `stock_mutations` | `id`, `item_id`, `batch_id`, `type` (`IN`/`OUT`/`ADJUST`/`RAB`), `qty`, `ref_id`, `note`, `created_at` |
| `patients` | `id`, `qr_code` (unique nullable), `full_name`, `class_id`, `allergies`, `emergency_contact`, `blood_type`, `medical_notes`, `created_at` |
| `treatments` | `id`, `patient_id`, `complaint`, `action_note`, `check_in_at`, `check_out_at`, `duration_minutes`, `status` (`RESTING`/`DONE`), `created_by_device` |
| `treatment_items` | `id`, `treatment_id`, `item_id`, `qty_used` |
| `volunteers` | `id`, `patient_id` (opsional taut ke profil siswa), `qr_code`, `full_name`, `is_active` |
| `duty_schedules` | `id`, `volunteer_id`, `day_of_week` (1–7), `start_time`, `end_time` |
| `duty_attendances` | `id`, `volunteer_id`, `date`, `status` (`PRESENT`/`LATE`/`EXCUSED`/`SWAPPED`/`ABSENT`), `scanned_at`, `note` |
| `sanction_logs` | `id`, `volunteer_id`, `period_key`, `absence_count`, `level` (`LIGHT`/`MEDIUM`/`HEAVY`), `sanction_text`, `resolved` |
| `cash_transactions` | `id`, `type` (`INCOME`/`EXPENSE`), `category`, `amount`, `description`, `date`, `ref_rab_id` |
| `rab_plans` | `id`, `title`, `status` (`DRAFT`/`APPROVED`/`REALIZED`), `total_amount`, `created_at` |
| `rab_items` | `id`, `rab_id`, `item_id` (nullable), `item_name`, `category`, `qty`, `unit_price`, `subtotal` |
| `connected_sessions` | `id`, `device_name`, `ip_address`, `token_hash`, `connected_at`, `last_seen_at`, `is_revoked` |
| `audit_logs` | `id`, `device_name`, `action`, `target_table`, `target_id`, `summary`, `created_at` |
| `app_settings` | `key`, `value` (aturan sanksi, reset periode, H-30 expired, batas jam istirahat, interval pengingat backup) |

---

## 7. Rekomendasi Arsitektur & Tech Stack

- **Framework Aplikasi**: **Tauri v2** (mendukung Desktop Windows/Linux dan Mobile Android dalam satu codebase).
- **Backend (Rust)**:
  - Database: `rusqlite` atau `sqlx` (SQLite) dengan migrasi skema otomatis saat startup.
  - Local Server & Sync: `axum` + `tokio` (HTTP REST + WebSocket) diaktifkan hanya pada mode **Host**.
  - Keamanan: `argon2` untuk hashing password akun sekolah dan token sesi acak untuk perangkat Client.
  - Utilitas: `zip` untuk Backup/Restore database + foto, `local-ip-address` untuk deteksi IP LAN/Hotspot otomatis.
- **Frontend**:
  - **React + Vite + TypeScript + Tailwind CSS + Lucide React**.
  - Scan QR:
    - **Android**: `tauri-plugin-barcode-scanner` (kamera native cepat).
    - **Windows & Linux**: `html5-qrcode` / `@zxing/browser` (webcam) sekaligus dukungan input **USB QR/Barcode Scanner** (mode keyboard HID).
  - Visualisasi & Export: Library grafik ringan (mis. `recharts`), export `.xlsx` multi-sheet via `xlsx`/ExcelJS, dan export PDF siap cetak.

---

## 8. Strategi Build & Rilis via GitHub Actions

Seluruh binary dan installer dibangun otomatis oleh **GitHub Actions** saat ada push tag rilis (contoh: `v1.0.0`) atau pemicu manual (`workflow_dispatch`).

### 8.1 Matriks Target Build

| Platform | Target Arsitektur | Output Artefak | Catatan Penting |
| --- | --- | --- | --- |
| **Windows** (opsional, `desktop-optional.yml`) | `x86_64-pc-windows-msvc` | `.msi` dan `.exe` (NSIS) | Runner: `windows-latest` |
| **Linux** (opsional, `desktop-optional.yml`) | `x86_64-unknown-linux-gnu` | `.AppImage` dan `.deb` | Runner: `ubuntu-22.04` (dependensi `libwebkit2gtk-4.1-dev`, `libappindicator3-dev`, `librsvg2-dev`, dll.) |
| **Android (Universal APK)** — *fokus utama* | **`armeabi-v7a` (32-bit) + `arm64-v8a` (64-bit) dalam 1 APK** | **1 file `MedicalPro-universal.apk`** (tersigned, siap update) | Runner: `ubuntu-latest` + Java 17 + Android SDK/NDK, applicationId `com.prixmastudio.medicalpro` |

### 8.2 Catatan Teknis Khusus Android 32-bit & 64-bit dalam 1 APK
Agar satu file `.apk` dapat diinstal baik di HP Android lama (32-bit `armeabi-v7a`) maupun baru (64-bit `arm64-v8a`):
1. Install kedua target Rust di job GitHub Actions:
   - `aarch64-linux-android` (64-bit → `arm64-v8a`)
   - `armv7-linux-androideabi` (32-bit → `armeabi-v7a`)
2. Jalankan build Tauri tanpa flag `--split-per-abi`:
   - `npm run tauri android build -- --apk --target aarch64 armv7`
3. Pastikan di `src-tauri/gen/android/app/build.gradle.kts`, opsi `splits.abi.isEnable` diset `false` (atau `universalApk = true`) sehingga kedua folder `.so` (`lib/armeabi-v7a/` dan `lib/arm64-v8a/`) terbungkus ke dalam **1 file APK universal**.
4. Simpan keystore penandatanganan rilis Android di **GitHub Repository Secrets** (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`) agar APK rilis selalu bisa dipasang dan diperbarui tanpa konflik signature.
5. **Keystore bersifat permanen** dan tidak boleh dibuat ulang antar rilis (signature berbeda = `INSTALL_FAILED_UPDATE_INCOMPATIBLE`). `version` di `src-tauri/tauri.conf.json` wajib dinaikkan setiap rilis karena `versionCode` Android diturunkan dari nilai tersebut; lihat `README.md` untuk alur rilis lengkap.

---

## 9. Non-Functional Requirements & Penanganan Kasus Khusus

- **Offline-First & Keandalan**: Seluruh fungsi inti (berobat, inventaris, jaga, kas, RAB, export, backup) tetap berjalan 100% tanpa internet maupun tanpa router.
- **Integritas Data Stok**: Pemakaian obat pada transaksi berobat harus berjalan dalam transaksi database atomik (jika pencatatan gagal, stok tidak ikut terpotong).
- **Performa**: Pencarian siswa/obat dan pemindaian QR ditargetkan merespons instan (< 300 ms) pada basis data lokal skala sekolah (ribuan record pasien & transaksi).
- **Ukuran & Kompresi Foto**: Foto obat/alat yang diunggah dikompresi otomatis (mis. max lebar 1024px WebP/JPEG) agar ukuran file database backup dan transfer jaringan lokal tetap ringan.
- **Privasi Data Lokal**: Data kesehatan siswa tersimpan lokal di perangkat sekolah dan tidak dikirim ke layanan pihak ketiga mana pun.

---

## 10. Roadmap Pengembangan

| Fase | Target | Cakupan Utama |
| --- | --- | --- |
| **Fase 1 (MVP)** | Fondasi & Operasional Harian | Onboarding/Login/Register, Master Kelas, Inventaris dasar + foto + stok, Pasien & Berobat (manual + QR + Check-in/Check-out), Export Excel dasar, Backup/Restore manual. |
| **Fase 2 (v1.0)** | Kolaborasi & Tata Kelola UKS | Jaringan lokal Host/Client (LAN/Hotspot/WiFi + QR Pairing + Audit Log + antrean offline), FEFO/Expired alert, Jaga + Presensi QR + Izin/Tukar Shift + Sanksi otomatis, Kas & RAB (+ realisasi ke stok), Statistik & Export PDF/Excel multi-sheet. |
| **Fase 3 (Rilis CI/CD)** | Otomasi Multi-Platform | Workflow GitHub Actions penuh untuk Windows (`.msi`/`.exe`), Linux (`.AppImage`/`.deb`), dan Android Universal APK (32-bit + 64-bit signed), uji instalasi nyata di perangkat HP & PC sekolah. |
