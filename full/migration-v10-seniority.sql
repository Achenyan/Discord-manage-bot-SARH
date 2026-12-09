-- v10：资历系统（签到 / 抽奖 / 商店 / 身份组发放与到期）
-- 幂等：全部 CREATE ... IF NOT EXISTS，可安全重复执行；不删除、不清空任何已有数据。
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v10-seniority.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v10-seniority.sql

-- 资历账户（每人每服一行；balance 为当前资历，total_earned 为累计获得）
CREATE TABLE IF NOT EXISTS seniority_accounts (
  guild_id     TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  balance      INTEGER NOT NULL DEFAULT 0,
  total_earned INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);

-- 资历流水（每一笔增减都留痕，balance_after 为本次变更后的余额快照）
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

-- 签到记录（业务日期按配置时区计算；唯一键保证自然日只签一次，天然幂等）
CREATE TABLE IF NOT EXISTS seniority_checkin (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id     TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  checkin_date TEXT NOT NULL,
  amount       INTEGER NOT NULL,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (guild_id, user_id, checkin_date)
);

-- 资历系统全局配置（单服一行）
CREATE TABLE IF NOT EXISTS seniority_config (
  guild_id             TEXT PRIMARY KEY,
  permission_role_id   TEXT,
  checkin_amount       INTEGER NOT NULL DEFAULT 1,
  timezone             TEXT NOT NULL DEFAULT 'Asia/Shanghai',
  lottery_cost         INTEGER NOT NULL DEFAULT 2,
  announce_channel_id  TEXT,
  updated_at           TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 抽奖奖品（身份组 + 权重；duration_minutes 为空表示永久；announce=1 表示中奖公告）
CREATE TABLE IF NOT EXISTS seniority_lottery_prizes (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id         TEXT NOT NULL,
  name             TEXT NOT NULL,
  role_id          TEXT NOT NULL,
  weight           INTEGER NOT NULL DEFAULT 1,
  duration_minutes INTEGER,
  announce         INTEGER NOT NULL DEFAULT 0,
  enabled          INTEGER NOT NULL DEFAULT 1,
  created_at       TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 商店商品（价格/身份组/时长/每人限购/库存；per_user_limit、stock 为空表示不限）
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

-- 已发身份组台账（用于同名叠加时长与到期自动移除；expires_at 为空表示永久）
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

-- 商店购买记录（用于每人限购统计与审计）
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

-- 发放失败待办（自动退款后记入，供管理员核对/手动补发）
CREATE TABLE IF NOT EXISTS seniority_pending_grants (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  role_id    TEXT NOT NULL,
  source     TEXT NOT NULL,
  detail     TEXT,
  status     TEXT NOT NULL DEFAULT 'PENDING',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_seniority_pending_status ON seniority_pending_grants(guild_id, status, id DESC);
