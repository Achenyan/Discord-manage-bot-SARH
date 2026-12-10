-- v15：/公示 公告文案（奖池/商店活动通知）
-- 一次性升级脚本：新增列。参照 v12~v14 写法；重复执行报 duplicate column 由部署脚本忽略。
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v15-notice-announcement.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v15-notice-announcement.sql

ALTER TABLE seniority_config
ADD COLUMN notice_announcement TEXT NOT NULL DEFAULT '';
