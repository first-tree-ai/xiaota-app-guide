import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { db } from '../src/db.js';
import { migrationFiles, migrate } from '../src/schema.js';
import { getDay, getWeek, getProfile, updateProfile } from '../src/service.js';
import { localDate, addDays, cycleStart } from '../src/time.js';
import { t } from '../src/config.js';

test('迁移已有目标，逐日读当时的值，未知历史不倒填，旧会员不自动参加运动榜', async (context) => {
  const dir = mkdtempSync(join(tmpdir(), 'baoji-upgrade-'));
  delete process.env.TURSO_AUTH_TOKEN;
  process.env.TURSO_DATABASE_URL = 'file:' + join(dir, 'test.db');
  const c = db();
  context.after(() => { c.close(); rmSync(dir, { recursive: true, force: true }); });
  await c.execute(`CREATE TABLE ${t('migrations')} (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)`);
  // 旧脚本迁到 v3 的库：表已建好，只记在 baoji_migrations。
  for (const f of migrationFiles().slice(0, 3)) {
    await c.batch([...f.statements, `INSERT INTO ${t('migrations')} VALUES (${Number(f.name.slice(0, 4))}, 1)`], 'write');
  }
  await c.batch([
    `INSERT INTO ${t('users')} (id, created_at) VALUES ('a',1),('b',1)`,
    `INSERT INTO ${t('profiles')} (user_id, timezone, plan_days, kcal_goal, updated_at)
      VALUES ('a','Pacific/Kiritimati',3,2000,1), ('b','Pacific/Honolulu',2,1600,1)`,
    `INSERT INTO ${t('nutrition_goals')} (user_id, effective_on, protein_goal, kcal_goal)
      VALUES ('a','2023-12-01',90,1900), ('a','2023-12-06',110,2000), ('a','2023-12-08',NULL,2000)`,
    `INSERT INTO ${t('activity_goals')} VALUES ('a','2023-12-04',700), ('a','2023-12-11',NULL)`,
    `INSERT INTO ${t('lb_leaderboards')} (id,name,name_key,timezone,cycle_anchor_date,status,creator_user_id,created_at)
       VALUES ('test','旧榜','旧榜','Asia/Shanghai','2023-12-04','active','a',1)`,
    `INSERT INTO ${t('lb_members')} (membership_id,leaderboard_id,user_id,display_name,status,joined_at)
       VALUES ('a1','test','a','甲','active',1)`,
  ], 'write');
  assert.deepEqual(await migrate(), ['0004_targets.sql']);
  assert.deepEqual(await migrate(), []);
  // 账本和平台部署用的是同一张表、同样的文件名和 SHA-256：平台会把 0001–0004 当作已跑过。
  const ledger = (await c.execute('SELECT name, sha256 FROM _opentag_migrations ORDER BY name')).rows.map((r) => [r.name, r.sha256]);
  assert.deepEqual(ledger, migrationFiles().map((f) => [f.name, f.sha256]));
  const past = await getWeek('a', '2023-12-04');
  assert.deepEqual(past.days.map((d) => d.nutrition.protein.goal), [90, 90, 110, 110, null, null, null]);
  assert.equal(past.activity.active_kcal.goal, 700);
  assert.equal(past.plan_days, null);
  assert.equal((await getProfile('a')).weekly_active_kcal_goal, null);
  // 基线从此刻全球最早的本地日期生效：任何时区的今天都有目标，最多往前多算一天。
  const today = localDate(new Date(), 'Pacific/Honolulu');
  assert.equal((await getDay('b', addDays(today, -2))).nutrition.kcal.goal, null);
  assert.equal((await getDay('b', today)).nutrition.kcal.goal, 1600);
  assert.equal((await getDay('a', localDate(new Date(), 'Pacific/Kiritimati'))).nutrition.kcal.goal, 2000);
  assert.equal((await getWeek('b', addDays(cycleStart(today), -8))).plan_days, null);
  assert.equal((await getWeek('b', today)).plan_days, 2);
  await updateProfile('a', { protein_goal: 125, plan_days: 4 });
  assert.equal((await getProfile('a')).kcal_goal, 2000);
  assert.deepEqual(await getWeek('a', '2023-12-04'), past);
  const lb = await import('../src/leaderboard.js');
  assert.deepEqual(await lb.myBoards('a'), []);
  await assert.rejects(lb.getLeaderboard({ leaderboard_id: 'test' }, 'a'), { code: 'NOT_MEMBER' });
});
