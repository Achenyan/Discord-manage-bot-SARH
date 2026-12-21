-- v137：生产制品增值税（独立日/周梯度与独立累计）；初始梯度复制当时农税配置，历史成交不追溯、不计入初始累计。
CREATE TABLE IF NOT EXISTS farm_vat_config (
  guild_id TEXT PRIMARY KEY,
  config_json TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS farm_vat_income (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  operation_key TEXT NOT NULL DEFAULT '',
  gross_income INTEGER NOT NULL DEFAULT 0,
  tax INTEGER NOT NULL DEFAULT 0,
  net_income INTEGER NOT NULL DEFAULT 0,
  rate INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT OR IGNORE INTO farm_vat_config (guild_id, config_json, updated_at)
SELECT guild_id, config_json, datetime('now') FROM farm_tax_config;
