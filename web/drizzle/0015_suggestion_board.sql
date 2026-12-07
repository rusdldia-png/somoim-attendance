-- Additive only: existing anonymous suggestions remain private staff archives.
CREATE TABLE IF NOT EXISTS suggestion_board_posts (
  suggestion_id TEXT PRIMARY KEY REFERENCES anonymous_suggestions(suggestion_id),
  public_id TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  visibility TEXT NOT NULL CHECK(visibility IN ('public','private')),
  password_salt TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS suggestion_board_page ON suggestion_board_posts(created_at DESC, public_id DESC);
CREATE INDEX IF NOT EXISTS anonymous_suggestion_state ON anonymous_suggestions(hidden,status,suggestion_id);
CREATE INDEX IF NOT EXISTS anonymous_suggestion_visible ON anonymous_suggestions(created_at DESC) WHERE hidden=0;
CREATE TABLE IF NOT EXISTS suggestion_board_replies (
  reply_id TEXT PRIMARY KEY,
  suggestion_id TEXT NOT NULL REFERENCES anonymous_suggestions(suggestion_id),
  content TEXT NOT NULL,
  operator_id TEXT NOT NULL,
  operator_name TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS suggestion_board_thread ON suggestion_board_replies(suggestion_id, created_at, reply_id);
CREATE TABLE IF NOT EXISTS suggestion_board_attempts (
  bucket TEXT PRIMARY KEY,
  started_at INTEGER NOT NULL,
  request_count INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS suggestion_board_attempt_expiry ON suggestion_board_attempts(started_at);
