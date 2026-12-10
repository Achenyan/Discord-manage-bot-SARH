-- v22：资历任务（日榜前 N 名 → 帖子作者得资历）
-- 一次性升级脚本：新建表 + 索引。可重复执行（IF NOT EXISTS）。
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v22-tasks.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v22-tasks.sql

CREATE TABLE IF NOT EXISTS seniority_tasks (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  kind       TEXT NOT NULL DEFAULT 'DAILY_TOP',
  title      TEXT NOT NULL DEFAULT '',
  top_n      INTEGER NOT NULL DEFAULT 3,
  reward     INTEGER NOT NULL DEFAULT 10,
  enabled    INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_tasks_guild ON seniority_tasks(guild_id, enabled);

-- 发奖记录（(task,user,day) 唯一 => 每人每任务每天最多一次）
CREATE TABLE IF NOT EXISTS seniority_task_awards (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  task_id    INTEGER NOT NULL,
  user_id    TEXT NOT NULL,
  day        TEXT NOT NULL,
  rank       INTEGER,
  thread_id  TEXT,
  reward     INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (task_id, user_id, day)
);
CREATE INDEX IF NOT EXISTS idx_task_awards_day ON seniority_task_awards(guild_id, day);

-- 推送批次（审计用，不阻断重复推送）
CREATE TABLE IF NOT EXISTS seniority_task_batches (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  day        TEXT NOT NULL,
  period     TEXT NOT NULL DEFAULT 'day',
  count      INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_task_batches_day ON seniority_task_batches(guild_id, day);
