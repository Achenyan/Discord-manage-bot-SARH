-- v170：农贸市场（玩家挂单/资历购买可部分/以物换物整单；24h过期退回托管物；上架/成交手续费另走资历流水）
CREATE TABLE IF NOT EXISTS farm_market_listings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  seller_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('seniority','barter')),
  item_kind TEXT NOT NULL CHECK (item_kind IN ('harvest','workshop','food','prop','tool')),
  item_ref TEXT NOT NULL,
  item_quality TEXT NOT NULL DEFAULT '',
  item_name TEXT NOT NULL,
  item_icon TEXT NOT NULL DEFAULT '',
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  remaining_quantity INTEGER NOT NULL CHECK (remaining_quantity >= 0),
  unit_price INTEGER NOT NULL DEFAULT 0,
  want_kind TEXT NOT NULL DEFAULT '',
  want_ref TEXT NOT NULL DEFAULT '',
  want_quality TEXT NOT NULL DEFAULT '',
  want_name TEXT NOT NULL DEFAULT '',
  want_icon TEXT NOT NULL DEFAULT '',
  want_quantity INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','sold','cancelled','expired')),
  listing_fee INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at INTEGER NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_farm_market_active ON farm_market_listings(guild_id, status, mode, expires_at);
CREATE INDEX IF NOT EXISTS idx_farm_market_seller ON farm_market_listings(guild_id, seller_id, status, id);
