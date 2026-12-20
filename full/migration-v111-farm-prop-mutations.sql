-- v111：道具化果实（可变道具作物白名单 + 地块/巨大化变异快照）
CREATE TABLE IF NOT EXISTS farm_prop_crop_config (
  guild_id TEXT NOT NULL,
  crop_id INTEGER NOT NULL,
  prop_id INTEGER NOT NULL,
  mutation_pct REAL NOT NULL DEFAULT 0,
  trigger_type TEXT NOT NULL DEFAULT '',
  trigger_value TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, crop_id)
);

ALTER TABLE farm_plots ADD COLUMN mutation_prop_id INTEGER NOT NULL DEFAULT 0;
ALTER TABLE farm_plots ADD COLUMN mutation_quantity INTEGER NOT NULL DEFAULT 0;
ALTER TABLE farm_plots ADD COLUMN mutation_rolled INTEGER NOT NULL DEFAULT 0;

ALTER TABLE farm_giants ADD COLUMN mutation_prop_id INTEGER NOT NULL DEFAULT 0;
ALTER TABLE farm_giants ADD COLUMN mutation_quantity INTEGER NOT NULL DEFAULT 0;
