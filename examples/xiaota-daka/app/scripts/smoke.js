// 线上冒烟测试（不登录的部分），每次部署后跑。按指南第 10 节「托管应用」各项：网关负责登录、PRM、/mcp 401；
// 源站（*.vercel.app）没有网关身份头就是匿名。登录后的检查（真实登录、写入、补录照片、登出）见 UI 测试。
// 用法：node scripts/smoke.js https://xiaota-daka.apps.xiaota.me [源站地址，如 https://<项目>.vercel.app]
const [URL_, ORIGIN] = process.argv.slice(2);
const U = (URL_ || 'https://xiaota-daka.apps.xiaota.me').replace(/\/$/, '');
let pass = 0, fail = 0;
const check = (name, cond, extra = '') => (cond ? (pass++, console.log(`PASS ${name}`)) : (fail++, console.log(`FAIL ${name} ${extra}`)));
const req = (url, init = {}) => fetch(url, { redirect: 'manual', ...init });

// 1. 没登录打开 → 网关登录
let r = await req(`${U}/`, { headers: { accept: 'text/html' } });
check('gateway: anonymous GET / → 302 /_opentag/login', r.status === 302 && /\/_opentag\/login\?next=/.test(r.headers.get('location') || ''), `${r.status} ${r.headers.get('location')}`);
r = await req(`${U}/index.html`, { headers: { accept: 'text/html' } });
check('gateway: anonymous /index.html → login (all pages need login)', r.status === 302 && /\/_opentag\/login/.test(r.headers.get('location') || ''), `${r.status}`);
// 2. 未登录写接口 → 401
r = await req(`${U}/api/todos`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"name":"x"}' });
check('gateway: anonymous write → 401', r.status === 401, `${r.status}`);
r = await req(`${U}/api/state`);
check('gateway: anonymous read API → 401', r.status === 401, `${r.status}`);
// 3. PRM（网关回答）
r = await req(`${U}/.well-known/oauth-protected-resource/mcp`);
const prm = r.status === 200 ? await r.json() : {};
check('PRM resource = <URL>/mcp', prm.resource === `${U}/mcp`, JSON.stringify(prm).slice(0, 200));
check('PRM opentag_auth_mode = agent', prm.opentag_auth_mode === 'agent');
check('PRM has opentag_client_id', typeof prm.opentag_client_id === 'string' && prm.opentag_client_id.length > 0);
// 4. /mcp 无令牌 / 假令牌 / 只带 Cookie → 401 + WWW-Authenticate
const mcpBody = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
const mcpH = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
for (const [name, extra] of [['no token', {}], ['fake token', { authorization: 'Bearer not-a-real-token' }], ['cookie only', { cookie: 'sid=abc; __Secure-better-auth.session_token=abc' }], ['forged identity header', { 'x-opentag-identity': 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.x' }]]) {
  r = await req(`${U}/mcp`, { method: 'POST', headers: { ...mcpH, ...extra }, body: mcpBody });
  check(`gateway /mcp ${name} → 401 + WWW-Authenticate`, r.status === 401 && /resource_metadata=/.test(r.headers.get('www-authenticate') || ''), `${r.status} ${r.headers.get('www-authenticate')}`);
}
// 5. 源站：没有网关签名的身份头 = 匿名
if (ORIGIN) {
  const O = ORIGIN.replace(/\/$/, '');
  r = await req(`${O}/api/health`);
  check('origin /api/health 200', r.status === 200, `${r.status}`);
  check('origin security headers (nosniff, frame)', r.headers.get('x-content-type-options') === 'nosniff' && !!r.headers.get('x-frame-options'));
  r = await req(`${O}/api/me`);
  check('origin /api/me anonymous → user null', r.status === 200 && (await r.json()).user === null);
  r = await req(`${O}/api/todos`, { method: 'POST', headers: { 'content-type': 'application/json', origin: O }, body: '{"name":"x"}' });
  check('origin write without identity → 401', r.status === 401, `${r.status}`);
  r = await req(`${O}/api/state`, { headers: { 'x-opentag-identity': 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4Iiwia2luZCI6InVzZXIiLCJ2aWEiOiJ3ZWIifQ.forged' } });
  check('origin forged X-OpenTag-Identity → anonymous 401', r.status === 401, `${r.status}`);
  r = await req(`${O}/mcp`, { method: 'POST', headers: mcpH, body: mcpBody });
  check('origin /mcp → 401', r.status === 401, `${r.status}`);
  r = await req(`${O}/api/todos`, { method: 'POST', headers: { 'content-type': 'text/plain', origin: 'https://evil.example' }, body: '{"name":"x"}' });
  check('origin cross-site form POST (foreign Origin + text/plain) → 403', r.status === 403, `${r.status}`);
  r = await req(`${O}/api/todos`, { method: 'POST', headers: { 'content-type': 'text/plain', origin: O }, body: '{"name":"x"}' });
  check('origin non-JSON body → 415', r.status === 415, `${r.status}`);
  r = await req(`${O}/api/bind-code`, { method: 'POST', headers: { 'content-type': 'application/json', origin: O }, body: '{}' });
  check('no bind-code endpoint (404)', r.status === 404, `${r.status}`);
  r = await req(`${O}/api/photos/p0123456789abcdef`);
  check('origin photo without identity → 401', r.status === 401, `${r.status}`);
  r = await req(`${O}/auth/login?next=/index.html`);
  check('origin /auth/login hands login to the gateway', r.status === 302 && /\/_opentag\/login/.test(r.headers.get('location') || ''), `${r.status} ${r.headers.get('location')}`);
  r = await req(`${O}/.well-known/oauth-protected-resource/mcp`);
  check('origin PRM → 404 (gateway answers PRM)', r.status === 404, `${r.status}`);
  r = await req(`${O}/index.html`);
  const html = r.status === 200 ? await r.text() : '';
  check('index.html Cache-Control no-cache', /no-cache/.test(r.headers.get('cache-control') || ''), r.headers.get('cache-control'));
  check('index.html title 小塔🦦打卡 + hashed assets + boot guard', /<title>小塔🦦打卡<\/title>/.test(html) && /app\.js\?v=[0-9a-f]{10}/.test(html) && /__bootFail/.test(html));
  check('index.html loads /auth/auto.js', /src="\/auth\/auto\.js"/.test(html));
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
