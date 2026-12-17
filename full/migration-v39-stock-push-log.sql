-- v39：板块推送明细（热度机器人每次推送的原始数据与处理结果，便于排查归类/跳过）
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v39-stock-push-log.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v39-stock-push-log.sql

CREATE TABLE IF NOT EXISTS stock_push_log (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id     TEXT    NOT NULL,
  bucket_start INTEGER NOT NULL,
  at           INTEGER NOT NULL,
  received     INTEGER NOT NULL DEFAULT 0,
  applied      INTEGER NOT NULL DEFAULT 0,
  skipped      INTEGER NOT NULL DEFAULT 0,
  liquidated   INTEGER NOT NULL DEFAULT 0,
  detail       TEXT    NOT NULL DEFAULT '[]',
  created_at   TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_stock_push_log ON stock_push_log (guild_id, id DESC);
