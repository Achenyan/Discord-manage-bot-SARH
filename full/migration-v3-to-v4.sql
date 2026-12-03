-- v3 → v4 迁移：punishment_items 增加 UNROLE 身份组操作字段
-- 适用：已有 v3 数据的线上/本地库（全新的库直接用 schema.sql 即可，已含这两列）
-- 用法：
--   线上：wrangler d1 execute discord-manage-db --remote --file=migration-v3-to-v4.sql
--   本地：wrangler d1 execute discord-manage-db --local  --file=migration-v3-to-v4.sql
ALTER TABLE punishment_items ADD COLUMN role_id TEXT;
ALTER TABLE punishment_items ADD COLUMN grant_role_id TEXT;
