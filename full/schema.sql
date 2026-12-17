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
  notice_announcement  TEXT NOT NULL DEFAULT '',
  wardrobe_priv_role_id TEXT NOT NULL DEFAULT '',
  wardrobe_free_role_ids TEXT NOT NULL DEFAULT '',
  seniority_access     TEXT NOT NULL DEFAULT 'OWNER',
  red_packet_enabled   INTEGER NOT NULL DEFAULT 1,
  red_packet_daily_limit INTEGER NOT NULL DEFAULT 3,
  red_packet_max_count INTEGER NOT NULL DEFAULT 99,
  red_packet_max_amount INTEGER NOT NULL DEFAULT 1000,
  red_packet_default_remarks TEXT NOT NULL DEFAULT '来取我资历|是兄弟就来领我',
  red_packet_lucky_role_id TEXT NOT NULL DEFAULT '',
  red_packet_lucky_duration_minutes INTEGER NOT NULL DEFAULT 0,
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
  sort_order       INTEGER NOT NULL DEFAULT 0,
  item_type        TEXT NOT NULL DEFAULT 'ROLE',
  daily_income     INTEGER NOT NULL DEFAULT 0,
  settle_text      TEXT NOT NULL DEFAULT '',
  card_days        INTEGER NOT NULL DEFAULT 0,
  restock_to       INTEGER NOT NULL DEFAULT 0,
  limit_reset_hours INTEGER NOT NULL DEFAULT 0,
  created_at       TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_seniority_shop_items_guild_sort ON seniority_shop_items(guild_id, sort_order, id);

-- 延迟收益卡台账（购买后按自然日累计收益，签到时结算）
CREATE TABLE IF NOT EXISTS seniority_income_cards (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id          TEXT NOT NULL,
  user_id           TEXT NOT NULL,
  item_id           INTEGER NOT NULL,
  item_name         TEXT NOT NULL,
  daily_income      INTEGER NOT NULL,
  settle_text       TEXT NOT NULL DEFAULT '',
  start_date        TEXT NOT NULL,
  end_date          TEXT,
  last_settled_date TEXT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'ACTIVE',
  created_at        TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_income_cards_user ON seniority_income_cards(guild_id, user_id, status, id);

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

-- 资历限时活动（模式 BLACKEST=比比谁更黑：活动期内抽到目标身份组累计时长最多者获奖）
CREATE TABLE IF NOT EXISTS seniority_activities (
  id                      INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id                TEXT NOT NULL,
  mode                    TEXT NOT NULL DEFAULT 'BLACKEST',
  title                   TEXT NOT NULL DEFAULT '',
  target_role_id          TEXT NOT NULL,
  reward_role_id          TEXT NOT NULL,
  reward_duration_minutes INTEGER,
  start_at                INTEGER NOT NULL,
  end_at                  INTEGER NOT NULL,
  status                  TEXT NOT NULL DEFAULT 'ACTIVE',
  winner_user_id          TEXT,
  winner_minutes          INTEGER,
  settled_at              TEXT,
  created_at              TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_activities_due ON seniority_activities(status, end_at);

-- 活动参与统计（累计抽到目标身份组的时长，分钟）
CREATE TABLE IF NOT EXISTS seniority_activity_entries (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id      TEXT NOT NULL,
  activity_id   INTEGER NOT NULL,
  user_id       TEXT NOT NULL,
  total_minutes INTEGER NOT NULL DEFAULT 0,
  updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (activity_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_activity_entries ON seniority_activity_entries(activity_id, total_minutes DESC);

-- 荣誉柜（获得身份组先入柜，用户手动穿戴；同时只穿一个）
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

-- 资历任务（当前仅：日榜前 N 名 → 帖子作者得资历）
CREATE TABLE IF NOT EXISTS seniority_tasks (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  kind       TEXT NOT NULL DEFAULT 'DAILY_TOP',
  title      TEXT NOT NULL DEFAULT '',
  top_n      INTEGER NOT NULL DEFAULT 3,
  reward     INTEGER NOT NULL DEFAULT 10,
  enabled    INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_tasks_guild ON seniority_tasks(guild_id, enabled);
CREATE TABLE IF NOT EXISTS seniority_task_awards (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  task_id    INTEGER NOT NULL,
  user_id    TEXT NOT NULL,
  day        TEXT NOT NULL,
  rank       INTEGER,
  thread_id  TEXT,
  reward     INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (task_id, user_id, day)
);
CREATE INDEX IF NOT EXISTS idx_task_awards_day ON seniority_task_awards(guild_id, day);
CREATE TABLE IF NOT EXISTS seniority_task_batches (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  day        TEXT NOT NULL,
  period     TEXT NOT NULL DEFAULT 'day',
  count      INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_task_batches_day ON seniority_task_batches(guild_id, day);

-- 热度推送记录（手动推送先记为待确认，确认后才结算）
CREATE TABLE IF NOT EXISTS seniority_heat_pushes (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id     TEXT NOT NULL,
  day          TEXT NOT NULL,
  period       TEXT NOT NULL DEFAULT 'day',
  manual       INTEGER NOT NULL DEFAULT 0,
  requested_by TEXT NOT NULL DEFAULT '',
  entries      TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'PENDING',
  awarded      INTEGER NOT NULL DEFAULT 0,
  decided_by   TEXT NOT NULL DEFAULT '',
  decided_at   TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_heat_pushes_status ON seniority_heat_pushes(guild_id, status, id DESC);

-- 资历板块逐人权限（逗号分隔：view,test,shop；未列出 = 无权限）
CREATE TABLE IF NOT EXISTS seniority_moderator_perms (
  guild_id   TEXT NOT NULL,
  discord_id TEXT NOT NULL,
  perms      TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, discord_id)
);

-- 股票走势点（seq 0 = 地平线基准 10；symbol='MAIN' 为大盘）
CREATE TABLE IF NOT EXISTS stock_points (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  symbol     TEXT NOT NULL DEFAULT 'MAIN',
  seq        INTEGER NOT NULL,
  value      REAL    NOT NULL,
  delta      REAL    NOT NULL DEFAULT 0,
  created_at TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (guild_id, symbol, seq)
);
CREATE INDEX IF NOT EXISTS idx_stock_points ON stock_points(guild_id, symbol, seq);
CREATE INDEX IF NOT EXISTS idx_stock_points_symbol ON stock_points(guild_id, symbol, seq);

-- 板块股（联动热度机器人）
CREATE TABLE IF NOT EXISTS stock_sectors (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id       TEXT NOT NULL,
  symbol         TEXT NOT NULL,
  name           TEXT NOT NULL,
  enabled        INTEGER NOT NULL DEFAULT 1,
  base_price     REAL NOT NULL DEFAULT 10,
  factor         REAL NOT NULL DEFAULT 1,
  window_minutes INTEGER NOT NULL DEFAULT 30,
  max_step_pct   REAL NOT NULL DEFAULT 5,
  round_qty_limit INTEGER NOT NULL DEFAULT 0,
  exposure_cap   INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (guild_id, symbol)
);
CREATE TABLE IF NOT EXISTS stock_sector_map (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  symbol     TEXT NOT NULL,
  match_type TEXT NOT NULL,
  pattern    TEXT NOT NULL,
  UNIQUE (guild_id, symbol, match_type, pattern)
);
CREATE TABLE IF NOT EXISTS stock_sector_stats (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id     TEXT NOT NULL,
  symbol       TEXT NOT NULL,
  bucket_start INTEGER NOT NULL,
  posts        INTEGER NOT NULL DEFAULT 0,
  replies      INTEGER NOT NULL DEFAULT 0,
  info         REAL NOT NULL DEFAULT 0,
  delta        REAL NOT NULL DEFAULT 0,
  price        REAL NOT NULL,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (guild_id, symbol, bucket_start)
);
CREATE INDEX IF NOT EXISTS idx_stock_sector_stats ON stock_sector_stats(guild_id, symbol, bucket_start DESC);

-- 股票配置（手续费比例，单位百分比）
CREATE TABLE IF NOT EXISTS stock_config (
  guild_id    TEXT PRIMARY KEY,
  fee_percent INTEGER NOT NULL DEFAULT 5,
  short_margin_percent INTEGER NOT NULL DEFAULT 100,
  short_fee_lt3 INTEGER NOT NULL DEFAULT 10,
  short_fee_3_10 INTEGER NOT NULL DEFAULT 7,
  short_fee_gt10 INTEGER NOT NULL DEFAULT 5,
  lev_min REAL NOT NULL DEFAULT 1,
  lev_max REAL NOT NULL DEFAULT 10,
  bet_settle_moves INTEGER NOT NULL DEFAULT 3,
  bet_payout_multiplier INTEGER NOT NULL DEFAULT 2,
  bet_min INTEGER NOT NULL DEFAULT 10,
  bet_max INTEGER NOT NULL DEFAULT 1000,
  broadcast_channel_id TEXT NOT NULL DEFAULT '',
  main_round_qty_limit INTEGER NOT NULL DEFAULT 5,
  exposure_cap_main INTEGER NOT NULL DEFAULT 0,
  exposure_cap_sector INTEGER NOT NULL DEFAULT 0,
  exposure_cap_ratio INTEGER NOT NULL DEFAULT 0,
  exposure_float_base INTEGER NOT NULL DEFAULT 0,
  short_exposure_cap INTEGER NOT NULL DEFAULT 0,
  sector_round_qty_limit INTEGER NOT NULL DEFAULT 0,
  stock_tax_config TEXT NOT NULL DEFAULT '',
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 股票空头仓位（保证金模式）
CREATE TABLE IF NOT EXISTS stock_shorts (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id         TEXT NOT NULL,
  user_id          TEXT NOT NULL,
  quantity         INTEGER NOT NULL,
  open_price       REAL NOT NULL,
  margin_remaining REAL NOT NULL,
  leverage         REAL NOT NULL DEFAULT 1,
  symbol           TEXT NOT NULL DEFAULT 'MAIN',
  status           TEXT NOT NULL DEFAULT 'OPEN',
  opened_at        TEXT NOT NULL DEFAULT (datetime('now')),
  closed_at        TEXT
);
CREATE INDEX IF NOT EXISTS idx_stock_shorts ON stock_shorts(guild_id, user_id, status);

-- 股票观望下注（对做空者下注）
CREATE TABLE IF NOT EXISTS stock_bets (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id    TEXT NOT NULL,
  bettor_id   TEXT NOT NULL,
  target_id   TEXT NOT NULL,
  symbol      TEXT NOT NULL DEFAULT 'MAIN',
  amount      INTEGER NOT NULL,
  created_seq INTEGER NOT NULL,
  settle_seq  INTEGER NOT NULL,
  status      TEXT NOT NULL DEFAULT 'OPEN',
  payout      INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  settled_at  TEXT
);
CREATE INDEX IF NOT EXISTS idx_stock_bets_target ON stock_bets(guild_id, target_id, status);
CREATE INDEX IF NOT EXISTS idx_stock_bets_bettor ON stock_bets(guild_id, bettor_id, status);
-- 股票新闻（kind: TREND=走势涨跌 / FEE=手续费调整）
CREATE TABLE IF NOT EXISTS stock_news (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  kind       TEXT NOT NULL DEFAULT 'TREND',
  delta      REAL,
  fee_before INTEGER,
  fee_after  INTEGER,
  content    TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_stock_news ON stock_news(guild_id, id DESC);

-- 资历证券持仓（股票建仓/结算；symbol='MAIN' 为大盘）
CREATE TABLE IF NOT EXISTS stock_holdings (
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  symbol     TEXT NOT NULL DEFAULT 'MAIN',
  quantity   INTEGER NOT NULL DEFAULT 0,
  avg_cost   REAL NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id, symbol)
);

-- 红包（拼手气）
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

-- 大盘每轮交易额度（每次价格推进之间，建仓 + 结算共用）
CREATE TABLE IF NOT EXISTS stock_trade_quota (
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  symbol     TEXT NOT NULL DEFAULT 'MAIN',
  seq        INTEGER NOT NULL,
  used       INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id, symbol, seq)
);
CREATE INDEX IF NOT EXISTS idx_stock_trade_quota_seq ON stock_trade_quota(guild_id, symbol, seq);

-- 已实现盈亏流水（累计税按日 / 周窗口在此表上汇总）
CREATE TABLE IF NOT EXISTS stock_realized (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  symbol     TEXT NOT NULL DEFAULT 'MAIN',
  quantity   INTEGER NOT NULL,
  price      REAL NOT NULL,
  profit     REAL NOT NULL,
  tax        INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_stock_realized_user ON stock_realized(guild_id, user_id, created_at);

-- 新货币：鸡屎（斤）
CREATE TABLE IF NOT EXISTS chicken_shit (
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  amount     REAL NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_chicken_shit_amount ON chicken_shit (guild_id, amount DESC);
