-- v102：预存下一场天气（收音机预报）；上架五件新农具
-- 收音机 / 小推车 / 屎盆子 / 种子袋：售价 100 资历；电视机：售价 300 资历。
-- 全部永久持有、不消耗，每人终身限购 1 件，库存不限，不以鸡屎代替。
ALTER TABLE farm_weather_state ADD COLUMN next_weather TEXT NOT NULL DEFAULT '';

INSERT INTO seniority_shop_items
  (guild_id, shop_key, name, price, jishi_price, reward_seniority, role_id, duration_minutes, per_user_limit, stock, announce, enabled, sort_order, item_type, daily_income, settle_text, card_days, restock_to, limit_reset_hours, prop_id, prop_quantity, seed_crop_id, seed_emoji, tool_kind, tool_emoji, tool_growth_minutes, tool_yield_pct)
SELECT '1512169941921562705', 'farm', '收音机', 100, 0, 0, '', NULL, 1, NULL, 0, 1,
       (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM seniority_shop_items WHERE guild_id = '1512169941921562705' AND shop_key = 'farm'),
       'FARM_TOOL', 0, '', 0, 0, 0, 0, 1, 0, '', 'RADIO', '<:radio_1960s_pixel_128:1582838685659824129>', 0, 0
WHERE NOT EXISTS (
  SELECT 1 FROM seniority_shop_items
  WHERE guild_id = '1512169941921562705' AND shop_key = 'farm' AND item_type = 'FARM_TOOL' AND UPPER(TRIM(tool_kind)) = 'RADIO'
);

INSERT INTO seniority_shop_items
  (guild_id, shop_key, name, price, jishi_price, reward_seniority, role_id, duration_minutes, per_user_limit, stock, announce, enabled, sort_order, item_type, daily_income, settle_text, card_days, restock_to, limit_reset_hours, prop_id, prop_quantity, seed_crop_id, seed_emoji, tool_kind, tool_emoji, tool_growth_minutes, tool_yield_pct)
SELECT '1512169941921562705', 'farm', '小推车', 100, 0, 0, '', NULL, 1, NULL, 0, 1,
       (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM seniority_shop_items WHERE guild_id = '1512169941921562705' AND shop_key = 'farm'),
       'FARM_TOOL', 0, '', 0, 0, 0, 0, 1, 0, '', 'MOWER', '<:pvz_lawn_mower_pixel_128:1582839899357450250>', 0, 0
WHERE NOT EXISTS (
  SELECT 1 FROM seniority_shop_items
  WHERE guild_id = '1512169941921562705' AND shop_key = 'farm' AND item_type = 'FARM_TOOL' AND UPPER(TRIM(tool_kind)) = 'MOWER'
);

INSERT INTO seniority_shop_items
  (guild_id, shop_key, name, price, jishi_price, reward_seniority, role_id, duration_minutes, per_user_limit, stock, announce, enabled, sort_order, item_type, daily_income, settle_text, card_days, restock_to, limit_reset_hours, prop_id, prop_quantity, seed_crop_id, seed_emoji, tool_kind, tool_emoji, tool_growth_minutes, tool_yield_pct)
SELECT '1512169941921562705', 'farm', '屎盆子', 100, 0, 0, '', NULL, 1, NULL, 0, 1,
       (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM seniority_shop_items WHERE guild_id = '1512169941921562705' AND shop_key = 'farm'),
       'FARM_TOOL', 0, '', 0, 0, 0, 0, 1, 0, '', 'BASIN', '<:liquid_basin_pixel_128:1582839932391526551>', 0, 0
WHERE NOT EXISTS (
  SELECT 1 FROM seniority_shop_items
  WHERE guild_id = '1512169941921562705' AND shop_key = 'farm' AND item_type = 'FARM_TOOL' AND UPPER(TRIM(tool_kind)) = 'BASIN'
);

INSERT INTO seniority_shop_items
  (guild_id, shop_key, name, price, jishi_price, reward_seniority, role_id, duration_minutes, per_user_limit, stock, announce, enabled, sort_order, item_type, daily_income, settle_text, card_days, restock_to, limit_reset_hours, prop_id, prop_quantity, seed_crop_id, seed_emoji, tool_kind, tool_emoji, tool_growth_minutes, tool_yield_pct)
SELECT '1512169941921562705', 'farm', '种子袋', 100, 0, 0, '', NULL, 1, NULL, 0, 1,
       (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM seniority_shop_items WHERE guild_id = '1512169941921562705' AND shop_key = 'farm'),
       'FARM_TOOL', 0, '', 0, 0, 0, 0, 1, 0, '', 'SEED_BAG', '<:seed_bag_pixel_128:1582839869355331724>', 0, 0
WHERE NOT EXISTS (
  SELECT 1 FROM seniority_shop_items
  WHERE guild_id = '1512169941921562705' AND shop_key = 'farm' AND item_type = 'FARM_TOOL' AND UPPER(TRIM(tool_kind)) = 'SEED_BAG'
);

INSERT INTO seniority_shop_items
  (guild_id, shop_key, name, price, jishi_price, reward_seniority, role_id, duration_minutes, per_user_limit, stock, announce, enabled, sort_order, item_type, daily_income, settle_text, card_days, restock_to, limit_reset_hours, prop_id, prop_quantity, seed_crop_id, seed_emoji, tool_kind, tool_emoji, tool_growth_minutes, tool_yield_pct)
SELECT '1512169941921562705', 'farm', '电视机', 300, 0, 0, '', NULL, 1, NULL, 0, 1,
       (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM seniority_shop_items WHERE guild_id = '1512169941921562705' AND shop_key = 'farm'),
       'FARM_TOOL', 0, '', 0, 0, 0, 0, 1, 0, '', 'TV', '<:crt_tv_pixel_128:1582838744363311104>', 0, 0
WHERE NOT EXISTS (
  SELECT 1 FROM seniority_shop_items
  WHERE guild_id = '1512169941921562705' AND shop_key = 'farm' AND item_type = 'FARM_TOOL' AND UPPER(TRIM(tool_kind)) = 'TV'
);
