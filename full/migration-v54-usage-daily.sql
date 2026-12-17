-- v54：用量自检（按天累计 D1 读写行数）
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v54-usage-daily.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v54-usage-daily.sql

CREATE TABLE IF NOT EXISTS usage_daily (
  guild_id      TEXT NOT NULL,
  day           TEXT NOT NULL,
  rows_read     INTEGER NOT NULL DEFAULT 0,
  rows_written  INTEGER NOT NULL DEFAULT 0,
  queries       INTEGER NOT NULL DEFAULT 0,
  updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, day)
);
