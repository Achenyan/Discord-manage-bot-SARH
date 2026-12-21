-- v163：六条酒类专属配方（酿酒桶，5 分钟，90%/10%）
INSERT INTO farm_workshop_recipes (guild_id, recipe_key, station_key, name, duration_minutes, ingredients_json, outputs_json, enabled, sort_order, updated_at)
SELECT g.guild_id, 'special_grape_lemon_lafite', 'brew_barrel', '葡萄柠檬·拉菲', 5, '[{"cropKey":"grape","quantity":9},{"cropKey":"lemon","quantity":1}]', '[{"productKey":"wine_bottle_lafite_1944_82","weight":90},{"productKey":"undescribable_food","weight":10}]', 1, 5, datetime('now')
FROM (SELECT DISTINCT guild_id FROM farm_workshop_recipes) g
WHERE NOT EXISTS (SELECT 1 FROM farm_workshop_recipes r WHERE r.guild_id = g.guild_id AND r.recipe_key = 'special_grape_lemon_lafite');

INSERT INTO farm_workshop_recipes (guild_id, recipe_key, station_key, name, duration_minutes, ingredients_json, outputs_json, enabled, sort_order, updated_at)
SELECT g.guild_id, 'special_grape_rose_manshanhong', 'brew_barrel', '葡萄玫瑰·满山红', 5, '[{"cropKey":"grape","quantity":9},{"cropKey":"red_rose","quantity":1}]', '[{"productKey":"wine_bottle_manshanhong","weight":90},{"productKey":"undescribable_food","weight":10}]', 1, 6, datetime('now')
FROM (SELECT DISTINCT guild_id FROM farm_workshop_recipes) g
WHERE NOT EXISTS (SELECT 1 FROM farm_workshop_recipes r WHERE r.guild_id = g.guild_id AND r.recipe_key = 'special_grape_rose_manshanhong');

INSERT INTO farm_workshop_recipes (guild_id, recipe_key, station_key, name, duration_minutes, ingredients_json, outputs_json, enabled, sort_order, updated_at)
SELECT g.guild_id, 'special_wheat_lemon_qingniao', 'brew_barrel', '小麦柠檬·青鸟', 5, '[{"cropKey":"wheat","quantity":9},{"cropKey":"lemon","quantity":1}]', '[{"productKey":"beer_bottle_qingniao","weight":90},{"productKey":"undescribable_food","weight":10}]', 1, 7, datetime('now')
FROM (SELECT DISTINCT guild_id FROM farm_workshop_recipes) g
WHERE NOT EXISTS (SELECT 1 FROM farm_workshop_recipes r WHERE r.guild_id = g.guild_id AND r.recipe_key = 'special_wheat_lemon_qingniao');

INSERT INTO farm_workshop_recipes (guild_id, recipe_key, station_key, name, duration_minutes, ingredients_json, outputs_json, enabled, sort_order, updated_at)
SELECT g.guild_id, 'special_wheat_hyacinth_yongchuang', 'brew_barrel', '小麦风信子·勇闯地府', 5, '[{"cropKey":"wheat","quantity":9},{"cropKey":"blue_hyacinth","quantity":1}]', '[{"productKey":"beer_bottle_yongchuang","weight":90},{"productKey":"undescribable_food","weight":10}]', 1, 8, datetime('now')
FROM (SELECT DISTINCT guild_id FROM farm_workshop_recipes) g
WHERE NOT EXISTS (SELECT 1 FROM farm_workshop_recipes r WHERE r.guild_id = g.guild_id AND r.recipe_key = 'special_wheat_hyacinth_yongchuang');

INSERT INTO farm_workshop_recipes (guild_id, recipe_key, station_key, name, duration_minutes, ingredients_json, outputs_json, enabled, sort_order, updated_at)
SELECT g.guild_id, 'special_wheat_grape_wusu', 'brew_barrel', '小麦葡萄·乌苏', 5, '[{"cropKey":"wheat","quantity":9},{"cropKey":"grape","quantity":1}]', '[{"productKey":"beer_bottle_wusu","weight":90},{"productKey":"undescribable_food","weight":10}]', 1, 9, datetime('now')
FROM (SELECT DISTINCT guild_id FROM farm_workshop_recipes) g
WHERE NOT EXISTS (SELECT 1 FROM farm_workshop_recipes r WHERE r.guild_id = g.guild_id AND r.recipe_key = 'special_wheat_grape_wusu');

INSERT INTO farm_workshop_recipes (guild_id, recipe_key, station_key, name, duration_minutes, ingredients_json, outputs_json, enabled, sort_order, updated_at)
SELECT g.guild_id, 'special_riceball_hydrangea_japanese_sake', 'brew_barrel', '饭团绣球·日式清酒', 5, '[{"cropKey":"rice_ball","quantity":9},{"cropKey":"pink_hydrangea","quantity":1}]', '[{"productKey":"japanese_sake","weight":90},{"productKey":"undescribable_food","weight":10}]', 1, 10, datetime('now')
FROM (SELECT DISTINCT guild_id FROM farm_workshop_recipes) g
WHERE NOT EXISTS (SELECT 1 FROM farm_workshop_recipes r WHERE r.guild_id = g.guild_id AND r.recipe_key = 'special_riceball_hydrangea_japanese_sake');
