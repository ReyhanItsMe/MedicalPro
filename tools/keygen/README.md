# MedicalPro License Keygen (Offline Ed25519)

Utility CLI terpisah untuk membuat keypair Ed25519 dan menerbitkan kode lisensi `MEDPRO.<payload>.<signature>` tanpa menyertakan private key ke repositori atau bundle aplikasi.

## Prasyarat

- **PC (Windows/Linux/macOS)**: Rust & Cargo terpasang (`rustup`).
- **Android (Termux)**:
  ```bash
  pkg update && pkg install rust clang
  ```

## 1. Membuat Keypair (Sekali Saja)

Jalankan di folder aman di luar repositori (atau di dalam `tools/keygen`, file `*.key` sudah diabaikan `.gitignore`):

```bash
cd tools/keygen
cargo run --release -- init
```

Perintah ini menghasilkan:
- `private.key` — **RAHASIA**, simpan offline (jangan pernah di-commit ke Git atau dikirim ke pengguna).
- `public.key` — kunci publik Ed25519.

Output terminal juga mencetak konstanta `EMBEDDED_PUBLIC_KEY: [u8; 32]`. Salin nilai tersebut ke `src-tauri/src/license.rs` sebelum mem-build aplikasi MedicalPro.

## 2. Menerbitkan Kode Lisensi Sekolah / PMR

```bash
# Lisensi Sekolah / Instansi (export PDF/Excel bersih tanpa watermark komunitas)
cargo run --release -- sign \
  --school "SMK Negeri 1 Contoh" \
  --tier SCHOOL \
  --id "lic_001"

# Lisensi PMR / Mandiri (menampilkan label "Edisi Komunitas — MedicalPro")
cargo run --release -- sign \
  --school "PMR Wira SMAN 2 Contoh" \
  --tier PMR \
  --id "lic_002"
```

Opsional: tambahkan `--issued-at 2026-12-29` (bawaan: tanggal hari ini) dan `--key /path/ke/private.key`.

Kirimkan string `MEDPRO....` yang dicetak ke pihak sekolah/PMR untuk dimasukkan di layar Onboarding atau Pengaturan MedicalPro.
