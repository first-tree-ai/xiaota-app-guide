// @xiaota/miniapp-auth：小塔 Mini App 共用的登录 / Agent 鉴权（小塔代表主人）模块。
// 一个应用调用一次 createMiniappAuth(...)，拿到它需要的全部中间件、路由和函数。
// 默认值 = 各应用 2026-12 时的现有行为（Cookie 名、路径、有效期、错误码、表名后缀都没变），
// 所以应用换成本模块后，已登录的会话继续有效。0.2.0 起没有绑定码：主人在小程序登录并点「允许」后小塔直接用主人的账号。
// 0.3.0 起有两种模式，按环境变量自动选（见 gateway.js）：
// - 网关模式（平台托管应用，有 OPENTAG_IDENTITY_KEY / OPENTAG_APP_ID / OPENTAG_APP_URL）：登录、/mcp 令牌、PRM 都归应用网关，
//   本模块只校验网关的 X-OpenTag-Identity 头；/auth/login、/auth/logout 跳到网关的 /_opentag/login、/_opentag/logout。
// - 旧模式（自建 Vercel 的旧应用）：本模块自己做「用 openTag 登录」（OAuth）和 /mcp 的 Bearer 校验，和 0.2.0 一样。
import { Hono } from 'hono';
import { getSignedCookie, setSignedCookie, deleteCookie } from 'hono/cookie';
import { loginConfig, startLogin, finishLogin, safeNext, randomToken, LoginError } from './login.js';
import { agentConfig, protectedResourceMetadata, verifyAgentToken, authenticateMcpRequest, MCP_PATH } from './agent.js';
import { linksApi, sha256Hex } from './links.js';
import { rateLimitMiddleware, agentRate, clientIp } from './ratelimit.js';
import { authTablesSql, checkAuthSchema, deleteUserStatements } from './schema.js';
import { gatewayConfig, readGatewayIdentity, GATEWAY_LOGIN_PATH, GATEWAY_LOGOUT_PATH } from './gateway.js';

export class MiniappAuthError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const LOGIN_ERRORS = {
  DENIED: '你取消了授权',
  BAD_STATE: '登录已过期，请重新登录',
  NOT_CONFIGURED: '应用还没配置 openTag 登录',
};

/**
 * @param {object} o
 * @param {string} o.tablePrefix           表前缀，如 'cycle_'（必填）
 * @param {() => object} o.db              返回 @libsql/client 客户端（execute / batch）的函数（必填）
 * @param {(code: string, message: string) => Error} [o.makeError]  业务错误（NOT_LINKED / RATE_LIMITED）用哪个类抛
 * @param {object} [o.env]                 环境变量来源，默认 process.env（每次请求时读取）
 * @param {string} [o.cookieName='sid']    会话 Cookie
 * @param {string} [o.txCookieName='ot_login']  登录进行中的 Cookie（path = authPath）
 * @param {number} [o.sessionTtlSec=30天]
 * @param {string} [o.authPath='/auth']    login / callback 挂载的路径（回调 = APP_PUBLIC_URL + authPath + /callback）
 * @param {string} [o.homePath='/index.html']  登录成功默认跳回 / 登录失败带 ?login_error= 跳回的页面
 * @param {string} [o.sessionSecretEnv='SESSION_SECRET']
 * @param {object} [o.messages]            { notLinked }：小塔还没连上主人账号时的提示（字符串或返回字符串的函数）
 * @param {string} [o.resourceName]        PRM 的 resource_name（应用中文名）
 * @param {string[]} [o.audiences]         Agent JWT 额外允许的 aud（默认只认 APP_PUBLIC_URL + /mcp）
 * @param {object} [o.deps]                测试用：{ fetch, jwks } 换成假的 openTag
 */
export function createMiniappAuth(o) {
  if (!o?.tablePrefix || !/^[a-z0-9_]+_$/.test(o.tablePrefix)) throw new Error('tablePrefix must look like "cycle_"');
  if (!o.db) throw new Error('db is required');
  const t = (name) => `${o.tablePrefix}${name}`;
  const getDb = typeof o.db === 'function' ? o.db : () => o.db;
  const makeError = o.makeError ?? ((code, message) => new MiniappAuthError(code, message));
  const env = () => o.env ?? process.env;
  const deps = o.deps ?? {};
  const COOKIE = o.cookieName ?? 'sid';
  const TX_COOKIE = o.txCookieName ?? 'ot_login';
  const TTL_SEC = o.sessionTtlSec ?? 30 * 24 * 3600;
  const TX_TTL_SEC = 600;
  const AUTH_PATH = o.authPath ?? '/auth';
  const HOME = o.homePath ?? '/index.html';
  const SECRET_ENV = o.sessionSecretEnv ?? 'SESSION_SECRET';

  const one = async (sql, args = []) => (await getDb().execute({ sql, args })).rows[0] ?? null;
  const run = (sql, args = []) => getDb().execute({ sql, args });

  function secret() {
    const s = env()[SECRET_ENV];
    if (!s || s.length < 32) throw new Error(`${SECRET_ENV} missing or shorter than 32 chars`);
    return s;
  }
  const secure = () => Boolean(env().VERCEL); // 线上 https 强制 Secure；本地 http 开发放开
  const cookieOpts = (maxAge, path = '/') => ({ httpOnly: true, secure: secure(), sameSite: 'Lax', path, maxAge });
  const cfgLogin = () => loginConfig(env(), { callbackPath: `${AUTH_PATH}/callback` });
  const gw = () => gatewayConfig(env());
  // 网关模式下本地用户的 oauth_iss：按应用 ID 固定（不随域名变），oauth_sub = 网关给的这个人在本应用的 ID。
  const gwIssuer = (g) => `opentag-app:${g.appId}`;
  const loginAvailable = () => Boolean(gw() || cfgLogin());
  const publicUrl = () => gw()?.publicUrl ?? (env().APP_PUBLIC_URL ? String(env().APP_PUBLIC_URL).replace(/\/+$/, '') : null);

  // ---------- 网页会话 ----------
  // 全局中间件：解析 Cookie → c.get('user') = { id, nickname, avatar }，无效则为 null（不报错）。
  async function loadUser(c, next) {
    c.set('user', null);
    const g = gw();
    if (g) {
      // 网关模式：只认网关签名的身份头，而且只认网页登录（via = web）；没有头 = 匿名。
      const who = await readGatewayIdentity(g, c.req.raw.headers);
      if (who?.kind === 'user' && who.via === 'web') {
        c.set('user', await gatewayUser(gwIssuer(g), who));
      }
      await next();
      return;
    }
    const token = await getSignedCookie(c, secret(), COOKIE);
    if (token) {
      const row = await one(
        `SELECT u.id, u.nickname, u.avatar_url FROM ${t('sessions')} s JOIN ${t('users')} u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > ? AND u.oauth_sub IS NOT NULL`,
        [await sha256Hex(token), Date.now()],
      );
      if (row) c.set('user', { id: row.id, nickname: row.nickname, avatar: row.avatar_url });
    }
    await next();
  }

  // 路由级中间件：必须已登录。
  async function requireUser(c, next) {
    if (!c.get('user')) return c.json({ error: 'unauthorized', message: gw() ? '请先登录' : '请先用 openTag 登录' }, 401);
    await next();
  }

  // 当前登录用户的 id（只在 requireUser 之后用）。所有业务查询都用它做 WHERE user_id = ?。
  const userId = (c) => c.get('user').id;

  // openTag 身份 → 本地用户（首次登录自动建）。昵称只在首次用 openTag 名字，之后以用户在本应用改的为准。
  async function upsertUser(who) {
    const row = await one(
      `INSERT INTO ${t('users')} (id, nickname, created_at, oauth_iss, oauth_sub, avatar_url) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(oauth_iss, oauth_sub) DO UPDATE SET avatar_url = excluded.avatar_url,
         nickname = COALESCE(${t('users')}.nickname, excluded.nickname)
       RETURNING id`,
      [crypto.randomUUID(), who.name, Date.now(), who.issuer, who.sub, who.picture],
    );
    return row.id;
  }

  // 网关模式的网页用户：按 (iss, sub) 找，没有就建；昵称首次用网关给的名字，头像跟着网关更新。
  async function gatewayUser(issuer, who) {
    let row = await one(`SELECT id, nickname, avatar_url FROM ${t('users')} WHERE oauth_iss = ? AND oauth_sub = ?`, [issuer, who.sub]);
    if (!row || (who.picture && row.avatar_url !== who.picture) || (!row.nickname && who.name)) {
      await upsertUser({ issuer, sub: who.sub, name: who.name, picture: who.picture ?? row?.avatar_url ?? null });
      row = await one(`SELECT id, nickname, avatar_url FROM ${t('users')} WHERE oauth_iss = ? AND oauth_sub = ?`, [issuer, who.sub]);
    }
    return { id: row.id, nickname: row.nickname, avatar: row.avatar_url };
  }

  // 代表主人调用 /mcp 时：按 (iss, sub) 找本地用户，没有就建一个（还没在网页登录过，例如只用微信的主人）。
  async function ensureOwner(issuer, sub) {
    await run(
      `INSERT INTO ${t('users')} (id, nickname, created_at, oauth_iss, oauth_sub, avatar_url) VALUES (?, NULL, ?, ?, ?, NULL)
       ON CONFLICT(oauth_iss, oauth_sub) DO NOTHING`,
      [crypto.randomUUID(), Date.now(), issuer, sub],
    );
    const row = await one(`SELECT id FROM ${t('users')} WHERE oauth_iss = ? AND oauth_sub = ?`, [issuer, sub]);
    return row.id;
  }

  async function startSession(c, uid) {
    const token = randomToken();
    const now = Date.now();
    await run(`INSERT INTO ${t('sessions')} (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)`, [
      await sha256Hex(token),
      uid,
      now,
      now + TTL_SEC * 1000,
    ]);
    await setSignedCookie(c, COOKIE, token, secret(), cookieOpts(TTL_SEC));
  }

  async function endSession(c) {
    if (gw()) return; // 网关模式没有本应用的会话；登出 = 跳到网关的 /_opentag/logout
    const token = await getSignedCookie(c, secret(), COOKIE);
    if (token) await run(`DELETE FROM ${t('sessions')} WHERE token_hash = ?`, [await sha256Hex(token)]);
    deleteCookie(c, COOKIE, { path: '/', secure: secure() });
  }

  // ---------- 「用 openTag 登录」路由：app.route(authPath, auth.routes) ----------
  // GET login?next=/xxx → openTag；GET callback → 换 token、建会话、跳回 next。
  const routes = new Hono();
  routes.get('/login', async (c) => {
    if (gw()) {
      c.header('Cache-Control', 'no-store');
      return c.redirect(`${GATEWAY_LOGIN_PATH}?next=${encodeURIComponent(safeNext(c.req.query('next'), HOME))}`, 302);
    }
    const cfg = cfgLogin();
    if (!cfg) return c.redirect(`${HOME}?login_error=NOT_CONFIGURED`, 302);
    const { url, tx } = await startLogin(cfg, deps);
    const value = Buffer.from(JSON.stringify({ ...tx, next: safeNext(c.req.query('next'), HOME) })).toString('base64url');
    await setSignedCookie(c, TX_COOKIE, value, secret(), cookieOpts(TX_TTL_SEC, AUTH_PATH));
    c.header('Cache-Control', 'no-store');
    return c.redirect(url, 302);
  });
  routes.get('/logout', (c) => {
    c.header('Cache-Control', 'no-store');
    return gw() ? c.redirect(GATEWAY_LOGOUT_PATH, 302) : c.redirect(HOME, 302);
  });
  routes.get('/callback', async (c) => {
    if (gw()) return c.redirect(HOME, 302);
    const cfg = cfgLogin();
    if (!cfg) return c.redirect(`${HOME}?login_error=NOT_CONFIGURED`, 302);
    const raw = await getSignedCookie(c, secret(), TX_COOKIE);
    deleteCookie(c, TX_COOKIE, { path: AUTH_PATH, secure: secure() }); // 一次性
    let tx = null;
    try {
      tx = raw ? JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) : null;
    } catch {
      tx = null;
    }
    try {
      const who = await finishLogin(cfg, c.req.query(), tx, deps);
      const uid = await upsertUser(who);
      await endSession(c); // 换掉旧会话（防会话固定）
      await startSession(c, uid);
      c.header('Cache-Control', 'no-store');
      return c.redirect(safeNext(tx?.next, HOME), 302);
    } catch (err) {
      const code = err instanceof LoginError ? err.code : 'LOGIN_FAILED';
      if (!(err instanceof LoginError) || !LOGIN_ERRORS[code]) console.error('openTag login failed', code, err.message);
      return c.redirect(`${HOME}?login_error=${encodeURIComponent(code)}`, 302);
    }
  });

  // ---------- 没登录时自动去 openTag 登录----------
  // 已在 openTag 登录过的人会被 openTag 直接送回来（官方应用不弹同意页），所以打开就直接进。
  // 防循环：带 ?login_error= 时不再跳（显示原来的登录卡片）；页面脚本 60 秒内只自动跳一次。
  routes.get('/status', async (c) => {
    await loadUser(c, async () => {});
    c.header('Cache-Control', 'no-store');
    return c.json({ signedIn: Boolean(c.get('user')) });
  });
  routes.get('/auto.js', (c) => {
    c.header('Cache-Control', 'public, max-age=300');
    c.header('Content-Type', 'text/javascript; charset=utf-8');
    return c.body(autoLoginScript(AUTH_PATH));
  });

  // 首页入口：已登录 → 首页；没登录 → 直接去 openTag 登录，登录后回首页。app.get('/', auth.entry)
  async function entry(c) {
    const url = new URL(c.req.url);
    const target = HOME + url.search;
    if (url.searchParams.has('login_error')) return c.redirect(target, 302);
    await loadUser(c, async () => {});
    if (c.get('user') || !loginAvailable()) return c.redirect(target, 302);
    return c.redirect(`${AUTH_PATH}/login?next=${encodeURIComponent(target)}`, 302);
  }

  // 常见的 /api/me 和 /api/logout（形状和多数应用一致；需要额外字段的应用自己写，调 endSession 即可）。
  const handlers = {
    session: (c) => c.json({ user: c.get('user') }),
    // 网关模式下多一个 redirect：前端拿到后 location.href = redirect（网关清掉登录）。旧模式没有这个字段。
    logout: async (c) => {
      await endSession(c);
      return c.json(gw() ? { ok: true, redirect: GATEWAY_LOGOUT_PATH } : { ok: true });
    },
  };

  // ---------- Agent（/mcp）----------
  const agentCfg = () => agentConfig(env(), { audiences: o.audiences ?? [] });
  const agent = {
    MCP_PATH,
    config: agentCfg,
    metadata: (cfg = agentCfg()) => protectedResourceMetadata(cfg, o.resourceName),
    verify: (token, cfg = agentCfg()) => verifyAgentToken(cfg, token, deps),
    // → { response } 或 { who: { kind, sub, actor, azp, scopes, exp, userId? }, token, cfg, authInfo }
    // 代表主人的令牌（kind = 'user'）：主人在本应用的用户第一次出现时自动建（昵称留空，网页登录时补上），
    // who.userId 就是本地用户 id；之后 links.user(who.sub) / links.require(who.sub) 也能直接找到这个用户。
    // 网关模式：网关已经校验过 Bearer，换成身份头（via = mcp 或 agent）；这里只认身份头，Bearer 一律不认。
    authenticate: async (request) => {
      const g = gw();
      if (g) return authenticateGateway(g, request);
      const r = await authenticateMcpRequest(agentCfg(), request, deps);
      if (r.who?.kind === 'user') r.who.userId = await ensureOwner(r.cfg.issuer, r.who.sub);
      return r;
    },
    // PRM 路由处理函数：app.get('/.well-known/oauth-protected-resource/mcp', auth.agent.prm) 及根路径
    prm: (c) => {
      if (gw()) return c.json({ error: 'not_found', message: 'PRM is served by the apps gateway' }, 404);
      const cfg = agentCfg();
      if (!cfg) return c.json({ error: 'not_configured' }, 503);
      c.header('Cache-Control', 'public, max-age=300');
      c.header('Access-Control-Allow-Origin', '*');
      return c.json(protectedResourceMetadata(cfg, o.resourceName));
    },
    // 把两条 PRM 路由挂到 app 上（和原来 index.js 一样：带 /mcp 后缀的和根路径的）
    mountPrm(app) {
      // 网关模式也挂上（返回 404）：网关自己回答 /.well-known/oauth-protected-resource/mcp，请求到不了应用。
      app.get(`/.well-known/oauth-protected-resource${MCP_PATH}`, agent.prm);
      app.get('/.well-known/oauth-protected-resource', agent.prm);
    },
    rate: (agentSub, name, limit, windowSec) => agentRate(getDb, t('rate_limits'), makeError, agentSub, name, limit, windowSec),
  };

  async function authenticateGateway(g, request) {
    const resource = `${g.publicUrl}${MCP_PATH}`;
    const who = await readGatewayIdentity(g, request.headers);
    if (!who || who.via === 'web') {
      return {
        response: Response.json(
          { error: 'invalid_token', error_description: 'Call this MCP through the apps gateway with an openTag token' },
          { status: 401, headers: { 'WWW-Authenticate': `Bearer resource_metadata="${g.publicUrl}/.well-known/oauth-protected-resource${MCP_PATH}"` } },
        ),
      };
    }
    const origin = request.headers.get('origin');
    if (origin && origin !== g.publicUrl) return { response: Response.json({ error: 'origin_not_allowed' }, { status: 403 }) };
    const out = { kind: who.kind, sub: who.sub, actor: who.actor, azp: null, scopes: [], exp: null, via: who.via };
    if (who.kind === 'user') out.userId = await ensureOwner(gwIssuer(g), who.sub);
    return {
      who: out,
      token: null,
      cfg: { publicUrl: g.publicUrl, issuer: gwIssuer(g), resource, gateway: true },
      authInfo: {
        token: 'apps-gateway',
        clientId: who.sub,
        scopes: [],
        resource: new URL(resource),
        extra: { sub: who.sub, kind: who.kind, actor: who.actor, via: who.via },
      },
    };
  }

  const links = linksApi({
    getDb,
    t,
    makeError,
    messages: o.messages,
    issuer: () => {
      const g = gw();
      return g ? gwIssuer(g) : agentCfg()?.issuer ?? null;
    },
  });

  return {
    t,
    // 'gateway'（平台托管，应用网关在前面）或 'oauth'（旧模式）；publicUrl() = 用户看到的地址（Origin 检查用它）
    mode: () => (gw() ? 'gateway' : 'oauth'),
    publicUrl,
    // 网页
    loadUser,
    entry,
    requireUser,
    userId,
    endSession,
    routes,
    handlers,
    rateLimit: (opts) => rateLimitMiddleware(getDb, t('rate_limits'), opts),
    clientIp,
    // Agent
    agent,
    links,
    // 表
    schema: {
      tablesSql: (opts) => authTablesSql(t, opts),
      check: () => checkAuthSchema(getDb(), t),
      deleteUserStatements: (uid) => deleteUserStatements(t, uid),
    },
  };
}

export { LoginError, loginConfig, startLogin, finishLogin, safeNext, randomToken } from './login.js';
export { agentConfig, protectedResourceMetadata, verifyAgentToken, authenticateMcpRequest, MCP_PATH } from './agent.js';
export { sha256Hex, DEFAULT_NOT_LINKED } from './links.js';
export { clientIp } from './ratelimit.js';
export { gatewayConfig, readGatewayIdentity, IDENTITY_HEADER, GATEWAY_LOGIN_PATH, GATEWAY_LOGOUT_PATH } from './gateway.js';
export { authTablesSql, checkAuthSchema, deleteUserStatements, REQUIRED_COLUMNS } from './schema.js';

/** 页面里 <script src="/auth/auto.js"></script>：没登录就跳去 openTag 登录（带回当前页），60 秒内只跳一次，有 login_error 不跳。 */
function autoLoginScript(authPath) {
  return `(function () {
  try {
    var q = new URLSearchParams(location.search);
    if (q.has('login_error')) return;
    var key = 'miniapp_auto_login_at';
    var last = Number(sessionStorage.getItem(key) || 0);
    if (Date.now() - last < 60000) return;
    fetch(${JSON.stringify(authPath)} + '/status', { credentials: 'same-origin', cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (s) {
        if (!s || s.signedIn) return;
        sessionStorage.setItem(key, String(Date.now()));
        location.replace(${JSON.stringify(authPath)} + '/login?next=' + encodeURIComponent(location.pathname + location.search + location.hash));
      })
      .catch(function () {});
  } catch (e) {}
})();
`;
}
