/** 股票观望：对做空者下注 / 结算 */
import type { Env } from './types';
import { getStockSeries, getBetConfig, type BetConfig } from './stock';
import { debit, refund, getBalance, ensureAccount } from './seniority';

export interface ShortSellerInfo {
  user_id: string;
  margin: number;
  quantity: number;
  liquidation_price: number;
  bettors: number;
}

export interface BetRow {
  id: number;
  bettor_id: string;
  target_id: string;
  amount: number;
  created_seq: number;
  settle_seq: number;
  status: string;
}

async function latestSeq(env: Env, guildId: string): Promise<number> {
  const series = await getStockSeries(env.DB, guildId);
  const last = series[series.length - 1];
  return Number(last?.seq ?? 0);
}

async function currentPrice(env: Env, guildId: string): Promise<number> {
  const series = await getStockSeries(env.DB, guildId);
  const last = series[series.length - 1];
  return Number(last?.value ?? 10);
}

/** 做空者的整体浮动盈亏（现价 vs 各仓位开仓价） */
export async function targetFloatingPnl(env: Env, guildId: string, targetId: string, price: number): Promise<{ pnl: number; quantity: number }> {
  const rows = await env.DB
    .prepare("SELECT quantity, open_price FROM stock_shorts WHERE guild_id = ? AND user_id = ? AND status = 'OPEN'")
    .bind(guildId, targetId)
    .all<{ quantity: number; open_price: number }>();
  let pnl = 0;
  let quantity = 0;
  for (const r of rows.results ?? []) {
    pnl += (Number(r.open_price) - price) * Number(r.quantity);
    quantity += Number(r.quantity);
  }
  return { pnl, quantity };
}

/** 列出所有做空者（按用户聚合），含爆仓点与已下注人数 */
export async function listShortSellers(env: Env, guildId: string): Promise<ShortSellerInfo[]> {
  const rows = await env.DB
    .prepare("SELECT user_id, quantity, open_price, margin_remaining FROM stock_shorts WHERE guild_id = ? AND status = 'OPEN' ORDER BY id ASC")
    .bind(guildId)
    .all<{ user_id: string; quantity: number; open_price: number; margin_remaining: number }>();
  const agg = new Map<string, { qty: number; margin: number; cost: number }>();
  for (const r of rows.results ?? []) {
    const cur = agg.get(r.user_id) ?? { qty: 0, margin: 0, cost: 0 };
    cur.qty += Number(r.quantity);
    cur.margin += Number(r.margin_remaining);
    cur.cost += Number(r.open_price) * Number(r.quantity);
    agg.set(r.user_id, cur);
  }
  const betCounts = await env.DB
    .prepare("SELECT target_id, COUNT(DISTINCT bettor_id) AS n FROM stock_bets WHERE guild_id = ? AND status = 'OPEN' GROUP BY target_id")
    .bind(guildId)
    .all<{ target_id: string; n: number }>();
  const betMap = new Map((betCounts.results ?? []).map((r) => [r.target_id, Number(r.n)]));
  const out: ShortSellerInfo[] = [];
  for (const [userId, a] of agg) {
    if (a.qty <= 0) continue;
    const liquidation = (a.cost + a.margin) / a.qty;
    out.push({ user_id: userId, margin: Math.round(a.margin), quantity: a.qty, liquidation_price: Math.round(liquidation * 10000) / 10000, bettors: betMap.get(userId) ?? 0 });
  }
  return out;
}

export interface BetResult {
  ok: boolean;
  message: string;
  amount?: number;
  balance?: number;
  settleMoves?: number;
  multiplier?: number;
}

/** 下注：冻结注金（资历），记录结算序号 */
export async function placeBet(env: Env, guildId: string, bettorId: string, targetId: string, amount: number, cfg: BetConfig): Promise<BetResult> {
  if (!Number.isInteger(amount) || amount < 1) return { ok: false, message: '下注金额须为正整数' };
  if (amount < cfg.bet_min || amount > cfg.bet_max) return { ok: false, message: `下注金额须在 ${cfg.bet_min}-${cfg.bet_max} 资历之间` };
  if (targetId === bettorId) return { ok: false, message: '不能对自己下注' };
  const { quantity } = await targetFloatingPnl(env, guildId, targetId, 0); // 只看是否有持仓
  if (quantity <= 0) return { ok: false, message: '该用户当前没有做空持仓，无法下注' };
  // 限制：每人最多同时对 2 个不同做空者下注，每个做空者限 1 注
  const mine = await env.DB
    .prepare("SELECT target_id FROM stock_bets WHERE guild_id = ? AND bettor_id = ? AND status = 'OPEN'")
    .bind(guildId, bettorId)
    .all<{ target_id: string }>();
  const targets = new Set((mine.results ?? []).map((r) => r.target_id));
  if (targets.has(targetId)) return { ok: false, message: '你已经对该做空者下过注了（每个做空者限 1 注）' };
  if (targets.size >= 2) return { ok: false, message: '每人最多同时对 2 个做空者下注' };

  await ensureAccount(env.DB, guildId, bettorId);
  const bal = await getBalance(env.DB, guildId, bettorId);
  if (bal < amount) return { ok: false, message: `资历不足：下注需 ${amount}，你当前 ${bal} 资历`, balance: bal };
  const d = await debit(env.DB, guildId, bettorId, amount, `股票观望下注 ${targetId}（${amount}）`, 'STOCK_BET', null);
  if (!d.ok) return { ok: false, message: '扣费失败，请重试' };
  const seq = await latestSeq(env, guildId);
  const settleSeq = seq + cfg.settle_moves;
  await env.DB
    .prepare("INSERT INTO stock_bets (guild_id, bettor_id, target_id, amount, created_seq, settle_seq, status) VALUES (?, ?, ?, ?, ?, ?, 'OPEN')")
    .bind(guildId, bettorId, targetId, amount, seq, settleSeq)
    .run();
  return { ok: true, message: 'ok', amount, balance: d.balance, settleMoves: cfg.settle_moves, multiplier: cfg.payout_multiplier };
}

async function openBetsForTarget(env: Env, guildId: string, targetId: string): Promise<BetRow[]> {
  return env.DB
    .prepare("SELECT id, bettor_id, target_id, amount, created_seq, settle_seq, status FROM stock_bets WHERE guild_id = ? AND target_id = ? AND status = 'OPEN' ORDER BY id ASC")
    .bind(guildId, targetId)
    .all<BetRow>()
    .then((r) => r.results ?? []);
}

/** 按盈亏结算（pnl<0 表示做空者亏 → 下注者赢，赔 倍数×注金） */
async function settleBetsWithPnl(env: Env, guildId: string, bets: BetRow[], pnl: number, mult: number): Promise<{ won: number; lost: number }> {
  let won = 0;
  let lost = 0;
  const targetId = bets.length ? bets[0].target_id : '';
  for (const b of bets) {
    if (pnl < 0) {
      const payout = b.amount * mult;
      await refund(env.DB, guildId, b.bettor_id, payout, `股票观望下注获胜（×${mult}）`, 'STOCK_BET_WIN', null);
      await env.DB.prepare("UPDATE stock_bets SET status = 'WON', payout = ?, settled_at = datetime('now') WHERE id = ?").bind(payout, b.id).run();
      won++;
    } else {
      // 下注者亏损：注金转给被下注的做空者
      if (targetId) {
        await refund(env.DB, guildId, targetId, b.amount, `股票观望下注者亏损转入（来自下注者 ${b.bettor_id}）`, 'STOCK_BET_LOSS', null);
      }
      await env.DB.prepare("UPDATE stock_bets SET status = 'LOST', payout = 0, settled_at = datetime('now') WHERE id = ?").bind(b.id).run();
      lost++;
    }
  }
  return { won, lost };
}

/** 推进后：结算到期的下注（按序号） */
export async function settleDueBets(env: Env, guildId: string): Promise<{ settled: number }> {
  const seq = await latestSeq(env, guildId);
  const price = await currentPrice(env, guildId);
  const cfg = await getBetConfig(env.DB, guildId);
  const due = await env.DB
    .prepare("SELECT id, bettor_id, target_id, amount, created_seq, settle_seq, status FROM stock_bets WHERE guild_id = ? AND status = 'OPEN' AND settle_seq <= ?")
    .bind(guildId, seq)
    .all<BetRow>();
  const byTarget = new Map<string, BetRow[]>();
  for (const b of due.results ?? []) {
    const arr = byTarget.get(b.target_id) ?? [];
    arr.push(b);
    byTarget.set(b.target_id, arr);
  }
  let settled = 0;
  for (const [targetId, bets] of byTarget) {
    const { pnl } = await targetFloatingPnl(env, guildId, targetId, price);
    const r = await settleBetsWithPnl(env, guildId, bets, pnl, cfg.payout_multiplier);
    settled += r.won + r.lost;
  }
  return { settled };
}

/** 做空者自行全部平仓时：按其实现盈亏立即结算该目标的下注 */
export async function settleBetsOnSelfClose(env: Env, guildId: string, targetId: string, realizedPnl: number): Promise<{ won: number; lost: number }> {
  const cfg = await getBetConfig(env.DB, guildId);
  const bets = await openBetsForTarget(env, guildId, targetId);
  if (!bets.length) return { won: 0, lost: 0 };
  return settleBetsWithPnl(env, guildId, bets, realizedPnl, cfg.payout_multiplier);
}

/** 做空者爆仓：该目标的 OPEN 下注者按下注人数瓜分保证金 */
export async function splitBetsOnLiquidation(env: Env, guildId: string, targetId: string, marginTotal: number): Promise<{ split: number; perBettor: number }> {
  const bets = await openBetsForTarget(env, guildId, targetId);
  if (!bets.length) return { split: 0, perBettor: 0 };
  const n = bets.length;
  const share = Math.floor(marginTotal / n);
  for (const b of bets) {
    if (share > 0) await refund(env.DB, guildId, b.bettor_id, share, `股票观望·爆仓瓜分保证金`, 'STOCK_BET_SPLIT', null);
    await env.DB.prepare("UPDATE stock_bets SET status = 'SPLIT', payout = ?, settled_at = datetime('now') WHERE id = ?").bind(share, b.id).run();
  }
  return { split: n, perBettor: share };
}
