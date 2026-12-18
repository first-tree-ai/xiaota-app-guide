// Hono 应用入口（平台托管按 Hono 部署 src/index.js 的 default export；本地由 scripts/dev.js 启动）。
// 静态页面在 public/（线上由 CDN 提供，缓存头见 vercel.json）。网页 API 在 /api，给小塔用的 MCP 在 /mcp，业务逻辑都在 service.js。
import { Hono } from 'hono';
import { csrf } from 'hono/csrf';
import { secureHeaders } from 'hono/secure-headers';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { auth } from './auth.js';
import * as svc from './service.js';
import { handleMcp } from './mcp.js';

const app = new Hono();
app.use('*', secureHeaders());

// ---------- MCP（给小塔用；托管时网关校验令牌并换成身份头，应用不认 Cookie） ----------
auth.agent.mountPrm(app); // 网关模式返回 404（PRM 由网关回答）
app.all(auth.agent.MCP_PATH, bodyLimit({ maxSize: 64 * 1024 }), (c) => handleMcp(c.req.raw));

// ---------- 网页 API ----------
const api = new Hono();
// 补录带照片（压缩后 ≤400 KB，base64 后约 540 KB），其余请求体很小
api.use('*', (c, next) => bodyLimit({ maxSize: c.req.path.endsWith('/backfill') ? 600 * 1024 : 16 * 1024 })(c, next));
// 托管时浏览器的 Origin 是网关地址（auth.publicUrl()），应用收到的请求地址却是 *.vercel.app 源站，所以两个都认。
api.use('*', csrf({ origin: (origin, c) => origin === auth.publicUrl() || origin === new URL(c.req.url).origin }));
// 只收 JSON：所有写请求都必须带 content-type: application/json（挡掉 text/plain 表单和无类型的跨站请求）
api.use('*', async (c, next) => {
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && !/^application\/json\b/i.test(c.req.header('content-type') || '')) {
    return c.json({ error: 'INVALID', message: '请求体必须是 JSON' }, 415);
  }
  return next();
});
api.use('*', auth.loadUser);

api.onError((err, c) => {
  if (err instanceof HTTPException) return err.getResponse();
  if (err instanceof svc.AppError) return c.json({ error: err.code, message: err.message }, err.status);
  console.error(err);
  return c.json({ error: 'INTERNAL', message: '服务暂时出错，稍后再试' }, 500);
});

const readJson = async (c) => {
  try {
    const v = await c.req.json();
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    throw new svc.AppError('INVALID', '请求体必须是 JSON');
  }
};
const uid = (c) => auth.userId(c);
const now = (c) => svc.nowFrom(c.req.raw.headers);
const write = auth.rateLimit({ name: 'write', limit: 120, windowSec: 60, key: (c) => auth.userId(c) });
const backfillLimit = auth.rateLimit({ name: 'backfill', limit: 30, windowSec: 600, key: (c) => auth.userId(c) });
const state = (c, x, status = 200) => {
  c.header('Cache-Control', 'no-store');
  return c.json(svc.stateOf(x), status);
};

api.get('/health', (c) => c.json({ ok: true }));
api.get('/me', (c) => {
  c.header('Cache-Control', 'no-store');
  return auth.handlers.session(c);
});
api.post('/logout', auth.handlers.logout); // 网关模式返回 { ok, redirect: '/_opentag/logout' }，前端跳过去

api.get('/state', auth.requireUser, async (c) => state(c, await svc.load(uid(c), now(c))));
api.post('/settings', auth.requireUser, write, async (c) => state(c, await svc.setTimezone(uid(c), (await readJson(c)).tz, now(c))));

// 待办
api.post('/todos', auth.requireUser, write, async (c) => {
  const r = await svc.addTodo(uid(c), await readJson(c), now(c));
  return state(c, r.x, r.created ? 201 : 200); // 新建 201；同一个 ID 重试 200
});
api.patch('/todos/:id', auth.requireUser, write, async (c) => {
  const b = await readJson(c);
  return state(c, (await svc.updateTodo(uid(c), c.req.param('id'), b, now(c), { resched: b.resched === true })).x);
});
api.post('/todos/:id/complete', auth.requireUser, write, async (c) => state(c, (await svc.completeTodo(uid(c), c.req.param('id'), now(c))).x));
api.post('/todos/:id/reopen', auth.requireUser, write, async (c) => state(c, (await svc.reopenTodo(uid(c), c.req.param('id'), now(c))).x));
api.post('/todos/:id/snooze', auth.requireUser, write, async (c) => state(c, (await svc.snoozeTodo(uid(c), c.req.param('id'), (await readJson(c)).k, now(c))).x));
api.delete('/todos/:id', auth.requireUser, write, async (c) => state(c, (await svc.deleteTodo(uid(c), c.req.param('id'), now(c))).x));

// 打卡项 + 打卡
api.post('/habits', auth.requireUser, write, async (c) => {
  const r = await svc.addHabit(uid(c), await readJson(c), now(c));
  return state(c, r.x, r.created ? 201 : 200);
});
api.patch('/habits/:id', auth.requireUser, write, async (c) => state(c, (await svc.updateHabit(uid(c), c.req.param('id'), await readJson(c), now(c))).x));
api.delete('/habits/:id', auth.requireUser, write, async (c) => state(c, (await svc.deleteHabit(uid(c), c.req.param('id'), now(c))).x));
api.post('/habits/:id/checkin', auth.requireUser, write, async (c) => state(c, (await svc.checkin(uid(c), c.req.param('id'), now(c))).x));
api.delete('/habits/:id/checkin', auth.requireUser, write, async (c) => {
  const b = await readJson(c);
  return state(c, (await svc.undoCheckin(uid(c), c.req.param('id'), b.day, now(c))).x);
});

// 补录（照片或文字证据）
api.post('/backfill', auth.requireUser, write, backfillLimit, async (c) => state(c, (await svc.backfill(uid(c), await readJson(c), now(c))).x));
// 补录照片：只有主人自己能看（按登录用户查），不公开
api.get('/photos/:id', auth.requireUser, async (c) => {
  const p = await svc.getPhoto(uid(c), c.req.param('id'));
  if (!p) return c.json({ error: 'NOT_FOUND', message: '找不到这张照片' }, 404);
  return c.body(p.body, 200, { 'Content-Type': p.mime, 'Cache-Control': 'private, max-age=31536000, immutable', 'Content-Disposition': 'inline' });
});

// 清空重来
api.post('/reset', auth.requireUser, write, async (c) => state(c, await svc.reset(uid(c), now(c))));

app.route('/api', api);
app.route('/auth', auth.routes); // 网关模式：/auth/login → /_opentag/login，/auth/logout → /_opentag/logout
app.get('/', auth.entry); // 没登录去登录，登录过的直接进 /index.html
app.notFound((c) => c.json({ error: 'NOT_FOUND' }, 404));
app.onError((err, c) => {
  if (err instanceof HTTPException) return err.getResponse();
  console.error(err);
  return c.json({ error: 'INTERNAL', message: '服务暂时出错，稍后再试' }, 500);
});

export default app;
