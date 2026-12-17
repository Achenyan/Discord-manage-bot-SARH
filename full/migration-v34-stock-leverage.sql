-- v34：做空杠杆（支持小数；保证金 = 名义价值 ÷ 杠杆，盈亏按杠杆放大）
-- 一次性升级脚本。新增列请勿重复执行 ALTER。
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v34-stock-leverage.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v34-stock-leverage.sql

ALTER TABLE stock_shorts ADD COLUMN leverage REAL NOT NULL DEFAULT 1;
ALTER TABLE stock_config ADD COLUMN lev_min REAL NOT NULL DEFAULT 1;
ALTER TABLE stock_config ADD COLUMN lev_max REAL NOT NULL DEFAULT 10;
