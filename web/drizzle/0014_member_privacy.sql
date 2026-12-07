CREATE TABLE member_privacy (
 member_id TEXT PRIMARY KEY,
 enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
 public_alias TEXT NOT NULL DEFAULT '',
 alias_key TEXT NOT NULL DEFAULT '',
 public_ref TEXT NOT NULL UNIQUE,
 password_salt TEXT NOT NULL DEFAULT '',
 password_hash TEXT NOT NULL DEFAULT '',
 revision TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX member_privacy_alias ON member_privacy(alias_key) WHERE enabled=1;
CREATE TABLE member_privacy_grants (
 session_hash TEXT NOT NULL,
 member_id TEXT NOT NULL,
 revision TEXT NOT NULL,
 expires_at INTEGER NOT NULL,
 PRIMARY KEY(session_hash,member_id)
);
CREATE INDEX member_privacy_grant_expiry ON member_privacy_grants(expires_at);
CREATE TABLE member_privacy_attempts (
 bucket TEXT PRIMARY KEY,
 started_at INTEGER NOT NULL,
 request_count INTEGER NOT NULL
);
