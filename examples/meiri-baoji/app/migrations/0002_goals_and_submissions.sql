-- v2（0.7.0）：营养目标按日期生效，计划带训练安排，聊天提交带幂等键。

ALTER TABLE baoji_profiles ADD COLUMN carb_goal INTEGER;
ALTER TABLE baoji_profiles ADD COLUMN fat_goal INTEGER;

CREATE TABLE baoji_nutrition_goals (
  user_id TEXT NOT NULL REFERENCES baoji_users(id),
  effective_on TEXT NOT NULL,
  kcal_goal INTEGER, protein_goal INTEGER, carb_goal INTEGER, fat_goal INTEGER,
  PRIMARY KEY (user_id, effective_on)
);

ALTER TABLE baoji_plans ADD COLUMN sessions TEXT;
ALTER TABLE baoji_plans ADD COLUMN submission_id TEXT;
CREATE UNIQUE INDEX baoji_plan_submission ON baoji_plans(user_id, submission_id);

ALTER TABLE baoji_checkins ADD COLUMN submission_id TEXT;
ALTER TABLE baoji_checkins ADD COLUMN submission_hash TEXT;
ALTER TABLE baoji_checkins ADD COLUMN session_key TEXT;
CREATE UNIQUE INDEX baoji_checkin_submission ON baoji_checkins(user_id, submission_id);
CREATE UNIQUE INDEX baoji_session_log ON baoji_checkins(user_id, session_key);
