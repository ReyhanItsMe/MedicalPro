-- v13 (audit kedua #4): treatment_handlers ikut disinkronkan ke Cloud.
-- Tabel lama berkunci komposit tanpa kolom `id` — dibangun ulang agar punya
-- kolom id tunggal + cloud_id + local_id seperti tabel cermin lainnya.
ALTER TABLE treatment_handlers RENAME TO treatment_handlers_lama;
CREATE TABLE treatment_handlers (
  id INTEGER PRIMARY KEY,
  treatment_id INTEGER NOT NULL REFERENCES treatments(id) ON DELETE CASCADE,
  volunteer_id INTEGER NOT NULL REFERENCES volunteers(id) ON DELETE CASCADE,
  cloud_id TEXT,
  local_id INTEGER,
  UNIQUE (treatment_id, volunteer_id)
);
INSERT INTO treatment_handlers (id, treatment_id, volunteer_id, local_id)
  SELECT rowid, treatment_id, volunteer_id, rowid FROM treatment_handlers_lama;
DROP TABLE treatment_handlers_lama;
CREATE INDEX idx_thandlers_vol ON treatment_handlers(volunteer_id);
CREATE INDEX idx_thandlers_treatment ON treatment_handlers(treatment_id);
