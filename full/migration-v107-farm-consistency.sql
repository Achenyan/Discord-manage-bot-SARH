-- v107：农场并发一致性、天气事件幂等与供销社原子成交标识
-- 不修复、不重写任何历史玩家数据；现有行按默认值继续参与新的条件更新。
ALTER TABLE farm_plots ADD COLUMN state_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE farm_plots ADD COLUMN last_weather_event_id INTEGER NOT NULL DEFAULT 0;

ALTER TABLE seniority_redemptions ADD COLUMN operation_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_seniority_redemptions_opkey
  ON seniority_redemptions(operation_key) WHERE operation_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS farm_weather_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  event_key TEXT NOT NULL,
  weather TEXT NOT NULL,
  switch_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING',
  attempts INTEGER NOT NULL DEFAULT 0,
  affected_count INTEGER NOT NULL DEFAULT 0,
  plot_ids TEXT NOT NULL DEFAULT '[]',
  last_error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT,
  UNIQUE(guild_id, event_key)
);
CREATE INDEX IF NOT EXISTS idx_farm_weather_events_status
  ON farm_weather_events(guild_id, status, id);
