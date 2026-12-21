-- v172：供销社下架稻叶白饭团（保留隐藏FARM_FOOD定义/图标用于食材背包与市场），并把它纳入农贸市场可上架食材
UPDATE seniority_shop_items
SET enabled = 0
WHERE id = 64 AND shop_key = 'farm' AND item_type = 'FARM_FOOD' AND name = '稻叶白饭团';

-- 饭团是食材，不带品质；若历史上存在其他品质行，合并到默认normal，避免市场托管/作坊原料二义性
INSERT INTO farm_food_inventory (guild_id, user_id, item_id, quality, quantity, updated_at)
SELECT guild_id, user_id, item_id, 'normal', SUM(quantity), datetime('now')
FROM farm_food_inventory
WHERE item_id = 64 AND quality <> 'normal'
GROUP BY guild_id, user_id, item_id
ON CONFLICT(guild_id, user_id, item_id, quality) DO UPDATE SET
  quantity = farm_food_inventory.quantity + excluded.quantity,
  updated_at = datetime('now');

DELETE FROM farm_food_inventory WHERE item_id = 64 AND quality <> 'normal';

-- 旧挂单若把饭团当“食物”品质项，统一改归食材；已有托管库存已在上面的normal化中合并
UPDATE farm_market_listings SET item_kind = 'ingredient', item_quality = ''
WHERE item_kind = 'food' AND item_ref = '64';
UPDATE farm_market_listings SET want_kind = 'ingredient', want_quality = ''
WHERE want_kind = 'food' AND want_ref = '64';
