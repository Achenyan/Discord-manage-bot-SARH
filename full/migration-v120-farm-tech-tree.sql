CREATE TABLE IF NOT EXISTS farm_tech_tree_layouts (
  guild_id TEXT NOT NULL,
  crop_key TEXT NOT NULL,
  nodes_json TEXT NOT NULL DEFAULT '[]',
  revision INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, crop_key)
);
