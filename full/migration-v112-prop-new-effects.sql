-- v112：烂番茄随机次数道具效果溯源（唯一生效且可被后续道具覆盖）与冰西瓜独立禁言累计
CREATE TABLE IF NOT EXISTS rotten_tomato_targets (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  effect_type TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);

CREATE TABLE IF NOT EXISTS ice_watermelon_targets (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);
