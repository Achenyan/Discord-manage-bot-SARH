-- v114：粮食回收新增展品需求（金巨大化 / 极巨化作物雕像，不含电视机）。
-- 现有作物/属性需求行保持默认空字符串，行为不变。
ALTER TABLE farm_shop_costs ADD COLUMN exhibit_key TEXT NOT NULL DEFAULT '';
