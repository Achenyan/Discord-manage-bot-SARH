-- v28：股票走势（仅所有者后台；价值单位=资历，可有小数）
-- 一次性升级脚本。可重复执行（IF NOT EXISTS）。
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v28-stock.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v28-stock.sql

CREATE TABLE IF NOT EXISTS stock_points (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  seq        INTEGER NOT NULL,
  value      REAL    NOT NULL,
  delta      REAL    NOT NULL DEFAULT 0,
  created_at TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (guild_id, seq)
);
CREATE INDEX IF NOT EXISTS idx_stock_points ON stock_points(guild_id, seq);
