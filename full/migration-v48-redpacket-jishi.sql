-- v48：红包塞鸡屎（1 斤鸡屎 + 限时身份组，随机给一位领取者，该人不得资历）
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v48-redpacket-jishi.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v48-redpacket-jishi.sql

ALTER TABLE seniority_red_packets ADD COLUMN has_jishi INTEGER NOT NULL DEFAULT 0;
ALTER TABLE seniority_red_packets ADD COLUMN jishi_taken_by TEXT;

ALTER TABLE seniority_config ADD COLUMN rp_jishi_role_id TEXT NOT NULL DEFAULT '';
ALTER TABLE seniority_config ADD COLUMN rp_jishi_duration_minutes INTEGER NOT NULL DEFAULT 0;
