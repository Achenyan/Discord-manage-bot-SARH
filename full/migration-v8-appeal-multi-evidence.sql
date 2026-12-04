-- v8：申诉支持多张附件（evidence_urls 存 JSON 数组）
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v8-appeal-multi-evidence.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v8-appeal-multi-evidence.sql
ALTER TABLE appeals ADD COLUMN evidence_urls TEXT;
