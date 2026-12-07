CREATE TABLE IF NOT EXISTS gym_vote_finals_v1 (
  vote_id TEXT PRIMARY KEY,
  canonical_place TEXT NOT NULL,
  finalized_by TEXT NOT NULL,
  finalized_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gym_vote_finals_place
ON gym_vote_finals_v1(canonical_place);
