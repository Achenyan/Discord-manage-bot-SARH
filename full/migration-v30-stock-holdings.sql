-- v30：资历证券持仓（股票建仓/结算）
-- 一次性升级脚本。可重复执行（IF NOT EXISTS）。
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v30-stock-holdings.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v30-stock-holdings.sql

CREATE TABLE IF NOT EXISTS stock_holdings (
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  quantity   INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);
