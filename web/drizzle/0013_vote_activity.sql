CREATE TABLE IF NOT EXISTS gym_vote_activity_v1 (
  submission_group_id TEXT PRIMARY KEY,
  vote_id TEXT NOT NULL,
  network_tag TEXT,
  actor_tag TEXT NOT NULL,
  submitted_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_gym_vote_activity_slot_time
ON gym_vote_activity_v1(vote_id, submitted_at);
CREATE INDEX IF NOT EXISTS idx_gym_vote_activity_retention
ON gym_vote_activity_v1(submitted_at);
