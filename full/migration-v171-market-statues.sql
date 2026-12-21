-- v171：农贸市场允许金巨大化雕像/极巨化雕像两类新物品（按雕像作物key独立交易）；重建 listings 去掉 item_kind 固定枚举限制，保留现有挂单数据与索引
CREATE TABLE IF NOT EXISTS farm_market_listings_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  seller_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('seniority','barter')),
  item_kind TEXT NOT NULL,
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

INSERT INTO farm_market_listings_new
  (id,guild_id,seller_id,mode,item_kind,item_ref,item_quality,item_name,item_icon,quantity,remaining_quantity,unit_price,want_kind,want_ref,want_quality,want_name,want_icon,want_quantity,status,listing_fee,created_at,expires_at,updated_at)
SELECT id,guild_id,seller_id,mode,item_kind,item_ref,item_quality,item_name,item_icon,quantity,remaining_quantity,unit_price,want_kind,want_ref,want_quality,want_name,want_icon,want_quantity,status,listing_fee,created_at,expires_at,updated_at
FROM farm_market_listings;

DROP TABLE farm_market_listings;
ALTER TABLE farm_market_listings_new RENAME TO farm_market_listings;
CREATE INDEX IF NOT EXISTS idx_farm_market_active ON farm_market_listings(guild_id, status, mode, expires_at);
CREATE INDEX IF NOT EXISTS idx_farm_market_seller ON farm_market_listings(guild_id, seller_id, status, id);
