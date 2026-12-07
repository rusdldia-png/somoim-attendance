-- 빈 크루 시작용 스키마 (회원·출석 데이터 없음). init_db.cjs가 첫 실행 때 적용합니다.
CREATE TABLE collections (
      collection_id TEXT PRIMARY KEY,
      collected_at TEXT NOT NULL,
      source_url TEXT NOT NULL,
      raw_directory TEXT NOT NULL,
      event_count INTEGER NOT NULL,
      result_status TEXT NOT NULL
    , schedule_coverage_json TEXT);
CREATE TABLE event_profiles (
      event_id TEXT NOT NULL,
      source_type TEXT NOT NULL,
      image_url TEXT NOT NULL,
      profile_image_id TEXT,
      image_family_key TEXT NOT NULL,
      participant_order INTEGER NOT NULL,
      is_current INTEGER NOT NULL DEFAULT 1,
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      PRIMARY KEY (event_id, source_type, image_url),
      FOREIGN KEY (event_id) REFERENCES events(event_id)
    );
CREATE TABLE event_snapshots (
      snapshot_id TEXT PRIMARY KEY,
      collection_id TEXT NOT NULL,
      event_id TEXT NOT NULL,
      captured_at TEXT NOT NULL,
      applicant_count INTEGER,
      visible_profile_count INTEGER NOT NULL,
      collection_status TEXT NOT NULL,
      profile_keys_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      UNIQUE(collection_id, event_id),
      FOREIGN KEY (collection_id) REFERENCES collections(collection_id),
      FOREIGN KEY (event_id) REFERENCES events(event_id)
    );
CREATE TABLE events (
      event_id TEXT PRIMARY KEY,
      group_page_id TEXT NOT NULL,
      event_date TEXT NOT NULL,
      event_time TEXT NOT NULL,
      title TEXT NOT NULL,
      place TEXT,
      applicant_count INTEGER,
      visible_profile_count INTEGER NOT NULL,
      status TEXT NOT NULL,
      cover_image_url TEXT,
      first_seen_at TEXT NOT NULL,
      last_collected_at TEXT NOT NULL,
      latest_collection_id TEXT NOT NULL
    , is_current INTEGER NOT NULL DEFAULT 1);
CREATE TABLE logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      logged_at TEXT NOT NULL,
      level TEXT NOT NULL,
      code TEXT NOT NULL,
      message TEXT NOT NULL,
      event_id TEXT,
      details_json TEXT
    );
CREATE TABLE screenshot_imports (
      screenshot_import_id TEXT PRIMARY KEY,
      event_id TEXT,
      original_path TEXT NOT NULL,
      file_sha256 TEXT NOT NULL UNIQUE,
      imported_at TEXT NOT NULL,
      analysis_status TEXT NOT NULL,
      notes TEXT,
      FOREIGN KEY (event_id) REFERENCES events(event_id)
    );
CREATE TABLE screenshot_profiles (
      screenshot_profile_id TEXT PRIMARY KEY,
      screenshot_import_id TEXT NOT NULL,
      event_id TEXT,
      participant_order INTEGER,
      crop_path TEXT,
      extracted_name TEXT,
      profile_image_id TEXT,
      image_family_key TEXT,
      perceptual_hash TEXT,
      review_status TEXT NOT NULL DEFAULT 'needs_user_review',
      matched_web_image_url TEXT,
      extraction_region_json TEXT,
      FOREIGN KEY (screenshot_import_id) REFERENCES screenshot_imports(screenshot_import_id),
      FOREIGN KEY (event_id) REFERENCES events(event_id)
    );
CREATE INDEX idx_event_snapshots_event_time ON event_snapshots(event_id,captured_at DESC);
DELETE FROM "sqlite_sequence";
