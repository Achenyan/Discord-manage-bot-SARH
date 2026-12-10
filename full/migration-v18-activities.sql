-- v18：资历限时活动（模式：比比谁更黑）
-- 一次性升级脚本：新建活动表与参与统计表 + 索引。可安全重复执行（IF NOT EXISTS）。
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v18-activities.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v18-activities.sql

CREATE TABLE IF NOT EXISTS seniority_activities (
  id                      INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id                TEXT NOT NULL,
  mode                    TEXT NOT NULL DEFAULT 'BLACKEST',
  title                   TEXT NOT NULL DEFAULT '',
  target_role_id          TEXT NOT NULL,
  reward_role_id          TEXT NOT NULL,
  reward_duration_minutes INTEGER,
  start_at                INTEGER NOT NULL,
  end_at                  INTEGER NOT NULL,
  status                  TEXT NOT NULL DEFAULT 'ACTIVE',
  winner_user_id          TEXT,
  winner_minutes          INTEGER,
  settled_at              TEXT,
  created_at              TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_activities_due ON seniority_activities(status, end_at);

CREATE TABLE IF NOT EXISTS seniority_activity_entries (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id      TEXT NOT NULL,
  activity_id   INTEGER NOT NULL,
  user_id       TEXT NOT NULL,
  total_minutes INTEGER NOT NULL DEFAULT 0,
  updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (activity_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_activity_entries ON seniority_activity_entries(activity_id, total_minutes DESC);
