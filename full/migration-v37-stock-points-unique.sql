-- v37：修复 stock_points 唯一键，支持多股（guild + symbol + seq）
-- 一次性升级脚本。重建表并迁移数据；请勿重复执行。
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v37-stock-points-unique.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v37-stock-points-unique.sql

CREATE TABLE IF NOT EXISTS stock_points_new (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  symbol     TEXT NOT NULL DEFAULT 'MAIN',
  seq        INTEGER NOT NULL,
  value      REAL    NOT NULL,
  delta      REAL    NOT NULL DEFAULT 0,
  created_at TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (guild_id, symbol, seq)
);

INSERT INTO stock_points_new (guild_id, symbol, seq, value, delta, created_at)
SELECT guild_id, COALESCE(symbol, 'MAIN'), seq, value, delta, created_at FROM stock_points;

DROP TABLE stock_points;
ALTER TABLE stock_points_new RENAME TO stock_points;

CREATE INDEX IF NOT EXISTS idx_stock_points ON stock_points(guild_id, symbol, seq);
