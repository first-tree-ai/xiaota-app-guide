// 小塔代表主人：这个 Agent 调 /mcp 时对应本应用里的哪个用户。表：<prefix>users（以及只读的旧表 <prefix>agent_links）。
// 主人用 openTag 登录本应用并点过「允许」后，小塔拿到的令牌 sub = 主人在本应用的 openTag ID（和网页登录同一个），
// 直接按 (iss, sub) 找到用户，不需要绑定码。绑定码机制 2026-12-08 已删除：旧的 bind_codes / agent_links 表和数据保留，
// 只是不再写入；agent_links 里以前绑好的 Agent 仍然能读到（旧令牌还能用到过期）。

export async function sha256Hex(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Buffer.from(d).toString('hex');
}

export const DEFAULT_NOT_LINKED = '还没连上主人的账号：请主人打开这个应用的网页，点「开始使用」，之后小塔就能直接用了';

// opts: { getDb, t, makeError, messages: { notLinked }, issuer: () => string | null }
export function linksApi({ getDb, t, makeError, messages = {}, issuer = () => null }) {
  const notLinked = messages.notLinked ?? DEFAULT_NOT_LINKED;
  const one = async (sql, args) => (await getDb().execute({ sql, args })).rows[0] ?? null;

  const links = {
    // → { id, nickname } | null。sub = 代表主人令牌里主人在本应用的 ID（authenticate 已确保用户存在），
    // 或以前用绑定码绑过的 Agent ID（旧数据，只读）。
    user: async (sub) =>
      (issuer() ? await one(`SELECT id, nickname FROM ${t('users')} WHERE oauth_iss = ? AND oauth_sub = ?`, [issuer(), sub]) : null) ??
      (await one(`SELECT u.id, u.nickname FROM ${t('agent_links')} l JOIN ${t('users')} u ON u.id = l.user_id WHERE l.agent_sub = ?`, [sub])),
    // 连上了才返回用户，否则抛 makeError('NOT_LINKED', 提示主人打开应用网页点「开始使用」)。
    async require(sub, message = notLinked) {
      const u = await links.user(sub);
      if (!u) throw makeError('NOT_LINKED', String(typeof message === 'function' ? message() : message));
      return u;
    },
  };
  return links;
}
