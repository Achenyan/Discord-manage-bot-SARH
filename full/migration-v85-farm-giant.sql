-- FS农场 · 巨大化作物
-- 相邻 2×2 四格种同一种作物；四格中任意一格达到结果期时按概率判定是否巨大化
-- 概率后台可配置（0-100，默认 5%；0=关闭）
ALTER TABLE farm_plots ADD COLUMN giant_id INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS farm_giants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  crop_id INTEGER NOT NULL,
  trigger_slot INTEGER NOT NULL,
  base_amount INTEGER NOT NULL,
  block_key TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 每块地组合（2×2）在本次播种组合下，已经判定过概率的格子 bit 记录；四格任一达到结果期时最多判定一次
CREATE TABLE IF NOT EXISTS farm_giant_rolls (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  block_key TEXT NOT NULL,
  crop_id INTEGER NOT NULL,
  plot_ids TEXT NOT NULL,
  rolled_mask INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id, block_key)
);

-- 后台巨大化概率配置（百分比，默认 5）
CREATE TABLE IF NOT EXISTS farm_giant_config (
  guild_id TEXT PRIMARY KEY,
  probability_pct REAL NOT NULL DEFAULT 5,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
