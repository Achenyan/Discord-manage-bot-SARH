-- v98：金铲子上架；所有金农具统一100资历、永久持有、每人限购1、库存不限、不以鸡屎代替
UPDATE seniority_shop_items
SET price = 100,
    jishi_price = 0,
    per_user_limit = 1,
    stock = NULL,
    enabled = 1
WHERE shop_key = 'farm'
  AND item_type = 'FARM_TOOL'
  AND UPPER(TRIM(tool_kind)) IN ('GOLDEN_HOE', 'GOLDEN_WATERING_CAN', 'GOLDEN_GLOVES', 'GOLDEN_WHEELBARROW', 'GOLDEN_SHOVEL');

INSERT INTO seniority_shop_items
  (guild_id, name, price, role_id, per_user_limit, stock, announce, enabled, sort_order, item_type, jishi_price, shop_key, tool_kind, tool_emoji)
SELECT '1512169941921562705', '金铲子', 100, '', 1, NULL, 0, 1,
       (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM seniority_shop_items WHERE guild_id = '1512169941921562705' AND shop_key = 'farm'),
       'FARM_TOOL', 0, 'farm', 'GOLDEN_SHOVEL', ''
WHERE NOT EXISTS (
  SELECT 1 FROM seniority_shop_items
  WHERE guild_id = '1512169941921562705' AND shop_key = 'farm' AND item_type = 'FARM_TOOL' AND UPPER(TRIM(tool_kind)) = 'GOLDEN_SHOVEL'
);
