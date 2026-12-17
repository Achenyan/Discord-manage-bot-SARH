/** 股票走势（仅所有者后台使用；价值单位 = 资历，可有小数） */
import type { Env } from './types';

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

export async function getStockSeries(db: D1Database, guildId: string, symbol = 'MAIN', base = STOCK_BASE, limit = 0): Promise<StockPoint[]> {
  // limit > 0 时只读最近 N 个点：D1 按读取行数计费，游客页看长历史没有意义
  if (limit > 0) {
    const part = await db
      .prepare('SELECT seq, value, delta, created_at FROM stock_points WHERE guild_id = ? AND symbol = ? ORDER BY seq DESC LIMIT ?')
      .bind(guildId, symbol, Math.max(1, Math.trunc(limit)))
      .all<StockPoint>();
    const list = (part.results ?? []).reverse();
    if (!list.length) return [{ seq: 0, value: base, delta: 0, created_at: null }];
    return list.map((p) => ({ ...p, value: Number(p.value), delta: Number(p.delta) }));
  }
  const rows = await db
    .prepare('SELECT seq, value, delta, created_at FROM stock_points WHERE guild_id = ? AND symbol = ? ORDER BY seq ASC')
    .bind(guildId, symbol)
    .all<StockPoint>();
  const list = rows.results ?? [];
  if (!list.length) return [{ seq: 0, value: base, delta: 0, created_at: null }];
  return list.map((p) => ({ ...p, value: Number(p.value), delta: Number(p.delta) }));
}

export interface AdvanceResult {
  ok: boolean;
  error?: string;
  series: StockPoint[];
}

/** 推进一次：在上一个点的基础上累加 delta，并落库 */
export async function advanceStock(db: D1Database, guildId: string, delta: number, symbol = 'MAIN', base = STOCK_BASE): Promise<AdvanceResult> {
  const series = await getStockSeries(db, guildId, symbol, base);
  if (!Number.isFinite(delta)) return { ok: false, error: '走势变化必须为数字', series };
  if (Math.abs(delta) > STOCK_MAX_ABS_DELTA) return { ok: false, error: `单次变化不能超过 ${STOCK_MAX_ABS_DELTA}`, series };
  const last = series[series.length - 1];
  const next = roundValue(last.value + delta);
  if (next < 0) return { ok: false, error: '推进后价值不能小于 0', series };
  const nextSeq = last.seq + 1;
  const statements: D1PreparedStatement[] = [];
  if (series.length === 1 && series[0].created_at === null) {
    // 首次推进：先把地平线基准点落库，再写新点
    statements.push(db.prepare('INSERT OR IGNORE INTO stock_points (guild_id, symbol, seq, value, delta) VALUES (?, ?, 0, ?, 0)').bind(guildId, symbol, base));
  }
  statements.push(db.prepare('INSERT INTO stock_points (guild_id, symbol, seq, value, delta) VALUES (?, ?, ?, ?, ?)').bind(guildId, symbol, nextSeq, next, roundValue(delta)));
  await db.batch(statements);
  return { ok: true, series: await getStockSeries(db, guildId, symbol, base) };
}

/** 回滚一次：删除最新的一个走势点（保留地平线基准点 seq=0） */
export async function rollbackStock(db: D1Database, guildId: string, symbol = 'MAIN', base = STOCK_BASE): Promise<AdvanceResult> {
  const series = await getStockSeries(db, guildId, symbol, base);
  if (series.length <= 1) return { ok: false, error: '没有可回滚的推进记录', series };
  const last = series[series.length - 1];
  await db.prepare('DELETE FROM stock_points WHERE guild_id = ? AND symbol = ? AND seq = ?').bind(guildId, symbol, last.seq).run();
  return { ok: true, series: await getStockSeries(db, guildId, symbol, base) };
}

// ---------------- 板块股（联动热度机器人） ----------------
export const FS_SYMBOL = 'FS';
export const FS_NAME = 'FS大盘';
export const FS_BASE = 30;
/** 重要人物指数：一个窗口内的信息量 = 3 × 新帖数 + 说话次数 */
export const FS_POST_WEIGHT = 3;

export interface FsPersonStat {
  user_id: string;
  posts: number;
  messages: number;
}

/** FS 大盘跟踪的重要人物 ID（留空 = 用推送里的第一个人） */
export async function getFsPersonId(db: D1Database, guildId: string): Promise<string> {
  const row = await db.prepare('SELECT fs_person_id FROM stock_config WHERE guild_id = ?').bind(guildId).first<{ fs_person_id: string | null }>();
  return String(row?.fs_person_id ?? '').trim();
}

export async function setFsPersonId(db: D1Database, guildId: string, personId: string): Promise<void> {
  await db
    .prepare("INSERT INTO stock_config (guild_id, fs_person_id, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(guild_id) DO UPDATE SET fs_person_id = excluded.fs_person_id, updated_at = datetime('now')")
    .bind(guildId, personId)
    .run();
}

/** FS 大盘的波动窗口（小时，默认 6）：窗口内的 30 分钟桶先累积，到窗口结束才推一次价格 */
export async function getFsWindowHours(db: D1Database, guildId: string): Promise<number> {
  const row = await db.prepare('SELECT fs_window_hours FROM stock_config WHERE guild_id = ?').bind(guildId).first<{ fs_window_hours: number }>();
  const v = Number(row?.fs_window_hours ?? 6);
  return Number.isFinite(v) && v >= 0.5 && v <= 168 ? v : 6;
}

export async function setFsWindowHours(db: D1Database, guildId: string, hours: number): Promise<void> {
  await db
    .prepare("INSERT INTO stock_config (guild_id, fs_window_hours, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(guild_id) DO UPDATE SET fs_window_hours = excluded.fs_window_hours, updated_at = datetime('now')")
    .bind(guildId, hours)
    .run();
}

/** FS 大盘的基准价（取板块行里的 base_price，缺省 30） */
export async function getFsBase(db: D1Database, guildId: string): Promise<number> {
  const row = await db.prepare('SELECT base_price FROM stock_sectors WHERE guild_id = ? AND symbol = ?').bind(guildId, FS_SYMBOL).first<{ base_price: number }>();
  const v = Number(row?.base_price);
  return Number.isFinite(v) && v > 0 ? v : FS_BASE;
}
export interface StockSector {
  id: number;
  symbol: string;
  name: string;
  enabled: number;
  base_price: number;
  factor: number;
  window_minutes: number;
  max_step_pct: number;
  /** 该板块每轮交易额度（张，0 = 用板块全局值） */
  round_qty_limit: number;
  /** 该板块单账户敞口上限（张，0 = 用板块全局值） */
  exposure_cap: number;
  /** 该板块手续费比例（%，null = 继承全局） */
  fee_percent: number | null;
  /** 该板块手续费门槛（交易额，null = 继承全局） */
  fee_threshold: number | null;
  /** 展示顺序（拖拽排序用，越小越靠前） */
  sort_order: number;
}

export interface SectorPushItem {
  key: string;
  posts: number;
  replies: number;
}

export async function listSectors(db: D1Database, guildId: string): Promise<StockSector[]> {
  const rows = await db
    .prepare(
      'SELECT id, symbol, name, enabled, base_price, factor, window_minutes, max_step_pct,' +
        ' COALESCE(round_qty_limit, 0) AS round_qty_limit, COALESCE(exposure_cap, 0) AS exposure_cap,' +
        ' fee_percent, fee_threshold, COALESCE(sort_order, 0) AS sort_order' +
        ' FROM stock_sectors WHERE guild_id = ? ORDER BY COALESCE(sort_order, 0) ASC, id ASC'
    )
    .bind(guildId)
    .all<StockSector>();
  return (rows.results ?? []).map((s) => ({
    ...s,
    base_price: Number(s.base_price),
    factor: Number(s.factor),
    window_minutes: Number(s.window_minutes),
    max_step_pct: Number(s.max_step_pct),
    round_qty_limit: Number(s.round_qty_limit ?? 0),
    exposure_cap: Number(s.exposure_cap ?? 0),
    fee_percent: s.fee_percent == null ? null : Number(s.fee_percent),
    fee_threshold: s.fee_threshold == null ? null : Number(s.fee_threshold),
  }));
}

export interface SaveSectorInput {
  id?: number | null;
  symbol: string;
  name: string;
  enabled: number;
  base_price: number;
  factor: number;
  window_minutes: number;
  max_step_pct: number;
  round_qty_limit?: number;
  exposure_cap?: number;
  fee_percent?: number | null;
  fee_threshold?: number | null;
}

export async function saveSector(db: D1Database, guildId: string, input: SaveSectorInput): Promise<void> {
  const roundQty = Math.max(0, Math.trunc(Number(input.round_qty_limit ?? 0)));
  const exposure = Math.max(0, Math.trunc(Number(input.exposure_cap ?? 0)));
  const feePercent = input.fee_percent == null || !Number.isFinite(Number(input.fee_percent)) ? null : Math.trunc(Number(input.fee_percent));
  const feeThreshold = input.fee_threshold == null || !Number.isFinite(Number(input.fee_threshold)) ? null : Math.max(0, Math.trunc(Number(input.fee_threshold)));
  if (input.id) {
    await db
      .prepare('UPDATE stock_sectors SET symbol = ?, name = ?, enabled = ?, base_price = ?, factor = ?, window_minutes = ?, max_step_pct = ?, round_qty_limit = ?, exposure_cap = ?, fee_percent = ?, fee_threshold = ? WHERE id = ? AND guild_id = ?')
      .bind(input.symbol, input.name, input.enabled, input.base_price, input.factor, input.window_minutes, input.max_step_pct, roundQty, exposure, feePercent, feeThreshold, input.id, guildId)
      .run();
    return;
  }
  await db
    .prepare('INSERT INTO stock_sectors (guild_id, symbol, name, enabled, base_price, factor, window_minutes, max_step_pct, round_qty_limit, exposure_cap, fee_percent, fee_threshold) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(guildId, input.symbol, input.name, input.enabled, input.base_price, input.factor, input.window_minutes, input.max_step_pct, roundQty, exposure, feePercent, feeThreshold)
    .run();
}

export async function deleteSector(db: D1Database, guildId: string, id: number): Promise<void> {
  await db.prepare('DELETE FROM stock_sectors WHERE id = ? AND guild_id = ?').bind(id, guildId).run();
}

/** 单条板块推送的处理结果（写入推送明细，便于排查归类/跳过） */
export interface SectorPushDetail {
  key: string;
  posts: number;
  replies: number;
  status: 'applied' | 'skipped' | 'test';
  reason: string;
  symbol: string;
  name: string;
  price: number | null;
  delta: number | null;
}

/** 应用一次板块推送：按信息量增量调整价格，按 bucket 幂等。
 *  ``dryRun``（测试推送）只计算不落库，用于确认配置是否对得上。 */
export async function applySectorPush(env: Env, guildId: string, bucketStart: number, items: SectorPushItem[], dryRun = false, people: FsPersonStat[] = []): Promise<{ applied: number; skipped: number; details: SectorPushDetail[] }> {
  // FS 大盘：按配置的重要人物取「新帖数 + 说话次数」，没有这个人的数据就不动
  const fsPersonId = await getFsPersonId(env.DB, guildId);
  const fsPerson = fsPersonId ? people.find((p) => String(p.user_id) === fsPersonId) ?? null : people[0] ?? null;
  const sectors = await listSectors(env.DB, guildId);
  const all = new Map(sectors.map((s) => [s.symbol, s]));
  let applied = 0;
  let skipped = 0;
  const details: SectorPushDetail[] = [];
  for (const it of items) {
    const sector = all.get(it.key);
    const base = { key: it.key, posts: Math.max(0, it.posts), replies: Math.max(0, it.replies) };
    if (!sector) {
      skipped++;
      details.push({ ...base, status: 'skipped', reason: 'unknown_key', symbol: it.key, name: '', price: null, delta: null });
      continue;
    }
    if (sector.enabled !== 1) {
      skipped++;
      details.push({ ...base, status: 'skipped', reason: 'disabled', symbol: sector.symbol, name: sector.name, price: null, delta: null });
      continue;
    }
    if (!dryRun) {
      const dup = await env.DB
        .prepare('SELECT 1 AS x FROM stock_sector_stats WHERE guild_id = ? AND symbol = ? AND bucket_start = ?')
        .bind(guildId, sector.symbol, bucketStart)
        .first<{ x: number }>();
      if (dup) {
        skipped++;
        details.push({ ...base, status: 'skipped', reason: 'duplicate_bucket', symbol: sector.symbol, name: sector.name, price: null, delta: null });
        continue;
      }
    }
    // FS 大盘走自己的口径：窗口内累积，到窗口末才推一次价格
    if (sector.symbol === FS_SYMBOL) {
      if (!fsPerson) {
        skipped++;
        details.push({ ...base, status: 'skipped', reason: 'unknown_key', symbol: sector.symbol, name: sector.name, price: null, delta: null });
        continue;
      }
      const postsForRow = Math.max(0, Math.trunc(Number(fsPerson.posts) || 0));
      const messagesForRow = Math.max(0, Math.trunc(Number(fsPerson.messages) || 0));
      const r = await stepFsIndex(env, guildId, sector, bucketStart, postsForRow, messagesForRow, dryRun);
      if (r.status === 'accumulating') {
        applied++;
        details.push({ ...base, status: 'applied', reason: 'accumulating', symbol: sector.symbol, name: sector.name, price: null, delta: null });
        continue;
      }
      applied++;
      details.push({ ...base, status: dryRun ? 'test' : 'applied', reason: 'ok', symbol: sector.symbol, name: sector.name, price: r.price, delta: r.delta });
      continue;
    }
    const info = roundValue(Math.max(0, it.posts) + 0.5 * Math.max(0, it.replies));
    let postsForRow = Math.max(0, it.posts);
    let repliesForRow = Math.max(0, it.replies);
    const history = await env.DB
      .prepare('SELECT info FROM stock_sector_stats WHERE guild_id = ? AND symbol = ? ORDER BY bucket_start DESC LIMIT 10')
      .bind(guildId, sector.symbol)
      .all<{ info: number }>();
    const hist = (history.results ?? []).map((r) => Number(r.info));
    const baseline = hist.length ? hist.reduce((a, b) => a + b, 0) / hist.length : info;
    const series = await getStockSeries(env.DB, guildId, sector.symbol, sector.base_price);
    const last = series[series.length - 1];
    const cap = Math.max(0, (last.value * sector.max_step_pct) / 100);
    // 相对偏离：与板块规模无关，factor 表示「偏离 baseline 100% 时价格动 factor×100%」
    const dev = (info - baseline) / Math.max(baseline, 1);
    let delta = last.value * sector.factor * dev;
    if (cap > 0) delta = Math.max(-cap, Math.min(cap, delta));
    delta = roundValue(delta);
    const price = roundValue(Math.max(0.1, last.value + delta));
    const nextSeq = last.seq + 1;
    if (dryRun) {
      // 测试推送：只算不写，避免把真实价格打歪
      details.push({ ...base, status: 'test', reason: 'ok', symbol: sector.symbol, name: sector.name, price, delta });
      continue;
    }
    const stmts: D1PreparedStatement[] = [];
    if (series.length === 1 && series[0].created_at === null) {
      stmts.push(env.DB.prepare('INSERT OR IGNORE INTO stock_points (guild_id, symbol, seq, value, delta) VALUES (?, ?, 0, ?, 0)').bind(guildId, sector.symbol, sector.base_price));
    }
    stmts.push(env.DB.prepare('INSERT INTO stock_points (guild_id, symbol, seq, value, delta) VALUES (?, ?, ?, ?, ?)').bind(guildId, sector.symbol, nextSeq, price, delta));
    stmts.push(
      env.DB.prepare('INSERT OR IGNORE INTO stock_sector_stats (guild_id, symbol, bucket_start, posts, replies, info, delta, price) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(
        guildId,
        sector.symbol,
        bucketStart,
        postsForRow,
        repliesForRow,
        info,
        delta,
        price
      )
    );
    await env.DB.batch(stmts);
    applied++;
    details.push({ ...base, status: 'applied', reason: 'ok', symbol: sector.symbol, name: sector.name, price, delta });
  }
  /* ---------- 兜底：缺失数据的板块按波动上限随机推进一次 ----------
   *  触发条件：已启用、但本次推送没能成功推进的板块（含「推送里完全没出现」与
   *  “出现了但没有该人物/该板块数据”两种缺失），且这一桶还没推过。
   *  幅度：在 [-max_step_pct%, +max_step_pct%] 内均匀随机；FS 只在窗口结束时兜底。 */
  const appliedSyms = new Set(details.filter((d) => d.status === 'applied' || d.status === 'test').map((d) => d.symbol));
  const dupSyms = new Set(details.filter((d) => d.reason === 'duplicate_bucket').map((d) => d.symbol));
  let fsWindowSec = 0;
  for (const sector of sectors) {
    if (sector.enabled !== 1) continue;
    if (appliedSyms.has(sector.symbol)) continue;
    if (dupSyms.has(sector.symbol)) continue;
    if (sector.symbol === FS_SYMBOL) {
      // FS：窗口内缺失不动，只在窗口末（北京 0/6/12/18 点）随机兜底一次
      if (!fsWindowSec) {
        const hours = await getFsWindowHours(env.DB, guildId);
        fsWindowSec = Math.max(1800, Math.round((hours * 3600) / 1800) * 1800);
      }
      const bucketEnd = bucketStart + 1800;
      const isWindowEnd = fsWindowSec <= 1800 || (bucketEnd + 8 * 3600) % fsWindowSec === 0;
      if (!isWindowEnd) continue;
    }
    if (!dryRun) {
      const dup = await env.DB
        .prepare('SELECT 1 AS x FROM stock_sector_stats WHERE guild_id = ? AND symbol = ? AND bucket_start = ?')
        .bind(guildId, sector.symbol, bucketStart)
        .first<{ x: number }>();
      if (dup) {
        skipped++;
        details.push({ key: sector.symbol, posts: 0, replies: 0, status: 'skipped', reason: 'duplicate_bucket', symbol: sector.symbol, name: sector.name, price: null, delta: null });
        continue;
      }
    }
    const fbSeries = await getStockSeries(env.DB, guildId, sector.symbol, sector.base_price);
    const fbLast = fbSeries[fbSeries.length - 1];
    const lastPrice = Number(fbLast.value);
    const limitPct = Math.max(0, Number(sector.max_step_pct) || 0);
    // [-上限, +上限] 均匀随机
    const pct = (Math.random() * 2 - 1) * limitPct;
    const rawDelta = roundValue((lastPrice * pct) / 100);
    const fbPrice = roundValue(Math.max(0.1, lastPrice + rawDelta));
    const fbDelta = roundValue(fbPrice - lastPrice);
    if (dryRun) {
      details.push({ key: sector.symbol, posts: 0, replies: 0, status: 'test', reason: 'fallback_random', symbol: sector.symbol, name: sector.name, price: fbPrice, delta: fbDelta });
      continue;
    }
    const fbSeq = fbLast.seq + 1;
    const fbStmts: D1PreparedStatement[] = [];
    if (fbSeries.length === 1 && fbSeries[0].created_at === null) {
      fbStmts.push(env.DB.prepare('INSERT OR IGNORE INTO stock_points (guild_id, symbol, seq, value, delta) VALUES (?, ?, 0, ?, 0)').bind(guildId, sector.symbol, sector.base_price));
    }
    fbStmts.push(env.DB.prepare('INSERT INTO stock_points (guild_id, symbol, seq, value, delta) VALUES (?, ?, ?, ?, ?)').bind(guildId, sector.symbol, fbSeq, fbPrice, fbDelta));
    fbStmts.push(
      env.DB.prepare('INSERT OR IGNORE INTO stock_sector_stats (guild_id, symbol, bucket_start, posts, replies, info, delta, price) VALUES (?, ?, ?, 0, 0, 0, ?, ?)').bind(
        guildId,
        sector.symbol,
        bucketStart,
        fbDelta,
        fbPrice
      )
    );
    await env.DB.batch(fbStmts);
    applied++;
    appliedSyms.add(sector.symbol);
    details.push({ key: sector.symbol, posts: 0, replies: 0, status: 'applied', reason: 'fallback_random', symbol: sector.symbol, name: sector.name, price: fbPrice, delta: fbDelta });
  }

  return { applied, skipped, details };
}

/** FS 大盘单桶处理：窗口内先累积，到窗口末才计算并推进一次价格。
 *  窗口对齐在 UTC 的整窗口边界（6 小时 = 北京 0/6/12/18 点）。 */
async function stepFsIndex(
  env: Env,
  guildId: string,
  sector: StockSector,
  bucketStart: number,
  posts: number,
  messages: number,
  dryRun: boolean
): Promise<{ status: 'accumulating' | 'stepped'; price: number | null; delta: number | null; info: number }> {
  const hours = await getFsWindowHours(env.DB, guildId);
  const windowSec = Math.max(1800, Math.round((hours * 3600) / 1800) * 1800);
  const bucketEnd = bucketStart + 1800;
  // 窗口边界按北京时间对齐（UTC+8），6 小时窗口就是 0/6/12/18 点
  const TZ_OFFSET = 8 * 3600;
  const isWindowEnd = windowSec <= 1800 || (bucketEnd + TZ_OFFSET) % windowSec === 0;
  const series = await getStockSeries(env.DB, guildId, sector.symbol, sector.base_price);
  const last = series[series.length - 1];
  const currentPrice = Number(last.value);

  if (!isWindowEnd) {
    if (dryRun) return { status: 'accumulating', price: null, delta: null, info: 0 };
    await env.DB
      .prepare('INSERT OR IGNORE INTO stock_sector_stats (guild_id, symbol, bucket_start, posts, replies, info, delta, price) VALUES (?, ?, ?, ?, ?, 0, 0, ?)')
      .bind(guildId, sector.symbol, bucketStart, posts, messages, currentPrice)
      .run();
    return { status: 'accumulating', price: null, delta: null, info: 0 };
  }

  // 窗口内的累计：窗口起点 ~ 本桶（含本桶，本桶还没入库）
  const winStart = bucketEnd - windowSec;
  const sumRow = await env.DB
    .prepare('SELECT COALESCE(SUM(posts), 0) AS p, COALESCE(SUM(replies), 0) AS m FROM stock_sector_stats WHERE guild_id = ? AND symbol = ? AND bucket_start >= ? AND bucket_start < ?')
    .bind(guildId, sector.symbol, winStart, bucketStart)
    .all<{ p: number; m: number }>();
  const prevP = Number((sumRow.results ?? [])[0]?.p ?? 0);
  const prevM = Number((sumRow.results ?? [])[0]?.m ?? 0);
  const winPosts = posts + prevP;
  const winMessages = messages + prevM;
  const info = roundValue(FS_POST_WEIGHT * winPosts + winMessages);

  // 基线：前 10 个窗口的同口径信息量
  const histStart = winStart - windowSec * 10;
  const histRows = await env.DB
    .prepare('SELECT bucket_start, posts, replies FROM stock_sector_stats WHERE guild_id = ? AND symbol = ? AND bucket_start >= ? AND bucket_start < ? ORDER BY bucket_start ASC')
    .bind(guildId, sector.symbol, histStart, winStart)
    .all<{ bucket_start: number; posts: number; replies: number }>();
  const perWindow = new Map<number, number>();
  for (const row of histRows.results ?? []) {
    const w = Math.floor(Number(row.bucket_start) / windowSec);
    perWindow.set(w, (perWindow.get(w) ?? 0) + FS_POST_WEIGHT * Number(row.posts) + Number(row.replies));
  }
  const hist = [...perWindow.values()];
  const baseline = hist.length ? hist.reduce((a, b) => a + b, 0) / hist.length : info;

  const cap = Math.max(0, (currentPrice * sector.max_step_pct) / 100);
  const dev = (info - baseline) / Math.max(baseline, 1);
  let delta = currentPrice * sector.factor * dev;
  if (cap > 0) delta = Math.max(-cap, Math.min(cap, delta));
  delta = roundValue(delta);
  const price = roundValue(Math.max(0.1, currentPrice + delta));

  if (dryRun) return { status: 'stepped', price, delta, info };

  const nextSeq = last.seq + 1;
  const stmts: D1PreparedStatement[] = [];
  if (series.length === 1 && series[0].created_at === null) {
    stmts.push(env.DB.prepare('INSERT OR IGNORE INTO stock_points (guild_id, symbol, seq, value, delta) VALUES (?, ?, 0, ?, 0)').bind(guildId, sector.symbol, sector.base_price));
  }
  stmts.push(env.DB.prepare('INSERT INTO stock_points (guild_id, symbol, seq, value, delta) VALUES (?, ?, ?, ?, ?)').bind(guildId, sector.symbol, nextSeq, price, delta));
  stmts.push(
    env.DB.prepare('INSERT OR IGNORE INTO stock_sector_stats (guild_id, symbol, bucket_start, posts, replies, info, delta, price) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(
      guildId,
      sector.symbol,
      bucketStart,
      posts,
      messages,
      info,
      delta,
      price
    )
  );
  await env.DB.batch(stmts);
  return { status: 'stepped', price, delta, info };
}

/** 整桶缺失兜底：上一个 30 分钟桶如果一条记录都没有（热度机器人完全没推），
 *  在桶结束 + 宽限期后按各板块波动上限随机推进一次。
 *  宽限期用来给迟到的真实推送留位置，避免把真实数据判成 duplicate_bucket 丢掉。
 */
export async function fallbackMissingBucket(
  env: Env,
  nowSec: number = Math.floor(Date.now() / 1000),
  graceSec = 600
) : Promise<{ bucketStart: number; applied: { symbol: string; name: string; price: number; delta: number }[] }> {
  const gid = String(env.GUILD_ID || '').trim();
  if (!gid) return { bucketStart: 0, applied: [] };
  const curBucket = Math.floor(nowSec / 1800) * 1800;
  const prevBucket = curBucket - 1800;
  const bucketEnd = prevBucket + 1800;
  if (nowSec < bucketEnd + graceSec) return { bucketStart: prevBucket, applied: [] };
  const sectors = await listSectors(env.DB, gid);
  const applied: { symbol: string; name: string; price: number; delta: number }[] = [];
  let fsWindowSec = 0;
  for (const sector of sectors) {
    if (sector.enabled !== 1) continue;
    if (sector.symbol === FS_SYMBOL) {
      if (!fsWindowSec) {
        const hours = await getFsWindowHours(env.DB, gid);
        fsWindowSec = Math.max(1800, Math.round((hours * 3600) / 1800) * 1800);
      }
      const isWindowEnd = fsWindowSec <= 1800 || (bucketEnd + 8 * 3600) % fsWindowSec === 0;
      if (!isWindowEnd) continue;
    }
    const has = await env.DB
      .prepare('SELECT 1 AS x FROM stock_sector_stats WHERE guild_id = ? AND symbol = ? AND bucket_start = ?')
      .bind(gid, sector.symbol, prevBucket)
      .first<{ x: number }>();
    if (has) continue;
    const series = await getStockSeries(env.DB, gid, sector.symbol, sector.base_price);
    const last = series[series.length - 1];
    const lastPrice = Number(last.value);
    const limitPct = Math.max(0, Number(sector.max_step_pct) || 0);
    const pct = (Math.random() * 2 - 1) * limitPct;
    const rawDelta = roundValue((lastPrice * pct) / 100);
    const price = roundValue(Math.max(0.1, lastPrice + rawDelta));
    const delta = roundValue(price - lastPrice);
    const nextSeq = last.seq + 1;
    const stmts: D1PreparedStatement[] = [];
    if (series.length === 1 && series[0].created_at === null) {
      stmts.push(env.DB.prepare('INSERT OR IGNORE INTO stock_points (guild_id, symbol, seq, value, delta) VALUES (?, ?, 0, ?, 0)').bind(gid, sector.symbol, sector.base_price));
    }
    stmts.push(env.DB.prepare('INSERT INTO stock_points (guild_id, symbol, seq, value, delta) VALUES (?, ?, ?, ?, ?)').bind(gid, sector.symbol, nextSeq, price, delta));
    stmts.push(
      env.DB.prepare('INSERT OR IGNORE INTO stock_sector_stats (guild_id, symbol, bucket_start, posts, replies, info, delta, price) VALUES (?, ?, ?, 0, 0, 0, ?, ?)').bind(
        gid,
        sector.symbol,
        prevBucket,
        delta,
        price
      )
    );
    try {
      await env.DB.batch(stmts);
      applied.push({ symbol: sector.symbol, name: sector.name, price, delta });
    } catch (e) {
      console.error('[stock] fallback bucket write error', sector.symbol, e);
    }
  }
  if (applied.length) console.log(`[stock] fallback bucket ${prevBucket} applied ${applied.length}`);
  return { bucketStart: prevBucket, applied };
}
// ---------------- 推送明细（排查归类/跳过） ----------------
export interface StockPushLogRow {
  id: number;
  bucket_start: number;
  at: number;
  received: number;
  applied: number;
  skipped: number;
  liquidated: number;
  /** 其中属于「缺失数据随机兜底」的数量 */
  fallback: number;
  detail: SectorPushDetail[];
  created_at: string;
}

export async function addStockPushLog(
  db: D1Database,
  guildId: string,
  row: { bucketStart: number; at: number; received: number; applied: number; skipped: number; liquidated: number; fallback?: number; details: SectorPushDetail[] }
): Promise<void> {
  await db
    .prepare('INSERT INTO stock_push_log (guild_id, bucket_start, at, received, applied, skipped, liquidated, fallback, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(guildId, row.bucketStart, row.at, row.received, row.applied, row.skipped, row.liquidated, Math.max(0, Math.trunc(Number(row.fallback ?? 0))), JSON.stringify(row.details))
    .run();
}

export async function listStockPushLog(db: D1Database, guildId: string, limit = 20): Promise<StockPushLogRow[]> {
  const rows = await db
    .prepare('SELECT id, bucket_start, at, received, applied, skipped, liquidated, COALESCE(fallback, 0) AS fallback, detail, created_at FROM stock_push_log WHERE guild_id = ? ORDER BY id DESC LIMIT ?')
    .bind(guildId, Math.max(1, Math.min(100, limit)))
    .all<Omit<StockPushLogRow, 'detail'> & { detail: string }>();
  return (rows.results ?? []).map((r) => {
    let detail: SectorPushDetail[] = [];
    try {
      const parsed = JSON.parse(String(r.detail || '[]'));
      if (Array.isArray(parsed)) detail = parsed as SectorPushDetail[];
    } catch {
      detail = [];
    }
    return { ...r, detail };
  });
}

// ---------------- 交易标的（大盘 + 板块股） ----------------
/** 大盘代码 */
export const MAIN_SYMBOL = 'MAIN';
/** 大盘展示名 */
export const MAIN_NAME = '资历证券';

export interface StockTarget {
  symbol: string;
  name: string;
  base: number;
  enabled: boolean;
}

/** 列出交易标的：第一项固定为大盘，其后为板块股 */
/** 保存板块股展示顺序（完整有序 ID 集合，必须是当前全部板块） */
export async function reorderSectors(db: D1Database, guildId: string, ids: number[]): Promise<{ ok: boolean; error?: string }> {
  const cur = await db.prepare('SELECT id FROM stock_sectors WHERE guild_id = ?').bind(guildId).all<{ id: number }>();
  const current = new Set((cur.results ?? []).map((r) => Number(r.id)));
  if (!Array.isArray(ids) || ids.length !== current.size) return { ok: false, error: `板块集合不完整（共 ${current.size} 个，收到 ${Array.isArray(ids) ? ids.length : 0} 个），请刷新后重试` };
  const seen = new Set<number>();
  for (const id of ids) {
    const n = Number(id);
    if (!Number.isInteger(n) || !current.has(n) || seen.has(n)) return { ok: false, error: '板块 ID 无效、重复或不属于当前服务器' };
    seen.add(n);
  }
  const stmts = ids.map((id, idx) => db.prepare('UPDATE stock_sectors SET sort_order = ? WHERE guild_id = ? AND id = ?').bind(idx + 1, guildId, Number(id)));
  if (stmts.length) await db.batch(stmts);
  return { ok: true };
}
export async function listStockTargets(db: D1Database, guildId: string, onlyEnabled = true): Promise<StockTarget[]> {
  const sectors = await listSectors(db, guildId);
  const out: StockTarget[] = [{ symbol: MAIN_SYMBOL, name: MAIN_NAME, base: STOCK_BASE, enabled: true }];
  for (const s of sectors) {
    const on = s.enabled === 1;
    if (onlyEnabled && !on) continue;
    out.push({ symbol: s.symbol, name: s.name, base: s.base_price, enabled: on });
  }
  return out;
}

/** 解析「股票类型」输入：支持 大盘名 / 板块名 / 板块代码；留空取大盘 */
export async function resolveStockTarget(db: D1Database, guildId: string, raw: unknown): Promise<StockTarget | null> {
  const text = String(raw ?? '').trim();
  const all = await listStockTargets(db, guildId, false);
  if (!text) return all[0];
  const low = text.toLowerCase();
  if (text === MAIN_NAME || text === '大盘' || low === 'main') return all[0];
  const up = text.toUpperCase();
  const bySymbol = all.find((t) => t.symbol.toUpperCase() === up);
  if (bySymbol) return bySymbol;
  const byName = all.find((t) => t.name === text) ?? all.find((t) => t.name.includes(text));
  return byName ?? null;
}

/** 某标的的基准价（地平线） */
export async function getSymbolBase(db: D1Database, guildId: string, symbol: string): Promise<number> {
  if (!symbol || symbol === MAIN_SYMBOL) return STOCK_BASE;
  const row = await db.prepare('SELECT base_price FROM stock_sectors WHERE guild_id = ? AND symbol = ?').bind(guildId, symbol).first<{ base_price: number }>();
  const v = Number(row?.base_price ?? STOCK_BASE);
  return Number.isFinite(v) && v > 0 ? v : STOCK_BASE;
}

/** 某标的的展示名 */
export async function getSymbolName(db: D1Database, guildId: string, symbol: string): Promise<string> {
  if (!symbol || symbol === MAIN_SYMBOL) return MAIN_NAME;
  const row = await db.prepare('SELECT name FROM stock_sectors WHERE guild_id = ? AND symbol = ?').bind(guildId, symbol).first<{ name: string }>();
  return String(row?.name ?? symbol);
}

/** 某标的的当前价（最新走势点） */
export async function getSymbolPrice(env: Env, guildId: string, symbol: string): Promise<number> {
  const base = await getSymbolBase(env.DB, guildId, symbol);
  const series = await getStockSeries(env.DB, guildId, symbol, base);
  const last = series[series.length - 1];
  return Number(last?.value ?? base);
}

/** 某标的的当前序号（走势点序号，用于观望结算计时） */
export async function getSymbolSeq(env: Env, guildId: string, symbol: string): Promise<number> {
  const base = await getSymbolBase(env.DB, guildId, symbol);
  const series = await getStockSeries(env.DB, guildId, symbol, base);
  return Number(series[series.length - 1]?.seq ?? 0);
}

/** 一次取回所有标的的最新价（单条 SQL，避免按标的逐个往返） */
export async function getSymbolPriceMap(db: D1Database, guildId: string): Promise<Map<string, number>> {
  const rows = await db
    .prepare(
      `SELECT symbol, value FROM (
         SELECT symbol, value, ROW_NUMBER() OVER (PARTITION BY symbol ORDER BY seq DESC) AS rn
         FROM stock_points WHERE guild_id = ?
       ) WHERE rn = 1`
    )
    .bind(guildId)
    .all<{ symbol: string; value: number }>();
  const map = new Map<string, number>();
  for (const r of rows.results ?? []) map.set(String(r.symbol), Number(r.value));
  return map;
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

/** 大盘每轮（每次价格推进）交易额度：建仓 + 结算共用一个额度 */
export const MAIN_ROUND_QTY_DEFAULT = 5;

export async function getMainRoundQtyLimit(db: D1Database, guildId: string): Promise<number> {
  const row = await db
    .prepare('SELECT main_round_qty_limit FROM stock_config WHERE guild_id = ?')
    .bind(guildId)
    .first<{ main_round_qty_limit: number }>();
  const v = Number(row?.main_round_qty_limit ?? MAIN_ROUND_QTY_DEFAULT);
  return Number.isInteger(v) && v >= 0 && v <= 100000 ? v : MAIN_ROUND_QTY_DEFAULT;
}

export async function setMainRoundQtyLimit(db: D1Database, guildId: string, limit: number): Promise<void> {
  await db
    .prepare(
      "INSERT INTO stock_config (guild_id, main_round_qty_limit, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(guild_id) DO UPDATE SET main_round_qty_limit = excluded.main_round_qty_limit, updated_at = datetime('now')",
    )
    .bind(guildId, limit)
    .run();
}

/** 手续费门槛：交易额低于该值时不收手续费（0 = 不设门槛） */
export const STOCK_FEE_THRESHOLD_DEFAULT = 0;

export async function getFeeThreshold(db: D1Database, guildId: string): Promise<number> {
  const row = await db.prepare('SELECT fee_threshold FROM stock_config WHERE guild_id = ?').bind(guildId).first<{ fee_threshold: number }>();
  const v = Number(row?.fee_threshold ?? STOCK_FEE_THRESHOLD_DEFAULT);
  return Number.isInteger(v) && v >= 0 ? v : STOCK_FEE_THRESHOLD_DEFAULT;
}

export async function setFeeThreshold(db: D1Database, guildId: string, threshold: number): Promise<void> {
  await db
    .prepare("INSERT INTO stock_config (guild_id, fee_threshold, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(guild_id) DO UPDATE SET fee_threshold = excluded.fee_threshold, updated_at = datetime('now')")
    .bind(guildId, threshold)
    .run();
}

/** 按交易额与门槛计算手续费（精确值，未取整）；交易额未达门槛时为 0 */
export function feeFor(amount: number, percent: number, threshold = 0): number {
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  if (threshold > 0 && amount < threshold) return 0;
  return (amount * percent) / 100;
}

/** 交易额至少 1 资历所需的最小股数（股价很低时不能只买 1 股） */
export function minQuantityForOneUnit(price: number): number {
  if (!Number.isFinite(price) || price <= 0) return 1;
  // 减去极小量，避免 1/0.1 = 10.000000000000002 被 ceil 成 11
  return Math.max(1, Math.ceil(1 / price - 1e-9));
}

// ---------------- 做空配置（保证金比例 + 杠杆范围） ----------------
// 平仓手续费已统一按全局手续费比例收取，fee_lt3 / fee_3_10 / fee_gt10 三个字段仅为兼容旧数据保留，不再参与计算
export interface ShortConfig {
  margin_percent: number;
  /** @deprecated 平仓已不分档，保留仅为兼容旧数据 */
  fee_lt3: number;
  /** @deprecated */
  fee_3_10: number;
  /** @deprecated */
  fee_gt10: number;
  lev_min: number;
  lev_max: number;
}

export const SHORT_DEFAULT: ShortConfig = { margin_percent: 100, fee_lt3: 10, fee_3_10: 7, fee_gt10: 5, lev_min: 1, lev_max: 10 };

function clampInt(v: unknown, min: number, max: number, def: number): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) return def;
  return n;
}

function clampFloat(v: unknown, min: number, max: number, def: number): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) return def;
  return Math.round(n * 100) / 100;
}

export async function getShortConfig(db: D1Database, guildId: string): Promise<ShortConfig> {
  const row = await db
    .prepare('SELECT short_margin_percent, short_fee_lt3, short_fee_3_10, short_fee_gt10, lev_min, lev_max FROM stock_config WHERE guild_id = ?')
    .bind(guildId)
    .first<{ short_margin_percent: number; short_fee_lt3: number; short_fee_3_10: number; short_fee_gt10: number; lev_min: number; lev_max: number }>();
  const levMin = clampFloat(row?.lev_min, 0.1, 100, SHORT_DEFAULT.lev_min);
  let levMax = clampFloat(row?.lev_max, 0.1, 100, SHORT_DEFAULT.lev_max);
  if (levMax < levMin) levMax = levMin;
  return {
    margin_percent: clampInt(row?.short_margin_percent, 10, 100, SHORT_DEFAULT.margin_percent),
    fee_lt3: clampInt(row?.short_fee_lt3, 0, 100, SHORT_DEFAULT.fee_lt3),
    fee_3_10: clampInt(row?.short_fee_3_10, 0, 100, SHORT_DEFAULT.fee_3_10),
    fee_gt10: clampInt(row?.short_fee_gt10, 0, 100, SHORT_DEFAULT.fee_gt10),
    lev_min: levMin,
    lev_max: levMax,
  };
}

export async function setShortConfig(db: D1Database, guildId: string, cfg: ShortConfig): Promise<void> {
  await db
    .prepare(
      "INSERT INTO stock_config (guild_id, short_margin_percent, short_fee_lt3, short_fee_3_10, short_fee_gt10, lev_min, lev_max, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now')) ON CONFLICT(guild_id) DO UPDATE SET short_margin_percent = excluded.short_margin_percent, short_fee_lt3 = excluded.short_fee_lt3, short_fee_3_10 = excluded.short_fee_3_10, short_fee_gt10 = excluded.short_fee_gt10, lev_min = excluded.lev_min, lev_max = excluded.lev_max, updated_at = datetime('now')"
    )
    .bind(guildId, cfg.margin_percent, cfg.fee_lt3, cfg.fee_3_10, cfg.fee_gt10, cfg.lev_min, cfg.lev_max)
    .run();
}

// ---------------- 敞口上限（单账户在单标的的最大持仓张数） ----------------
/** 所有数值都可在后台「敞口上限」板块里改，0 统一表示不限制 / 关闭 */
export interface ExposureConfig {
  /** 大盘（MAIN）单账户持仓上限，张 */
  main: number;
  /** 板块股单账户持仓上限，张（单个板块可在板块配置里覆盖） */
  sector: number;
  /** 占流通量比例上限，%（0 = 关闭；与上面的绝对上限同时生效时取小） */
  ratio: number;
  /** 流通量基数，张（流通量 = max(实际总持仓, 基数)） */
  float_base: number;
  /** 做空名义额上限，资历（0 = 不限；按 张数 × 现价 计） */
  short_cap: number;
  /** 板块股每轮交易额度，张（0 = 不限；单个板块可在板块配置里覆盖） */
  sector_round_qty: number;
}

export const EXPOSURE_DEFAULT: ExposureConfig = { main: 0, sector: 0, ratio: 0, float_base: 0, short_cap: 0, sector_round_qty: 0 };

const EXPOSURE_MAX_QTY = 1000000;
const EXPOSURE_MAX_RATIO = 100;
const EXPOSURE_MAX_AMOUNT = 100000000;

function clampCfgInt(v: unknown, min: number, max: number, def: number): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) return def;
  return n;
}

export async function getExposureConfig(db: D1Database, guildId: string): Promise<ExposureConfig> {
  const row = await db
    .prepare(
      'SELECT exposure_cap_main, exposure_cap_sector, exposure_cap_ratio, exposure_float_base, short_exposure_cap, sector_round_qty_limit FROM stock_config WHERE guild_id = ?'
    )
    .bind(guildId)
    .first<{
      exposure_cap_main: number;
      exposure_cap_sector: number;
      exposure_cap_ratio: number;
      exposure_float_base: number;
      short_exposure_cap: number;
      sector_round_qty_limit: number;
    }>();
  return {
    main: clampCfgInt(row?.exposure_cap_main, 0, EXPOSURE_MAX_QTY, EXPOSURE_DEFAULT.main),
    sector: clampCfgInt(row?.exposure_cap_sector, 0, EXPOSURE_MAX_QTY, EXPOSURE_DEFAULT.sector),
    ratio: clampCfgInt(row?.exposure_cap_ratio, 0, EXPOSURE_MAX_RATIO, EXPOSURE_DEFAULT.ratio),
    float_base: clampCfgInt(row?.exposure_float_base, 0, EXPOSURE_MAX_QTY, EXPOSURE_DEFAULT.float_base),
    short_cap: clampCfgInt(row?.short_exposure_cap, 0, EXPOSURE_MAX_AMOUNT, EXPOSURE_DEFAULT.short_cap),
    sector_round_qty: clampCfgInt(row?.sector_round_qty_limit, 0, EXPOSURE_MAX_QTY, EXPOSURE_DEFAULT.sector_round_qty),
  };
}

export async function setExposureConfig(db: D1Database, guildId: string, cfg: ExposureConfig): Promise<void> {
  await db
    .prepare(
      'INSERT INTO stock_config (guild_id, exposure_cap_main, exposure_cap_sector, exposure_cap_ratio, exposure_float_base, short_exposure_cap, sector_round_qty_limit, updated_at)' +
        " VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))" +
        ' ON CONFLICT(guild_id) DO UPDATE SET exposure_cap_main = excluded.exposure_cap_main, exposure_cap_sector = excluded.exposure_cap_sector,' +
        ' exposure_cap_ratio = excluded.exposure_cap_ratio, exposure_float_base = excluded.exposure_float_base,' +
        ' short_exposure_cap = excluded.short_exposure_cap, sector_round_qty_limit = excluded.sector_round_qty_limit, updated_at = datetime(\'now\')'
    )
    .bind(guildId, cfg.main, cfg.sector, cfg.ratio, cfg.float_base, cfg.short_cap, cfg.sector_round_qty)
    .run();
}

/** 该标的当前全服持仓总量（张），用于按比例算上限 */
export async function getSymbolFloat(db: D1Database, guildId: string, symbol: string): Promise<number> {
  const row = await db
    .prepare('SELECT COALESCE(SUM(quantity), 0) AS q FROM stock_holdings WHERE guild_id = ? AND symbol = ? AND quantity > 0')
    .bind(guildId, symbol)
    .first<{ q: number }>();
  return Math.max(0, Number(row?.q ?? 0));
}

/** 绝对上限 + 比例上限取小；都关闭时返回 0（不限制） */
export function computeExposureCap(absolute: number, ratioPercent: number, floatQty: number, floatBase: number): number {
  const absCap = Math.max(0, Math.trunc(absolute));
  if (ratioPercent <= 0) return absCap;
  const float = Math.max(floatQty, Math.max(0, Math.trunc(floatBase)));
  if (float <= 0) return absCap;
  const ratioCap = Math.max(1, Math.ceil((float * ratioPercent) / 100));
  return absCap > 0 ? Math.min(absCap, ratioCap) : ratioCap;
}

// ---------------- 累计已实现盈利税（日 / 周两套梯度，档位数量任意） ----------------
export interface TaxTier {
  /** 起征档位：累计已实现净利润达到该值（≥）时，适用该档税率（字段名沿用旧名 upto） */
  upto: number;
  /** 落在该档时的税率（%） */
  rate: number;
}

export interface TaxConfig {
  day: TaxTier[];
  week: TaxTier[];
}

export const TAX_DEFAULT: TaxConfig = { day: [], week: [] };
export const TAX_MAX_TIERS = 12;
export const TAX_MAX_LIMIT = 1000000000;

/** 规范化：丢弃非法档位，按起征档位升序；税率沿用“达到该档位后按该档税率” */
export function normalizeTiers(raw: unknown): TaxTier[] {
  if (!Array.isArray(raw)) return [];
  const out: TaxTier[] = [];
  const seen = new Set<number>();
  for (const item of raw.slice(0, TAX_MAX_TIERS)) {
    const src = item as Record<string, unknown> | null;
    if (!src || typeof src !== 'object') continue;
    const upto = Number(src.upto);
    const rate = Number(src.rate);
    if (!Number.isInteger(upto) || upto < 1 || upto > TAX_MAX_LIMIT) continue;
    if (!Number.isInteger(rate) || rate < 0 || rate > 100) continue;
    if (seen.has(upto)) continue;
    seen.add(upto);
    out.push({ upto, rate });
  }
  return out.sort((a, b) => a.upto - b.upto);
}

export function parseTaxConfig(raw: unknown): TaxConfig {
  if (!raw) return TAX_DEFAULT;
  let obj: unknown = raw;
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) return TAX_DEFAULT;
    try {
      obj = JSON.parse(text);
    } catch {
      return TAX_DEFAULT;
    }
  }
  if (!obj || typeof obj !== 'object') return TAX_DEFAULT;
  const src = obj as Record<string, unknown>;
  return { day: normalizeTiers(src.day), week: normalizeTiers(src.week) };
}

export function taxConfigJson(cfg: TaxConfig): string {
  const clean = { day: normalizeTiers(cfg.day), week: normalizeTiers(cfg.week) };
  if (!clean.day.length && !clean.week.length) return '';
  return JSON.stringify(clean);
}

/** 累计利润达到哪一档（累计 ≥ 档位值），取满足条件的最高档税率（%）；未达最低档/空梯度 = 0% */
export function taxRateAt(cumulative: number, tiers: TaxTier[]): number {
  if (!tiers.length) return 0;
  const cum = Number.isFinite(cumulative) ? cumulative : 0;
  let rate = 0;
  for (const t of tiers) {
    if (t.upto > 0 && cum >= t.upto) rate = t.rate;
  }
  return rate;
}

/** 税额 = 本次净利润 × max(日档税率, 周档税率)，亏损/免税时为 0
 *
 * 注意 profit 传的是**扣掉手续费之后的净利润**（价差利润 − 手续费），手续费可抵税：
 * 「赚 10 但交了 11 手续费」的单子净利润为 −1，不征税，并会拉低后续累计档位。
 */
export function taxForRealized(profit: number, cumDay: number, cumWeek: number, cfg: TaxConfig): { rate: number; tax: number } {
  if (!Number.isFinite(profit) || profit <= 0) return { rate: 0, tax: 0 };
  const rate = Math.max(taxRateAt(cumDay, cfg.day), taxRateAt(cumWeek, cfg.week));
  if (rate <= 0) return { rate: 0, tax: 0 };
  const tax = Math.min(Math.round((profit * rate) / 100), Math.round(profit));
  return { rate, tax };
}

/** 日 / 周梯度的人话描述（攻略与审计用） */
export function taxTiersText(tiers: TaxTier[]): string {
  if (!tiers.length) return '未启用';
  const parts: string[] = [];
  for (const t of tiers) {
    if (t.upto > 0) parts.push(`累计达到 ${t.upto} 收 ${t.rate}%`);
  }
  return parts.length ? `未达最低档不征税；${parts.join('、')}` : '未启用';
}

export async function getTaxConfig(db: D1Database, guildId: string): Promise<TaxConfig> {
  const row = await db.prepare('SELECT stock_tax_config FROM stock_config WHERE guild_id = ?').bind(guildId).first<{ stock_tax_config: string | null }>();
  return parseTaxConfig(row?.stock_tax_config);
}

export async function setTaxConfig(db: D1Database, guildId: string, cfg: TaxConfig): Promise<void> {
  await db
    .prepare(
      "INSERT INTO stock_config (guild_id, stock_tax_config, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(guild_id) DO UPDATE SET stock_tax_config = excluded.stock_tax_config, updated_at = datetime('now')"
    )
    .bind(guildId, taxConfigJson(cfg))
    .run();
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

// ---------------- 频道播报 ----------------
export async function getBroadcastChannel(db: D1Database, guildId: string): Promise<string> {
  const row = await db.prepare('SELECT broadcast_channel_id FROM stock_config WHERE guild_id = ?').bind(guildId).first<{ broadcast_channel_id: string }>();
  return String(row?.broadcast_channel_id ?? '').trim();
}

export async function setBroadcastChannel(db: D1Database, guildId: string, channelId: string): Promise<void> {
  await db
    .prepare("INSERT INTO stock_config (guild_id, broadcast_channel_id, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(guild_id) DO UPDATE SET broadcast_channel_id = excluded.broadcast_channel_id, updated_at = datetime('now')")
    .bind(guildId, channelId)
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
  kind: 'TREND' | 'FEE' | 'NEWS',
  content: string,
  extra: { delta?: number | null; feeBefore?: number | null; feeAfter?: number | null } = {}
): Promise<void> {
  await db
    .prepare('INSERT INTO stock_news (guild_id, kind, delta, fee_before, fee_after, content) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(guildId, kind, extra.delta ?? null, extra.feeBefore ?? null, extra.feeAfter ?? null, content)
    .run();
}

/** 按页取新闻（历史新闻指令用）：返回当前页 + 总数 */
export async function listStockNewsPage(
  db: D1Database,
  guildId: string,
  page: number,
  pageSize = 10
): Promise<{ items: StockNewsRow[]; total: number; page: number; totalPages: number }> {
  const size = Math.max(1, Math.min(20, Math.trunc(pageSize) || 10));
  const cnt = await db.prepare('SELECT COUNT(*) AS n FROM stock_news WHERE guild_id = ?').bind(guildId).first<{ n: number }>();
  const total = Number(cnt?.n ?? 0);
  const totalPages = Math.max(1, Math.ceil(total / size));
  let p = Number.isFinite(page) ? Math.trunc(page) : 0;
  if (p < 0) p = 0;
  if (p > totalPages - 1) p = totalPages - 1;
  const rows = await db
    .prepare('SELECT id, kind, delta, fee_before, fee_after, content, created_at FROM stock_news WHERE guild_id = ? ORDER BY id DESC LIMIT ? OFFSET ?')
    .bind(guildId, size, p * size)
    .all<StockNewsRow>();
  return { items: rows.results ?? [], total, page: p, totalPages };
}

export async function listStockNews(db: D1Database, guildId: string, limit = 20): Promise<StockNewsRow[]> {
  const rows = await db
    .prepare('SELECT id, kind, delta, fee_before, fee_after, content, created_at FROM stock_news WHERE guild_id = ? ORDER BY id DESC LIMIT ?')
    .bind(guildId, Math.max(1, Math.min(100, limit)))
    .all<StockNewsRow>();
  return rows.results ?? [];
}
/** 断流检测：热度机器人超过 N 分钟没推成功数据时，在推送明细里插一条告警。
 *  由定时任务每 5 分钟调用一次；为避免刷屏，30 分钟内只插一条。 */
export const STOCK_PUSH_STALL_MINUTES = 45;

export async function checkStockPushStall(env: Env): Promise<{ stalled: boolean; minutes: number }> {
  const gid = String(env.GUILD_ID || '').trim();
  if (!gid) return { stalled: false, minutes: 0 };
  const last = await env.DB
    .prepare('SELECT MAX(created_at) AS t FROM stock_push_log WHERE guild_id = ? AND applied > 0')
    .bind(gid)
    .first<{ t: string | null }>();
  const raw = String(last?.t ?? '').trim();
  const lastAt = raw ? Date.parse(raw.replace(' ', 'T') + 'Z') : 0;
  const minutes = lastAt ? Math.floor((Date.now() - lastAt) / 60000) : 9999;
  if (minutes < STOCK_PUSH_STALL_MINUTES) return { stalled: false, minutes };
  // 30 分钟内已经告警过就不再插，避免每 5 分钟刷一条
  const recent = await env.DB
    .prepare("SELECT 1 AS x FROM stock_push_log WHERE guild_id = ? AND detail LIKE '%stalled%' AND created_at >= datetime('now', '-30 minutes') LIMIT 1")
    .bind(gid)
    .first<{ x: number }>();
  if (recent) return { stalled: true, minutes };
  const nowSec = Math.floor(Date.now() / 1000);
  await addStockPushLog(env.DB, gid, {
    bucketStart: Math.floor(nowSec / 1800) * 1800,
    at: nowSec,
    received: 0,
    applied: 0,
    skipped: 0,
    liquidated: 0,
    details: [
      {
        key: '断流告警',
        posts: 0,
        replies: 0,
        status: 'skipped',
        reason: 'stalled',
        symbol: '',
        name: `已 ${minutes} 分钟没收到热度推送`,
        price: null,
        delta: null,
      },
    ],
  });
  return { stalled: true, minutes };
}
/** 取某个标的的手续费配置：板块股可单独设置，未设置则继承全局 */
export async function getSymbolFeeConfig(env: Env, guildId: string, symbol: string): Promise<{ percent: number; threshold: number }> {
  const [cfgRes, secRes] = await env.DB.batch([
    env.DB.prepare('SELECT fee_percent, fee_threshold, sector_fee_percent, sector_fee_threshold FROM stock_config WHERE guild_id = ?').bind(guildId),
    env.DB.prepare('SELECT fee_percent, fee_threshold FROM stock_sectors WHERE guild_id = ? AND symbol = ?').bind(guildId, symbol || MAIN_SYMBOL),
  ]);
  const cfgRow = ((cfgRes.results ?? [])[0] ?? {}) as { fee_percent?: number | null; fee_threshold?: number | null; sector_fee_percent?: number | null; sector_fee_threshold?: number | null };
  const pickPct = (v: unknown, fallback: number) => {
    const n = v == null ? null : Number(v);
    return n != null && Number.isInteger(n) && n >= STOCK_FEE_MIN && n <= STOCK_FEE_MAX ? n : fallback;
  };
  const pickTh = (v: unknown, fallback: number) => {
    const n = v == null ? null : Number(v);
    return n != null && Number.isInteger(n) && n >= 0 ? n : fallback;
  };
  const globalPercent = pickPct(cfgRow.fee_percent, STOCK_FEE_DEFAULT);
  const globalThreshold = pickTh(cfgRow.fee_threshold, STOCK_FEE_THRESHOLD_DEFAULT);
  if (!symbol || symbol === MAIN_SYMBOL) return { percent: globalPercent, threshold: globalThreshold };
  // 板块股：单个板块的设置 > 板块股默认 > 大盘全局
  const sectorPercent = pickPct(cfgRow.sector_fee_percent, globalPercent);
  const sectorThreshold = pickTh(cfgRow.sector_fee_threshold, globalThreshold);
  const secRow = ((secRes.results ?? [])[0] ?? {}) as { fee_percent?: number | null; fee_threshold?: number | null };
  return {
    percent: pickPct(secRow.fee_percent, sectorPercent),
    threshold: pickTh(secRow.fee_threshold, sectorThreshold),
  };
}

/** 板块股默认手续费（板块整体，NULL = 跟随大盘全局） */
export async function getSectorFeeDefaults(db: D1Database, guildId: string): Promise<{ percent: number | null; threshold: number | null }> {
  const row = await db.prepare('SELECT sector_fee_percent, sector_fee_threshold FROM stock_config WHERE guild_id = ?').bind(guildId).first<{ sector_fee_percent: number | null; sector_fee_threshold: number | null }>();
  return {
    percent: row?.sector_fee_percent == null ? null : Number(row.sector_fee_percent),
    threshold: row?.sector_fee_threshold == null ? null : Number(row.sector_fee_threshold),
  };
}

export async function setSectorFeeDefaults(db: D1Database, guildId: string, percent: number | null, threshold: number | null): Promise<void> {
  await db
    .prepare("INSERT INTO stock_config (guild_id, sector_fee_percent, sector_fee_threshold, updated_at) VALUES (?, ?, ?, datetime('now')) ON CONFLICT(guild_id) DO UPDATE SET sector_fee_percent = excluded.sector_fee_percent, sector_fee_threshold = excluded.sector_fee_threshold, updated_at = datetime('now')")
    .bind(guildId, percent, threshold)
    .run();
}
