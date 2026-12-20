/** 股票观望：对做空者下注 / 结算（按 做空者 + 股票类型 隔离） */
import type { Env } from './types';
import { getBetConfig, getSymbolName, getSymbolPrice, getSymbolSeq, MAIN_SYMBOL, type BetConfig } from './stock';
import { getBalance, ensureAccount } from './seniority';
import { accountDelta, balanceStatement, commitSettlement, finalBalance, requireChange } from './settlement';
import { roundSplitUp } from './money';

export interface ShortSellerInfo {
  user_id: string;
  symbol: string;
  symbol_name: string;
  margin: number;
  quantity: number;
  liquidation_price: number;
  bettors: number;
}

export interface BetRow {
  id: number;
  bettor_id: string;
  target_id: string;
  symbol: string;
  amount: number;
  created_seq: number;
  settle_seq: number;
  status: string;
}

/** 做空者在某标的上的浮动盈亏（现价 vs 各仓位开仓价） */
export async function targetFloatingPnl(env: Env, guildId: string, targetId: string, price: number, symbol = MAIN_SYMBOL): Promise<{ pnl: number; quantity: number }> {
  const rows = await env.DB
    .prepare("SELECT quantity, open_price FROM stock_shorts WHERE guild_id = ? AND user_id = ? AND symbol = ? AND status = 'OPEN'")
    .bind(guildId, targetId, symbol)
    .all<{ quantity: number; open_price: number }>();
  let pnl = 0;
  let quantity = 0;
  for (const r of rows.results ?? []) {
    pnl += (Number(r.open_price) - price) * Number(r.quantity);
    quantity += Number(r.quantity);
  }
  return { pnl, quantity };
}

/** 列出所有做空者（按 用户 + 股票类型 聚合），含爆仓点与已下注人数 */
export async function listShortSellers(env: Env, guildId: string): Promise<ShortSellerInfo[]> {
  const rows = await env.DB
    .prepare("SELECT user_id, symbol, quantity, open_price, margin_remaining, leverage, liq_price FROM stock_shorts WHERE guild_id = ? AND status = 'OPEN' ORDER BY id ASC")
    .bind(guildId)
    .all<{ user_id: string; symbol: string; quantity: number; open_price: number; margin_remaining: number; leverage: number; liq_price: number | null }>();
  const agg = new Map<string, { user_id: string; symbol: string; qty: number; margin: number; cost: number }>();
  const thresholds = new Map<string, number>();
  for (const r of rows.results ?? []) {
    const symbol = String(r.symbol || MAIN_SYMBOL);
    const key = `${r.user_id}|${symbol}`;
    const cur = agg.get(key) ?? { user_id: r.user_id, symbol, qty: 0, margin: 0, cost: 0 };
    cur.qty += Number(r.quantity);
    cur.margin += Number(r.margin_remaining);
    cur.cost += Number(r.open_price) * Number(r.quantity);
    agg.set(key, cur);
    const lev = Number(r.leverage || 1);
    // 爆仓点 = 开仓价 + 1 倍杠杆保证金 ÷ (数量 × 杠杆) = 开仓价 × (1 + 1/杠杆)
    // 优先用开仓时的爆仓点快照，老数据按 开仓价 × (1 + 1/杠杆) 兜底
    const th = r.liq_price != null ? Number(r.liq_price) : Number(r.open_price) * (1 + 1 / lev);
    const prev = thresholds.get(key);
    if (prev === undefined || th < prev) thresholds.set(key, th);
  }
  const betCounts = await env.DB
    .prepare("SELECT target_id, symbol, COUNT(DISTINCT bettor_id) AS n FROM stock_bets WHERE guild_id = ? AND status = 'OPEN' GROUP BY target_id, symbol")
    .bind(guildId)
    .all<{ target_id: string; symbol: string; n: number }>();
  const betMap = new Map((betCounts.results ?? []).map((r) => [`${r.target_id}|${String(r.symbol || MAIN_SYMBOL)}`, Number(r.n)]));
  // 板块名一次性取出（避免按标的逐个往返）
  const nameRows = await env.DB.prepare('SELECT symbol, name FROM stock_sectors WHERE guild_id = ?').bind(guildId).all<{ symbol: string; name: string }>();
  const names = new Map<string, string>((nameRows.results ?? []).map((r) => [String(r.symbol), String(r.name)]));
  const out: ShortSellerInfo[] = [];
  for (const [key, a] of agg) {
    if (a.qty <= 0) continue;
    const name = names.get(a.symbol) ?? (a.symbol === MAIN_SYMBOL ? '资历证券' : a.symbol);
    const liquidation = thresholds.get(key) ?? (a.cost + a.margin) / a.qty;
    out.push({
      user_id: a.user_id,
      symbol: a.symbol,
      symbol_name: name,
      margin: Math.round(a.margin),
      quantity: a.qty,
      liquidation_price: Math.round(liquidation * 10000) / 10000,
      bettors: betMap.get(key) ?? 0,
    });
  }
  return out;
}

export interface BetResult {
  ok: boolean;
  message: string;
  symbol?: string;
  stockName?: string;
  amount?: number;
  balance?: number;
  settleMoves?: number;
  multiplier?: number;
}

/** 下注：冻结注金（资历），记录结算序号 */
export async function placeBet(env: Env, guildId: string, bettorId: string, targetId: string, amount: number, cfg: BetConfig, symbol = MAIN_SYMBOL): Promise<BetResult> {
  if (!Number.isInteger(amount) || amount < 1) return { ok: false, message: '下注金额须为正整数' };
  if (amount < cfg.bet_min || amount > cfg.bet_max) return { ok: false, message: `下注金额须在 ${cfg.bet_min}-${cfg.bet_max} 资历之间` };
  if (targetId === bettorId) return { ok: false, message: '不能对自己下注' };
  const stockName = await getSymbolName(env.DB, guildId, symbol);
  const { quantity } = await targetFloatingPnl(env, guildId, targetId, 0, symbol); // 只看是否有持仓
  if (quantity <= 0) return { ok: false, message: `该用户当前没有 ${stockName} 的做空持仓，无法下注` };
  // 限制：每人最多同时对 2 个不同做空者下注，同一个人同一股票类型限 1 注
  const mine = await env.DB
    .prepare("SELECT target_id, symbol FROM stock_bets WHERE guild_id = ? AND bettor_id = ? AND status = 'OPEN'")
    .bind(guildId, bettorId)
    .all<{ target_id: string; symbol: string }>();
  const mineRows = mine.results ?? [];
  if (mineRows.some((r) => r.target_id === targetId && String(r.symbol || MAIN_SYMBOL) === symbol)) {
    return { ok: false, message: `你已经对该做空者的 ${stockName} 下过注了（同一股票类型限 1 注）` };
  }
  const targets = new Set(mineRows.map((r) => r.target_id));
  if (targets.size >= 2 && !targets.has(targetId)) return { ok: false, message: '每人最多同时对 2 个做空者下注' };

  await ensureAccount(env.DB, guildId, bettorId);
  const bal = await getBalance(env.DB, guildId, bettorId);
  if (bal < amount) return { ok: false, message: `资历不足：下注需 ${amount}，你当前 ${bal} 资历`, balance: bal };

  const seq = await getSymbolSeq(env, guildId, symbol);
  const settleSeq = seq + cfg.settle_moves;
  const rows = await commitSettlement(env.DB,[
    env.DB.prepare(`INSERT INTO stock_bets (guild_id,bettor_id,target_id,symbol,amount,created_seq,settle_seq,status)
      SELECT ?,?,?,?,?,?,?,'OPEN'
      WHERE EXISTS (SELECT 1 FROM stock_shorts WHERE guild_id=? AND user_id=? AND symbol=? AND quantity>0 AND status='OPEN')
      AND (SELECT COALESCE(MAX(seq),0) FROM stock_points WHERE guild_id=? AND symbol=?)=?
      AND NOT EXISTS (SELECT 1 FROM stock_bets WHERE guild_id=? AND bettor_id=? AND target_id=? AND symbol=? AND status='OPEN')
      AND (SELECT COUNT(DISTINCT target_id) FROM stock_bets WHERE guild_id=? AND bettor_id=? AND target_id<>? AND status='OPEN')<2`)
      .bind(guildId,bettorId,targetId,symbol,amount,seq,settleSeq,guildId,targetId,symbol,guildId,symbol,seq,
        guildId,bettorId,targetId,symbol,guildId,bettorId,targetId),
    requireChange(env.DB),
    ...accountDelta(env.DB,guildId,bettorId,-amount,`股票观望下注 ${stockName}·${targetId}（${amount}）`,'STOCK_BET'),
    balanceStatement(env.DB,guildId,bettorId),
  ]);
  if (!rows) return {ok:false,message:'下注条件发生变化，请刷新后重试'};
  return { ok: true, message: 'ok', symbol, stockName, amount, balance: finalBalance(rows), settleMoves: cfg.settle_moves, multiplier: cfg.payout_multiplier };
}

async function openBetsForTarget(env: Env, guildId: string, targetId: string, symbol: string): Promise<BetRow[]> {
  return env.DB
    .prepare("SELECT id, bettor_id, target_id, symbol, amount, created_seq, settle_seq, status FROM stock_bets WHERE guild_id = ? AND target_id = ? AND symbol = ? AND status = 'OPEN' ORDER BY id ASC")
    .bind(guildId, targetId, symbol)
    .all<BetRow>()
    .then((r) => r.results ?? []);
}

/** 按盈亏结算（pnl<0 表示做空者亏 → 下注者赢，赔 倍数×注金） */
async function settleBet(db:D1Database,guildId:string,b:BetRow,status:'WON'|'LOST'|'SPLIT',amount:number,reason:string) {
  const recipient = status === 'LOST' ? b.target_id : b.bettor_id;
  const type = status === 'LOST' ? 'STOCK_BET_LOSS' : status === 'WON' ? 'STOCK_BET_WIN' : 'STOCK_BET_SPLIT';
  const rows = await commitSettlement(db,[
    db.prepare("UPDATE stock_bets SET status=?,payout=?,settled_at=datetime('now') WHERE id=? AND guild_id=? AND status='OPEN'")
      .bind(status,status==='LOST' ? 0 : amount,b.id,guildId),
    requireChange(db),
    ...(amount>0 ? accountDelta(db,guildId,recipient,amount,reason,type,String(b.id)) : []),
  ]);
  return !!rows;
}

async function settleBetsWithPnl(env: Env, guildId: string, bets: BetRow[], pnl: number, mult: number, stockName: string): Promise<{ won: number; lost: number }> {
  let won = 0;
  let lost = 0;

  for (const b of bets) {
    if (pnl < 0) {
      const payout = b.amount * mult;
      if (await settleBet(env.DB,guildId,b,'WON',payout,`股票观望下注获胜·${stockName}（×${mult}）`)) won++;
    } else {
      // 下注者亏损：注金转给被下注的做空者
      if (await settleBet(env.DB,guildId,b,'LOST',b.amount,`股票观望下注者亏损转入·${stockName}（来自下注者 ${b.bettor_id}）`)) lost++;
    }
  }
  return { won, lost };
}

/** 推进后：结算到期的下注（按各标的自己的序号） */
export async function settleDueBets(env: Env, guildId: string, symbols?: string[]): Promise<{ settled: number }> {
  const cfg = await getBetConfig(env.DB, guildId);
  const symRows = symbols && symbols.length
    ? { results: [...new Set(symbols.map((x) => String(x || MAIN_SYMBOL)))].map((symbol) => ({ symbol })) }
    : await env.DB.prepare("SELECT DISTINCT symbol FROM stock_bets WHERE guild_id = ? AND status = 'OPEN'").bind(guildId).all<{ symbol: string }>();
  let settled = 0;
  for (const s of symRows.results ?? []) {
    const symbol = String(s.symbol || MAIN_SYMBOL);
    const seq = await getSymbolSeq(env, guildId, symbol);
    if (seq <= 0) continue;
    const price = await getSymbolPrice(env, guildId, symbol);
    const stockName = await getSymbolName(env.DB, guildId, symbol);
    const due = await env.DB
      .prepare("SELECT id, bettor_id, target_id, symbol, amount, created_seq, settle_seq, status FROM stock_bets WHERE guild_id = ? AND symbol = ? AND status = 'OPEN' AND settle_seq <= ?")
      .bind(guildId, symbol, seq)
      .all<BetRow>();
    const byTarget = new Map<string, BetRow[]>();
    for (const b of due.results ?? []) {
      const arr = byTarget.get(b.target_id) ?? [];
      arr.push(b);
      byTarget.set(b.target_id, arr);
    }
    for (const [targetId, bets] of byTarget) {
      const { pnl } = await targetFloatingPnl(env, guildId, targetId, price, symbol);
      const r = await settleBetsWithPnl(env, guildId, bets, pnl, cfg.payout_multiplier, stockName);
      settled += r.won + r.lost;
    }
  }
  return { settled };
}

/** 做空者自行全部平仓时：按其实现盈亏立即结算该目标（该股票类型）的下注 */
export async function settleBetsOnSelfClose(env: Env, guildId: string, targetId: string, realizedPnl: number, symbol = MAIN_SYMBOL): Promise<{ won: number; lost: number }> {
  const cfg = await getBetConfig(env.DB, guildId);
  const bets = await openBetsForTarget(env, guildId, targetId, symbol);
  if (!bets.length) return { won: 0, lost: 0 };
  const stockName = await getSymbolName(env.DB, guildId, symbol);
  return settleBetsWithPnl(env, guildId, bets, realizedPnl, cfg.payout_multiplier, stockName);
}

/** 做空者爆仓：该目标在该股票类型上的 OPEN 下注者按下注人数瓜分保证金。
 *  每人金额向上取整（10 元 3 人 → 每人 4 元），允许总额略超保证金。 */
export async function splitBetsOnLiquidation(env: Env, guildId: string, targetId: string, marginTotal: number, symbol = MAIN_SYMBOL): Promise<{ split: number; perBettor: number }> {
  const bets = await openBetsForTarget(env, guildId, targetId, symbol);
  if (!bets.length) return { split: 0, perBettor: 0 };
  const stockName = await getSymbolName(env.DB, guildId, symbol);
  const n = bets.length;
  const share = roundSplitUp(marginTotal, n);
  let split = 0;
  for (const b of bets) {
    if (await settleBet(env.DB,guildId,b,'SPLIT',share,`股票观望·爆仓瓜分保证金·${stockName}`)) split++;
  }
  return { split, perBettor: share };
}
