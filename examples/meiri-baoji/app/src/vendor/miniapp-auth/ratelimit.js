// 基于数据库的固定窗口限流（Serverless 多实例下内存计数不可靠）。表：<prefix>rate_limits(bucket, count, expires_at)。
// 和各 Mini App 原来的 src/ratelimit.js + mcp.js agentRate 一致：同样的 bucket 格式，所以上线切换不重置计数。

async function hit(client, table, bucket, windowSec) {
  const now = Date.now();
  const rs = await client.execute({
    sql: `INSERT INTO ${table} (bucket, count, expires_at) VALUES (?, 1, ?)
          ON CONFLICT(bucket) DO UPDATE SET count = count + 1 RETURNING count`,
    args: [bucket, now + windowSec * 1000],
  });
  // 顺手清理过期桶（低频，失败不影响请求）
  if (Math.random() < 0.02) client.execute({ sql: `DELETE FROM ${table} WHERE expires_at < ?`, args: [now] }).catch(() => {});
  return Number(rs.rows[0].count);
}

// Hono 中间件：超限返回 429 { error: 'rate_limited' }。key(c) → 字符串（用户 id / IP）。
export function rateLimitMiddleware(getDb, table, { name, limit, windowSec, key }) {
  return async (c, next) => {
    const win = Math.floor(Date.now() / (windowSec * 1000));
    if ((await hit(getDb(), table, `${name}:${key(c)}:${win}`, windowSec)) > limit) return c.json({ error: 'rate_limited' }, 429);
    await next();
  };
}

// MCP 工具里按 Agent 限流：超限抛 makeError('RATE_LIMITED', '操作太频繁，请稍后再试')。
export async function agentRate(getDb, table, makeError, agentSub, name, limit, windowSec) {
  const win = Math.floor(Date.now() / (windowSec * 1000));
  if ((await hit(getDb(), table, `mcp:${name}:${agentSub}:${win}`, windowSec)) > limit) {
    throw makeError('RATE_LIMITED', '操作太频繁，请稍后再试');
  }
}

// 客户端 IP：Vercel 上取 x-forwarded-for 第一个；本地为 'local'。
export const clientIp = (c) => (c.req.header('x-forwarded-for') || '').split(',')[0].trim() || 'local';
