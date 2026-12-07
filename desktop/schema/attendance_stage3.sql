-- 빈 크루 시작용 스키마 (회원·출석 데이터 없음). init_db.cjs가 첫 실행 때 적용합니다.
CREATE TABLE app_settings(setting_key TEXT PRIMARY KEY,setting_value TEXT NOT NULL,updated_at TEXT NOT NULL);
INSERT INTO "app_settings" VALUES('auto_collection_enabled','0','2026-11-12 00:47:11');
INSERT INTO "app_settings" VALUES('auto_collection_interval_minutes','30','2026-11-12 00:47:11');
CREATE TABLE attendance_change_history (
      change_id TEXT PRIMARY KEY, event_id TEXT NOT NULL, local_member_id TEXT NOT NULL,
      previous_status TEXT, new_status TEXT NOT NULL, changed_at TEXT NOT NULL,
      changed_by TEXT NOT NULL DEFAULT 'user', undone_at TEXT
    , source TEXT, previous_manual_override INTEGER, previous_post_final_manual_override INTEGER, change_origin TEXT, change_reason TEXT, capture_batch_id TEXT);
CREATE TABLE attendance_records (
      event_id TEXT NOT NULL, local_member_id TEXT NOT NULL, attendance_status TEXT NOT NULL,
      source TEXT NOT NULL, raw_value TEXT, source_sheet TEXT, source_cell TEXT, imported_at TEXT NOT NULL, manual_override INTEGER NOT NULL DEFAULT 0, previous_status TEXT, modified_at TEXT, post_final_manual_override INTEGER NOT NULL DEFAULT 0, final_capture_batch_id TEXT,
      PRIMARY KEY(event_id, local_member_id, source)
    );
CREATE TABLE background_collection_state(singleton_id INTEGER PRIMARY KEY CHECK(singleton_id=1),running INTEGER NOT NULL DEFAULT 0,last_started_at TEXT,last_completed_at TEXT,last_failed_at TEXT,last_error TEXT,last_result_json TEXT,change_version INTEGER NOT NULL DEFAULT 0,last_change_at TEXT);
INSERT INTO "background_collection_state" VALUES(1,0,NULL,NULL,NULL,NULL,NULL,0,NULL);
CREATE TABLE central_auto_sync_settings(
  singleton_id INTEGER PRIMARY KEY CHECK(singleton_id=1),
  enabled INTEGER NOT NULL DEFAULT 1,
  interval_seconds INTEGER NOT NULL DEFAULT 30,
  updated_at TEXT NOT NULL
);
INSERT INTO "central_auto_sync_settings" VALUES(1,0,3600,'2026-11-12 00:47:11');
CREATE TABLE central_sync_queue(
      entity_type TEXT NOT NULL,
      entity_key TEXT NOT NULL,
      sync_status TEXT NOT NULL DEFAULT 'pending',
      attempt_count INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      queued_at TEXT NOT NULL,
      last_attempt_at TEXT,
      synced_at TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY(entity_type,entity_key)
    );
CREATE TABLE central_sync_state(
      singleton_id INTEGER PRIMARY KEY CHECK(singleton_id=1),
      last_attempt_at TEXT,last_success_at TEXT,last_full_sync_at TEXT,last_error TEXT,
      last_events_count INTEGER NOT NULL DEFAULT 0,
      last_attendance_count INTEGER NOT NULL DEFAULT 0,
      last_exceptions_count INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    , last_duration_ms INTEGER NOT NULL DEFAULT 0, last_batch_count INTEGER NOT NULL DEFAULT 0);
CREATE TABLE event_capture_batches(batch_id TEXT PRIMARY KEY,event_id TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'reviewing',expected_count INTEGER,applicant_count INTEGER,files_json TEXT NOT NULL DEFAULT '[]',analysis_json TEXT NOT NULL DEFAULT '{}',created_at TEXT NOT NULL,updated_at TEXT NOT NULL,finalized_at TEXT,finalized_by TEXT,full_roster_confirmed INTEGER NOT NULL DEFAULT 0,count_verified INTEGER NOT NULL DEFAULT 0);
CREATE TABLE event_capture_participants(capture_participant_id TEXT PRIMARY KEY,batch_id TEXT NOT NULL,event_id TEXT NOT NULL,capture_key TEXT NOT NULL,captured_name TEXT,participant_order INTEGER,local_member_id TEXT,status TEXT NOT NULL,details_json TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(batch_id,capture_key),UNIQUE(batch_id,local_member_id));
CREATE TABLE event_change_history(change_id TEXT PRIMARY KEY,event_id TEXT NOT NULL,previous_json TEXT,new_json TEXT NOT NULL,changed_at TEXT NOT NULL,changed_by TEXT NOT NULL DEFAULT 'user');
CREATE TABLE event_link_candidates (
      candidate_id TEXT PRIMARY KEY, legacy_event_id TEXT NOT NULL, web_event_id TEXT NOT NULL,
      rule TEXT NOT NULL, decision_status TEXT NOT NULL DEFAULT 'pending', UNIQUE(legacy_event_id, web_event_id)
    );
CREATE TABLE events (
      event_id TEXT PRIMARY KEY, event_date TEXT NOT NULL, event_time TEXT, title TEXT, raw_place TEXT,
      canonical_place TEXT, source TEXT NOT NULL, source_key TEXT NOT NULL UNIQUE,
      legacy_sheet TEXT, legacy_column INTEGER, web_event_id TEXT, match_status TEXT NOT NULL DEFAULT 'separate', created_at TEXT NOT NULL
    , manual_override INTEGER NOT NULL DEFAULT 0, modified_at TEXT, notes TEXT, participant_capture_status TEXT NOT NULL DEFAULT 'temporary', final_capture_batch_id TEXT, participant_finalized_at TEXT, applicant_count INTEGER, visible_profile_count INTEGER, collection_status TEXT, web_last_collected_at TEXT, web_first_seen_at TEXT, web_presence_status TEXT NOT NULL DEFAULT 'known', is_deleted INTEGER NOT NULL DEFAULT 0);
CREATE TABLE import_runs (
      run_id TEXT PRIMARY KEY, started_at TEXT NOT NULL, completed_at TEXT, source_excel_path TEXT,
      source_excel_sha256 TEXT, screenshot_count INTEGER, result_status TEXT, summary_json TEXT
    );
CREATE TABLE member_aliases (
      alias_id INTEGER PRIMARY KEY AUTOINCREMENT, local_member_id TEXT NOT NULL, alias TEXT NOT NULL,
      alias_normalized TEXT NOT NULL, alias_type TEXT NOT NULL, source TEXT NOT NULL, created_at TEXT NOT NULL,
      UNIQUE(local_member_id,alias_normalized)
    );
CREATE TABLE member_attendance_exception_history(history_id TEXT PRIMARY KEY,exception_id TEXT NOT NULL,local_member_id TEXT NOT NULL,action_type TEXT NOT NULL,previous_json TEXT,new_json TEXT,changed_at TEXT NOT NULL,changed_by TEXT NOT NULL DEFAULT 'user');
CREATE TABLE member_attendance_exceptions(exception_id TEXT PRIMARY KEY,local_member_id TEXT NOT NULL,reason_code TEXT NOT NULL,reason_text TEXT,start_date TEXT NOT NULL,end_date TEXT,is_active INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,ended_at TEXT, released_on TEXT, release_reason TEXT);
CREATE TABLE member_link_candidates (
      candidate_id TEXT PRIMARY KEY, candidate_type TEXT NOT NULL, legacy_member_id TEXT,
      screenshot_member_id TEXT, legacy_name TEXT, screenshot_name TEXT, rule TEXT NOT NULL,
      confidence TEXT NOT NULL, decision_status TEXT NOT NULL DEFAULT 'pending', decided_at TEXT, notes TEXT,
      UNIQUE(candidate_type, legacy_member_id, screenshot_member_id)
    );
CREATE TABLE member_monthly_status(year_month TEXT NOT NULL,local_member_id TEXT NOT NULL,membership_status TEXT NOT NULL,source_name TEXT,source_sheet TEXT,match_rule TEXT,updated_at TEXT NOT NULL,PRIMARY KEY(year_month,local_member_id));
CREATE TABLE member_profile_change_history(change_id TEXT PRIMARY KEY,local_member_id TEXT NOT NULL,profile_id TEXT,action_type TEXT NOT NULL,previous_json TEXT,new_json TEXT,changed_at TEXT NOT NULL,changed_by TEXT NOT NULL DEFAULT 'user');
CREATE TABLE member_profiles (
      profile_id TEXT PRIMARY KEY, local_member_id TEXT NOT NULL, source TEXT NOT NULL,
      original_filename TEXT NOT NULL, original_sha256 TEXT NOT NULL, profile_path TEXT NOT NULL,
      profile_sha256 TEXT NOT NULL, perceptual_hash TEXT NOT NULL, extraction_region_json TEXT NOT NULL,
      recognition_confidence TEXT NOT NULL, review_status TEXT NOT NULL, created_at TEXT NOT NULL, is_primary INTEGER NOT NULL DEFAULT 0, is_active INTEGER NOT NULL DEFAULT 1, user_protected INTEGER NOT NULL DEFAULT 0, profile_label TEXT, modified_at TEXT,
      UNIQUE(source, original_sha256)
    );
CREATE TABLE member_sources (
      source TEXT NOT NULL, source_key TEXT NOT NULL, local_member_id TEXT NOT NULL,
      source_name TEXT, created_at TEXT NOT NULL, PRIMARY KEY(source, source_key)
    );
CREATE TABLE member_sync_queue(
      member_id TEXT PRIMARY KEY,
      payload_json TEXT NOT NULL,
      sync_status TEXT NOT NULL DEFAULT 'pending',
      reason TEXT,
      attempt_count INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      queued_at TEXT NOT NULL,
      last_attempt_at TEXT,
      synced_at TEXT,
      updated_at TEXT NOT NULL
    );
CREATE TABLE member_sync_state(
      singleton_id INTEGER PRIMARY KEY CHECK(singleton_id=1),
      last_attempt_at TEXT,
      last_success_at TEXT,
      last_full_sync_at TEXT,
      last_error TEXT,
      last_synced_count INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    , last_duration_ms INTEGER NOT NULL DEFAULT 0);
CREATE TABLE members (
      local_member_id TEXT PRIMARY KEY, name TEXT, join_date TEXT, activity_status TEXT NOT NULL DEFAULT 'unknown',
      profile_status TEXT NOT NULL DEFAULT 'not_registered', registration_status TEXT NOT NULL,
      legacy_member INTEGER NOT NULL DEFAULT 0, legacy_connection_status TEXT NOT NULL DEFAULT 'not_connected',
      merged_into TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    , canonical_name TEXT, real_name TEXT, display_name TEXT, birthday_year INTEGER, birthday_month INTEGER, birthday_day INTEGER, notes TEXT, status_reason TEXT, risk_warning_excluded INTEGER NOT NULL DEFAULT 0, risk_exclusion_reason TEXT, first_active_month TEXT, last_active_month TEXT, manual_grace INTEGER NOT NULL DEFAULT 0, phone_number TEXT, is_staff INTEGER NOT NULL DEFAULT 0, staff_name TEXT, staff_pin_salt TEXT, staff_pin_hash TEXT, staff_pin_iterations INTEGER NOT NULL DEFAULT 120000, staff_pin_updated_at TEXT);
CREATE TABLE merge_history (
      merge_id TEXT PRIMARY KEY, created_at TEXT NOT NULL, source_member_id TEXT NOT NULL,
      target_member_id TEXT NOT NULL, backup_path TEXT NOT NULL, snapshot_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'completed', undone_at TEXT
    );
CREATE TABLE monthly_attendance_decisions(year_month TEXT NOT NULL,local_member_id TEXT NOT NULL,decision TEXT NOT NULL,exception_reason TEXT,decision_note TEXT,decided_at TEXT NOT NULL,PRIMARY KEY(year_month,local_member_id));
CREATE TABLE monthly_risk_snapshots (
      year_month TEXT NOT NULL, local_member_id TEXT NOT NULL, attended_count INTEGER NOT NULL,
      result_status TEXT NOT NULL, reason TEXT, finalized_at TEXT NOT NULL,
      PRIMARY KEY(year_month,local_member_id)
    );
CREATE TABLE profile_drive_links(profile_id TEXT PRIMARY KEY,member_id TEXT NOT NULL,profile_sha256 TEXT NOT NULL,drive_file_id TEXT NOT NULL,drive_web_view_link TEXT,active INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE TABLE profile_image_matches(match_id TEXT PRIMARY KEY,event_id TEXT NOT NULL,image_url TEXT NOT NULL,profile_image_id TEXT,local_member_id TEXT,method TEXT NOT NULL,score REAL,phash_distance INTEGER,dhash_distance INTEGER,pixel_correlation REAL,score_margin REAL,decision_status TEXT NOT NULL,details_json TEXT,created_at TEXT NOT NULL,UNIQUE(event_id,image_url));
CREATE TABLE profile_sync_queue(
    profile_id TEXT PRIMARY KEY,member_id TEXT NOT NULL,profile_path TEXT,profile_sha256 TEXT,action TEXT NOT NULL DEFAULT 'upsert',sync_status TEXT NOT NULL DEFAULT 'pending',attempt_count INTEGER NOT NULL DEFAULT 0,last_error TEXT,queued_at TEXT NOT NULL,last_attempt_at TEXT,synced_at TEXT,updated_at TEXT NOT NULL);
CREATE TABLE profile_sync_state(singleton_id INTEGER PRIMARY KEY CHECK(singleton_id=1),drive_folder_id TEXT,drive_folder_link TEXT,last_attempt_at TEXT,last_success_at TEXT,last_full_sync_at TEXT,last_error TEXT,last_uploaded_count INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL, last_duration_ms INTEGER NOT NULL DEFAULT 0, last_batch_count INTEGER NOT NULL DEFAULT 0);
CREATE TABLE review_audit (
      audit_id INTEGER PRIMARY KEY AUTOINCREMENT, action_at TEXT NOT NULL, action_type TEXT NOT NULL,
      target_id TEXT, details_json TEXT
    );
CREATE TABLE review_queue (
      issue_id TEXT PRIMARY KEY, issue_type TEXT NOT NULL, target_id TEXT, event_id TEXT,
      occurred_at TEXT NOT NULL, details_json TEXT, status TEXT NOT NULL DEFAULT 'pending',
      resolution_json TEXT, resolved_at TEXT, UNIQUE(issue_type,target_id,event_id)
    );
CREATE TABLE staff_access_sync_queue(member_id TEXT PRIMARY KEY,sync_status TEXT NOT NULL DEFAULT 'pending',last_error TEXT,queued_at TEXT NOT NULL,synced_at TEXT,updated_at TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0, pin_reset_base_version TEXT, pin_reset_fingerprint TEXT);
CREATE TABLE web_change_request_sync_state(singleton_id INTEGER PRIMARY KEY CHECK(singleton_id=1),last_attempt_at TEXT,last_success_at TEXT,last_error TEXT,updated_at TEXT NOT NULL);
CREATE TABLE web_change_requests_cache(
 id TEXT PRIMARY KEY,request_group_id TEXT,requester_key TEXT,requester_name TEXT,request_type TEXT NOT NULL,member_id TEXT NOT NULL,event_id TEXT,current_value TEXT,requested_value TEXT,reason TEXT,start_date TEXT,end_date TEXT,memo TEXT,status TEXT NOT NULL,created_at TEXT,updated_at TEXT,received_at TEXT NOT NULL,local_processed_at TEXT,local_error TEXT
, staff_verified INTEGER NOT NULL DEFAULT 0);
CREATE TABLE web_event_absences(event_id TEXT NOT NULL,collection_id TEXT NOT NULL,collected_at TEXT NOT NULL,PRIMARY KEY(event_id,collection_id));
CREATE TABLE web_event_snapshots(
        snapshot_id TEXT PRIMARY KEY,
        event_id TEXT NOT NULL,
        web_event_id TEXT NOT NULL,
        captured_at TEXT NOT NULL,
        applicant_count INTEGER,
        visible_profile_count INTEGER NOT NULL,
        collection_status TEXT NOT NULL,
        matched_member_ids_json TEXT NOT NULL DEFAULT '[]',
        unmatched_count INTEGER NOT NULL DEFAULT 0,
        profile_keys_json TEXT NOT NULL DEFAULT '[]',
        is_valid INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        UNIQUE(web_event_id,captured_at)
      );
CREATE TABLE web_new_member_candidates(
  candidate_id TEXT PRIMARY KEY,source_url TEXT NOT NULL,source_name TEXT NOT NULL,image_url TEXT NOT NULL,
  original_path TEXT,preview_path TEXT,original_sha256 TEXT,profile_sha256 TEXT,width INTEGER,height INTEGER,error TEXT,
  first_seen_at TEXT NOT NULL,last_seen_at TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','ignored')),
  local_member_id TEXT,decision_at TEXT,decision_json TEXT);
CREATE TABLE web_new_member_collection_state(singleton_id INTEGER PRIMARY KEY CHECK(singleton_id=1),collected_at TEXT,status TEXT,error TEXT,seen_count INTEGER);
CREATE TABLE web_profile_images(image_url TEXT PRIMARY KEY,profile_image_id TEXT,image_path TEXT,file_sha256 TEXT,width INTEGER,height INTEGER,downloaded_at TEXT,download_status TEXT NOT NULL,error_message TEXT,phash TEXT,dhash TEXT);
CREATE INDEX idx_att_member ON attendance_records(local_member_id);
CREATE INDEX idx_att_event ON attendance_records(event_id);
CREATE INDEX idx_review_status ON review_queue(status,issue_type);
CREATE INDEX idx_change_event_member ON attendance_change_history(event_id,local_member_id);
CREATE INDEX idx_profile_match_event ON profile_image_matches(event_id,decision_status);
CREATE INDEX idx_capture_batch_event ON event_capture_batches(event_id,created_at);
CREATE INDEX idx_capture_participant_batch ON event_capture_participants(batch_id,status);
CREATE INDEX idx_member_attendance_exceptions_period ON member_attendance_exceptions(local_member_id,is_active,start_date,end_date);
CREATE INDEX idx_member_sync_queue_status ON member_sync_queue(sync_status,updated_at);
CREATE INDEX idx_central_sync_queue_status ON central_sync_queue(sync_status,entity_type,updated_at);
CREATE INDEX idx_profile_drive_hash ON profile_drive_links(profile_sha256,active);
CREATE INDEX idx_web_change_requests_pending ON web_change_requests_cache(status,created_at);
CREATE INDEX idx_web_event_snapshots_event_time ON web_event_snapshots(event_id,captured_at DESC);
CREATE INDEX idx_staff_access_sync_status ON staff_access_sync_queue(sync_status,updated_at);
CREATE VIEW effective_attendance_records AS
    SELECT a.* FROM attendance_records a
    WHERE a.rowid=(SELECT x.rowid FROM attendance_records x WHERE x.event_id=a.event_id AND x.local_member_id=a.local_member_id
      ORDER BY COALESCE(x.manual_override,0) DESC,
        COALESCE(x.post_final_manual_override,0) DESC,
        CASE WHEN x.source='final_screenshot' THEN 400 WHEN x.source='manual' THEN 300 WHEN x.source='web_profile_match' THEN 210 WHEN x.source='somoim_web' THEN 200 WHEN x.source LIKE '%image%' OR x.source LIKE '%profile%' THEN 100 ELSE 150 END DESC,
        COALESCE(x.modified_at,x.imported_at) DESC,x.rowid DESC LIMIT 1);
CREATE TRIGGER trg_central_events_insert AFTER INSERT ON events BEGIN
      INSERT INTO central_sync_queue(entity_type,entity_key,sync_status,queued_at,updated_at) VALUES('events',NEW.event_id,'pending',strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      ON CONFLICT(entity_type,entity_key) DO UPDATE SET sync_status='pending',last_error=NULL,queued_at=excluded.queued_at,synced_at=NULL,updated_at=excluded.updated_at;
    END;
CREATE TRIGGER trg_central_events_update AFTER UPDATE ON events BEGIN
      INSERT INTO central_sync_queue(entity_type,entity_key,sync_status,queued_at,updated_at) VALUES('events',NEW.event_id,'pending',strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      ON CONFLICT(entity_type,entity_key) DO UPDATE SET sync_status='pending',last_error=NULL,queued_at=excluded.queued_at,synced_at=NULL,updated_at=excluded.updated_at;
    END;
CREATE TRIGGER trg_central_events_delete AFTER DELETE ON events BEGIN
      INSERT INTO central_sync_queue(entity_type,entity_key,sync_status,queued_at,updated_at) VALUES('events',OLD.event_id,'pending',strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      ON CONFLICT(entity_type,entity_key) DO UPDATE SET sync_status='pending',last_error=NULL,queued_at=excluded.queued_at,synced_at=NULL,updated_at=excluded.updated_at;
    END;
CREATE TRIGGER trg_central_attendance_insert AFTER INSERT ON attendance_records BEGIN
      INSERT INTO central_sync_queue(entity_type,entity_key,sync_status,queued_at,updated_at) VALUES('attendance',NEW.event_id||'|'||NEW.local_member_id,'pending',strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      ON CONFLICT(entity_type,entity_key) DO UPDATE SET sync_status='pending',last_error=NULL,queued_at=excluded.queued_at,synced_at=NULL,updated_at=excluded.updated_at;
    END;
CREATE TRIGGER trg_central_attendance_update AFTER UPDATE ON attendance_records BEGIN
      INSERT INTO central_sync_queue(entity_type,entity_key,sync_status,queued_at,updated_at) VALUES('attendance',NEW.event_id||'|'||NEW.local_member_id,'pending',strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      ON CONFLICT(entity_type,entity_key) DO UPDATE SET sync_status='pending',last_error=NULL,queued_at=excluded.queued_at,synced_at=NULL,updated_at=excluded.updated_at;
    END;
CREATE TRIGGER trg_central_attendance_delete AFTER DELETE ON attendance_records BEGIN
      INSERT INTO central_sync_queue(entity_type,entity_key,sync_status,queued_at,updated_at) VALUES('attendance',OLD.event_id||'|'||OLD.local_member_id,'pending',strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      ON CONFLICT(entity_type,entity_key) DO UPDATE SET sync_status='pending',last_error=NULL,queued_at=excluded.queued_at,synced_at=NULL,updated_at=excluded.updated_at;
    END;
CREATE TRIGGER trg_central_exceptions_insert AFTER INSERT ON member_attendance_exceptions BEGIN
      INSERT INTO central_sync_queue(entity_type,entity_key,sync_status,queued_at,updated_at) VALUES('exceptions',NEW.exception_id,'pending',strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      ON CONFLICT(entity_type,entity_key) DO UPDATE SET sync_status='pending',last_error=NULL,queued_at=excluded.queued_at,synced_at=NULL,updated_at=excluded.updated_at;
    END;
CREATE TRIGGER trg_central_exceptions_update AFTER UPDATE ON member_attendance_exceptions BEGIN
      INSERT INTO central_sync_queue(entity_type,entity_key,sync_status,queued_at,updated_at) VALUES('exceptions',NEW.exception_id,'pending',strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      ON CONFLICT(entity_type,entity_key) DO UPDATE SET sync_status='pending',last_error=NULL,queued_at=excluded.queued_at,synced_at=NULL,updated_at=excluded.updated_at;
    END;
CREATE TRIGGER trg_central_exceptions_delete AFTER DELETE ON member_attendance_exceptions BEGIN
      INSERT INTO central_sync_queue(entity_type,entity_key,sync_status,queued_at,updated_at) VALUES('exceptions',OLD.exception_id,'pending',strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      ON CONFLICT(entity_type,entity_key) DO UPDATE SET sync_status='pending',last_error=NULL,queued_at=excluded.queued_at,synced_at=NULL,updated_at=excluded.updated_at;
    END;
CREATE TRIGGER trg_profile_sync_insert AFTER INSERT ON member_profiles BEGIN
    INSERT INTO profile_sync_queue(profile_id,member_id,profile_path,profile_sha256,action,sync_status,queued_at,updated_at) VALUES(NEW.profile_id,NEW.local_member_id,NEW.profile_path,NEW.profile_sha256,'upsert','pending',strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now')) ON CONFLICT(profile_id) DO UPDATE SET member_id=excluded.member_id,profile_path=excluded.profile_path,profile_sha256=excluded.profile_sha256,action='upsert',sync_status='pending',last_error=NULL,queued_at=excluded.queued_at,synced_at=NULL,updated_at=excluded.updated_at;
  END;
CREATE TRIGGER trg_profile_sync_update AFTER UPDATE ON member_profiles BEGIN
    INSERT INTO profile_sync_queue(profile_id,member_id,profile_path,profile_sha256,action,sync_status,queued_at,updated_at) VALUES(NEW.profile_id,NEW.local_member_id,NEW.profile_path,NEW.profile_sha256,'upsert','pending',strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now')) ON CONFLICT(profile_id) DO UPDATE SET member_id=excluded.member_id,profile_path=excluded.profile_path,profile_sha256=excluded.profile_sha256,action='upsert',sync_status='pending',last_error=NULL,queued_at=excluded.queued_at,synced_at=NULL,updated_at=excluded.updated_at;
  END;
CREATE TRIGGER trg_profile_sync_delete AFTER DELETE ON member_profiles BEGIN
    INSERT INTO profile_sync_queue(profile_id,member_id,profile_path,profile_sha256,action,sync_status,queued_at,updated_at) VALUES(OLD.profile_id,OLD.local_member_id,OLD.profile_path,OLD.profile_sha256,'delete','pending',strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now')) ON CONFLICT(profile_id) DO UPDATE SET member_id=excluded.member_id,profile_path=excluded.profile_path,profile_sha256=excluded.profile_sha256,action='delete',sync_status='pending',last_error=NULL,queued_at=excluded.queued_at,synced_at=NULL,updated_at=excluded.updated_at;
  END;
CREATE TRIGGER trg_central_attendance_event_insert AFTER INSERT ON attendance_records BEGIN
      INSERT INTO central_sync_queue(entity_type,entity_key,sync_status,queued_at,updated_at) VALUES('events',NEW.event_id,'pending',strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      ON CONFLICT(entity_type,entity_key) DO UPDATE SET sync_status='pending',last_error=NULL,queued_at=excluded.queued_at,synced_at=NULL,updated_at=excluded.updated_at;
    END;
CREATE TRIGGER trg_central_attendance_event_update AFTER UPDATE ON attendance_records BEGIN
      INSERT INTO central_sync_queue(entity_type,entity_key,sync_status,queued_at,updated_at) VALUES('events',NEW.event_id,'pending',strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      ON CONFLICT(entity_type,entity_key) DO UPDATE SET sync_status='pending',last_error=NULL,queued_at=excluded.queued_at,synced_at=NULL,updated_at=excluded.updated_at;
    END;
CREATE TRIGGER trg_central_attendance_event_delete AFTER DELETE ON attendance_records BEGIN
      INSERT INTO central_sync_queue(entity_type,entity_key,sync_status,queued_at,updated_at) VALUES('events',OLD.event_id,'pending',strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      ON CONFLICT(entity_type,entity_key) DO UPDATE SET sync_status='pending',last_error=NULL,queued_at=excluded.queued_at,synced_at=NULL,updated_at=excluded.updated_at;
    END;
DELETE FROM "sqlite_sequence";
