-- v11：抽奖奖品身份组允许为空（留空 = 未中奖，不发放身份组）
-- 说明：SQLite/D1 不能直接去掉列的 NOT NULL，需重建表。本脚本为「一次性」升级脚本：
--   创建可空临时表 → 完整复制数据（空字符串统一转 NULL）→ 删除旧表 → 重命名。
--   保留 id / name / role_id / weight / duration_minutes / announce / enabled / created_at 全部字段与原值。
-- 执行前请先备份 D1（Cloudflare Time Travel / 导出）。
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v11-lottery-blank-prize.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v11-lottery-blank-prize.sql

CREATE TABLE seniority_lottery_prizes_new (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id         TEXT NOT NULL,
  name             TEXT NOT NULL,
  role_id          TEXT,
  weight           INTEGER NOT NULL DEFAULT 1,
  duration_minutes INTEGER,
  announce         INTEGER NOT NULL DEFAULT 0,
  enabled          INTEGER NOT NULL DEFAULT 1,
  created_at       TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO seniority_lottery_prizes_new (id, guild_id, name, role_id, weight, duration_minutes, announce, enabled, created_at)
SELECT id, guild_id, name, NULLIF(TRIM(role_id), ''), weight, duration_minutes, announce, enabled, created_at
FROM seniority_lottery_prizes;

DROP TABLE seniority_lottery_prizes;

ALTER TABLE seniority_lottery_prizes_new RENAME TO seniority_lottery_prizes;
