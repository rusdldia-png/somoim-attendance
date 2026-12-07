CREATE TABLE change_requests_next (
  id TEXT PRIMARY KEY,
  requester_key TEXT NOT NULL,
  requester_name TEXT NOT NULL,
  request_type TEXT NOT NULL,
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
  updated_at TEXT NOT NULL,
  request_group_id TEXT
);

INSERT INTO change_requests_next (
  id, requester_key, requester_name, request_type, member_id, event_id,
  current_value, requested_value, reason, start_date, end_date, memo,
  status, created_at, updated_at, request_group_id
)
SELECT
  id, requester_key, requester_name, request_type, member_id, event_id,
  current_value, requested_value, reason, start_date, end_date, memo,
  status, created_at, updated_at, request_group_id
FROM change_requests;

DROP TABLE change_requests;
ALTER TABLE change_requests_next RENAME TO change_requests;

CREATE INDEX idx_change_requests_requester_created
ON change_requests(requester_key, created_at DESC);
CREATE INDEX idx_change_requests_group
ON change_requests(request_group_id, created_at);
CREATE INDEX idx_change_requests_status_created
ON change_requests(status, created_at DESC);
