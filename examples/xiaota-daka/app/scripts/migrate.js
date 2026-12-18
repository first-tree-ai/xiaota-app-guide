// 用法：npm run migrate，把 migrations/*.sql 迁到本地 local.db。
// 线上库由平台在部署时迁移，不要设置 TURSO_* 对线上库跑；线上请求路径不做建表。
import { migrate } from '../src/schema.js';
import { TABLE_PREFIX } from '../src/config.js';

const applied = await migrate();
for (const v of applied) console.log(`applied migration ${v}`);
console.log(`ok: ${process.env.TURSO_DATABASE_URL ? 'turso' : 'file:local.db'}, prefix ${TABLE_PREFIX}`);
