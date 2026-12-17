-- FS农场 · 拜访土地升级：独轮手推车偷菜与来访摘要
-- 偷菜后植物回退花期：flowering_reset_at 毫秒时间戳，表示从该时刻重新按花期阶段生长
-- stolen_by：植物被偷光时记录偷菜访客 Discord ID（同时 weather_destroyed=1 作为已毁坏标记，展示时优先显示“被@xxx偷走了”）
ALTER TABLE farm_plots ADD COLUMN flowering_reset_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE farm_plots ADD COLUMN stolen_by TEXT NOT NULL DEFAULT '';

-- 每次拜访的行为日志与未读版本：东道主查看 /我的农场 时，notified_version != activity_version 的拜访输出摘要并标为已读
ALTER TABLE farm_visits ADD COLUMN help_log TEXT NOT NULL DEFAULT '[]';
ALTER TABLE farm_visits ADD COLUMN steal_log TEXT NOT NULL DEFAULT '[]';
ALTER TABLE farm_visits ADD COLUMN activity_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE farm_visits ADD COLUMN notified_version INTEGER NOT NULL DEFAULT -1;
-- 旧拜访记录不补发通知，从本次升级后的新拜访/新动作开始计算未读
UPDATE farm_visits SET notified_version = activity_version;

-- 独轮手推车：导入为农具 · 独轮手推车，默认下架待配置价格（不消耗，持有即可在拜访时偷菜）
INSERT INTO seniority_shop_items (guild_id, shop_key, name, price, jishi_price, reward_seniority, role_id, duration_minutes, per_user_limit, stock, announce, enabled, sort_order, item_type, daily_income, settle_text, card_days, restock_to, limit_reset_hours, prop_id, prop_quantity, seed_crop_id, seed_emoji, tool_kind, tool_emoji, tool_growth_minutes, tool_yield_pct)
SELECT '1512169941921562705', 'farm', '独轮手推车', 0, 0, 0, '', NULL, NULL, NULL, 0, 0,
       (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM seniority_shop_items WHERE guild_id = '1512169941921562705' AND shop_key = 'farm'),
       'FARM_TOOL', 0, '', 0, 0, 0, 0, 1, 0, '', 'WHEELBARROW', '<:wheelbarrow_pixel:1582671034727792730>', 0, 0
WHERE NOT EXISTS (SELECT 1 FROM seniority_shop_items WHERE guild_id = '1512169941921562705' AND shop_key = 'farm' AND item_type = 'FARM_TOOL' AND tool_kind = 'WHEELBARROW');
