-- v4（0.9.0）：所有目标合到 baoji_targets，按 metric + 生效日期记录。应用只读写这张表。

CREATE TABLE baoji_targets (
  user_id TEXT NOT NULL REFERENCES baoji_users(id),
  metric TEXT NOT NULL, effective_on TEXT NOT NULL, value INTEGER,
  PRIMARY KEY (user_id, metric, effective_on)
);

INSERT INTO baoji_targets SELECT user_id, 'kcal_goal', effective_on, kcal_goal FROM baoji_nutrition_goals;
INSERT INTO baoji_targets SELECT user_id, 'protein_goal', effective_on, protein_goal FROM baoji_nutrition_goals;
INSERT INTO baoji_targets SELECT user_id, 'carb_goal', effective_on, carb_goal FROM baoji_nutrition_goals;
INSERT INTO baoji_targets SELECT user_id, 'fat_goal', effective_on, fat_goal FROM baoji_nutrition_goals;
INSERT INTO baoji_targets SELECT user_id, 'weekly_active_kcal_goal', effective_week, weekly_active_kcal_goal
  FROM baoji_activity_goals;

-- 基线：资料里有目标、但还没有带日期记录的人，从升级起才有目标，不倒填历史。
-- 生效日取 date('now', '-12 hours')，即此刻全球最早的本地日期：任何时区的今天都已生效，
-- 最多往前多算一天（UTC+13/+14 最多两天）。原来的脚本按每人时区精确计算，
-- 旧脚本迁过的库由 npm run migrate 在 _opentag_migrations 里补记，部署时不会再跑这里。
-- plan_days 按周生效，取那一天所在周的周一。
INSERT INTO baoji_targets
  SELECT user_id, 'plan_days',
    date(date('now', '-12 hours'), '-' || ((CAST(strftime('%w', date('now', '-12 hours')) AS INTEGER) + 6) % 7) || ' days'),
    plan_days
  FROM baoji_profiles p
  WHERE plan_days IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM baoji_targets g WHERE g.user_id = p.user_id AND g.metric = 'plan_days');
INSERT INTO baoji_targets
  SELECT user_id, 'kcal_goal', date('now', '-12 hours'), kcal_goal
  FROM baoji_profiles p
  WHERE kcal_goal IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM baoji_targets g WHERE g.user_id = p.user_id AND g.metric = 'kcal_goal');
INSERT INTO baoji_targets
  SELECT user_id, 'protein_goal', date('now', '-12 hours'), protein_goal
  FROM baoji_profiles p
  WHERE protein_goal IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM baoji_targets g WHERE g.user_id = p.user_id AND g.metric = 'protein_goal');
INSERT INTO baoji_targets
  SELECT user_id, 'carb_goal', date('now', '-12 hours'), carb_goal
  FROM baoji_profiles p
  WHERE carb_goal IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM baoji_targets g WHERE g.user_id = p.user_id AND g.metric = 'carb_goal');
INSERT INTO baoji_targets
  SELECT user_id, 'fat_goal', date('now', '-12 hours'), fat_goal
  FROM baoji_profiles p
  WHERE fat_goal IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM baoji_targets g WHERE g.user_id = p.user_id AND g.metric = 'fat_goal');
