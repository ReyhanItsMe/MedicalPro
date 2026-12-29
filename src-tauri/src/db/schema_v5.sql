-- Migrasi v5: antrean sinkronisasi Cloud (idempoten per request_id) + index performa.
--
-- sync_queue menyimpan perubahan lokal Host yang belum terkirim ke Supabase.
-- `request_id` unik membuat pengiriman ulang tidak pernah menghasilkan baris ganda.
-- Tabel ini TIDAK pernah dikirim ke Cloud (hanya ada di SQLite perangkat Host).

CREATE TABLE IF NOT EXISTS sync_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id TEXT NOT NULL UNIQUE,
  table_name TEXT NOT NULL,
  local_id INTEGER,
  op TEXT NOT NULL DEFAULT 'UPSERT' CHECK (op IN ('UPSERT','DELETE')),
  payload TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','SENT','FAILED')),
  attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TEXT NOT NULL,
  sent_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_sync_queue_status ON sync_queue(status, id);

-- Foto yang sudah diunggah ke Supabase Storage (<school_id>/...). Cache lokal tetap
-- dipakai untuk menampilkan foto, jadi unggahan hanya sekali per file.
CREATE TABLE IF NOT EXISTS photo_sync (
  name TEXT PRIMARY KEY,
  bytes INTEGER NOT NULL DEFAULT 0,
  uploaded_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sync_queue_row ON sync_queue(table_name, local_id);

-- Index performa untuk query layar utama (kunjungan, siswa, relawan, obat, sanksi).
CREATE INDEX IF NOT EXISTS idx_treatments_status_checkin ON treatments(status, check_in_at DESC);
CREATE INDEX IF NOT EXISTS idx_patients_class_active_name ON patients(class_id, is_deleted, full_name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_volunteers_patient_active ON volunteers(patient_id, is_active);
CREATE INDEX IF NOT EXISTS idx_titems_item_treatment ON treatment_items(item_id, treatment_id);
CREATE INDEX IF NOT EXISTS idx_sanction_open ON sanction_logs(resolved, archived, created_at);
