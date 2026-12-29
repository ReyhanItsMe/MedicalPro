# Revisi Mode Cloud — Catatan Implementasi

Dokumen kerja: apa yang sudah jalan, apa yang belum, dan cara memverifikasi.
Arsitektur tetap: **satu pintu IPC `core_invoke`**; Cloud hanya mengganti lapisan jaringan
dan penyimpanan. Tidak ada halaman, menu, atau tab Cloud baru. Menu awal tetap Host & Client.

## 1. Database (Supabase `wzvdlkjeimocececclsy`) — SELESAI & TERUJI

Migrasi `supabase/migrations/009_cermin_lokal_cloud.sql`, dikirim ke project sebagai dua
migration (`cermin_lokal_cloud_bagian1`, `cermin_lokal_cloud_bagian2`).

* Kolom baru `schools`: `school_code`, `status`, `offline_license_id`, `username`, `is_cloud`.
* Tabel baru: `school_account`, `app_settings`, `connected_sessions`, `cloud_licenses`,
  `cloud_pair_tokens`; kolom `devices.role`, `devices.is_supervisor`.
* 26 tabel data diberi `school_id` + trigger `cloud_guard_write` (menolak tulis saat GRACE/EXPIRED).
* RLS di semua tabel; peran: supervisor = `school_members.role='OWNER'`, client = `VOLUNTEER`.
* RPC: `cloud_activate_license`, `cloud_subscription`, `cloud_pair_create`, `cloud_pair_rotate`,
  `cloud_pair_claim`, `cloud_revoke_device`, `cloud_devices`.
* Storage bucket `medicalpro-photos`: batas 1 MB per objek, path `<school_id>/...`.

Hasil uji nyata (akun `zz-cloud…@medicalpro.test`):

| Skenario | Hasil |
| --- | --- |
| Aktivasi lisensi, nama sekolah salah | ditolak 400 |
| Aktivasi dari akun client | ditolak 400 |
| Aktivasi dari akun Owner | 200, 365 hari |
| QR `cloud_pair_create` → `cloud_pair_claim` | 200, client dapat `school_id/role=client` |
| INSERT pasien saat ACTIVE | 201 |
| GRACE (lewat `expires_at` lampau) | `can_write=false`, INSERT 403, **SELECT tetap 200** |
| Perpanjang 30 hari saat GRACE | `expires_at` +30 dari tanggal lama (395 hari) |
| EXPIRED | `can_write=false`, `status=EXPIRED`, `days_left=0` |
| Client `cloud_revoke_device` | 403; supervisor 200 |

## 2. Rust — SELESAI

* `src-tauri/src/cloud/mod.rs` (baru): klien Supabase memakai `reqwest`
  (Auth Bearer + REST + RPC). Sesi disimpan di `cloud.json` (access/refresh token,
  `expires_at`), refresh otomatis; `status()`, `local_state()` (ACTIVE/GRACE/EXPIRED
  untuk mode lokal bila jaringan mati), `sign_up`, `sign_in`, `activate`, `refresh`,
  `pair_create`, `pair_claim`, `devices`, `revoke_device`, `forget`.
* `Cargo.toml`: `reqwest` diberi fitur `rustls` + `__rustls-aws-lc-rs` (wajib; tanpa TLS
  semua panggilan HTTPS gagal).
* `core.rs`: perintah baru lewat `core_invoke` — `cloud.status`, `cloud.login`,
  `cloud.logout`, `cloud.activate`, `cloud.refresh`, `cloud.pair`, `cloud.claim`,
  `cloud.devices`, `cloud.revoke`. Semua aktivasi/QR/pencabutan **hanya Host** (dicek di Rust,
  bukan hanya UI). Status langganan dicache ke `app_settings` (`cloud_subscription`).
* Guard tulis: saat `cloud_state` = GRACE/EXPIRED Host hanya boleh baca + backup/ekspor;
  Client mode Cloud **tidak boleh** menulis saat terputus (tidak ada transaksi offline baru).
* `HOST_ONLY` diperluas: `settings.set`, `notify.save`, `notify.sync` ikut dikunci untuk Client
  (sudah ada: `account.update`, `account.change_password`, `audit.list`, `session.list`, `session.kick`).
* `db/notify.rs`: pengingat otomatis H-7, H-3, masa tenggang, dan berakhir — muncul di
  halaman Notifikasi sekaligus notifikasi native OS (lewat jalur notifikasi yang sudah ada).
* `db/settings.rs`: `network_mode` menerima `CLOUD`.
* `src-tauri/examples/cloudcheck.rs`: skrip uji lapis Rust ↔ Supabase sungguhan
  (`cargo run --no-default-features --example cloudcheck -- <email> <password>`).

## 3. UI — SELESAI (tanpa halaman baru)

* **Profil Sekolah**: kartu `Lisensi Cloud` tepat di bawah form Lisensi Offline.
  Isi: status (aktif/tenggang/berakhir), paket, tanggal mulai & berakhir, sisa hari,
  tombol Perbarui Status & Perpanjang (kode lisensi cloud baru), serta Keluar Akun Cloud.
  Untuk Client kartu ini hanya menampilkan keterangan "hanya Host".
* **Jaringan & Audit**: label `Server Lokal Akun Pusat` → `Server Akun Pusat`;
  opsi mode jaringan kini LAN / Hotspot / WiFi Router / **Cloud**; saat Cloud aktif,
  blok QR Pairing menampilkan **QR Cloud** (`medpro://cloud?t=…`) + tombol Rotasi QR
  dan daftar perangkat sekolah dengan tombol Cabut (force-logout Client).
* **Header**: pill status menampilkan `Cloud`, `Cloud · tenggang`, atau `Cloud · offline`
  mengikuti status lisensi, plus jumlah data menunggu sinkronisasi.
* **Onboarding Client**: hasil pindai QR Cloud dikenali otomatis (`parseCloudPairing`),
  lalu muncul form email + password cloud dan tombol "Gabung lewat Cloud" — alur tetap
  scan QR seperti LAN, tanpa menu baru.

## 4. Pemetaan ID untuk sinkronisasi data (temuan penting)

Tabel cermin di Supabase sudah menyimpan **dua kolom identitas**: `id uuid` (kunci Cloud)
dan `local_id bigint` (kunci SQLite Host), ditambah kolom turunan seperti
`patients.class_local_id`, `treatments.patient_local_id`. Artinya sinkronisasi tulis nanti
memakai upsert dengan kunci `(school_id, local_id)` sehingga data lokal tidak perlu
dibuat ulang dan ID antar perangkat tetap konsisten.

## 5. Belum dikerjakan (lanjutan)

1. **Sinkronisasi tulis data ke Cloud** (inti sisa pekerjaan): tabel `sync_queue` lokal
   ber-`request_id` (schema_v5), pengiriman batch ke `POST /rest/v1/<tabel>` dengan
   `Prefer: resolution=merge-duplicates` + `on_conflict=school_id,local_id`, penanda
   "menunggu sinkronisasi" di header, lalu tarik data Cloud sebelum mengirim antrean
   saat re-otorisasi.
2. **Backup Cloud ke Lokal** (spesifikasi §11): menarik seluruh data `school_id` + foto
   dari Supabase menjadi `.medpro-backup`. Perintah Rust dan tombolnya belum ada.
3. **Unggah foto ke Storage** `<school_id>/…` + kompresi < 1 MB di Rust; saat ini foto masih
   tersimpan lokal seperti mode offline.
4. Bersih-bersih data uji `ZZ CLOUD …`, `ZZ RS UJI …`, `zz-cloud…@medicalpro.test`.

## 6. Verifikasi

```bash
# Frontend
export PATH=/home/user/.node/bin:$PATH
npm run typecheck && npm run lint && npm run build && npm test

# Rust
cd src-tauri
cargo check --no-default-features --all-targets
cargo test  --no-default-features
cargo clippy --no-default-features --all-targets -- -D warnings

# Uji lapis Rust ke Supabase sungguhan
cargo run --no-default-features --example cloudcheck -- akun-uji@domain.test 'Password#123'
```
