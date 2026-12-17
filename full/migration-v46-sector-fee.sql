-- v46：板块股可单独设置手续费比例与门槛（NULL = 继承全局）
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v46-sector-fee.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v46-sector-fee.sql

ALTER TABLE stock_sectors ADD COLUMN fee_percent INTEGER;
ALTER TABLE stock_sectors ADD COLUMN fee_threshold INTEGER;
