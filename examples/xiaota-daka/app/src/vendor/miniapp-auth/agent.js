// OpenTag「Agent 模式」鉴权：本应用的 /mcp 是资源服务器，什么都不用去 OpenTag 注册。
// 1) 发布 PRM（Protected Resource Metadata），authorization_servers 指向 OpenTag，opentag_auth_mode = "agent"
// 2) 每个请求校验 OpenTag 签发的 JWT：签名（issuer 的 JWKS）、iss、aud = 本 MCP 地址、
//    opentag_subject_type = "agent"、有效期 ≤ 15 分钟
// 3) 身份 = JWT 的 sub。两种令牌：
//    - opentag_subject_type = "user"：小塔「代表主人」调用（主人允许过），sub = 主人在本应用的用户 ID，
//      和网页「用 openTag 登录」拿到的 sub 完全一样；act.sub = 哪个 Agent 在操作。需要 PRM 声明 opentag_client_id。
//    - opentag_subject_type = "agent"：Agent 自己的身份（主人还没允许、或旧应用），sub = 「这个 Agent × 这个 MCP」的 ID，
//      要靠绑定码 + agent_links 才能对上用户（过渡期保留）。
//    azp = 签发给哪个客户端
// 工具参数里永远不接受身份字段。行为与各 Mini App 原来的 src/agent-auth.js + mcp.js handleMcp 一致。
import { jwtVerify } from 'jose';
import { discover, trimSlash } from './login.js';

export const MCP_PATH = '/mcp';
const MAX_TOKEN_LIFETIME_SEC = 15 * 60;

// env: APP_PUBLIC_URL + OPENTAG_OAUTH_ISSUER；缺任何一项返回 null（/mcp 返回 503）。
// audiences：额外允许的 aud（默认只认本 MCP 地址）。
export function agentConfig(env = process.env, { mcpPath = MCP_PATH, audiences = [] } = {}) {
  const publicUrl = trimSlash(env.APP_PUBLIC_URL);
  const issuer = trimSlash(env.OPENTAG_OAUTH_ISSUER);
  if (!publicUrl || !issuer) return null;
  const resource = `${publicUrl}${mcpPath}`;
  return {
    publicUrl,
    issuer,
    // 本应用的 openTag 客户端（网页登录用的那个）。写进 PRM 后，小塔代表主人时拿到的 sub 和网页登录一致。
    clientId: env.OPENTAG_CLIENT_ID || null,
    resource,
    audiences: [resource, ...audiences],
    prmUrl: `${publicUrl}/.well-known/oauth-protected-resource${mcpPath}`,
  };
}

export function protectedResourceMetadata(cfg, name) {
  return {
    resource: cfg.resource,
    authorization_servers: [cfg.issuer],
    bearer_methods_supported: ['header'],
    resource_name: name,
    opentag_auth_mode: 'agent',
    ...(cfg.clientId ? { opentag_client_id: cfg.clientId } : {}),
  };
}

// 返回 { kind, sub, actor, azp, scopes, exp } 或 null（任何问题都视为无效令牌）。deps: { fetch, jwks } 只给测试用。
// kind = 'user'（代表主人，sub = 主人在本应用的用户 ID）或 'agent'（Agent 自己）；actor = 操作的 Agent（act.sub）。
export async function verifyAgentToken(cfg, token, deps = {}) {
  try {
    const { jwks } = await discover(cfg.issuer, deps);
    const { payload } = await jwtVerify(token, jwks, {
      issuer: cfg.issuer,
      audience: cfg.audiences ?? cfg.resource,
      requiredClaims: ['sub', 'exp', 'iat'],
    });
    const kind = payload.opentag_subject_type;
    if (kind !== 'agent' && kind !== 'user') return null;
    if (typeof payload.sub !== 'string' || !payload.sub) return null;
    if (payload.exp - payload.iat > MAX_TOKEN_LIFETIME_SEC) return null;
    const scopes = typeof payload.scope === 'string' ? payload.scope.split(' ').filter(Boolean) : [];
    const azp = typeof payload.azp === 'string' ? payload.azp : typeof payload.client_id === 'string' ? payload.client_id : null;
    const actor = typeof payload.act?.sub === 'string' ? payload.act.sub : kind === 'agent' ? payload.sub : null;
    return { kind, sub: payload.sub, actor, azp, scopes, exp: payload.exp };
  } catch {
    return null;
  }
}

function authError(status, description, cfg) {
  return Response.json(
    { error: status === 401 ? 'invalid_token' : 'server_error', error_description: description },
    { status, headers: cfg ? { 'WWW-Authenticate': `Bearer resource_metadata="${cfg.prmUrl}"` } : {} },
  );
}

// /mcp 请求的鉴权门：失败返回 { response }（503 未配置 / 401 + WWW-Authenticate / 403 跨站 Origin），
// 成功返回 { who, token, cfg, authInfo }；authInfo 直接交给 MCP SDK 的 handler.fetch(request, { authInfo })。
export async function authenticateMcpRequest(cfg, request, deps = {}) {
  if (!cfg) return { response: authError(503, 'MCP auth is not configured') };
  const header = request.headers.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  const who = token ? await verifyAgentToken(cfg, token, deps) : null;
  if (!who) return { response: authError(401, token ? 'Invalid or expired access token' : 'An OpenTag Agent token is required', cfg) };
  // 浏览器不该直接调 MCP：带 Origin 且不是本站就拒绝（防 DNS rebinding / 跨站）
  const origin = request.headers.get('origin');
  if (origin && origin !== cfg.publicUrl) return { response: Response.json({ error: 'origin_not_allowed' }, { status: 403 }) };
  return {
    who,
    token,
    cfg,
    authInfo: {
      token,
      clientId: who.sub,
      scopes: who.scopes,
      expiresAt: who.exp,
      resource: new URL(cfg.resource),
      extra: { sub: who.sub, kind: who.kind, actor: who.actor },
    },
  };
}
