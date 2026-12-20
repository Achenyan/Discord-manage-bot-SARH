-- v122：农场作坊（工作站、配方、玩家解锁/雇工、加工任务、专用产物库存、配方发现）
CREATE TABLE IF NOT EXISTS farm_workshop_settings (
  guild_id TEXT PRIMARY KEY,
  worker_hire_cost_seniority INTEGER NOT NULL DEFAULT 500,
  worker_max INTEGER NOT NULL DEFAULT 5,
  worker_default INTEGER NOT NULL DEFAULT 1,
  unknown_food_duration_minutes INTEGER NOT NULL DEFAULT 10,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS farm_workshop_workstations (
  guild_id TEXT NOT NULL,
  station_key TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  icon TEXT NOT NULL DEFAULT '',
  unlock_cost_seniority INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, station_key)
);

CREATE TABLE IF NOT EXISTS farm_workshop_recipes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  recipe_key TEXT NOT NULL,
  station_key TEXT NOT NULL,
  name TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL DEFAULT 10,
  ingredients_json TEXT NOT NULL DEFAULT '[]',
  outputs_json TEXT NOT NULL DEFAULT '[]',
  enabled INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_farm_workshop_recipes_key ON farm_workshop_recipes(guild_id, recipe_key);

CREATE TABLE IF NOT EXISTS farm_workshop_unlocks (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  station_key TEXT NOT NULL,
  unlocked_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id, station_key)
);

CREATE TABLE IF NOT EXISTS farm_workshop_players (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  worker_count INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);

CREATE TABLE IF NOT EXISTS farm_workshop_inventory (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  product_key TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id, product_key)
);

CREATE TABLE IF NOT EXISTS farm_workshop_discoveries (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  recipe_id INTEGER NOT NULL,
  discovered_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id, recipe_id)
);

CREATE TABLE IF NOT EXISTS farm_workshop_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  station_key TEXT NOT NULL,
  recipe_id INTEGER,
  result_product_key TEXT NOT NULL,
  result_quantity INTEGER NOT NULL DEFAULT 1,
  inputs_json TEXT NOT NULL DEFAULT '[]',
  duration_minutes INTEGER NOT NULL DEFAULT 10,
  started_at INTEGER NOT NULL,
  finish_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'running',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_farm_workshop_jobs_active ON farm_workshop_jobs(guild_id, user_id, status, finish_at);
