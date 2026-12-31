-- Migrasi v12: fitur UKS baru yang bekerja di semua mode (Host, Client LAN,
-- Client Cloud). Semua tabel baru ikut disinkronkan: berisi `cloud_id` dan
-- dihash ke daftar `sync::TABLES`.
--
-- 1. Surat izin pulang & rujukan (riwayat + sumber PDF).
-- 2. Kabar cepat wali kelas / orang tua via WhatsApp: butuh nomor WA terstruktur
--    di kelas (wali kelas) dan pasien (orang tua/wali).
-- 3. Ceklis harian kesiapan UKS & P3K (satu baris per tanggal, UUID Cloud
--    deterministik per tanggal seperti duty_holidays).
-- 4. Draf belanja dari stok menipis / mendekati kedaluwarsa.
-- Rekap keaktifan relawan dan LPJ dihitung langsung dari tabel lama (tanpa
-- tabel baru); mode layar meja UKS hanya membaca.

ALTER TABLE patients ADD COLUMN wali_phone TEXT NOT NULL DEFAULT '';
ALTER TABLE classes ADD COLUMN homeroom_name TEXT NOT NULL DEFAULT '';
ALTER TABLE classes ADD COLUMN homeroom_phone TEXT NOT NULL DEFAULT '';

CREATE TABLE letters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  treatment_id INTEGER REFERENCES treatments(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('IZIN_PULANG','RUJUKAN')),
  student_name TEXT NOT NULL,
  class_name TEXT NOT NULL DEFAULT '',
  complaint TEXT NOT NULL DEFAULT '',
  action_note TEXT NOT NULL DEFAULT '',
  entered_at TEXT NOT NULL DEFAULT '',
  exited_at TEXT NOT NULL DEFAULT '',
  destination TEXT NOT NULL DEFAULT '',
  officer_name TEXT NOT NULL DEFAULT '',
  advisor_name TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  cloud_id TEXT
);
CREATE INDEX idx_letters_created ON letters(created_at DESC);
CREATE UNIQUE INDEX uq_letters_cloud ON letters(cloud_id) WHERE cloud_id IS NOT NULL;

CREATE TABLE daily_checklists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL UNIQUE,
  items TEXT NOT NULL DEFAULT '{}',
  notes TEXT NOT NULL DEFAULT '',
  checked_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  cloud_id TEXT
);
CREATE UNIQUE INDEX uq_daily_checklists_cloud ON daily_checklists(cloud_id) WHERE cloud_id IS NOT NULL;

CREATE TABLE shopping_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  inventory_item_id INTEGER REFERENCES inventory_items(id) ON DELETE SET NULL,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('low_stock','expiry','manual')),
  name TEXT NOT NULL,
  qty REAL NOT NULL DEFAULT 1 CHECK (qty > 0),
  unit TEXT NOT NULL DEFAULT '',
  est_price INTEGER NOT NULL DEFAULT 0 CHECK (est_price >= 0),
  note TEXT NOT NULL DEFAULT '',
  done INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  cloud_id TEXT
);
CREATE INDEX idx_shopping_created ON shopping_items(created_at DESC);
CREATE UNIQUE INDEX uq_shopping_cloud ON shopping_items(cloud_id) WHERE cloud_id IS NOT NULL;
