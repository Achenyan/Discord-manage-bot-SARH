CREATE TABLE IF NOT EXISTS farm_steal_ticket_state (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  tickets INTEGER NOT NULL DEFAULT 0,
  harvest_progress INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);
ALTER TABLE farm_visits ADD COLUMN used_steal_ticket INTEGER NOT NULL DEFAULT 0;
