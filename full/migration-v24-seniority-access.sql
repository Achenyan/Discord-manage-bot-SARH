-- v24：资历板块可访问权限（owner 可授权管理员查看）
-- 一次性升级脚本：新增列。请勿重复执行 ALTER。
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v24-seniority-access.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v24-seniority-access.sql

ALTER TABLE seniority_config ADD COLUMN seniority_access TEXT NOT NULL DEFAULT 'OWNER';
