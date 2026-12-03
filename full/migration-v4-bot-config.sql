-- v4 追加：Bot 身份组配置表（管理/版主/移除身份组/违例者）
-- 幂等，可安全重复执行
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v4-bot-config.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v4-bot-config.sql
CREATE TABLE IF NOT EXISTS bot_config (
  key        TEXT PRIMARY KEY,
  value      TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
