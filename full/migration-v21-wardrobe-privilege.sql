-- v21：荣誉柜特权（特权身份组 + 可自由穿脱的指定身份组）
-- 一次性升级脚本：新增列。请勿重复执行 ALTER。
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v21-wardrobe-privilege.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v21-wardrobe-privilege.sql

ALTER TABLE seniority_config ADD COLUMN wardrobe_priv_role_id TEXT NOT NULL DEFAULT '';
ALTER TABLE seniority_config ADD COLUMN wardrobe_free_role_ids TEXT NOT NULL DEFAULT '';
