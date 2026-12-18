import { createClient } from '@libsql/client';

// 本地：未设置 TURSO_DATABASE_URL 时使用文件 SQLite（./local.db）。
// 线上：Vercel 环境变量提供 TURSO_DATABASE_URL + TURSO_AUTH_TOKEN。
// 两种情况都是同一个 @libsql/client API（execute / batch），业务代码不用区分。
let client;
export function db() {
  if (!client) {
    const url = process.env.TURSO_DATABASE_URL || 'file:local.db';
    if (process.env.VERCEL && url.startsWith('file:')) {
      throw new Error('TURSO_DATABASE_URL is not set on Vercel');
    }
    client = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });
  }
  return client;
}

// 小工具：返回所有行 / 第一行。永远用 ? 占位符传参，禁止拼接用户输入。
export async function all(sql, args = []) {
  return (await db().execute({ sql, args })).rows;
}
export async function one(sql, args = []) {
  return (await db().execute({ sql, args })).rows[0] ?? null;
}
export async function run(sql, args = []) {
  return db().execute({ sql, args });
}
