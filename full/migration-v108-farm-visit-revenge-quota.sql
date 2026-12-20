-- v108：拜访照料/偷菜额度分离、复仇标记、偷菜历史时间戳兼容
-- 旧拜访保留原 remaining 语义；新拜访分别使用 help_remaining / steal_remaining。
ALTER TABLE farm_visits ADD COLUMN help_remaining INTEGER NOT NULL DEFAULT 6;
ALTER TABLE farm_visits ADD COLUMN steal_remaining INTEGER NOT NULL DEFAULT 3;
ALTER TABLE farm_visits ADD COLUMN is_revenge INTEGER NOT NULL DEFAULT 0;
ALTER TABLE farm_visits ADD COLUMN revenge_visitor_id TEXT NOT NULL DEFAULT '';
