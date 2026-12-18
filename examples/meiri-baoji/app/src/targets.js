import { all } from './db.js';
import { t } from './config.js';
import { cycleStart } from './time.js';

// Independent timelines. A null entry cancels the previous target from that day on.
export const targetRules = {
  kcal_goal: { field: '每日热量目标（千卡）', min: 800, max: 6000 },
  protein_goal: { field: '每日蛋白目标（克）', min: 20, max: 400 },
  carb_goal: { field: '每日碳水目标（克）', min: 1, max: 1500 },
  fat_goal: { field: '每日脂肪目标（克）', min: 1, max: 500 },
  weekly_active_kcal_goal: { field: '每周运动消耗目标（千卡）', min: 1, max: 100000, weekly: true },
  plan_days: { field: '每周计划练几天', min: 0, max: 7, weekly: true },
  // Body targets are reference lines on the trend, kept to one decimal.
  weight_goal: { field: '目标体重（公斤）', min: 25, max: 300, decimal: true },
  body_fat_goal: { field: '目标体脂率（%）', min: 3, max: 60, decimal: true },
};

export function targetWrite(userId, metric, today, value) {
  return {
    sql: `INSERT INTO ${t('targets')} (user_id, metric, effective_on, value) VALUES (?, ?, ?, ?)
          ON CONFLICT(user_id, metric, effective_on) DO UPDATE SET value = excluded.value`,
    args: [userId, metric, targetRules[metric].weekly ? cycleStart(today) : today, value],
  };
}

// Read the last target per metric at the start plus any changes inside the period.
export async function targetsDuring(userId, start, end = start) {
  const rows = await all(
    `SELECT metric, effective_on, value FROM ${t('targets')} g
      WHERE user_id = ? AND effective_on <= ? AND (effective_on > ? OR effective_on = (
        SELECT MAX(effective_on) FROM ${t('targets')} WHERE user_id = g.user_id AND metric = g.metric AND effective_on <= ?
      )) ORDER BY effective_on DESC`, [userId, end, start, start],
  );
  return (date) => Object.fromEntries(Object.keys(targetRules).map((key) =>
    [key, rows.find((r) => r.metric === key && r.effective_on <= date)?.value ?? null]));
}
