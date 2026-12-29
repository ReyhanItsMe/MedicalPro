# Lisensi offline per sekolah (Ed25519) — MedicalPro

Aplikasi hanya membawa **public key** (`EMBEDDED_PUBLIC_KEY` di `src-tauri/src/license.rs`).
Kode lisensi ditandatangani **private key** yang disimpan di luar repositori.

Bentuk kode:

```
MEDPRO.<payload base64url>.<tanda tangan base64url 64 byte>
payload = {"school":"SMA Negeri 1 Bandung","tier":"SCHOOL","issued_at":"2026-12-29","id":"medpro-sma-negeri-1-bandung-20261229"}
```

Tier: `SCHOOL` (sekolah/instansi, ekspor bersih) atau `PMR` (label **Edisi Komunitas — MedicalPro**).

## 0. Status kunci saat ini (v1.5)

- Keypair Ed25519 sudah dibuat; **public key** sudah tertanam di `src-tauri/src/license.rs`.
- **Private key** sudah dipasang sebagai secret `LICENSE_PRIVATE_KEY` (Actions), tidak ada di repo.
- Kunci lama (sebelum v1.5) **tidak dipakai lagi**: kode yang dibuat dengan kunci lama akan ditolak.
  Jangan jalankan `keygen sign --key tools/keygen/private.key` dengan berkas lama di komputer.

## 1. Bila perlu membuat kunci baru (keypair baru)

```bash
cd tools/keygen
cargo run --release -- init      # menghasilkan private.key + public.key
```

- `public.key` → sudah tertanam sebagai `EMBEDDED_PUBLIC_KEY` di `src-tauri/src/license.rs`.
- `private.key` → **rahasia**, sudah di-gitignore (`*.key`). Simpan isinya sebagai secret
  GitHub **`LICENSE_PRIVATE_KEY`** (Settings → Secrets and variables → Actions → New repository secret).

Tanpa secret itu workflow berhenti dengan pesan jelas (bukan menghasilkan kode yang tidak sah).

## 2. Terbitkan kode lisensi (workflow manual, tanpa build APK)

`.github/workflows/licensed-build.yml` — hanya bisa dijalankan manual
(**Actions → "Lisensi Sekolah (manual, kode saja)" → Run workflow**).
Workflow ini **tidak** membangun APK: hanya menerbitkan token lisensi (± 2–4 menit).
APK dibangun terpisah lewat workflow **Build MedicalPro (Android Universal APK)**.

| Input | Arti |
|---|---|
| `school_name` | Nama sekolah yang diikat ke kode (wajib) |
| `tier` | `SCHOOL` atau `PMR` |
| `license_id` | opsional; kosong = `medpro-<slug-sekolah>-<tanggal UTC>` |
| `license_code` | opsional; isi bila ingin memakai kode yang sudah ada (tidak ditandatangani ulang, tetap diperiksa) |
| `issued_at` | opsional `YYYY-MM-DD`; kosong = hari ini |

Lewat CLI:

```bash
gh workflow run licensed-build.yml \
  -f school_name="SMA Negeri 1 Bandung" \
  -f tier=SCHOOL
```

Hasil satu kali jalan:

1. **Job summary** memuat kode lisensi siap tempel (juga ada di ringkasan run).
2. Artifact `lisensi-<slug>/`: `license.txt`, `license.json`, `check.json`.
3. Tidak ada APK yang dibangun — hemat kuota runner. Untuk APK, jalankan workflow build.

## 3. Lintas periksa yang dijalankan otomatis

| # | Pemeriksaan | Gagal bila |
|---|---|---|
| 1 | Preflight berkas & jalur aktivasi (`license.rs`, `tools/keygen`, `license.activate` di `commands/mod.rs`, guard di `core.rs`) | ada yang hilang |
| 2 | `private.key` dari secret dan **wajib gitignored** | tidak di-ignore Git |
| 3 | Bentuk kode: 3 bagian, prefix `MEDPRO`, base64url sah, tanda tangan 64 byte | format salah |
| 4 | Isi payload: `school`, `tier`, `issued_at`, `id` terisi; tier hanya `SCHOOL`/`PMR`; tanggal tidak di masa depan | field kosong/aneh |
| 5 | **Tanda tangan diverifikasi dengan public key tertanam** (`scripts/license-check.mjs`, Node crypto Ed25519) | kunci tidak cocok → kode akan ditolak aplikasi |
| 6 | Nama sekolah & tier pada kode sama dengan isian | tidak cocok |
| 7 | `cargo test --no-default-features license::` | unit test modul lisensi merah |
| 8 | Guard tidak ada `*.key`/keystore di working tree maupun `git ls-files` | ada kebocoran |
| 9 | Kode ditulis ke `license-out/license.txt` + `license.json` (payload dibaca ulang) | output tidak lengkap |

## 4. Memakai kode di aplikasi

1. Pasang APK rilis terbaru (workflow **Build MedicalPro**; bisa langsung di atas versi lama,
   keystore sama, versionCode naik).
2. Buka aplikasi di perangkat yang jadi **Host/Akun Pusat** → Pengaturan → Aktivasi Lisensi → tempel kode.
3. Lisensi aktif menampilkan nama sekolah, tier, tanggal terbit, dan ID.
4. Perangkat **Client** tidak butuh lisensi; hanya pembuatan Akun Pusat/Host yang dijaga.

## 5. Bila kunci perlu diganti

`cargo run --release -- init --force` membuat keypair baru **dan membatalkan semua kode lama**.
Setelah itu `EMBEDDED_PUBLIC_KEY` di `src-tauri/src/license.rs` wajib diperbarui dan aplikasi
harus di-build ulang, lalu secret `LICENSE_PRIVATE_KEY` diperbarui juga.
