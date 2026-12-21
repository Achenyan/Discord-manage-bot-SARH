-- v164：鸡蛋加入食材采购（FARM_FOOD id65，10资历）+ 三种蛋料理大锅配方
ALTER TABLE seniority_shop_items ADD COLUMN food_icon TEXT NOT NULL DEFAULT '';
UPDATE seniority_shop_items SET food_icon = '/FSfarm/assets/bigpot/rice_ball.png' WHERE id = 64 AND food_icon = '';

INSERT INTO seniority_shop_items (id, guild_id, shop_key, name, price, jishi_price, role_id, item_type, enabled, sort_order, seed_crop_id, seed_emoji, food_icon)
SELECT 65, g.guild_id, 'farm', '鸡蛋', 10, 0, '', 'FARM_FOOD', 1, 36, 0, '', '/FSfarm/assets/bigpot/egg.png'
FROM (SELECT DISTINCT guild_id FROM seniority_shop_items WHERE shop_key = 'farm') g
WHERE NOT EXISTS (SELECT 1 FROM seniority_shop_items s WHERE s.guild_id = g.guild_id AND s.id = 65 OR (s.guild_id = g.guild_id AND s.shop_key = 'farm' AND s.name = '鸡蛋'));

INSERT INTO farm_workshop_recipes (guild_id, recipe_key, station_key, name, duration_minutes, ingredients_json, outputs_json, enabled, sort_order, updated_at)
SELECT g.guild_id, 'bigpot_egg_fried_rice', 'big_pot', '蛋炒饭', 0.016666666666666666, '[{"cropKey":"food:65","quantity":3},{"cropKey":"rice_ball","quantity":7}]', '[{"productKey":"egg_fried_rice","weight":100}]', 1, 4, datetime('now')
FROM (SELECT DISTINCT guild_id FROM farm_workshop_recipes) g
WHERE NOT EXISTS (SELECT 1 FROM farm_workshop_recipes r WHERE r.guild_id = g.guild_id AND r.recipe_key = 'bigpot_egg_fried_rice');

INSERT INTO farm_workshop_recipes (guild_id, recipe_key, station_key, name, duration_minutes, ingredients_json, outputs_json, enabled, sort_order, updated_at)
SELECT g.guild_id, 'bigpot_tomato_egg', 'big_pot', '西红柿炒蛋', 0.016666666666666666, '[{"cropKey":"food:65","quantity":5},{"cropKey":"tomato","quantity":5}]', '[{"productKey":"tomato_egg","weight":100}]', 1, 5, datetime('now')
FROM (SELECT DISTINCT guild_id FROM farm_workshop_recipes) g
WHERE NOT EXISTS (SELECT 1 FROM farm_workshop_recipes r WHERE r.guild_id = g.guild_id AND r.recipe_key = 'bigpot_tomato_egg');

INSERT INTO farm_workshop_recipes (guild_id, recipe_key, station_key, name, duration_minutes, ingredients_json, outputs_json, enabled, sort_order, updated_at)
SELECT g.guild_id, 'bigpot_scrambled_egg', 'big_pot', '炒鸡蛋', 0.016666666666666666, '[{"cropKey":"food:65","quantity":10}]', '[{"productKey":"scrambled_egg","weight":100}]', 1, 6, datetime('now')
FROM (SELECT DISTINCT guild_id FROM farm_workshop_recipes) g
WHERE NOT EXISTS (SELECT 1 FROM farm_workshop_recipes r WHERE r.guild_id = g.guild_id AND r.recipe_key = 'bigpot_scrambled_egg');
