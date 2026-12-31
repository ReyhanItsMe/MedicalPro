# ARSITEKTUR MedicalPro (aktual per v1.20.3+audit ketiga, 1 Jan 2027)

## 1. Offline LAN (tanpa internet)
- **Host** = sumber kebenaran; database **SQLite** lokal (WAL, busy_timeout 5 dtk, foreign_keys ON) dijalankan oleh server lokal Tauri (port 4127 default).
- **Client** terhubung via `ws://ip:port/api/ws` — satu jalur untuk: panggilan perintah (IPC remote) **dan** event realtime (`{"type":"changed"}` broadcast).
- Banyak Client bersamaan: Host membaca/menulis SQLite serial; WAL + busy_timeout mencegah bentrok tulis.
- Client terputus: setiap operasi tulis dicatat ke **`offline_queue`** lokal → saat koneksi pulih (`flush` berurutan, penolakan aturan → FAILED agar bisa ditinjau). Event `changed` hilang saat putus ditoleransi karena Client me-refresh per halaman saat `rev` naik + reconnect (`End::Lost` → retry).
- QR Pairing lokal: `ip:port@username` (scan), password sekolah disahkan HMAC; mode LAN/Hotspot/WiFi Router.

## 2. Cloud (Supabase PostgreSQL)
- Supabase = pusat data Cloud; 26 tabel cermin + tabel bantu (`devices`, `cloud_pair_tokens`, `cloud_deleted`, `cloud_restores`, `school_settings`, `sync_pulse`, `cloud_conflicts`, `processed_requests`, `sync_state`).
- Akses REST (PostgREST) dari Rust dengan JWT perangkat; **anon/publishable key** di kode, **service key TIDAK pernah ada di klien**.
- Semua tabel RLS per sekolah (`is_school_member/is_school_admin`).
- **Realtime**: WS phoenix ke `wss://<ref>.supabase.co/realtime/v1/websocket` (tokio-tungstenite + rustls). Langganan `postgres_changes` pada **`sync_pulse`** (filter `school_id`); RLS menjamin perangkat hanya menerima event sekolahnya. Event = penanda "ada perubahan" → **tarik inkremental segera** (debounce 5 dtk, event sendiri diabaikan). Heartbeat 25 dtk, reconnect backoff 3→60 dtk, sinkron-ulang penuh saat pulih. **Polling 60 dtk (push) / 5 mnt (pull) tetap berjalan** sebagai jaring pengaman bila WS gagal.
- **Presence**: 1 baris `sync_pulse` per perangkat (upsert tiap 60 dtk + segera setelah data terkirim); online = denyut ≤ 2 mnt.

## 3. Sync Engine (Outbox Pattern)
1. Mutasi lokal & entri `sync_queue` **satu transaksi atomik** (outbox).
2. `request_id` UNIQUE → idempotensi (pengiriman ulang tidak menduplikasi; server catat di `processed_requests`).
3. Baris gagal tetap di antrean (`FAILED`, `MAX_ATTEMPTS=5`) + tombol Coba Lagi/Hapus per baris.
4. Backoff eksponensial 15 s→900 s (`next_retry_at`).
5. Parent sebelum child: UUID induk via `ensure_cloud_id`; induk belum ada → `mark_retry("menunggu data induk terkirim")`; FK 23503 → **`pulihkan_induk` otomatis** (dorong induk dari lokal, ulang batch).
6. Status antrean terpantau: `cloud.queue_list` (label baris, status, galat berkategori) + `cloud.diag`.
7. Sukses → `SENT` → dibersihkan (`prune`); tidak dikirim ulang tanpa alasan.
8. Penghapusan: `enqueue_delete` SEBELUM delete (UUID disimpan di payload) → tombstone `cloud_deleted` (trigger SECURITY DEFINER) → tarik berhalaman → hapus cermin + buang antrean mati. "Hapus" di baris antrean gagal **tidak menghapus data yang sudah terkirim**.
9. UUID Cloud di kolom `cloud_id` lokal (mapping rowid↔UUID); kolom relasi lokal rowid, di Cloud UUID (peta `RELASI`).
10. Restore cloud ber-status eksplisit (`cloud_restores`: PENDING/DONE) + prompt buka-ulang di client; restore lokal: `PRAGMA integrity_check` sebelum swap + cek nama sekolah.

## 4. Konflik
- Deteksi unik lintas perangkat (kelas/QR sama, nama sama) → `cloud_conflicts` (50 terakhir) untuk ditinjau — **tidak ada perubahan yang dibuang tanpa jejak**.
- Timestamp server (header `Date`) menormalkan `updated_at` → jam HP yang mundur tidak membuat perubahan terlewat (latest-change-wins pada kolom cermin).
- Kursor tarik per tabel per server (`cloud_last_pull:<table>`), tombstone ber-kursor sendiri.

## 5. Perpindahan Mode
- Masuk Cloud (claim) = **wipe lokal + tarik penuh** ("cloud mengirim ke device"); perangkat LAN→Host tetap sumber kebenaran; catch-up unggah massal **hanya Host**. Antrean antar mode dibersihkan dengan aman pada pemindahan kepemilikan yang disengaja (onboarding), tidak pernah menghapus data pada perubahan kecil.

## 6. Keamanan
- RLS 26+ tabel per sekolah; policy `cloud_deleted` & `sync_pulse` (audit ketiga).
- Token di `cloud.json` (bukan DB); refresh proaktif ≤60 s + **retry-401 sekali**.
- Perangkat dicabut (`devices.is_revoked`) → guard tulis `cloud_guard_write` SECURITY DEFINER menolak + lisensi client dicabut otomatis (`enforce_cloud_state`).
- QR cloud token 24 jam + rotasi; rate limit login admin; foto di Storage dengan path per sekolah.

## 7. Diagnostik
`cloud.diag` satu payload: state realtime + event terakhir, tarik terakhir, antrean menunggu/gagal (+3 sampel galat berkategori `[Jaringan|Autentikasi|Izin RLS|Konflik unik|Ketergantungan data|Validasi|Database]`), konflik belum ditinjau, perangkat online. Tampil di modal **Status Jaringan Lokal**.

## 8. Build
- Prasyarat: Node 20+, Rust stable (CI ≥1.88), Android SDK/NDK (untuk APK).
- `npm ci` → `npm run build` (frontend) → APK: workflow `build.yml` (dispatch) → artifact `MedicalPro-universal-apk`.
- Verify CI: `cargo test + clippy -D warnings + fmt`, `tsc + eslint + check-rules + vitest + vite build`, demo backup.
- Migrasi Supabase: lewat connector `create_migration` (jangan pernah reset DB produksi).
