-- v106：红土地专属肥料「史丹利复合肥」
-- tool_kind='FERTILIZER'：肥料类型；item_type='FARM_TOOL'：分类在农具。
-- 售价 15 资历；每人每 1 小时限购 50 包；库存不限；不用鸡屎。红土地玩家每天免费发放 3 包。
INSERT INTO seniority_shop_items
  (guild_id, shop_key, name, price, jishi_price, reward_seniority, role_id, duration_minutes, per_user_limit, stock, announce, enabled, sort_order, item_type, daily_income, settle_text, card_days, restock_to, limit_reset_hours, prop_id, prop_quantity, seed_crop_id, seed_emoji, tool_kind, tool_emoji, tool_growth_minutes, tool_yield_pct)
SELECT '1512169941921562705', 'farm', '史丹利复合肥', 15, 0, 0, '', NULL, 50, NULL, 0, 1,
       (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM seniority_shop_items WHERE guild_id = '1512169941921562705' AND shop_key = 'farm'),
       'FARM_TOOL', 0, '', 0, 0, 1, 0, 1, 0, '', 'FERTILIZER', '<:stanley_fertilizer_pixel_128:1582884475522523307>', 60, 75
WHERE NOT EXISTS (
  SELECT 1 FROM seniority_shop_items
  WHERE guild_id = '1512169941921562705' AND shop_key = 'farm' AND item_type = 'FARM_TOOL' AND name = '史丹利复合肥'
);
