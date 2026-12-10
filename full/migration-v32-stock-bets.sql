-- v32：股票观望（下注做空者）+ 观望设置
-- 一次性升级脚本。新增列请勿重复执行 ALTER；建表可重复。
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v32-stock-bets.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v32-stock-bets.sql

ALTER TABLE stock_config ADD COLUMN bet_settle_moves INTEGER NOT NULL DEFAULT 3;
ALTER TABLE stock_config ADD COLUMN bet_payout_multiplier INTEGER NOT NULL DEFAULT 2;
ALTER TABLE stock_config ADD COLUMN bet_min INTEGER NOT NULL DEFAULT 10;
ALTER TABLE stock_config ADD COLUMN bet_max INTEGER NOT NULL DEFAULT 1000;

CREATE TABLE IF NOT EXISTS stock_bets (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id    TEXT NOT NULL,
  bettor_id   TEXT NOT NULL,
  target_id   TEXT NOT NULL,
  amount      INTEGER NOT NULL,
  created_seq INTEGER NOT NULL,
  settle_seq  INTEGER NOT NULL,
  status      TEXT NOT NULL DEFAULT 'OPEN',
  payout      INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  settled_at  TEXT
);
CREATE INDEX IF NOT EXISTS idx_stock_bets_target ON stock_bets(guild_id, target_id, status);
CREATE INDEX IF NOT EXISTS idx_stock_bets_bettor ON stock_bets(guild_id, bettor_id, status);
