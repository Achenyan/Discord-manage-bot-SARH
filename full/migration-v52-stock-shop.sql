-- v52：股票商店（用股票份额兑换奖励身份组 / 鸡屎）
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v52-stock-shop.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v52-stock-shop.sql

CREATE TABLE IF NOT EXISTS stock_shop_items (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id           TEXT NOT NULL,
  name               TEXT NOT NULL,
  item_type          TEXT NOT NULL DEFAULT 'ROLE',
  role_id            TEXT NOT NULL DEFAULT '',
  duration_minutes   INTEGER,
  jishi_amount       REAL NOT NULL DEFAULT 0,
  per_user_limit     INTEGER,
  limit_reset_hours  INTEGER NOT NULL DEFAULT 0,
  stock              INTEGER,
  announce           INTEGER NOT NULL DEFAULT 1,
  enabled            INTEGER NOT NULL DEFAULT 1,
  sort_order         INTEGER NOT NULL DEFAULT 0,
  created_at         TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS stock_shop_costs (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  item_id  INTEGER NOT NULL,
  symbol   TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_stock_shop_costs_item ON stock_shop_costs (item_id);

CREATE TABLE IF NOT EXISTS stock_shop_purchases (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id    TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  item_id     INTEGER NOT NULL,
  cost_detail TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'DONE',
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_stock_shop_purchases_user ON stock_shop_purchases (guild_id, user_id, item_id);
