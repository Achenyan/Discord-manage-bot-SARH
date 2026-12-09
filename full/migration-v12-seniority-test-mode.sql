-- v12：资历系统「测试模式」开关（默认关闭）
-- 用于控制是否允许 owner 向全部已登记的管理/所有者批量发放测试资历。
-- 按项目现有版本迁移方式执行一次，不要重复执行 ALTER TABLE。
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v12-seniority-test-mode.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v12-seniority-test-mode.sql

ALTER TABLE seniority_config
ADD COLUMN test_mode INTEGER NOT NULL DEFAULT 0;
