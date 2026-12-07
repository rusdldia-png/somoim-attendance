-- New recipient project only: previous staff credentials are not seeded.
CREATE TABLE IF NOT EXISTS staff_accounts (
  member_id TEXT PRIMARY KEY,
  staff_name TEXT NOT NULL UNIQUE,
  pin_salt TEXT NOT NULL,
  pin_hash TEXT NOT NULL,
  pin_iterations INTEGER NOT NULL DEFAULT 100000,
  active INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);
