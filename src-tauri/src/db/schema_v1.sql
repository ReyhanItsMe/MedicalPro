CREATE TABLE school_account (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  school_name TEXT NOT NULL,
  school_level TEXT NOT NULL CHECK (school_level IN ('SD','SMP','SMA','SMK','KULIAH')),
  username TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  academic_year TEXT NOT NULL,
  advisor_name TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE classes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  grade TEXT,
  is_active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE inventory_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  unit TEXT NOT NULL,
  conversion_note TEXT,
  unit_price INTEGER NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  min_stock INTEGER NOT NULL DEFAULT 0 CHECK (min_stock >= 0),
  photo_path TEXT,
  notes TEXT,
  is_deleted INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
CREATE TABLE inventory_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL REFERENCES inventory_items(id),
  batch_code TEXT,
  qty_remaining INTEGER NOT NULL CHECK (qty_remaining >= 0),
  expired_date TEXT,
  received_at TEXT NOT NULL
);
CREATE INDEX idx_batches_fefo ON inventory_batches(item_id, expired_date);
CREATE TABLE stock_mutations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL REFERENCES inventory_items(id),
  batch_id INTEGER REFERENCES inventory_batches(id),
  type TEXT NOT NULL CHECK (type IN ('IN','OUT','ADJUST','RAB','DISPOSE')),
  qty INTEGER NOT NULL,
  ref_id INTEGER,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_mutations_item ON stock_mutations(item_id, id);
CREATE INDEX idx_mutations_date ON stock_mutations(created_at);
CREATE TABLE patients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  qr_code TEXT UNIQUE,
  full_name TEXT NOT NULL,
  class_id INTEGER NOT NULL REFERENCES classes(id),
  allergies TEXT,
  emergency_contact TEXT,
  is_deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_patients_name ON patients(full_name COLLATE NOCASE);
CREATE TABLE treatments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER NOT NULL REFERENCES patients(id),
  complaint TEXT NOT NULL,
  action_note TEXT,
  check_in_at TEXT NOT NULL,
  check_out_at TEXT,
  duration_minutes INTEGER,
  status TEXT NOT NULL CHECK (status IN ('RESTING','DONE')),
  created_by_device TEXT NOT NULL
);
CREATE INDEX idx_treatments_checkin ON treatments(check_in_at);
CREATE INDEX idx_treatments_patient ON treatments(patient_id);
CREATE INDEX idx_treatments_status ON treatments(status);
CREATE TABLE treatment_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  treatment_id INTEGER NOT NULL REFERENCES treatments(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES inventory_items(id),
  qty_used INTEGER NOT NULL CHECK (qty_used > 0)
);
CREATE INDEX idx_titems_treatment ON treatment_items(treatment_id);
CREATE TABLE volunteers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER REFERENCES patients(id),
  qr_code TEXT UNIQUE,
  full_name TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE duty_schedules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  volunteer_id INTEGER NOT NULL REFERENCES volunteers(id) ON DELETE CASCADE,
  day_of_week INTEGER NOT NULL CHECK (day_of_week BETWEEN 1 AND 7),
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (volunteer_id, day_of_week)
);
CREATE TABLE duty_attendances (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  volunteer_id INTEGER NOT NULL REFERENCES volunteers(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PRESENT','LATE','EXCUSED','SWAPPED','ABSENT')),
  scanned_at TEXT,
  note TEXT,
  swap_with_id INTEGER REFERENCES volunteers(id),
  is_auto INTEGER NOT NULL DEFAULT 0,
  cleared INTEGER NOT NULL DEFAULT 0,
  UNIQUE (volunteer_id, date)
);
CREATE INDEX idx_attendance_date ON duty_attendances(date);
CREATE TABLE duty_active_days (date TEXT PRIMARY KEY);
CREATE TABLE duty_holidays (date TEXT PRIMARY KEY, note TEXT);
CREATE TABLE sanction_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  volunteer_id INTEGER NOT NULL REFERENCES volunteers(id) ON DELETE CASCADE,
  period_key TEXT NOT NULL,
  absence_count INTEGER NOT NULL,
  level TEXT NOT NULL CHECK (level IN ('LIGHT','MEDIUM','HEAVY')),
  sanction_text TEXT NOT NULL,
  resolved INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_sanctions_vol ON sanction_logs(volunteer_id, period_key);
CREATE TABLE rab_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','APPROVED','REALIZED')),
  total_amount INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  realized_at TEXT
);
CREATE TABLE rab_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rab_id INTEGER NOT NULL REFERENCES rab_plans(id) ON DELETE CASCADE,
  item_id INTEGER REFERENCES inventory_items(id),
  item_name TEXT NOT NULL,
  category TEXT NOT NULL,
  unit TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  unit_price INTEGER NOT NULL CHECK (unit_price >= 0),
  subtotal INTEGER NOT NULL
);
CREATE TABLE cash_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL CHECK (type IN ('INCOME','EXPENSE')),
  category TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  description TEXT,
  date TEXT NOT NULL,
  ref_rab_id INTEGER UNIQUE REFERENCES rab_plans(id)
);
CREATE INDEX idx_cash_date ON cash_transactions(date, id);
CREATE TABLE connected_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_name TEXT NOT NULL,
  ip_address TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  connected_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  is_revoked INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_name TEXT NOT NULL,
  action TEXT NOT NULL,
  target_table TEXT NOT NULL,
  target_id INTEGER,
  summary TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE processed_requests (
  request_id TEXT PRIMARY KEY,
  result TEXT NOT NULL,
  created_at TEXT NOT NULL
);
