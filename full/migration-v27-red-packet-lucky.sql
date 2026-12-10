-- v27：红包手气王配置（限时身份组，单位分钟；0=不启用手气王）
-- 一次性升级脚本：新增列。请勿重复执行 ALTER。
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v27-red-packet-lucky.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v27-red-packet-lucky.sql

ALTER TABLE seniority_config ADD COLUMN red_packet_lucky_role_id TEXT NOT NULL DEFAULT '';
ALTER TABLE seniority_config ADD COLUMN red_packet_lucky_duration_minutes INTEGER NOT NULL DEFAULT 0;
