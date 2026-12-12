CREATE TABLE IF NOT EXISTS backup_code_rate_limits (
  subject_hash TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  attempts INTEGER NOT NULL CHECK (attempts >= 0),
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_backup_code_rate_window
  ON backup_code_rate_limits (window_start);
