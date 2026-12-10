-- v31：股票做空（保证金空头）+ 做空配置
-- 一次性升级脚本。新增列请勿重复执行 ALTER；建表可重复。
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v31-stock-short.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v31-stock-short.sql

ALTER TABLE stock_config ADD COLUMN short_margin_percent INTEGER NOT NULL DEFAULT 100;
ALTER TABLE stock_config ADD COLUMN short_fee_lt3 INTEGER NOT NULL DEFAULT 10;
ALTER TABLE stock_config ADD COLUMN short_fee_3_10 INTEGER NOT NULL DEFAULT 7;
ALTER TABLE stock_config ADD COLUMN short_fee_gt10 INTEGER NOT NULL DEFAULT 5;

CREATE TABLE IF NOT EXISTS stock_shorts (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id         TEXT NOT NULL,
  user_id          TEXT NOT NULL,
  quantity         INTEGER NOT NULL,
  open_price       REAL NOT NULL,
  margin_remaining REAL NOT NULL,
  status           TEXT NOT NULL DEFAULT 'OPEN',
  opened_at        TEXT NOT NULL DEFAULT (datetime('now')),
  closed_at        TEXT
);
CREATE INDEX IF NOT EXISTS idx_stock_shorts ON stock_shorts(guild_id, user_id, status);
