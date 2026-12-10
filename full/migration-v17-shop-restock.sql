-- v17：商店商品「补货目标值」（补货按钮把库存补到该值）
-- 一次性升级脚本：新增列。请勿重复执行 ALTER。
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v17-shop-restock.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v17-shop-restock.sql

ALTER TABLE seniority_shop_items ADD COLUMN restock_to INTEGER NOT NULL DEFAULT 0;
