# LAPORAN AKHIR — AUDIT KETIGA & PERBAIKAN SISTEM
## MedicalPro v1.20.3 → commit `f063c81` · 1 Jan 2027 · Verify SUCCESS (run 53020584768)

## 1. Masalah yang ditemukan (audit dulu, sebelum mengubah kode)
| # | Prioritas | Masalah | Bukti verifikasi |
|---|---|---|---|
| 1 | **KRITIS** | Penghapusan di Host tak pernah sampai ke Client Cloud (tarikan tombstone selalu 0 baris) | `pg_policies` untuk `cloud_deleted` = **0 baris** padahal RLS ON |
| 2 | TINGGI | Pembaruan Cloud lambat; polling satu-satunya jalur untuk Client Cloud (5 mnt) | Tidak ada kode WS ke Supabase; `sync_cycle(tarik = beat % 5 == 0)` |
| 3 | TINGGI | 401 di tengah request (revoke/jam geser) langsung gagal tanpa coba refresh | `send_h` tanpa retry; `token()` hanya refresh proaktif |
| 4 | SEDANG | Error antrean tak terklasifikasi (teks mentah, terasa seperti "Coba lagi" misterius) | `mark_failed` simpan `err` mentah |
| 5 | SEDANG | Tidak ada presence perangkat + diagnostik terpecah di beberapa payload | Tidak ada tabel/payload tunggal |
| 6 | RENDAH | — (stale pulse row dibiarkan; online dihitung dari waktu — by design) | — |

## 2. Penyebab masalah
1. Migration `tombstone_hapus_dan_buang_uq_localid` membuat tabel `cloud_deleted` dengan RLS ON tapi **tanpa policy** — trigger SECURITY DEFINER bisa menulis, tapi SELECT user authenticated selalu kosong.
2. Realtime belum pernah diimplementasikan untuk jalur Cloud (jalur LAN sudah realtime via WS Host).
3. Retry tidak dipasangkan di lapisan HTTP.
4. Klasifikasi tidak ada di lapisan penyimpanan galat.

## 3. File & bagian kode yang diperbaiki
| File | Perubahan |
|---|---|
| Supabase migration `audit_ketiga_cloud_deleted_dan_realtime_pulse` | policy `cloud_deleted_baca` (is_school_member) + tabel `sync_pulse` (PK school_id+device_id) + 4 policy RLS + `ALTER PUBLICATION supabase_realtime ADD TABLE sync_pulse` — **terverifikasi: 5 policy, RLS ON, publication member 1** |
| `src-tauri/src/cloud/realtime.rs` (baru) | helper phoenix murni + test: ws_url, join/token/heartbeat msg, parse_pulse_event, state statis, debounce 5 dtk, guard spawn-sekali |
| `src-tauri/src/core.rs` | `realtime_loop` (WS connect, heartbeat 25 dtk, reconnect backoff 3→60 dtk, sinkron-ulang saat pulih, skip event sendiri), `spawn_realtime` (dipanggil saat aplikasi mulai), `publish_pulse` (60 dtk + setelah data terkirim), `diagnostik()`, dispatch `cloud.diag`, `sync_cycle` pub(crate), import tungstenite/futures |
| `src-tauri/src/cloud/mod.rs` | `send_h` → wrapper retry-401 (refresh sekali → ulang); `force_refresh` via `send_once` (anti-rekursi async); `token()` pub(crate); mod `realtime` |
| `src-tauri/src/cloud/sync.rs` | `klasifikasi_galat()` 7 kategori + `mark_failed` berprefix `[Kategori]`; test diperbarui (2 test) |
| `src-tauri/Cargo.toml` | `tokio-tungstenite` + feature `rustls-tls-webpki-roots` (wss:// tanpa OpenSSL — Android aman) |
| `src/components/organisms/NetworkPanel/index.tsx` | Panel **"Diagnostik Sinkron Cloud"**: state realtime, tarik terakhir, antrean menunggu/gagal + sampel galat, konflik, perangkat online (denyut ≤2 mnt) |
| `docs/ARSITEKTUR.md`, `docs/AUDIT-KETIGA-2027-01.md` | dokumentasi arsitektur aktual + daftar masalah berprioritas (ditulis **sebelum** patch) |

## 4. Perubahan arsitektur
- Jalur Cloud kini punya **2 jalur pembaruan**: push realtime (WS, event-only) + pull inkremental (debounce 5 dtk setelah event; periodik 60 s/5 mnt tetap). Jalur LAN tidak diubah (sudah WS broadcast).
- Presence & deteksi "data berubah" dipisah dari data itu sendiri: event hanya penanda, data tetap lewat pull (aman dari kehilangan event & duplikat).
- Lapisan HTTP kini tahan 401 mendadak (refresh sekali → ulang).

## 5. Migrasi database
- 1 migration Supabase (additive, tanpa hapus data): policy + tabel + publication. **Tidak ada reset/hapus data produksi.** SQLite: tidak perlu migrasi baru (index sync_queue sudah ada di v5/v6).

## 6. Hasil pengujian
- CI Verify `f063c81` run 53020584768 **SUCCESS**: Rust `cargo test` (termasuk 5 test realtime baru + test klasifikasi + test discard/tombstone), `clippy -D warnings`, `cargo fmt`, frontend `tsc`/`eslint`/`check-rules`/`vitest 23/23`/`vite build`, demo backup.
- Verifikasi DB langsung: policy/publication/RLS terpasang ✓.
- Uji perangkat yang **wajib dilakukan pengguna** (tak bisa dijalankan di CI): 1 Host+1 Client LAN; banyak Client; edit bersamaan; Host/Client putus-nyambung; realtime reconnect (matikan-pasang internet); token kedaluwarsa; antrean menumpuk; backup-restore. Panduan: buka modal **Status Jaringan Lokal** → panel Diagnostik untuk melihat realtime tersambung & perangkat online.

## 7. Risiko & pekerjaan tersisa
1. Realtime butuh verifikasi lapangan pertama (protokol phoenix ditulis manual; jika WS gagal, aplikasi tetap berjalan penuh via polling — no-regression by design).
2. Postgres Changes tidak menjamin event terkirim (disconnect) → sudah ditutup oleh reconciliation periodik + sinkron-ulang saat pulih.
3. `sync_pulse` baris perangkat lama tidak dibersihkan otomatis (online dihitung dari waktu; dampak minimal).
4. Rekomendasi lanjutan (belum dikerjakan, tak menghalangi produksi): private channel + authorization endpoint bila ingin menyembunyikan struktur event dari anon; edge function untuk notifikasi push; pembersihan `sync_pulse` otomatis via RPC.
5. Token GitHub `ghp_ubtQ…` masih belum di-revoke (catatan lama).

## 8. Cara menjalankan & build
- Frontend dev: `npm run dev` (repo `medicalpro`). Desktop: `npm run tauri dev`. APK: dispatch workflow `build.yml` (jangan build tanpa perintah user).
- Verify CI: dispatch `verify.yml`. Migrasi DB: connector Supabase `create_migration` (additive-only).
- Semua fitur (#13) utuh: sekolah/siswa/kelas, kunjungan & istirahat, relawan/jaga/swap/sanksi/sertifikat, checklist & P3K, inventaris/stok/FEFO/kedaluwarsa, kas & RAB & belanja, laporan & export, surat & WA draft, UKS Desk, lisensi, QR pairing, backup-restore — tidak ada yang dihapus/disederhanakan.

**Standar keberhasilan**: Host–Client stabil (WS + offline queue), sinkron Cloud aman (outbox idempoten + FK auto-recovery), realtime antarperangkat (WS + polling pengaman), DB konsisten (RLS penuh + tombstone berfungsi), keamanan per hak akses (RLS per sekolah, tanpa service key di klien), backup/restore terverifikasi integritas.
