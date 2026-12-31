# Status Keamanan MedicalPro

Audit mengikuti checklist 12 poin (Tingkat 1–4). Terakhir diperbarui: 31 Desember 2026.
Tanda: ✅ sudah berjalan di produksi · 🔶 sebagian · ⏳ belum, terjadwal.

## Tingkat 1 — Dasar

| # | Poin | Status | Bukti / lokasi |
|---|------|--------|----------------|
| 1 | Pesan error & log tidak membocorkan data siswa/token | ✅ | Audit `eprintln!`/`dbg!`: hanya diagnostik transport generik (`[cloud] …`, panic handler `[ipc]`). Token hanya di memori & statefile tanpa dicetak. `sync_queue.error` menyimpan teks galat server saja. Pesan bisnis tidak memuat nilai medis. |
| 2 | Validasi input; restore tidak bisa menimpa file lain | ✅ | `backup::unpack`: whitelist nama entry (`photos/<nama aman>` atau `medicalpro.db`), `is_safe_name` menolak `..`/`/`/titik-awal (anti zip-slip), batas zip-bomb (512 MB/entry, 2 GB total, 20 rb entry), manifest wajib JSON valid, `integrity_check` + cek Akun Pusat sebelum swap. |

## Tingkat 2 — Penting

| # | Poin | Status | Bukti / lokasi |
|---|------|--------|----------------|
| 3 | Lisensi ditandatangani (Ed25519), kunci privat hanya di server | ⏳ | Belum. Kode lisensi kini berupa string acak panjang yang diverifikasi **server-side** (RPC `cloud_redeem_code`), bukan diverifikasi offline oleh klien — risiko palsu terbatas pada jalur offline. Rencana: Ed25519 di workflow generator (kunci privat = GitHub Secret), aplikasi hanya memegang kunci publik; format lama tetap diterima selama masa transisi. |
| 4 | Token Cloud bisa dicabut, ber masa berlaku, dibatasi tebakan | ✅ | QR pairing: `cloud_pair_tokens` ber `expires_at`, `used_at`, `is_revoked` — dicek **di server** oleh RPC `cloud_pair_claim` (token tak dikenal/dicabut/kedaluwarsa ditolak). Aktivasi kode: **31 Des 2026** tabel `cloud_code_attempts` + throttle di `cloud_redeem_code` (maks 10 gagal / 15 menit / akun). Login LAN: lockout 5 gagal / menit per IP. |
| 5 | Installer/APK ditandatangani; update dari sumber resmi & terverifikasi | ✅ | APK Android ditandatangani keystore permanen dari GitHub Secrets (workflow Build; ada guard yang menolak keystore/password ter-commit). Pembaruan hanya diperiksa dari `raw.githubusercontent.com/ReyhanItsMe/MedicalPro/main/latest.json` (satu konstanta resmi), unduhan mengarah ke GitHub Releases resmi. 🔶 Rencana: tambahkan kolom `sha256` di `latest.json` + tampilkan di layar update agar checksum bisa dicocokkan manual. |

## Tingkat 3 — Ketat

| # | Poin | Status | Bukti / lokasi |
|---|------|--------|----------------|
| 6 | QR pairing sekali pakai; perangkat relawan bisa dicabut | ✅ | Pairing ditandai `used_at`+`used_by` saat klaim (sekali pakai). Host dapat melihat daftar perangkat (`cloud.devices`) dan mencabut (`cloud.revoke_device` → `devices.is_revoked`); sesi perangkat yang dicabut ditendang (`kicked`). |
| 7 | Koneksi LAN terenkripsi | ⏳ | Belum. Klien LAN ↔ Host memakai HTTP di jaringan sekolah, dilindungi autentikasi token hash per perangkat (`connected_sessions.token_hash`) + lockout brute force. Rencana: TLS dengan sertifikat self-signed Host (pinning di klien) atau Noise XX — butuh putaran kerja terpisah. Risiko mitigasi: LAN sekolah bersifat tertutup. |
| 8 | Backup, DB lokal, foto terenkripsi | 🔶 | DB & foto berada di **sandbox privat aplikasi Android** (tidak dapat dibaca aplikasi lain; di Windows di folder data per-profil). Backup ZIP tidak terenkripsi — disarankan disimpan di lokasi aman. Rencana: SQLCipher untuk DB + enkripsi foto (kunci di Android Keystore) + backup terenkripsi berbasis kata sandi. |
| 9 | Hak akses Host/Client diperiksa di server | ✅ | Daftar `HOST_ONLY` ditegakkan di **perangkat Host** (`commands::execute` ketika `ctx.remote`), bukan sekadar di UI: manajemen akun/sesi, penghapusan massal, master data, pengaturan — klien LAN & Client Cloud ditolak dengan pesan jelas. Tulis operasional tetap terbuka untuk klien (sesuai peran PMR). |

## Tingkat 4 — Wajib beres sebelum dijual

| # | Poin | Status | Bukti / lokasi |
|---|------|--------|----------------|
| 10 | RLS aktif & **teruji** antar sekolah | ✅ | RLS aktif di semua tabel data + 4 policy per tabel. **Uji langsung 31 Des 2026** (SQL sebagai `authenticated` + JWT claims): baca sekolah lain = **0 baris**, data sendiri terlihat, tabel `schools` hanya sekolah sendiri, **insert lintas sekolah ditolak** (42501). Uji ulang otomatis dapat dijalankan ulang kapan saja; lihat `docs/uji-rls.sql`. |
| 11 | Tidak ada `service_role`/rahasia di aplikasi | ✅ | Pemindaian repo: hanya kunci `sb_publishable_*` yang dibundel (izin ditegakkan RLS). Kunci privat keystore & keamanan lain berada di GitHub Secrets. `service_role` tidak pernah masuk klien. |
| 12 | Kepatuhan UU PDP (UU 27/2022) | 🔶 | Draf dokumen tersedia: `docs/PRIVASI.md` (kebijakan privasi), `docs/PERSETUJUAN-ORTU.md` (template persetujuan orang tua), `docs/PKA-DATA.md` (template perjanjian kerja sama pengolahan data dengan sekolah), `docs/PROSEDUR-INSIDEN.md` (lapor insiden ≤ 3×24 jam). **Wajib ditinjau ahli hukum sebelum dipakai komersial.** Konsent flow di aplikasi (checkbox persetujuan saat onboarding) menyusul. |

## Catatan perlindungan lisensi offline

Lisensi offline tidak mungkin 100% anti-crack (tidak ada jaringan = tidak ada sumber kebenaran).
Strategi yang dipakai: membuat pemalsuan **mahal** (kode acak panjang + verifikasi server saat
online + penguncian perangkat), dan **mengutamakan perlindungan data** di atas anti-pembajakan.
