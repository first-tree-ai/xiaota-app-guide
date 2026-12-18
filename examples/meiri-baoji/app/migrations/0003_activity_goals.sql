-- v3（0.8.0）：每个榜单有自己的同意边界，加入前的记录不计入。每周运动量目标按周生效。

ALTER TABLE baoji_lb_members ADD COLUMN activity_after INTEGER;
ALTER TABLE baoji_lb_members ADD COLUMN activity_since TEXT;

CREATE TABLE baoji_activity_goals (
  user_id TEXT NOT NULL REFERENCES baoji_users(id),
  effective_week TEXT NOT NULL,
  weekly_active_kcal_goal INTEGER,
  PRIMARY KEY (user_id, effective_week)
);
