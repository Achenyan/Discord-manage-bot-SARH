-- v36：板块股（联动热度机器人：30 分钟推送信息量自动涨跌）
-- 一次性升级脚本。可重复执行（IF NOT EXISTS）；ALTER 仅首次执行。
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v36-sectors.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v36-sectors.sql

ALTER TABLE stock_points ADD COLUMN symbol TEXT NOT NULL DEFAULT 'MAIN';
CREATE INDEX IF NOT EXISTS idx_stock_points_symbol ON stock_points(guild_id, symbol, seq);

CREATE TABLE IF NOT EXISTS stock_sectors (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id       TEXT NOT NULL,
  symbol         TEXT NOT NULL,
  name           TEXT NOT NULL,
  enabled        INTEGER NOT NULL DEFAULT 1,
  base_price     REAL NOT NULL DEFAULT 10,
  factor         REAL NOT NULL DEFAULT 1,
  window_minutes INTEGER NOT NULL DEFAULT 30,
  max_step_pct   REAL NOT NULL DEFAULT 5,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (guild_id, symbol)
);

CREATE TABLE IF NOT EXISTS stock_sector_map (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  symbol     TEXT NOT NULL,
  match_type TEXT NOT NULL,
  pattern    TEXT NOT NULL,
  UNIQUE (guild_id, symbol, match_type, pattern)
);

CREATE TABLE IF NOT EXISTS stock_sector_stats (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id     TEXT NOT NULL,
  symbol       TEXT NOT NULL,
  bucket_start INTEGER NOT NULL,
  posts        INTEGER NOT NULL DEFAULT 0,
  replies      INTEGER NOT NULL DEFAULT 0,
  info         REAL NOT NULL DEFAULT 0,
  delta        REAL NOT NULL DEFAULT 0,
  price        REAL NOT NULL,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (guild_id, symbol, bucket_start)
);
CREATE INDEX IF NOT EXISTS idx_stock_sector_stats ON stock_sector_stats(guild_id, symbol, bucket_start DESC);
