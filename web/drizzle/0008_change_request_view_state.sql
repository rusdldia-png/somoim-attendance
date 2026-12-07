CREATE TABLE IF NOT EXISTS change_request_view_states (
  request_id TEXT PRIMARY KEY,
  hidden INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_change_request_view_states_hidden
ON change_request_view_states(hidden);
