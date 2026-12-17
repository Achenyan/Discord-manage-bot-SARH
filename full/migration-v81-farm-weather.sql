-- FS农场 · 天气系统
-- 地块天气状态：晴天永久提速事件（JSON 数组，每次 ×1.5，可累计）、天气收成倍率、暴雨减收是否已生效、暴雨摧毁标记、大粪雨强制结果期
ALTER TABLE farm_plots ADD COLUMN weather_sun_events TEXT NOT NULL DEFAULT '[]';
ALTER TABLE farm_plots ADD COLUMN weather_harvest_mult REAL NOT NULL DEFAULT 1;
ALTER TABLE farm_plots ADD COLUMN weather_storm_hit INTEGER NOT NULL DEFAULT 0;
ALTER TABLE farm_plots ADD COLUMN weather_destroyed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE farm_plots ADD COLUMN force_fruiting INTEGER NOT NULL DEFAULT 0;

-- 天气配置：轮换时间（分钟）与五种天气权重（权重 JSON）
CREATE TABLE IF NOT EXISTS farm_weather_config (
  guild_id TEXT PRIMARY KEY,
  rotation_minutes INTEGER NOT NULL DEFAULT 60,
  weights TEXT NOT NULL DEFAULT '{"sunny":20,"cloudy":20,"light_rain":20,"storm":20,"manure_rain":20}',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 天气状态：当前天气 + 下次切换时间（epoch 毫秒）
CREATE TABLE IF NOT EXISTS farm_weather_state (
  guild_id TEXT PRIMARY KEY,
  current_weather TEXT NOT NULL DEFAULT 'cloudy',
  next_switch_at INTEGER NOT NULL DEFAULT 0,
  last_switch_at INTEGER,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
