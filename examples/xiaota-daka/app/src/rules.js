// 业务规则（纯函数，不碰数据库）：时间换算、小塔姿势自动选、待办状态（过点 / 溜走 / 随时顺延）、连续天数、周统计。
// 和前端 public/app.js 里的同名规则一一对应（原型就是规格）；网页 API 和 MCP 工具都经 service.js 用这里。
// 所有「今天 / 现在」都按用户时区算：clock = clockFor(tz, ms) → { ms, tz, today: 'YYYY-MM-DD', hm: 'HH:MM', iso }。

export const DEFAULT_TZ = 'Asia/Shanghai';
// 日期范围和网页日历一致（记录页 2026-01 … 2027-12）
export const MIN_DAY = '2026-01-01';
export const MAX_DAY = '2027-12-31';

// ---------- 小塔姿势 ----------
export const POSES = ['default', 'wave', 'heart', 'cry', 'star', 'gym', 'read', 'music', 'boba', 'dizzy', 'mango', 'sleepy', 'flat'];
// 关键词 → 姿势，第一个命中的算数；心情类（cry dizzy flat heart star）只在购物时自动选 star，其余只能手动选。
const POSE_RULES = [
  [/电话|联系|预约/, 'wave'],
  [/买|取|快递|超市|购物/, 'star'],
  [/睡|觉/, 'sleepy'],
  [/冥想|放松|休息|听歌|音乐/, 'music'],
  [/跑|运动|健身|走路|散步|锻炼|瑜伽|骑车|游泳|跳绳|拉伸|打球/, 'gym'],
  [/笔记|整理|写|学|读|书|复习|背|课/, 'read'],
  [/约/, 'wave'],
  [/吃|饭|早餐|午餐|晚餐/, 'wave'],
  [/水|喝|茶|咖啡/, 'boba'],
  [/视频|剪|工作|报告|开会|文档|邮件|方案/, 'default'],
];
export function poseFor(name) {
  const s = name || '';
  for (const [re, pose] of POSE_RULES) if (re.test(s)) return pose;
  return 'default';
}

// ---------- 时间 ----------
const pad = (n) => String(n).padStart(2, '0');
export function validTz(tz) {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
const fmtCache = new Map();
function parts(ms, tz) {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    fmtCache.set(tz, f);
  }
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour === '24' ? '00' : p.hour}:${p.minute}` };
}
export function clockFor(tz, ms = Date.now()) {
  const z = validTz(tz) ? tz : DEFAULT_TZ;
  const p = parts(ms, z);
  return { ms, tz: z, today: p.day, hm: p.hm, iso: new Date(ms).toISOString() };
}
export const localDay = (iso, tz) => parts(Date.parse(iso), tz).day;
export const localHm = (iso, tz) => parts(Date.parse(iso), tz).hm;

export const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
export const isHm = (s) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
export function addDays(s, n) {
  const d = new Date(`${s}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const dow = (s) => new Date(`${s}T00:00:00Z`).getUTCDay(); // 0 = 周日
export const weekStart = (s) => addDays(s, -((dow(s) + 6) % 7)); // 周一开始
const WD = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
export const weekdayName = (s) => WD[dow(s)];
const md = (s) => `${Number(s.slice(5, 7))}月${Number(s.slice(8, 10))}日`;
export function dayLabel(s, c) {
  if (s === c.today) return '今天';
  if (s === addDays(c.today, 1)) return '明天';
  if (s === addDays(c.today, -1)) return '昨天';
  const y = s.slice(0, 4) !== c.today.slice(0, 4) ? `${s.slice(0, 4)}年` : '';
  return `${y}${md(s)} ${WD[dow(s)]}`;
}
export function weekLabel(ws) {
  const we = addDays(ws, 6);
  const right = ws.slice(0, 7) !== we.slice(0, 7) ? md(we) : `${Number(we.slice(8, 10))}日`;
  return `${ws.slice(0, 4)}年${md(ws)} – ${ws.slice(0, 4) !== we.slice(0, 4) ? we.slice(0, 4) + '年' : ''}${right}`;
}
// 本地日期 + 时间（用户时区）→ 毫秒。只用于算「已过多久」，按整分钟精度。
export function localToMs(day, hm, tz) {
  const guess = Date.parse(`${day}T${hm}:00Z`);
  // 用两次修正求出该时区的偏移（处理夏令时切换）
  let ms = guess;
  for (let i = 0; i < 2; i++) {
    const p = parts(ms, tz);
    const shown = Date.parse(`${p.day}T${p.hm}:00Z`);
    ms += guess - shown;
  }
  return ms;
}

// ---------- 待办 ----------
// todo: { id, name, note, date, time, remind, pose, poseAuto, createdAt, doneAt, ev: {text, photo, at} | null, snoozes: [{day, at, to}], rescheduledFrom }
export const isDone = (t) => !!t.doneAt;
export const doneDay = (t, c) => (t.ev ? t.date : localDay(t.doneAt, c.tz));
export const isOverdue = (t, c) => !isDone(t) && !!t.time && t.date === c.today && t.time < c.hm;
export const isMissed = (t, c) => !isDone(t) && t.date < c.today && !!t.time; // 定了时间、那天已经过去 → 溜走的
export const isCarried = (t, c) => !isDone(t) && t.date < c.today && !t.time; // 随时的事顺延到今天
export const isTodayPending = (t, c) => !isDone(t) && ((t.date === c.today && !isOverdue(t, c)) || isCarried(t, c));
export const tsort = (a, b) => ((a.time || '99:99') + a.createdAt).localeCompare((b.time || '99:99') + b.createdAt);
export function todoStatus(t, c) {
  if (isDone(t)) return t.ev ? 'backfilled' : 'done';
  if (isOverdue(t, c)) return 'overdue';
  if (isMissed(t, c)) return 'missed';
  if (isCarried(t, c)) return 'carried';
  if (t.date === c.today) return 'today';
  return 'upcoming';
}

// 晚点再提醒：15 分钟后 / 1 小时后 / 今晚 20:00（已过 20:00 → 明晚 20:00）
export const SNOOZES = { '15m': '15 分钟后', '1h': '1 小时后', eve: '今晚 20:00' };
// k: '15m' | '1h' | 'eve'，或 { minutes: 1..720 }，或 { at: 'HH:MM' }（今天这个时间；已经过了 → 明天）
export function snoozeTarget(k, c) {
  if (k && typeof k === 'object') {
    if (k.minutes) {
      const p = parts(c.ms + k.minutes * 60000, c.tz);
      return { day: p.day, time: p.hm };
    }
    return k.at > c.hm ? { day: c.today, time: k.at } : { day: addDays(c.today, 1), time: k.at };
  }
  if (k === '15m' || k === '1h') {
    const p = parts(c.ms + (k === '15m' ? 15 : 60) * 60000, c.tz);
    return { day: p.day, time: p.hm };
  }
  return c.hm < '20:00' ? { day: c.today, time: '20:00' } : { day: addDays(c.today, 1), time: '20:00' };
}
export function snoozeLabel(to, c) {
  return `${to.day === c.today ? '' : dayLabel(to.day, c) + ' '}${to.time}`;
}

// ---------- 打卡 ----------
// habit: { id, name, pose, poseAuto, freq: 'daily' | 'weekly', n, remind, created, checks: { day: { at, ev? } } }
export const checked = (h, d) => !!h.checks[d];
export function streak(h, c) {
  let d = checked(h, c.today) ? c.today : addDays(c.today, -1);
  let n = 0;
  while (checked(h, d)) {
    n++;
    d = addDays(d, -1);
  }
  return n;
}
export const weekChecks = (h, ws) => [0, 1, 2, 3, 4, 5, 6].filter((i) => checked(h, addDays(ws, i))).length;
export const doneToday = (h, c) => checked(h, c.today);
// 今天还要打：每天的没打；每周 N 次的，本周还没打够
export const neededToday = (h, c) => !doneToday(h, c) && (h.freq === 'daily' || weekChecks(h, weekStart(c.today)) < h.n);
export function habitRate(h, ws) {
  const we = addDays(ws, 6);
  const got = weekChecks(h, ws);
  if (h.freq === 'weekly') return { got, due: we < h.created ? 0 : h.n };
  let due = 0;
  for (let i = 0; i < 7; i++) if (addDays(ws, i) >= h.created) due++;
  return { got, due };
}
export const freqText = (h) => (h.freq === 'weekly' ? `每周 ${h.n} 次` : '每天');

// ---------- 周 / 天 ----------
export function planOn(todos, d, c) {
  return todos.filter((t) => !isDone(t) && !isMissed(t, c) && (t.date === d || (d === c.today && isCarried(t, c))));
}
export function weekData(todos, ws, c) {
  const we = addDays(ws, 6);
  const inW = (d) => d >= ws && d <= we;
  const done = todos.filter((t) => isDone(t) && inW(doneDay(t, c)));
  const late = [];
  for (const t of todos) {
    const per = {};
    for (const s of t.snoozes) if (inW(s.day)) (per[s.day] = per[s.day] || []).push(s);
    for (const [day, ss] of Object.entries(per)) late.push({ day, t, times: ss.length, to: ss[ss.length - 1].to });
  }
  const missed = todos.filter((t) => isMissed(t, c) && inW(t.date));
  const planned = todos.filter((t) => !isDone(t) && !isMissed(t, c) && (inW(t.date) || (inW(c.today) && isCarried(t, c))));
  return { ws, we, done, late, lateTimes: late.reduce((n, l) => n + l.times, 0), missed, planned };
}
// 补录候选：打卡项最近 7 天漏打的，溜走的待办最近 14 天
export const BACKFILL_HABIT_DAYS = 7;
export const BACKFILL_TODO_DAYS = 14;
export function canBackfillHabitDay(h, d, c) {
  return d < c.today && d >= addDays(c.today, -BACKFILL_HABIT_DAYS) && d >= h.created && !checked(h, d);
}
export function canBackfillTodo(t, c) {
  return isMissed(t, c) && t.date >= addDays(c.today, -BACKFILL_TODO_DAYS);
}
