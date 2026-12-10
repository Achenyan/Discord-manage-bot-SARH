-- v16：商店新增「延迟收益卡」类别 + 收益卡台账
-- 一次性升级脚本：新增列 + 新表 + 索引。请勿重复执行 ALTER。
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v16-income-cards.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v16-income-cards.sql

ALTER TABLE seniority_shop_items ADD COLUMN item_type TEXT NOT NULL DEFAULT 'ROLE';
ALTER TABLE seniority_shop_items ADD COLUMN daily_income INTEGER NOT NULL DEFAULT 0;
ALTER TABLE seniority_shop_items ADD COLUMN settle_text TEXT NOT NULL DEFAULT '';
ALTER TABLE seniority_shop_items ADD COLUMN card_days INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS seniority_income_cards (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id          TEXT NOT NULL,
  user_id           TEXT NOT NULL,
  item_id           INTEGER NOT NULL,
  item_name         TEXT NOT NULL,
  daily_income      INTEGER NOT NULL,
  settle_text       TEXT NOT NULL DEFAULT '',
  start_date        TEXT NOT NULL,
  end_date          TEXT,
  last_settled_date TEXT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'ACTIVE',
  created_at        TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_income_cards_user ON seniority_income_cards(guild_id, user_id, status, id);
