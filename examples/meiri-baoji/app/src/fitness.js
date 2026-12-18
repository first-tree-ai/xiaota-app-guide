import * as z from 'zod/v4';
import { addDays, cycleStart, isIsoDate } from './time.js';

// One occurrence per key, even across edits. Every window is inclusive in the owner's local calendar.
export const keySchema = z.string().regex(/^[a-zA-Z0-9_.:-]{1,80}$/);
// The same optional movement can describe a prescription or an actual set.
// Different loads or rep counts can use separate rows. Free-form context belongs in the event body.
const movements = z.array(z.strictObject({
  name: z.string().trim().min(1).max(80),
  sets: z.number().int().positive().optional(),
  reps: z.number().int().positive().optional(),
  kg: z.number().nonnegative().optional(),
  seconds: z.number().positive().optional(),
  note: z.string().max(160).optional(),
})).max(50);
const date = z.string().refine(isIsoDate);
export const sessionsSchema = z.array(z.strictObject({
  key: keySchema.describe('同一次安排改期保留 key，下一次用新 key'),
  date: date.describe('固定日期，或弹性窗口第一天 YYYY-MM-DD'),
  until: date.optional().describe('弹性窗口最后一天，含当天，最多连续 31 天'),
  type: z.enum(['strength', 'cardio', 'sport', 'mobility', 'rest', 'other']),
  title: z.string().trim().min(1).max(60),
  minutes: z.number().int().min(1).max(1440).optional(),
  movements: movements.optional(),
  detail: z.string().trim().max(400).optional().describe('动作、组次、强度、替代方案'),
})).max(84).refine((sessions) => {
  const keys = new Set(sessions.map((s) => s.key));
  return keys.size === sessions.length && sessions.every((s) =>
    (!s.until || (s.until >= s.date && s.until <= addDays(s.date, 30))) &&
    (s.type !== 'rest' || (!s.minutes && !s.until && !s.movements?.length)));
}, '每次安排用不同的 key，日期范围限 31 天，休息日只用固定日期且不填时长');

export const nutrients = ['kcal', 'protein', 'carb', 'fat'];
const amount = (data, key) => key === 'kcal' ? data.kcal : data.macros?.[key];

// Parse ranges without silently turning missing values into zero, or a serving count into energy.
export function bounds(value, key) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const m = String(value).trim().match(/^约?\s*(\d+(?:\.\d+)?)\s*(?:[-–—~～至]\s*(\d+(?:\.\d+)?)\s*)?(千卡|大卡|kcal|克|g)?$/i);
  if (!m || (m[3] && /^(千卡|大卡|kcal)$/i.test(m[3]) !== (key === 'kcal'))) return null;
  const min = Number(m[1]);
  const max = Number(m[2] ?? m[1]);
  return min <= max && max <= (key === 'kcal' ? 50000 : 5000) ? { min, max } : null;
}

const quantity = (metric) => z.union([z.string().max(60), z.number()]).refine((v) => bounds(v, metric) != null);
const description = z.string().trim().min(1).max(500);
const records = {
  meal: z.strictObject({
    dishes: description, kcal: quantity('kcal'),
    macros: z.strictObject({ protein: quantity('protein'), carb: quantity('carb'), fat: quantity('fat') }).partial(),
    source: z.enum(['photo', 'label', 'estimate', 'manual']),
  }).partial(),
  workout: z.strictObject({
    sport: description, minutes: z.number().int().min(1).max(1440), movements,
    distance_km: z.number().positive(), active_kcal: quantity('kcal'),
    active_kcal_source: z.enum(['device', 'estimate', 'manual']), met: z.number().positive().max(100),
  }).partial(),
  sleep: z.strictObject({
    hours: z.number().min(0).max(24), sleep_type: z.enum(['main', 'nap']), energy: z.enum(['low', 'ok', 'good']),
  }).partial(),
  weight: z.strictObject({ kg: z.number().positive().max(500).optional(), body_fat_pct: z.number().min(1).max(75).optional() }),
  water: z.strictObject({ ml: z.number().positive().optional() }),
  other: z.strictObject({}),
};
export const checkinKinds = Object.keys(records);

// A short owner description is sufficient. Metadata alone never creates progress.
export function dataProblem(kind, data, description) {
  const parsed = records[kind].safeParse(data);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return '请检查这条记录的字段和取值 ' + (issue.path.join('.') || issue.keys?.join('、') || kind);
  }
  if (data.active_kcal_source && data.active_kcal == null) return '请同时填写运动消耗';
  if (!description && !Object.entries(data).some(([key, value]) =>
    !['source', 'met', 'active_kcal_source', 'sleep_type'].includes(key) &&
    (typeof value !== 'object' || Object.keys(value).length > 0))) return '请说说实际记录的内容';
  return null;
}

const round = (x) => Math.round(x * 100) / 100;

const validMet = (v) => Number.isFinite(v) && v > 0 && v <= 100;

// All actual workouts count, linked or not. Never mix dietary energy, all-day totals or planned values into active energy.
export function activitySummary(checkins, goal = null) {
  const workouts = checkins.filter((c) => c.kind === 'workout').map((c) => c.data);
  const amounts = workouts.map((w) => bounds(w.active_kcal, 'kcal')).filter(Boolean);
  const sum = (field) => amounts.length ? round(amounts.reduce((n, a) => n + a[field], 0)) : null;
  const min = sum('min');
  const max = sum('max');
  const complete = amounts.length > 0 && amounts.length === workouts.length;
  let comparison = null;
  if (goal != null && complete) comparison = min >= goal ? 'reached' : max < goal ? 'below' : 'uncertain';
  const efforts = workouts.filter((w) => validMet(w.met) && Number.isInteger(w.minutes) && w.minutes > 0);
  const timed = workouts.filter((w) => Number.isInteger(w.minutes) && w.minutes > 0);
  return {
    workouts: workouts.length,
    minutes: timed.length ? timed.reduce((n, w) => n + w.minutes, 0) : null,
    minutes_recorded: timed.length,
    active_kcal: {
      min, max, recorded: amounts.length, goal, comparison,
      estimated: min !== max || workouts.some((w) => w.active_kcal != null &&
        (!['device', 'manual'].includes(w.active_kcal_source) || /^\s*约/.test(w.active_kcal))),
    },
    // Group standings are computed separately, scoped to opt-in dates.
    met_minutes: { value: efforts.length ? round(efforts.reduce((n, w) => n + w.met * w.minutes, 0)) : null, recorded: efforts.length },
  };
}

export function nutritionSummary(checkins, goals) {
  const meals = checkins.filter((c) => c.kind === 'meal');
  const summary = { meals: meals.length };
  for (const k of nutrients) {
    const values = meals.map((c) => bounds(amount(c.data, k), k)).filter(Boolean);
    const sum = (field) => values.length ? round(values.reduce((n, v) => n + v[field], 0)) : null;
    const min = sum('min');
    const max = sum('max');
    const goal = goals?.[k + '_goal'] ?? null;
    // Compare recorded meals only. A target is a reference, never a verdict or a calorie allowance.
    let comparison = null;
    if (goal != null && values.length && values.length === meals.length) {
      comparison = max < goal ? 'below' : min > goal ? 'above' : 'within_range';
    }
    summary[k] = { min, max, goal, recorded: values.length, comparison };
  }
  return summary;
}

// A night's sleep belongs to the wake-up date. Don't add a watch reading to a self report.
export function recoverySummary(checkins) {
  const sleep = checkins.filter((c) => c.kind === 'sleep');
  const main = sleep.filter((c) => c.data.sleep_type !== 'nap');
  const naps = sleep.filter((c) => c.data.sleep_type === 'nap' && Number.isFinite(c.data.hours));
  const hours = main.filter((c) => Number.isFinite(c.data.hours));
  return {
    hours: hours.length === 1 ? hours[0].data.hours : null,
    multiple_readings: hours.length > 1,
    energy: main.findLast((c) => c.data.energy)?.data.energy ?? null,
    nap_hours: naps.length ? round(naps.reduce((n, c) => n + c.data.hours, 0)) : null,
  };
}

// One value per day and metric: the last reading of the day (a later reading usually corrects an earlier one).
// Weekly averages use those daily values, Monday to Sunday, so a day weighed three times still counts once.
export const bodyMetrics = ['kg', 'body_fat_pct'];
const tenth = (x) => Math.round(x * 10) / 10;

export function bodyTrend(checkins) {
  const days = new Map();
  for (const c of checkins) {
    if (c.kind !== 'weight') continue;
    const day = days.get(c.date) ?? { date: c.date, kg: null, body_fat_pct: null };
    for (const m of bodyMetrics) if (Number.isFinite(c.data?.[m])) day[m] = c.data[m];
    days.set(c.date, day);
  }
  const points = [...days.values()].filter((d) => d.kg != null || d.body_fat_pct != null).sort((a, b) => a.date.localeCompare(b.date));
  const weeks = new Map();
  for (const p of points) {
    const start = cycleStart(p.date);
    const w = weeks.get(start) ?? { week_start: start, kg: [], body_fat_pct: [] };
    for (const m of bodyMetrics) if (p[m] != null) w[m].push(p[m]);
    weeks.set(start, w);
  }
  const average = (xs) => xs.length ? tenth(xs.reduce((a, b) => a + b, 0) / xs.length) : null;
  const latest = {};
  const change = {};
  for (const m of bodyMetrics) {
    const known = points.filter((p) => p[m] != null);
    latest[m] = known.length ? { date: known.at(-1).date, value: known.at(-1)[m] } : null;
    change[m] = known.length > 1 ? tenth(known.at(-1)[m] - known[0][m]) : null;
  }
  return {
    points,
    weeks: [...weeks.values()].map((w) => ({ week_start: w.week_start, kg: average(w.kg), kg_days: w.kg.length,
      body_fat_pct: average(w.body_fat_pct), body_fat_days: w.body_fat_pct.length })),
    latest,
    change,
  };
}
