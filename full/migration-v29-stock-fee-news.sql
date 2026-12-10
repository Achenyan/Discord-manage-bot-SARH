-- v29：股票手续费比例 + 新闻记录
-- 一次性升级脚本。可重复执行（IF NOT EXISTS）。
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v29-stock-fee-news.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v29-stock-fee-news.sql

CREATE TABLE IF NOT EXISTS stock_config (
  guild_id    TEXT PRIMARY KEY,
  fee_percent INTEGER NOT NULL DEFAULT 5,
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS stock_news (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  kind       TEXT NOT NULL DEFAULT 'TREND',
  delta      REAL,
  fee_before INTEGER,
  fee_after  INTEGER,
  content    TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_stock_news ON stock_news(guild_id, id DESC);
