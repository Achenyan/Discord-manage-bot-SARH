-- v168：可食用食物机制：地块最终食物倍率列 + 全局单一食物效果状态表 + 四道菜隐藏 FARM_FOOD 商品行（进食物背包，不上架）
ALTER TABLE farm_plots ADD COLUMN food_yield_mult REAL NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS farm_food_effects (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  effect_type TEXT NOT NULL,
  remaining INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);

INSERT INTO seniority_shop_items (guild_id, shop_key, name, price, role_id, item_type, enabled, sort_order, food_icon)
SELECT g.guild_id, 'farm', '炒白菜', 0, '', 'FARM_FOOD', 0,
  (SELECT COALESCE(MAX(x.sort_order), 0) + 1 FROM seniority_shop_items x WHERE x.guild_id = g.guild_id AND x.shop_key = 'farm'),
  '/FSfarm/assets/bigpot/stir_fried_cabbage.png'
FROM (SELECT DISTINCT guild_id FROM seniority_shop_items WHERE shop_key = 'farm') g
WHERE NOT EXISTS (SELECT 1 FROM seniority_shop_items s WHERE s.guild_id = g.guild_id AND s.shop_key = 'farm' AND s.item_type = 'FARM_FOOD' AND s.name = '炒白菜');

INSERT INTO seniority_shop_items (guild_id, shop_key, name, price, role_id, item_type, enabled, sort_order, food_icon)
SELECT g.guild_id, 'farm', '蛋炒饭', 0, '', 'FARM_FOOD', 0,
  (SELECT COALESCE(MAX(x.sort_order), 0) + 1 FROM seniority_shop_items x WHERE x.guild_id = g.guild_id AND x.shop_key = 'farm'),
  '/FSfarm/assets/bigpot/egg_fried_rice.png'
FROM (SELECT DISTINCT guild_id FROM seniority_shop_items WHERE shop_key = 'farm') g
WHERE NOT EXISTS (SELECT 1 FROM seniority_shop_items s WHERE s.guild_id = g.guild_id AND s.shop_key = 'farm' AND s.item_type = 'FARM_FOOD' AND s.name = '蛋炒饭');

INSERT INTO seniority_shop_items (guild_id, shop_key, name, price, role_id, item_type, enabled, sort_order, food_icon)
SELECT g.guild_id, 'farm', '西红柿炒蛋', 0, '', 'FARM_FOOD', 0,
  (SELECT COALESCE(MAX(x.sort_order), 0) + 1 FROM seniority_shop_items x WHERE x.guild_id = g.guild_id AND x.shop_key = 'farm'),
  '/FSfarm/assets/bigpot/tomato_egg.png'
FROM (SELECT DISTINCT guild_id FROM seniority_shop_items WHERE shop_key = 'farm') g
WHERE NOT EXISTS (SELECT 1 FROM seniority_shop_items s WHERE s.guild_id = g.guild_id AND s.shop_key = 'farm' AND s.item_type = 'FARM_FOOD' AND s.name = '西红柿炒蛋');

INSERT INTO seniority_shop_items (guild_id, shop_key, name, price, role_id, item_type, enabled, sort_order, food_icon)
SELECT g.guild_id, 'farm', '炒鸡蛋', 0, '', 'FARM_FOOD', 0,
  (SELECT COALESCE(MAX(x.sort_order), 0) + 1 FROM seniority_shop_items x WHERE x.guild_id = g.guild_id AND x.shop_key = 'farm'),
  '/FSfarm/assets/bigpot/scrambled_egg.png'
FROM (SELECT DISTINCT guild_id FROM seniority_shop_items WHERE shop_key = 'farm') g
WHERE NOT EXISTS (SELECT 1 FROM seniority_shop_items s WHERE s.guild_id = g.guild_id AND s.shop_key = 'farm' AND s.item_type = 'FARM_FOOD' AND s.name = '炒鸡蛋');

-- 旧作坊库存里的四道菜按1:1结转到食物背包（farm_food_inventory），并删除旧作坊库存行
INSERT INTO farm_food_inventory (guild_id, user_id, item_id, quantity, updated_at)
SELECT wi.guild_id, wi.user_id, s.id, wi.quantity, datetime('now')
FROM farm_workshop_inventory wi
JOIN seniority_shop_items s ON s.guild_id = wi.guild_id AND s.shop_key = 'farm' AND s.item_type = 'FARM_FOOD' AND s.name = CASE wi.product_key
  WHEN 'stir_fried_cabbage' THEN '炒白菜'
  WHEN 'egg_fried_rice' THEN '蛋炒饭'
  WHEN 'tomato_egg' THEN '西红柿炒蛋'
  WHEN 'scrambled_egg' THEN '炒鸡蛋'
  ELSE '' END
WHERE wi.product_key IN ('stir_fried_cabbage','egg_fried_rice','tomato_egg','scrambled_egg') AND wi.quantity > 0
ON CONFLICT(guild_id, user_id, item_id) DO UPDATE SET quantity = farm_food_inventory.quantity + excluded.quantity, updated_at = datetime('now');

DELETE FROM farm_workshop_inventory
WHERE product_key IN ('stir_fried_cabbage','egg_fried_rice','tomato_egg','scrambled_egg') AND quantity > 0
  AND EXISTS (SELECT 1 FROM seniority_shop_items s WHERE s.guild_id = farm_workshop_inventory.guild_id AND s.shop_key = 'farm' AND s.item_type = 'FARM_FOOD' AND s.name = CASE farm_workshop_inventory.product_key
    WHEN 'stir_fried_cabbage' THEN '炒白菜'
    WHEN 'egg_fried_rice' THEN '蛋炒饭'
    WHEN 'tomato_egg' THEN '西红柿炒蛋'
    WHEN 'scrambled_egg' THEN '炒鸡蛋'
    ELSE '' END);
