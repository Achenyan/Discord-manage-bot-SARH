-- v100：极巨化九宫格，复用 farm_giants（is_gigantamax=1），新增一次判定记录与独立雕像仓库
ALTER TABLE farm_giants ADD COLUMN is_gigantamax INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS farm_gigantamax_rolls (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  block_key TEXT NOT NULL,
  crop_id INTEGER NOT NULL,
  plot_ids TEXT NOT NULL,
  center_slot INTEGER NOT NULL,
  success INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id, block_key)
);

CREATE TABLE IF NOT EXISTS farm_gigantamax_statues (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  statue_key TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id, statue_key)
);
