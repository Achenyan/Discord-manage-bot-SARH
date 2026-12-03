-- v5：拔除身份组定时恢复所需字段
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v5-unrole-restore.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v5-unrole-restore.sql
-- 注：一次性执行；已存在列再次执行会报 duplicate column，可忽略。
ALTER TABLE punishment_items ADD COLUMN restore_roles TEXT;
ALTER TABLE punishment_items ADD COLUMN added_role TEXT;
ALTER TABLE punishment_items ADD COLUMN restored_at TEXT;
