-- v13：签到奖励（首次签到奖励 + 活动签到奖励）
-- 一次性升级脚本：仅新增列 + 回填，不删除/重命名旧字段。请勿重复执行 ALTER。
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v13-checkin-rewards.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v13-checkin-rewards.sql

-- 配置：首次签到奖励 / 活动签到奖励 / 活动名称 / 活动祝福文案 / 活动起止时间（UTC 毫秒）
ALTER TABLE seniority_config ADD COLUMN first_checkin_reward INTEGER NOT NULL DEFAULT 0;
ALTER TABLE seniority_config ADD COLUMN activity_checkin_reward INTEGER NOT NULL DEFAULT 0;
ALTER TABLE seniority_config ADD COLUMN activity_name TEXT NOT NULL DEFAULT '';
ALTER TABLE seniority_config ADD COLUMN activity_blessing TEXT NOT NULL DEFAULT '';
ALTER TABLE seniority_config ADD COLUMN activity_start INTEGER;
ALTER TABLE seniority_config ADD COLUMN activity_end INTEGER;

-- 账户：首次签到资格是否已消费（1=已处理，老用户不再补领）
ALTER TABLE seniority_accounts ADD COLUMN first_checkin_claimed INTEGER NOT NULL DEFAULT 0;

-- 回填：已有成功签到记录的用户标记为已处理，避免老用户重新领取首次奖励
UPDATE seniority_accounts
SET first_checkin_claimed = 1
WHERE user_id IN (SELECT user_id FROM seniority_checkin);
