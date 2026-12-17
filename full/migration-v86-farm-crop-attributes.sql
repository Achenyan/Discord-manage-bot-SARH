-- FS农场 · 作物属性与粮食回收属性货币
-- 属性 key：staple=主粮 / fruit=水果 / vegetable=蔬菜；一种作物可同时拥有多种属性（JSON 数组）
ALTER TABLE farm_crops ADD COLUMN attributes TEXT NOT NULL DEFAULT '[]';

-- 按农民之友第三页为现有四种作物配置属性
UPDATE farm_crops SET attributes = '["staple"]' WHERE name = '小麦' AND attributes = '[]';
UPDATE farm_crops SET attributes = '["fruit"]' WHERE name = '西瓜' AND attributes = '[]';
UPDATE farm_crops SET attributes = '["fruit","vegetable"]' WHERE name = '番茄' AND attributes = '[]';
UPDATE farm_crops SET attributes = '["vegetable"]' WHERE name = '大白菜' AND attributes = '[]';

-- 粮食回收需求改为属性货币（staple/fruit/vegetable），crop_id 保留默认 0 以兼容旧表结构
ALTER TABLE farm_shop_costs ADD COLUMN currency TEXT NOT NULL DEFAULT '';
