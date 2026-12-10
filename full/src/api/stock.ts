/** 股票系统后台接口（仅所有者） */
import { json, jsonError, requireOwner } from '../auth';
import { addAudit } from '../db';
import {
  advanceStock,
  rollbackStock,
  getStockSeries,
  addStockNews,
  listStockNews,
  getFeePercent,
  setFeePercent,
  getShortConfig,
  setShortConfig,
  getBetConfig,
  setBetConfig,
  STOCK_BASE,
  STOCK_FEE_DEFAULT,
  STOCK_FEE_MIN,
  STOCK_FEE_MAX,
  SHORT_DEFAULT,
  BET_DEFAULT,
} from '../stock';
import { forceLiquidateShorts } from '../stocktrading';
import { settleDueBets, splitBetsOnLiquidation } from '../stockbet';
import type { Env } from '../types';

const NEWS_MAX = 200;

function guildId(env: Env): string {
  return env.GUILD_ID ?? '';
}

function readNews(raw: unknown): { ok: true; text: string } | { ok: false; error: string } {
  const text = String(raw ?? '').trim();
  if (text.length > NEWS_MAX) return { ok: false, error: `新闻不超过 ${NEWS_MAX} 字` };
  return { ok: true, text };
}

/** GET /api/stock */
export async function handleStockGet(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  const [points, fee, news, short, bet] = await Promise.all([getStockSeries(env.DB, gid), getFeePercent(env.DB, gid), listStockNews(env.DB, gid, 20), getShortConfig(env.DB, gid), getBetConfig(env.DB, gid)]);
  return json({
    ok: true,
    base: STOCK_BASE,
    unit: '资历',
    points,
    fee_percent: fee,
    fee_min: STOCK_FEE_MIN,
    fee_max: STOCK_FEE_MAX,
    news,
    short,
    bet,
  });
}

/** GET /api/public/stock —— 游客端公开数据（无需登录）：走势、手续费、新闻 */
export async function handlePublicStock(env: Env): Promise<Response> {
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  const [points, fee, news] = await Promise.all([getStockSeries(env.DB, gid), getFeePercent(env.DB, gid), listStockNews(env.DB, gid, 20)]);
  return json(
    { ok: true, base: STOCK_BASE, unit: '资历', points, fee_percent: fee, news },
    200
  );
}

/** POST /api/stock/advance —— 按输入的 -/+数字 推进一次走势，可附带新闻 */
export async function handleStockAdvance(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  let b: Record<string, unknown>;
  try {
    b = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonError(400, '请求体格式错误');
  }
  const raw = b.delta;
  const delta = typeof raw === 'number' ? raw : parseFloat(String(raw ?? '').trim());
  if (!Number.isFinite(delta)) return jsonError(400, '请输入形如 +1.5 或 -0.8 的数字');
  const news = readNews(b.news);
  if (!news.ok) return jsonError(400, news.error);

  const before = await getStockSeries(env.DB, gid);
  const prev = before[before.length - 1]?.value ?? STOCK_BASE;
  const r = await advanceStock(env.DB, gid, delta);
  if (!r.ok) return json({ ok: false, error: r.error, base: STOCK_BASE, points: r.series }, 400);
  const now = r.series[r.series.length - 1]?.value ?? prev;
  if (news.text) await addStockNews(env.DB, gid, 'TREND', news.text, { delta });
  await addAudit(env.DB, {
    actor_id: g.moderator.discord_id,
    actor_name: g.moderator.username,
    action: 'STOCK_ADVANCE',
    detail: `股票推进 ${delta >= 0 ? '+' : ''}${delta}：${prev} → ${now}${news.text ? '（附新闻）' : ''}`,
  });
  const newsList = await listStockNews(env.DB, gid, 20);
  let liquidated = 0;
  try {
    const liq = await forceLiquidateShorts(env, gid);
    liquidated = liq.liquidated;
    for (const m of liq.margins) {
      await splitBetsOnLiquidation(env, gid, m.user_id, m.margin).catch(() => null);
    }
  } catch (e) {
    console.error('[stock] liquidation error', e);
  }
  try {
    await settleDueBets(env, gid);
  } catch (e) {
    console.error('[stock] settle bets error', e);
  }
  return json({ ok: true, base: STOCK_BASE, points: r.series, news: newsList, liquidated });
}

/** POST /api/stock/rollback —— 回滚一次推进（删除最新走势点） */
export async function handleStockRollback(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  const before = await getStockSeries(env.DB, gid);
  const prevVal = before.length ? before[before.length - 1].value : STOCK_BASE;
  const r = await rollbackStock(env.DB, gid);
  if (!r.ok) return json({ ok: false, error: r.error, base: STOCK_BASE, points: r.series }, 400);
  const now = r.series[r.series.length - 1].value;
  await addAudit(env.DB, {
    actor_id: g.moderator.discord_id,
    actor_name: g.moderator.username,
    action: 'STOCK_ROLLBACK',
    detail: `股票回滚一次：${prevVal} → ${now}`,
  });
  const newsList = await listStockNews(env.DB, gid, 20);
  return json({ ok: true, base: STOCK_BASE, points: r.series, news: newsList });
}

/** POST /api/stock/fee —— 设置手续费比例（百分比，1-100），可附带新闻 */
export async function handleStockFee(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  let b: Record<string, unknown>;
  try {
    b = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonError(400, '请求体格式错误');
  }
  const raw = b.fee_percent;
  const fee = typeof raw === 'number' ? raw : parseInt(String(raw ?? '').trim(), 10);
  if (!Number.isInteger(fee) || fee < STOCK_FEE_MIN || fee > STOCK_FEE_MAX) {
    return jsonError(400, `手续费比例须为 ${STOCK_FEE_MIN}-${STOCK_FEE_MAX} 的整数（百分比）`);
  }
  const news = readNews(b.news);
  if (!news.ok) return jsonError(400, news.error);

  const before = await getFeePercent(env.DB, gid);
  const changed = before !== fee;
  if (changed) await setFeePercent(env.DB, gid, fee);
  if (news.text) await addStockNews(env.DB, gid, 'FEE', news.text, { feeBefore: before, feeAfter: fee });
  if (changed || news.text) {
    await addAudit(env.DB, {
      actor_id: g.moderator.discord_id,
      actor_name: g.moderator.username,
      action: 'STOCK_FEE_UPDATE',
      detail: `股票手续费 ${before}% → ${fee}%${news.text ? '（附新闻）' : ''}`,
    });
  }
  const newsList = await listStockNews(env.DB, gid, 20);
  return json({ ok: true, fee_percent: fee, changed, news: newsList, default: STOCK_FEE_DEFAULT });
}

/** POST /api/stock/short-config —— 保存做空配置（保证金比例 + 三段阶梯平仓费率） */
export async function handleStockShortConfig(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  let b: Record<string, unknown>;
  try {
    b = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonError(400, '请求体格式错误');
  }
  const toInt = (v: unknown) => (typeof v === 'number' ? v : parseInt(String(v ?? '').trim(), 10));
  const marginPercent = toInt(b.margin_percent);
  const feeLt3 = toInt(b.fee_lt3);
  const fee310 = toInt(b.fee_3_10);
  const feeGt10 = toInt(b.fee_gt10);
  if (!Number.isInteger(marginPercent) || marginPercent < 10 || marginPercent > 100) return jsonError(400, '保证金比例须为 10-100 的整数（%）');
  for (const [v, name] of [[feeLt3, '小于3档费率'], [fee310, '3-10档费率'], [feeGt10, '10以上档费率']] as Array<[number, string]>) {
    if (!Number.isInteger(v) || v < 0 || v > 100) return jsonError(400, `${name}须为 0-100 的整数（%）`);
  }
  const cfg = { margin_percent: marginPercent, fee_lt3: feeLt3, fee_3_10: fee310, fee_gt10: feeGt10 };
  await setShortConfig(env.DB, gid, cfg);
  await addAudit(env.DB, {
    actor_id: g.moderator.discord_id,
    actor_name: g.moderator.username,
    action: 'STOCK_SHORT_CONFIG',
    detail: `做空配置：保证金 ${cfg.margin_percent}%，平仓费率 <3:${cfg.fee_lt3}% 3-10:${cfg.fee_3_10}% >10:${cfg.fee_gt10}%`,
  });
  return json({ ok: true, short: cfg, default: SHORT_DEFAULT });
}

/** POST /api/stock/bet-config —— 保存观望设置（结算次数、赔率倍数、下注金额范围） */
export async function handleStockBetConfig(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  let b: Record<string, unknown>;
  try {
    b = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonError(400, '请求体格式错误');
  }
  const toInt = (v: unknown) => (typeof v === 'number' ? v : parseInt(String(v ?? '').trim(), 10));
  const settleMoves = toInt(b.settle_moves);
  const mult = toInt(b.payout_multiplier);
  const betMin = toInt(b.bet_min);
  const betMax = toInt(b.bet_max);
  if (!Number.isInteger(settleMoves) || settleMoves < 1 || settleMoves > 100) return jsonError(400, '结算等待波动次数须为 1-100 的整数');
  if (!Number.isInteger(mult) || mult < 1 || mult > 100) return jsonError(400, '赔率倍数须为 1-100 的整数');
  if (!Number.isInteger(betMin) || betMin < 0 || betMin > 1000000) return jsonError(400, '下注金额下限须为非负整数');
  if (!Number.isInteger(betMax) || betMax < betMin || betMax > 100000000) return jsonError(400, '下注金额上限须 ≥ 下限');
  const cfg = { settle_moves: settleMoves, payout_multiplier: mult, bet_min: betMin, bet_max: betMax };
  await setBetConfig(env.DB, gid, cfg);
  await addAudit(env.DB, {
    actor_id: g.moderator.discord_id,
    actor_name: g.moderator.username,
    action: 'STOCK_BET_CONFIG',
    detail: `观望设置：结算 ${cfg.settle_moves} 次波动，赔率 ${cfg.payout_multiplier} 倍，下注 ${cfg.bet_min}-${cfg.bet_max}`,
  });
  return json({ ok: true, bet: cfg, default: BET_DEFAULT });
}
