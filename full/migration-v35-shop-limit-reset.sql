-- v35：商店商品「限购刷新时间」（小时；0 或留空 = 终身限购）
-- 一次性升级脚本：新增列。请勿重复执行 ALTER。
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v35-shop-limit-reset.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v35-shop-limit-reset.sql

ALTER TABLE seniority_shop_items ADD COLUMN limit_reset_hours INTEGER NOT NULL DEFAULT 0;
