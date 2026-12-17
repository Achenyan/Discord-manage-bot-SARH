-- /股票建仓 与 /股票结算 的限速带：同一用户 10 分钟内最多 6 次（两指令共享额度）
CREATE TABLE IF NOT EXISTS stock_trade_rate (
  interaction_id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_stock_trade_rate_user ON stock_trade_rate(guild_id, user_id, created_at);
