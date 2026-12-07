CREATE TABLE IF NOT EXISTS gym_vote_options (
  option_id TEXT PRIMARY KEY,
  vote_week TEXT NOT NULL,
  gym_name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  sheet_sync_status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS gym_votes (
  vote_id TEXT PRIMARY KEY,
  vote_week TEXT NOT NULL,
  option_id TEXT NOT NULL,
  voted_at TEXT NOT NULL,
  sheet_sync_status TEXT NOT NULL DEFAULT 'pending'
);

CREATE TABLE IF NOT EXISTS gym_vote_sync_state (
  singleton_id INTEGER PRIMARY KEY CHECK(singleton_id=1),
  need_full_vote_rewrite INTEGER NOT NULL DEFAULT 0
);

INSERT OR IGNORE INTO gym_vote_sync_state(singleton_id, need_full_vote_rewrite)
VALUES(1, 0);

CREATE INDEX IF NOT EXISTS idx_gym_vote_options_week
ON gym_vote_options(vote_week, active, sort_order);

CREATE INDEX IF NOT EXISTS idx_gym_votes_week_option
ON gym_votes(vote_week, option_id, voted_at);
