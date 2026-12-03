-- ⚠️ LEGACY 历史迁移脚本（v1 → v2），不要用于当前 v3 结构！
-- 当前基线以 schema.sql（v3）为准；本文件仅作历史留存。
-- 其中 type 含 BAN、status 仅 ACTIVE/REVOKED，均与 v3（KICK/WARN/MUTE/UNROLE/CUSTOM、三态 status）不一致。
--
-- v2 迁移：punishments 去 type 字段 + 新增 punishment_items 子表
-- 迁移前确认 punishments 无数据或已备份

ALTER TABLE punishments RENAME TO punishments_old;

CREATE TABLE punishments (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id         TEXT NOT NULL,
  user_name       TEXT NOT NULL,
  reason          TEXT NOT NULL,
  moderator_id    TEXT NOT NULL,
  moderator_name  TEXT NOT NULL,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  status          TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REVOKED')),
  revoked_by      TEXT,
  revoked_by_name TEXT,
  revoked_at      TEXT,
  revoked_reason  TEXT
);
CREATE INDEX idx_punishments_user    ON punishments(user_id, created_at DESC);
CREATE INDEX idx_punishments_created ON punishments(created_at DESC);

-- 旧记录迁入（type 变为一个处罚项，无时长）
INSERT INTO punishments (id, user_id, user_name, reason, moderator_id, moderator_name, created_at, status, revoked_by, revoked_by_name, revoked_at, revoked_reason)
  SELECT id, user_id, user_name, reason, moderator_id, moderator_name, created_at, status, revoked_by, revoked_by_name, revoked_at, revoked_reason
  FROM punishments_old;

CREATE TABLE punishment_items (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  punishment_id INTEGER NOT NULL,
  type          TEXT NOT NULL CHECK (type IN ('BAN', 'KICK', 'WARN', 'MUTE', 'UNROLE')),
  duration      INTEGER,
  unit          TEXT CHECK (unit IN ('MINUTE', 'HOUR', 'DAY', 'PERMANENT') OR unit IS NULL)
);
CREATE INDEX idx_items_punishment ON punishment_items(punishment_id);

INSERT INTO punishment_items (punishment_id, type)
  SELECT id, type FROM punishments_old;

DROP TABLE punishments_old;
