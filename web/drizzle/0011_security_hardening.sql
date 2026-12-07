ALTER TABLE operator_audit_logs ADD COLUMN operator_id TEXT;

CREATE TABLE IF NOT EXISTS staff_login_security (
  member_id TEXT PRIMARY KEY,
  failed_count INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0,
  last_failed_at TEXT,
  last_success_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_staff_login_security_locked_until
ON staff_login_security(locked_until);
