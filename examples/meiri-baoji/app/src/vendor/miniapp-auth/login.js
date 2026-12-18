// 「用 openTag 登录」协议层：OAuth 2.1 授权码 + PKCE（S256）+ OpenID Connect。不依赖 Hono，也不碰数据库。
// 行为与各 Mini App 原来的 src/opentag-login.js 完全一致（逐行搬过来，只把 env / fetch / jwks 改成可注入）。
//
// 用户身份 = (issuer, sub)。sub 是 openTag 给「这个应用」的用户 ID：同一个人在不同应用里 sub 不同。
import { createRemoteJWKSet, jwtVerify } from 'jose';

const SCOPE = 'openid profile';
const DISCOVERY_TTL_MS = 60 * 60 * 1000;

export class LoginError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const trimSlash = (s) => (s || '').trim().replace(/\/+$/, '');

// 配置全部来自环境变量；缺任何一项返回 null（登录按钮会提示未配置）。
//   OPENTAG_OAUTH_ISSUER / OPENTAG_CLIENT_ID / OPENTAG_CLIENT_SECRET / APP_PUBLIC_URL（或 PUBLIC_URL）
// 回调 = APP_PUBLIC_URL + callbackPath（默认 /auth/callback，必须和注册的完全一致）。
export function loginConfig(env = process.env, { callbackPath = '/auth/callback' } = {}) {
  const issuer = (env.OPENTAG_OAUTH_ISSUER || '').replace(/\/+$/, '');
  const clientId = env.OPENTAG_CLIENT_ID;
  const clientSecret = env.OPENTAG_CLIENT_SECRET;
  const publicUrl = (env.APP_PUBLIC_URL || env.PUBLIC_URL || '').replace(/\/+$/, '');
  if (!issuer || !clientId || !clientSecret || !publicUrl) return null;
  return { issuer, clientId, clientSecret, redirectUri: `${publicUrl}${callbackPath}` };
}

const b64url = (bytes) => Buffer.from(bytes).toString('base64url');
export const randomToken = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));
const s256 = async (s) => b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))));

// OIDC discovery + JWKS，按 issuer 缓存 1 小时（同一实例内复用）。deps.fetch / deps.jwks 只给测试用，注入时不缓存。
const discoveryCache = new Map(); // issuer → { doc, jwks, at }
export async function discover(issuer, deps = {}) {
  const hit = discoveryCache.get(issuer);
  if (!deps.fetch && hit && Date.now() - hit.at < DISCOVERY_TTL_MS) return hit;
  const res = await (deps.fetch ?? fetch)(`${issuer}/.well-known/openid-configuration`, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new LoginError('DISCOVERY_FAILED', `openTag discovery HTTP ${res.status}`);
  const doc = await res.json();
  if (doc.issuer !== issuer || typeof doc.jwks_uri !== 'string') throw new LoginError('DISCOVERY_FAILED', 'openTag discovery issuer mismatch');
  const found = { issuer, doc, jwks: deps.jwks ?? createRemoteJWKSet(new URL(doc.jwks_uri)), at: Date.now() };
  if (!deps.fetch) discoveryCache.set(issuer, found);
  return found;
}
export const _resetDiscoveryCache = () => discoveryCache.clear();

// 返回 { url, tx }。tx 必须原样保存到一个短期、签名、HttpOnly 的 Cookie 里，回调时交还给 finishLogin。
export async function startLogin(cfg, deps = {}) {
  const { doc } = await discover(cfg.issuer, deps);
  const tx = { state: randomToken(), verifier: randomToken(48), nonce: randomToken() };
  const url = new URL(doc.authorization_endpoint);
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    scope: SCOPE,
    state: tx.state,
    nonce: tx.nonce,
    code_challenge: await s256(tx.verifier),
    code_challenge_method: 'S256',
  }).toString();
  return { url: url.toString(), tx };
}

// query：回调地址上的参数（code / state / iss / error）。返回 { issuer, sub, name, picture }。
export async function finishLogin(cfg, query, tx, deps = {}) {
  if (query.error) throw new LoginError(query.error === 'access_denied' ? 'DENIED' : 'AUTHORIZE_FAILED', query.error);
  if (!tx || !query.state || query.state !== tx.state) throw new LoginError('BAD_STATE', 'state mismatch');
  // openTag 回调带 iss（RFC 9207），防「换了授权服务器」的混淆攻击
  if (query.iss && query.iss !== cfg.issuer) throw new LoginError('BAD_ISSUER', 'issuer mismatch');
  if (!query.code) throw new LoginError('AUTHORIZE_FAILED', 'missing code');

  const { doc, jwks } = await discover(cfg.issuer, deps);
  const http = deps.fetch ?? fetch;
  // openTag 开发者控制台注册的应用用 client_secret_post（密钥放在表单里，不能用 Basic 头）
  const res = await http(doc.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      code: query.code,
      redirect_uri: cfg.redirectUri,
      code_verifier: tx.verifier,
    }),
    signal: AbortSignal.timeout(8000),
  });
  const token = await res.json().catch(() => ({}));
  if (!res.ok || !token.id_token || !token.access_token) {
    throw new LoginError('TOKEN_FAILED', `token endpoint HTTP ${res.status} ${token.error || ''}`.trim());
  }

  // ID Token：验签（issuer 的 JWKS）+ iss + aud = 本应用 client_id + nonce
  const { payload } = await jwtVerify(token.id_token, jwks, { issuer: cfg.issuer, audience: cfg.clientId });
  if (payload.nonce !== tx.nonce) throw new LoginError('BAD_NONCE', 'nonce mismatch');
  if (typeof payload.sub !== 'string' || !payload.sub) throw new LoginError('TOKEN_FAILED', 'missing sub');

  // 资料（昵称、头像）从 userinfo 取；sub 必须和 ID Token 一致
  let profile = {};
  const ui = await http(doc.userinfo_endpoint, {
    headers: { authorization: `Bearer ${token.access_token}`, accept: 'application/json' },
    signal: AbortSignal.timeout(5000),
  });
  if (ui.ok) {
    profile = await ui.json();
    if (profile.sub !== payload.sub) throw new LoginError('TOKEN_FAILED', 'userinfo sub mismatch');
  }
  // 不保存 openTag 的 access_token：本应用只用它确认身份，之后用自己的会话 Cookie。
  return {
    issuer: cfg.issuer,
    sub: payload.sub,
    name: typeof (profile.name ?? payload.name) === 'string' ? (profile.name ?? payload.name).slice(0, 40) : null,
    picture: typeof (profile.picture ?? payload.picture) === 'string' ? (profile.picture ?? payload.picture) : null,
  };
}

// 登录完成后跳回的站内地址：只接受以单个 / 开头的相对路径，防开放重定向。
export function safeNext(next, fallback = '/index.html') {
  return typeof next === 'string' && /^\/(?![/\\])/.test(next) && next.length <= 200 ? next : fallback;
}

export { trimSlash };
