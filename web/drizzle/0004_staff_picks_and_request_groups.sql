ALTER TABLE change_requests ADD COLUMN request_group_id TEXT;
CREATE INDEX IF NOT EXISTS idx_change_requests_group ON change_requests(request_group_id, created_at);

CREATE TABLE IF NOT EXISTS gym_vote_staff_picks_v4 (
  vote_id TEXT NOT NULL,
  staff_key TEXT NOT NULL,
  staff_name TEXT NOT NULL,
  canonical_place TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(vote_id, staff_key)
);
CREATE INDEX IF NOT EXISTS idx_gym_vote_staff_picks_vote ON gym_vote_staff_picks_v4(vote_id, canonical_place);
