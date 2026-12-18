// 业务逻辑层：网页 API（src/index.js）和 MCP 工具（src/mcp.js）都只调用这里，
// 保证两边规则一致。这里不认识 Cookie、也不认识 JWT，只认 userId。
import { createHash } from 'node:crypto';
import { keySchema, sessionsSchema, activitySummary, nutritionSummary, recoverySummary, dataProblem, checkinKinds, bodyTrend } from './fitness.js';
import { all, one, run, db } from './db.js';
import { targetRules, targetsDuring, targetWrite } from './targets.js';
import { t } from './config.js';
import { addDays, cycleStart, isIsoDate, isTimezone, localDate } from './time.js';

export class AppError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const CTRL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export function cleanText(input, { field = '内容', max = 500, required = false } = {}) {
  if (input === undefined || input === null || input === '') {
    if (required) throw new AppError('INVALID', `${field}不能为空`);
    return null;
  }
  if (typeof input !== 'string') throw new AppError('INVALID', `${field}必须是文字`);
  const s = input.replace(CTRL, '').trim();
  if (!s) {
    if (required) throw new AppError('INVALID', `${field}不能为空`);
    return null;
  }
  if (s.length > max) throw new AppError('INVALID', `${field}最多 ${max} 字`);
  return s;
}

function targetAmount(v, { field, min, max, decimal }) {
  if (v === null) return null;
  if (decimal) {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw new AppError('INVALID', `${field}必须在 ${min}–${max} 之间`);
    return Math.round(v * 10) / 10;
  }
  if (!Number.isInteger(v) || v < min || v > max) throw new AppError('INVALID', `${field}必须是 ${min}–${max} 的整数`);
  return v;
}

const DEFAULT_TZ = 'Asia/Shanghai';

export async function getProfile(userId) {
  const row = await one(
    `SELECT u.nickname, p.timezone, p.goal FROM ${t('users')} u
     LEFT JOIN ${t('profiles')} p ON p.user_id = u.id WHERE u.id = ?`, [userId]);
  if (!row) throw new AppError('NOT_FOUND', '用户不存在', 404);
  const timezone = row.timezone ?? DEFAULT_TZ;
  const today = localDate(new Date(), timezone);
  const targets = await targetsDuring(userId, today);
  return { nickname: row.nickname, timezone, goal: row.goal, ...targets(today) };
}

export async function userToday(userId) {
  const row = await one(`SELECT timezone FROM ${t('profiles')} WHERE user_id = ?`, [userId]);
  return localDate(new Date(), row?.timezone || DEFAULT_TZ);
}

export async function updateProfile(userId, patch = {}) {
  const next = {};
  if ('nickname' in patch) next.nickname = cleanText(patch.nickname, { field: '昵称', max: 20 });
  if ('timezone' in patch) {
    if (!isTimezone(patch.timezone)) throw new AppError('INVALID', '时区不对，例如 Asia/Shanghai');
    next.timezone = patch.timezone;
  }
  if ('goal' in patch) next.goal = cleanText(patch.goal, { field: '目标', max: 200 });
  // Only write fields in this patch. A concurrent change by the owner must survive an Agent edit.
  const writes = [];
  if ('nickname' in patch) writes.push({ sql: `UPDATE ${t('users')} SET nickname = ? WHERE id = ?`, args: [next.nickname, userId] });
  const keys = ['timezone', 'goal'].filter((k) => Object.hasOwn(patch, k));
  if (keys.length) {
    writes.push({
      sql: `INSERT INTO ${t('profiles')} (user_id, updated_at, ${keys.join(', ')})
            VALUES (?, ?, ${keys.map(() => '?').join(', ')})
            ON CONFLICT(user_id) DO UPDATE SET updated_at = excluded.updated_at, ${keys.map((k) => k + ' = excluded.' + k).join(', ')}`,
      args: [userId, Date.now(), ...keys.map((k) => next[k])],
    });
  }
  const changes = Object.keys(targetRules).filter((k) => Object.hasOwn(patch, k));
  if (changes.length) {
    const today = next.timezone ? localDate(new Date(), next.timezone) : await userToday(userId);
    for (const k of changes) writes.push(targetWrite(userId, k, today, targetAmount(patch[k], targetRules[k])));
  }
  if (writes.length) await db().batch(writes, 'write');
  return getProfile(userId);
}

async function dateOrToday(userId, date) {
  if (date === undefined || date === null || date === '') return userToday(userId);
  if (!isIsoDate(date)) throw new AppError('INVALID', '日期格式是 YYYY-MM-DD');
  return date;
}

async function recordedDate(userId, date) {
  const today = await userToday(userId);
  if (date == null || date === '') return today;
  if (!isIsoDate(date)) throw new AppError('INVALID', '日期格式是 YYYY-MM-DD');
  if (date > today) throw new AppError('FUTURE_DATE', '未来的安排请保存为计划，已发生的事才记入打卡');
  return date;
}

export const CHECKIN_KINDS = checkinKinds;
const MAX_DATA_BYTES = 8 * 1024;

function cleanData(data) {
  if (data === undefined || data === null) return {};
  if (typeof data !== 'object' || Array.isArray(data)) throw new AppError('INVALID', 'data 必须是对象');
  const json = JSON.stringify(data);
  if (Buffer.byteLength(json) > MAX_DATA_BYTES) throw new AppError('INVALID', 'data 太大了');
  return data;
}

function cleanTime(v) {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw new AppError('INVALID', '时间格式是 HH:MM');
  return v;
}

function checkinRow(r) {
  let data = {};
  try {
    data = JSON.parse(r.data || '{}');
  } catch {
    data = {};
  }
  return { id: Number(r.id), session_key: r.session_key ?? null, date: r.local_date, time: r.time ?? null, kind: r.kind, label: r.label ?? null, body: r.body ?? null, data };
}

function keyOrNull(value) {
  if (value == null) return null;
  if (!keySchema.safeParse(value).success) throw new AppError('INVALID', '记录标识格式不对');
  return value;
}

function validateCheckin({ kind, data, label, body, session_key }) {
  if (!CHECKIN_KINDS.includes(kind)) throw new AppError('INVALID', '没有这种打卡类型');
  if (session_key && kind !== 'workout') throw new AppError('INVALID', '只有运动记录能关联训练');
  const problem = dataProblem(kind, data, label || body);
  if (problem) throw new AppError('INVALID', problem);
}

// Resolve the occurrence in the current plan inside the write, scoped to this account.
const validSession = `(? IS NULL OR EXISTS (
  SELECT 1 FROM json_each((SELECT sessions FROM ${t('plans')} WHERE user_id = ? AND kind = 'workout' ORDER BY version DESC LIMIT 1))
  WHERE json_extract(value, '$.key') = ? AND json_extract(value, '$.type') != 'rest'
    AND ? BETWEEN json_extract(value, '$.date') AND COALESCE(json_extract(value, '$.until'), json_extract(value, '$.date'))
))`;
const sessionArgs = (uid, key, date) => [key, uid, key, date];

async function sessionConflict(userId, key) {
  const logged = await one(`SELECT id FROM ${t('checkins')} WHERE user_id = ? AND session_key = ?`, [userId, key]);
  if (logged) throw new AppError('ALREADY_LOGGED', '这次训练已记过，刷新后可修改原记录', 409);
  throw new AppError('SESSION_CHANGED', '请查看最新安排，或单独记录这次运动', 409);
}

export async function addCheckin(userId, input = {}) {
  const d = await recordedDate(userId, input.date);
  const label = cleanText(input.label, { field: '标题', max: 60 });
  const body = cleanText(input.body, { field: '内容', max: 1000 });
  const data = cleanData(input.data);
  const time = cleanTime(input.time);
  const key = keyOrNull(input.session_key);
  const submission = keyOrNull(input.submission_id);
  validateCheckin({ kind: input.kind, label, body, data, session_key: key });
  const values = [d, time, input.kind, label, body, JSON.stringify(data), key];
  const hash = submission && createHash('sha256').update(JSON.stringify(values)).digest('hex');
  const now = Date.now();
  const rs = await run(
    `INSERT INTO ${t('checkins')} (user_id, local_date, time, kind, label, body, data, session_key, submission_id, submission_hash, created_at, updated_at)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${validSession}
       AND (SELECT COUNT(*) FROM ${t('checkins')} WHERE user_id = ? AND local_date = ?) < 60
     ON CONFLICT DO NOTHING RETURNING *`,
    [userId, ...values, submission, hash, now, now, ...sessionArgs(userId, key, d), userId, d],
  );
  if (rs.rows.length) return checkinRow(rs.rows[0]);
  if (submission) {
    const row = await one(`SELECT * FROM ${t('checkins')} WHERE user_id = ? AND submission_id = ?`, [userId, submission]);
    if (row?.submission_hash === hash) return checkinRow(row);
    if (row) throw new AppError('CONFLICT', '这次提交的内容变了，请修改原记录', 409);
  }
  if (key) return sessionConflict(userId, key);
  throw new AppError('LIMIT', '这一天的打卡太多了');
}

function mergeData(previous, patch) {
  const result = { ...previous };
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete result[k];
    else if (k === 'macros' && typeof v === 'object' && !Array.isArray(v)) result.macros = mergeData(previous.macros, v);
    else Object.defineProperty(result, k, { value: v, writable: true, configurable: true, enumerable: true });
  }
  return result;
}

export async function updateCheckin(userId, id, patch = {}) {
  const cur = await one(`SELECT * FROM ${t('checkins')} WHERE id = ? AND user_id = ?`, [Number(id), userId]);
  if (!cur) throw new AppError('NOT_FOUND', '没有这条打卡', 404);
  const c = checkinRow(cur);
  const kind = patch.kind ?? c.kind;
  const same = kind === c.kind;
  const delta = cleanData(patch.data);
  if (same && kind === 'workout') {
    const changedSport = 'sport' in delta && delta.sport !== c.data.sport;
    const changedDuration = 'minutes' in delta && delta.minutes !== c.data.minutes;
    if (changedSport && !('met' in delta)) delta.met = null;
    if ((changedSport || changedDuration) && !['device', 'manual'].includes(c.data.active_kcal_source) && !('active_kcal' in delta)) {
      delta.active_kcal = null;
    }
    if ('active_kcal' in delta && !('active_kcal_source' in delta)) delta.active_kcal_source = null;
  }
  const next = {
    kind,
    date: 'date' in patch ? await recordedDate(userId, patch.date) : c.date,
    time: 'time' in patch ? cleanTime(patch.time) : c.time,
    label: 'label' in patch ? cleanText(patch.label, { field: '标题', max: 60 }) : c.label,
    body: 'body' in patch ? cleanText(patch.body, { field: '内容', max: 1000 }) : c.body,
    data: cleanData(mergeData(same ? c.data : {}, delta)),
    session_key: 'session_key' in patch ? keyOrNull(patch.session_key) : same ? c.session_key : null,
  };
  validateCheckin(next);
  const changedKey = next.session_key !== c.session_key || next.date !== c.date;
  const rs = await run(
    `UPDATE OR IGNORE ${t('checkins')} SET kind = ?, local_date = ?, time = ?, label = ?, body = ?, data = ?, session_key = ?, updated_at = ?
      WHERE id = ? AND user_id = ? AND updated_at = ? AND ${validSession} RETURNING *`,
    [next.kind, next.date, next.time, next.label, next.body, JSON.stringify(next.data), next.session_key,
      Math.max(Date.now(), cur.updated_at + 1), Number(id), userId, cur.updated_at, ...sessionArgs(userId, changedKey ? next.session_key : null, next.date)],
  );
  if (rs.rows.length) return checkinRow(rs.rows[0]);
  if (changedKey && next.session_key) return sessionConflict(userId, next.session_key);
  throw new AppError('CONFLICT', '记录已变更，请刷新后重试', 409);
}

export async function deleteCheckin(userId, id) {
  const rs = await run(`DELETE FROM ${t('checkins')} WHERE id = ? AND user_id = ?`, [Number(id), userId]);
  if (!rs.rowsAffected) throw new AppError('NOT_FOUND', '没有这条打卡', 404);
  return { deleted: Number(id) };
}

export async function listCheckins(userId, { from, to, kind, limit } = {}) {
  const today = await userToday(userId);
  const end = to ? await dateOrToday(userId, to) : today;
  const start = from ? await dateOrToday(userId, from) : addDays(end, -13);
  if (start > end) throw new AppError('INVALID', '开始日期晚于结束日期');
  if (kind && !CHECKIN_KINDS.includes(kind)) throw new AppError('INVALID', '没有这个打卡类型');
  const n = Math.min(Math.max(Number(limit) || 200, 1), 500);
  const rows = await all(
    `SELECT * FROM ${t('checkins')} WHERE user_id = ? AND local_date >= ? AND local_date <= ? ${kind ? 'AND kind = ?' : ''}
      ORDER BY local_date DESC, COALESCE(time, '99:99') DESC, id DESC LIMIT ?`,
    kind ? [userId, start, end, kind, n] : [userId, start, end, n],
  );
  return { from: start, to: end, checkins: rows.map(checkinRow) };
}

// Recorded events are the only input to totals. Plans and coaching notes never create activity.
function summarize(checkins, targets) {
  return {
    nutrition: nutritionSummary(checkins, targets),
    activity: activitySummary(checkins),
    recovery: recoverySummary(checkins),
  };
}

async function eventsBetween(userId, start, end) {
  const rows = await all(`SELECT * FROM ${t('checkins')} WHERE user_id = ? AND local_date BETWEEN ? AND ?
    ORDER BY local_date, COALESCE(time, '99:99'), id`, [userId, start, end]);
  return rows.map(checkinRow);
}

export async function getDay(userId, date) {
  const d = await dateOrToday(userId, date);
  const [targets, sessions, checkins, review] = await Promise.all([
    targetsDuring(userId, d), workoutSessions(userId, d, d), eventsBetween(userId, d, d),
    one(`SELECT summary, tomorrow FROM ${t('days')} WHERE user_id = ? AND local_date = ?`, [userId, d]),
  ]);
  return { date: d, checkins, review, ...summarize(checkins, targets(d)), sessions };
}

export async function saveDay(userId, date, input = {}) {
  const d = await dateOrToday(userId, date);
  const summary = cleanText(input.summary, { field: '复盘', max: 500 });
  const tomorrow = cleanText(input.tomorrow, { field: '明天', max: 200 });
  return one(
    `INSERT INTO ${t('days')} (user_id, local_date, summary, tomorrow, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id, local_date) DO UPDATE SET
       summary = CASE WHEN ? THEN excluded.summary ELSE summary END,
       tomorrow = CASE WHEN ? THEN excluded.tomorrow ELSE tomorrow END, updated_at = excluded.updated_at
     RETURNING local_date AS date, summary, tomorrow`,
    [userId, d, summary, tomorrow, Date.now(), Number('summary' in input), Number('tomorrow' in input)],
  );
}

export async function getWeek(userId, date) {
  const start = cycleStart(await dateOrToday(userId, date));
  const end = addDays(start, 6);
  const [sessions, events, targets, review, today] = await Promise.all([
    workoutSessions(userId, start, end), eventsBetween(userId, start, end), targetsDuring(userId, start, end),
    one(`SELECT summary, best, next FROM ${t('weeks')} WHERE user_id = ? AND week_start = ?`, [userId, start]),
    userToday(userId),
  ]);
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(start, i);
    const recorded = events.filter((c) => c.date === date);
    const { nutrition, activity, recovery } = summarize(recorded, targets(date));
    return { date, logged: recorded.length > 0, meals: nutrition.meals, trained: activity.workouts > 0,
      minutes: activity.minutes, nutrition, recovery, activity };
  });
  const nights = days.map((x) => x.recovery.hours).filter((h) => h != null);
  const goals = targets(start);
  const activity = activitySummary(events, goals.weekly_active_kcal_goal);
  return {
    week_start: start, week_end: end, as_of: today, sessions, plan_days: goals.plan_days, days, activity, review,
    stats: {
      logged_days: days.filter((x) => x.logged).length,
      trained_days: days.filter((x) => x.trained).length,
      minutes: activity.minutes,
      sleep_nights: nights.length,
      average_sleep_hours: nights.length ? Math.round(10 * nights.reduce((a, b) => a + b, 0) / nights.length) / 10 : null,
    },
  };
}

export async function saveWeek(userId, date, input = {}) {
  const start = cycleStart(await dateOrToday(userId, date));
  const summary = cleanText(input.summary, { field: '总结', max: 1000 });
  const best = cleanText(input.best, { field: '最棒的一件事', max: 200 });
  const next = cleanText(input.next, { field: '下周改的一件事', max: 200 });
  // Like the day review: only the fields in this call change, the others keep what was written before.
  return one(
    `INSERT INTO ${t('weeks')} (user_id, week_start, summary, best, next, updated_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, week_start) DO UPDATE SET
       summary = CASE WHEN ? THEN excluded.summary ELSE summary END,
       best = CASE WHEN ? THEN excluded.best ELSE best END,
       next = CASE WHEN ? THEN excluded.next ELSE next END, updated_at = excluded.updated_at
     RETURNING week_start, summary, best, next`,
    [userId, start, summary, best, next, Date.now(), Number('summary' in input), Number('best' in input), Number('next' in input)],
  );
}

const BODY_DAYS = 366;

// Weight and body fat come from the same check-ins as everything else. Nothing is stored as a summary.
export async function getBody(userId, { from, to } = {}) {
  const end = to ? await dateOrToday(userId, to) : await userToday(userId);
  const start = from ? await dateOrToday(userId, from) : addDays(end, -89);
  if (start > end) throw new AppError('INVALID', '开始日期晚于结束日期');
  if (start < addDays(end, 1 - BODY_DAYS)) throw new AppError('INVALID', '一次最多看一年');
  const [rows, targets] = await Promise.all([
    all(`SELECT * FROM ${t('checkins')} WHERE user_id = ? AND kind = 'weight' AND local_date BETWEEN ? AND ?
      ORDER BY local_date, COALESCE(time, '99:99'), id`, [userId, start, end]),
    targetsDuring(userId, end),
  ]);
  const { weight_goal, body_fat_goal } = targets(end);
  return { from: start, to: end, ...bodyTrend(rows.map(checkinRow)), targets: { weight_goal, body_fat_goal } };
}

export const PLAN_KINDS = ['workout', 'meal', 'life'];

export async function savePlan(userId, input = {}) {
  if (!PLAN_KINDS.includes(input.kind)) throw new AppError('INVALID', '计划类型不正确');
  const title = cleanText(input.title, { field: '标题', max: 60, required: true });
  const content = cleanText(input.content, { field: '计划内容', max: 6000, required: true });
  const change = cleanText(input.change_note, { field: '改了什么', max: 200 });
  const submission = keyOrNull(input.submission_id);
  const base = input.base_version ?? null;
  if (base !== null && (!Number.isInteger(base) || base < 0)) throw new AppError('INVALID', '版本不正确');
  let sessions = null;
  if (input.sessions !== undefined) {
    const parsed = sessionsSchema.safeParse(input.sessions);
    if (input.kind !== 'workout' || !parsed.success) throw new AppError('INVALID', '请检查运动安排的日期、项目和标识');
    sessions = JSON.stringify(parsed.data);
  }
  // A text-only edit preserves the current schedule. [] explicitly clears it.
  const rs = await run(
    `INSERT INTO ${t('plans')} (user_id, kind, version, title, content, change_note, sessions, submission_id, created_at)
     SELECT ?, ?, COALESCE(MAX(version), 0) + 1, ?, ?, ?,
       COALESCE(?, (SELECT sessions FROM ${t('plans')} WHERE user_id = ? AND kind = ? ORDER BY version DESC LIMIT 1)), ?, ?
     FROM ${t('plans')} WHERE user_id = ? AND kind = ?
     HAVING ? IS NULL OR COALESCE(MAX(version), 0) = ?
     ON CONFLICT DO NOTHING RETURNING version`,
    [userId, input.kind, title, content, change, sessions, userId, input.kind, submission, Date.now(), userId, input.kind, base, base],
  );
  let version = rs.rows[0]?.version;
  if (!version && submission) {
    const old = await one(`SELECT * FROM ${t('plans')} WHERE user_id = ? AND submission_id = ?`, [userId, submission]);
    if (old && old.kind === input.kind && old.title === title && old.content === content && old.change_note === change &&
      (sessions === null || old.sessions === sessions)) version = old.version;
  }
  if (!version) throw new AppError('CONFLICT', '计划已变更，请重新读取后调整', 409);
  return { kind: input.kind, version: Number(version), title, content, change_note: change };
}

async function workoutSessions(userId, from, to) {
  const rows = await all(
    `SELECT s.value, c.local_date AS logged_on
       FROM json_each((SELECT sessions FROM ${t('plans')} WHERE user_id = ? AND kind = 'workout' ORDER BY version DESC LIMIT 1)) s
       LEFT JOIN ${t('checkins')} c ON c.user_id = ? AND c.session_key = json_extract(s.value, '$.key')
      WHERE json_extract(s.value, '$.date') <= ?
        AND COALESCE(json_extract(s.value, '$.until'), json_extract(s.value, '$.date')) >= ?
      ORDER BY json_extract(s.value, '$.date'), s.key`, [userId, userId, to, from],
  );
  return rows.map((r) => ({ ...JSON.parse(r.value), logged_on: r.logged_on ?? null }));
}

export async function getPlans(userId, { kind, history: withHistory = false } = {}) {
  if (kind && !PLAN_KINDS.includes(kind)) throw new AppError('INVALID', '没有这种计划');
  const rows = await all(
    `SELECT kind, version, title, content, sessions, change_note, created_at FROM ${t('plans')}
      WHERE user_id = ? ${kind ? 'AND kind = ?' : ''} AND (kind, version) IN
       (SELECT kind, MAX(version) FROM ${t('plans')} WHERE user_id = ? GROUP BY kind)`,
    kind ? [userId, kind, userId] : [userId, userId],
  );
  const out = {};
  for (const { kind, sessions, ...current } of rows) {
    if (sessions) current.sessions = JSON.parse(sessions);
    out[kind] = { current, history: [] };
  }
  if (withHistory) {
    const older = await all(
      `SELECT kind, version, title, change_note, created_at FROM ${t('plans')} WHERE user_id = ? ${kind ? 'AND kind = ?' : ''}
       ORDER BY kind, version DESC`, kind ? [userId, kind] : [userId],
    );
    for (const { kind, ...p } of older) if (p.version < out[kind]?.current.version) out[kind].history.push(p);
  }
  return out;
}
