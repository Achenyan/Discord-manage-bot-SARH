-- 把三种肥料图片作为农场商店「农具 · 肥料」商品导入（待配置数值，默认下架）
-- 价格、生长增快分钟、产量提升百分比都留 0，由后台修改并勾选上架后生效
INSERT INTO seniority_shop_items (guild_id, shop_key, name, price, jishi_price, role_id, duration_minutes, per_user_limit, stock, announce, enabled, sort_order, item_type, daily_income, settle_text, card_days, restock_to, limit_reset_hours, prop_id, prop_quantity, seed_crop_id, seed_emoji, tool_kind, tool_emoji, tool_growth_minutes, tool_yield_pct)
SELECT '1512169941921562705', 'farm', '普通肥料', 0, 0, '', NULL, NULL, NULL, 0, 0,
       (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM seniority_shop_items WHERE guild_id = '1512169941921562705' AND shop_key = 'farm'),
       'FARM_TOOL', 0, '', 0, 0, 0, 0, 1, 0, '', 'FERTILIZER', '<:normal_fertilizer:1582636986982731848>', 0, 0
WHERE NOT EXISTS (SELECT 1 FROM seniority_shop_items WHERE guild_id = '1512169941921562705' AND shop_key = 'farm' AND tool_kind = 'FERTILIZER' AND tool_emoji = '<:normal_fertilizer:1582636986982731848>');

INSERT INTO seniority_shop_items (guild_id, shop_key, name, price, jishi_price, role_id, duration_minutes, per_user_limit, stock, announce, enabled, sort_order, item_type, daily_income, settle_text, card_days, restock_to, limit_reset_hours, prop_id, prop_quantity, seed_crop_id, seed_emoji, tool_kind, tool_emoji, tool_growth_minutes, tool_yield_pct)
SELECT '1512169941921562705', 'farm', '高级肥料', 0, 0, '', NULL, NULL, NULL, 0, 0,
       (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM seniority_shop_items WHERE guild_id = '1512169941921562705' AND shop_key = 'farm'),
       'FARM_TOOL', 0, '', 0, 0, 0, 0, 1, 0, '', 'FERTILIZER', '<:advanced_fertilizer:1582636982713061487>', 0, 0
WHERE NOT EXISTS (SELECT 1 FROM seniority_shop_items WHERE guild_id = '1512169941921562705' AND shop_key = 'farm' AND tool_kind = 'FERTILIZER' AND tool_emoji = '<:advanced_fertilizer:1582636982713061487>');

INSERT INTO seniority_shop_items (guild_id, shop_key, name, price, jishi_price, role_id, duration_minutes, per_user_limit, stock, announce, enabled, sort_order, item_type, daily_income, settle_text, card_days, restock_to, limit_reset_hours, prop_id, prop_quantity, seed_crop_id, seed_emoji, tool_kind, tool_emoji, tool_growth_minutes, tool_yield_pct)
SELECT '1512169941921562705', 'farm', '金坷垃', 0, 0, '', NULL, NULL, NULL, 0, 0,
       (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM seniority_shop_items WHERE guild_id = '1512169941921562705' AND shop_key = 'farm'),
       'FARM_TOOL', 0, '', 0, 0, 0, 0, 1, 0, '', 'FERTILIZER', '<:jinkela:1582636984927780864>', 0, 0
WHERE NOT EXISTS (SELECT 1 FROM seniority_shop_items WHERE guild_id = '1512169941921562705' AND shop_key = 'farm' AND tool_kind = 'FERTILIZER' AND tool_emoji = '<:jinkela:1582636984927780864>');
