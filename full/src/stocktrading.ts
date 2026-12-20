/** 资历证券交易：建仓 / 结算（做多）；保证金空头做空。支持大盘与板块股（按 symbol 隔离） */
import type { Env } from './types';
import { getActiveVip } from './vip';
import { accountDelta, commitRequired, rejectIf, requireChange } from './settlement';
import { commitTrade, tradeConflict, realizedTotalsSql } from './stock-settlement';
import {
FS_SYMBOL,
getFeePercent,
getFeeThreshold,
getSymbolFeeConfig,
feeFor,
minQuantityForOneUnit,
getShortConfig,
getSymbolPrice,
getMainRoundQtyLimit,
getExposureConfig,
getSymbolFloat,
computeExposureCap,
getTaxConfig,
taxForRealized,
STOCK_BASE,
MAIN_SYMBOL,
MAIN_NAME,
} from './stock';
import { getBalance } from './seniority';
import { roundAmount, roundAmountAtLeastOne } from './money';

export interface TradeResult {
  ok: boolean;
  message: string;
  symbol?: string;
  stockName?: string;
  price?: number;
  quantity?: number;
  amount?: number;
  balance?: number;
  holdings?: number;
  fee?: number;
  base?: number;
  feePercent?: number;
  /** 累计已实现盈利税（做多结算 / 做空平仓时可能产生） */
  tax?: number;
  taxRate?: number;
  profit?: number;
}

/** 每轮额度：每次价格推进（stock_points.seq）内，建仓 + 结算合计最多 N 张 */
interface RoundQuotaState {
  ok: boolean;
  message: string;
  seq: number;
  limit: number;
  used: number;
}

/** MAIN 用大盘额度；板块股优先用该板块自己的额度，没配（0）就用板块全局额度 */
async function roundQtyLimitFor(env: Env, guildId: string, symbol: string): Promise<number> {
  if (!symbol || symbol === MAIN_SYMBOL) return getMainRoundQtyLimit(env.DB, guildId);
  const row = await env.DB
    .prepare(
      'SELECT COALESCE((SELECT round_qty_limit FROM stock_sectors WHERE guild_id = ? AND symbol = ?), 0) AS sector_limit,' +
        ' COALESCE((SELECT sector_round_qty_limit FROM stock_config WHERE guild_id = ?), 0) AS global_limit'
    )
    .bind(guildId, symbol, guildId)
    .first<{ sector_limit: number; global_limit: number }>();
  const own = Number(row?.sector_limit ?? 0);
  return own > 0 ? own : Number(row?.global_limit ?? 0);
}

async function readRoundQuota(env: Env, guildId: string, userId: string, symbol: string): Promise<{ seq: number; limit: number; used: number }> {
  const [seqRow, limit] = await Promise.all([
    env.DB.prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM stock_points WHERE guild_id = ? AND symbol = ?').bind(guildId, symbol).first<{ seq: number }>(),
    roundQtyLimitFor(env, guildId, symbol),
  ]);
  const seq = Number(seqRow?.seq ?? 0);
  const usedRow = await env.DB
    .prepare('SELECT COALESCE(used, 0) AS used FROM stock_trade_quota WHERE guild_id = ? AND user_id = ? AND symbol = ? AND seq = ?')
    .bind(guildId, userId, symbol, seq)
    .first<{ used: number }>();
  return { seq, limit, used: Number(usedRow?.used ?? 0) };
}

/** 交易前检查每轮额度；limit <= 0 表示不限制 */
export async function checkRoundQuota(env: Env, guildId: string, userId: string, symbol: string, quantity: number): Promise<RoundQuotaState> {
  const { seq, limit, used } = await readRoundQuota(env, guildId, userId, symbol);
  if (limit <= 0) return { ok: true, message: '', seq, limit, used };
  if (used + quantity > limit) {
    return {
      ok: false,
      message:
        `每轮价格变动后最多操作 ${limit} 张（建仓 + 结算共用一个额度）：本轮已用 ${used}/${limit} 张，本次请求 ${quantity} 张。\n` +
        '等下一次价格变动后额度重置。',
      seq,
      limit,
      used,
    };
  }
  return { ok: true, message: '', seq, limit, used };
}



/** 单账户敞口上限（张）：绝对上限与「占流通比例」上限取小；0 = 不限制 */
export async function exposureCapFor(env: Env, guildId: string, symbol: string): Promise<number> {
  const cfg = await getExposureConfig(env.DB, guildId);
  if (cfg.main <= 0 && cfg.sector <= 0 && cfg.ratio <= 0) return 0;
  let base = 0;
  // FS 大盘照搬现有大盘的敞口上限
  if (symbol === MAIN_SYMBOL || symbol === FS_SYMBOL) {
    base = cfg.main;
  } else {
    const row = await env.DB
      .prepare('SELECT COALESCE(exposure_cap, 0) AS cap FROM stock_sectors WHERE guild_id = ? AND symbol = ?')
      .bind(guildId, symbol)
      .first<{ cap: number }>();
    const own = Number(row?.cap ?? 0);
    base = own > 0 ? own : cfg.sector;
  }
  if (base <= 0 && cfg.ratio <= 0) return 0;
  const floatQty = await getSymbolFloat(env.DB, guildId, symbol);
  return computeExposureCap(base, cfg.ratio, floatQty, cfg.float_base);
}

export interface ExposureState {
  ok: boolean;
  message: string;
  cap: number;
  hold: number;
  /** 做空：VIP 上限提升是否起了作用（用于扣次数） */
  vipCapUsed?: boolean;
  vipCardId?: number | null;
}

/** 建仓前检查敞口上限：撞上限只禁止加仓，允许减仓 */
export async function checkLongExposure(env: Env, guildId: string, userId: string, symbol: string, quantity: number): Promise<ExposureState> {
  const cap = await exposureCapFor(env, guildId, symbol);
  if (cap <= 0) return { ok: true, message: '', cap, hold: 0 };
  const hold = await getHoldings(env, guildId, userId, symbol);
  if (hold + quantity > cap) {
    return {
      ok: false,
      message:
        `已达敞口上限：单账户最多持有 ${cap} 张，你当前 ${hold} 张，本次要买 ${quantity} 张。\n` +
        '超出上限后只能减仓，不能再加仓。',
      cap,
      hold,
    };
  }
  return { ok: true, message: '', cap, hold };
}

/** 开空前检查做空敞口：按名义额（张数 × 现价）计，0 = 不限制 */
export async function checkShortExposure(env: Env, guildId: string, userId: string, symbol: string, quantity: number, price: number): Promise<ExposureState> {
  const cfg = await getExposureConfig(env.DB, guildId);
  const baseCap = cfg.short_cap;
  if (baseCap <= 0) return { ok: true, message: '', cap: 0, hold: 0, vipCapUsed: false, vipCardId: null };
  // VIP 卡：做空名义额上限按固定值增加（只对配置了上限的生効）
  const vip = await getActiveVip(env.DB, guildId, userId);
  const cap = baseCap + Math.max(0, vip.shortCapAdd);
  const open = await getShortQuantity(env, guildId, userId, symbol);
  const nextNotional = (open + quantity) * price;
  if (nextNotional > cap) {
    return {
      ok: false,
      message:
        `已达做空敞口上限：单账户空头名义额最多 ${cap} 资历（张数 × 现价）。\n` +
        `你当前空头 ${open} 张，本次开空 ${quantity} 张后为 ${Math.round(nextNotional)} 资历。`,
      cap,
      hold: open,
      vipCapUsed: false,
      vipCardId: null,
    };
  }
  // 上限提升确实起了作用（没有 VIP 就过不了）才算「享受到优惠」
  const vipCapUsed = nextNotional > baseCap;
  return { ok: true, message: '', cap, hold: open, vipCapUsed, vipCardId: vipCapUsed ? vip.capCardId : null };
}

/** 当日 / 本周累计已实现盈利（资历，含亏损为负） */
async function realizedCumulative(env: Env, guildId: string, userId: string): Promise<{ day: number; week: number }> {
  const row = await env.DB
    .prepare(realizedTotalsSql)
    .bind(guildId, userId)
    .first<{ day: number; week: number }>();
  return { day: Number(row?.day ?? 0), week: Number(row?.week ?? 0) };
}

/** 供 /股票信息 使用：当日 / 本周累计已实现净利润 */
export async function getRealizedCumulative(env: Env, guildId: string, userId: string): Promise<{ day: number; week: number }> {
  return realizedCumulative(env, guildId, userId);
}

/** 单个标的的额度 / 敞口状态（给 /股票信息 展示用） */
export interface SymbolLimitState {
  /** 每轮额度（张，0 = 不限） */
  quotaLimit: number;
  /** 本轮已用（张） */
  quotaUsed: number;
  /** 敞口上限（张，0 = 不限） */
  cap: number;
}

/** 一次批量取回多个标的的额度 / 敞口状态（固定 5 次查询，不随标的数量增长） */
export async function getSymbolLimitStates(env: Env, guildId: string, userId: string, symbols: string[]): Promise<Map<string, SymbolLimitState>> {
  const out = new Map<string, SymbolLimitState>();
  if (!symbols.length) return out;
  const cfg = await getExposureConfig(env.DB, guildId);
  const [mainLimitRow, sectorRows, floatRows, seqRows, usedRows] = await Promise.all([
    env.DB.prepare('SELECT COALESCE(main_round_qty_limit, 5) AS lim FROM stock_config WHERE guild_id = ?').bind(guildId).first<{ lim: number }>(),
    env.DB.prepare('SELECT symbol, COALESCE(round_qty_limit, 0) AS rq, COALESCE(exposure_cap, 0) AS cap FROM stock_sectors WHERE guild_id = ?').bind(guildId).all<{ symbol: string; rq: number; cap: number }>(),
    env.DB
      .prepare('SELECT symbol, COALESCE(SUM(quantity), 0) AS q FROM stock_holdings WHERE guild_id = ? AND quantity > 0 GROUP BY symbol')
      .bind(guildId)
      .all<{ symbol: string; q: number }>(),
    env.DB.prepare('SELECT symbol, COALESCE(MAX(seq), 0) AS seq FROM stock_points WHERE guild_id = ? GROUP BY symbol').bind(guildId).all<{ symbol: string; seq: number }>(),
    env.DB
      .prepare('SELECT symbol, seq, COALESCE(used, 0) AS used FROM stock_trade_quota WHERE guild_id = ? AND user_id = ?')
      .bind(guildId, userId)
      .all<{ symbol: string; seq: number; used: number }>(),
  ]);
  const mainLimit = Number(mainLimitRow?.lim ?? 5);
  const sectorMap = new Map((sectorRows.results ?? []).map((r) => [String(r.symbol), { rq: Number(r.rq), cap: Number(r.cap) }]));
  const floatMap = new Map((floatRows.results ?? []).map((r) => [String(r.symbol), Number(r.q)]));
  const seqMap = new Map((seqRows.results ?? []).map((r) => [String(r.symbol), Number(r.seq)]));
  const usedMap = new Map((usedRows.results ?? []).map((r) => [`${r.symbol}|${Number(r.seq)}`, Number(r.used)]));
  for (const symbol of symbols) {
    const isMain = symbol === MAIN_SYMBOL;
    const sec = sectorMap.get(symbol);
    const quotaLimit = isMain ? mainLimit : (sec && sec.rq > 0 ? sec.rq : cfg.sector_round_qty);
    const seq = seqMap.get(symbol) ?? 0;
    const quotaUsed = quotaLimit > 0 ? usedMap.get(`${symbol}|${seq}`) ?? 0 : 0;
    const base = isMain ? cfg.main : (sec && sec.cap > 0 ? sec.cap : cfg.sector);
    const cap = base <= 0 && cfg.ratio <= 0 ? 0 : computeExposureCap(base, cfg.ratio, floatMap.get(symbol) ?? 0, cfg.float_base);
    out.set(symbol, { quotaLimit, quotaUsed, cap });
  }
  return out;
}

/** 结算 / 平仓后：算累计税并落库（亏损也记，用于后续抵扣档位） */
async function settleRealizedTax(
  env: Env,
  guildId: string,
  userId: string,
  symbol: string,
  quantity: number,
  price: number,
  profit: number,
  taxCut = 0,
): Promise<{ tax: number; rate: number; vipUsed: boolean; taxStatements: D1PreparedStatement[] }> {
  const cfg = await getTaxConfig(env.DB, guildId);
  const cum = await realizedCumulative(env, guildId, userId);
  const base = taxForRealized(profit, cum.day, cum.week, cfg);
  let rate = base.rate;
  let tax = base.tax;
  let vipUsed = false;
  if (tax > 0 && taxCut > 0) {
    // VIP 卡：每个分段的边际税率按百分点直减，再按相同分段规则重算税额；只有实际少交税才消耗次数。
    const discounted = taxForRealized(profit, cum.day, cum.week, cfg, taxCut);
    if (discounted.tax < tax) {
      vipUsed = true;
      rate = discounted.rate;
      tax = discounted.tax;
    }
  }
  const taxStatements = [
    rejectIf(env.DB, `NOT EXISTS (SELECT 1 FROM (${realizedTotalsSql}) WHERE day=? AND week=?)`)
      .bind(guildId, userId, cum.day, cum.week),
    env.DB.prepare('INSERT INTO stock_realized (guild_id,user_id,symbol,quantity,price,profit,tax) VALUES (?,?,?,?,?,?,?)')
      .bind(guildId,userId,symbol,quantity,price,Math.round(profit*100)/100,tax),
    requireChange(env.DB),
  ];
  return { tax, rate, vipUsed, taxStatements };
}

export async function getHoldings(env: Env, guildId: string, userId: string, symbol = MAIN_SYMBOL): Promise<number> {
  const row = await env.DB.prepare('SELECT quantity FROM stock_holdings WHERE guild_id = ? AND user_id = ? AND symbol = ?').bind(guildId, userId, symbol).first<{ quantity: number }>();
  return Number(row?.quantity ?? 0);
}

/** 当前用户在各标的的持仓（只返回有持仓的） */
export async function listHoldings(env: Env, guildId: string, userId: string): Promise<{ symbol: string; quantity: number }[]> {
  const rows = await env.DB
    .prepare('SELECT symbol, quantity FROM stock_holdings WHERE guild_id = ? AND user_id = ? AND quantity > 0')
    .bind(guildId, userId)
    .all<{ symbol: string; quantity: number }>();
  return (rows.results ?? []).map((r) => ({ symbol: String(r.symbol || MAIN_SYMBOL), quantity: Number(r.quantity) }));
}

/** 一次取回交易标的的名称 / 基准价 / 现价（单条 SQL，替代 3 次往返） */
interface TradeTarget {
  name: string;
  base: number;
  price: number;
}

async function loadTradeTarget(env: Env, guildId: string, symbol: string): Promise<TradeTarget> {
  if (!symbol || symbol === MAIN_SYMBOL) {
    const row = await env.DB
      .prepare('SELECT value FROM stock_points WHERE guild_id = ? AND symbol = ? ORDER BY seq DESC LIMIT 1')
      .bind(guildId, MAIN_SYMBOL)
      .first<{ value: number }>();
    return { name: MAIN_NAME, base: STOCK_BASE, price: row ? Number(row.value) : STOCK_BASE };
  }
  const row = await env.DB
    .prepare(
      `SELECT s.name AS name, s.base_price AS base_price,
              (SELECT p.value FROM stock_points p
                WHERE p.guild_id = s.guild_id AND p.symbol = s.symbol
                ORDER BY p.seq DESC LIMIT 1) AS price
         FROM stock_sectors s WHERE s.guild_id = ? AND s.symbol = ?`
    )
    .bind(guildId, symbol)
    .first<{ name: string; base_price: number; price: number | null }>();
  const base = Number(row?.base_price ?? STOCK_BASE) > 0 ? Number(row?.base_price) : STOCK_BASE;
  return { name: String(row?.name ?? symbol), base, price: row?.price == null ? base : Number(row.price) };
}

/** 建仓：花费 = 四舍五入(数量 × 现价)（不足 1 按 1 算），买入不收手续费 */
export async function buySecurities(env: Env, guildId: string, userId: string, quantity: number, symbol = MAIN_SYMBOL): Promise<TradeResult> {
  if (!Number.isInteger(quantity) || quantity < 1) return { ok: false, message: '建仓数量须为正整数' };
  if (quantity > 1000000) return { ok: false, message: '建仓数量过大' };
  const quota = await checkRoundQuota(env, guildId, userId, symbol, quantity);
  if (!quota.ok) return { ok: false, message: quota.message, symbol, quantity };
  const { name: stockName, price } = await loadTradeTarget(env, guildId, symbol);
  const exposure = await checkLongExposure(env, guildId, userId, symbol, quantity);
  if (!exposure.ok) return { ok: false, message: exposure.message, symbol, stockName, price, quantity, holdings: exposure.hold };
  // 交易额至少要 1 资历，否则不允许下单（股价 0.1 时至少 10 股）
  const minQty = minQuantityForOneUnit(price);
  if (quantity < minQty) {
    return { ok: false, message: `交易额不足 1 资历：现价 ${price}，至少要买 ${minQty} 证券`, symbol, stockName, price, quantity: minQty };
  }
  const costOf = (q: number) => roundAmountAtLeastOne(q * price);
  const cost = costOf(quantity);
  const d = await commitTrade(env.DB,guildId,userId,symbol,quantity,quota,[],[
    ...accountDelta(env.DB,guildId,userId,-cost,`股票建仓 ${stockName} ${quantity} 证券 @ ${price}`, 'STOCK_BUY', null),
    env.DB.prepare(
      "INSERT INTO stock_holdings (guild_id, user_id, symbol, quantity, avg_cost, updated_at) VALUES (?, ?, ?, ?, ?, datetime('now'))" +
        ' ON CONFLICT(guild_id, user_id, symbol) DO UPDATE SET' +
        ' avg_cost = ((stock_holdings.avg_cost * stock_holdings.quantity) + (? * ?)) / (stock_holdings.quantity + excluded.quantity),' +
      " quantity = stock_holdings.quantity + excluded.quantity, updated_at = datetime('now')" +
      " WHERE ? <= 0 OR stock_holdings.quantity + excluded.quantity <= ?"
    ).bind(guildId,userId,symbol,quantity,price,price,quantity,exposure.cap,exposure.cap),
    requireChange(env.DB),
    env.DB.prepare('SELECT quantity FROM stock_holdings WHERE guild_id = ? AND user_id = ? AND symbol = ?').bind(guildId, userId, symbol),
  ]);
  if (!d) {
    const bal = await getBalance(env.DB,guildId,userId);
    if (bal >= cost) return tradeConflict;
    let affordable = 0, high = quantity;
    while (affordable < high) {
      const mid = Math.ceil((affordable + high)/2);
      if (costOf(mid) <= bal) affordable = mid;
      else high = mid - 1;
    }
    return {
      ok: false,
      message: `资历不足：建仓 ${quantity} ${stockName} 需 ${cost} 资历（现价 ${price}），你当前 ${bal} 资历${affordable > 0 ? `，最多可建仓 ${affordable} 证券` : ''}`,
      symbol,
      stockName,
      price,
      balance: bal,
    };
  }
  const holdings = Number(d.position?.quantity ?? 0);
  const capNote = exposure.cap > 0 ? `（敞口上限 ${exposure.cap} 张）` : '';
  return { ok: true, message: `建仓成功：买入 ${quantity} ${stockName}，花费 ${cost} 资历（现价 ${price}，买入不收手续费）${capNote}`, symbol, stockName, price, quantity, amount: cost, base: cost, balance: d.balance, holdings };
}

/** 结算：到账 = 四舍五入(数量 × 现价) - 手续费 - 累计已实现盈利税 */
export async function sellSecurities(env: Env, guildId: string, userId: string, quantity: number, symbol = MAIN_SYMBOL): Promise<TradeResult> {
  if (!Number.isInteger(quantity) || quantity < 1) return { ok: false, message: '结算数量须为正整数' };
  const quota = await checkRoundQuota(env, guildId, userId, symbol, quantity);
  if (!quota.ok) return { ok: false, message: quota.message, symbol, quantity };
  const [target, have, costRow, feeCfg] = await Promise.all([
    loadTradeTarget(env, guildId, symbol),
    getHoldings(env, guildId, userId, symbol),
    env.DB.prepare('SELECT COALESCE(avg_cost, 0) AS avg_cost FROM stock_holdings WHERE guild_id = ? AND user_id = ? AND symbol = ?').bind(guildId, userId, symbol).first<{ avg_cost: number }>(),
    getSymbolFeeConfig(env, guildId, symbol),
  ]);
  const feePercent = feeCfg.percent;
  const feeThreshold = feeCfg.threshold;
  const stockName = target.name;
  const price = target.price;
  if (have < quantity) return { ok: false, message: `持仓不足：你当前只有 ${have} ${stockName}`, symbol, stockName, holdings: have };
  const minQty = minQuantityForOneUnit(price);
  if (quantity < minQty) {
    return { ok: false, message: `交易额不足 1 资历：现价 ${price}，每次至少要卖 ${minQty} 证券`, symbol, stockName, price, holdings: have };
  }
  // 全程用精确值计算，只在最终到账上取整一次
  const rawBase = quantity * price;
  // VIP 卡：手续费按百分点直减、积累税按百分点直减
  const vip = await getActiveVip(env.DB, guildId, userId);
  const rawFeeBefore = feeFor(rawBase, feePercent, feeThreshold);
  const effFeePercent = Math.max(0, feePercent - vip.feeCut);
  const rawFee = feeFor(rawBase, effFeePercent, feeThreshold);
  const vipFeeUsed = rawFee < rawFeeBefore;
  // 税基 = 价差利润 − 手续费（手续费可抵税）；成本未知（0）的存量持仓不计盈利
  const avgCost = Number(costRow?.avg_cost ?? 0);
  const grossProfit = avgCost > 0 ? (price - avgCost) * quantity : 0;
  const taxableProfit = grossProfit - rawFee;
  const { taxStatements, tax, rate: taxRate, vipUsed: vipTaxUsed } = await settleRealizedTax(env, guildId, userId, symbol, quantity, price, taxableProfit, vip.taxCut);
  const net = Math.max(0, roundAmount(rawBase - rawFee - tax));

  const reason = `股票结算 ${stockName} ${quantity} 证券 @ ${price}（手续费 ${roundAmount(rawFee)}${tax > 0 ? `，盈利税 ${tax}（${taxRate}%）` : ''}）`;
  const result = await commitTrade(env.DB,guildId,userId,symbol,quantity,quota,
    [vipFeeUsed ? vip.feeCardId : null, vipTaxUsed ? vip.taxCardId : null],[
      env.DB.prepare(`UPDATE stock_holdings SET quantity=quantity-?,updated_at=datetime('now')
        WHERE guild_id=? AND user_id=? AND symbol=? AND quantity=? AND quantity>=? AND COALESCE(avg_cost,0)=?`)
        .bind(quantity,guildId,userId,symbol,have,quantity,avgCost), requireChange(env.DB),
      ...taxStatements,
      ...(net > 0 ? accountDelta(env.DB,guildId,userId,net,reason,'STOCK_SELL') : []),
    ]);
  if (!result) return tradeConflict;
  const bal = result.balance;
  const holdings = have - quantity;
  const base = rawBase;
  const fee = rawFee;

  const taxText = tax > 0 ? ` - 盈利税 ${tax}（${taxRate}%，按扣费后净利润）= 实际到账 ${net} 资历` : `= 实际到账 ${net} 资历`;
  return {
    ok: true,
    message: `结算成功：卖出 ${quantity} ${stockName}，交易额 ${base} 资历 - 手续费 ${fee}（${effFeePercent}%${vipFeeUsed ? '，VIP 减免 ' + vip.feeCut + ' 个百分点' : ''}）${taxText}（现价 ${price}）`,
    symbol,
    stockName,
    price,
    quantity,
    amount: net,
    base,
    fee,
    feePercent: effFeePercent,
    balance: bal,
    holdings,
    tax,
    taxRate,
    profit: Math.round(taxableProfit * 100) / 100,
  };
}

/** 一次取回该用户全部持仓与空头（batch 单次往返），避免按标的逐个查询 */
export async function getUserStockPositions(env: Env, guildId: string, userId: string): Promise<{ long: Map<string, number>; short: Map<string, number> }> {
  const [holdRes, shortRes] = await env.DB.batch([
    env.DB.prepare('SELECT symbol, quantity FROM stock_holdings WHERE guild_id = ? AND user_id = ? AND quantity > 0').bind(guildId, userId),
    env.DB.prepare("SELECT symbol, COALESCE(SUM(quantity), 0) AS q FROM stock_shorts WHERE guild_id = ? AND user_id = ? AND status = 'OPEN' GROUP BY symbol").bind(guildId, userId),
  ]);
  const long = new Map<string, number>();
  for (const r of (holdRes.results ?? []) as { symbol: string; quantity: number }[]) {
    long.set(String(r.symbol || MAIN_SYMBOL), Number(r.quantity));
  }
  const short = new Map<string, number>();
  for (const r of (shortRes.results ?? []) as { symbol: string; q: number }[]) {
    short.set(String(r.symbol || MAIN_SYMBOL), Number(r.q));
  }
  return { long, short };
}

// ---------------- all in：按余额 / 持仓自动算数量 ----------------
/** 用当前余额能买的最大股数（做多）。返回 0 表示连最低成交额都凑不够。 */
export async function maxAffordableBuy(env: Env, guildId: string, userId: string, symbol = MAIN_SYMBOL): Promise<{ qty: number; balance: number; price: number; minQty: number }> {
  const { price } = await loadTradeTarget(env, guildId, symbol);
  const balance = await getBalance(env.DB, guildId, userId);
  const minQty = minQuantityForOneUnit(price);
  const costOf = (q: number) => roundAmountAtLeastOne(q * price);
  let q = Math.floor(balance / price);
  if (!Number.isFinite(q) || q < 0) q = 0;
  if (q > 1000000) q = 1000000;
  while (q > 0 && costOf(q) > balance) q -= 1;
  while (q < 1000000 && costOf(q + 1) <= balance) q += 1;
  return { qty: q >= minQty && costOf(q) <= balance ? q : 0, balance, price, minQty };
}

/** 最低保证金：1 倍杠杆保证金（数量 × 现价）× 杠杆倍数，不足 1 按 1 算。
 *  杠杆越高要押的钱越多，且不允许自设保证金把爆仓点推远。 */
function minShortMargin(quantity: number, price: number, leverage: number): number {
  const oneX = roundAmountAtLeastOne(quantity * price);
  if (!Number.isFinite(leverage) || leverage <= 0) return oneX;
  return roundAmountAtLeastOne(oneX * leverage);
}

/** 用当前余额能开的最大空头数量（按最低保证金 + 手续费估算，保证金取最低值） */
export async function maxAffordableShort(
  env: Env,
  guildId: string,
  userId: string,
  leverage: number,
  symbol = MAIN_SYMBOL
): Promise<{ qty: number; balance: number; price: number; leverage: number }> {
  const [trade, cfg, feePercent, feeThreshold, balance] = await Promise.all([
    loadTradeTarget(env, guildId, symbol),
    getShortConfig(env.DB, guildId),
    getFeePercent(env.DB, guildId),
    getFeeThreshold(env.DB, guildId),
    getBalance(env.DB, guildId, userId),
  ]);
  const price = trade.price;
  const lev = Number.isFinite(leverage) && leverage > 0 ? Math.round(leverage * 100) / 100 : cfg.lev_min;
  // VIP：估算时也按实际费率算（原费率 − 减免百分点）
  const vipEst = await getActiveVip(env.DB, guildId, userId);
  const feePercentEff = Math.max(0, feePercent - vipEst.feeCut);
  const costOf = (q: number) => {
    if (q <= 0) return 0;
    const rawMargin = minShortMargin(q, price, lev);
    const rawFee = feeFor(q * price, feePercentEff, feeThreshold);
    return roundAmountAtLeastOne(rawMargin + rawFee);
  };
  const perUnit = minShortMargin(1, price, lev) + feeFor(price, feePercentEff, feeThreshold);
  let q = perUnit > 0 ? Math.floor(balance / perUnit) : 0;
  if (!Number.isFinite(q) || q < 0) q = 0;
  if (q > 1000000) q = 1000000;
  while (q > 0 && costOf(q) > balance) q -= 1;
  while (q < 1000000 && costOf(q + 1) <= balance) q += 1;
  return { qty: q, balance, price, leverage: lev };
}

/** 当前该标的的全部持仓（做多卖出 all 用） */
export async function maxSellQuantity(env: Env, guildId: string, userId: string, symbol = MAIN_SYMBOL): Promise<number> {
  return getHoldings(env, guildId, userId, symbol);
}

/** 当前该标的的全部空头持仓（做空平仓 all 用） */
export async function maxCloseQuantity(env: Env, guildId: string, userId: string, symbol = MAIN_SYMBOL): Promise<number> {
  return getShortQuantity(env, guildId, userId, symbol);
}

// ---------------- 保证金空头（做空） ----------------
export interface ShortPosition {
  id: number;
  quantity: number;
  open_price: number;
  margin_remaining: number;
  leverage: number;
}

export interface ShortResult {
  ok: boolean;
  message: string;
  symbol?: string;
  stockName?: string;
  price?: number;
  quantity?: number;
  margin?: number;
  pnl?: number;
  fee?: number;
  feeRate?: number;
  refund?: number;
  balance?: number;
  shortQuantity?: number;
  liquidated?: boolean;
  leverage?: number;
  /** 加权平均开仓价（本次平掉的部分） */
  openPrice?: number;
  /** 累计已实现盈利税 */
  tax?: number;
  taxRate?: number;
}

export async function getShortQuantity(env: Env, guildId: string, userId: string, symbol = MAIN_SYMBOL): Promise<number> {
  const row = await env.DB
    .prepare("SELECT COALESCE(SUM(quantity),0) AS q FROM stock_shorts WHERE guild_id = ? AND user_id = ? AND symbol = ? AND status = 'OPEN'")
    .bind(guildId, userId, symbol)
    .first<{ q: number }>();
  return Number(row?.q ?? 0);
}

/** 当前用户在各标的的空头持仓（只返回有持仓的） */
export async function listShortHoldings(env: Env, guildId: string, userId: string): Promise<{ symbol: string; quantity: number }[]> {
  const rows = await env.DB
    .prepare("SELECT symbol, COALESCE(SUM(quantity),0) AS q FROM stock_shorts WHERE guild_id = ? AND user_id = ? AND status = 'OPEN' GROUP BY symbol")
    .bind(guildId, userId)
    .all<{ symbol: string; q: number }>();
  return (rows.results ?? []).map((r) => ({ symbol: String(r.symbol || MAIN_SYMBOL), quantity: Number(r.q) })).filter((r) => r.quantity > 0);
}

async function openShortPositions(env: Env, guildId: string, userId: string, symbol: string): Promise<ShortPosition[]> {
  return env.DB
    .prepare("SELECT id, quantity, open_price, margin_remaining, leverage FROM stock_shorts WHERE guild_id = ? AND user_id = ? AND symbol = ? AND status = 'OPEN' ORDER BY id ASC")
    .bind(guildId, userId, symbol)
    .all<ShortPosition>()
    .then((r) => r.results ?? []);
}

/** 开空：保证金 = 玩家指定值（≥ 最低保证金 四舍五入(数量×现价÷杠杆)），否则取最低值；开空收取手续费（四舍五入） */
export async function openShort(env: Env, guildId: string, userId: string, quantity: number, leverage: number, symbol = MAIN_SYMBOL): Promise<ShortResult> {
  if (!Number.isInteger(quantity) || quantity < 1) return { ok: false, message: '做空数量须为正整数' };
  if (quantity > 1000000) return { ok: false, message: '做空数量过大' };
  const quota = await checkRoundQuota(env, guildId, userId, symbol, quantity);
  if (!quota.ok) return { ok: false, message: quota.message, symbol, quantity };
  const [trade, cfg0, feeCfg] = await Promise.all([
    loadTradeTarget(env, guildId, symbol),
    getShortConfig(env.DB, guildId),
    getSymbolFeeConfig(env, guildId, symbol),
  ]);
  const feePercent = feeCfg.percent;
  const feeThreshold = feeCfg.threshold;

  const shortCap = await checkShortExposure(env, guildId, userId, symbol, quantity, trade.price);
  if (!shortCap.ok) return { ok: false, message: shortCap.message, symbol, quantity };
  const stockName = trade.name;
  const price = trade.price;
  const lev = Number.isFinite(leverage) && leverage > 0 ? Math.round(leverage * 100) / 100 : cfg0.lev_min;
  if (lev < cfg0.lev_min || lev > cfg0.lev_max) {
    return { ok: false, message: `杠杆须在 ${cfg0.lev_min}-${cfg0.lev_max} 倍之间` };
  }
  const minMargin = minShortMargin(quantity, price, lev);
  const margin = minMargin; // 不再支持自设保证金：爆仓点统一由 数量 × 杠杆 决定
  // 全过程精确计算：总扣款只取整一次，扣款 − 保证金 = 手续费
  // VIP 卡：手续费按百分点直减
  const vip = await getActiveVip(env.DB, guildId, userId);
  const rawFeeBefore = feeFor(quantity * price, feePercent, feeThreshold);
  const rawFee = feeFor(quantity * price, Math.max(0, feePercent - vip.feeCut), feeThreshold);
  const vipFeeUsed = rawFee < rawFeeBefore;
  const cost = roundAmountAtLeastOne(margin + rawFee);
  const tradeFee = Math.max(0, cost - margin);
  const d = await commitTrade(env.DB,guildId,userId,symbol,quantity,quota,[vipFeeUsed ? vip.feeCardId : null],[
    ...accountDelta(env.DB,guildId,userId,-cost,`股票做空 ${stockName} ${quantity} 证券 @ ${price}（${lev}倍，保证金 ${margin} + 手续费 ${tradeFee}）`, 'STOCK_SHORT_OPEN', null),
    env.DB.prepare(`INSERT INTO stock_shorts (guild_id,user_id,symbol,quantity,open_price,margin_remaining,leverage,liq_price,status)
      SELECT ?,?,?,?,?,?,?,?,'OPEN' WHERE (?<=0 OR
        ((SELECT COALESCE(SUM(quantity),0) FROM stock_shorts WHERE guild_id=? AND user_id=? AND symbol=? AND status='OPEN')+?)*?<=?)
      AND (? IS NULL OR EXISTS (SELECT 1 FROM stock_vip_cards WHERE guild_id=? AND user_id=? AND id=? AND status IN ('ACTIVE','USED')
        AND (expires_at IS NULL OR expires_at>datetime('now'))))`)
      .bind(guildId,userId,symbol,quantity,price,margin,lev,price+margin/(quantity*lev),
        shortCap.cap,guildId,userId,symbol,quantity,price,shortCap.cap,shortCap.vipCardId ?? null,guildId,userId,shortCap.vipCardId ?? null),
    requireChange(env.DB),
    env.DB.prepare("SELECT COALESCE(SUM(quantity),0) AS quantity FROM stock_shorts WHERE guild_id = ? AND user_id = ? AND symbol = ? AND status = 'OPEN'").bind(guildId, userId, symbol),
  ]);
  if (!d) {
    const balance = await getBalance(env.DB,guildId,userId);
    if (balance >= cost) return tradeConflict;
    return {
      ok: false,
      message: `资历不足：开空 ${quantity} ${stockName}（${lev} 倍杠杆）需保证金 ${margin} + 手续费 ${tradeFee} = ${cost} 资历（现价 ${price}），你当前 ${balance} 资历`,
      symbol,
      stockName,
      price,
      balance: balance,
    };
  }
  const shortQuantity = Number(d.position?.quantity ?? 0);
  return { ok: true, message: 'ok', symbol, stockName, price, quantity, margin, fee: tradeFee, balance: d.balance, shortQuantity, leverage: lev };
}

/** 平仓：FIFO 跨仓位平仓；手续费按全局比例收取（不再按数量分档，全部平仓同样收），盈利按日/周累计征税 */
export async function closeShort(env: Env, guildId: string, userId: string, quantity: number, symbol = MAIN_SYMBOL): Promise<ShortResult> {
  if (!Number.isInteger(quantity) || quantity < 1) return { ok: false, message: '平仓数量须为正整数' };
  const quota = await checkRoundQuota(env, guildId, userId, symbol, quantity);
  if (!quota.ok) return { ok: false, message: quota.message, symbol, quantity };
  const target = await loadTradeTarget(env, guildId, symbol);
  const stockName = target.name;
  const positions = await openShortPositions(env, guildId, userId, symbol);
  const totalOpen = positions.reduce((a, p) => a + p.quantity, 0);
  if (totalOpen <= 0) return { ok: false, message: `你没有 ${stockName} 的可平仓空头持仓`, symbol, stockName, shortQuantity: 0 };
  if (quantity > totalOpen) return { ok: false, message: `平仓数量超过持仓：你当前共 ${totalOpen} ${stockName} 空头`, symbol, stockName, shortQuantity: totalOpen };

  const price = target.price;
  const feeCfgShort = await getSymbolFeeConfig(env, guildId, symbol);
  const feePercent = feeCfgShort.percent;
  const feeThreshold = feeCfgShort.threshold;

  let remain = quantity;
  let marginRelease = 0;
  let pnlSum = 0;
  let wOpen = 0;
  let wLev = 0;
  const stmts: D1PreparedStatement[] = [];
  for (const p of positions) {
    if (remain <= 0) break;
    const take = Math.min(remain, p.quantity);
    const closingAll = take === p.quantity;
    const release = closingAll ? p.margin_remaining : (p.margin_remaining * take) / p.quantity;
    const pnl = (p.open_price - price) * take * Number(p.leverage || 1);
    marginRelease += release;
    pnlSum += pnl;
    wOpen += Number(p.open_price) * take;
    wLev += Number(p.leverage || 1) * take;
    const newQty = p.quantity - take;
    const newMargin = p.margin_remaining - release;
    if (newQty <= 0) {
      stmts.push(env.DB.prepare("UPDATE stock_shorts SET quantity = 0, margin_remaining = 0, status = 'CLOSED', closed_at = datetime('now') WHERE id=? AND status='OPEN' AND quantity=? AND margin_remaining=?").bind(p.id,p.quantity,p.margin_remaining),requireChange(env.DB));
    } else {
      stmts.push(env.DB.prepare("UPDATE stock_shorts SET quantity=?,margin_remaining=? WHERE id=? AND status='OPEN' AND quantity=? AND margin_remaining=?").bind(newQty,newMargin,p.id,p.quantity,p.margin_remaining),requireChange(env.DB));
    }
    remain -= take;
  }


  // 手续费统一按全局比例收取（不再按平仓数量分档，全部平仓同样收），退还金额只取整一次
  const tradeAmount = quantity * price;
  // VIP 卡：手续费与积累税都按百分点直减
  const vip = await getActiveVip(env.DB, guildId, userId);
  const feeBefore = feeFor(tradeAmount, feePercent, feeThreshold);
  const effFeePercent = Math.max(0, feePercent - vip.feeCut);
  const fee = feeFor(tradeAmount, Math.max(0, feePercent - vip.feeCut), feeThreshold);
  const vipFeeUsed = fee < feeBefore;
  // 税基 = 平仓盈亏 − 手续费（手续费可抵税），按日 / 周累计分档征税
  const taxablePnl = pnlSum - fee;
  const { taxStatements, tax, rate: taxRate, vipUsed: vipTaxUsed } = await settleRealizedTax(env, guildId, userId, symbol, quantity, price, taxablePnl, vip.taxCut);

  const rawOut = marginRelease + pnlSum - fee - tax;
  const liquidated = rawOut < 0;
  const out = Math.max(0, roundAmount(rawOut));
  const reason = `股票平仓 ${stockName} ${quantity} 证券 @ ${price}（盈亏 ${roundAmount(pnlSum)}，手续费 ${roundAmount(fee)}${tax > 0 ? `，盈利税 ${tax}（${taxRate}%）` : ''}）`;
  const result = await commitTrade(env.DB,guildId,userId,symbol,quantity,quota,
    [vipFeeUsed ? vip.feeCardId : null, vipTaxUsed ? vip.taxCardId : null],[
      ...stmts,
      ...taxStatements,
      ...(out > 0 ? accountDelta(env.DB,guildId,userId,out,reason,'STOCK_SHORT_CLOSE') : []),
    ]);
  if (!result) return tradeConflict;
  const bal = result.balance;
  const shortQuantity = Math.max(0, totalOpen - quantity);

  return {
    ok: true,
    message: 'ok',
    symbol,
    stockName,
    price,
    quantity,
    margin: marginRelease,
    pnl: pnlSum,
    fee,
    feeRate: effFeePercent,
    refund: out,
    balance: bal,
    shortQuantity,
    liquidated,
    tax,
    taxRate,
    openPrice: quantity > 0 ? Math.round((wOpen / quantity) * 10000) / 10000 : 0,
    leverage: quantity > 0 ? Math.round((wLev / quantity) * 100) / 100 : 1,
  };
}

/** 强平：价格上升使浮亏 ≥ 剩余保证金时，整仓强平，退还 0（按标的分别取现价） */
export async function forceLiquidateShorts(
  env: Env,
  guildId: string,
  symbols?: string[]
): Promise<{ liquidated: number; users: string[]; margins: { user_id: string; symbol: string; margin: number; quantity: number }[] }> {
  // 只检查本次价格变动过的标的：板块推送不应该把大盘的空头也判一遍
  let symbolList: string[];
  if (symbols && symbols.length) {
    symbolList = [...new Set(symbols.map((s) => String(s || MAIN_SYMBOL)))];
  } else {
    const symRows = await env.DB.prepare("SELECT DISTINCT symbol FROM stock_shorts WHERE guild_id = ? AND status = 'OPEN'").bind(guildId).all<{ symbol: string }>();
    symbolList = (symRows.results ?? []).map((s) => String(s.symbol || MAIN_SYMBOL));
  }
  let n = 0;
  const users: string[] = [];
  const agg = new Map<string, { user_id: string; symbol: string; margin: number; quantity: number }>();

  for (const symbol of symbolList) {
    const price = await getSymbolPrice(env, guildId, symbol);
    const rows = await env.DB
      .prepare("SELECT id, user_id, quantity, open_price, margin_remaining, leverage, liq_price FROM stock_shorts WHERE guild_id = ? AND symbol = ? AND status = 'OPEN'")
      .bind(guildId, symbol)
      .all<{ id: number; user_id: string; quantity: number; open_price: number; margin_remaining: number; leverage: number; liq_price: number | null }>();
    for (const r of rows.results ?? []) {
      // 爆仓点用开仓时的快照（liq_price），老数据按 开仓价 + 剩余保证金 ÷ (数量 × 杠杆) 兜底
      const qty = Number(r.quantity) || 1;
      const lev = Number(r.leverage || 1) || 1;
      const liq = r.liq_price != null
        ? Number(r.liq_price)
        : Number(r.open_price) + Number(r.margin_remaining) / (qty * lev);
      if (price >= liq) {
        const closed = await commitRequired(env.DB, [
          env.DB.prepare(`UPDATE stock_shorts SET quantity=0,margin_remaining=0,status='CLOSED',closed_at=datetime('now')
            WHERE id=? AND status='OPEN' AND quantity=? AND margin_remaining=?`).bind(r.id,r.quantity,r.margin_remaining),
          env.DB.prepare(`INSERT INTO stock_realized (guild_id,user_id,symbol,quantity,price,profit,tax)
            VALUES (?,?,?,?,?,?,0)`).bind(guildId,r.user_id,symbol,r.quantity,price,-Math.abs(Number(r.margin_remaining))),
        ]);
        if (!closed) continue;
        n++;
        if (!users.includes(r.user_id)) users.push(r.user_id);
        const key = `${r.user_id}|${symbol}`;
        const cur = agg.get(key) ?? { user_id: r.user_id, symbol, margin: 0, quantity: 0 };
        cur.margin += Number(r.margin_remaining);
        cur.quantity += Number(r.quantity);
        agg.set(key, cur);
      }
    }
  }

  return { liquidated: n, users, margins: [...agg.values()] };
}
