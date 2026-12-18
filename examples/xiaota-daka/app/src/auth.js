// 登录、/mcp 鉴权（小塔代表主人）、限流：全部来自共用模块 src/vendor/miniapp-auth（见那里的 README）。
// 平台托管 → 网关模式：网关负责登录和「开始使用」，
// 应用只认网关签名的 X-OpenTag-Identity 头。没有绑定码。
import { createMiniappAuth } from './vendor/miniapp-auth/index.js';
import { db } from './db.js';
import { TABLE_PREFIX } from './config.js';
import { AppError } from './errors.js';

export const auth = createMiniappAuth({
  tablePrefix: TABLE_PREFIX,
  db,
  makeError: (code, message) => new AppError(code, message, code === 'RATE_LIMITED' ? 429 : 400),
  resourceName: '小塔🦦打卡',
});
