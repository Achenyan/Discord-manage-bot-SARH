-- FS农场 · 金农具
-- 翻地沤肥在施放时记录加成百分比：旧记录与普通锄头为 100（产量 ×2），持有金锄头时为 200（产量 ×3）
-- 加成为快照：以翻地沤肥时的持有情况为准，直到下一棵作物采收
ALTER TABLE farm_plot_buffs ADD COLUMN compost_bonus_pct INTEGER NOT NULL DEFAULT 100;

-- 导入四种金农具：默认下架、价格留空为 0，由管理员在后台填写价格并勾选上架
-- 购买后永久持有、不消耗；每种每人限购 1 件，多件不叠加效果
INSERT INTO seniority_shop_items (guild_id, shop_key, name, price, jishi_price, reward_seniority, role_id, duration_minutes, per_user_limit, stock, announce, enabled, sort_order, item_type, daily_income, settle_text, card_days, restock_to, limit_reset_hours, prop_id, prop_quantity, seed_crop_id, seed_emoji, tool_kind, tool_emoji, tool_growth_minutes, tool_yield_pct)
SELECT '1512169941921562705', 'farm', '金锄头', 0, 0, 0, '', NULL, 1, NULL, 0, 0,
       (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM seniority_shop_items WHERE guild_id = '1512169941921562705' AND shop_key = 'farm'),
       'FARM_TOOL', 0, '', 0, 0, 0, 0, 1, 0, '', 'GOLDEN_HOE', '<:golden_hoe_pixel:1582695264173563974>', 0, 0
WHERE NOT EXISTS (SELECT 1 FROM seniority_shop_items WHERE guild_id = '1512169941921562705' AND shop_key = 'farm' AND item_type = 'FARM_TOOL' AND tool_kind = 'GOLDEN_HOE');

INSERT INTO seniority_shop_items (guild_id, shop_key, name, price, jishi_price, reward_seniority, role_id, duration_minutes, per_user_limit, stock, announce, enabled, sort_order, item_type, daily_income, settle_text, card_days, restock_to, limit_reset_hours, prop_id, prop_quantity, seed_crop_id, seed_emoji, tool_kind, tool_emoji, tool_growth_minutes, tool_yield_pct)
SELECT '1512169941921562705', 'farm', '金水壶', 0, 0, 0, '', NULL, 1, NULL, 0, 0,
       (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM seniority_shop_items WHERE guild_id = '1512169941921562705' AND shop_key = 'farm'),
       'FARM_TOOL', 0, '', 0, 0, 0, 0, 1, 0, '', 'GOLDEN_WATERING_CAN', '<:golden_watering_can_pixel:1582695334176366612>', 0, 0
WHERE NOT EXISTS (SELECT 1 FROM seniority_shop_items WHERE guild_id = '1512169941921562705' AND shop_key = 'farm' AND item_type = 'FARM_TOOL' AND tool_kind = 'GOLDEN_WATERING_CAN');

INSERT INTO seniority_shop_items (guild_id, shop_key, name, price, jishi_price, reward_seniority, role_id, duration_minutes, per_user_limit, stock, announce, enabled, sort_order, item_type, daily_income, settle_text, card_days, restock_to, limit_reset_hours, prop_id, prop_quantity, seed_crop_id, seed_emoji, tool_kind, tool_emoji, tool_growth_minutes, tool_yield_pct)
SELECT '1512169941921562705', 'farm', '金手套', 0, 0, 0, '', NULL, 1, NULL, 0, 0,
       (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM seniority_shop_items WHERE guild_id = '1512169941921562705' AND shop_key = 'farm'),
       'FARM_TOOL', 0, '', 0, 0, 0, 0, 1, 0, '', 'GOLDEN_GLOVES', '<:golden_gloves_pixel:1582695119818203198>', 0, 0
WHERE NOT EXISTS (SELECT 1 FROM seniority_shop_items WHERE guild_id = '1512169941921562705' AND shop_key = 'farm' AND item_type = 'FARM_TOOL' AND tool_kind = 'GOLDEN_GLOVES');

INSERT INTO seniority_shop_items (guild_id, shop_key, name, price, jishi_price, reward_seniority, role_id, duration_minutes, per_user_limit, stock, announce, enabled, sort_order, item_type, daily_income, settle_text, card_days, restock_to, limit_reset_hours, prop_id, prop_quantity, seed_crop_id, seed_emoji, tool_kind, tool_emoji, tool_growth_minutes, tool_yield_pct)
SELECT '1512169941921562705', 'farm', '金独轮车', 0, 0, 0, '', NULL, 1, NULL, 0, 0,
       (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM seniority_shop_items WHERE guild_id = '1512169941921562705' AND shop_key = 'farm'),
       'FARM_TOOL', 0, '', 0, 0, 0, 0, 1, 0, '', 'GOLDEN_WHEELBARROW', '<:golden_wheelbarrow_pixel:1582695369328951327>', 0, 0
WHERE NOT EXISTS (SELECT 1 FROM seniority_shop_items WHERE guild_id = '1512169941921562705' AND shop_key = 'farm' AND item_type = 'FARM_TOOL' AND tool_kind = 'GOLDEN_WHEELBARROW');
