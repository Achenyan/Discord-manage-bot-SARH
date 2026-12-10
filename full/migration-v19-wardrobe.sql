-- v19：荣誉柜（获得身份组不立即上身，改为入柜，用户自行穿戴，同时只穿一个）
-- 一次性升级脚本：新建表 + 索引。可安全重复执行（IF NOT EXISTS）。
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v19-wardrobe.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v19-wardrobe.sql

CREATE TABLE IF NOT EXISTS seniority_wardrobe (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id         TEXT NOT NULL,
  user_id          TEXT NOT NULL,
  role_id          TEXT NOT NULL,
  item_name        TEXT NOT NULL DEFAULT '',
  source           TEXT NOT NULL,
  duration_minutes INTEGER,
  expires_at       TEXT,
  status           TEXT NOT NULL DEFAULT 'OWNED',
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at       TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_wardrobe_user ON seniority_wardrobe(guild_id, user_id, status, id);
CREATE INDEX IF NOT EXISTS idx_wardrobe_due ON seniority_wardrobe(status, expires_at);
