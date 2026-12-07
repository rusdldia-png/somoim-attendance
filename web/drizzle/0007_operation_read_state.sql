CREATE TABLE IF NOT EXISTS operator_audit_log_states (
  log_id TEXT PRIMARY KEY,
  review_status TEXT NOT NULL DEFAULT 'new' CHECK(review_status IN ('new','checked','read')),
  deleted INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_operator_audit_log_states_deleted
ON operator_audit_log_states(deleted, review_status);
