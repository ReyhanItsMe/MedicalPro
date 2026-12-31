-- v13 (audit kedua #4): treatment_handlers ikut disinkronkan ke Cloud.
ALTER TABLE treatment_handlers ADD COLUMN cloud_id TEXT;
ALTER TABLE treatment_handlers ADD COLUMN local_id INTEGER;
UPDATE treatment_handlers SET local_id = id WHERE local_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_thandlers_treatment ON treatment_handlers(treatment_id);
