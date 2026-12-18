// 冒烟测试：网页 API + MCP 工具，跑在临时本地 SQLite 文件上，假 issuer 签 Agent JWT。
// 用法：npm test（不要在带着 TURSO_* 的 shell 里跑）。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { shareFacts } from '../public/poster.js';

const BASE = 'http://localhost:3000';
const dir = mkdtempSync(join(tmpdir(), 'baoji-test-'));
let issuerSrv, issuer, privateKey, app;

before(async () => {
  delete process.env.TURSO_AUTH_TOKEN;
  process.env.TURSO_DATABASE_URL = `file:${join(dir, 'test.db')}`;
  process.env.SESSION_SECRET = 'test-secret-test-secret-test-secret-0123';
  process.env.APP_PUBLIC_URL = BASE;
  process.env.OPENTAG_CLIENT_ID = 'test-client';
  process.env.OPENTAG_CLIENT_SECRET = 'test-client-secret';
  const kp = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
  privateKey = kp.privateKey;
  const jwk = { ...(await exportJWK(kp.publicKey)), kid: 'k1', alg: 'EdDSA', use: 'sig' };
  issuerSrv = createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/.well-known/openid-configuration') {
      return res.end(
        JSON.stringify({ issuer, jwks_uri: `${issuer}/jwks`, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, userinfo_endpoint: `${issuer}/userinfo` }),
      );
    }
    if (req.url === '/jwks') return res.end(JSON.stringify({ keys: [jwk] }));
    if (req.url === '/token' && req.method === 'POST') {
      let raw = '';
      req.on('data', (d) => (raw += d));
      req.on('end', async () => {
        const f = new URLSearchParams(raw);
        if (f.get('client_secret') !== 'test-client-secret' || f.get('client_id') !== 'test-client') {
          res.statusCode = 401;
          return res.end('{"error":"invalid_client"}');
        }
        const [sub, nonce] = f.get('code').split('~');
        const idToken = await new SignJWT({ nonce, name: `用户${sub}` })
          .setProtectedHeader({ alg: 'EdDSA', kid: 'k1' })
          .setIssuer(issuer)
          .setAudience('test-client')
          .setSubject(sub)
          .setIssuedAt()
          .setExpirationTime('5m')
          .sign(privateKey);
        res.end(JSON.stringify({ id_token: idToken, access_token: `at-${sub}`, token_type: 'Bearer' }));
      });
      return;
    }
    if (req.url === '/userinfo') {
      const sub = (req.headers.authorization || '').replace('Bearer at-', '');
      return res.end(JSON.stringify({ sub, name: `用户${sub}` }));
    }
    res.statusCode = 404;
    res.end('{}');
  });
  await new Promise((r) => issuerSrv.listen(0, '127.0.0.1', r));
  issuer = `http://127.0.0.1:${issuerSrv.address().port}`;
  process.env.OPENTAG_OAUTH_ISSUER = issuer;
  await (await import('../src/schema.js')).migrate();
  app = (await import('../src/index.js')).default;
});

after(() => {
  issuerSrv?.close();
  rmSync(dir, { recursive: true, force: true });
});

// ---------- helpers ----------
class Browser {
  cookie = '';
  async req(path, { method = 'GET', body, headers = {} } = {}) {
    const h = { origin: BASE, ...headers };
    if (this.cookie) h.cookie = this.cookie;
    if (body !== undefined) h['content-type'] = 'application/json';
    const res = await app.fetch(new Request(`${BASE}${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' }));
    for (const sc of res.headers.getSetCookie()) {
      const [kv] = sc.split(';');
      const name = kv.split('=')[0];
      const jar = new Map(this.cookie ? this.cookie.split('; ').map((x) => [x.split('=')[0], x]) : []);
      if (kv.endsWith('=') || /max-age=0/i.test(sc)) jar.delete(name);
      else jar.set(name, kv);
      this.cookie = [...jar.values()].join('; ');
    }
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {}
    return { status: res.status, json, text, headers: res.headers };
  }
  // 用假 openTag 走完整登录：/auth/login → 授权页地址（拿 state/nonce）→ /auth/callback
  async login(sub) {
    const go = await this.req('/auth/login?next=/index.html');
    assert.equal(go.status, 302);
    const url = new URL(go.headers.get('location'));
    assert.equal(url.origin + url.pathname, `${issuer}/authorize`);
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    const q = new URLSearchParams({ code: `${sub}~${url.searchParams.get('nonce')}`, state: url.searchParams.get('state'), iss: issuer });
    const cb = await this.req(`/auth/callback?${q}`);
    assert.equal(cb.headers.get('location'), '/index.html', cb.text);
    return (await this.req('/api/me')).json.user;
  }
}

// 主人在网页用 openTag 登录过，小塔拿到「代表主人」的令牌（sub = 主人在本应用的 openTag ID，和网页登录同一个）
async function linkedAgent(sub) {
  const b = new Browser();
  await b.login(`u-${sub}`);
  const tok = await sign(`u-${sub}`, { type: 'user' });
  return { tok, browser: b };
}

const sign = (sub, { aud = `${BASE}/mcp`, ttl = 600, type = 'agent' } = {}) =>
  new SignJWT({ opentag_subject_type: type, scope: 'mcp' })
    .setProtectedHeader({ alg: 'EdDSA', kid: 'k1' })
    .setIssuer(issuer)
    .setAudience(aud)
    .setSubject(sub)
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + ttl)
    .sign(privateKey);

let rpcId = 0;
async function mcp(token, method, params = {}, headers = {}) {
  const h = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-11-25', ...headers };
  if (token) h.authorization = `Bearer ${token}`;
  const res = await app.fetch(new Request(`${BASE}/mcp`, { method: 'POST', headers: h, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }) }));
  const text = await res.text();
  const payload = text.startsWith('{') ? text : text.split('\n').filter((l) => l.startsWith('data: ')).map((l) => l.slice(6)).pop();
  let json;
  try {
    json = JSON.parse(payload);
  } catch {}
  return { status: res.status, json, text, headers: res.headers };
}
async function call(token, name, args = {}) {
  const r = await mcp(token, 'tools/call', { name, arguments: args });
  const c = r.json?.result;
  const text = c?.content?.[0]?.text ?? r.text;
  let data;
  try {
    data = JSON.parse(text);
  } catch {}
  return { isError: !c || Boolean(c.isError), text, data };
}

// ---------- 网页 ----------
test('页面、健康检查、PRM', async () => {
  const b = new Browser();
  const root = await b.req('/');
  assert.equal(root.status, 302);
  assert.equal(root.headers.get('location'), '/auth/login?next=%2Findex.html'); // 没登录：直接去 openTag 登录
  assert.equal((await b.req('/api/health')).status, 200);
  const prm = await b.req('/.well-known/oauth-protected-resource/mcp');
  assert.equal(prm.json.resource, `${BASE}/mcp`);
  assert.equal(prm.json.opentag_auth_mode, 'agent');
  assert.deepEqual(prm.json.authorization_servers, [issuer]);
});

test('网页：openTag 登录、打卡、一天、一周、资料、退出', async () => {
  const b = new Browser();
  assert.equal((await b.req('/api/day')).status, 401);
  assert.equal((await b.req('/api/session', { method: 'POST', body: {} })).status, 404); // 没有匿名开户
  const me = await b.login('web-1');
  assert.equal(me.nickname, '用户web-1');
  // 同一个 openTag 身份再登录 = 同一个用户
  const again = new Browser();
  assert.equal((await again.login('web-1')).id, me.id);
  // 登录失败：取消授权 / state 不对
  const denied = await new Browser().req('/auth/callback?error=access_denied&state=x');
  assert.equal(denied.headers.get('location'), '/index.html?login_error=DENIED');
  const badState = new Browser();
  await badState.req('/auth/login');
  assert.equal((await badState.req('/auth/callback?code=a~b&state=wrong')).headers.get('location'), '/index.html?login_error=BAD_STATE');

  const p = await b.req('/api/profile', { method: 'POST', body: { nickname: '小明', kcal_goal: 1800, protein_goal: 120, plan_days: 4, timezone: 'Asia/Shanghai' } });
  assert.equal(p.status, 200);
  assert.equal((await b.req('/api/profile', { method: 'POST', body: { timezone: 'Mars/Base' } })).status, 400);
  const prof = (await b.req('/api/profile')).json;
  assert.equal(prof.profile.kcal_goal, 1800);
  const today = prof.today;

  const meal = await b.req('/api/checkins', { method: 'POST', body: { kind: 'meal', label: '午饭', data: { kcal: '600-800', macros: { protein: '30-40' } } } });
  assert.equal(meal.status, 201);
  assert.equal(meal.json.date, today);
  await b.req('/api/checkins', { method: 'POST', body: { kind: 'workout', label: '腿日', data: { minutes: 45, sport: 'strength' } } });
  assert.equal((await b.req('/api/checkins', { method: 'POST', body: { kind: 'meal' } })).status, 400);
  assert.equal((await b.req('/api/checkins', { method: 'POST', body: { kind: 'dance', label: 'x' } })).status, 400);

  const day = (await b.req('/api/day')).json;
  assert.equal(day.checkins.length, 2);
  assert.deepEqual(day.nutrition.kcal, { min: 600, max: 800, goal: 1800, recorded: 1, comparison: 'below' });
  assert.equal(day.nutrition.protein.min, 30);
  assert.equal(day.activity.minutes, 45);
  const rv = await b.req('/api/day', { method: 'POST', body: { summary: '午饭有蛋白质' } });
  assert.equal(rv.json.summary, '午饭有蛋白质');
  assert.equal((await b.req('/api/day', { method: 'POST', body: { tomorrow: '可以散步' } })).json.summary, rv.json.summary);
  const week = (await b.req('/api/week')).json;
  assert.equal(week.days.length, 7);
  assert.equal(week.stats.trained_days, 1);
  assert.deepEqual(week.days.find((x) => x.date === today).nutrition, day.nutrition);
  assert.equal(week.plan_days, 4);

  for (const path of ['/api/notes', '/api/history', '/manage.html']) assert.equal((await b.req(path)).status, 404);

  // 别人删不了我的
  const other = new Browser();
  await other.login('web-2');
  assert.equal((await other.req(`/api/checkins/${meal.json.id}`, { method: 'DELETE' })).status, 404);
  assert.equal((await other.req('/api/day')).json.checkins.length, 0);
  assert.equal((await b.req(`/api/checkins/${meal.json.id}`, { method: 'DELETE' })).status, 200);

  // 跨站 text/plain 表单 → 403
  const xs = await app.fetch(
    new Request(`${BASE}/api/checkins`, { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'text/plain', cookie: b.cookie }, body: '{}' }),
  );
  assert.equal(xs.status, 403);
  // 篡改 Cookie → 未登录
  const bad = new Browser();
  bad.cookie = b.cookie.replace(/sid=([^;]*?)(.)(;|$)/, (m, a, c, e) => `sid=${a}${c === 'A' ? 'B' : 'A'}${e}`);
  assert.equal((await bad.req('/api/day')).status, 401);

  await b.req('/api/logout', { method: 'POST', body: {} });
  assert.equal((await b.req('/api/day')).status, 401);
});

// ---------- MCP ----------
test('MCP 鉴权：无令牌 / 假令牌 / 错 aud / user 令牌 / 只带 Cookie → 401', async () => {
  const none = await mcp(null, 'tools/list');
  assert.equal(none.status, 401);
  assert.match(none.headers.get('www-authenticate'), /resource_metadata="http:\/\/localhost:3000\/\.well-known\/oauth-protected-resource\/mcp"/);
  assert.equal((await mcp('not-a-jwt', 'tools/list')).status, 401);
  assert.equal((await mcp(await sign('a1', { aud: 'https://other.example/mcp' }), 'tools/list')).status, 401);
  assert.equal((await mcp(await sign('a1', { type: 'client' }), 'tools/list')).status, 401);
  assert.equal((await mcp(await sign('a1', { ttl: 3600 }), 'tools/list')).status, 401);
  assert.equal((await mcp(null, 'tools/list', {}, { cookie: 'sid=abc' })).status, 401);
  assert.equal((await mcp(await sign('a1'), 'tools/list', {}, { origin: 'https://evil.example' })).status, 403);
});

test('MCP：工具列表、未绑定、打卡、复盘、计划，网页看到同一份', async () => {
  const fresh = await sign('agent-0');
  const init = await mcp(fresh, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '0' } });
  assert.equal(init.json.result.serverInfo.name, 'xiaota-meiri-baoji');
  const names = (await mcp(fresh, 'tools/list')).json.result.tools.map((t) => t.name);
  assert.ok(!names.includes('bind_user') && !names.includes('unbind_user'));
  for (const n of ['whoami', 'add_checkin', 'get_day', 'get_week', 'save_day_review', 'save_plan', 'join_leaderboard', 'get_leaderboard']) {
    assert.ok(names.includes(n), n);
  }

  for (const retired of ['submit_daily_update', 'add_dimension', 'add_note', 'set_activity_ranking']) {
    assert.ok(!names.includes(retired));
  }
  const nl = await call(fresh, 'add_checkin', { kind: 'meal', label: '早餐' });
  assert.ok(nl.isError);
  assert.match(nl.text, /^NOT_LINKED: 还没连上主人的账号：请主人打开每日薄肌 .*点「开始使用」/);
  assert.doesNotMatch(nl.text, /绑定码|bind_user/);

  const { tok, browser: b } = await linkedAgent('agent-1');
  const add = await call(tok, 'add_checkin', { kind: 'meal', label: '晚饭 · 一人份', time: '19:30', data: { kcal: '650-850', dishes: '牛肉饭 · 青菜', macros: { protein: '35-45' } } });
  assert.equal(add.isError, false, add.text);
  await call(tok, 'add_checkin', { kind: 'workout', label: '跑步', data: { minutes: 30, sport: 'run' } });
  const upd = await call(tok, 'update_checkin', { id: add.data.id, data: { kcal: '500-600', dishes: '牛肉饭' } });
  assert.equal(upd.data.data.kcal, '500-600');
  const day = await call(tok, 'get_day', {});
  assert.equal(day.data.nutrition.kcal.min, 500);
  assert.equal(day.data.nutrition.kcal.max, 600);
  assert.equal(day.data.activity.minutes, 30);
  const rv = await call(tok, 'save_day_review', { summary: '跑完了', tomorrow: '早餐加个蛋' });
  assert.equal(rv.data.summary, '跑完了');
  const wk = await call(tok, 'save_week_review', { best: '跑了三次', next: '早点睡' });
  assert.equal(wk.isError, false, wk.text);
  assert.equal((await call(tok, 'get_week', {})).data.review.best, '跑了三次');
  const p1 = await call(tok, 'save_plan', { kind: 'workout', title: '一周三练', content: '周一 腿\n周三 推\n周五 拉' });
  const p2 = await call(tok, 'save_plan', { kind: 'workout', title: '一周三练', content: '周一 腿\n周三 推\n周六 拉', change_note: '周五改周六' });
  assert.equal(p1.data.version, 1);
  assert.equal(p2.data.version, 2);
  const plans = await call(tok, 'get_plans', { history: true });
  assert.equal(plans.data.workout.current.version, 2);
  assert.equal(plans.data.workout.history.length, 1);

  // 网页上看到的就是 Agent 记的
  const seen = (await b.req('/api/day')).json;
  assert.equal(seen.checkins.length, 2);
  assert.equal(seen.review.tomorrow, '早餐加个蛋');
  assert.equal((await b.req('/api/plans')).json.plans.workout.current.version, 2);
});

test('MCP：小塔代表主人（没有绑定码）：网页先登录的主人 / 只用微信的主人 / 旧绑定只读', async () => {
  const b = new Browser();
  await b.login('owner-1');
  await b.req('/api/checkins', { method: 'POST', body: { kind: 'weight', data: { kg: 61.5 } } });
  assert.equal((await b.req('/api/bind-code', { method: 'POST', body: {} })).status, 404);
  assert.equal('linked_agents' in (await b.req('/api/profile')).json, false);

  const tok = await sign('owner-1', { type: 'user' });
  assert.equal((await call(tok, 'get_day', {})).data.checkins.find((c) => c.kind === 'weight').data.kg, 61.5);
  const me = await call(tok, 'whoami');
  assert.equal(me.data.linked, true);
  assert.equal(me.data.nickname, '用户owner-1');
  assert.match((await call(tok, 'bind_user', { code: 'AAAA-AAAA' })).text, /bind_user/); // 工具不存在

  // 只用微信、还没打开过网页的主人：第一次调用就建好账号，之后网页登录看到同一份
  const tok2 = await sign('owner-2', { type: 'user' });
  assert.equal((await call(tok2, 'add_checkin', { kind: 'weight', data: { kg: 70 } })).isError, false);
  const b2 = new Browser();
  await b2.login('owner-2');
  assert.equal((await b2.req('/api/day')).json.checkins.length, 1);

  // 以前用绑定码绑过的 Agent（旧 agent_links 行）还能读到，但不再写新的绑定
  const { db } = await import('../src/db.js');
  const uid = (await b.req('/api/me')).json.user.id;
  await db().execute({ sql: 'INSERT INTO baoji_agent_links (agent_sub, user_id, created_at) VALUES (?, ?, ?)', args: ['old-agent', uid, Date.now()] });
  assert.equal((await call(await sign('old-agent'), 'get_day', {})).data.checkins.find((c) => c.kind === 'weight').data.kg, 61.5);
});

test('运动榜创建不代表同意，按名称加入，榜名唯一，默认榜按需创建', async () => {
  const { tok, browser } = await linkedAgent('lb-create');
  const input = { name: '骑车小队', timezone: 'Asia/Shanghai' };
  const board = await call(tok, 'create_leaderboard', input);
  assert.equal(board.isError, false, board.text);
  assert.match((await call(tok, 'create_leaderboard', { ...input, name: ' 骑车小队 ' })).text, /^NAME_TAKEN/);
  assert.match((await call(tok, 'join_leaderboard', { name: '不存在', display_name: '小A' })).text, /^NOT_FOUND/);
  assert.match((await call(tok, 'get_leaderboard', { name: input.name, period: 'week' })).text, /^NOT_MEMBER/);
  const list = (await browser.req('/api/leaderboards')).json;
  assert.deepEqual(list.boards, []);
  const joined = await browser.req('/api/leaderboards/join', { method: 'POST', body: { name: list.default_name, display_name: '小A' } });
  assert.equal(joined.status, 200);
  assert.equal((await call(tok, 'list_my_leaderboards')).data[0].display_name, '小A');
});

test('照片估餐：重试不重复，按字段纠正，区间和未知值在网页与聊天一致', async () => {
  const { tok, browser } = await linkedAgent('nutrition');
  const profile = await call(tok, 'update_profile', { protein_goal: 100, carb_goal: 210, fat_goal: 65, kcal_goal: 2000 });
  assert.equal(profile.data.carb_goal, 210);
  const input = {
    kind: 'meal', label: '午餐', submission_id: 'lunch-1',
    data: { dishes: '牛肉饭', source: 'photo', kcal: '约 600–800 千卡', macros: { protein: '30-40', carb: 90, fat: 20 } },
  };
  const [a, b] = await Promise.all([call(tok, 'add_checkin', input), call(tok, 'add_checkin', input)]);
  assert.equal(a.isError, false, a.text);
  assert.equal(a.data.id, b.data.id);
  assert.match((await call(tok, 'add_checkin', { ...input, label: '晚餐' })).text, /^CONFLICT/);
  const revised = await call(tok, 'update_checkin', { id: a.data.id, data: { dishes: '牛肉饭 · 半碗米饭', kcal: '500-650', macros: { carb: 55 } } });
  assert.deepEqual(revised.data.data.macros, { protein: '30-40', carb: 55, fat: 20 });
  const extra = { kind: 'meal', data: { kcal: 450, macros: { protein: '65–70', fat: 0 } } };
  assert.equal((await browser.req('/api/checkins', { method: 'POST', body: extra })).status, 201);
  const d = (await call(tok, 'get_day')).data;
  assert.equal(d.checkins.length, 2);
  assert.equal(d.nutrition.meals, 2);
  assert.deepEqual(d.nutrition.protein, { min: 95, max: 110, goal: 100, recorded: 2, comparison: 'within_range' });
  assert.deepEqual(d.nutrition.kcal, { min: 950, max: 1100, goal: 2000, recorded: 2, comparison: 'below' });
  assert.equal(d.nutrition.carb.comparison, null);
  assert.equal(d.nutrition.fat.recorded, 2);
  assert.deepEqual((await browser.req('/api/day')).json.nutrition, d.nutrition);
  await browser.req('/api/profile', { method: 'POST', body: { kcal_goal: null } });
  const newer = (await call(tok, 'get_day')).data;
  assert.equal(newer.nutrition.kcal.goal, null);
  assert.equal(newer.nutrition.protein.goal, 100);
  assert.equal((await call(tok, 'get_day', { date: '2020-01-01' })).data.nutrition.protein.goal, null);
  const other = await linkedAgent('other-nutrition');
  const another = await call(other.tok, 'add_checkin', input);
  assert.notEqual(another.data.id, a.data.id);
  assert.match((await call(other.tok, 'update_checkin', { id: a.data.id, data: { kcal: 0 } })).text, /^NOT_FOUND/);
  for (const kcal of [-2, '400-200', '200g', '1500 千焦', '3份', false]) {
    assert.match((await call(tok, 'add_checkin', { kind: 'meal', data: { kcal } })).text, /^INVALID/);
  }
});

test('运动：弹性安排跨周只算一次，网页记完聊天可见；撤销、改期、版本冲突和隔离', async () => {
  const { tok, browser } = await linkedAgent('routine');
  const sessions = [
    { key: 'run-1', type: 'cardio', title: '轻松跑', date: '2020-12-12', until: '2020-12-15', minutes: 30 },
    { key: 'a-1', type: 'strength', title: '上肢', detail: '划船 3×8', date: '2020-12-14' },
    { key: 'off', type: 'rest', title: '完全休息', date: '2020-12-16' },
  ];
  const plan = { kind: 'workout', title: '跑步和力量', content: '有空跑一次', sessions, submission_id: 'cycle', base_version: 0 };
  const save = await call(tok, 'save_plan', plan);
  assert.equal(save.isError, false, save.text);
  assert.equal((await call(tok, 'save_plan', plan)).data.version, 1);
  assert.match((await call(tok, 'save_plan', { ...plan, submission_id: 'other' })).text, /^CONFLICT/);
  const day = (date) => call(tok, 'get_day', { date }).then((r) => r.data);
  assert.equal((await day('2020-12-11')).sessions.length, 0);
  assert.equal((await day('2020-12-14')).sessions.length, 2);
  const run = { date: '2020-12-13', kind: 'workout', label: '小区慢跑', session_key: 'run-1', data: { minutes: 22 } };
  const other = await linkedAgent('other-routine');
  assert.match((await call(other.tok, 'add_checkin', run)).text, /^SESSION_CHANGED/);
  assert.match((await call(tok, 'add_checkin', { ...run, date: '2020-12-10' })).text, /^SESSION_CHANGED/);
  assert.match((await call(tok, 'add_checkin', { ...run, date: '2020-12-16', session_key: 'off' })).text, /^SESSION_CHANGED/);
  const logged = await browser.req('/api/checkins', { method: 'POST', body: run });
  assert.equal(logged.status, 201, logged.text);
  assert.match((await call(tok, 'add_checkin', run)).text, /^ALREADY_LOGGED/);
  assert.equal((await day('2020-12-15')).sessions[0].logged_on, run.date);
  const week = (await call(tok, 'get_week', { date: '2020-12-15' })).data;
  assert.equal(week.sessions.length, 3);
  assert.equal(week.stats.trained_days, 0);
  assert.equal((await day(run.date)).activity.minutes, 22);
  await call(tok, 'delete_checkin', { id: logged.json.id });
  assert.equal((await day('2020-12-15')).sessions[0].logged_on, null);
  const second = { kind: plan.kind, title: plan.title, content: '按体感调整', base_version: 1 };
  assert.equal((await call(tok, 'save_plan', second)).data.version, 2);
  assert.deepEqual((await browser.req('/api/plans')).json.plans.workout.current.sessions, sessions);
  const moved = [{ ...sessions[1], date: '2020-12-18' }];
  assert.equal((await call(tok, 'save_plan', { ...second, base_version: 2, sessions: moved })).data.version, 3);
  assert.equal((await day('2020-12-14')).sessions.length, 0);
  assert.equal((await day('2020-12-18')).sessions[0].title, '上肢');
  for (const bad of [[sessions[1], sessions[1]], [{ ...sessions[0], until: '2020-12-01' }], [{ ...sessions[1], date: '2026-02-30' }]]) {
    assert.ok((await call(tok, 'save_plan', { ...second, base_version: 3, sessions: bad })).isError);
  }
});

test('恢复：按醒来日期，午睡单列，同一晚重复不相加，缺记录不计入周平均', async () => {
  const { tok, browser } = await linkedAgent('rest');
  const date = '2020-12-10';
  const sleep = (data) => call(tok, 'add_checkin', { date, kind: 'sleep', data });
  assert.match((await sleep({ hours: 27 })).text, /^INVALID/);
  assert.match((await sleep({ energy: 'tired' })).text, /^INVALID/);
  await sleep({ hours: 6.5, energy: 'low' });
  await sleep({ hours: 0.5, sleep_type: 'nap' });
  const d = (await browser.req('/api/day?date=' + date)).json;
  assert.deepEqual(d.recovery, { hours: 6.5, multiple_readings: false, energy: 'low', nap_hours: 0.5 });
  assert.equal(d.nutrition.kcal.min, null);
  const w = (await call(tok, 'get_week', { date })).data;
  assert.equal(w.stats.average_sleep_hours, 6.5);
  assert.equal(w.stats.sleep_nights, 1);
  await sleep({ hours: 7 });
  const after = (await call(tok, 'get_day', { date })).data;
  assert.equal(after.recovery.hours, null);
  assert.equal(after.recovery.multiple_readings, true);
  assert.equal((await call(tok, 'get_week', { date })).data.stats.average_sleep_hours, null);
  assert.deepEqual(await (await import('../src/schema.js')).migrate(), []);
});

test('今日页只给本人，能同步助手的修改，分享不暴露正文、营养值、评分或睡眠', async () => {
  assert.equal((await new Browser().req('/api/overview')).status, 401);
  const { tok, browser } = await linkedAgent('cover');
  const other = await linkedAgent('cover-other');
  const me = await call(tok, 'update_profile', { timezone: 'Asia/Singapore' });
  assert.equal(me.isError, false, me.text);
  const meal = await call(tok, 'add_checkin', { kind: 'meal', label: '私密菜名', data: { kcal: '580-660' } });
  assert.equal(meal.isError, false, meal.text);
  await call(tok, 'add_checkin', { kind: 'meal', label: '咖啡' });
  await call(tok, 'add_checkin', { kind: 'workout', data: { minutes: 23 } });
  await call(tok, 'add_checkin', { kind: 'sleep', data: { hours: 6.5 } });
  const result = await browser.req('/api/overview');
  assert.equal(result.status, 200, result.text);
  assert.equal(result.headers.get('cache-control'), 'private, no-store');
  assert.doesNotMatch(result.text, /playbook|scoring|avg_score/);
  const { day, week } = result.json;
  assert.deepEqual(day, (await call(tok, 'get_day')).data);
  assert.deepEqual(week, (await call(tok, 'get_week')).data);
  assert.equal(day.nutrition.meals, 2);
  assert.equal(day.recovery.hours, 6.5);
  assert.equal(week.days.find((d) => d.date === day.date).meals, 2);
  const range = [week.week_start, week.week_end].map((s) => s.slice(5).replace('-', '.')).join(' – ');
  assert.deepEqual(shareFacts(week, 'meal'), { range, count: 1 });
  assert.deepEqual(shareFacts(week, 'run'), { range, count: 1, active: week.days.map((d) => d.date === day.date), minutes: 23 });
  const empty = await other.browser.req('/api/overview');
  assert.doesNotMatch(empty.text, /私密/);
  assert.equal(shareFacts(empty.json.week, 'meal'), null);
  assert.equal(shareFacts(empty.json.week, 'run'), null);
  await call(tok, 'update_checkin', { id: meal.data.id, data: { kcal: 480 } });
  assert.equal((await browser.req('/api/overview')).json.day.nutrition.kcal.min, 480);
});

test('运动量以实际训练为准，换练、临时加练、目标、估算和手表补录不依赖计划', async () => {
  const { tok, browser } = await linkedAgent('actual');
  const today = (await call(tok, 'get_day')).data.date;
  const pref = await call(tok, 'update_profile', { weekly_active_kcal_goal: 400 });
  assert.equal(pref.data.weekly_active_kcal_goal, 400);
  const session = { key: 'push', type: 'strength', title: '卧推', date: today, minutes: 40, movements: [{ name: '卧推', sets: 4, reps: 8, kg: 20 }] };
  const plan = await call(tok, 'save_plan', { kind: 'workout', title: '周计划', content: '力量', sessions: [session] });
  assert.equal(plan.isError, false, plan.text);
  const week = async () => (await call(tok, 'get_week')).data;
  assert.equal((await week()).activity.active_kcal.min, null);
  const a = await call(tok, 'add_checkin', { kind: 'workout', session_key: 'push', data: { sport: '骑车', minutes: 30, met: 6 } });
  assert.equal(a.isError, false, a.text);
  const b = await call(tok, 'add_checkin', { kind: 'workout', data: { sport: '力量', minutes: 28, active_kcal: '170-210', movements: [{ name: '哑铃卧推', kg: 12.5, sets: 2, reps: 10 }] } });
  assert.equal(b.isError, false, b.text);
  assert.equal((await week()).activity.active_kcal.comparison, null);
  const edit = await call(tok, 'update_checkin', { id: a.data.id, data: { active_kcal: 210, active_kcal_source: 'device' } });
  assert.equal(edit.data.data.sport, '骑车');
  const w = await week();
  assert.equal(w.stats.minutes, 58);
  assert.equal(w.sessions[0].movements[0].sets, 4);
  assert.deepEqual(w.activity.active_kcal, { min: 380, max: 420, recorded: 2, estimated: true, goal: 400, comparison: 'uncertain' });
  assert.deepEqual(w.activity.met_minutes, { value: 180, recorded: 1 });
  assert.deepEqual((await browser.req('/api/overview')).json.week.activity, w.activity);
  await call(tok, 'update_checkin', { id: a.data.id, session_key: null });
  assert.deepEqual((await week()).activity, w.activity);
  await call(tok, 'update_checkin', { id: b.data.id, data: { active_kcal: 205, active_kcal_source: 'device' } });
  assert.equal((await week()).activity.active_kcal.comparison, 'reached');
  assert.equal((await call(tok, 'get_week', { date: '2020-01-01' })).data.activity.active_kcal.goal, null);
  await call(tok, 'update_profile', { weekly_active_kcal_goal: null });
  assert.equal((await week()).activity.active_kcal.goal, null);
  for (const data of [{ minutes: 10, met: -1 }, { met: 4 }, { movements: [] }, { active_kcal: '300-100' }, { movements: [{ name: '深蹲', reps: -5 }] }]) {
    assert.ok((await call(tok, 'add_checkin', { kind: 'workout', data })).isError);
  }
});

test('更换项目后旧估算不沿用，运动时长不完整时只分享天数', async () => {
  const { tok } = await linkedAgent('change-sport');
  const data = { minutes: 30, sport: '跑步', active_kcal: 180, active_kcal_source: 'estimate', met: 6 };
  const original = await call(tok, 'add_checkin', { kind: 'workout', data });
  const updated = await call(tok, 'update_checkin', { id: original.data.id, data: { sport: '散步' } });
  assert.deepEqual(updated.data.data, { minutes: 30, sport: '散步' });
  await call(tok, 'add_checkin', { kind: 'workout', label: '打球' });
  const week = (await call(tok, 'get_week')).data;
  assert.equal(week.activity.minutes_recorded, 1);
  assert.equal(week.stats.minutes, 30);
  assert.equal(shareFacts(week, 'run').minutes, 0);
  assert.equal(shareFacts(week, 'run').count, 1);
});

test('运动量榜独立同意，入榜前不倒灌，改记重算、同分并列、退出清除，榜外不可读', async () => {
  const a = await linkedAgent('effort-a');
  const b = await linkedAgent('effort-b');
  const stranger = await linkedAgent('effort-c');
  const board = await call(a.tok, 'create_leaderboard', { name: '试跑小组', timezone: 'Asia/Shanghai' });
  const ref = { leaderboard_id: board.data.leaderboard_id };
  const read = (x, period = 'week') => call(x.tok, 'get_leaderboard', { ...ref, period });
  const enter = (x, display_name) => call(x.tok, 'join_leaderboard', { ...ref, display_name });
  const train = (x, data) => call(x.tok, 'add_checkin', { kind: 'workout', body: '不要泄露', data });
  assert.match((await read(stranger)).text, /^NOT_MEMBER/);
  await train(a, { minutes: 10, met: 10 });
  await train(b, { minutes: 10, met: 8 });
  await enter(a, '甲');
  await enter(b, '乙');
  assert.deepEqual((await read(a)).data.entries, []);
  await train(b, { minutes: 20, met: 6 });
  await train(b, { minutes: 50, active_kcal: 320 });
  const log = await train(a, { minutes: 30, met: 4, active_kcal: 116 });
  await enter(a, '甲');
  const tied = await read(a, 'day');
  assert.equal(tied.isError, false, tied.text);
  assert.deepEqual(tied.data.entries.map((e) => e.rank), [1, 1]);
  assert.deepEqual(tied.data.entries.find((e) => e.me), { rank: 1, score: 120, display_name: '甲', me: true });
  assert.doesNotMatch(tied.text, /不要泄露|active_kcal|user_id/);
  await call(a.tok, 'update_checkin', { id: log.data.id, data: { minutes: 15 } });
  const url = '/api/leaderboards/ranking?id=' + ref.leaderboard_id + '&period=week';
  assert.equal((await stranger.browser.req(url)).status, 403);
  assert.deepEqual((await a.browser.req(url)).json.entries.map((e) => e.score), [120, 60]);
  await call(b.tok, 'leave_leaderboard', ref);
  assert.match((await read(b)).text, /^NOT_MEMBER/);
  assert.equal((await read(a)).data.entries.length, 1);
  await call(a.tok, 'leave_leaderboard', ref);
  assert.deepEqual((await call(a.tok, 'list_my_leaderboards')).data, []);
  await enter(a, '甲');
  assert.deepEqual((await read(a)).data.entries, []);
});

test('指标分开生效，修改天数不抹掉热量，点评不产生记录', async () => {
  const { tok } = await linkedAgent('goal-changes');
  await call(tok, 'update_profile', { weekly_active_kcal_goal: 600, plan_days: 2, protein_goal: 95 });
  await call(tok, 'update_profile', { plan_days: 3 });
  const current = (await call(tok, 'get_week')).data;
  assert.equal(current.plan_days, 3);
  assert.equal(current.activity.active_kcal.goal, 600);
  assert.equal(current.activity.minutes, null);
  await call(tok, 'save_day_review', { date: '2020-06-01', summary: '休息一下' });
  const past = (await call(tok, 'get_week', { date: '2020-06-01' })).data;
  assert.equal(past.plan_days, null);
  assert.equal(past.stats.logged_days, 0);
  assert.equal(past.days[0].nutrition.protein.goal, null);
  assert.equal(past.days[0].activity.workouts, 0);
});

test('自由描述可以单独记，结构化指标按种类校验，不截断动作、不把照片或位置写入指标', async () => {
  const { tok } = await linkedAgent('facts');
  for (const [kind, data] of [
    ['meal', { minutes: 2 }], ['meal', { source: 'photo' }], ['meal', { macros: { proten: 35 } }],
    ['workout', { photo: 'https://example.org', location: 'home' }], ['workout', { movements: Array(51).fill({ name: '跑' }) }],
    ['workout', { distance_km: -1 }], ['sleep', { sleep_type: 'nap' }], ['weight', { kg: -2 }], ['water', { ml: 0 }],
  ]) assert.match((await call(tok, 'add_checkin', { kind, data })).text, /^INVALID/);
  const note = await call(tok, 'add_checkin', { kind: 'workout', body: '傍晚跑了一圈' });
  assert.equal(note.isError, false, note.text);
  const change = await call(tok, 'update_checkin', { id: note.data.id, data: { distance_km: 2.5 } });
  assert.equal(change.data.data.distance_km, 2.5);
  const week = (await call(tok, 'get_week')).data;
  assert.equal(week.activity.workouts, 1);
  assert.equal(week.activity.active_kcal.min, null);
});

test('未来的安排可以查看和改期，不能变成今天的进度', async () => {
  const { tok } = await linkedAgent('future');
  const date = '2099-04-01';
  const sessions = [{ key: 'a', date, title: '骑车', type: 'cardio', minutes: 20 }];
  const plan = await call(tok, 'save_plan', { kind: 'workout', title: '假期', content: '出去骑', sessions });
  assert.equal(plan.isError, false, plan.text);
  assert.match((await call(tok, 'add_checkin', { kind: 'workout', date, data: { minutes: 20 } })).text, /^FUTURE_DATE/);
  const event = await call(tok, 'add_checkin', { kind: 'workout', data: { sport: '散步' } });
  assert.match((await call(tok, 'update_checkin', { id: event.data.id, date })).text, /^FUTURE_DATE/);
  const future = (await call(tok, 'get_day', { date })).data;
  assert.equal(future.sessions.length, 1);
  assert.equal(future.activity.workouts, 0);
});

test('周复盘只改传入的字段，网页和聊天一致', async () => {
  const { tok, browser: b } = await linkedAgent('week-review');
  const date = '2021-03-03';
  await call(tok, 'save_week_review', { date, summary: '这周练了三次', best: '周六跑完五公里', next: '早点睡' });
  const partial = await call(tok, 'save_week_review', { date, next: '周三改成游泳' });
  assert.equal(partial.isError, false, partial.text);
  assert.deepEqual(partial.data, { week_start: '2021-03-01', summary: '这周练了三次', best: '周六跑完五公里', next: '周三改成游泳' });
  const web = await b.req('/api/week', { method: 'POST', body: { date, best: '' } });
  assert.equal(web.json.best, null);
  assert.equal(web.json.summary, '这周练了三次');
  const review = (await call(tok, 'get_week', { date })).data.review;
  assert.deepEqual(review, { summary: '这周练了三次', best: null, next: '周三改成游泳' });
});

test('身体：体重和体脂按天取最后一次，周平均、变化和目标，网页同一份', async () => {
  const { tok, browser: b } = await linkedAgent('body');
  const add = (date, data, time) => call(tok, 'add_checkin', { kind: 'weight', date, time, data });
  for (const [date, data, time] of [
    ['2021-03-01', { kg: 70.4, body_fat_pct: 25 }, '07:30'], ['2021-03-01', { kg: 70 }, '21:00'],
    ['2021-03-03', { kg: 69.6 }], ['2021-03-09', { body_fat_pct: 24.2 }], ['2021-03-10', { kg: 69.1, body_fat_pct: 24 }],
  ]) assert.equal((await add(date, data, time)).isError, false);
  await call(tok, 'add_checkin', { kind: 'meal', date: '2021-03-02', label: '午餐' });
  for (const data of [{ body_fat_pct: 90 }, { kg: 900 }, { bmi: 22 }]) assert.match((await add('2021-03-02', data)).text, /^INVALID/);

  const goal = await call(tok, 'update_profile', { weight_goal: 66.55, body_fat_goal: 20 });
  assert.equal(goal.data.weight_goal, 66.6);
  assert.match((await call(tok, 'update_profile', { body_fat_goal: 1 })).text, /body_fat_goal/);
  assert.match((await b.req('/api/profile', { method: 'POST', body: { weight_goal: 10 } })).json.message, /目标体重/);
  const trend = (await call(tok, 'get_body_trend', { from: '2021-03-01', to: '2021-03-14' })).data;
  assert.deepEqual(trend.points, [
    { date: '2021-03-01', kg: 70, body_fat_pct: 25 }, { date: '2021-03-03', kg: 69.6, body_fat_pct: null },
    { date: '2021-03-09', kg: null, body_fat_pct: 24.2 }, { date: '2021-03-10', kg: 69.1, body_fat_pct: 24 },
  ]);
  assert.deepEqual(trend.weeks, [
    { week_start: '2021-03-01', kg: 69.8, kg_days: 2, body_fat_pct: 25, body_fat_days: 1 },
    { week_start: '2021-03-08', kg: 69.1, kg_days: 1, body_fat_pct: 24.1, body_fat_days: 2 },
  ]);
  assert.deepEqual(trend.latest, { kg: { date: '2021-03-10', value: 69.1 }, body_fat_pct: { date: '2021-03-10', value: 24 } });
  assert.deepEqual(trend.change, { kg: -0.9, body_fat_pct: -1 });
  // Targets set today are not back-dated onto 2021.
  assert.deepEqual(trend.targets, { weight_goal: null, body_fat_goal: null });
  assert.deepEqual((await call(tok, 'get_body_trend', {})).data.targets, { weight_goal: 66.6, body_fat_goal: 20 });
  assert.deepEqual((await b.req('/api/body?from=2021-03-01&to=2021-03-14')).json, trend);
  assert.match((await call(tok, 'get_body_trend', { from: '2019-01-01', to: '2021-03-14' })).text, /^INVALID/);
  const stranger = await linkedAgent('body-2');
  assert.deepEqual((await call(stranger.tok, 'get_body_trend', { from: '2021-03-01', to: '2021-03-14' })).data.points, []);
  assert.equal((await new Browser().req('/api/body')).status, 401);
});

test('身体趋势图：少于两天不画，周平均和目标线只来自数字', async () => {
  const { trendSvg, bodySummary, changeText, metrics } = await import('../public/body.js');
  const body = {
    from: '2021-03-01', to: '2021-03-14',
    points: [{ date: '2021-03-01', kg: 70, body_fat_pct: 25 }, { date: '2021-03-10', kg: 69.1, body_fat_pct: null }],
    weeks: [{ week_start: '2021-03-01', kg: 70, body_fat_pct: 25 }, { week_start: '2021-03-08', kg: 69.1, body_fat_pct: null }],
    latest: { kg: { date: '2021-03-10', value: 69.1 }, body_fat_pct: { date: '2021-03-01', value: 25 } },
    change: { kg: -0.9, body_fat_pct: null },
  };
  const svg = trendSvg(body, 'kg', { goal: 66.6 });
  assert.match(svg, /^<svg[^>]*viewBox="0 0 340 168"/);
  assert.equal((svg.match(/<polyline/g) || []).length, 2);
  assert.match(svg, /目标 66.6/);
  assert.doesNotMatch(svg, /NaN|undefined|script/);
  assert.equal(trendSvg(body, 'body_fat_pct'), '');
  assert.deepEqual(bodySummary(body), ['体重 69.1 公斤', '体脂率 25%']);
  assert.equal(changeText(body, metrics[0]), '比区间开头少 0.9 公斤');
});
