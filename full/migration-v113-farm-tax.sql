-- v113：FS农场农税（仅粮食回收产生的资历收益，按日/周累计档位征税）
CREATE TABLE IF NOT EXISTS farm_tax_config (
  guild_id TEXT PRIMARY KEY,
  config_json TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS farm_tax_income (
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

CREATE INDEX IF NOT EXISTS idx_farm_tax_income_user_time ON farm_tax_income(guild_id, user_id, created_at);
