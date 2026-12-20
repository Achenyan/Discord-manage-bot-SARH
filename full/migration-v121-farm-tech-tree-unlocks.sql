CREATE TABLE IF NOT EXISTS farm_tech_tree_unlocks (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  crop_key TEXT NOT NULL,
  node_id TEXT NOT NULL,
  unlocked_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id, crop_key, node_id)
);
