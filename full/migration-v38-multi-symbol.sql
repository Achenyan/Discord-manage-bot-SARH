-- v38：多股票支持（持仓 / 空头 / 下注 按股票类型隔离）
-- 一次性升级脚本。请勿重复执行。
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v38-multi-symbol.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v38-multi-symbol.sql

-- 1) 持仓：主键改为 (guild_id, user_id, symbol)，老数据全部归到 MAIN（资历证券）
CREATE TABLE IF NOT EXISTS stock_holdings_new (
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  symbol     TEXT NOT NULL DEFAULT 'MAIN',
  quantity   INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id, symbol)
);
INSERT OR IGNORE INTO stock_holdings_new (guild_id, user_id, symbol, quantity, updated_at)
SELECT guild_id, user_id, 'MAIN', quantity, updated_at FROM stock_holdings;
DROP TABLE stock_holdings;
ALTER TABLE stock_holdings_new RENAME TO stock_holdings;

-- 2) 空头：增加股票类型列，老数据归到 MAIN
ALTER TABLE stock_shorts ADD COLUMN symbol TEXT NOT NULL DEFAULT 'MAIN';

-- 3) 观望下注：增加股票类型列，老数据归到 MAIN
ALTER TABLE stock_bets ADD COLUMN symbol TEXT NOT NULL DEFAULT 'MAIN';

CREATE INDEX IF NOT EXISTS idx_stock_shorts_symbol ON stock_shorts(guild_id, symbol, status);
CREATE INDEX IF NOT EXISTS idx_stock_bets_symbol ON stock_bets(guild_id, symbol, status);
CREATE INDEX IF NOT EXISTS idx_stock_bets_bettor ON stock_bets(guild_id, bettor_id, status);
