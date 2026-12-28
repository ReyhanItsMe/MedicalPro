# DESIGN.md — MedicalPro Design System

Sistem desain resmi untuk **MedicalPro** (aplikasi manajemen UKS lintas platform: Windows, Linux, dan Android). Dokumen ini menjadi acuan tunggal untuk identitas visual, token warna & tipografi, navigasi adaptif, arsitektur **Atomic Design**, komponen **full custom** (tanpa UI native bawaan browser), spesifikasi animasi, dan sistem **SFX (Sound Effects)** offline.

---

## 1. Filosofi Visual & Arah Desain

MedicalPro menggabungkan nuansa **medis modern yang tenang, bersih, dan terpercaya** dengan **aksen merah tegas khas PMI (Palang Merah Indonesia)**. Tampilan harus terasa cepat dipindai saat kondisi darurat di UKS, nyaman dipakai dalam waktu lama oleh pengurus, dan konsisten baik di layar PC/laptop maupun layar sentuh HP Android.

Prinsip inti desain:
- **Clarity First**: Latar putih bersih dengan ruang napas (*whitespace*) lega agar data pasien, peringatan alergi, stok menipis, dan status jaringan terbaca seketika.
- **Zero Native Clutter**: Tidak menggunakan elemen form bawaan browser/OS (`<select>`, checkbox standar, alert/confirm bawaan, native date picker). Semua elemen interaktif dibangun kustom agar seragam di Windows, Linux, dan Android.
- **Tactile Feedback**: Setiap interaksi penting memiliki respons visual (animasi *spring* halus) dan umpan balik audio ringan (SFX sintetis via Web Audio API) yang bisa dimatikan kapan saja.
- **Respect Accessibility**: Kontras teks minimal **4.5:1** (WCAG AA) serta mendukung preferensi sistem `prefers-reduced-motion`.

---

## 2. Design Tokens (Tema Terang — Merah PMI)

### 2.1 Palet Warna

| Token | Nilai Hex | Peran & Penggunaan |
| --- | --- | --- |
| `--color-bg-canvas` | `#FFFFFF` | Latar belakang utama aplikasi & halaman konten |
| `--color-bg-subtle` | `#F8F9FB` | Latar sidebar, header sekunder, area input/panel halus |
| `--color-bg-elevated` | `#FFFFFF` | Permukaan kartu, modal, dropdown, dan bottom sheet |
| `--color-border-subtle` | `#E6E8EE` | Garis pemisah kartu, divider tabel, dan border default |
| `--color-border-strong` | `#CBD2DF` | Border hover/fokus netral |
| `--color-text-primary` | `#181C24` | Judul, angka KPI, teks utama |
| `--color-text-secondary` | `#4E5666` | Deskripsi, label form, subteks |
| `--color-text-muted` | `#7A8294` | Placeholder, timestamp, hint non-kritis |
| `--color-pmi-50` | `#FFF1F3` | Tint lembut badge merah, hover item aktif, background banner alergi |
| `--color-pmi-100` | `#FFE0E5` | Ring fokus lembut & state aktif navigasi |
| `--color-pmi-500` | `#E11D48` | Aksen interaktif sekunder, highlight ikon |
| `--color-pmi-600` | `#C8102E` | **Merah Utama PMI** — tombol primary, logo, tab aktif, FAB Scan QR |
| `--color-pmi-700` | `#A50C25` | Hover/pressed state tombol utama |
| `--color-pmi-800` | `#83091D` | Teks kontras tinggi di atas latar merah lembut |

Warna semantik status (dipisahkan jelas dari merah utama PMI agar makna medis/peringatan tetap tegas):

| Token Status | Teks / Ikon | Background Soft | Penggunaan |
| --- | --- | --- | --- |
| **Success (Aman/Terhubung)** | `#0F7A4D` | `#ECFDF3` | Status Host Aktif, Client Terhubung, Hadir Jaga, Stok Aman |
| **Warning (Perhatian)** | `#B45309` | `#FFFBEB` | Stok Menipis, H-30 Kedaluwarsa, Pasien > 2 Jam, Sanksi Ringan |
| **Danger (Kritis)** | `#B42318` | `#FEF3F2` | Alergi Obat, Kedaluwarsa, Terputus, Sanksi Berat (3x Alfa) |
| **Info (Netral Medis)** | `#1D4ED8` | `#EFF6FF` | Status Izin/Tukar Shift, Informasi Backup, Draft RAB |

### 2.2 Tipografi

Gunakan pasangan font sans-serif modern dengan keterbacaan angka tinggi (tabular numerals untuk stok, harga, durasi, dan kas):
- **Font Utama**: `Plus Jakarta Sans` atau `Inter` (bundled lokal di proyek agar tampil identik 100% offline tanpa internet).
- **Font Monospace (Kode/IP/QR)**: `JetBrains Mono` (`tabular-nums`).

| Token | Ukuran / Line-Height | Weight | Penggunaan |
| --- | --- | --- | --- |
| `display` | `28px / 34px` | 700 | Angka KPI utama / judul hero onboarding |
| `h1` | `22px / 28px` | 700 | Judul halaman |
| `h2` | `18px / 24px` | 600 | Judul section & modal |
| `h3` | `15px / 22px` | 600 | Judul kartu & header tabel |
| `body` | `14px / 20px` | 400–500 | Teks isi, form, dan daftar |
| `caption` | `12px / 16px` | 500 | Badge, label helper, timestamp |
| `mono` | `13px / 18px` | 500 | IP LAN/Hotspot, string QR, nomor batch |

### 2.3 Spacing, Radius & Elevation

- **Spacing Scale**: Kelipatan `4px` (`4`, `8`, `12`, `16`, `20`, `24`, `32`, `40`, `48`).
- **Border Radius**:
  - `sm` (`8px`): Badge, chip kecil, tooltip
  - `md` (`12px`): Input, button, custom select, toast
  - `lg` (`16px`): Kartu data, dropdown menu, modal
  - `xl` (`24px`): Bottom sheet mobile & modal pairing QR
  - `full` (`9999px`): Toggle switch, avatar, tombol Scan QR utama (FAB)
- **Elevation (Shadow Lembut Modern)**:
  - `shadow-xs`: `0 1px 2px rgba(24, 28, 36, 0.05)` (kartu resting)
  - `shadow-md`: `0 8px 24px -6px rgba(24, 28, 36, 0.10), 0 2px 6px rgba(24, 28, 36, 0.04)` (dropdown & popover)
  - `shadow-lg`: `0 20px 44px -12px rgba(24, 28, 36, 0.16)` (modal & bottom sheet)
  - `shadow-pmi`: `0 8px 20px -6px rgba(200, 16, 46, 0.35)` (tombol utama & FAB Scan QR)

---

## 3. Arsitektur Navigasi Adaptif (Modern Cross-Platform)

Karena MedicalPro berjalan di **Windows, Linux, dan Android**, navigasi beradaptasi otomatis mengikuti lebar layar:

### 3.1 Desktop & Tablet Lanskap (`>= 1024px`) — Collapsible Sidebar Rail
- **Sidebar Kiri (`248px` lebar normal / `76px` ringkas)**:
  - Bagian atas: Logo salib medis modern **MedicalPro** + nama sekolah singkat.
  - Menu utama (ikon + label):
    1. `Beranda / Statistik`
    2. `Pasien & Berobat`
    3. `Inventaris`
    4. `Jaga & Presensi`
    5. `Kas & RAB`
  - Bagian bawah: `Pengaturan`, indikator **Status Jaringan** (Host Aktif / Terhubung / Terputus), dan tombol ringkas **Scan QR Cepat**.
- **Top Header Bar (`60px`, sticky, `backdrop-blur`)**:
  - Judul halaman aktif + breadcrumb ringkas.
  - Kanan: Tombol **Scan QR** (merah PMI), indikator status koneksi (klik → buka panel IP/QR Pairing), ikon pengingat backup, dan profil sekolah.

### 3.2 Mobile / Android (`< 1024px`) — Bottom Nav + Central QR FAB
- **Bottom Navigation Bar (`68px` + safe area inset)**:
  - `Beranda` · `Pasien` · **[Tombol Tengah Bulat Merah PMI: Scan QR]** · `Stok` · `Lainnya` (membuka drawer/sheet ke `Jaga & Presensi`, `Kas & RAB`, `Pengaturan & Jaringan`, `Backup`).
- **Top Compact Header (`56px`)**: Judul halaman, badge titik warna status jaringan (hijau/kuning/merah), dan tombol aksi kontekstual (mis. `+ Tambah` atau Filter).

---

## 4. Arsitektur Atomic Design & Struktur Folder

Seluruh komponen antarmuka dibangun mengikuti hirarki **Atomic Design** agar mudah dirawat, diuji, dan dipakai ulang lintas halaman:

```text
src/
├── design-system/
│   ├── tokens/               # CSS variables, theme Tailwind, konstanta animasi
│   ├── sound/                # SoundEngine (Web Audio API), preset SFX, hook useSfx()
│   └── motion/               # Preset spring/easing, Wrapper ReducedMotion
├── components/
│   ├── atoms/                # Elemen dasar tak terpecah (full custom)
│   │   ├── Button/
│   │   ├── CustomToggle/
│   │   ├── CustomCheckbox/
│   │   ├── CustomRadio/
│   │   ├── CustomInput/
│   │   ├── Badge/
│   │   ├── Avatar/
│   │   ├── Icon/
│   │   └── Skeleton/
│   ├── molecules/            # Gabungan beberapa atoms dengan fungsi spesifik
│   │   ├── CustomSelect/     # Dropdown kustom + pencarian + keyboard nav
│   │   ├── CustomMultiSelect/
│   │   ├── CustomDatePicker/ # Kalender kustom (tanpa native date input)
│   │   ├── CustomTimePicker/
│   │   ├── NumericStepper/   # Tombol - / + untuk stok & RAB
│   │   ├── SearchBar/
│   │   ├── StatCard/
│   │   ├── ConnectionPill/   # Indikator Host/Client/Offline
│   │   ├── AlertBanner/      # Peringatan alergi, kedaluwarsa, backup
│   │   └── EmptyState/
│   ├── organisms/            # Blok UI kompleks & mandiri
│   │   ├── AdaptiveSidebar/
│   │   ├── BottomNavBar/
│   │   ├── TopHeader/
│   │   ├── CustomModal/      # Dialog desktop / Bottom Sheet mobile
│   │   ├── CustomToast/      # Antrean notifikasi melayang
│   │   ├── QrScannerOverlay/ # Frame scan + sudut laser merah + status SFX
│   │   ├── QrPairingCard/    # Tampilan IP LAN + QR koneksi Host
│   │   ├── DataTable/        # Tabel modern responsif (sort, filter, card view di HP)
│   │   ├── InventoryForm/
│   │   ├── TreatmentForm/
│   │   ├── RabBuilderList/
│   │   └── AuditLogTimeline/
│   ├── templates/            # Kerangka layout tanpa data bisnis
│   │   ├── AppShellTemplate/ # Host/Client navigasi + header + slot konten
│   │   ├── AuthTemplate/     # Layar split Onboarding/Login/Register
│   │   └── SplitPanelTemplate/
│   └── pages/                # Halaman penuh terhubung ke Tauri/state
│       ├── OnboardingPage/
│       ├── DashboardPage/
│       ├── PatientsPage/
│       ├── InventoryPage/
│       ├── DutyPage/
│       ├── CashRabPage/
│       └── SettingsPage/
```

---

## 5. Katalog Komponen Full Custom & Perilaku

Semua komponen kontrol berikut **wajib dibangun 100% kustom** tanpa mengandalkan UI default browser/OS:

| Komponen | Anatomi & Desain Visual | Interaksi & Animasi | SFX |
| --- | --- | --- | --- |
| **Custom Select / Dropdown** | Trigger rounded `12px`, ikon chevron yang berputar `180°`, panel melayang dengan search bar internal (penting untuk **Select Kelas** & pilih obat), checkmark merah PMI di item terpilih. | Panel muncul *scale* `0.96 → 1` + *fade* + geser `4px` (`180ms`). Mendukung panah atas/bawah, Enter, dan Escape. Di mobile otomatis jadi Bottom Sheet. | `tap` saat buka, `select` saat pilih |
| **Custom Toggle Switch** | Track kapsul (`44×24px`), thumb putih dengan bayangan halus, warna aktif merah PMI `#C8102E` (atau hijau untuk status Host aktif). | Thumb bergeser dengan fisika *spring* (`stiffness: 500, damping: 32`) + efek *stretch* tipis saat ditekan. | `toggle_on` / `toggle_off` |
| **Custom Checkbox & Radio** | Kotak rounded `6px` / lingkaran `18px` dengan border netral `#CBD2DF`. Saat aktif terisi merah PMI. | Ikon centang menggambar diri (*SVG path draw* `160ms`) / titik radio membesar (*scale `0 → 1`*). | `tick` |
| **Numeric Stepper (`-` / `+`)** | Kontrol terpadu `[ - ] [ angka tabular ] [ + ]` dengan tombol hover lembut dan press shrink. Dipakai di **Stok** dan **RAB**. | Angka lama keluar ke atas/bawah lalu angka baru masuk (*animated roll*). Menahan tombol akan auto-repeat halus. | `step_up` / `step_down` |
| **Custom Modal & Bottom Sheet** | Backdrop gelap transparan (`rgba(15, 23, 42, 0.38)` + `blur(4px)`). Desktop: modal tengah rounded `16px`. Mobile: Bottom Sheet dengan *drag handle* yang bisa di-swipe turun untuk menutup. | Masuk: *spring slide/scale*. Keluar: *fade-out* cepat (`150ms`). | `sheet_open` / `sheet_close` |
| **Custom Date & Time Picker** | Kalender grid 7 kolom kustom dengan pemilih bulan/tahun cepat, highlight hari ini, serta chip preset cepat (mis. *+1 Bulan*, *+6 Bulan*, *+1 Tahun* untuk tanggal kedaluwarsa obat). | Transisi geser kiri/kanan saat ganti bulan. | `tap` / `select` |
| **Custom Toast / Notifikasi** | Pill kartu di kanan atas (desktop) atau di atas Bottom Nav (mobile), dilengkapi garis aksen warna status & progress bar durasi otomatis. | *Slide-in* + *spring stack*, bisa di-swipe untuk menutup lebih cepat. | `success` / `warning` / `error` |
| **QR Scanner Overlay** | Bingkai transparan dengan 4 sudut merah PMI `#C8102E`, garis pemindai bergerak halus atas-bawah, tombol nyalakan senter (Android), dan tombol ganti input manual. | Saat QR terbaca, sudut bingkai berkedip hijau `#0F7A4D` dan membesar singkat (`pulse`). | `scan_ok` / `scan_err` |
| **Custom Tooltip & Segmented Tabs** | Tooltip gelap ringkas dengan delay `250ms`. Tab menggunakan *shared layout indicator* (pil/garis merah PMI yang meluncur antar tab). | Indikator tab meluncur mulus (`layoutId` spring). | `tab_switch` |
| **Custom File Upload (Foto Obat)** | Dropzone dashed `#CBD2DF` dengan preview thumbnail bulat/kotak, progres kompresi otomatis, dan tombol hapus/ganti. | Highlight merah tipis saat *drag-over*, gambar *fade-in* setelah dikompresi. | `success` |

---

## 6. Spesifikasi Animasi (Motion Language)

Gunakan library **`framer-motion`** (dengan konfigurasi `MotionConfig reducedMotion="user"`) agar seluruh animasi ringan, mulus 60fps, dan konsisten:

| Preset Motion | Spesifikasi | Dipakai Untuk |
| --- | --- | --- |
| `spring.snappy` | `type: "spring", stiffness: 520, damping: 36` | Toggle, tab indicator, checkbox, tombol |
| `spring.soft` | `type: "spring", stiffness: 320, damping: 30` | Modal, bottom sheet, dropdown, kartu KPI |
| `ease.standard` | `[0.22, 1, 0.36, 1]`, durasi `0.22s` | Transisi halaman, fade elemen, alert banner |
| `ease.exit` | `[0.4, 0, 1, 1]`, durasi `0.15s` | Menutup modal, toast, dan dropdown |

Aturan penting animasi:
- **Transisi Halaman**: Fade tipis + geser vertikal `8px` (`180–220ms`) tanpa membuat layar berkedip putih.
- **Micro-interaction Tombol**: Efek tekan `scale: 0.97` agar terasa responsif di layar sentuh Android maupun klik mouse.
- **Feedback Error Form**: Getaran horizontal lembut (*shake* `±6px`, 2 siklus, `240ms`) saat validasi gagal (misal kelas belum dipilih atau password salah).
- **Performa**: Animasikan hanya properti GPU-composited (`transform`, `opacity`, `clip-path`). Hindari menganimasikan `width`, `height`, atau `box-shadow` berat secara langsung di daftar panjang.

---

## 7. Sistem Sound Effects (SFX) Offline — Web Audio API

Seluruh SFX dibangkitkan secara **sintetis menggunakan Web Audio API** di sisi klien (tanpa file `.mp3`/`.wav` eksternal) sehingga:
- **0 KB tambahan** ke ukuran installer Windows, Linux, maupun APK Android.
- **Zero latency** (berbunyi instan saat jari menyentuh layar atau QR berhasil dibaca).
- **100% offline** tanpa izin atau pemanggilan jaringan.

### 7.1 Daftar Event & Karakter Suara SFX

| ID SFX | Karakter Nada (Lembut & Klinis) | Durasi | Pemicu |
| --- | --- | --- | --- |
| `tap` | Click sine lembut (`800Hz → 600Hz`) | `35ms` | Klik kontrol umum / buka dropdown |
| `tab_switch` | Tick tipis halus (`1000Hz`) | `28ms` | Pindah tab / menu navigasi |
| `toggle_on` | Dua nada naik singkat (`520Hz → 760Hz`) | `70ms` | Toggle ON / aktifkan Host |
| `toggle_off` | Dua nada turun singkat (`680Hz → 460Hz`) | `70ms` | Toggle OFF / matikan Host |
| `step_up` | Pop pendek naik (`560Hz → 680Hz`) | `45ms` | Tombol `+` pada RAB / stok |
| `step_down` | Pop pendek turun (`520Hz → 420Hz`) | `45ms` | Tombol `-` pada RAB / stok |
| `scan_ok` | Beep konfirmasi scanner medis (`1046Hz → 1318Hz`) | `140ms` | Scan QR Kartu Pelajar / Pairing berhasil |
| `scan_err` | Buzz rendah lembut ganda (`220Hz × 2`) | `180ms` | QR tidak valid / koneksi ditolak |
| `success` | Arpeggio 2 nada hangat (`C5 → G5`) | `180ms` | Simpan data, realisasi RAB, backup selesai |
| `warning` | Ping perhatian sedang (`587Hz × 2`) | `220ms` | Peringatan stok menipis / H-30 expired / 1x alfa |
| `error` | Nada turun tegas (`330Hz → 220Hz`) | `220ms` | Validasi gagal / 3x alfa / koneksi putus |
| `sheet_open` | Whoosh sine naik halus | `90ms` | Membuka modal / bottom sheet |

### 7.2 Pengaturan & Anti-Spam SFX
- **Kontrol Pengguna di Pengaturan**: Tersedia toggle **Aktifkan Efek Suara (SFX)** dan slider kustom **Volume SFX** (`0%–100%`, default lembut di `40%`).
- **Cooldown Anti-Spam**: Setiap event suara diberi *throttle* minimal `50ms` agar suara tidak bertumpuk saat pengguna menekan tombol `+` atau scroll cepat.
- **Kunci Autoplay Browser/WebView**: `AudioContext` diinisialisasi secara malas (*lazy init*) pada interaksi klik/sentuh pertama agar tidak diblokir oleh WebView Android atau desktop.

---

## 8. Panduan Layout Halaman Kunci

- **Onboarding / Login / Register**: Layout terpisah (split di desktop: sisi kiri ilustrasi/identitas merah PMI minimal + ringkasan fitur offline, sisi kanan kartu putih bersih dengan stepper onboarding).
- **Dashboard / Statistik**: Grid kartu KPI 2×2 (mobile) atau 4 kolom (desktop), diikuti grafik kunjungan/pemakaian obat dengan garis merah PMI `#C8102E`, serta panel peringatan cepat (*Stok Menipis*, *H-30 Expired*, *Pengingat Backup*).
- **Pasien & Berobat**: Daftar kartu pasien yang **sedang istirahat di UKS** (dengan timer berjalan live dan tombol `Check-out`) di bagian atas, plus tombol menonjol `Scan QR Kartu Pelajar` & `+ Input Manual`.
- **Inventaris**: Bar filter kategori berbentuk *chip* horizontal + toggle `Hampir Habis` / `H-30 Expired`, tampilan grid kartu foto di desktop dan list kartu ringkas di mobile.
- **Jaga & Presensi**: Tabs hari (Senin–Minggu) dengan indikator garis merah PMI yang meluncur, kartu relawan dengan badge status (`Hadir`, `Izin`, `Tukar Shift`, `Alfa 1x–3x`), dan tombol cepat `Scan Presensi`.
- **Kas & RAB**: Dua tab terpadu (`Buku Kas` dan `Pembuat RAB`). Pada `Pembuat RAB`, setiap baris memakai `NumericStepper` (`-` / `+`) dengan ringkasan sticky di bawah layar (*Total per Kategori* & *Grand Total*) serta tombol `Realisasi ke Stok & Kas`.
- **Pengaturan & Jaringan**: Daftar panel bersih (Profil Sekolah, Master Kelas, Koneksi LAN/Hotspot & **QR Pairing**, Audit Log & Sesi Aktif, Aturan Sanksi Jaga, SFX & Animasi, Backup & Restore 1-Klik).

---

## 9. Checklist Aksesibilitas & Kualitas Lintas Platform

- Area sentuh minimum **44×44 px** untuk semua tombol dan item dropdown di Android.
- `user-select: none` pada kontrol navigasi/tombol/kartu, namun tetap **selectable** pada input form, IP LAN, kode QR, dan angka laporan.
- Safe-area padding (`env(safe-area-inset-top)` / `env(safe-area-inset-bottom)`) pada build Android agar header dan bottom nav tidak tertutup notch atau gesture bar.
- Seluruh ikon menggunakan satu keluarga ikon konsisten (`lucide-react`, stroke `1.75px`–`2px`).
- Tidak ada ketergantungan font atau file audio dari CDN internet; semua aset penting dibundel lokal agar aplikasi tampil utuh saat 100% offline.
