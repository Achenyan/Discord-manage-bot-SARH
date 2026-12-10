-- v23：热度推送记录（手动推送需人工确认后才结算）
-- 一次性升级脚本：新建表 + 索引。可重复执行（IF NOT EXISTS）。
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v23-heat-pushes.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v23-heat-pushes.sql

CREATE TABLE IF NOT EXISTS seniority_heat_pushes (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id     TEXT NOT NULL,
  day          TEXT NOT NULL,
  period       TEXT NOT NULL DEFAULT 'day',
  manual       INTEGER NOT NULL DEFAULT 0,
  requested_by TEXT NOT NULL DEFAULT '',
  entries      TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'PENDING',
  awarded      INTEGER NOT NULL DEFAULT 0,
  decided_by   TEXT NOT NULL DEFAULT '',
  decided_at   TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_heat_pushes_status ON seniority_heat_pushes(guild_id, status, id DESC);
