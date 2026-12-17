-- v104：新农具「土豆地雷」与地块埋雷标记
-- 土豆地雷：农具类别消耗品，售价 50 资历，每人每 24 小时限购 1 个，库存不限，不用鸡屎代付。
ALTER TABLE farm_plots ADD COLUMN potato_mine INTEGER NOT NULL DEFAULT 0;

INSERT INTO seniority_shop_items
  (guild_id, shop_key, name, price, jishi_price, reward_seniority, role_id, duration_minutes, per_user_limit, stock, announce, enabled, sort_order, item_type, daily_income, settle_text, card_days, restock_to, limit_reset_hours, prop_id, prop_quantity, seed_crop_id, seed_emoji, tool_kind, tool_emoji, tool_growth_minutes, tool_yield_pct)
SELECT '1512169941921562705', 'farm', '土豆地雷', 50, 0, 0, '', NULL, 1, NULL, 0, 1,
       (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM seniority_shop_items WHERE guild_id = '1512169941921562705' AND shop_key = 'farm'),
       'FARM_TOOL', 0, '', 0, 0, 24, 0, 1, 0, '', 'POTATO_MINE', '<:potato_mine_pixel_128:1582857056040255518>', 0, 0
WHERE NOT EXISTS (
  SELECT 1 FROM seniority_shop_items
  WHERE guild_id = '1512169941921562705' AND shop_key = 'farm' AND item_type = 'FARM_TOOL' AND UPPER(TRIM(tool_kind)) = 'POTATO_MINE'
);
