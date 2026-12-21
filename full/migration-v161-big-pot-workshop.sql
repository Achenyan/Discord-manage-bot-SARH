-- v161：新工作站「大锅」+ 大锅三食物 + 酿酒桶新酒（旱稻清酒、口嚼酒）
ALTER TABLE farm_workshop_workstations ADD COLUMN working_icon TEXT NOT NULL DEFAULT '';

INSERT INTO farm_workshop_workstations (guild_id, station_key, name, description, icon, working_icon, unlock_cost_seniority, sort_order, enabled, updated_at)
SELECT g.guild_id, 'big_pot', '大锅', '把作物果实放进原料栏位，等 1 秒就能做出食物。', '/FSfarm/assets/bigpot/big_pot_empty.png', '/FSfarm/assets/bigpot/big_pot_working.png', 100, 2, 1, datetime('now')
FROM (SELECT DISTINCT guild_id FROM farm_workshop_workstations) g
WHERE NOT EXISTS (SELECT 1 FROM farm_workshop_workstations w WHERE w.guild_id = g.guild_id AND w.station_key = 'big_pot');

INSERT INTO farm_workshop_recipes (guild_id, recipe_key, station_key, name, duration_minutes, ingredients_json, outputs_json, enabled, sort_order, updated_at)
SELECT g.guild_id, 'bigpot_rice_ball', 'big_pot', '稻叶白饭团', 0.016666666666666666, '[{"cropKey":"upland_rice","quantity":10}]', '[{"productKey":"rice_ball","weight":100}]', 1, 1, datetime('now')
FROM (SELECT DISTINCT guild_id FROM farm_workshop_workstations) g
WHERE NOT EXISTS (SELECT 1 FROM farm_workshop_recipes r WHERE r.guild_id = g.guild_id AND r.recipe_key = 'bigpot_rice_ball');

INSERT INTO farm_workshop_recipes (guild_id, recipe_key, station_key, name, duration_minutes, ingredients_json, outputs_json, enabled, sort_order, updated_at)
SELECT g.guild_id, 'bigpot_ketchup', 'big_pot', '亨氏番茄酱', 0.016666666666666666, '[{"cropKey":"tomato","quantity":10}]', '[{"productKey":"heinz_ketchup","weight":100}]', 1, 2, datetime('now')
FROM (SELECT DISTINCT guild_id FROM farm_workshop_workstations) g
WHERE NOT EXISTS (SELECT 1 FROM farm_workshop_recipes r WHERE r.guild_id = g.guild_id AND r.recipe_key = 'bigpot_ketchup');

INSERT INTO farm_workshop_recipes (guild_id, recipe_key, station_key, name, duration_minutes, ingredients_json, outputs_json, enabled, sort_order, updated_at)
SELECT g.guild_id, 'bigpot_stir_fried_cabbage', 'big_pot', '青花瓷盘炒白菜', 0.016666666666666666, '[{"cropKey":"cabbage","quantity":10}]', '[{"productKey":"stir_fried_cabbage","weight":100}]', 1, 3, datetime('now')
FROM (SELECT DISTINCT guild_id FROM farm_workshop_workstations) g
WHERE NOT EXISTS (SELECT 1 FROM farm_workshop_recipes r WHERE r.guild_id = g.guild_id AND r.recipe_key = 'bigpot_stir_fried_cabbage');

INSERT INTO farm_workshop_recipes (guild_id, recipe_key, station_key, name, duration_minutes, ingredients_json, outputs_json, enabled, sort_order, updated_at)
SELECT g.guild_id, 'brew_rice_sake', 'brew_barrel', '旱稻酿酒', 0.016666666666666666, '[{"cropKey":"upland_rice","quantity":10}]', '[{"productKey":"ascended_sake","weight":80},{"productKey":"japanese_sake","weight":20},{"productKey":"undescribable_food","weight":10}]', 1, 3, datetime('now')
FROM (SELECT DISTINCT guild_id FROM farm_workshop_workstations) g
WHERE NOT EXISTS (SELECT 1 FROM farm_workshop_recipes r WHERE r.guild_id = g.guild_id AND r.recipe_key = 'brew_rice_sake');

INSERT INTO farm_workshop_recipes (guild_id, recipe_key, station_key, name, duration_minutes, ingredients_json, outputs_json, enabled, sort_order, updated_at)
SELECT g.guild_id, 'brew_koujiao_sake', 'brew_barrel', '口嚼酒', 0.016666666666666666, '[{"cropKey":"wheat","quantity":1},{"cropKey":"watermelon","quantity":1},{"cropKey":"tomato","quantity":1},{"cropKey":"cabbage","quantity":1},{"cropKey":"grape","quantity":1},{"cropKey":"lemon","quantity":1},{"cropKey":"pumpkin","quantity":1},{"cropKey":"red_rose","quantity":1},{"cropKey":"blue_hyacinth","quantity":1},{"cropKey":"pink_hydrangea","quantity":1}]', '[{"productKey":"jiuxian_koujiao_sake","weight":100}]', 1, 4, datetime('now')
FROM (SELECT DISTINCT guild_id FROM farm_workshop_workstations) g
WHERE NOT EXISTS (SELECT 1 FROM farm_workshop_recipes r WHERE r.guild_id = g.guild_id AND r.recipe_key = 'brew_koujiao_sake');
