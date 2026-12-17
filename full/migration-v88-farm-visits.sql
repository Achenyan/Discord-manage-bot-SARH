-- FS农场 · 多人交互：拜访土地
CREATE TABLE IF NOT EXISTS farm_visits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  visitor_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  remaining INTEGER NOT NULL DEFAULT 4,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_farm_visits_visitor ON farm_visits (guild_id, visitor_id, id DESC);

-- 拜访冷却配置（分钟；0=不启用冷却），默认 60 分钟；按访客全局冷却
CREATE TABLE IF NOT EXISTS farm_visit_config (
  guild_id TEXT PRIMARY KEY,
  cooldown_minutes INTEGER NOT NULL DEFAULT 60,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
