-- Additive only: leave all existing operational tables and records unchanged.
CREATE TABLE IF NOT EXISTS notices (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 100),
  content TEXT NOT NULL CHECK(length(content) BETWEEN 1 AND 5000),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1)
);
CREATE INDEX IF NOT EXISTS notices_page ON notices(created_at DESC,id DESC);
