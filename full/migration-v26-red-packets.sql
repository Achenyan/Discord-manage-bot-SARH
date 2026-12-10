-- v26：发红包（拼手气）+ 红包系统配置
-- 一次性升级脚本。可重复执行（IF NOT EXISTS / 列已存在会报错，仅首次执行）。
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v26-red-packets.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v26-red-packets.sql

CREATE TABLE IF NOT EXISTS seniority_red_packets (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id         TEXT NOT NULL,
  sender_id        TEXT NOT NULL,
  sender_name      TEXT NOT NULL DEFAULT '',
  remark           TEXT NOT NULL DEFAULT '',
  total_count      INTEGER NOT NULL,
  total_amount     INTEGER NOT NULL,
  remaining_count  INTEGER NOT NULL,
  remaining_amount INTEGER NOT NULL,
  status           TEXT NOT NULL DEFAULT 'OPEN',
  day              TEXT NOT NULL,
  message_id       TEXT,
  channel_id       TEXT,
  created_at       TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_rp_day ON seniority_red_packets(guild_id, sender_id, day);

CREATE TABLE IF NOT EXISTS seniority_red_packet_claims (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  packet_id  INTEGER NOT NULL,
  user_id    TEXT NOT NULL,
  amount     INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (packet_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_rp_claims ON seniority_red_packet_claims(packet_id);

ALTER TABLE seniority_config ADD COLUMN red_packet_enabled INTEGER NOT NULL DEFAULT 1;
ALTER TABLE seniority_config ADD COLUMN red_packet_daily_limit INTEGER NOT NULL DEFAULT 3;
ALTER TABLE seniority_config ADD COLUMN red_packet_max_count INTEGER NOT NULL DEFAULT 99;
ALTER TABLE seniority_config ADD COLUMN red_packet_max_amount INTEGER NOT NULL DEFAULT 1000;
ALTER TABLE seniority_config ADD COLUMN red_packet_default_remarks TEXT NOT NULL DEFAULT '来取我资历|是兄弟就来领我';
