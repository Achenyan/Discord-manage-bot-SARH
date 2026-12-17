-- v47：板块股默认手续费（板块整体，单个板块仍可再覆盖；NULL = 跟随大盘全局）
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v47-sector-default-fee.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v47-sector-default-fee.sql

ALTER TABLE stock_config ADD COLUMN sector_fee_percent INTEGER;
ALTER TABLE stock_config ADD COLUMN sector_fee_threshold INTEGER;
