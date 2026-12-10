/** 资历证券交易：建仓 / 结算（做多）；保证金空头做空 */
import type { Env } from './types';
import { getStockSeries, getFeePercent, getShortConfig, shortCloseFeeRate, STOCK_BASE } from './stock';
import { debit, refund, getBalance, ensureAccount } from './seniority';

export interface TradeResult {
  ok: boolean;
  message: string;
  price?: number;
  quantity?: number;
  amount?: number;
  balance?: number;
  holdings?: number;
  fee?: number;
  base?: number;
  feePercent?: number;
}

export async function getHoldings(env: Env, guildId: string, userId: string): Promise<number> {
  const row = await env.DB.prepare('SELECT quantity FROM stock_holdings WHERE guild_id = ? AND user_id = ?').bind(guildId, userId).first<{ quantity: number }>();
  return Number(row?.quantity ?? 0);
}

async function currentPrice(env: Env, guildId: string): Promise<number> {
  const series = await getStockSeries(env.DB, guildId);
  const last = series[series.length - 1];
  return Number(last?.value ?? STOCK_BASE);
}

/** 建仓：花费 = 向上取整(数量 × 现价)，买入不收手续费 */
export async function buySecurities(env: Env, guildId: string, userId: string, quantity: number): Promise<TradeResult> {
  if (!Number.isInteger(quantity) || quantity < 1) return { ok: false, message: '建仓数量须为正整数' };
  if (quantity > 1000000) return { ok: false, message: '建仓数量过大' };
  const price = await currentPrice(env, guildId);
  const costOf = (q: number) => Math.ceil(q * price);
  await ensureAccount(env.DB, guildId, userId);
  const bal = await getBalance(env.DB, guildId, userId);
  const cost = costOf(quantity);
  if (bal < cost) {
    let affordable = 0;
    while (costOf(affordable + 1) <= bal && affordable < quantity) affordable += 1;
    return { ok: false, message: `资历不足：建仓 ${quantity} 证券需 ${cost} 资历（现价 ${price}），你当前 ${bal} 资历${affordable > 0 ? `，最多可建仓 ${affordable} 证券` : ''}`, price, balance: bal };
  }
  const d = await debit(env.DB, guildId, userId, cost, `股票建仓 ${quantity} 证券 @ ${price}`, 'STOCK_BUY', null);
  if (!d.ok) return { ok: false, message: '扣费失败，请重试', price };
  await env.DB
    .prepare("INSERT INTO stock_holdings (guild_id, user_id, quantity, updated_at) VALUES (?, ?, ?, datetime('now')) ON CONFLICT(guild_id, user_id) DO UPDATE SET quantity = quantity + excluded.quantity, updated_at = datetime('now')")
    .bind(guildId, userId, quantity)
    .run();
  const holdings = await getHoldings(env, guildId, userId);
  return { ok: true, message: `建仓成功：买入 ${quantity} 证券，花费 ${cost} 资历（现价 ${price}，买入不收手续费）`, price, quantity, amount: cost, base: cost, balance: d.balance, holdings };
}

/** 结算：到账 = 向上取整(数量 × 现价) - 向下取整(该金额 × 手续费%) */
export async function sellSecurities(env: Env, guildId: string, userId: string, quantity: number): Promise<TradeResult> {
  if (!Number.isInteger(quantity) || quantity < 1) return { ok: false, message: '结算数量须为正整数' };
  const have = await getHoldings(env, guildId, userId);
  if (have < quantity) return { ok: false, message: `持仓不足：你当前只有 ${have} 证券`, holdings: have };
  const price = await currentPrice(env, guildId);
  const feePercent = await getFeePercent(env.DB, guildId);
  const base = Math.ceil(quantity * price);
  const fee = Math.floor((base * feePercent) / 100);
  const net = base - fee;
  await env.DB.prepare('UPDATE stock_holdings SET quantity = quantity - ?, updated_at = datetime(\'now\') WHERE guild_id = ? AND user_id = ?').bind(quantity, guildId, userId).run();
  const bal = await refund(env.DB, guildId, userId, net, `股票结算 ${quantity} 证券 @ ${price}（含手续费 ${fee}）`, 'STOCK_SELL', null);
  const holdings = await getHoldings(env, guildId, userId);
  return { ok: true, message: `结算成功：卖出 ${quantity} 证券，成交额 ${base} 资历 - 手续费 ${fee}（${feePercent}%）= 实际到账 ${net} 资历（现价 ${price}）`, price, quantity, amount: net, base, fee, feePercent, balance: bal, holdings };
}

// ---------------- 保证金空头（做空） ----------------
export interface ShortPosition {
  id: number;
  quantity: number;
  open_price: number;
  margin_remaining: number;
}

export interface ShortResult {
  ok: boolean;
  message: string;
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
}

export async function getShortQuantity(env: Env, guildId: string, userId: string): Promise<number> {
  const row = await env.DB.prepare("SELECT COALESCE(SUM(quantity),0) AS q FROM stock_shorts WHERE guild_id = ? AND user_id = ? AND status = 'OPEN'").bind(guildId, userId).first<{ q: number }>();
  return Number(row?.q ?? 0);
}

async function openShortPositions(env: Env, guildId: string, userId: string): Promise<ShortPosition[]> {
  return env.DB
    .prepare("SELECT id, quantity, open_price, margin_remaining FROM stock_shorts WHERE guild_id = ? AND user_id = ? AND status = 'OPEN' ORDER BY id ASC")
    .bind(guildId, userId)
    .all<ShortPosition>()
    .then((r) => r.results ?? []);
}

/** 开空：冻结保证金 = ceil(数量 × 现价 × 保证金比例/100)；开空收取手续费（向下取整） */
export async function openShort(env: Env, guildId: string, userId: string, quantity: number): Promise<ShortResult> {
  if (!Number.isInteger(quantity) || quantity < 1) return { ok: false, message: '做空数量须为正整数' };
  if (quantity > 1000000) return { ok: false, message: '做空数量过大' };
  const price = await currentPrice(env, guildId);
  const cfg = await getShortConfig(env.DB, guildId);
  const margin = Math.ceil((quantity * price * cfg.margin_percent) / 100);
  // 开空手续费：按成交额（ceil(数量×现价)）× 买卖手续费%，向下取整
  const tradeFee = Math.floor((Math.ceil(quantity * price) * (await getFeePercent(env.DB, guildId))) / 100);
  await ensureAccount(env.DB, guildId, userId);
  const bal = await getBalance(env.DB, guildId, userId);
  const cost = margin + tradeFee;
  if (bal < cost) {
    return { ok: false, message: `资历不足：开空 ${quantity} 证券需保证金 ${margin} + 手续费 ${tradeFee} = ${cost} 资历（现价 ${price}，保证金比例 ${cfg.margin_percent}%），你当前 ${bal} 资历`, price, balance: bal };
  }
  const d = await debit(env.DB, guildId, userId, cost, `股票做空 ${quantity} 证券 @ ${price}（保证金 ${margin} + 手续费 ${tradeFee}）`, 'STOCK_SHORT_OPEN', null);
  if (!d.ok) return { ok: false, message: '扣费失败，请重试', price };
  await env.DB
    .prepare("INSERT INTO stock_shorts (guild_id, user_id, quantity, open_price, margin_remaining, status) VALUES (?, ?, ?, ?, ?, 'OPEN')")
    .bind(guildId, userId, quantity, price, margin)
    .run();
  const shortQuantity = await getShortQuantity(env, guildId, userId);
  return { ok: true, message: 'ok', price, quantity, margin, fee: tradeFee, balance: d.balance, shortQuantity };
}

/** 平仓：FIFO 跨仓位平仓；部分平仓按本次数量收取阶梯手续费（按成交额），全平不收 */
export async function closeShort(env: Env, guildId: string, userId: string, quantity: number): Promise<ShortResult> {
  if (!Number.isInteger(quantity) || quantity < 1) return { ok: false, message: '平仓数量须为正整数' };
  const positions = await openShortPositions(env, guildId, userId);
  const totalOpen = positions.reduce((a, p) => a + p.quantity, 0);
  if (totalOpen <= 0) return { ok: false, message: '你没有可平仓的空头持仓', shortQuantity: 0 };
  if (quantity > totalOpen) return { ok: false, message: `平仓数量超过持仓：你当前共 ${totalOpen} 证券空头`, shortQuantity: totalOpen };

  const price = await currentPrice(env, guildId);
  const cfg = await getShortConfig(env.DB, guildId);
  const isFullClose = quantity === totalOpen;

  let remain = quantity;
  let marginRelease = 0;
  let pnlSum = 0;
  const stmts: D1PreparedStatement[] = [];
  for (const p of positions) {
    if (remain <= 0) break;
    const take = Math.min(remain, p.quantity);
    const closingAll = take === p.quantity;
    const release = closingAll ? p.margin_remaining : Math.floor((p.margin_remaining * take) / p.quantity);
    const pnl = Math.ceil((p.open_price - price) * take);
    marginRelease += release;
    pnlSum += pnl;
    const newQty = p.quantity - take;
    const newMargin = p.margin_remaining - release;
    if (newQty <= 0) {
      stmts.push(env.DB.prepare("UPDATE stock_shorts SET quantity = 0, margin_remaining = 0, status = 'CLOSED', closed_at = datetime('now') WHERE id = ?").bind(p.id));
    } else {
      stmts.push(env.DB.prepare('UPDATE stock_shorts SET quantity = ?, margin_remaining = ? WHERE id = ?').bind(newQty, newMargin, p.id));
    }
    remain -= take;
  }
  await env.DB.batch(stmts);

  const tradeAmount = Math.ceil(quantity * price);
  const feeRate = isFullClose ? 0 : shortCloseFeeRate(cfg, quantity);
  const fee = isFullClose ? 0 : Math.floor((tradeAmount * feeRate) / 100);

  let out = marginRelease + pnlSum - fee;
  let liquidated = false;
  if (out < 0) { out = 0; liquidated = true; }
  const bal = out > 0 ? await refund(env.DB, guildId, userId, out, `股票平仓 ${quantity} 证券 @ ${price}（盈亏 ${pnlSum}，手续费 ${fee}）`, 'STOCK_SHORT_CLOSE', null) : await getBalance(env.DB, guildId, userId);
  const shortQuantity = await getShortQuantity(env, guildId, userId);
  return { ok: true, message: 'ok', price, quantity, margin: marginRelease, pnl: pnlSum, fee, feeRate, refund: out, balance: bal, shortQuantity, liquidated };
}

/** 强平：价格上升使浮亏 ≥ 剩余保证金时，整仓强平，退还 0 */
export async function forceLiquidateShorts(env: Env, guildId: string): Promise<{ liquidated: number; users: string[]; margins: { user_id: string; margin: number }[] }> {
  const price = await currentPrice(env, guildId);
  const rows = await env.DB
    .prepare("SELECT id, user_id, quantity, open_price, margin_remaining FROM stock_shorts WHERE guild_id = ? AND status = 'OPEN'")
    .bind(guildId)
    .all<{ id: number; user_id: string; quantity: number; open_price: number; margin_remaining: number }>();
  let n = 0;
  const users: string[] = [];
  const marginByUser = new Map<string, number>();
  for (const r of rows.results ?? []) {
    const loss = (price - Number(r.open_price)) * Number(r.quantity);
    if (loss >= Number(r.margin_remaining)) {
      await env.DB.prepare("UPDATE stock_shorts SET quantity = 0, margin_remaining = 0, status = 'CLOSED', closed_at = datetime('now') WHERE id = ?").bind(r.id).run();
      n++;
      if (!users.includes(r.user_id)) users.push(r.user_id);
      marginByUser.set(r.user_id, (marginByUser.get(r.user_id) ?? 0) + Number(r.margin_remaining));
    }
  }
  return { liquidated: n, users, margins: [...marginByUser.entries()].map(([user_id, margin]) => ({ user_id, margin })) };
}
