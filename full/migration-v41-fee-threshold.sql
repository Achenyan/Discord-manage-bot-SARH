-- v41：股票手续费门槛（成交额低于该值不收手续费）
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v41-fee-threshold.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v41-fee-threshold.sql

ALTER TABLE stock_config ADD COLUMN fee_threshold INTEGER NOT NULL DEFAULT 0;
