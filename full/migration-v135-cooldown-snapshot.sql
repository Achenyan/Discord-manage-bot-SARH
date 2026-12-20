-- v135：拜访冷却改为由“首次成功互动的那次拜访”类型决定并锁定缩减量；兼容当前正式服已存在的冷却记录。
ALTER TABLE farm_visits ADD COLUMN cooldown_reduction_minutes INTEGER NOT NULL DEFAULT 0;

-- 正式服自 2026-12-19 22:26:31 UTC 起基础冷却为60分钟：
-- 此前已创建的用券/超级拜访按当时快照折算其科技减时；无券拜访保持0。
UPDATE farm_visits
SET cooldown_reduction_minutes = CASE
  WHEN used_steal_ticket = 1 AND cooldown_minutes = 45 THEN 15
  WHEN used_steal_ticket = 1 AND cooldown_minutes = 30 THEN 30
  ELSE 0
END
WHERE created_at >= '2026-12-19 22:26:31' AND used_steal_ticket = 1;
