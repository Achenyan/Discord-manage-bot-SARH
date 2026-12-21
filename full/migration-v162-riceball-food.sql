-- v162：把大锅产物「稻叶白饭团」注册为食材（FARM_FOOD 商品）+ 旱稻酿酒配方改为 10 个饭团
INSERT INTO seniority_shop_items (id, guild_id, shop_key, name, price, jishi_price, role_id, item_type, enabled, sort_order, seed_crop_id, seed_emoji)
SELECT 64, g.guild_id, 'farm', '稻叶白饭团', 20, 0, '', 'FARM_FOOD', 1, 35, 0, ''
FROM (SELECT DISTINCT guild_id FROM seniority_shop_items WHERE shop_key = 'farm') g
WHERE NOT EXISTS (SELECT 1 FROM seniority_shop_items s WHERE s.guild_id = g.guild_id AND s.id = 64 OR (s.guild_id = g.guild_id AND s.shop_key = 'farm' AND s.name = '稻叶白饭团'));

UPDATE farm_workshop_recipes
SET ingredients_json = '[{"cropKey":"rice_ball","quantity":10}]', updated_at = datetime('now')
WHERE recipe_key = 'brew_rice_sake' AND ingredients_json <> '[{"cropKey":"rice_ball","quantity":10}]';
