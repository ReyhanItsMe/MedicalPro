-- Migrasi v3: rekam medis lanjutan, profil relawan lengkap, relawan penanganan,
-- dan kontak darurat sekolah. Semua penambahan kolom memakai ALTER TABLE agar
-- database lama (dan backup versi 1/2) tetap bisa dipulihkan tanpa kehilangan data.

-- 1. Tanda vital & rujukan pada setiap kunjungan (oksimeter, tensimeter, suhu, napas).
ALTER TABLE treatments ADD COLUMN spo2 INTEGER;
ALTER TABLE treatments ADD COLUMN systolic INTEGER;
ALTER TABLE treatments ADD COLUMN diastolic INTEGER;
ALTER TABLE treatments ADD COLUMN pulse INTEGER;
ALTER TABLE treatments ADD COLUMN temperature REAL;
ALTER TABLE treatments ADD COLUMN respiration INTEGER;
ALTER TABLE treatments ADD COLUMN triage TEXT;
ALTER TABLE treatments ADD COLUMN referral TEXT;
ALTER TABLE treatments ADD COLUMN vitals_note TEXT;

-- 2. Relawan yang menangani kunjungan (bisa lebih dari satu, shift pagi/siang).
CREATE TABLE treatment_handlers (
  treatment_id INTEGER NOT NULL REFERENCES treatments(id) ON DELETE CASCADE,
  volunteer_id INTEGER NOT NULL REFERENCES volunteers(id) ON DELETE CASCADE,
  PRIMARY KEY (treatment_id, volunteer_id)
);
CREATE INDEX idx_thandlers_vol ON treatment_handlers(volunteer_id);

-- 3. Profil relawan lengkap (kontak, foto, jabatan, tingkatan, pembimbing).
ALTER TABLE volunteers ADD COLUMN whatsapp TEXT;
ALTER TABLE volunteers ADD COLUMN photo_path TEXT;
ALTER TABLE volunteers ADD COLUMN role_title TEXT;
ALTER TABLE volunteers ADD COLUMN grade_level TEXT;
ALTER TABLE volunteers ADD COLUMN is_advisor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE volunteers ADD COLUMN advisor_note TEXT;
ALTER TABLE volunteers ADD COLUMN joined_at TEXT;
ALTER TABLE volunteers ADD COLUMN notes TEXT;

-- 4. Kontak darurat sekolah (guru, kepala sekolah, pembimbing, ambulans, dst).
CREATE TABLE emergency_contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  role TEXT,
  channel TEXT NOT NULL CHECK (channel IN ('WA','CALL')),
  phone TEXT NOT NULL,
  note TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_econtacts_order ON emergency_contacts(sort_order, id);

-- 5. Penanda tindak lanjut pasien (mis. "wajib periksa ke dokter").
CREATE TABLE patient_flags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('DOCTOR','OBSERVE','ALLERGY','OTHER')),
  note TEXT,
  created_at TEXT NOT NULL,
  cleared_at TEXT,
  cleared_by TEXT
);
CREATE INDEX idx_pflags_patient ON patient_flags(patient_id, cleared_at);

-- 6. Kalender: hari libur & pengingat (kedaluwarsa obat, cek alat, dst).
CREATE TABLE calendar_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  title TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('HOLIDAY','REMINDER')),
  note TEXT,
  done INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_cevents_date ON calendar_events(date);

-- 7. Notifikasi dalam aplikasi (dipasangkan dengan notifikasi native OS).
CREATE TABLE notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('WARNING','INFO','SUCCESS')),
  title TEXT NOT NULL,
  body TEXT,
  page TEXT,
  read_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_notif_created ON notifications(created_at);
