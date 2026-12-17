-- FS农场 基础：玩家土地认领

CREATE TABLE IF NOT EXISTS farm_players (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  land TEXT NOT NULL DEFAULT '',
  claimed_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);
