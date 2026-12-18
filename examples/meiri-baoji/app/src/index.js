// Hono 应用入口。Vercel 自动识别 src/index.js 的 default export（零配置），
// 本地由 scripts/dev.js 用 @hono/node-server 启动。静态页面放 public/，线上由 Vercel CDN 直接提供。
import { Hono } from 'hono';
import { csrf } from 'hono/csrf';
import { secureHeaders } from 'hono/secure-headers';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { auth } from './auth.js';
import * as svc from './service.js';
import * as lb from './leaderboard.js';
import { handleMcp } from './mcp.js';

const { loadUser, requireUser, endSession, rateLimit } = auth;
const app = new Hono();

app.use('*', secureHeaders());

// ---------- MCP（给 Agent 用，Bearer JWT，不用 Cookie） ----------
auth.agent.mountPrm(app); // /.well-known/oauth-protected-resource(/mcp)
app.all(auth.agent.MCP_PATH, bodyLimit({ maxSize: 64 * 1024 }), (c) => handleMcp(c.req.raw));

// ---------- 网页 API（Cookie 会话） ----------
const api = new Hono();
api.use('*', bodyLimit({ maxSize: 16 * 1024 }));
api.use('*', csrf({ origin: (origin, c) => origin === auth.publicUrl() || origin === new URL(c.req.url).origin })); // 非 GET 请求校验 Origin 必须是本站，挡跨站表单/脚本
api.use('*', loadUser);

api.onError((err, c) => {
  if (err instanceof HTTPException) return err.getResponse(); // csrf 403、bodyLimit 413 等
  if (err instanceof svc.AppError) return c.json({ error: err.code, message: err.message }, err.status);
  console.error(err);
  return c.json({ error: 'INTERNAL', message: '服务暂时出错' }, 500);
});

// 只接受 application/json：跨站页面发 JSON 必须先过 CORS 预检，而我们不开 CORS。
const readJson = async (c) => {
  if (!/^application\/json\b/i.test(c.req.header('content-type') || '')) throw new svc.AppError('INVALID', '请求体必须是 JSON', 415);
  try {
    const v = await c.req.json();
    return v && typeof v === 'object' ? v : {};
  } catch {
    throw new svc.AppError('INVALID', '请求体必须是 JSON');
  }
};

api.get('/health', (c) => c.json({ ok: true }));

api.get('/me', (c) => c.json({ user: c.get('user') }));

api.post('/logout', auth.handlers.logout); // { ok: true }；平台托管时多一个 redirect（网关的 /_opentag/logout）

const uid = (c) => c.get('user').id;
const writeLimit = rateLimit({ name: 'write', limit: 60, windowSec: 60, key: uid });

api.get('/profile', requireUser, async (c) => c.json({ profile: await svc.getProfile(uid(c)), today: await svc.userToday(uid(c)) }));
api.post('/profile', requireUser, writeLimit, async (c) => c.json({ profile: await svc.updateProfile(uid(c), await readJson(c)) }));

api.get('/checkins', requireUser, async (c) => c.json(await svc.listCheckins(uid(c), { from: c.req.query('from'), to: c.req.query('to'), kind: c.req.query('kind') || undefined })));
api.post('/checkins', requireUser, writeLimit, async (c) => c.json(await svc.addCheckin(uid(c), await readJson(c)), 201));
api.patch('/checkins/:id{[0-9]+}', requireUser, writeLimit, async (c) => c.json(await svc.updateCheckin(uid(c), c.req.param('id'), await readJson(c))));
api.delete('/checkins/:id{[0-9]+}', requireUser, writeLimit, async (c) => c.json(await svc.deleteCheckin(uid(c), c.req.param('id'))));

api.get('/overview', requireUser, async (c) => {
  const user = uid(c);
  const date = await svc.userToday(user);
  const [day, week, plans] = await Promise.all([svc.getDay(user, date), svc.getWeek(user, date), svc.getPlans(user)]);
  return c.json({ day, week, plans }, 200, { 'Cache-Control': 'private, no-store' });
});

api.get('/day', requireUser, async (c) => c.json(await svc.getDay(uid(c), c.req.query('date'))));
api.post('/day', requireUser, writeLimit, async (c) => {
  const { date, ...input } = await readJson(c);
  return c.json(await svc.saveDay(uid(c), date, input));
});
api.get('/week', requireUser, async (c) => c.json(await svc.getWeek(uid(c), c.req.query('date'))));
api.post('/week', requireUser, writeLimit, async (c) => {
  const { date, ...input } = await readJson(c);
  return c.json(await svc.saveWeek(uid(c), date, input));
});

api.get('/body', requireUser, async (c) =>
  c.json(await svc.getBody(uid(c), { from: c.req.query('from') || undefined, to: c.req.query('to') || undefined }), 200, { 'Cache-Control': 'private, no-store' }));

api.get('/plans', requireUser, async (c) => c.json({ plans: await svc.getPlans(uid(c), { history: true }) }));

api.get('/leaderboards', requireUser, async (c) => c.json({ default_name: lb.DEFAULT_BOARD_NAME, boards: await lb.myBoards(uid(c)) }));
api.get('/leaderboards/ranking', requireUser, async (c) =>
  c.json(await lb.getLeaderboard({ leaderboard_id: c.req.query('id') || undefined, name: c.req.query('name') || undefined, period: c.req.query('period') }, uid(c)), 200, { 'Cache-Control': 'private, no-store' }),
);
api.post('/leaderboards/join', requireUser, writeLimit, async (c) => {
  const { name, display_name } = await readJson(c);
  return c.json(await lb.join(uid(c), { name, display_name }));
});
api.post('/leaderboards/leave', requireUser, writeLimit, async (c) => {
  const { leaderboard_id } = await readJson(c);
  return c.json(await lb.leave(uid(c), { leaderboard_id }));
});

app.route('/api', api);

// 「用 openTag 登录」：/auth/login → openTag 授权页 → /auth/callback（浏览器整页跳转，不走 /api）
app.route('/auth', auth.routes);

// Vercel 上 "/" 会先进函数而不是 public/index.html，这里跳到静态首页（本地由 serveStatic 先处理，不会走到这里）
app.get('/', auth.entry); // 没登录直接去 openTag 登录，登录过的人直接进首页

app.notFound((c) => c.json({ error: 'NOT_FOUND' }, 404));

export default app;
