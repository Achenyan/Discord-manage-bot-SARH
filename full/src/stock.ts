/** 股票走势（仅所有者后台使用；价值单位 = 资历，可有小数） */

/** 地平线（基准价值） */
export const STOCK_BASE = 10;
/** 单次推进的最大幅度（绝对值），防止误输入把走势打飞 */
export const STOCK_MAX_ABS_DELTA = 100000;

export interface StockPoint {
  seq: number;
  value: number;
  delta: number;
  created_at: string | null;
}

function roundValue(v: number): number {
  return Math.round(v * 10000) / 10000;
}

export async function getStockSeries(db: D1Database, guildId: string): Promise<StockPoint[]> {
  const rows = await db
    .prepare('SELECT seq, value, delta, created_at FROM stock_points WHERE guild_id = ? ORDER BY seq ASC')
    .bind(guildId)
    .all<StockPoint>();
  const list = rows.results ?? [];
  if (!list.length) return [{ seq: 0, value: STOCK_BASE, delta: 0, created_at: null }];
  return list.map((p) => ({ ...p, value: Number(p.value), delta: Number(p.delta) }));
}

export interface AdvanceResult {
  ok: boolean;
  error?: string;
  series: StockPoint[];
}

/** 推进一次：在上一个点的基础上累加 delta，并落库 */
export async function advanceStock(db: D1Database, guildId: string, delta: number): Promise<AdvanceResult> {  const series = await getStockSeries(db, guildId);
  if (!Number.isFinite(delta)) return { ok: false, error: '走势变化必须为数字', series };
  if (Math.abs(delta) > STOCK_MAX_ABS_DELTA) return { ok: false, error: `单次变化不能超过 ${STOCK_MAX_ABS_DELTA}`, series };
  const last = series[series.length - 1];
  const next = roundValue(last.value + delta);
  if (next < 0) return { ok: false, error: '推进后价值不能小于 0', series };
  const nextSeq = last.seq + 1;
  const statements: D1PreparedStatement[] = [];
  if (series.length === 1 && series[0].created_at === null) {
    // 首次推进：先把地平线基准点落库，再写新点
    statements.push(db.prepare('INSERT OR IGNORE INTO stock_points (guild_id, seq, value, delta) VALUES (?, 0, ?, 0)').bind(guildId, STOCK_BASE));
  }
  statements.push(db.prepare('INSERT INTO stock_points (guild_id, seq, value, delta) VALUES (?, ?, ?, ?)').bind(guildId, nextSeq, next, roundValue(delta)));
  await db.batch(statements);
  return { ok: true, series: await getStockSeries(db, guildId) };
}

/** 回滚一次：删除最新的一个走势点（保留地平线基准点 seq=0） */
export async function rollbackStock(db: D1Database, guildId: string): Promise<AdvanceResult> {
  const series = await getStockSeries(db, guildId);
  if (series.length <= 1) return { ok: false, error: '没有可回滚的推进记录', series };
  const last = series[series.length - 1];
  await db.prepare('DELETE FROM stock_points WHERE guild_id = ? AND seq = ?').bind(guildId, last.seq).run();
  // 若回滚后只剩基准点，且基准点未被保留过（历史遗留），保持原样即可
  return { ok: true, series: await getStockSeries(db, guildId) };
}

// ---------------- 手续费比例（百分比） ----------------
export const STOCK_FEE_DEFAULT = 5;
export const STOCK_FEE_MIN = 1;
export const STOCK_FEE_MAX = 100;

export async function getFeePercent(db: D1Database, guildId: string): Promise<number> {
  const row = await db.prepare('SELECT fee_percent FROM stock_config WHERE guild_id = ?').bind(guildId).first<{ fee_percent: number }>();
  const v = Number(row?.fee_percent ?? STOCK_FEE_DEFAULT);
  return Number.isInteger(v) && v >= STOCK_FEE_MIN && v <= STOCK_FEE_MAX ? v : STOCK_FEE_DEFAULT;
}

export async function setFeePercent(db: D1Database, guildId: string, feePercent: number): Promise<void> {
  await db
    .prepare("INSERT INTO stock_config (guild_id, fee_percent, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(guild_id) DO UPDATE SET fee_percent = excluded.fee_percent, updated_at = datetime('now')")
    .bind(guildId, feePercent)
    .run();
}

// ---------------- 做空配置（保证金比例 + 三段阶梯平仓费率） ----------------
export interface ShortConfig {
  margin_percent: number;
  fee_lt3: number;
  fee_3_10: number;
  fee_gt10: number;
}

export const SHORT_DEFAULT: ShortConfig = { margin_percent: 100, fee_lt3: 10, fee_3_10: 7, fee_gt10: 5 };

function clampInt(v: unknown, min: number, max: number, def: number): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) return def;
  return n;
}

export async function getShortConfig(db: D1Database, guildId: string): Promise<ShortConfig> {
  const row = await db
    .prepare('SELECT short_margin_percent, short_fee_lt3, short_fee_3_10, short_fee_gt10 FROM stock_config WHERE guild_id = ?')
    .bind(guildId)
    .first<{ short_margin_percent: number; short_fee_lt3: number; short_fee_3_10: number; short_fee_gt10: number }>();
  return {
    margin_percent: clampInt(row?.short_margin_percent, 10, 100, SHORT_DEFAULT.margin_percent),
    fee_lt3: clampInt(row?.short_fee_lt3, 0, 100, SHORT_DEFAULT.fee_lt3),
    fee_3_10: clampInt(row?.short_fee_3_10, 0, 100, SHORT_DEFAULT.fee_3_10),
    fee_gt10: clampInt(row?.short_fee_gt10, 0, 100, SHORT_DEFAULT.fee_gt10),
  };
}

export async function setShortConfig(db: D1Database, guildId: string, cfg: ShortConfig): Promise<void> {
  await db
    .prepare(
      "INSERT INTO stock_config (guild_id, short_margin_percent, short_fee_lt3, short_fee_3_10, short_fee_gt10, updated_at) VALUES (?, ?, ?, ?, ?, datetime('now')) ON CONFLICT(guild_id) DO UPDATE SET short_margin_percent = excluded.short_margin_percent, short_fee_lt3 = excluded.short_fee_lt3, short_fee_3_10 = excluded.short_fee_3_10, short_fee_gt10 = excluded.short_fee_gt10, updated_at = datetime('now')"
    )
    .bind(guildId, cfg.margin_percent, cfg.fee_lt3, cfg.fee_3_10, cfg.fee_gt10)
    .run();
}

/** 按本次平仓证券数量取阶梯费率（%） */
export function shortCloseFeeRate(cfg: ShortConfig, quantity: number): number {
  if (quantity < 3) return cfg.fee_lt3;
  if (quantity <= 10) return cfg.fee_3_10;
  return cfg.fee_gt10;
}

// ---------------- 观望设置（下注次数 x、赔率、金额范围） ----------------
export interface BetConfig {
  settle_moves: number;
  payout_multiplier: number;
  bet_min: number;
  bet_max: number;
}

export const BET_DEFAULT: BetConfig = { settle_moves: 3, payout_multiplier: 2, bet_min: 10, bet_max: 1000 };

export async function getBetConfig(db: D1Database, guildId: string): Promise<BetConfig> {
  const row = await db
    .prepare('SELECT bet_settle_moves, bet_payout_multiplier, bet_min, bet_max FROM stock_config WHERE guild_id = ?')
    .bind(guildId)
    .first<{ bet_settle_moves: number; bet_payout_multiplier: number; bet_min: number; bet_max: number }>();
  const min = clampInt(row?.bet_min, 0, 1000000, BET_DEFAULT.bet_min);
  let max = clampInt(row?.bet_max, 0, 100000000, BET_DEFAULT.bet_max);
  if (max < min) max = min;
  return {
    settle_moves: clampInt(row?.bet_settle_moves, 1, 100, BET_DEFAULT.settle_moves),
    payout_multiplier: clampInt(row?.bet_payout_multiplier, 1, 100, BET_DEFAULT.payout_multiplier),
    bet_min: min,
    bet_max: max,
  };
}

export async function setBetConfig(db: D1Database, guildId: string, cfg: BetConfig): Promise<void> {
  await db
    .prepare(
      "INSERT INTO stock_config (guild_id, bet_settle_moves, bet_payout_multiplier, bet_min, bet_max, updated_at) VALUES (?, ?, ?, ?, ?, datetime('now')) ON CONFLICT(guild_id) DO UPDATE SET bet_settle_moves = excluded.bet_settle_moves, bet_payout_multiplier = excluded.bet_payout_multiplier, bet_min = excluded.bet_min, bet_max = excluded.bet_max, updated_at = datetime('now')"
    )
    .bind(guildId, cfg.settle_moves, cfg.payout_multiplier, cfg.bet_min, cfg.bet_max)
    .run();
}

// ---------------- 新闻（走势涨跌 / 手续费调整） ----------------
export interface StockNewsRow {
  id: number;
  kind: string;
  delta: number | null;
  fee_before: number | null;
  fee_after: number | null;
  content: string;
  created_at: string;
}

export async function addStockNews(
  db: D1Database,
  guildId: string,
  kind: 'TREND' | 'FEE',
  content: string,
  extra: { delta?: number | null; feeBefore?: number | null; feeAfter?: number | null } = {}
): Promise<void> {
  await db
    .prepare('INSERT INTO stock_news (guild_id, kind, delta, fee_before, fee_after, content) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(guildId, kind, extra.delta ?? null, extra.feeBefore ?? null, extra.feeAfter ?? null, content)
    .run();
}

export async function listStockNews(db: D1Database, guildId: string, limit = 20): Promise<StockNewsRow[]> {
  const rows = await db
    .prepare('SELECT id, kind, delta, fee_before, fee_after, content, created_at FROM stock_news WHERE guild_id = ? ORDER BY id DESC LIMIT ?')
    .bind(guildId, Math.max(1, Math.min(100, limit)))
    .all<StockNewsRow>();
  return rows.results ?? [];
}
