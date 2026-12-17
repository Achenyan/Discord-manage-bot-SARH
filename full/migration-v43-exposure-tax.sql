-- v43：敞口上限 + 累计已实现盈利税 + 持仓成本价
-- 敞口上限：单账户在单标的上的持仓张数上限（可叠加「占流通比例」上限，两者取小）。
-- 累计税：对结算 / 平仓的已实现盈利按「当日 / 本周」累计分档征税，档位数量任意。
-- 成本价：用于计算已实现盈利，存量持仓按迁移时的最新价作为成本基准（不对历史盈利追溯征税）。

ALTER TABLE stock_config ADD COLUMN exposure_cap_main INTEGER NOT NULL DEFAULT 0;
ALTER TABLE stock_config ADD COLUMN exposure_cap_sector INTEGER NOT NULL DEFAULT 0;
ALTER TABLE stock_config ADD COLUMN exposure_cap_ratio INTEGER NOT NULL DEFAULT 0;
ALTER TABLE stock_config ADD COLUMN exposure_float_base INTEGER NOT NULL DEFAULT 0;
ALTER TABLE stock_config ADD COLUMN short_exposure_cap INTEGER NOT NULL DEFAULT 0;
ALTER TABLE stock_config ADD COLUMN sector_round_qty_limit INTEGER NOT NULL DEFAULT 0;
ALTER TABLE stock_config ADD COLUMN stock_tax_config TEXT NOT NULL DEFAULT '';

ALTER TABLE stock_sectors ADD COLUMN round_qty_limit INTEGER NOT NULL DEFAULT 0;
ALTER TABLE stock_sectors ADD COLUMN exposure_cap INTEGER NOT NULL DEFAULT 0;

ALTER TABLE stock_holdings ADD COLUMN avg_cost REAL NOT NULL DEFAULT 0;

-- 存量持仓：成本基准 = 该标的迁移时的最新价（找不到价格时退回 0 = 不计盈利）
UPDATE stock_holdings
   SET avg_cost = COALESCE(
     (SELECT p.value FROM stock_points p
       WHERE p.guild_id = stock_holdings.guild_id
         AND p.symbol = stock_holdings.symbol
       ORDER BY p.seq DESC LIMIT 1), 0)
 WHERE avg_cost = 0;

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
