-- v7：申诉资格身份组授予记录表
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v7-appeal-role.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v7-appeal-role.sql
CREATE TABLE IF NOT EXISTS appeal_role_grants (
  user_id    TEXT PRIMARY KEY,
  granted_at TEXT NOT NULL DEFAULT (datetime('now'))
);
