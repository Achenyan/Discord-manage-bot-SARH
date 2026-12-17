-- v53：鸡屎流水（/我的资产 要展示最近明细）
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v53-chicken-shit-ledger.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v53-chicken-shit-ledger.sql

CREATE TABLE IF NOT EXISTS chicken_shit_ledger (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id      TEXT NOT NULL,
  user_id       TEXT NOT NULL,
  delta         REAL NOT NULL,
  balance_after REAL NOT NULL,
  reason        TEXT NOT NULL DEFAULT '',
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_chicken_shit_ledger_user ON chicken_shit_ledger (guild_id, user_id, id DESC);
