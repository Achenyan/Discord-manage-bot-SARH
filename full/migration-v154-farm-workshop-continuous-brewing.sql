-- v154：一键酿酒新增「持续酿酒」会话/雇工固定配方链（acy先应用；schema115→117张表：新增2表+jobs新增1列）
CREATE TABLE IF NOT EXISTS farm_workshop_continuous_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  station_key TEXT NOT NULL DEFAULT 'brew_barrel',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  stopped_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_farm_workshop_continuous_active_user
  ON farm_workshop_continuous_sessions(guild_id, user_id) WHERE status = 'active';
CREATE TABLE IF NOT EXISTS farm_workshop_continuous_chains (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  slot_no INTEGER NOT NULL,
  recipe_id INTEGER NOT NULL,
  current_job_id INTEGER,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(session_id, slot_no)
);
CREATE INDEX IF NOT EXISTS idx_farm_workshop_continuous_chains_session ON farm_workshop_continuous_chains(session_id, status);
ALTER TABLE farm_workshop_jobs ADD COLUMN continuous_chain_id INTEGER;
CREATE INDEX IF NOT EXISTS idx_farm_workshop_jobs_continuous_chain ON farm_workshop_jobs(continuous_chain_id, id);
