-- 农场商店：与资历商店共用商品表和购买/限购/库存机制，用 shop_key 区分板块
-- shop_key: 'seniority' = 原资历商店（默认，已有商品自动归入）；'farm' = 农场商店（/供销社，仅资历支付）
ALTER TABLE seniority_shop_items ADD COLUMN shop_key TEXT NOT NULL DEFAULT 'seniority';
CREATE INDEX IF NOT EXISTS idx_seniority_shop_items_shop ON seniority_shop_items(guild_id, shop_key, sort_order, id);
