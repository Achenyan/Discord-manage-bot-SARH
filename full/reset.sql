-- 清空并重建数据库（破坏性操作，会删除全部业务数据）
-- 用法：npm run db:reset / npm run db:reset:local
--   该脚本先执行本文件（DROP 全部表），再执行 schema.sql（重建结构）。
-- 无外键约束，DROP 顺序不敏感。

DROP TABLE IF EXISTS appeal_votes;
DROP TABLE IF EXISTS appeals;
DROP TABLE IF EXISTS appeal_role_grants;
DROP TABLE IF EXISTS punishment_items;
DROP TABLE IF EXISTS punishments;
DROP TABLE IF EXISTS audit_log;
DROP TABLE IF EXISTS users;
DROP TABLE IF EXISTS moderators;
DROP TABLE IF EXISTS bot_config;
DROP TABLE IF EXISTS farm_vat_income;
DROP TABLE IF EXISTS farm_vat_config;
DROP TABLE IF EXISTS wine_reverse_targets;
DROP TABLE IF EXISTS wine_truncate_targets;
