-- v1：基础表。都用 IF NOT EXISTS，已有的库上再跑也不改任何东西。

CREATE TABLE IF NOT EXISTS baoji_users (
  id TEXT PRIMARY KEY,
  nickname TEXT,
  created_at INTEGER NOT NULL,
  oauth_iss TEXT,
  oauth_sub TEXT,
  avatar_url TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS baoji_users_oauth ON baoji_users(oauth_iss, oauth_sub);

CREATE TABLE IF NOT EXISTS baoji_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES baoji_users(id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS baoji_sessions_user ON baoji_sessions(user_id);

CREATE TABLE IF NOT EXISTS baoji_rate_limits (
  bucket TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS baoji_bind_codes (
  code_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES baoji_users(id),
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);

CREATE TABLE IF NOT EXISTS baoji_agent_links (
  agent_sub TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES baoji_users(id),
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS baoji_profiles (
  user_id TEXT PRIMARY KEY REFERENCES baoji_users(id),
  timezone TEXT NOT NULL DEFAULT 'Asia/Shanghai',
  goal TEXT,
  kcal_goal INTEGER,
  protein_goal INTEGER,
  plan_days INTEGER,
  scoring_on INTEGER NOT NULL DEFAULT 1,
  playbook TEXT,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS baoji_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES baoji_users(id),
  topic TEXT NOT NULL,
  local_date TEXT NOT NULL,
  body TEXT NOT NULL,
  outdated_note TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS baoji_notes_user ON baoji_notes(user_id, topic, local_date);

CREATE TABLE IF NOT EXISTS baoji_checkins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES baoji_users(id),
  local_date TEXT NOT NULL,
  time TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('meal','workout','weight','sleep','water','other')),
  label TEXT,
  body TEXT,
  data TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS baoji_checkins_user_date ON baoji_checkins(user_id, local_date);

CREATE TABLE IF NOT EXISTS baoji_days (
  user_id TEXT NOT NULL REFERENCES baoji_users(id),
  local_date TEXT NOT NULL,
  diet_score INTEGER,
  exercise_score INTEGER,
  score INTEGER,
  summary TEXT,
  tomorrow TEXT,
  card TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, local_date)
);

CREATE TABLE IF NOT EXISTS baoji_weeks (
  user_id TEXT NOT NULL REFERENCES baoji_users(id),
  week_start TEXT NOT NULL,
  summary TEXT,
  best TEXT,
  next TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, week_start)
);

CREATE TABLE IF NOT EXISTS baoji_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES baoji_users(id),
  kind TEXT NOT NULL CHECK (kind IN ('workout','meal','life')),
  version INTEGER NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  change_note TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE (user_id, kind, version)
);

CREATE TABLE IF NOT EXISTS baoji_lb_leaderboards (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  timezone TEXT NOT NULL,
  cycle_anchor_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  creator_user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS baoji_lb_name_active ON baoji_lb_leaderboards(name_key) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS baoji_lb_dimensions (
  leaderboard_id TEXT NOT NULL,
  dimension_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  aggregation TEXT NOT NULL DEFAULT 'sum',
  active_from_cycle TEXT NOT NULL,
  is_composite INTEGER NOT NULL DEFAULT 0,
  composite_definition TEXT,
  PRIMARY KEY (leaderboard_id, dimension_id)
);

CREATE TABLE IF NOT EXISTS baoji_lb_criteria (
  criteria_version_id TEXT PRIMARY KEY,
  leaderboard_id TEXT NOT NULL,
  dimension_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  criteria_text TEXT NOT NULL,
  policy_status TEXT NOT NULL,
  effective_from_cycle TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (leaderboard_id, dimension_id, version)
);

CREATE TABLE IF NOT EXISTS baoji_lb_members (
  membership_id TEXT PRIMARY KEY,
  leaderboard_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  status TEXT NOT NULL,
  joined_at INTEGER NOT NULL,
  left_at INTEGER,
  UNIQUE (leaderboard_id, user_id)
);

CREATE INDEX IF NOT EXISTS baoji_lb_members_user ON baoji_lb_members(user_id);

CREATE TABLE IF NOT EXISTS baoji_lb_scores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  leaderboard_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  local_date TEXT NOT NULL,
  scores_json TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  submission_hash TEXT NOT NULL,
  submitted_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS baoji_lb_scores_board_date ON baoji_lb_scores(leaderboard_id, local_date);
