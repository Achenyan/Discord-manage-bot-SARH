-- v41：大盘每轮价格推进的交易额度
-- 目的：每次价格推进（stock_points.seq 变化）之间，单个用户对大盘「建仓 + 结算」合计最多 N 张。
-- N 存在 stock_config.main_round_qty_limit，默认 5，0 表示不限制（后台可改）。
ALTER TABLE stock_config ADD COLUMN main_round_qty_limit INTEGER NOT NULL DEFAULT 5;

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
