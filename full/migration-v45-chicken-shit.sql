-- v45：新货币「鸡屎」（单位：斤）
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v45-chicken-shit.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v45-chicken-shit.sql

CREATE TABLE IF NOT EXISTS chicken_shit (
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  amount     REAL NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_chicken_shit_amount ON chicken_shit (guild_id, amount DESC);
