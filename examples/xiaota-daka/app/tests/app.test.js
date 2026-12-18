// 本地测试：node --test tests/
// 网关模式（平台托管）：临时 SQLite 文件 + 自己签 X-OpenTag-Identity 头，
// 直接调 Hono app.fetch（不起端口），覆盖网页 API、业务规则（用 x-daka-now 模拟时钟）、补录照片、MCP 工具、安全检查。
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SignJWT } from 'jose';

const APP_URL = 'https://xiaota-daka.apps.xiaota.me';
const ORIGIN = 'https://origin-test.vercel.app';
const APP_ID = 'app-daka-test';
const KEY = Buffer.alloc(32, 9);
let app;

before(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'daka-'));
  for (const k of Object.keys(process.env)) if (k.startsWith('TURSO_') || k.startsWith('OPENTAG_')) delete process.env[k];
  Object.assign(process.env, {
    TURSO_DATABASE_URL: `file:${join(dir, 'test.db')}`,
    OPENTAG_APP_ID: APP_ID,
    OPENTAG_APP_URL: `${APP_URL}/`,
    OPENTAG_IDENTITY_KEY: KEY.toString('base64url'),
    DAKA_TEST_CLOCK: '1',
  });
  delete process.env.VERCEL;
  await import('../scripts/migrate.js');
  app = (await import('../src/index.js')).default;
});

function identity(sub, claims = {}, { key = KEY, aud = APP_ID } = {}) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ kind: 'user', via: 'web', ...claims })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(APP_URL)
    .setAudience(aud)
    .setSubject(sub)
    .setIssuedAt(now)
    .setExpirationTime(now + 60)
    .sign(key);
}
// 北京时间 → ISO
const bj = (s) => new Date(`${s}:00+08:00`).toISOString();

async function req(path, { as, id, method = 'GET', body, now, headers = {}, origin = APP_URL, raw } = {}) {
  const h = { ...headers };
  const tok = id ?? (as ? await identity(as) : null);
  if (tok) h['x-opentag-identity'] = tok;
  if (now) h['x-daka-now'] = bj(now);
  if (method !== 'GET') {
    h.origin ??= origin;
    if (body !== undefined || !raw) h['content-type'] ??= 'application/json';
  }
  const res = await app.request(`${ORIGIN}${path}`, { method, headers: h, body: raw ?? (method === 'GET' ? undefined : JSON.stringify(body ?? {})) });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text, res };
}

let rpc = 0;
async function mcp(sub, method, params = {}, { now, kind = 'user', via = 'agent' } = {}) {
  const tok = await identity(sub, { kind, via, act: { sub: 'agent-xiaota' } });
  const h = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-11-25', 'x-opentag-identity': tok };
  if (now) h['x-daka-now'] = bj(now);
  const res = await app.request(`${ORIGIN}/mcp`, { method: 'POST', headers: h, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpc, method, params }) });
  const text = await res.text();
  const payload = text.startsWith('{') ? text : text.split('\n').filter((l) => l.startsWith('data: ')).map((l) => l.slice(6)).pop();
  return { status: res.status, json: JSON.parse(payload) };
}
async function tool(sub, name, args = {}, opts) {
  const r = await mcp(sub, 'tools/call', { name, arguments: args }, opts);
  const c = r.json.result;
  const text = c.content[0].text;
  return c.isError ? { error: text } : JSON.parse(text);
}

test('health, anonymous 401, no bind code, logout goes to the gateway', async () => {
  assert.equal((await req('/api/health')).status, 200);
  assert.equal((await req('/api/state')).status, 401);
  assert.equal((await req('/api/todos', { method: 'POST', body: { name: 'x' } })).status, 401);
  const me = await req('/api/me');
  assert.deepEqual(me.json, { user: null });
  assert.equal((await req('/api/bind-code', { as: 'u-a', method: 'POST' })).status, 404);
  const lo = await req('/api/logout', { as: 'u-a', method: 'POST' });
  assert.equal(lo.json.redirect, '/_opentag/logout');
  const login = await req('/auth/login?next=/index.html');
  assert.equal(login.status, 302);
  assert.match(login.res.headers.get('location'), /^\/_opentag\/login\?next=/);
  const home = await req('/');
  assert.equal(home.status, 302);
});

test('forged / wrong-app identity headers are anonymous; /mcp needs the gateway identity', async () => {
  const forged = await identity('u-a', {}, { key: Buffer.alloc(32, 1) });
  assert.equal((await req('/api/state', { id: forged })).status, 401);
  const wrongApp = await identity('u-a', {}, { aud: 'other-app' });
  assert.equal((await req('/api/state', { id: wrongApp })).status, 401);
  const r = await app.request(`${ORIGIN}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer abc' }, body: '{}' });
  assert.equal(r.status, 401);
  assert.match(r.headers.get('www-authenticate'), /resource_metadata="https:\/\/xiaota-daka\.apps\.xiaota\.me\/\.well-known\/oauth-protected-resource\/mcp"/);
  // 网页身份（via=web）不能调 /mcp
  const web = await app.request(`${ORIGIN}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-opentag-identity': await identity('u-a') }, body: '{}' });
  assert.equal(web.status, 401);
  assert.equal((await req('/.well-known/oauth-protected-resource/mcp')).status, 404); // 网关回答 PRM
});

test('csrf: cross-site Origin 403, non-JSON 415, gateway Origin and origin host both accepted', async () => {
  const evil = await req('/api/todos', { as: 'u-c', method: 'POST', origin: 'https://evil.example', headers: { 'content-type': 'text/plain' }, raw: '{"name":"x"}' });
  assert.equal(evil.status, 403);
  const plain = await req('/api/todos', { as: 'u-c', method: 'POST', headers: { 'content-type': 'text/plain' }, raw: '{"name":"x"}' });
  assert.equal(plain.status, 415);
  const viaGateway = await req('/api/todos', { as: 'u-c', method: 'POST', body: { name: '经网关写' } });
  assert.equal(viaGateway.status, 201);
  const viaOrigin = await req('/api/todos', { as: 'u-c', method: 'POST', origin: ORIGIN, body: { name: '经源站写' } });
  assert.equal(viaOrigin.status, 201);
});

test('starts empty; to-do lifecycle with overdue, missed, carried and snooze', async () => {
  const U = 'u-todo';
  const s0 = await req('/api/state', { as: U, now: '2026-12-10T09:00' });
  assert.equal(s0.status, 200);
  assert.deepEqual([s0.json.todos.length, s0.json.habits.length], [0, 0]);
  assert.equal(s0.json.today, '2026-12-10');
  // 记三件：今天 10:00 定时、随时、明天
  await req('/api/todos', { as: U, method: 'POST', now: '2026-12-10T09:00', body: { id: 'tAAAAAA1', name: '给妈妈打电话', date: '2026-12-10', time: '10:00', remind: true, pose: 'default', poseAuto: true } });
  await req('/api/todos', { as: U, method: 'POST', now: '2026-12-10T09:00', body: { id: 'tAAAAAA2', name: '取快递', date: '2026-12-10', time: '' } });
  let s = await req('/api/todos', { as: U, method: 'POST', now: '2026-12-10T09:00', body: { id: 'tAAAAAA3', name: '交周报', date: '2026-12-11', time: '10:00', remind: true } });
  assert.equal(s.status, 201);
  assert.equal(s.json.todos.length, 3);
  assert.ok(s.json.todos.every((x) => !('user_id' in x) && !('userId' in x))); // 不暴露用户 ID
  const call = s.json.todos.find((x) => x.id === 'tAAAAAA1');
  assert.equal(call.pose, 'wave'); // 电话 → 打招呼
  assert.equal(call.poseAuto, true);
  assert.equal(s.json.todos.find((x) => x.id === 'tAAAAAA2').pose, 'star'); // 取 → 星星眼
  // 同一个 ID 重试不重复
  s = await req('/api/todos', { as: U, method: 'POST', now: '2026-12-10T09:00', body: { id: 'tAAAAAA1', name: '给妈妈打电话' } });
  assert.equal(s.json.todos.length, 3);
  // 10:30：过点
  let today = await tool(U, 'list_today', {}, { now: '2026-12-10T10:30' });
  assert.deepEqual(today.overdue.map((x) => x.name), ['给妈妈打电话']);
  assert.equal(today.overdue[0].overdue_minutes, 30);
  assert.deepEqual(today.todo.map((x) => x.name), ['取快递']);
  assert.deepEqual(today.tomorrow.map((x) => x.name), ['交周报']);
  // 晚点：今晚 20:00
  s = await req('/api/todos/tAAAAAA1/snooze', { as: U, method: 'POST', now: '2026-12-10T10:30', body: { k: 'eve' } });
  const sn = s.json.todos.find((x) => x.id === 'tAAAAAA1');
  assert.deepEqual([sn.date, sn.time, sn.remind, sn.snoozes.length, sn.snoozes[0].to], ['2026-12-10', '20:00', true, 1, '20:00']);
  // 21:00 后晚点到今晚 → 明晚
  s = await req('/api/todos/tAAAAAA1/snooze', { as: U, method: 'POST', now: '2026-12-10T21:00', body: { k: 'eve' } });
  assert.equal(s.json.todos.find((x) => x.id === 'tAAAAAA1').snoozes[1].to, '明天 20:00');
  // 第二天：随时的「取快递」顺延；第三天：明天 20:00 的事溜走了
  today = await tool(U, 'list_today', {}, { now: '2026-12-11T08:00' });
  assert.equal(today.todo.find((x) => x.name === '取快递').status, 'carried');
  today = await tool(U, 'list_today', {}, { now: '2026-12-12T08:00' });
  assert.deepEqual(today.missed_recent.map((x) => x.name).sort(), ['交周报', '给妈妈打电话'].sort());
  // 完成 + 标回
  s = await req('/api/todos/tAAAAAA2/complete', { as: U, method: 'POST', now: '2026-12-12T08:05' });
  assert.ok(s.json.todos.find((x) => x.id === 'tAAAAAA2').doneAt);
  s = await req('/api/todos/tAAAAAA2/reopen', { as: U, method: 'POST', now: '2026-12-12T08:06' });
  const re = s.json.todos.find((x) => x.id === 'tAAAAAA2');
  assert.equal(re.doneAt, null);
  assert.equal(re.date, '2026-12-12'); // 过去的回到今天
  // 编辑 + 重新约时间
  s = await req('/api/todos/tAAAAAA3', { as: U, method: 'PATCH', now: '2026-12-12T08:10', body: { name: '交周报', date: '2026-12-12', time: '15:00', remind: true, resched: true } });
  assert.equal(s.json.todos.find((x) => x.id === 'tAAAAAA3').rescheduledFrom, '2026-12-11');
  // 删除
  s = await req('/api/todos/tAAAAAA3', { as: U, method: 'DELETE', now: '2026-12-12T08:10' });
  assert.equal(s.json.todos.length, 2);
  // 校验
  assert.equal((await req('/api/todos', { as: U, method: 'POST', body: { name: '' } })).status, 400);
  assert.equal((await req('/api/todos', { as: U, method: 'POST', body: { name: 'x'.repeat(25) } })).status, 400);
  assert.equal((await req('/api/todos', { as: U, method: 'POST', body: { name: 'ok', time: '25:00' } })).status, 400);
  assert.equal((await req('/api/todos', { as: U, method: 'POST', body: { name: 'ok', date: '2028-01-01' } })).status, 400);
});

test('habits: checkin, streak, weekly target, undo, backfill with text and photo, private photos', async () => {
  const U = 'u-habit';
  let s = await req('/api/habits', { as: U, method: 'POST', now: '2026-12-07T09:00', body: { id: 'hAAAAAA1', name: '喝水', freq: 'daily', remind: '10:00', pose: 'boba', poseAuto: false } });
  assert.equal(s.json.habits[0].created, '2026-12-07');
  s = await req('/api/habits', { as: U, method: 'POST', now: '2026-12-07T09:00', body: { id: 'hAAAAAA2', name: '跑步', freq: 'weekly', n: 2 } });
  assert.equal(s.json.habits[1].pose, 'gym');
  assert.equal((await req('/api/habits', { as: U, method: 'POST', now: '2026-12-07T09:00', body: { name: '喝水' } })).status, 400); // 重名
  for (const d of ['2026-12-07', '2026-12-08', '2026-12-09']) await req('/api/habits/hAAAAAA1/checkin', { as: U, method: 'POST', now: `${d}T21:00` });
  s = await req('/api/habits/hAAAAAA1/checkin', { as: U, method: 'POST', now: '2026-12-09T21:30' }); // 幂等
  assert.equal(Object.keys(s.json.habits[0].checks).length, 3);
  let items = await tool(U, 'list_checkin_items', {}, { now: '2026-12-09T22:00' });
  assert.equal(items.items[0].streak_days, 3);
  // 12-10 早上还没打：连续天数仍是 3（昨天连着）
  items = await tool(U, 'list_checkin_items', {}, { now: '2026-12-10T08:00' });
  assert.equal(items.items[0].streak_days, 3);
  assert.equal(items.items[0].needed_today, true);
  // 每周 2 次：打够就不再需要
  await tool(U, 'checkin', { name: '跑步' }, { now: '2026-12-08T19:00' });
  await tool(U, 'checkin', { name: '跑步' }, { now: '2026-12-10T19:00' });
  items = await tool(U, 'list_checkin_items', {}, { now: '2026-12-11T08:00' });
  assert.equal(items.items[1].needed_today, false);
  assert.equal(items.items[1].this_week, '2/2');
  // 撤销今天
  s = await req('/api/habits/hAAAAAA1/checkin', { as: U, method: 'POST', now: '2026-12-11T09:00' });
  s = await req('/api/habits/hAAAAAA1/checkin', { as: U, method: 'DELETE', now: '2026-12-11T09:01' });
  assert.equal(s.json.habits[0].checks['2026-12-11'], undefined);
  // 补录 12-10（漏打）：文字太短 → 400；照片 → OK
  assert.equal((await req('/api/backfill', { as: U, method: 'POST', now: '2026-12-11T09:00', body: { key: 'h:hAAAAAA1:2026-12-10', text: '喝了' } })).status, 400);
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);
  s = await req('/api/backfill', { as: U, method: 'POST', now: '2026-12-11T09:00', body: { key: 'h:hAAAAAA1:2026-12-10', text: '', photo: `data:image/jpeg;base64,${jpeg.toString('base64')}` } });
  assert.equal(s.status, 200);
  const ck = s.json.habits[0].checks['2026-12-10'];
  assert.match(ck.ev.url, /^\/api\/photos\/p[0-9a-f]{16}$/);
  const photo = await req(ck.ev.url, { as: U });
  assert.equal(photo.status, 200);
  assert.equal(photo.res.headers.get('content-type'), 'image/jpeg');
  assert.match(photo.res.headers.get('cache-control'), /^private/);
  assert.equal((await req(ck.ev.url, { as: 'u-other' })).status, 404); // 别人看不到
  assert.equal((await req(ck.ev.url)).status, 401);
  // 不是图片 / 太大
  assert.equal((await req('/api/backfill', { as: U, method: 'POST', now: '2026-12-11T09:00', body: { key: 'h:hAAAAAA1:2026-12-06', photo: `data:image/jpeg;base64,${Buffer.from('hello').toString('base64')}` } })).status, 400);
  // 开始之前的日子、今天、8 天前 → 不能补
  assert.equal((await tool(U, 'backfill_checkin', { name: '喝水', day: '2026-12-06', evidence_text: '那天喝了八杯水' }, { now: '2026-12-11T09:00' })).error.split(':')[0], 'NOT_BACKFILLABLE');
  assert.equal((await tool(U, 'backfill_checkin', { name: '喝水', day: '2026-12-11', evidence_text: '今天喝了八杯水' }, { now: '2026-12-11T09:00' })).error.split(':')[0], 'NOT_BACKFILLABLE');
  // MCP 文字补录：跑步 12-09
  const bf = await tool(U, 'backfill_checkin', { name: '跑步', day: '2026-12-09', evidence_text: '晚上在小区跑了 3 公里' }, { now: '2026-12-11T09:00' });
  assert.equal(bf.backfilled_day, '2026-12-09');
  // 删除打卡项连带照片
  s = await req('/api/habits/hAAAAAA1', { as: U, method: 'DELETE', now: '2026-12-11T09:00' });
  assert.equal(s.json.habits.length, 1);
  assert.equal((await req(ck.ev.url, { as: U })).status, 404);
});

test('backfill a missed to-do; week and day summaries match the 记录 page rules', async () => {
  const U = 'u-week';
  await req('/api/todos', { as: U, method: 'POST', now: '2026-12-07T08:00', body: { id: 'tWWWWWW1', name: '交物业费', date: '2026-12-07', time: '09:00' } });
  await req('/api/todos', { as: U, method: 'POST', now: '2026-12-07T08:00', body: { id: 'tWWWWWW2', name: '预约牙医', date: '2026-12-08', time: '10:30' } });
  await req('/api/todos', { as: U, method: 'POST', now: '2026-12-07T08:00', body: { id: 'tWWWWWW3', name: '买猫粮', date: '2026-12-09', time: '' } });
  await req('/api/todos/tWWWWWW1/complete', { as: U, method: 'POST', now: '2026-12-07T09:10' });
  await req('/api/todos/tWWWWWW1/snooze', { as: U, method: 'POST', now: '2026-12-07T09:05' }).catch(() => {});
  await req('/api/habits', { as: U, method: 'POST', now: '2026-12-07T08:00', body: { id: 'hWWWWWW1', name: '早睡' } });
  await req('/api/habits/hWWWWWW1/checkin', { as: U, method: 'POST', now: '2026-12-07T22:00' });
  // 12-10：牙医溜走了，补录它
  let w = await tool(U, 'week_summary', {}, { now: '2026-12-10T12:00' });
  assert.equal(w.week.start, '2026-12-07');
  assert.equal(w.done_count, 1);
  assert.deepEqual(w.missed.map((x) => x.name), ['预约牙医']);
  assert.deepEqual(w.planned.map((x) => x.name), ['买猫粮']); // 随时顺延到今天
  assert.deepEqual(w.checkin_rates[0], { name: '早睡', target: '每天', got: 1, due: 7, pct: 14 });
  const d8 = await tool(U, 'day_summary', { day: '2026-12-08' }, { now: '2026-12-10T12:00' });
  assert.match(d8.recap, /「预约牙医」溜走了/);
  assert.deepEqual(d8.not_checked_in, ['早睡']);
  const done = await tool(U, 'complete_todo', { name: '预约牙医', evidence_text: '下午打电话约好了' }, { now: '2026-12-10T12:00' });
  assert.equal(done.done.status, 'backfilled');
  w = await tool(U, 'week_summary', { day: '2026-12-09' }, { now: '2026-12-10T12:00' });
  assert.equal(w.done_count, 2);
  assert.equal(w.missed_count, 0);
  const d7 = await tool(U, 'day_summary', { day: '2026-12-07' }, { now: '2026-12-10T12:00' });
  assert.equal(d7.recap, '这天搞定 1 件，打卡 1 个，一件没落下');
  // 今日打卡图数据
  const c7 = await tool(U, 'day_card', { day: '2026-12-07' }, { now: '2026-12-10T12:00' });
  assert.deepEqual([c7.skip, c7.hero, c7.todos.done, c7.todos.total, c7.checkins[0].done], [false, 'heart', 1, 1, true]);
  assert.equal(c7.checkins[0].pose, 'sleepy'); // 卡片用打卡项存的姿势（早睡 → 困了，和网页同一套自动规则）
  const c8 = await tool(U, 'day_card', { day: '2026-12-08' }, { now: '2026-12-10T12:00' });
  assert.equal(c8.hero, 'sleepy');
  assert.equal(c8.date_label, '12月8日 周二');
  assert.equal((await tool(U, 'day_card', { day: '2026-12-01' }, { now: '2026-12-10T12:00' })).skip, true);
  assert.match((await tool(U, 'day_card', { day: '2026-12-11' }, { now: '2026-12-10T12:00' })).error, /^INVALID:/);
  // 网页 state 里补录的待办带证据
  const s = await req('/api/state', { as: U, now: '2026-12-10T12:00' });
  assert.equal(s.json.todos.find((x) => x.id === 'tWWWWWW2').ev.text, '下午打电话约好了');
  // 清空重来
  const r = await req('/api/reset', { as: U, method: 'POST', now: '2026-12-10T12:00' });
  assert.deepEqual([r.json.todos.length, r.json.habits.length], [0, 0]);
});

test('MCP: tool list, 小塔 acting for the owner sees the web data, Agent-own identity is NOT_LINKED, users isolated', async () => {
  const U = 'u-mcp';
  await req('/api/todos', { as: U, method: 'POST', now: '2026-12-10T08:00', body: { id: 'tMMMMMM1', name: '网页上记的事', date: '2026-12-10', time: '' } });
  const list = await mcp(U, 'tools/list');
  const names = list.json.result.tools.map((x) => x.name).sort();
  assert.deepEqual(names, [
    'add_checkin_item', 'add_todo', 'backfill_checkin', 'checkin', 'complete_todo', 'day_card', 'day_summary', 'delete_checkin_item', 'delete_todo',
    'list_checkin_items', 'list_today', 'reopen_todo', 'snooze_todo', 'undo_checkin', 'update_checkin_item', 'update_todo', 'week_summary', 'whoami',
  ]);
  assert.ok(!names.includes('bind_user'));
  assert.equal((await tool(U, 'whoami')).linked, true);
  const today = await tool(U, 'list_today', {}, { now: '2026-12-10T09:00' });
  assert.deepEqual(today.todo.map((x) => x.name), ['网页上记的事']);
  assert.equal(today.app_url, APP_URL);
  // 小塔记的，网页能看到
  const add = await tool(U, 'add_todo', { name: '给物业打电话', time: '15:00' }, { now: '2026-12-10T09:00' });
  assert.equal(add.todo.remind, true);
  const st = await req('/api/state', { as: U, now: '2026-12-10T09:00' });
  assert.ok(st.json.todos.some((x) => x.name === '给物业打电话' && x.pose === 'wave'));
  // 改、晚点、删
  const up = await tool(U, 'update_todo', { name: '给物业打电话', time: '16:00', note: '报修 6688' }, { now: '2026-12-10T09:00' });
  assert.equal(up.updated.time, '16:00');
  const sz = await tool(U, 'snooze_todo', { name: '给物业', later: '1h' }, { now: '2026-12-10T16:10' });
  assert.equal(sz.snoozed_to, '17:10');
  const sz5 = await tool(U, 'snooze_todo', { name: '给物业', minutes: 5 }, { now: '2026-12-10T17:10' });
  assert.equal(sz5.snoozed_to, '17:15');
  const szAt = await tool(U, 'snooze_todo', { name: '给物业', at: '09:00' }, { now: '2026-12-10T17:20' });
  assert.equal(szAt.snoozed_to, '明天 09:00');
  assert.equal(szAt.todo.snoozed_times, 3);
  assert.match((await tool(U, 'snooze_todo', { name: '给物业' })).error, /^INVALID:/);
  assert.equal((await tool(U, 'delete_todo', { name: '给物业打电话' })).deleted.name, '给物业打电话');
  // 打卡项增改删
  await tool(U, 'add_checkin_item', { name: '读书', remind: '21:30' }, { now: '2026-12-10T09:00' });
  const upd = await tool(U, 'update_checkin_item', { name: '读书', freq: 'weekly', times_per_week: 4 }, { now: '2026-12-10T09:00' });
  assert.equal(upd.updated.target, '每周 4 次');
  assert.equal((await tool(U, 'checkin', { name: '读书' }, { now: '2026-12-10T21:00' })).already, false);
  assert.equal((await tool(U, 'checkin', { name: '读书' }, { now: '2026-12-10T21:05' })).already, true);
  assert.equal((await tool(U, 'undo_checkin', { name: '读书' }, { now: '2026-12-10T21:06' })).undone_day, '2026-12-10');
  assert.equal((await tool(U, 'delete_checkin_item', { name: '读书' })).deleted.name, '读书');
  // 错误
  assert.match((await tool(U, 'complete_todo', { name: '没有这件事' })).error, /^NOT_FOUND:/);
  // Agent 自己的身份（没有主人）→ NOT_LINKED，带应用链接
  const own = await tool('agent-self', 'list_today', {}, { kind: 'agent', via: 'mcp' });
  assert.match(own.error, /^NOT_LINKED: .*xiaota-daka\.apps\.xiaota\.me/);
  assert.equal((await tool('agent-self', 'whoami', {}, { kind: 'agent', via: 'mcp' })).linked, false);
  // 别人的数据不可见、不可改
  const other = await tool('u-other-mcp', 'list_today', {}, { now: '2026-12-10T09:00' });
  assert.equal(other.todo.length, 0);
  assert.equal((await req('/api/todos/tMMMMMM1/complete', { as: 'u-other-mcp', method: 'POST' })).status, 404);
});

test('timezone setting changes what "today" is', async () => {
  const U = 'u-tz';
  let s = await req('/api/state', { as: U, now: '2026-12-10T23:30' });
  assert.equal(s.json.today, '2026-12-10');
  s = await req('/api/settings', { as: U, method: 'POST', now: '2026-12-10T23:30', body: { tz: 'Asia/Tokyo' } });
  assert.equal(s.json.today, '2026-12-11');
  assert.equal((await req('/api/settings', { as: U, method: 'POST', body: { tz: 'Mars/Base' } })).status, 400);
});
