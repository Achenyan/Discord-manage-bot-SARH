-- v105：新农具「除草剂」上架 + 拜访记录增加除草剂拆雷消息
-- 除草剂：农具类别消耗品，售价 75 资历，每人每 24 小时限购 2 个，库存不限，不用鸡屎代付。
ALTER TABLE farm_visits ADD COLUMN mine_log TEXT NOT NULL DEFAULT '[]';

INSERT INTO seniority_shop_items
  (guild_id, shop_key, name, price, jishi_price, reward_seniority, role_id, duration_minutes, per_user_limit, stock, announce, enabled, sort_order, item_type, daily_income, settle_text, card_days, restock_to, limit_reset_hours, prop_id, prop_quantity, seed_crop_id, seed_emoji, tool_kind, tool_emoji, tool_growth_minutes, tool_yield_pct)
SELECT '1512169941921562705', 'farm', '除草剂', 75, 0, 0, '', NULL, 2, NULL, 0, 1,
       (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM seniority_shop_items WHERE guild_id = '1512169941921562705' AND shop_key = 'farm'),
       'FARM_TOOL', 0, '', 0, 0, 24, 0, 1, 0, '', 'HERBICIDE_SPRAY', '<:herbicide_spray_pixel_128:1582867913419792444>', 0, 0
WHERE NOT EXISTS (
  SELECT 1 FROM seniority_shop_items
  WHERE guild_id = '1512169941921562705' AND shop_key = 'farm' AND item_type = 'FARM_TOOL' AND UPPER(TRIM(tool_kind)) = 'HERBICIDE_SPRAY'
);
