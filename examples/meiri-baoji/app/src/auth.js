// 登录、Agent 鉴权（小塔代表主人）：全部来自共用模块 src/vendor/miniapp-auth（见那里的 README）。
// 这里只放本应用的配置。
// Cookie sid / ot_login、/auth/login + /auth/callback、表 baoji_*。没有绑定码：主人打开本应用点一次「开始使用」（平台托管）或登录并同意（旧部署）后，小塔直接用主人的账号。
import { createMiniappAuth } from './vendor/miniapp-auth/index.js';
import { db } from './db.js';
import { TABLE_PREFIX } from './config.js';
import { AppError } from './service.js';

export const auth = createMiniappAuth({
  tablePrefix: TABLE_PREFIX,
  db,
  makeError: (code, message) => new AppError(code, message),
  resourceName: '小塔每日薄肌',
  messages: {
    // 每次调用时读 auth.publicUrl()（平台托管 = 网关地址，旧部署 = APP_PUBLIC_URL）
    notLinked: () =>
      `还没连上主人的账号：请主人打开每日薄肌 ${auth.publicUrl() || 'https://meiri-baoji.apps.xiaota.me'} ，点「开始使用」，之后就能直接记了`,
  },
});
