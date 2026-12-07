CREATE TABLE IF NOT EXISTS gym_vote_sessions_v3 (
  vote_id TEXT PRIMARY KEY,
  meeting_date TEXT NOT NULL,
  meeting_day TEXT NOT NULL CHECK(meeting_day IN ('WED','SAT')),
  week_type TEXT NOT NULL CHECK(week_type IN ('this','next','past')),
  status TEXT NOT NULL DEFAULT 'open',
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS gym_vote_recommendations_v3 (
  vote_id TEXT NOT NULL,
  canonical_place TEXT NOT NULL,
  display_name TEXT NOT NULL,
  recommended_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY(vote_id, canonical_place)
);

CREATE TABLE IF NOT EXISTS anonymous_suggestions (
  suggestion_id TEXT PRIMARY KEY,
  content TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new',
  hidden INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS operator_audit_logs (
  log_id TEXT PRIMARY KEY,
  action_at TEXT NOT NULL,
  operator_name TEXT NOT NULL,
  action_type TEXT NOT NULL,
  target TEXT,
  before_value TEXT,
  after_value TEXT,
  request_content TEXT,
  status TEXT NOT NULL
);
