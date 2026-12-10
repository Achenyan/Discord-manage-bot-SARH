-- v25：资历板块按管理员逐人授权（勾选框权限，未勾选即无权限）
-- 一次性升级脚本：新建表。可重复执行（IF NOT EXISTS）。
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v25-seniority-perms.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v25-seniority-perms.sql

CREATE TABLE IF NOT EXISTS seniority_moderator_perms (
  guild_id   TEXT NOT NULL,
  discord_id TEXT NOT NULL,
  perms      TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, discord_id)
);
