-- v94：FS农场离线模式
-- offline_started_at 为毫秒时间戳；仅在 offline_mode=1 时有效。
ALTER TABLE farm_players ADD COLUMN offline_mode INTEGER NOT NULL DEFAULT 0;
ALTER TABLE farm_players ADD COLUMN offline_started_at INTEGER;

CREATE TABLE IF NOT EXISTS farm_offline_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL,
  periods INTEGER NOT NULL,
  reward_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_farm_offline_sessions_user ON farm_offline_sessions (guild_id, user_id, id DESC);
