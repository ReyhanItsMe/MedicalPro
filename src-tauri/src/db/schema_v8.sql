-- Migrasi v8: penanda konflik antar perangkat.
--
-- Bila dua perangkat mengubah baris yang sama, Server Pusat menyimpan versi yang
-- paling akhir (perubahan terakhir menang). Tanpa catatan, pengguna tidak pernah
-- tahu perubahannya tertimpa perangkat lain. Tabel ini menyimpan satu baris per
-- kejadian, lalu halaman Setelan menampilkan pemberitahuan berbahasa awam.
--
-- `row_id` adalah nomor baris lokal perangkat ini (bukan UUID Cloud), `local_at`
-- waktu versi lokal yang tertimpa, `server_at` waktu versi yang menang.

CREATE TABLE IF NOT EXISTS cloud_conflicts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tabel TEXT NOT NULL,
  row_id INTEGER NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  local_at TEXT,
  server_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (tabel, row_id)
);

CREATE INDEX IF NOT EXISTS idx_cloud_conflicts_created ON cloud_conflicts(created_at DESC);
