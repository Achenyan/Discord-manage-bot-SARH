-- v20：历史获取的身份组回填进荣誉柜（兼容升级前通过抽奖/商店/活动获得的身份组）
-- 一次性数据迁移：从 seniority_grants 汇总仍在生效的授予记录，按 用户+身份组 合并。
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v20-wardrobe-backfill.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v20-wardrobe-backfill.sql

INSERT INTO seniority_wardrobe (guild_id, user_id, role_id, item_name, source, duration_minutes, expires_at, status)
SELECT
  guild_id,
  user_id,
  role_id,
  '',
  'LEGACY',
  CASE WHEN MAX(CASE WHEN duration_minutes IS NULL THEN 1 ELSE 0 END) = 1 THEN NULL ELSE SUM(duration_minutes) END,
  CASE WHEN MAX(CASE WHEN expires_at IS NULL THEN 1 ELSE 0 END) = 1 THEN NULL ELSE MAX(expires_at) END,
  'OWNED'
FROM seniority_grants
WHERE status = 'ACTIVE'
  AND (expires_at IS NULL OR expires_at > datetime('now'))
GROUP BY guild_id, user_id, role_id;
