-- Migrasi v6: backoff pengiriman antrean Cloud.
--
-- Sebelumnya `sync_queue` hanya punya `status` + `attempts`, sehingga baris yang
-- gagal terus terambil ulang pada setiap putaran `loop {}` (spam request + egress).
-- Dengan `next_retry_at` baris yang sedang menunggu jeda tidak diambil lagi, dan
-- baris berstatus FAILED tidak pernah ikut terambil (lihat `cloud::sync::take`).

ALTER TABLE sync_queue ADD COLUMN next_retry_at TEXT;

-- Dipakai `take()`: cari antrean PENDING yang jedanya sudah lewat.
CREATE INDEX IF NOT EXISTS idx_sync_queue_pending ON sync_queue(status, next_retry_at, id);
