-- v6：处罚申诉（原件证据字段 + 申诉表 + 投票表）
-- 线上：wrangler d1 execute discord-manage-db --remote --file=migration-v6-appeals.sql
-- 本地：wrangler d1 execute discord-manage-db --local  --file=migration-v6-appeals.sql
-- 注：ALTER 列一次性执行；重复执行会报 duplicate column，可忽略。
ALTER TABLE punishments ADD COLUMN evidence_url TEXT;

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
  status         TEXT NOT NULL DEFAULT 'OPEN',
  result         TEXT,
  votes_release  INTEGER NOT NULL DEFAULT 0,
  votes_aggravate INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  closes_at      TEXT NOT NULL,
  closed_at      TEXT
);
CREATE INDEX IF NOT EXISTS idx_appeals_status ON appeals(status, closes_at);
CREATE INDEX IF NOT EXISTS idx_appeals_appellant ON appeals(appellant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS appeal_votes (
  appeal_id  INTEGER NOT NULL,
  voter_id   TEXT NOT NULL,
  choice     TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (appeal_id, voter_id)
);
