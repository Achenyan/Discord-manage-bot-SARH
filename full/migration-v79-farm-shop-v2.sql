-- 农场商店改版：类别改为 SEED(种子) / FARM_RECYCLE(果实回收) / FARM_TOOL(农具，下一轮开放)
-- 种子商品：对应可长成的作物 + 可编辑的符号表情
ALTER TABLE seniority_shop_items ADD COLUMN seed_crop_id INTEGER NOT NULL DEFAULT 0;
ALTER TABLE seniority_shop_items ADD COLUMN seed_emoji TEXT NOT NULL DEFAULT '';

-- 果实回收：商品消耗的果实清单（可多种果实同时收，参考股票商店的 stock_shop_costs）
CREATE TABLE IF NOT EXISTS farm_shop_costs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  item_id INTEGER NOT NULL,
  crop_id INTEGER NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_farm_shop_costs_item ON farm_shop_costs(guild_id, item_id);

-- 玩家种子库存（crop_id = 对应作物；播种时消耗 1 粒）
CREATE TABLE IF NOT EXISTS farm_seeds (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  crop_id INTEGER NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id, crop_id)
);
