CREATE TABLE IF NOT EXISTS gym_vote_options_v2 (
  option_id TEXT PRIMARY KEY,
  vote_id TEXT NOT NULL,
  week_start TEXT NOT NULL,
  meeting_day TEXT NOT NULL CHECK(meeting_day IN ('WED','SAT')),
  gym_name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  sheet_sync_status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS gym_vote_entries_v2 (
  vote_entry_id TEXT PRIMARY KEY,
  vote_id TEXT NOT NULL,
  option_id TEXT NOT NULL,
  submitted_at TEXT NOT NULL,
  submission_group_id TEXT NOT NULL,
  sheet_sync_status TEXT NOT NULL DEFAULT 'pending',
  UNIQUE(submission_group_id, option_id)
);

CREATE TABLE IF NOT EXISTS gym_vote_sync_v2 (
  singleton_id INTEGER PRIMARY KEY CHECK(singleton_id=1),
  need_full_vote_rewrite INTEGER NOT NULL DEFAULT 0
);

INSERT OR IGNORE INTO gym_vote_sync_v2(singleton_id, need_full_vote_rewrite)
VALUES(1, 0);

CREATE INDEX IF NOT EXISTS idx_gym_vote_options_v2_slot
ON gym_vote_options_v2(week_start, meeting_day, active, sort_order);

CREATE INDEX IF NOT EXISTS idx_gym_vote_entries_v2_vote
ON gym_vote_entries_v2(vote_id, option_id, submitted_at);

CREATE INDEX IF NOT EXISTS idx_gym_vote_entries_v2_group
ON gym_vote_entries_v2(submission_group_id);
