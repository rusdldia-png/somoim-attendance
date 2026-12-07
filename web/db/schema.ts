export const gymVoteOptionSchema = `CREATE TABLE IF NOT EXISTS gym_vote_options (
  option_id TEXT PRIMARY KEY,
  vote_week TEXT NOT NULL,
  gym_name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  sheet_sync_status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
)`;

export const gymVoteSchema = `CREATE TABLE IF NOT EXISTS gym_votes (
  vote_id TEXT PRIMARY KEY,
  vote_week TEXT NOT NULL,
  option_id TEXT NOT NULL,
  voted_at TEXT NOT NULL,
  sheet_sync_status TEXT NOT NULL DEFAULT 'pending'
)`;

export const gymVoteSyncStateSchema = `CREATE TABLE IF NOT EXISTS gym_vote_sync_state (
  singleton_id INTEGER PRIMARY KEY CHECK(singleton_id=1),
  need_full_vote_rewrite INTEGER NOT NULL DEFAULT 0
)`;

export const gymVoteOptionV2Schema = `CREATE TABLE IF NOT EXISTS gym_vote_options_v2 (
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
)`;

export const gymVoteEntryV2Schema = `CREATE TABLE IF NOT EXISTS gym_vote_entries_v2 (
  vote_entry_id TEXT PRIMARY KEY,
  vote_id TEXT NOT NULL,
  option_id TEXT NOT NULL,
  voter_id TEXT,
  submitted_at TEXT NOT NULL,
  submission_group_id TEXT NOT NULL,
  sheet_sync_status TEXT NOT NULL DEFAULT 'pending',
  UNIQUE(submission_group_id, option_id),
  UNIQUE(vote_id, voter_id)
)`;

export const gymVoteSyncV2Schema = `CREATE TABLE IF NOT EXISTS gym_vote_sync_v2 (
  singleton_id INTEGER PRIMARY KEY CHECK(singleton_id=1),
  need_full_vote_rewrite INTEGER NOT NULL DEFAULT 0
)`;

export const gymVoteSessionSchema = `CREATE TABLE IF NOT EXISTS gym_vote_sessions_v3 (
  vote_id TEXT PRIMARY KEY,
  meeting_date TEXT NOT NULL,
  meeting_day TEXT NOT NULL CHECK(meeting_day IN ('WED','SAT')),
  week_type TEXT NOT NULL CHECK(week_type IN ('this','next','past')),
  status TEXT NOT NULL DEFAULT 'open',
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
)`;

export const gymVoteRecommendationSchema = `CREATE TABLE IF NOT EXISTS gym_vote_recommendations_v3 (
  vote_id TEXT NOT NULL,
  canonical_place TEXT NOT NULL,
  display_name TEXT NOT NULL,
  recommended_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY(vote_id, canonical_place)
)`;

export const gymVoteStaffPickSchema = `CREATE TABLE IF NOT EXISTS gym_vote_staff_picks_v4 (
  vote_id TEXT NOT NULL,
  staff_key TEXT NOT NULL,
  staff_name TEXT NOT NULL,
  canonical_place TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(vote_id, staff_key)
)`;

export const gymVoteActivitySchema = `CREATE TABLE IF NOT EXISTS gym_vote_activity_v1 (
  submission_group_id TEXT PRIMARY KEY,
  vote_id TEXT NOT NULL,
  network_tag TEXT,
  actor_tag TEXT NOT NULL,
  submitted_at TEXT NOT NULL
)`;

export const gymVoteFinalSchema = `CREATE TABLE IF NOT EXISTS gym_vote_finals_v1 (
  vote_id TEXT PRIMARY KEY,
  canonical_place TEXT NOT NULL,
  finalized_by TEXT NOT NULL,
  finalized_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
)`;

export const anonymousSuggestionSchema = `CREATE TABLE IF NOT EXISTS anonymous_suggestions (
  suggestion_id TEXT PRIMARY KEY,
  content TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new',
  hidden INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
)`;

// Created by migration 0015, never by public requests.
export const suggestionBoardPostSchema = `CREATE TABLE IF NOT EXISTS suggestion_board_posts (
  suggestion_id TEXT PRIMARY KEY REFERENCES anonymous_suggestions(suggestion_id),
  public_id TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  visibility TEXT NOT NULL CHECK(visibility IN ('public','private')),
  password_salt TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
)`;
export const suggestionBoardReplySchema = `CREATE TABLE IF NOT EXISTS suggestion_board_replies (
  reply_id TEXT PRIMARY KEY,
  suggestion_id TEXT NOT NULL REFERENCES anonymous_suggestions(suggestion_id),
  content TEXT NOT NULL,
  operator_id TEXT NOT NULL,
  operator_name TEXT NOT NULL,
  created_at TEXT NOT NULL
)`;
export const suggestionBoardAttemptSchema = `CREATE TABLE IF NOT EXISTS suggestion_board_attempts (
  bucket TEXT PRIMARY KEY,
  started_at INTEGER NOT NULL,
  request_count INTEGER NOT NULL
)`;

export const operatorAuditLogSchema = `CREATE TABLE IF NOT EXISTS operator_audit_logs (
  log_id TEXT PRIMARY KEY,
  action_at TEXT NOT NULL,
  operator_id TEXT,
  operator_name TEXT NOT NULL,
  action_type TEXT NOT NULL,
  target TEXT,
  before_value TEXT,
  after_value TEXT,
  request_content TEXT,
  status TEXT NOT NULL
)`;

export const staffLoginSecuritySchema = `CREATE TABLE IF NOT EXISTS staff_login_security (
  member_id TEXT PRIMARY KEY,
  failed_count INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0,
  last_failed_at TEXT,
  last_success_at TEXT,
  updated_at TEXT NOT NULL
)`;

export const staffSessionRevocationSchema = `CREATE TABLE IF NOT EXISTS staff_session_revocations (
  token_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER NOT NULL
)`;

export const operatorAuditLogStateSchema = `CREATE TABLE IF NOT EXISTS operator_audit_log_states (
  log_id TEXT PRIMARY KEY,
  review_status TEXT NOT NULL DEFAULT 'new' CHECK(review_status IN ('new','checked','read')),
  deleted INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT,
  updated_at TEXT NOT NULL
)`;

export const changeRequestViewStateSchema = `CREATE TABLE IF NOT EXISTS change_request_view_states (
  request_id TEXT PRIMARY KEY,
  hidden INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT,
  updated_at TEXT NOT NULL
)`;

export const staffAccountSchema = `CREATE TABLE IF NOT EXISTS staff_accounts (
  member_id TEXT PRIMARY KEY,
  staff_name TEXT NOT NULL UNIQUE,
  pin_salt TEXT NOT NULL,
  pin_hash TEXT NOT NULL,
  pin_iterations INTEGER NOT NULL DEFAULT 100000,
  active INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  sync_pin_fingerprint TEXT NOT NULL DEFAULT ''
)`;

// Created only by migration 0017; public reads never initialize schema.
export const noticeSchema = `CREATE TABLE IF NOT EXISTS notices (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 100),
  content TEXT NOT NULL CHECK(length(content) BETWEEN 1 AND 5000),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1)
)`;

export const centralDataSnapshotSchema = `CREATE TABLE IF NOT EXISTS central_data_snapshots (
  cache_key TEXT PRIMARY KEY,
  body_json TEXT NOT NULL,
  versions_json TEXT NOT NULL,
  synced_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
)`;
