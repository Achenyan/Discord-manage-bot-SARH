-- v158：FS农场 · 观赏作物（花坛专属六阶段）＋腐烂花朵农具。
ALTER TABLE farm_crops ADD COLUMN ornamental INTEGER NOT NULL DEFAULT 0;
ALTER TABLE farm_crops ADD COLUMN grow_seed_minutes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE farm_crops ADD COLUMN grow_wither_minutes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE farm_crops ADD COLUMN fruit_name TEXT NOT NULL DEFAULT '';

INSERT INTO farm_crops (guild_id, name, ornamental, grow_seed_minutes, grow_seedling_minutes, grow_growing_minutes, grow_flowering_minutes, grow_wither_minutes, harvest_amount, fruit_name, attributes, long_term, enabled)
SELECT g.guild_id, '红玫瑰花', 1, 10, 30, 60, 60, 120, 1, '玫瑰花束', '[]', 0, 1
FROM (SELECT DISTINCT guild_id FROM farm_crops) g
WHERE NOT EXISTS (SELECT 1 FROM farm_crops c WHERE c.guild_id = g.guild_id AND c.name = '红玫瑰花');

INSERT INTO farm_crops (guild_id, name, ornamental, grow_seed_minutes, grow_seedling_minutes, grow_growing_minutes, grow_flowering_minutes, grow_wither_minutes, harvest_amount, fruit_name, attributes, long_term, enabled)
SELECT g.guild_id, '天蓝色风信子', 1, 10, 30, 60, 60, 120, 1, '风信子花束', '[]', 0, 1
FROM (SELECT DISTINCT guild_id FROM farm_crops) g
WHERE NOT EXISTS (SELECT 1 FROM farm_crops c WHERE c.guild_id = g.guild_id AND c.name = '天蓝色风信子');

INSERT INTO farm_crops (guild_id, name, ornamental, grow_seed_minutes, grow_seedling_minutes, grow_growing_minutes, grow_flowering_minutes, grow_wither_minutes, harvest_amount, fruit_name, attributes, long_term, enabled)
SELECT g.guild_id, '粉绣球花', 1, 10, 30, 60, 60, 120, 1, '绣球花束', '[]', 0, 1
FROM (SELECT DISTINCT guild_id FROM farm_crops) g
WHERE NOT EXISTS (SELECT 1 FROM farm_crops c WHERE c.guild_id = g.guild_id AND c.name = '粉绣球花');

INSERT INTO seniority_shop_items (guild_id, shop_key, name, price, role_id, item_type, seed_crop_id, enabled, sort_order)
SELECT c.guild_id, 'farm', '红玫瑰花种子', 50, '', 'SEED', c.id, 1, 27
FROM farm_crops c
WHERE c.name = '红玫瑰花'
  AND NOT EXISTS (SELECT 1 FROM seniority_shop_items s WHERE s.guild_id = c.guild_id AND s.shop_key = 'farm' AND s.name = '红玫瑰花种子');

INSERT INTO seniority_shop_items (guild_id, shop_key, name, price, role_id, item_type, seed_crop_id, enabled, sort_order)
SELECT c.guild_id, 'farm', '天蓝色风信子种子', 50, '', 'SEED', c.id, 1, 28
FROM farm_crops c
WHERE c.name = '天蓝色风信子'
  AND NOT EXISTS (SELECT 1 FROM seniority_shop_items s WHERE s.guild_id = c.guild_id AND s.shop_key = 'farm' AND s.name = '天蓝色风信子种子');

INSERT INTO seniority_shop_items (guild_id, shop_key, name, price, role_id, item_type, seed_crop_id, enabled, sort_order)
SELECT c.guild_id, 'farm', '粉绣球花种子', 50, '', 'SEED', c.id, 1, 29
FROM farm_crops c
WHERE c.name = '粉绣球花'
  AND NOT EXISTS (SELECT 1 FROM seniority_shop_items s WHERE s.guild_id = c.guild_id AND s.shop_key = 'farm' AND s.name = '粉绣球花种子');

INSERT INTO seniority_shop_items (guild_id, shop_key, name, price, role_id, item_type, tool_kind, tool_growth_minutes, tool_yield_pct, enabled, sort_order)
SELECT s.guild_id, 'farm', '腐烂花朵', 0, '', 'FARM_TOOL', 'FERTILIZER', 0, -25, 0, 99
FROM (SELECT DISTINCT guild_id FROM seniority_shop_items WHERE shop_key = 'farm') s
WHERE NOT EXISTS (SELECT 1 FROM seniority_shop_items x WHERE x.guild_id = s.guild_id AND x.shop_key = 'farm' AND x.name = '腐烂花朵');
