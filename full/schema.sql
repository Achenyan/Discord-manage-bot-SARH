-- Discord 综合管理系统 - D1 数据库结构（v3，幂等）
-- 可安全重复执行：仅 CREATE ... IF NOT EXISTS，不会删除已有数据。
-- 需要清空重建请执行 npm run db:reset（先跑 reset.sql 再按本文件重建）。
--
-- v3 数据模型：
--  - 类型：KICK 踢出 / WARN 警告 / MUTE 禁言 / UNROLE 拔除身份组 / CUSTOM 自定义
--  - 状态机：ACTIVE 生效中 →（时长到期，动态 EXPIRED）→ ENDED 已结束（管理员确认）；REVOKED 已撤销
--  - 一条处罚记录(punishments)可包含多个处罚项(punishment_items)

-- 管理员白名单（owner + admin 两级）
CREATE TABLE IF NOT EXISTS moderators (
  discord_id TEXT PRIMARY KEY,
  username   TEXT NOT NULL,
  role       TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('owner', 'admin')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 用户档案（首次出现在处罚记录时快照，之后更新为最新信息）
CREATE TABLE IF NOT EXISTS users (
  discord_id    TEXT PRIMARY KEY,
  username      TEXT NOT NULL,
  global_name   TEXT,
  avatar_hash   TEXT,
  first_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 处罚记录（一条记录 = 一次处罚事件，含多个处罚项）
-- expires_at: 记录整体到期时间（取最长处罚项的到期时间），空 = 永不到期
-- status: ACTIVE 生效中 / ENDED 已结束（管理员确认）/ REVOKED 已撤销
CREATE TABLE IF NOT EXISTS punishments (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id         TEXT NOT NULL,
  user_name       TEXT NOT NULL,              -- 记录时的用户名快照
  reason          TEXT NOT NULL,
  moderator_id    TEXT NOT NULL,              -- 操作的管理员
  moderator_name  TEXT NOT NULL,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at      TEXT,                       -- UTC 到期时间
  status          TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ENDED', 'REVOKED')),
  ended_by        TEXT,
  ended_by_name   TEXT,
  ended_at        TEXT,
  revoked_by      TEXT,
  revoked_by_name TEXT,
  revoked_at      TEXT,
  revoked_reason  TEXT,
  evidence_url    TEXT                        -- 处罚留档附图 URL（申诉时展示原件证据）
);
CREATE INDEX IF NOT EXISTS idx_punishments_user    ON punishments(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_punishments_created ON punishments(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_punishments_status  ON punishments(status);
CREATE INDEX IF NOT EXISTS idx_punishments_status_expires ON punishments(status, expires_at);

-- 处罚项（一条记录下的多个类型，各自带时长）
-- type: KICK 踢出 / WARN 警告 / MUTE 禁言 / UNROLE 拔除身份组 / CUSTOM 自定义
-- label: 自定义类型的名称（CUSTOM 时必填）
-- unit: MINUTE / HOUR / DAY / PERMANENT（PERMANENT 时 duration 为空）
-- role_id / grant_role_id: UNROLE 专用，分别指「要移除的身份组」「要添加的违例者特供身份组」
CREATE TABLE IF NOT EXISTS punishment_items (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  punishment_id INTEGER NOT NULL,
  type          TEXT NOT NULL CHECK (type IN ('KICK', 'WARN', 'MUTE', 'UNROLE', 'CUSTOM')),
  label         TEXT,
  duration      INTEGER,
  unit          TEXT CHECK (unit IN ('MINUTE', 'HOUR', 'DAY', 'PERMANENT') OR unit IS NULL),
  role_id       TEXT,
  grant_role_id TEXT,
  restore_roles TEXT,                       -- 实际已移除、待恢复的身份组 ID（逗号分隔）
  added_role    TEXT,                       -- 实际已添加的违例者身份组 ID（到期/结束后移除）
  restored_at   TEXT                        -- 已恢复时间（为空表示待恢复）
);
CREATE INDEX IF NOT EXISTS idx_items_punishment ON punishment_items(punishment_id);

-- 操作审计日志（管理员互通核心：每个动作都有记录）
CREATE TABLE IF NOT EXISTS audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id   TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  action     TEXT NOT NULL,                   -- 英文枚举: MODERATOR_ADD 等
  detail     TEXT,                            -- 中文可读描述
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at DESC);

-- Bot 配置（身份组 ID 等，key/value）
CREATE TABLE IF NOT EXISTS bot_config (
  key        TEXT PRIMARY KEY,
  value      TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 处罚申诉
CREATE TABLE IF NOT EXISTS appeals (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  punishment_id  INTEGER NOT NULL,
  guild_id       TEXT,
  channel_id     TEXT NOT NULL,
  message_id     TEXT,
  appellant_id   TEXT NOT NULL,
  appellant_name TEXT NOT NULL,
  reason         TEXT NOT NULL,
  evidence_url   TEXT,
  evidence_urls  TEXT,                            -- JSON 数组：多张申诉证据 URL
  status         TEXT NOT NULL DEFAULT 'OPEN',   -- OPEN / CLOSED
  result         TEXT,                            -- RELEASE / AGGRAVATE / TIE
  votes_release  INTEGER NOT NULL DEFAULT 0,
  votes_aggravate INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  closes_at      TEXT NOT NULL,
  closed_at      TEXT
);
CREATE INDEX IF NOT EXISTS idx_appeals_status ON appeals(status, closes_at);
CREATE INDEX IF NOT EXISTS idx_appeals_appellant ON appeals(appellant_id, created_at DESC);

-- 申诉投票（每人每申诉一票）
CREATE TABLE IF NOT EXISTS appeal_votes (
  appeal_id  INTEGER NOT NULL,
  voter_id   TEXT NOT NULL,
  choice     TEXT NOT NULL,                      -- RELEASE / AGGRAVATE
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (appeal_id, voter_id)
);

-- 申诉资格身份组授予记录（谁当前持有「申诉资格」身份组）
CREATE TABLE IF NOT EXISTS appeal_role_grants (
  user_id    TEXT PRIMARY KEY,
  granted_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ============================================================
-- v10：资历系统（签到 / 抽奖 / 商店 / 身份组发放与到期）
-- ============================================================

-- 资历账户（每人每服一行）
CREATE TABLE IF NOT EXISTS seniority_accounts (
  guild_id     TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  balance      INTEGER NOT NULL DEFAULT 0,
  total_earned INTEGER NOT NULL DEFAULT 0,
  first_checkin_claimed INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);

-- 资历流水
CREATE TABLE IF NOT EXISTS seniority_ledger (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id      TEXT NOT NULL,
  user_id       TEXT NOT NULL,
  delta         INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  reason        TEXT NOT NULL,
  ref_type      TEXT,
  ref_id        TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_seniority_ledger_user ON seniority_ledger(guild_id, user_id, id DESC);

-- 签到记录（业务日期按配置时区计算，唯一键保证自然日只签一次）
CREATE TABLE IF NOT EXISTS seniority_checkin (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id     TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  checkin_date TEXT NOT NULL,
  amount       INTEGER NOT NULL,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (guild_id, user_id, checkin_date)
);

-- 资历系统全局配置
CREATE TABLE IF NOT EXISTS seniority_config (
  guild_id             TEXT PRIMARY KEY,
  permission_role_id   TEXT,
  checkin_amount       INTEGER NOT NULL DEFAULT 1,
  timezone             TEXT NOT NULL DEFAULT 'Asia/Shanghai',
  lottery_cost         INTEGER NOT NULL DEFAULT 2,
  announce_channel_id  TEXT,
  test_mode            INTEGER NOT NULL DEFAULT 0,
  first_checkin_reward INTEGER NOT NULL DEFAULT 0,
  activity_checkin_reward INTEGER NOT NULL DEFAULT 0,
  activity_name        TEXT NOT NULL DEFAULT '',
  activity_blessing    TEXT NOT NULL DEFAULT '',
  activity_start       INTEGER,
  activity_end         INTEGER,
  updated_at           TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 抽奖奖品（role_id 允许为空：留空即“未中奖”，不发放身份组）
CREATE TABLE IF NOT EXISTS seniority_lottery_prizes (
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

-- 商店商品
CREATE TABLE IF NOT EXISTS seniority_shop_items (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id         TEXT NOT NULL,
  name             TEXT NOT NULL,
  price            INTEGER NOT NULL,
  role_id          TEXT NOT NULL,
  duration_minutes INTEGER,
  per_user_limit   INTEGER,
  stock            INTEGER,
  announce         INTEGER NOT NULL DEFAULT 0,
  enabled          INTEGER NOT NULL DEFAULT 1,
  created_at       TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 已发身份组台账（同名叠加时长与到期自动移除）
CREATE TABLE IF NOT EXISTS seniority_grants (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id         TEXT NOT NULL,
  user_id          TEXT NOT NULL,
  role_id          TEXT NOT NULL,
  source           TEXT NOT NULL,
  duration_minutes INTEGER,
  expires_at       TEXT,
  status           TEXT NOT NULL DEFAULT 'ACTIVE',
  created_at       TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_seniority_grants_due ON seniority_grants(status, expires_at);
CREATE INDEX IF NOT EXISTS idx_seniority_grants_user_role ON seniority_grants(guild_id, user_id, role_id, status);

-- 商店购买记录
CREATE TABLE IF NOT EXISTS seniority_redemptions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  item_id    INTEGER NOT NULL,
  cost       INTEGER NOT NULL,
  status     TEXT NOT NULL DEFAULT 'DONE',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_seniority_redemptions_user ON seniority_redemptions(guild_id, user_id, item_id);

-- 发放失败待办
CREATE TABLE IF NOT EXISTS seniority_pending_grants (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id    TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  role_id     TEXT NOT NULL,
  source      TEXT NOT NULL,
  detail      TEXT,
  status      TEXT NOT NULL DEFAULT 'PENDING',
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_seniority_pending_status ON seniority_pending_grants(guild_id, status, id DESC);
