-- v92：拜访冷却只在首次成功互动后开始计时
-- 旧的空拜访 activity_started_at 保持 NULL，不再参与冷却。
-- 已有成功互动的历史拜访按原 created_at 回填，保持升级前已开始的冷却不变。
ALTER TABLE farm_visits ADD COLUMN activity_started_at TEXT;

UPDATE farm_visits
SET activity_started_at = created_at
WHERE activity_started_at IS NULL
  AND (
    COALESCE(remaining, 4) < 4
    OR COALESCE(activity_version, 0) > 0
    OR (COALESCE(help_log, '[]') NOT IN ('', '[]'))
    OR (COALESCE(steal_log, '[]') NOT IN ('', '[]'))
  );
