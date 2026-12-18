// 业务逻辑：网页 API 和 MCP 工具都只调这里。只认 userId（来自网关身份），不认 Cookie / JWT。
// 每个操作：读出这个用户的全部数据 → 用 rules.js 的规则校验 → 写库 → 返回最新状态。
import { randomUUID } from 'node:crypto';
import { db } from './db.js';
import { t } from './config.js';
import { AppError } from './errors.js';
import * as R from './rules.js';

export { AppError };

export const LIMITS = {
  todoName: 24,
  todoNote: 40,
  habitName: 12,
  evText: 80,
  evTextMin: 5,
  todos: 3000,
  habits: 30,
  photos: 300,
  photoBytes: 400 * 1024,
};
const ID_RE = /^[A-Za-z0-9_-]{6,40}$/;
const newId = (p) => p + randomUUID().replace(/-/g, '').slice(0, 16);
const bad = (msg) => new AppError('INVALID', msg);
const notFound = (what) => new AppError('NOT_FOUND', `找不到这个${what}`, 404);

// 「现在」：线上永远是服务器时间。本地测试（DAKA_TEST_CLOCK=1 且不在 Vercel 上）允许请求头 x-daka-now 模拟时钟。
export function nowFrom(headers) {
  if (process.env.DAKA_TEST_CLOCK === '1' && !process.env.VERCEL) {
    const v = headers?.get?.('x-daka-now');
    const ms = v ? Date.parse(v) : NaN;
    if (!Number.isNaN(ms)) return ms;
  }
  return Date.now();
}

// ---------- 读 ----------
const parseJson = (s, d) => {
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v : d;
  } catch {
    return d;
  }
};
const evOf = (r) => (r.ev_at ? { text: r.ev_text || '', photo: r.ev_photo || null, at: r.ev_at } : null);
function rowToTodo(r) {
  return {
    id: r.id,
    name: r.name,
    note: r.note || '',
    date: r.date,
    time: r.time || '',
    remind: !!r.remind,
    pose: r.pose,
    poseAuto: !!r.pose_auto,
    createdAt: r.created_at,
    doneAt: r.done_at || null,
    ev: evOf(r),
    snoozes: parseJson(r.snoozes, []),
    rescheduledFrom: r.rescheduled_from || null,
  };
}
function rowToHabit(r) {
  return { id: r.id, name: r.name, pose: r.pose, poseAuto: !!r.pose_auto, freq: r.freq, n: Number(r.n), remind: r.remind || '', created: r.created, createdAt: r.created_at, checks: {} };
}

// 这个用户的全部数据 + 时钟。一次往返（batch 读）。
export async function load(userId, nowMs = Date.now()) {
  const [st, td, hb, ck] = await db().batch(
    [
      { sql: `SELECT tz FROM ${t('settings')} WHERE user_id = ?`, args: [userId] },
      { sql: `SELECT * FROM ${t('todos')} WHERE user_id = ?`, args: [userId] },
      { sql: `SELECT * FROM ${t('habits')} WHERE user_id = ? ORDER BY created_at, id`, args: [userId] },
      { sql: `SELECT habit_id, day, at, ev_text, ev_photo, ev_at FROM ${t('checkins')} WHERE user_id = ?`, args: [userId] },
    ],
    'read',
  );
  const tz = st.rows[0]?.tz || R.DEFAULT_TZ;
  const c = R.clockFor(tz, nowMs);
  const todos = td.rows.map(rowToTodo).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const habits = hb.rows.map(rowToHabit);
  const byId = new Map(habits.map((h) => [h.id, h]));
  for (const r of ck.rows) {
    const h = byId.get(r.habit_id);
    if (h) h.checks[r.day] = evOf(r) ? { at: r.at, ev: evOf(r) } : { at: r.at };
  }
  return { userId, c, tz: c.tz, todos, habits };
}

// 网页用的状态：形状和原型的 S 一样（todos / habits.checks），证据照片换成本应用的私有地址。
const evOut = (ev) => (ev ? { url: ev.photo ? `/api/photos/${ev.photo}` : null, text: ev.text, at: ev.at } : null);
export function stateOf(x) {
  return {
    tz: x.tz,
    today: x.c.today,
    now: x.c.hm,
    todos: x.todos.map((td) => ({ ...td, ev: evOut(td.ev) })),
    habits: x.habits.map((h) => ({
      ...h,
      checks: Object.fromEntries(Object.entries(h.checks).map(([d, v]) => [d, v.ev ? { at: v.at, ev: evOut(v.ev) } : { at: v.at }])),
    })),
  };
}
export async function getState(userId, nowMs) {
  return stateOf(await load(userId, nowMs));
}

// ---------- 校验 ----------
const str = (v, max, what, { min = 0 } = {}) => {
  if (v == null) v = '';
  if (typeof v !== 'string') throw bad(`${what}格式不对`);
  const s = v.trim().replace(/\s+/g, ' ');
  if (s.length < min) throw bad(min > 1 ? `${what}至少 ${min} 个字` : `${what}不能为空`);
  if ([...s].length > max) throw bad(`${what}最多 ${max} 个字`);
  return s;
};
function day(v, what = '日期') {
  if (!R.isDay(v)) throw bad(`${what}要写成 YYYY-MM-DD`);
  if (v < R.MIN_DAY || v > R.MAX_DAY) throw bad(`${what}要在 ${R.MIN_DAY} 到 ${R.MAX_DAY} 之间`);
  return v;
}
function hm(v, what = '时间') {
  if (v == null || v === '') return '';
  if (!R.isHm(v)) throw bad(`${what}要写成 HH:MM（24 小时制）`);
  return v;
}
function poseOf(input, name, prev) {
  // 显式选了姿势 → 手动（poseAuto=false）；poseAuto=true 或没传且原来是自动 → 按名字自动选
  if (input.poseAuto === true) return { pose: R.poseFor(name), poseAuto: true };
  if (input.pose != null) {
    if (!R.POSES.includes(input.pose)) throw bad('没有这个小塔姿势');
    if (input.poseAuto === false || !prev || input.pose !== prev.pose) return { pose: input.pose, poseAuto: false };
  }
  if (prev && !prev.poseAuto) return { pose: prev.pose, poseAuto: false };
  return { pose: R.poseFor(name), poseAuto: true };
}
const clientId = (v, p) => {
  if (v == null || v === '') return newId(p);
  if (typeof v !== 'string' || !ID_RE.test(v)) throw bad('ID 格式不对');
  return v;
};

function todoFields(input, x, prev) {
  const name = input.name !== undefined || !prev ? str(input.name, LIMITS.todoName, '事项名称', { min: 1 }) : prev.name;
  const note = input.note !== undefined ? str(input.note, LIMITS.todoNote, '备注') : prev ? prev.note : '';
  const date = input.date !== undefined && input.date !== null ? day(input.date) : prev ? prev.date : x.c.today;
  const time = input.time !== undefined ? hm(input.time) : prev ? prev.time : '';
  let remind = input.remind !== undefined ? !!input.remind : prev && input.time === undefined ? prev.remind : !!time;
  if (!time) remind = false;
  return { name, note, date, time, remind, ...poseOf(input, name, prev) };
}
function habitFields(input, prev) {
  const name = input.name !== undefined || !prev ? str(input.name, LIMITS.habitName, '打卡名称', { min: 1 }) : prev.name;
  const freq = input.freq !== undefined ? input.freq : prev ? prev.freq : 'daily';
  if (freq !== 'daily' && freq !== 'weekly') throw bad('频率只能是每天或每周 N 次');
  let n = input.n !== undefined ? Number(input.n) : prev ? prev.n : 3;
  if (freq === 'daily') n = 7;
  else if (!Number.isInteger(n) || n < 1 || n > 7) throw bad('每周次数要在 1 到 7 之间');
  const remind = input.remind !== undefined ? hm(input.remind, '提醒时间') : prev ? prev.remind : '';
  return { name, freq, n, remind, ...poseOf(input, name, prev) };
}

const findTodo = (x, id) => x.todos.find((td) => td.id === id) || null;
const findHabit = (x, id) => x.habits.find((h) => h.id === id) || null;
const mustTodo = (x, id) => findTodo(x, id) || (() => { throw notFound('待办'); })();
const mustHabit = (x, id) => findHabit(x, id) || (() => { throw notFound('打卡项'); })();

// ---------- 写：设置 ----------
export async function setTimezone(userId, tz, nowMs) {
  if (!R.validTz(tz)) throw bad('时区要写成 IANA 名称，比如 Asia/Shanghai');
  await db().execute({
    sql: `INSERT INTO ${t('settings')} (user_id, tz, updated_at) VALUES (?, ?, ?)
          ON CONFLICT(user_id) DO UPDATE SET tz = excluded.tz, updated_at = excluded.updated_at`,
    args: [userId, tz, Date.now()],
  });
  return load(userId, nowMs);
}

// ---------- 写：待办 ----------
export async function addTodo(userId, input, nowMs) {
  const x = await load(userId, nowMs);
  const id = clientId(input.id, 't');
  const existing = findTodo(x, id);
  if (existing) return { x, todo: existing, created: false }; // 同一个 ID 重试 = 同一次
  if (x.todos.length >= LIMITS.todos) throw new AppError('LIMIT', '事项太多了，先删掉一些旧的吧');
  const f = todoFields(input, x, null);
  await db().execute({
    sql: `INSERT INTO ${t('todos')} (user_id, id, name, note, date, time, remind, pose, pose_auto, created_at, snoozes, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?) ON CONFLICT(user_id, id) DO NOTHING`,
    args: [userId, id, f.name, f.note, f.date, f.time, f.remind ? 1 : 0, f.pose, f.poseAuto ? 1 : 0, x.c.iso, Date.now()],
  });
  const y = await load(userId, nowMs);
  return { x: y, todo: findTodo(y, id), created: true };
}

// resched = 「重新约个时间」：记下原来的日期（「从 X 月 X 日挪过来的」）
export async function updateTodo(userId, id, input, nowMs, { resched = false } = {}) {
  const x = await load(userId, nowMs);
  const prev = mustTodo(x, id);
  const f = todoFields(input, x, prev);
  await db().execute({
    sql: `UPDATE ${t('todos')} SET name = ?, note = ?, date = ?, time = ?, remind = ?, pose = ?, pose_auto = ?,
          rescheduled_from = ?, updated_at = ? WHERE user_id = ? AND id = ?`,
    args: [f.name, f.note, f.date, f.time, f.remind ? 1 : 0, f.pose, f.poseAuto ? 1 : 0, resched ? prev.date : prev.rescheduledFrom, Date.now(), userId, id],
  });
  const y = await load(userId, nowMs);
  return { x: y, todo: findTodo(y, id) };
}

// 完成。evidenceText：给「溜走的」事补录（文字证据）。已经完成的再完成一次不报错（幂等）。
export async function completeTodo(userId, id, nowMs, { evidenceText } = {}) {
  const x = await load(userId, nowMs);
  const td = mustTodo(x, id);
  if (R.isDone(td)) return { x, todo: td, already: true };
  if (evidenceText != null && evidenceText !== '') {
    if (!R.canBackfillTodo(td, x.c)) throw new AppError('NOT_BACKFILLABLE', `只有最近 ${R.BACKFILL_TODO_DAYS} 天溜走的事（定了时间、那天已经过去）能补录`);
    const text = str(evidenceText, LIMITS.evText, '补录说明', { min: LIMITS.evTextMin });
    await run(`UPDATE ${t('todos')} SET done_at = ?, ev_text = ?, ev_photo = NULL, ev_at = ?, updated_at = ? WHERE user_id = ? AND id = ? AND done_at IS NULL`, [x.c.iso, text, x.c.iso, Date.now(), userId, id]);
  } else {
    await run(`UPDATE ${t('todos')} SET done_at = ?, updated_at = ? WHERE user_id = ? AND id = ? AND done_at IS NULL`, [x.c.iso, Date.now(), userId, id]);
  }
  const y = await load(userId, nowMs);
  return { x: y, todo: findTodo(y, id), already: false };
}

// 标回没做完：清掉完成时间和补录证据；过去日期的回到今天
export async function reopenTodo(userId, id, nowMs) {
  const x = await load(userId, nowMs);
  const td = mustTodo(x, id);
  const stmts = [
    {
      sql: `UPDATE ${t('todos')} SET done_at = NULL, ev_text = NULL, ev_photo = NULL, ev_at = NULL, date = ?, updated_at = ? WHERE user_id = ? AND id = ?`,
      args: [td.date < x.c.today ? x.c.today : td.date, Date.now(), userId, id],
    },
  ];
  if (td.ev?.photo) stmts.push(delPhoto(userId, td.ev.photo));
  await db().batch(stmts, 'write');
  const y = await load(userId, nowMs);
  return { x: y, todo: findTodo(y, id) };
}

// 晚点再提醒：15m / 1h / eve（今晚 20:00）。记一次「晚点」，改到新时间并打开提醒。
export async function snoozeTodo(userId, id, k, nowMs) {
  if (k && typeof k === 'object') {
    if (k.minutes != null && !(Number.isInteger(k.minutes) && k.minutes >= 1 && k.minutes <= 720)) throw bad('晚点分钟数要在 1 到 720 之间');
    if (k.minutes == null && !R.isHm(k.at)) throw bad('晚点到的时间要写成 HH:MM');
  } else if (!R.SNOOZES[k]) throw bad('晚点只能选 15m、1h 或 eve');
  const x = await load(userId, nowMs);
  const td = mustTodo(x, id);
  if (R.isDone(td)) throw new AppError('ALREADY_DONE', '这件事已经做完了');
  const to = R.snoozeTarget(k, x.c);
  const label = R.snoozeLabel(to, x.c);
  const snoozes = [...td.snoozes, { day: x.c.today, at: x.c.hm, to: label }].slice(-50);
  await run(`UPDATE ${t('todos')} SET date = ?, time = ?, remind = 1, snoozes = ?, updated_at = ? WHERE user_id = ? AND id = ? AND done_at IS NULL`, [to.day, to.time, JSON.stringify(snoozes), Date.now(), userId, id]);
  const y = await load(userId, nowMs);
  return { x: y, todo: findTodo(y, id), label };
}

export async function deleteTodo(userId, id, nowMs) {
  const x = await load(userId, nowMs);
  const td = mustTodo(x, id);
  const stmts = [{ sql: `DELETE FROM ${t('todos')} WHERE user_id = ? AND id = ?`, args: [userId, id] }];
  if (td.ev?.photo) stmts.push(delPhoto(userId, td.ev.photo));
  await db().batch(stmts, 'write');
  return { x: await load(userId, nowMs), todo: td };
}

// ---------- 写：打卡项 ----------
export async function addHabit(userId, input, nowMs) {
  const x = await load(userId, nowMs);
  const id = clientId(input.id, 'h');
  const existing = findHabit(x, id);
  if (existing) return { x, habit: existing, created: false };
  if (x.habits.length >= LIMITS.habits) throw new AppError('LIMIT', `打卡项最多 ${LIMITS.habits} 个`);
  const f = habitFields(input, null);
  if (x.habits.some((h) => h.name === f.name)) throw new AppError('DUPLICATE', `已经有「${f.name}」这个打卡了`);
  await run(
    `INSERT INTO ${t('habits')} (user_id, id, name, pose, pose_auto, freq, n, remind, created, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, id) DO NOTHING`,
    [userId, id, f.name, f.pose, f.poseAuto ? 1 : 0, f.freq, f.n, f.remind, x.c.today, x.c.iso, Date.now()],
  );
  const y = await load(userId, nowMs);
  return { x: y, habit: findHabit(y, id), created: true };
}
export async function updateHabit(userId, id, input, nowMs) {
  const x = await load(userId, nowMs);
  const prev = mustHabit(x, id);
  const f = habitFields(input, prev);
  if (x.habits.some((h) => h.id !== id && h.name === f.name)) throw new AppError('DUPLICATE', `已经有「${f.name}」这个打卡了`);
  await run(`UPDATE ${t('habits')} SET name = ?, pose = ?, pose_auto = ?, freq = ?, n = ?, remind = ?, updated_at = ? WHERE user_id = ? AND id = ?`, [
    f.name, f.pose, f.poseAuto ? 1 : 0, f.freq, f.n, f.remind, Date.now(), userId, id,
  ]);
  const y = await load(userId, nowMs);
  return { x: y, habit: findHabit(y, id) };
}
// 删除打卡项：打卡记录和补录照片一起删
export async function deleteHabit(userId, id, nowMs) {
  const x = await load(userId, nowMs);
  const h = mustHabit(x, id);
  const stmts = [
    { sql: `DELETE FROM ${t('photos')} WHERE user_id = ? AND id IN (SELECT ev_photo FROM ${t('checkins')} WHERE user_id = ? AND habit_id = ? AND ev_photo IS NOT NULL)`, args: [userId, userId, id] },
    { sql: `DELETE FROM ${t('checkins')} WHERE user_id = ? AND habit_id = ?`, args: [userId, id] },
    { sql: `DELETE FROM ${t('habits')} WHERE user_id = ? AND id = ?`, args: [userId, id] },
  ];
  await db().batch(stmts, 'write');
  return { x: await load(userId, nowMs), habit: h };
}

// ---------- 写：打卡 ----------
// 今天打卡（幂等：今天已经打过 → already）
export async function checkin(userId, habitId, nowMs) {
  const x = await load(userId, nowMs);
  const h = mustHabit(x, habitId);
  if (R.checked(h, x.c.today)) return { x, habit: h, already: true };
  await run(`INSERT INTO ${t('checkins')} (user_id, habit_id, day, at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, habit_id, day) DO NOTHING`, [userId, habitId, x.c.today, x.c.iso]);
  const y = await load(userId, nowMs);
  return { x: y, habit: findHabit(y, habitId), already: false };
}
// 撤销某天的打卡（默认今天）；补录的照片一起删
export async function undoCheckin(userId, habitId, d, nowMs) {
  const x = await load(userId, nowMs);
  const h = mustHabit(x, habitId);
  const dd = d ? day(d) : x.c.today;
  const ck = h.checks[dd];
  if (!ck) throw new AppError('NOT_CHECKED', `${R.dayLabel(dd, x.c)}没有打卡记录`);
  const stmts = [{ sql: `DELETE FROM ${t('checkins')} WHERE user_id = ? AND habit_id = ? AND day = ?`, args: [userId, habitId, dd] }];
  if (ck.ev?.photo) stmts.push(delPhoto(userId, ck.ev.photo));
  await db().batch(stmts, 'write');
  const y = await load(userId, nowMs);
  return { x: y, habit: findHabit(y, habitId), day: dd };
}

// ---------- 补录 ----------
// key: 'h:<打卡项id>:<YYYY-MM-DD>'（漏打的那天）或 't:<待办id>'（溜走的事）；证据：照片或 ≥5 个字的文字，有一样就行。
export async function backfill(userId, { key, text, photo }, nowMs) {
  if (typeof key !== 'string') throw bad('补哪一条？');
  const evText = str(text, LIMITS.evText, '补录说明');
  const img = photo ? decodePhoto(photo) : null;
  if (!img && evText.length < LIMITS.evTextMin) throw bad(`放张照片，或者写 ${LIMITS.evTextMin} 个字以上`);
  const x = await load(userId, nowMs);
  const stmts = [];
  let photoId = null;
  if (img) {
    const n = (await db().execute({ sql: `SELECT COUNT(*) AS n FROM ${t('photos')} WHERE user_id = ?`, args: [userId] })).rows[0].n;
    if (Number(n) >= LIMITS.photos) throw new AppError('LIMIT', '补录照片太多了，先删掉一些旧的补录吧');
    photoId = newId('p');
    stmts.push({ sql: `INSERT INTO ${t('photos')} (user_id, id, mime, data, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?)`, args: [userId, photoId, img.mime, img.b64, img.bytes, Date.now()] });
  }
  let result;
  if (key.startsWith('h:')) {
    const [, id, d] = key.split(':');
    const h = mustHabit(x, id);
    if (!R.isDay(d) || !R.canBackfillHabitDay(h, d, x.c)) throw new AppError('NOT_BACKFILLABLE', `只能补最近 ${R.BACKFILL_HABIT_DAYS} 天里漏打的卡（开始打卡之后、今天之前）`);
    stmts.push({
      sql: `INSERT INTO ${t('checkins')} (user_id, habit_id, day, at, ev_text, ev_photo, ev_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: [userId, id, d, x.c.iso, evText, photoId, x.c.iso],
    });
    result = { kind: 'checkin', habitId: id, day: d };
  } else if (key.startsWith('t:')) {
    const id = key.slice(2);
    const td = mustTodo(x, id);
    if (!R.canBackfillTodo(td, x.c)) throw new AppError('NOT_BACKFILLABLE', `只有最近 ${R.BACKFILL_TODO_DAYS} 天溜走的事能补录`);
    stmts.push({
      sql: `UPDATE ${t('todos')} SET done_at = ?, ev_text = ?, ev_photo = ?, ev_at = ?, updated_at = ? WHERE user_id = ? AND id = ? AND done_at IS NULL`,
      args: [x.c.iso, evText, photoId, x.c.iso, Date.now(), userId, id],
    });
    result = { kind: 'todo', todoId: id };
  } else throw bad('补哪一条？');
  await db().batch(stmts, 'write');
  return { x: await load(userId, nowMs), ...result };
}

// MCP：给打卡项补某一天（文字证据）
export async function backfillCheckin(userId, habitId, d, text, nowMs) {
  return backfill(userId, { key: `h:${habitId}:${d}`, text }, nowMs);
}

// ---------- 照片（补录证据，只给主人自己看） ----------
function decodePhoto(dataUrl) {
  if (typeof dataUrl !== 'string') throw bad('照片格式不对');
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) throw bad('照片只能是 JPG、PNG 或 WebP');
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length) throw bad('照片是空的');
  if (buf.length > LIMITS.photoBytes) throw new AppError('TOO_LARGE', '照片太大了，换一张小一点的吧', 413);
  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const isPng = buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const isWebp = buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP';
  const mime = isJpeg ? 'image/jpeg' : isPng ? 'image/png' : isWebp ? 'image/webp' : null;
  if (!mime) throw bad('照片只能是 JPG、PNG 或 WebP');
  return { mime, b64: buf.toString('base64'), bytes: buf.length };
}
export async function getPhoto(userId, id) {
  if (typeof id !== 'string' || !ID_RE.test(id)) return null;
  const r = (await db().execute({ sql: `SELECT mime, data FROM ${t('photos')} WHERE user_id = ? AND id = ?`, args: [userId, id] })).rows[0];
  return r ? { mime: r.mime, body: Buffer.from(r.data, 'base64') } : null;
}
const delPhoto = (userId, id) => ({ sql: `DELETE FROM ${t('photos')} WHERE user_id = ? AND id = ?`, args: [userId, id] });

// 清空重来：删掉这个用户的待办、打卡、补录照片（账号和时区保留）
export async function reset(userId, nowMs) {
  await db().batch(
    ['photos', 'checkins', 'habits', 'todos'].map((n) => ({ sql: `DELETE FROM ${t(n)} WHERE user_id = ?`, args: [userId] })),
    'write',
  );
  return load(userId, nowMs);
}

async function run(sql, args) {
  return db().execute({ sql, args });
}

// ---------- 给小塔看的视图（MCP） ----------
const whenOf = (td, c) => (td.time ? `${R.dayLabel(td.date, c)} ${td.time}` : td.date === c.today ? '今天 随时' : `${R.dayLabel(td.date, c)} 随时`);
export function todoView(td, c) {
  const v = { id: td.id, name: td.name, date: td.date, time: td.time || null, when: whenOf(td, c), remind: td.remind, status: R.todoStatus(td, c) };
  if (td.note) v.note = td.note;
  if (td.doneAt) v.done_at = `${R.localDay(td.doneAt, c.tz)} ${R.localHm(td.doneAt, c.tz)}`;
  if (td.ev) v.backfill_note = td.ev.text || '（照片）';
  if (td.snoozes.length) v.snoozed_times = td.snoozes.length;
  if (R.isOverdue(td, c)) v.overdue_minutes = Math.max(1, Math.round((c.ms - R.localToMs(td.date, td.time, c.tz)) / 60000));
  if (R.isCarried(td, c)) v.carried_from = td.date;
  if (td.rescheduledFrom && !td.doneAt) v.rescheduled_from = td.rescheduledFrom;
  return v;
}
export function habitView(h, c) {
  const ws = R.weekStart(c.today);
  return {
    id: h.id,
    name: h.name,
    freq: h.freq,
    target: R.freqText(h),
    remind: h.remind || null,
    started: h.created,
    done_today: R.doneToday(h, c),
    needed_today: R.neededToday(h, c),
    streak_days: R.streak(h, c),
    this_week: `${R.weekChecks(h, ws)}/${h.freq === 'weekly' ? h.n : 7}`,
  };
}
export function todayView(x) {
  const { c, todos } = x;
  const tmr = R.addDays(c.today, 1);
  return {
    today: c.today,
    weekday: R.weekdayName(c.today),
    now: c.hm,
    tz: c.tz,
    overdue: todos.filter((td) => R.isOverdue(td, c)).sort(R.tsort).map((td) => todoView(td, c)),
    todo: todos.filter((td) => R.isTodayPending(td, c)).sort(R.tsort).map((td) => todoView(td, c)),
    done_today: todos.filter((td) => R.isDone(td) && !td.ev && R.doneDay(td, c) === c.today).map((td) => todoView(td, c)),
    tomorrow: todos.filter((td) => !R.isDone(td) && td.date === tmr).sort(R.tsort).map((td) => todoView(td, c)),
    later: todos
      .filter((td) => !R.isDone(td) && td.date > tmr)
      .sort((a, b) => (a.date + (a.time || '99')).localeCompare(b.date + (b.time || '99')))
      .map((td) => todoView(td, c)),
    missed_recent: todos.filter((td) => R.canBackfillTodo(td, c)).map((td) => todoView(td, c)),
    checkins: x.habits.map((h) => habitView(h, c)),
  };
}
export function weekSummary(x, anyDay) {
  const { c, todos } = x;
  const d = anyDay ? day(anyDay) : c.today;
  const ws = R.weekStart(d);
  const W = R.weekData(todos, ws, c);
  const habits = x.habits.filter((h) => h.created <= W.we);
  const future = ws > R.weekStart(c.today);
  const days = [0, 1, 2, 3, 4, 5, 6].map((i) => {
    const dd = R.addDays(ws, i);
    return {
      day: dd,
      label: R.dayLabel(dd, c),
      done: W.done.filter((td) => R.doneDay(td, c) === dd).length,
      missed: W.missed.filter((td) => td.date === dd).length,
      planned: dd >= c.today ? R.planOn(todos, dd, c).length : 0,
      checkins: x.habits.filter((h) => R.checked(h, dd)).length,
    };
  });
  return {
    week: { start: ws, end: W.we, label: R.weekLabel(ws), is_current: ws === R.weekStart(c.today), is_future: future },
    done_count: W.done.length,
    done: W.done.map((td) => ({ name: td.name, day: R.doneDay(td, c), backfilled: !!td.ev })),
    late_times: W.lateTimes,
    late: W.late.map((l) => ({ name: l.t.name, day: l.day, times: l.times, moved_to: l.to })),
    missed_count: W.missed.length,
    missed: W.missed.map((td) => ({ name: td.name, date: td.date, time: td.time })),
    planned_count: W.planned.length,
    planned: W.planned.map((td) => ({ name: td.name, date: R.isCarried(td, c) ? c.today : td.date, time: td.time || null })),
    checkin_rates: habits.map((h) => {
      const r = R.habitRate(h, ws);
      return { name: h.name, target: R.freqText(h), got: r.got, due: r.due, pct: r.due ? Math.round((r.got / r.due) * 100) : 0 };
    }),
    days,
  };
}
// 和网页「记录」里某一天的明细、当晚小结一致
export function daySummary(x, anyDay) {
  const { c, todos } = x;
  const d = anyDay ? day(anyDay) : c.today;
  const done = todos.filter((td) => R.isDone(td) && R.doneDay(td, c) === d);
  const missed = todos.filter((td) => R.isMissed(td, c) && td.date === d);
  const plan = d >= c.today ? R.planOn(todos, d, c) : [];
  const hk = x.habits.filter((h) => R.checked(h, d));
  let recap;
  if (d > c.today) recap = plan.length ? `这天计划了 ${plan.length} 件` : '这天还没有安排';
  else if (!done.length && !missed.length && !hk.length) recap = d === c.today ? '今天还没有完成的事和打卡' : '这天没有安排，歇得好';
  else if (missed.length) recap = `这天搞定 ${done.length} 件${hk.length ? `，打卡 ${hk.length} 个` : ''}。「${missed[0].name}」溜走了，可以补录或者重新约个时间`;
  else recap = `这天搞定 ${done.length} 件${hk.length ? `，打卡 ${hk.length} 个` : ''}，一件没落下`;
  return {
    day: d,
    label: R.dayLabel(d, c),
    done: done.map((td) => ({ name: td.name, time: td.ev ? null : R.localHm(td.doneAt, c.tz), backfilled: !!td.ev })),
    missed: missed.map((td) => ({ name: td.name, time: td.time })),
    planned: plan.map((td) => ({ name: td.name, time: td.time || null, overdue: R.isOverdue(td, c) })),
    checkins: hk.map((h) => ({ name: h.name, backfilled: !!h.checks[d].ev })),
    not_checked_in: d <= c.today ? x.habits.filter((h) => h.created <= d && !R.checked(h, d) && (d < c.today || R.neededToday(h, c))).map((h) => h.name) : [],
    recap,
  };
}

// 按名字找（MCP：用户说名字，不说 ID）。先精确匹配，再包含；多个候选 → AMBIGUOUS
export function resolveTodo(x, { id, name }) {
  if (id) return mustTodo(x, id);
  return resolveByName(x.todos, name, '待办', (td) => !R.isDone(td));
}
export function resolveHabit(x, { id, name }) {
  if (id) return mustHabit(x, id);
  return resolveByName(x.habits, name, '打卡项', () => true);
}
function resolveByName(list, name, what, preferred) {
  const q = typeof name === 'string' ? name.trim() : '';
  if (!q) throw bad(`要告诉我是哪个${what}（id 或名字）`);
  for (const pool of [list.filter(preferred), list]) {
    const exact = pool.filter((v) => v.name === q);
    if (exact.length === 1) return exact[0];
    if (exact.length > 1) throw new AppError('AMBIGUOUS', `有 ${exact.length} 个叫「${q}」的${what}，请用 id 指定：${exact.map((v) => v.id).join('、')}`);
    const part = pool.filter((v) => v.name.includes(q) || q.includes(v.name));
    if (part.length === 1) return part[0];
    if (part.length > 1) throw new AppError('AMBIGUOUS', `有好几个${what}像「${q}」：${part.map((v) => `${v.name}（${v.id}）`).join('、')}，请用 id 指定`);
  }
  throw notFound(what);
}

// ---------- 今日打卡图（当晚小结卡片）的数据 ----------
// 卡片由小塔在自己的电脑上用 toolbox 渲染（Skill 里的 scripts/day_card.cjs），这里只给数据，规则和「记录」页一致。
// hero：全部完成且表现突出（完成 ≥5 件，或有打卡连续 ≥7 天）→ star（星星眼）；全部完成 → heart（比心）；否则 sleepy（困了）。从不用哭哭。
export function dayCard(x, anyDay) {
  const { c, todos } = x;
  const d = anyDay ? day(anyDay) : c.today;
  if (d > c.today) throw bad('只能出今天或以前的卡片');
  const streakAt = (h) => {
    let dd = R.checked(h, d) ? d : R.addDays(d, -1);
    let n = 0;
    while (R.checked(h, dd)) {
      n++;
      dd = R.addDays(dd, -1);
    }
    return n;
  };
  const ws = R.weekStart(d);
  const habits = x.habits.filter((h) => h.created <= d);
  const checkins = habits.map((h) => {
    const done = R.checked(h, d);
    const wk = R.weekChecks(h, ws);
    // 每周 N 次的：这周已经打够了，那天没打也不算没完成
    const met = !done && h.freq === 'weekly' && wk >= h.n;
    return {
      name: h.name,
      pose: h.pose,
      done,
      week_target_met: met,
      backfilled: !!(done && h.checks[d].ev),
      streak_days: streakAt(h),
      target: R.freqText(h),
      this_week: h.freq === 'weekly' ? `${wk}/${h.n}` : null,
    };
  });
  const doneTodos = todos.filter((td) => R.isDone(td) && R.doneDay(td, c) === d);
  const openTodos = todos.filter((td) => !R.isDone(td) && (td.date === d || (d === c.today && R.isCarried(td, c))));
  const total = doneTodos.length + openTodos.length;
  const ckDone = checkins.filter((k) => k.done).length;
  const ckNeeded = checkins.filter((k) => !k.week_target_met).length;
  const skip = !habits.length && !total;
  const allDone = !skip && ckDone >= ckNeeded && doneTodos.length === total;
  const bestStreak = Math.max(0, ...checkins.map((k) => k.streak_days));
  const great = allDone && (ckDone + doneTodos.length >= 5 || bestStreak >= 7);
  const hero = great ? 'star' : allDone ? 'heart' : 'sleepy';
  const doneN = ckDone + doneTodos.length;
  let line;
  if (great) line = bestStreak >= 7 ? `今天全部搞定，还连续打卡 ${bestStreak} 天了，太厉害啦 ✨` : `今天 ${doneN} 件全搞定，闪闪发光 ✨`;
  else if (allDone) line = '今天的事都做完啦，早点休息 💛';
  else if (doneN) line = `今天做到了 ${doneN} 件，剩下的明天接着来～`;
  else line = '今天有点累吧，明天我继续陪你 🌙';
  const backfilled = checkins.filter((k) => k.backfilled).length + doneTodos.filter((td) => td.ev).length;
  return {
    skip,
    day: d,
    date_label: `${Number(d.slice(5, 7))}月${Number(d.slice(8, 10))}日 ${R.weekdayName(d)}`,
    hero,
    line,
    checkins,
    todos: {
      done: doneTodos.length,
      total,
      done_names: doneTodos.slice(0, 6).map((td) => ({ name: td.name, backfilled: !!td.ev })),
      open_names: openTodos.slice(0, 4).map((td) => td.name),
    },
    backfilled_count: backfilled,
  };
}
