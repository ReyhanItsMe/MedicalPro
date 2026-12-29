-- Migrasi v4: alat medis (oksigen, oximeter, dsb) dan kunci dedup notifikasi.

CREATE TABLE medical_assets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('OKSIGEN','ALAT','LAIN')),
  qty REAL NOT NULL DEFAULT 0 CHECK (qty >= 0),
  unit TEXT NOT NULL DEFAULT 'unit',
  min_qty REAL NOT NULL DEFAULT 1,
  capacity_note TEXT,
  location TEXT,
  note TEXT,
  last_checked_at TEXT,
  updated_at TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1
);

-- Satu baris notifikasi per kunci per hari, agar tidak menumpuk saat sync berulang.
ALTER TABLE notifications ADD COLUMN dedupe_key TEXT;
CREATE UNIQUE INDEX idx_notif_dedupe ON notifications(dedupe_key) WHERE dedupe_key IS NOT NULL;
