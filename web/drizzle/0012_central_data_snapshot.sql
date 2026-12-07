CREATE TABLE IF NOT EXISTS central_data_snapshots (
  cache_key TEXT PRIMARY KEY,
  body_json TEXT NOT NULL,
  versions_json TEXT NOT NULL,
  synced_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
