-- 小塔打卡的表：每个用户的数据都按 user_id 隔离，不加外键。时间：*_at 为 ISO 字符串或毫秒，日期为 YYYY-MM-DD（用户时区）。
-- users / sessions / rate_limits（+ 只为兼容保留的 bind_codes / agent_links 空表）来自共用模块 miniapp-auth。

CREATE TABLE IF NOT EXISTS daka_users (
  id TEXT PRIMARY KEY,
  nickname TEXT,
  created_at INTEGER NOT NULL,
  oauth_iss TEXT,
  oauth_sub TEXT,
  avatar_url TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS daka_users_oauth ON daka_users(oauth_iss, oauth_sub);

CREATE TABLE IF NOT EXISTS daka_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES daka_users(id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS daka_sessions_user ON daka_sessions(user_id);

CREATE TABLE IF NOT EXISTS daka_rate_limits (
  bucket TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS daka_bind_codes (
  code_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES daka_users(id),
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);

CREATE TABLE IF NOT EXISTS daka_agent_links (
  agent_sub TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES daka_users(id),
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS daka_settings (
  user_id TEXT PRIMARY KEY,
  tz TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS daka_todos (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  date TEXT NOT NULL,
  time TEXT NOT NULL DEFAULT '',
  remind INTEGER NOT NULL DEFAULT 0,
  pose TEXT NOT NULL DEFAULT 'default',
  pose_auto INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  done_at TEXT,
  ev_text TEXT,
  ev_photo TEXT,
  ev_at TEXT,
  rescheduled_from TEXT,
  snoozes TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, id)
);

CREATE INDEX IF NOT EXISTS daka_todos_user_date ON daka_todos(user_id, date);

CREATE TABLE IF NOT EXISTS daka_habits (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  pose TEXT NOT NULL DEFAULT 'default',
  pose_auto INTEGER NOT NULL DEFAULT 1,
  freq TEXT NOT NULL,
  n INTEGER NOT NULL,
  remind TEXT NOT NULL DEFAULT '',
  created TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, id)
);

CREATE TABLE IF NOT EXISTS daka_checkins (
  user_id TEXT NOT NULL,
  habit_id TEXT NOT NULL,
  day TEXT NOT NULL,
  at TEXT NOT NULL,
  ev_text TEXT,
  ev_photo TEXT,
  ev_at TEXT,
  PRIMARY KEY (user_id, habit_id, day)
);

CREATE TABLE IF NOT EXISTS daka_photos (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  mime TEXT NOT NULL,
  data TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, id)
);
