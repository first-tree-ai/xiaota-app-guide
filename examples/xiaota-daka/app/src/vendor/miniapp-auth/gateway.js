// 网关模式（0.3.0）：openTag 平台托管的应用（`opentag app`，地址 https://<slug>.apps.xiaota.me）
// 前面有「应用网关」。网关负责登录（小塔账号；第一次打开点「开始使用」）、/mcp 的 Bearer 校验和 PRM，然后把「谁在调用」
// 放进签名的 X-OpenTag-Identity 头转给应用：HS256 JWT，密钥 = 平台写入的 OPENTAG_IDENTITY_KEY（base64url），
// iss = 应用主地址的 origin（OPENTAG_APP_URL 去掉末尾 /），aud = OPENTAG_APP_ID，60 秒。没有这个头 = 匿名。
// 声明：kind（user | agent）、sub（user = 这个人在本应用的 ID；agent = Agent 自己在本 MCP 的 ID）、
// via（web = 网页登录；mcp = 他自己的令牌；agent = 小塔代表他，act.sub = 哪个 Agent）、name / picture（他保留了资料授权时）。
// 这三个环境变量都在 → 网关模式；任何一个缺 → 旧模式（应用自己做「用 openTag 登录」+ /mcp Bearer 校验，旧的 Vercel 应用）。
import { jwtVerify } from 'jose';

export const IDENTITY_HEADER = 'x-opentag-identity';
export const GATEWAY_LOGIN_PATH = '/_opentag/login';
export const GATEWAY_LOGOUT_PATH = '/_opentag/logout';

/** → { key, appId, issuer, publicUrl } 或 null（不在网关后面）。 */
export function gatewayConfig(env = process.env) {
  if (!env.OPENTAG_IDENTITY_KEY || !env.OPENTAG_APP_ID || !env.OPENTAG_APP_URL) return null;
  let origin;
  try {
    origin = new URL(env.OPENTAG_APP_URL).origin;
  } catch {
    return null;
  }
  const key = Buffer.from(env.OPENTAG_IDENTITY_KEY, 'base64url');
  if (key.byteLength < 16) return null;
  return { key, appId: env.OPENTAG_APP_ID, issuer: origin, publicUrl: origin };
}

/** 读并校验身份头 → { kind, sub, via, actor, name, picture } 或 null（没有 / 签名错 / 过期 / 发给别的应用）。 */
export async function readGatewayIdentity(cfg, headers) {
  const token = headers.get(IDENTITY_HEADER);
  if (!cfg || !token) return null;
  try {
    const { payload } = await jwtVerify(token, cfg.key, {
      algorithms: ['HS256'],
      issuer: cfg.issuer,
      audience: cfg.appId,
      requiredClaims: ['sub', 'exp'],
      maxTokenAge: '120s',
    });
    if (payload.kind !== 'user' && payload.kind !== 'agent') return null;
    if (typeof payload.sub !== 'string' || !payload.sub) return null;
    const via = payload.via === 'web' || payload.via === 'mcp' || payload.via === 'agent' ? payload.via : null;
    if (!via) return null;
    return {
      kind: payload.kind,
      sub: payload.sub,
      via,
      actor: typeof payload.act?.sub === 'string' ? payload.act.sub : payload.kind === 'agent' ? payload.sub : null,
      name: typeof payload.name === 'string' ? payload.name.slice(0, 40) : null,
      picture: typeof payload.picture === 'string' ? payload.picture : null,
    };
  } catch {
    return null;
  }
}
