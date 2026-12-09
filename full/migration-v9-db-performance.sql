-- v9（性能）：为状态筛选与定时任务补充索引
-- 线上（需用户确认后执行）：wrangler d1 execute discord-manage-db --remote --file=migration-v9-db-performance.sql
-- 本地：wrangler d1 execute discord-manage-db --local --file=migration-v9-db-performance.sql
CREATE INDEX IF NOT EXISTS idx_punishments_status ON punishments(status);
CREATE INDEX IF NOT EXISTS idx_punishments_status_expires ON punishments(status, expires_at);
