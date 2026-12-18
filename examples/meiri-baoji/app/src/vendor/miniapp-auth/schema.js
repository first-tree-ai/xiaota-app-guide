// 本模块用到的表（全部带应用前缀 <prefix>）和列。各应用已有的表不用改：列名、类型和这里一致（2026-12 全部 13 个应用核对过）。
//   users(id, nickname, created_at, oauth_iss, oauth_sub, avatar_url, …应用自己的列)  + UNIQUE(oauth_iss, oauth_sub)
//   sessions(token_hash PK, user_id, created_at, expires_at)
//   rate_limits(bucket PK, count, expires_at)
//   bind_codes(code_hash PK, user_id, expires_at, used_at)   旧绑定码表：保留，不再写入
//   agent_links(agent_sub PK, user_id, created_at)           旧 Agent 绑定：保留，只读

export const REQUIRED_COLUMNS = {
  users: ['id', 'nickname', 'created_at', 'oauth_iss', 'oauth_sub', 'avatar_url'],
  sessions: ['token_hash', 'user_id', 'created_at', 'expires_at'],
  rate_limits: ['bucket', 'count', 'expires_at'],
  bind_codes: ['code_hash', 'user_id', 'expires_at', 'used_at'],
  agent_links: ['agent_sub', 'user_id', 'created_at'],
};

// 新应用的建表语句（CREATE … IF NOT EXISTS，已有的表不受影响）。放进应用自己 migrations 的第 1 版即可。
// usersExtraColumns：应用自己的 users 列，如 ['tz TEXT', 'revision INTEGER NOT NULL DEFAULT 0']。
export function authTablesSql(t, { usersExtraColumns = [] } = {}) {
  const extra = usersExtraColumns.map((c) => `,\n         ${c}`).join('');
  return [
    `CREATE TABLE IF NOT EXISTS ${t('users')} (
         id TEXT PRIMARY KEY,
         nickname TEXT,
         created_at INTEGER NOT NULL,
         oauth_iss TEXT,
         oauth_sub TEXT,
         avatar_url TEXT${extra}
       )`,
    `CREATE UNIQUE INDEX IF NOT EXISTS ${t('users_oauth')} ON ${t('users')}(oauth_iss, oauth_sub)`,
    `CREATE TABLE IF NOT EXISTS ${t('sessions')} (
         token_hash TEXT PRIMARY KEY,
         user_id TEXT NOT NULL REFERENCES ${t('users')}(id),
         created_at INTEGER NOT NULL,
         expires_at INTEGER NOT NULL
       )`,
    `CREATE INDEX IF NOT EXISTS ${t('sessions_user')} ON ${t('sessions')}(user_id)`,
    `CREATE TABLE IF NOT EXISTS ${t('rate_limits')} (
         bucket TEXT PRIMARY KEY,
         count INTEGER NOT NULL,
         expires_at INTEGER NOT NULL
       )`,
    `CREATE TABLE IF NOT EXISTS ${t('bind_codes')} (
         code_hash TEXT PRIMARY KEY,
         user_id TEXT NOT NULL REFERENCES ${t('users')}(id),
         expires_at INTEGER NOT NULL,
         used_at INTEGER
       )`,
    `CREATE TABLE IF NOT EXISTS ${t('agent_links')} (
         agent_sub TEXT PRIMARY KEY,
         user_id TEXT NOT NULL REFERENCES ${t('users')}(id),
         created_at INTEGER NOT NULL
       )`,
  ];
}

// 只读检查：已有数据库是否满足本模块的要求。→ [] 表示没问题，否则是缺失项列表（如 'cycle_users.avatar_url'）。
export async function checkAuthSchema(client, t) {
  const missing = [];
  for (const [table, cols] of Object.entries(REQUIRED_COLUMNS)) {
    const rs = await client.execute(`PRAGMA table_info(${t(table)})`);
    const have = new Set(rs.rows.map((r) => r.name));
    if (!have.size) missing.push(t(table));
    else for (const c of cols) if (!have.has(c)) missing.push(`${t(table)}.${c}`);
  }
  return missing;
}

// 删除一个用户的登录相关数据（Agent 绑定、绑定码、会话、用户行）。放在应用自己业务表的 DELETE 之后，同一个 batch 里执行。
export function deleteUserStatements(t, userId) {
  return [
    { sql: `DELETE FROM ${t('agent_links')} WHERE user_id = ?`, args: [userId] },
    { sql: `DELETE FROM ${t('bind_codes')} WHERE user_id = ?`, args: [userId] },
    { sql: `DELETE FROM ${t('sessions')} WHERE user_id = ?`, args: [userId] },
    { sql: `DELETE FROM ${t('users')} WHERE id = ?`, args: [userId] },
  ];
}
