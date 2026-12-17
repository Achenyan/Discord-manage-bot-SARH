-- VIP 卡：股票商店新增商品类型（手续费减免百分点 / 积累税减免百分点 / 做空名义额上限增加 / 有效期小时 / 可用次数）
ALTER TABLE stock_shop_items ADD COLUMN vip_fee_cut REAL NOT NULL DEFAULT 0;
ALTER TABLE stock_shop_items ADD COLUMN vip_tax_cut REAL NOT NULL DEFAULT 0;
ALTER TABLE stock_shop_items ADD COLUMN vip_short_cap_add REAL NOT NULL DEFAULT 0;
ALTER TABLE stock_shop_items ADD COLUMN vip_duration_hours REAL NOT NULL DEFAULT 0;
ALTER TABLE stock_shop_items ADD COLUMN vip_max_uses INTEGER NOT NULL DEFAULT 0;

-- 玩家已购买、正在生效的 VIP 卡
CREATE TABLE IF NOT EXISTS stock_vip_cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  item_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  fee_cut REAL NOT NULL DEFAULT 0,
  tax_cut REAL NOT NULL DEFAULT 0,
  short_cap_add REAL NOT NULL DEFAULT 0,
  expires_at TEXT,
  uses_left INTEGER,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_stock_vip_cards_user ON stock_vip_cards(guild_id, user_id, status);
