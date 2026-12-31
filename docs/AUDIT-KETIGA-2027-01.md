# AUDIT KETIGA — Koneksi, Sinkron, Realtime, Database, Keamanan
## MedicalPro v1.20.3 · 1 Jan 2027 · (Audit sebelum perubahan kode)

## A. YANG SUDAH BAIK (tidak dibangun ulang — terverifikasi di kode)

| Area | Bukti |
|---|---|
| SQLite concurency | WAL + busy_timeout 5 dtk + foreign_keys ON (`db/mod.rs:47-50`) |
| Outbox Pattern | `sync_queue` + `request_id` UNIQUE (idempotensi), `MAX_ATTEMPTS=5`, backoff eksponensial 15 s→900 s (`sync.rs:30-34`), baris gagal tersimpan, status terpantau (`cloud.queue_list`) |
| Operasi atomik | outbox ditulis di transaksi yang sama dengan mutasi lokal (`record_cloud_change`) → tidak ada antrean hilang |
| Parent sebelum child | konversi rowid→UUID via `ensure_cloud_id` + `mark_retry("menunggu data induk")` + (baru, sesi 31 Des) `pulihkan_induk` otomatis saat FK 23503 |
| Tombstone | `cloud_deleted` + trigger AFTER DELETE SECURITY DEFINER di 26 tabel, pull berhalaman, retensi 7 hari |
| Konflik | `catat_konflik` → `cloud_conflicts` (50 terakhir, ada tampilan `cloud.conflicts`) |
| Pull inkremental | kursor `cloud_last_pull:<table>` per tabel + berhalaman 1000 |
| Realtime LAN | Host broadcast `changed` via WS lokal → Client langsung refresh (`network/server.rs:176`, `client.rs:294-334`, ping 25 s, reconnect `End::Lost`) |
| Token & sesi | refresh proaktif ≤60 s, mutex anti-double-refresh, `sesi_berakhir` → forget; token di `cloud.json` bukan DB |
| Backup | `PRAGMA integrity_check` sebelum swap (`backup/mod.rs:124`), cek nama sekolah, foto ikut arsip |
| Index sync_queue | `idx_sync_queue_status`, `idx_sync_queue_row`, `idx_sync_queue_pending` (v5/v6) |
| Kode lisensi/admin | tabel attempts + rate limit (audit kedua) |
| Versi & RLS | 44/44 tabel publik RLS ON; policy pola `is_school_member/is_school_admin` |

## B. MASALAH DITEMUKAN (urut prioritas; semuanya diverifikasi ke kode/DB sebelum patch)

| # | Prioritas | Masalah | Penyebab akar | Lokasi | Perbaikan |
|---|---|---|---|---|---|
| 1 | **KRITIS** | Penghapusan di Host TIDAK PERNAH sampai ke Client Cloud: tarikan tombstone selalu 0 baris | `cloud_deleted` RLS **ON tanpa satu policy pun** → SELECT oleh user authenticated selalu kosong (trigger tulis lolos karena SECURITY DEFINER, baca tidak) | Supabase `cloud_deleted` | Migration: policy SELECT `cloud_deleted_baca` (`is_school_member`) |
| 2 | TINGGI | Pembaruan data Cloud lambat (Client Cloud menunggu polling 5 menit; polling = satu-satunya jalur untuk Cloud) | Belum ada Supabase Realtime sama sekali | baru | **Realtime**: tabel `sync_pulse` (1 baris/per perangkat) + publication supabase_realtime + klien WS phoenix (tokio-tungstenite, dep sudah ada) → event = "data berubah" → tarik segera (debounce 5 s). Reconnect + resubscribe + reconciliation periodik tetap jalan. Polling 60 s/5 mnt tetap ada sebagai jaring pengaman |
| 3 | TINGGI | 401 di tengah permintaan (revoke perangkat, token ditolak mendadak) langsung gagal tanpa mencoba refresh | `token()` hanya refresh proaktif; `send_h` tidak retry pasca-refresh | `cloud/mod.rs` send_h | 401 → force refresh sekali → ulang permintaan (sekali saja) |
| 4 | SEDANG | Error antrean tidak terklasifikasi (user hanya lihat teks mentah/"Coba lagi") | `mark_failed` simpan teks mentah | `sync.rs` | Klasifikasi: [Jaringan] [Autentikasi] [Ketergantungan data] [Izin RLS] [Konflik unik] [Validasi] [Database] + pesan asli utuh |
| 5 | SEDANG | Tidak ada kehadiran perangkat online di Cloud + diagnostik terpecah di beberapa tempat | belum ada | baru | `sync_pulse` = presence (last_seen ≤2 mnt = online) + command `cloud.diag` satu payload (realtime, tarik terakhir, antrean menunggu/gagal, konflik, perangkat online, sampel galat) + panel Diagnostik di UI |
| 6 | RENDAH | Pulse baris tak pernah dibersihkan | — | sync_pulse | perangkat lama dibiarkan (online dihitung dari waktu); hapus massal tak perlu |
| 7 | INFO | Restore cloud sudah ber-status eksplisit (PENDING/DONE) + restart prompt; integrity_check backup lokal ada | — | — | Cukup didokumentasikan |

Standar sukses dipetakan: fitur #13 tidak disentuh; Android/Windows/Linux tetap (rustls, tanpa OpenSSL); tidak ada reset DB / hapus data.
