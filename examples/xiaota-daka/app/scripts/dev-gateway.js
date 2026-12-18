// 本地模拟平台的应用网关（只用于开发和 UI 测试）：提供 public/ 静态文件，其余请求转给 Hono 应用，
// 并像网关一样加上签名的 X-OpenTag-Identity 头（网页用户 = 请求头 x-dev-user 或 DEV_USER，默认 dev-user）。
// 用法：npm run migrate && npm run dev:gateway → http://localhost:3000（DAKA_TEST_CLOCK=1 时页面可以用 ?now= 模拟时钟）
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { SignJWT } from 'jose';
import { randomBytes } from 'node:crypto';

const port = Number(process.env.PORT || 3000);
const base = `http://localhost:${port}`;
const key = randomBytes(32);
Object.assign(process.env, { OPENTAG_APP_ID: 'local-dev', OPENTAG_APP_URL: base, OPENTAG_IDENTITY_KEY: key.toString('base64url') });
const app = (await import('../src/index.js')).default;

const sign = (sub) => {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ kind: 'user', via: 'web', name: '本地测试' }).setProtectedHeader({ alg: 'HS256' }).setIssuer(base).setAudience('local-dev').setSubject(sub).setIssuedAt(now).setExpirationTime(now + 60).sign(key);
};
const root = new Hono();
root.use('/index.html', async (c, next) => {
  await next();
  c.header('Cache-Control', 'no-cache, no-store, must-revalidate');
});
root.use('*', serveStatic({ root: './public' }));
root.all('*', async (c) => {
  const h = new Headers(c.req.raw.headers);
  for (const k of [...h.keys()]) if (k.startsWith('x-opentag-')) h.delete(k);
  const who = c.req.header('x-dev-user') || process.env.DEV_USER || 'dev-user';
  if (who !== 'anonymous') h.set('x-opentag-identity', await sign(who));
  const body = ['GET', 'HEAD'].includes(c.req.method) ? undefined : await c.req.arrayBuffer();
  return app.fetch(new Request(c.req.url, { method: c.req.method, headers: h, body }));
});
serve({ fetch: root.fetch, port }, () => console.log(base));
