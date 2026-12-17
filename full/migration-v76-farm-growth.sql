-- FS农场 · 植物生长与采收机制
-- 作物新增：按顺序生长到下一阶段所需分钟（幼苗→生长期、生长期→花期、花期→结果期）与结果期采收基础数量

ALTER TABLE farm_crops ADD COLUMN grow_seedling_minutes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE farm_crops ADD COLUMN grow_growing_minutes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE farm_crops ADD COLUMN grow_flowering_minutes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE farm_crops ADD COLUMN harvest_amount INTEGER NOT NULL DEFAULT 1;

-- 每个玩家每块地（slot 0..11，对应地图 4 列 × 3 行的 12 个窝型槽）的种植记录
CREATE TABLE IF NOT EXISTS farm_plots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  slot INTEGER NOT NULL,
  crop_id INTEGER NOT NULL,
  planted_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (guild_id, user_id, slot)
);
CREATE INDEX IF NOT EXISTS idx_farm_plots_user ON farm_plots(guild_id, user_id);

-- 玩家已收获的作物库存
CREATE TABLE IF NOT EXISTS farm_inventory (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  crop_id INTEGER NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id, crop_id)
);
