-- Additive authentication metadata only. Member and attendance records are untouched.
CREATE TABLE IF NOT EXISTS staff_session_revocations (
  token_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER NOT NULL
);
