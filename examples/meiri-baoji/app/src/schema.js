import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { TABLE_PREFIX, t } from './config.js';
import { db } from './db.js';

// 表结构只在 migrations/*.sql 里改：只追加新文件，不改已上线的文件；每条 SQL 只操作 baoji_ 开头的表。
// 平台每次部署（草稿也算）都会先跑新的文件，并在应用库的 _opentag_migrations 里按文件名 + SHA-256 记一笔。
// 这里的 migrate() 用同一张表、同样的记法，给本地开发和测试用；线上不要手动跑。
const DIR = fileURLToPath(new URL('../migrations/', import.meta.url));
const LEDGER = '_opentag_migrations';

// 按分号切语句，跳过 -- 注释和引号里的内容（和平台的切法一致）。
export function splitSql(sql) {
  const out = [];
  let cur = '';
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === '-' && sql[i + 1] === '-') {
      const end = sql.indexOf('\n', i);
      i = end === -1 ? sql.length : end;
      cur += '\n';
    } else if (ch === "'" || ch === '"') {
      let j = i + 1;
      while (j < sql.length && !(sql[j] === ch && sql[j + 1] !== ch)) j += sql[j] === ch ? 2 : 1;
      cur += sql.slice(i, j + 1);
      i = j;
    } else if (ch === ';') {
      if (cur.trim()) out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

export function migrationFiles() {
  return readdirSync(DIR)
    .filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/.test(name))
    .sort()
    .map((name) => {
      const sql = readFileSync(DIR + name, 'utf8');
      return { name, sha256: createHash('sha256').update(sql).digest('hex'), statements: splitSql(sql) };
    });
}

// 可重复执行，返回这次跑了的文件名。
// 较早的库是旧脚本迁的，记在 baoji_migrations（version 1–4，对应文件编号）。
// 遇到这样的库，只给已跑过的版本补记账本，不重跑，平台部署时也就会跳过它们。
export async function migrate() {
  if (!/^[a-z][a-z0-9_]*_$/.test(TABLE_PREFIX)) throw new Error(`bad TABLE_PREFIX ${TABLE_PREFIX}`);
  const c = db();
  await c.execute(`CREATE TABLE IF NOT EXISTS ${LEDGER} (name TEXT PRIMARY KEY, sha256 TEXT NOT NULL, applied_at TEXT NOT NULL)`);
  const recorded = new Map((await c.execute(`SELECT name, sha256 FROM ${LEDGER}`)).rows.map((r) => [r.name, r.sha256]));
  const legacy = (await c.execute(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`, [t('migrations')])).rows.length
    ? new Set((await c.execute(`SELECT version FROM ${t('migrations')}`)).rows.map((r) => Number(r.version)))
    : new Set();
  const applied = [];
  for (const file of migrationFiles()) {
    if (recorded.has(file.name)) {
      if (recorded.get(file.name) !== file.sha256) throw new Error(`migrations/${file.name} already ran with other content; put the change in a new file`);
      continue;
    }
    const record = { sql: `INSERT INTO ${LEDGER} (name, sha256, applied_at) VALUES (?, ?, ?)`, args: [file.name, file.sha256, new Date().toISOString()] };
    if (legacy.has(Number(file.name.slice(0, 4)))) {
      await c.execute(record);
      continue;
    }
    await c.batch([...file.statements, record], 'write');
    applied.push(file.name);
  }
  return applied;
}
