CREATE TABLE IF NOT EXISTS change_requests (
  id TEXT PRIMARY KEY,
  requester_key TEXT NOT NULL,
  requester_name TEXT NOT NULL,
  request_type TEXT NOT NULL CHECK (request_type IN ('attendance', 'exception')),
  member_id TEXT NOT NULL,
  event_id TEXT,
  current_value TEXT,
  requested_value TEXT,
  reason TEXT NOT NULL,
  start_date TEXT,
  end_date TEXT,
  memo TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'rejected', 'conflict')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_change_requests_requester_created
ON change_requests(requester_key, created_at DESC);
