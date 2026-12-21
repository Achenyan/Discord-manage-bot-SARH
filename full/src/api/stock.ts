/** 股票系统后台接口（仅所有者） */
import { json, jsonError, requireOwner } from '../auth';
import { hmacHex, safeEqual } from './signature';
import { addAudit } from '../db';
import { saveChartSnapshot } from '../chart-snap';
import {
  advanceStock,
  rollbackStock,
  getStockSeries,
  applySectorPush,
  listSectors,
  reorderSectors,
  fallbackMissingBucket,
  saveSector,
  deleteSector,
  addStockNews,
  listStockNews,
  listStockNewsPage,
  getFeePercent,
  setFeePercent,
  getFeeThreshold,
  setFeeThreshold,
  getSectorFeeDefaults,
  setSectorFeeDefaults,
  getShortConfig,
  setShortConfig,
  getBetConfig,
  setBetConfig,
  getBroadcastChannel,
  setBroadcastChannel,
  getSymbolName,
  MAIN_SYMBOL,
  FS_SYMBOL,
  FS_NAME,
  MAIN_NAME,
  getFsBase,
  getFsWindowHours,
  setFsWindowHours,
  getFsPersonId,
  setFsPersonId,
  getSymbolFeeConfig,
  addStockPushLog,
  listStockPushLog,
  STOCK_BASE,
  STOCK_FEE_DEFAULT,
  STOCK_FEE_MIN,
  STOCK_FEE_MAX,
  SHORT_DEFAULT,
  BET_DEFAULT,
} from '../stock';
import { forceLiquidateShorts } from '../stocktrading';
import { getMainRoundQtyLimit, setMainRoundQtyLimit, MAIN_ROUND_QTY_DEFAULT } from '../stock';
import {
  getExposureConfig,
  setExposureConfig,
  getTaxConfig,
  setTaxConfig,
  taxConfigJson,
  taxTiersText,
  EXPOSURE_DEFAULT,
  TAX_DEFAULT,
  type ExposureConfig,
} from '../stock';
import { validateTaxConfigInput } from '../accumulated-tax';
import { settleDueBets, splitBetsOnLiquidation } from '../stockbet';
import type { Env } from '../types';

const DISCORD_API = 'https://discord.com/api/v10';
const NEWS_MAX = 200;

async function postStockEmbed(env: Env, channelId: string, embed: unknown): Promise<boolean> {
  if (!env.BOT_TOKEN || !channelId) return false;
  try {
    const res = await fetch(`${DISCORD_API}/channels/${channelId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bot ${env.BOT_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ embeds: [embed] }),
    });
    if (!res.ok) console.error('[stock] broadcast failed', res.status, await res.text().catch(() => ''));
    return res.ok;
  } catch (e) {
    console.error('[stock] broadcast error', e);
    return false;
  }
}

/** 播报：价格变动 */
async function broadcastPrice(env: Env, channelId: string, prev: number, now: number, news: string, symbolName = ''): Promise<void> {
  const dir = now > prev ? 1 : now < prev ? -1 : 0;
  const color = dir > 0 ? 0xed4245 : dir < 0 ? 0x3fb950 : 0x9a9a9a;
  const desc = [`**${prev}  →  ${now}**`, '最新新闻：', `__${news || '暂无'}__`].join('\n');
  await postStockEmbed(env, channelId, { title: symbolName ? `${symbolName} 新价格变动：` : '新价格变动：', description: desc.slice(0, 4000), color });
}

/** 播报：手续费变动 */
/** 门槛展示文案：0 表示不设门槛 */
function feeThresholdText(v: number): string {
  return v > 0 ? `${v} 资历` : '不限';
}

/** 播报：手续费变动（比例与门槛，变动的项加粗） */
async function broadcastFee(
  env: Env,
  channelId: string,
  before: number,
  after: number,
  thresholdBefore: number,
  thresholdAfter: number,
  news: string
): Promise<void> {
  const feeChanged = before !== after;
  const thresholdChanged = thresholdBefore !== thresholdAfter;
  const feeLine = feeChanged ? `**${before}%  →  ${after}%**` : `手续费比例：${after}%`;
  const thresholdLine = thresholdChanged
    ? `**交易额门槛 ${feeThresholdText(thresholdBefore)} → ${feeThresholdText(thresholdAfter)}**`
    : `交易额门槛：${feeThresholdText(thresholdAfter)}`;
  const desc = [feeLine, thresholdLine, '', '最新新闻：', `__${news || '暂无'}__`].join('\n');
  await postStockEmbed(env, channelId, { title: '最新手续费变动：', description: desc.slice(0, 4000), color: 0x9c862f });
}

/** 播报：做空爆仓（合并为一条 Embed，每 10 个一批，超出分批发送） */
async function broadcastLiquidations(env: Env, channelId: string, items: { user_id: string; symbol_name: string; quantity: number; margin: number }[]): Promise<void> {
  if (!items.length) return;
  const perPage = 10;
  for (let i = 0; i < items.length; i += perPage) {
    const chunk = items.slice(i, i + perPage);
    const blocks = chunk.map((m) => `<@${m.user_id}>的 ${m.symbol_name} ${m.quantity} 张空头因亏损超过保证金数量爆仓！\n预计损失达：${Math.round(m.margin)} 资历`);
    const desc = [blocks.join('\n\n'), '> 胡闹股票官方提醒您：做空有风险，下场需谨慎'].join('\n\n');
    await postStockEmbed(env, channelId, { title: '空中飞人！', description: desc.slice(0, 4000), color: 0xed4245 });
  }
}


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
  const ADMIN_POINT_LIMIT = 300;
  const [points, fee, feeThreshold, sectorFee, news, short, bet, broadcastChannel, sectors, roundQty, exposure, tax] = await Promise.all([
    getStockSeries(env.DB, gid, MAIN_SYMBOL, STOCK_BASE, ADMIN_POINT_LIMIT),
    getFeePercent(env.DB, gid),
    getFeeThreshold(env.DB, gid),
    getSectorFeeDefaults(env.DB, gid),
    listStockNews(env.DB, gid, 20),
    getShortConfig(env.DB, gid),
    getBetConfig(env.DB, gid),
    getBroadcastChannel(env.DB, gid),
    listSectors(env.DB, gid),
    getMainRoundQtyLimit(env.DB, gid),
    getExposureConfig(env.DB, gid),
    getTaxConfig(env.DB, gid),
  ]);
  const sectorRows = await Promise.all(
    sectors.map(async (s) => {
      const series = await getStockSeries(env.DB, gid, s.symbol, s.base_price, ADMIN_POINT_LIMIT);
      const last = series[series.length - 1];
      return { ...s, price: Number(last?.value ?? s.base_price), delta: Number(last?.delta ?? 0) };
    })
  );
  // FS 大盘：跟踪的重要人物 + 最近一桶的新帖/说话数据（给后台面板看）
  const fsPersonId = await getFsPersonId(env.DB, gid);
  const fsStat = await env.DB
    .prepare('SELECT bucket_start, posts, replies, info, delta, price FROM stock_sector_stats WHERE guild_id = ? AND symbol = ? ORDER BY bucket_start DESC LIMIT 1')
    .bind(gid, FS_SYMBOL)
    .first<{ bucket_start: number; posts: number; replies: number; info: number; delta: number; price: number }>();
  const fsSeries = await getStockSeries(env.DB, gid, FS_SYMBOL, await getFsBase(env.DB, gid), PUBLIC_POINT_LIMIT);
  const fs = {
    symbol: FS_SYMBOL,
    name: FS_NAME,
    person_id: fsPersonId,
    price: Number(fsSeries[fsSeries.length - 1]?.value ?? 30),
    seq: Number(fsSeries[fsSeries.length - 1]?.seq ?? 0),
    base: await getFsBase(env.DB, gid),
    points: fsSeries,
    window_hours: await getFsWindowHours(env.DB, gid),
    last_bucket: fsStat ? { bucket_start: Number(fsStat.bucket_start), posts: Number(fsStat.posts), messages: Number(fsStat.replies), info: Number(fsStat.info) } : null,
  };
  return json({
    ok: true,
    base: STOCK_BASE,
    unit: '资历',
    points,
    fee_percent: fee,
    fee_threshold: feeThreshold,
    sector_fee_percent: sectorFee.percent,
    sector_fee_threshold: sectorFee.threshold,
    fee_min: STOCK_FEE_MIN,
    fee_max: STOCK_FEE_MAX,
    news,
    short,
    bet,
    broadcast_channel_id: broadcastChannel,
    sectors: sectorRows,
    main_round_qty_limit: roundQty,
    main_round_qty_default: MAIN_ROUND_QTY_DEFAULT,
    exposure,
    exposure_default: EXPOSURE_DEFAULT,
    fs,
    tax,
    tax_default: TAX_DEFAULT,
  });
}


/** GET /api/public/news?page=0 —— 游客页历史新闻（每页 10 条，公开） */
export async function handlePublicNews(request: Request, env: Env): Promise<Response> {
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  const url = new URL(request.url);
  const raw = Number(url.searchParams.get('page') ?? '0');
  const page = Number.isFinite(raw) ? Math.trunc(raw) : 0;
  try {
    const data = await listStockNewsPage(env.DB, gid, page, 10);
    return json({
      ok: true,
      page: data.page,
      total_pages: data.totalPages,
      total: data.total,
      items: data.items.map((n) => ({
        kind: n.kind,
        delta: n.delta == null ? null : Number(n.delta),
        fee_before: n.fee_before == null ? null : Number(n.fee_before),
        fee_after: n.fee_after == null ? null : Number(n.fee_after),
        content: String(n.content || ''),
        created_at: String(n.created_at || ''),
      })),
    });
  } catch (e) {
    console.error('[news] public history error', e);
    return jsonError(503, '新闻暂时不可用');
  }
}

/** GET /api/public/stock —— 游客端公开数据（无需登录）：走势、手续费、新闻 */
const PUBLIC_POINT_LIMIT = 60;
const PUBLIC_CACHE_SECONDS = 60;

export async function handlePublicStock(request: Request, env: Env): Promise<Response> {
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  const cacheHeaders: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': `public, max-age=${PUBLIC_CACHE_SECONDS}`,
  };
  // 边缘缓存：游客页定时轮询同一地址，命中缓存就不读库
  // 注意：res.body 只能被消费一次，不能同时交给新 Response 和 cache.put（会抛错 → 500 → 页面图表冻在旧数据）
  let cache: Cache | null = null;
  let cacheKey: Request | null = null;
  try {
    cache = (caches as unknown as { default: Cache }).default;
    cacheKey = new Request(request.url, { method: 'GET' });
    const hit = await cache.match(cacheKey);
    if (hit) return hit;
  } catch {
    cache = null;
    cacheKey = null;
  }
  try {
    const res = await buildPublicStock(env, gid);
    const bodyText = await res.text();
    const out = new Response(bodyText, { status: res.status, headers: cacheHeaders });
    if (cache && cacheKey) {
      await cache.put(cacheKey, new Response(bodyText, { status: 200, headers: cacheHeaders })).catch(() => null);
    }
    return out;
  } catch (e) {
    console.error('[stock] public stock error', e);
    return new Response(
      JSON.stringify({ ok: false, degraded: true, message: '行情暂时不可用，请稍后再试', base: STOCK_BASE, points: [], sectors: [], fs: null, news: [] }),
      { status: 200, headers: { ...cacheHeaders, 'Cache-Control': 'no-store' } }
    );
  }
}

async function buildPublicStock(env: Env, gid: string): Promise<Response> {
  const [points, fee, news, sectorList] = await Promise.all([getStockSeries(env.DB, gid, MAIN_SYMBOL, STOCK_BASE, PUBLIC_POINT_LIMIT), getFeePercent(env.DB, gid), listStockNews(env.DB, gid, 20), listSectors(env.DB, gid)]);
  const sectors = await Promise.all(
    sectorList
      .filter((s) => s.enabled === 1 && s.symbol !== FS_SYMBOL)
      .map(async (s) => {
        const series = await getStockSeries(env.DB, gid, s.symbol, s.base_price, PUBLIC_POINT_LIMIT);
        const last = series[series.length - 1];
        return { symbol: s.symbol, name: s.name, base_price: s.base_price, price: Number(last?.value ?? s.base_price), delta: Number(last?.delta ?? 0), points: series.slice(-40) };
      })
  );
  // FS 大盘单独给一份，游客页要与大盘并排展示
  const fsSeries = await getStockSeries(env.DB, gid, FS_SYMBOL, await getFsBase(env.DB, gid), PUBLIC_POINT_LIMIT);
  const fsLast = fsSeries[fsSeries.length - 1];
  const fsFee = await getSymbolFeeConfig(env, gid, FS_SYMBOL);
  const fs = {
    symbol: FS_SYMBOL,
    name: FS_NAME,
    base_price: await getFsBase(env.DB, gid),
    price: Number(fsLast?.value ?? 30),
    delta: Number(fsLast?.delta ?? 0),
    fee_percent: fsFee.percent,
    fee_threshold: fsFee.threshold,
    points: fsSeries.slice(-40),
  };
  return json({ ok: true, base: STOCK_BASE, unit: '资历', points, fee_percent: fee, news, sectors, fs }, 200);
}

type StockSettlementRun = { liquidated: number; settledBets: number; errors: string[] };
/** 推进（任何标的）后统一处理：强平 → 爆仓瓜分下注 → 播报 → 到期下注结算；并记录最新走势点已发生结算/失败，禁止回滚造成资产与价格不一致。 */
async function runStockSettlements(env: Env, gid: string, channel: string, symbols?: string[]): Promise<StockSettlementRun> {
  let liquidated = 0;
  let settledBets = 0;
  const errors: string[] = [];
  try {
    const liq = await forceLiquidateShorts(env, gid, symbols);
    liquidated = liq.liquidated;
    const items: { user_id: string; symbol_name: string; quantity: number; margin: number }[] = [];
    for (const m of liq.margins) {
      await splitBetsOnLiquidation(env, gid, m.user_id, m.margin, m.symbol).catch(() => null);
      items.push({ user_id: m.user_id, symbol_name: await getSymbolName(env.DB, gid, m.symbol), quantity: m.quantity, margin: m.margin });
    }
    if (channel && items.length) await broadcastLiquidations(env, channel, items).catch(() => null);
  } catch (e) {
    console.error('[stock] liquidation error', e);
    errors.push('强平处理失败');
  }
  try {
    const settled = await settleDueBets(env, gid, symbols);
    settledBets = Number(settled.settled) || 0;
  } catch (e) {
    console.error('[stock] settle bets error', e);
    errors.push('到期下注结算失败');
  }
  if (liquidated > 0 || settledBets > 0 || errors.length > 0) {
    let syms = [...new Set((symbols || []).map((s) => String(s || MAIN_SYMBOL)))];
    if (!syms.length) {
      const rows = await env.DB.prepare('SELECT DISTINCT symbol FROM stock_points WHERE guild_id = ?').bind(gid).all<{ symbol?: string }>().catch(() => ({ results: [] as Array<{ symbol?: string }> }));
      syms = (rows.results ?? []).map((r) => String(r.symbol || MAIN_SYMBOL));
    }
    for (const sym of syms) {
      await env.DB.prepare(`UPDATE stock_points SET settlements = settlements + ?, settlement_failed = CASE WHEN ? THEN 1 ELSE settlement_failed END
        WHERE guild_id = ? AND symbol = ? AND seq = (SELECT MAX(seq) FROM stock_points WHERE guild_id = ? AND symbol = ?)`)
        .bind(liquidated + settledBets > 0 ? 1 : 0, errors.length > 0 ? 1 : 0, gid, sym, gid, sym).run().catch((e) => console.error('[stock] mark settlement point error', e));
    }
  }
  return { liquidated, settledBets, errors };
}

/** POST /api/stock/advance —— 按输入的 -/+数字 推进一次走势，可附带新闻 */

/** PUT /api/stock/sectors/reorder —— 保存板块股拖拽排序（仅 owner，完整有序 ID 集合） */
export async function handleReorderSectors(request: Request, env: Env): Promise<Response> {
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
  const raw = b.ids ?? b.sector_ids;
  if (!Array.isArray(raw) || raw.length === 0) return jsonError(400, 'ids 必须为非空数组');
  const ids = raw.map((x) => Number(x));
  if (ids.some((n) => !Number.isInteger(n))) return jsonError(400, '板块 ID 必须为整数');
  const r = await reorderSectors(env.DB, gid, ids);
  if (!r.ok) return jsonError(400, r.error || '排序保存失败');
  await addAudit(env.DB, {
    actor_id: g.moderator.discord_id,
    actor_name: g.moderator.username,
    action: 'STOCK_SECTOR_REORDER',
    detail: `板块股顺序：${ids.join(" → ")}`,
  });
  const sectors = await listSectors(env.DB, gid);
  return json({ ok: true, sectors });
}


/** 定时任务用：整桶缺失兜底（上一个 30 分钟桶完全没数据时随机走一次） */
export async function runStockBucketFallback(env: Env): Promise<number> {
  const gid = guildId(env);
  if (!gid) return 0;
  const r = await fallbackMissingBucket(env);
  if (!r.applied.length) return 0;
  const channel = await getBroadcastChannel(env.DB, gid);
  const symbols = r.applied.map((a) => a.symbol);
  const settlement = await runStockSettlements(env, gid, channel, symbols).catch((e) => ({ liquidated: 0, settledBets: 0, errors: [String(e)] }));
  const liquidated = settlement.liquidated;
  if (settlement.errors.length) console.error('[stock] fallback settlement partial failure', settlement.errors);
  try {
    await addStockPushLog(env.DB, gid, {
      bucketStart: r.bucketStart,
      at: Math.floor(Date.now() / 1000),
      received: 0,
      applied: 0,
      skipped: 0,
      liquidated,
      fallback: r.applied.length,
      details: r.applied.map((a) => ({
        key: a.symbol,
        posts: 0,
        replies: 0,
        status: 'applied' as const,
        reason: 'fallback_missing',
        symbol: a.symbol,
        name: a.name,
        price: a.price,
        delta: a.delta,
      })),
    });
  } catch (e) {
    console.error('[stock] bucket fallback log error', e);
  }
  {
    const baseMap = new Map<string, number>();
    for (const t of await listSectors(env.DB, gid).catch(() => [])) baseMap.set(t.symbol, Number(t.base_price ?? STOCK_BASE));
    await Promise.all(symbols.map((sym) => saveChartSnapshot(env, gid, sym, baseMap.get(sym) ?? STOCK_BASE).catch(() => null)));
  }
  return r.applied.length;
}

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
  // 可选标的：默认大盘，传 FS 表示推进 FS 大盘
  const advSymbol = String(b.symbol ?? '').trim().toUpperCase() === FS_SYMBOL ? FS_SYMBOL : MAIN_SYMBOL;
  const advBase = advSymbol === FS_SYMBOL ? await getFsBase(env.DB, gid) : STOCK_BASE;

  const before = await getStockSeries(env.DB, gid, advSymbol, advBase);
  const prev = before[before.length - 1]?.value ?? advBase;
  const r = await advanceStock(env.DB, gid, delta, advSymbol, advBase);
  if (!r.ok) return json({ ok: false, error: r.error, base: advBase, points: r.series }, 400);
  const now = r.series[r.series.length - 1]?.value ?? prev;
  const warnings: string[] = [];
  // 价格变了：重渲染该标的的走势图快照（失败不影响主流程）
  await saveChartSnapshot(env, gid, advSymbol, advBase).catch(() => null);
  if (news.text) {
    try { await addStockNews(env.DB, gid, 'TREND', news.text, { delta }); }
    catch (e) { warnings.push('新闻保存失败'); console.error('[stock] advance news error', e); }
  }
  try {
    await addAudit(env.DB, {
      actor_id: g.moderator.discord_id,
      actor_name: g.moderator.username,
      action: 'STOCK_ADVANCE',
      detail: `${advSymbol === FS_SYMBOL ? 'FS大盘' : '股票'}推进 ${delta >= 0 ? '+' : ''}${delta}：${prev} → ${now}${news.text ? '（附新闻）' : ''}`,
    });
  } catch (e) { warnings.push('审计记录失败'); console.error('[stock] advance audit error', e); }
  const newsList = await listStockNews(env.DB, gid, 20);
  const channel = await getBroadcastChannel(env.DB, gid);
  if (channel) {
    await broadcastPrice(env, channel, prev, now, news.text || (newsList[0]?.content ?? ''), advSymbol === FS_SYMBOL ? FS_NAME : MAIN_NAME).catch(() => null);
  }
  // 只有这个标的价格变了，才检查它的空头/下注；结算失败时明确告知“价格已推进”，不回滚价格也不谎报 ok。
  const settlement = await runStockSettlements(env, gid, channel, [advSymbol]).catch((e) => ({ liquidated: 0, settledBets: 0, errors: [String(e)] }));
  if (settlement.errors.length) {
    return json({ ok: false, advanced: true, error: `价格已推进，但部分结算失败：${settlement.errors.join('；')}。该走势点已标记为结算异常，禁止直接回滚，请检查日志后手动处理。`, base: advBase, points: r.series, news: newsList, liquidated: settlement.liquidated, warnings }, 500);
  }
  return json({ ok: true, base: advBase, points: r.series, news: newsList, liquidated: settlement.liquidated, warnings });
}

/** POST /api/stock/rollback —— 回滚一次推进（删除最新走势点） */
export async function handleStockRollback(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  let b: Record<string, unknown> = {};
  try {
    b = (await request.json()) as Record<string, unknown>;
  } catch {
    b = {};
  }
  const rbSymbol = String(b.symbol ?? '').trim().toUpperCase() === FS_SYMBOL ? FS_SYMBOL : MAIN_SYMBOL;
  const rbBase = rbSymbol === FS_SYMBOL ? await getFsBase(env.DB, gid) : STOCK_BASE;
  const before = await getStockSeries(env.DB, gid, rbSymbol, rbBase);
  const prevVal = before.length ? before[before.length - 1].value : rbBase;
  const r = await rollbackStock(env.DB, gid, rbSymbol, rbBase);
  if (!r.ok) return json({ ok: false, error: r.error, base: rbBase, points: r.series }, 400);
  const now = r.series[r.series.length - 1].value;
  await addAudit(env.DB, {
    actor_id: g.moderator.discord_id,
    actor_name: g.moderator.username,
    action: 'STOCK_ROLLBACK',
    detail: `${rbSymbol === FS_SYMBOL ? 'FS大盘' : '股票'}回滚一次：${prevVal} → ${now}`,
  });
  const newsList = await listStockNews(env.DB, gid, 20);
  return json({ ok: true, base: rbBase, points: r.series, news: newsList });
}

/** POST /api/stock/fs-person —— 设置 FS 大盘跟踪的重要人物 ID（空 = 用推送里的第一个） */
export async function handleStockFsPerson(request: Request, env: Env): Promise<Response> {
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
  const raw = String(b.user_id ?? '').trim();
  let windowHours: number | null = null;
  if (b.window_hours !== undefined && b.window_hours !== null && String(b.window_hours).trim() !== '') {
    const h = Number(b.window_hours);
    if (!Number.isFinite(h) || h < 0.5 || h > 168) return jsonError(400, '窗口须为 0.5-168 小时');
    windowHours = Math.round(h * 100) / 100;
  }
  if (raw && !/^\d{5,25}$/.test(raw)) return jsonError(400, '重要人物 ID 须为纯数字的 Discord 用户 ID');
  const before = await getFsPersonId(env.DB, gid);
  const beforeWindow = await getFsWindowHours(env.DB, gid);
  const windowChanged = windowHours !== null && windowHours !== beforeWindow;
  if (windowChanged && windowHours !== null) await setFsWindowHours(env.DB, gid, windowHours);
  if (before === raw && !windowChanged) return json({ ok: true, changed: false, user_id: raw, window_hours: beforeWindow });
  if (before !== raw) await setFsPersonId(env.DB, gid, raw);
  await addAudit(env.DB, {
    actor_id: g.moderator.discord_id,
    actor_name: g.moderator.username,
    action: 'STOCK_FS_PERSON',
    detail: `FS大盘跟踪的重要人物：${before || '（未设置）'} → ${raw || '（未设置）'}；窗口 ${beforeWindow} → ${windowHours ?? beforeWindow} 小时`,
  });
  return json({ ok: true, changed: true, user_id: raw, window_hours: windowHours ?? beforeWindow });
}

// POST /api/stock/round-limit —— 设置大盘每轮（每次价格推进）交易额度，0 = 不限制
export async function handleStockRoundLimit(request: Request, env: Env): Promise<Response> {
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
  const raw = b.main_round_qty_limit;
  const limit = typeof raw === 'number' ? raw : parseInt(String(raw ?? '').trim(), 10);
  if (!Number.isInteger(limit) || limit < 0 || limit > 100000) {
    return jsonError(400, '每轮额度须为 0-100000 的整数（0 = 不限制）');
  }
  const before = await getMainRoundQtyLimit(env.DB, gid);
  if (before !== limit) {
    await setMainRoundQtyLimit(env.DB, gid, limit);
    await addAudit(env.DB, {
      actor_id: g.moderator.discord_id,
      actor_name: g.moderator.username,
      action: 'STOCK_ROUND_LIMIT_UPDATE',
      detail: `大盘每轮交易额度 ${before} → ${limit} 张（建仓 + 结算共用）`,
    });
  }
  return json({ ok: true, main_round_qty_limit: limit, changed: before !== limit });
}

/** POST /api/stock/exposure —— 保存敞口上限（全部数值后台可配，0 = 不限制 / 关闭） */
export async function handleStockExposure(request: Request, env: Env): Promise<Response> {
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
  const main = toInt(b.main);
  const sector = toInt(b.sector);
  const ratio = toInt(b.ratio);
  const floatBase = toInt(b.float_base);
  const shortCap = toInt(b.short_cap);
  const sectorRoundQty = toInt(b.sector_round_qty);
  if (!Number.isInteger(main) || main < 0 || main > 1000000) return jsonError(400, '大盘敞口上限须为 0-1000000 的整数（0 = 不限制）');
  if (!Number.isInteger(sector) || sector < 0 || sector > 1000000) return jsonError(400, '板块股敞口上限须为 0-1000000 的整数（0 = 不限制）');
  if (!Number.isInteger(ratio) || ratio < 0 || ratio > 100) return jsonError(400, '占流通比例上限须为 0-100 的整数（%，0 = 关闭）');
  if (!Number.isInteger(floatBase) || floatBase < 0 || floatBase > 1000000) return jsonError(400, '流通量基数须为 0-1000000 的整数（张）');
  if (!Number.isInteger(shortCap) || shortCap < 0 || shortCap > 100000000) return jsonError(400, '做空敞口上限须为 0-100000000 的整数（资历，0 = 不限制）');
  if (!Number.isInteger(sectorRoundQty) || sectorRoundQty < 0 || sectorRoundQty > 1000000) return jsonError(400, '板块股每轮额度须为 0-1000000 的整数（0 = 不限制）');
  const cfg: ExposureConfig = { main, sector, ratio, float_base: floatBase, short_cap: shortCap, sector_round_qty: sectorRoundQty };
  const before = await getExposureConfig(env.DB, gid);
  await setExposureConfig(env.DB, gid, cfg);
  const changed =
    before.main !== cfg.main ||
    before.sector !== cfg.sector ||
    before.ratio !== cfg.ratio ||
    before.float_base !== cfg.float_base ||
    before.short_cap !== cfg.short_cap ||
    before.sector_round_qty !== cfg.sector_round_qty;
  if (changed) {
    await addAudit(env.DB, {
      actor_id: g.moderator.discord_id,
      actor_name: g.moderator.username,
      action: 'STOCK_EXPOSURE_UPDATE',
      detail:
        `敞口上限：大盘 ${before.main}→${cfg.main} 张，板块 ${before.sector}→${cfg.sector} 张，` +
        `占流通 ${before.ratio}→${cfg.ratio}%，流通基数 ${before.float_base}→${cfg.float_base} 张，` +
        `做空名义额 ${before.short_cap}→${cfg.short_cap}，板块每轮额度 ${before.sector_round_qty}→${cfg.sector_round_qty} 张`,
    });
  }
  return json({ ok: true, exposure: cfg, changed });
}

/** POST /api/stock/tax —— 保存累计已实现盈利税（日 / 周两套梯度，档位数量任意） */
export async function handleStockTax(request: Request, env: Env): Promise<Response> {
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
  const parsed = validateTaxConfigInput(b);
  if (!parsed.ok) return jsonError(400, parsed.error);
  const cfg = parsed.config;
  const before = await getTaxConfig(env.DB, gid);
  await setTaxConfig(env.DB, gid, cfg);
  const after = await getTaxConfig(env.DB, gid);
  const beforeText = `日：${taxTiersText(before.day)}；周：${taxTiersText(before.week)}`;
  const afterText = `日：${taxTiersText(after.day)}；周：${taxTiersText(after.week)}`;
  if (beforeText !== afterText) {
    await addAudit(env.DB, {
      actor_id: g.moderator.discord_id,
      actor_name: g.moderator.username,
      action: 'STOCK_TAX_UPDATE',
      detail: `累计税梯度 ${beforeText} → ${afterText}`,
    });
  }
  return json({ ok: true, tax: after, changed: beforeText !== afterText, json: taxConfigJson(after) });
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
  // 手续费门槛：交易额低于该值不收手续费；不传则保持原值
  let threshold: number | null = null;
  if (b.fee_threshold !== undefined && b.fee_threshold !== null && String(b.fee_threshold).trim() !== '') {
    const rawThreshold = b.fee_threshold;
    const t = typeof rawThreshold === 'number' ? rawThreshold : parseInt(String(rawThreshold).trim(), 10);
    if (!Number.isInteger(t) || t < 0 || t > 100000000) {
      return jsonError(400, '手续费门槛须为 0-100000000 的整数（0 = 不设门槛）');
    }
    threshold = t;
  }
  const news = readNews(b.news);
  if (!news.ok) return jsonError(400, news.error);

  // 板块股默认手续费（板块整体；留空 = 跟随大盘全局）
  const wantSector = b.sector_fee_percent !== undefined || b.sector_fee_threshold !== undefined;
  let sectorPercent: number | null = null;
  let sectorThreshold: number | null = null;
  if (wantSector) {
    const rawP = b.sector_fee_percent;
    const rawT = b.sector_fee_threshold;
    if (rawP !== null && rawP !== undefined && String(rawP).trim() !== '') {
      const p = typeof rawP === 'number' ? rawP : parseInt(String(rawP).trim(), 10);
      if (!Number.isInteger(p) || p < STOCK_FEE_MIN || p > STOCK_FEE_MAX) {
        return jsonError(400, `板块股默认手续费须为 ${STOCK_FEE_MIN}-${STOCK_FEE_MAX} 的整数（留空 = 跟随大盘）`);
      }
      sectorPercent = p;
    }
    if (rawT !== null && rawT !== undefined && String(rawT).trim() !== '') {
      const t = typeof rawT === 'number' ? rawT : parseInt(String(rawT).trim(), 10);
      if (!Number.isInteger(t) || t < 0 || t > 100000000) {
        return jsonError(400, '板块股默认门槛须为 0 或正整数（留空 = 跟随大盘）');
      }
      sectorThreshold = t;
    }
  }

  const before = await getFeePercent(env.DB, gid);
  const beforeThreshold = await getFeeThreshold(env.DB, gid);
  const beforeSector = await getSectorFeeDefaults(env.DB, gid);
  const changed = before !== fee;
  const thresholdChanged = threshold !== null && threshold !== beforeThreshold;
  const sectorChanged = wantSector && (beforeSector.percent !== sectorPercent || beforeSector.threshold !== sectorThreshold);
  if (changed) await setFeePercent(env.DB, gid, fee);
  if (thresholdChanged && threshold !== null) await setFeeThreshold(env.DB, gid, threshold);
  if (sectorChanged) await setSectorFeeDefaults(env.DB, gid, sectorPercent, sectorThreshold);
  const nowThreshold = threshold === null ? beforeThreshold : threshold;
  if (news.text) await addStockNews(env.DB, gid, 'FEE', news.text, { feeBefore: before, feeAfter: fee });
  if (changed || thresholdChanged || sectorChanged || news.text) {
    await addAudit(env.DB, {
      actor_id: g.moderator.discord_id,
      actor_name: g.moderator.username,
      action: 'STOCK_FEE_UPDATE',
      detail: `股票手续费 ${before}% → ${fee}%（门槛 ${beforeThreshold} → ${nowThreshold} 资历）${sectorChanged ? `；板块股默认 ${beforeSector.percent == null ? '跟随' : beforeSector.percent + '%'} → ${sectorPercent == null ? '跟随' : sectorPercent + '%'}、门槛 ${beforeSector.threshold == null ? '跟随' : beforeSector.threshold} → ${sectorThreshold == null ? '跟随' : sectorThreshold}` : ''}${news.text ? '（附新闻）' : ''}`,
    });
  }
  const newsList = await listStockNews(env.DB, gid, 20);
  if (changed || thresholdChanged) {
    const channel = await getBroadcastChannel(env.DB, gid);
    if (channel) {
      await broadcastFee(env, channel, before, fee, beforeThreshold, nowThreshold, news.text || (newsList[0]?.content ?? '')).catch(() => null);
    }
  }
  return json({ ok: true, fee_percent: fee, fee_threshold: nowThreshold, sector_fee_percent: sectorChanged ? sectorPercent : beforeSector.percent, sector_fee_threshold: sectorChanged ? sectorThreshold : beforeSector.threshold, changed, sector_changed: sectorChanged, news: newsList, default: STOCK_FEE_DEFAULT });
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
  const toNum = (v: unknown) => (typeof v === 'number' ? v : parseFloat(String(v ?? '').trim()));
  const marginPercent = toInt(b.margin_percent);
  const levMin = Math.round(toNum(b.lev_min) * 100) / 100;
  const levMax = Math.round(toNum(b.lev_max) * 100) / 100;
  if (!Number.isInteger(marginPercent) || marginPercent < 10 || marginPercent > 100) return jsonError(400, '保证金比例须为 10-100 的整数（%）');
  if (!Number.isFinite(levMin) || levMin < 0.1 || levMin > 100) return jsonError(400, '杠杆下限须为 0.1-100 的数值');
  if (!Number.isFinite(levMax) || levMax < levMin || levMax > 100) return jsonError(400, '杠杆上限须 ≥ 下限且 ≤ 100');
  // 平仓数量费率已下线（平仓统一按全局手续费比例收取），保留字段仅为兼容旧数据
  const before = await getShortConfig(env.DB, gid);
  const cfg = { margin_percent: marginPercent, fee_lt3: before.fee_lt3, fee_3_10: before.fee_3_10, fee_gt10: before.fee_gt10, lev_min: levMin, lev_max: levMax };
  await setShortConfig(env.DB, gid, cfg);
  await addAudit(env.DB, {
    actor_id: g.moderator.discord_id,
    actor_name: g.moderator.username,
    action: 'STOCK_SHORT_CONFIG',
    detail: `做空配置：保证金 ${cfg.margin_percent}%，杠杆 ${cfg.lev_min}-${cfg.lev_max}`,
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

/** POST /api/stock/broadcast-config —— 绑定/解绑播报频道 */
export async function handleStockBroadcastConfig(request: Request, env: Env): Promise<Response> {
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
  const raw = String(b.channel_id ?? '').trim();
  if (raw && !/^\d{15,25}$/.test(raw)) return jsonError(400, '频道 ID 格式不正确（纯数字，可留空解绑）');
  await setBroadcastChannel(env.DB, gid, raw);
  await addAudit(env.DB, {
    actor_id: g.moderator.discord_id,
    actor_name: g.moderator.username,
    action: 'STOCK_BROADCAST_CONFIG',
    detail: raw ? `绑定股票播报频道 ${raw}` : '解绑股票播报频道',
  });
  return json({ ok: true, broadcast_channel_id: raw });
}

/** POST /api/stock/broadcast —— 管理员发送预报新闻 */export async function handleStockBroadcastNews(request: Request, env: Env): Promise<Response> {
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
  const news = readNews(b.content);
  if (!news.ok) return jsonError(400, news.error);
  if (!news.text) return jsonError(400, '预报新闻不能为空');
  const channel = await getBroadcastChannel(env.DB, gid);
  if (!channel) return jsonError(400, '尚未绑定播报频道');
  const desc = `__${news.text}__`;
  const posted = await postStockEmbed(env, channel, { title: '预报新闻', description: desc.slice(0, 4000), color: 0xd0c782 });
  if (!posted) return jsonError(502, '播报发送失败，请检查 Bot 权限与频道 ID');
  await addStockNews(env.DB, gid, 'NEWS', news.text, {});
  await addAudit(env.DB, {
    actor_id: g.moderator.discord_id,
    actor_name: g.moderator.username,
    action: 'STOCK_BROADCAST_NEWS',
    detail: `发送预报新闻：${news.text}`,
  });
  return json({ ok: true, posted: true });
}

// ---------------- 板块股：推送（热度机器人）与配置 ----------------
/** POST /api/integrations/stock —— 热度机器人推送各板块信息量（HMAC 签名） */
/** 记一条「请求被拒」的明细：配置/签名出错时后台才看得见，而不是一片空白 */
async function logRejectedPush(env: Env, reason: string, ts: string): Promise<void> {
  const gid = String(env.GUILD_ID || '').trim();
  if (!gid) return;
  const nowSec = Math.floor(Date.now() / 1000);
  const bucket = Number(ts) > 0 && Number.isFinite(Number(ts)) ? Math.floor(Number(ts) / 1800) * 1800 : Math.floor(nowSec / 1800) * 1800;
  try {
    await addStockPushLog(env.DB, gid, {
      bucketStart: bucket,
      at: nowSec,
      received: 0,
      applied: 0,
      skipped: 0,
      liquidated: 0,
      details: [{ key: '请求被拒绝', posts: 0, replies: 0, status: 'skipped', reason, symbol: '', name: '', price: null, delta: null }],
    });
  } catch (e) {
    console.error('[stock] reject log error', e);
  }
}

export async function handleSectorPush(request: Request, env: Env): Promise<Response> {
  const secret = env.HEAT_WEBHOOK_SECRET;
  if (!secret) return jsonError(503, '未配置 HEAT_WEBHOOK_SECRET');
  const ts = (request.headers.get('X-Heat-Timestamp') || '').trim();
  const sig = (request.headers.get('X-Heat-Signature') || '').trim().toLowerCase();
  // 带了签名头说明是机器人在推（不是扫描器），失败也留痕，方便排查
  const lookLikeBot = !!sig || !!ts;
  if (!ts || !sig) {
    if (lookLikeBot) await logRejectedPush(env, 'missing_signature', ts);
    return jsonError(401, '缺少签名头');
  }
  const now = Math.floor(Date.now() / 1000);
  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum) || Math.abs(now - tsNum) > 300) {
    await logRejectedPush(env, 'stale_timestamp', ts);
    return jsonError(401, '时间戳过期');
  }
  const raw = await request.text();
  const expect = await hmacHex(secret, `${ts}.${raw}`);
  if (!safeEqual(expect, sig)) {
    await logRejectedPush(env, 'bad_signature', ts);
    return jsonError(401, '签名不匹配');
  }

  let body: { guild_id?: string; at?: number; bucket_start?: number; sectors?: Array<{ key?: string; posts?: number; replies?: number }>; people?: Array<{ user_id?: string | number; posts?: number; messages?: number }>; test?: unknown };
  try {
    body = JSON.parse(raw);
  } catch {
    await logRejectedPush(env, 'bad_json', ts);
    return jsonError(400, '请求体不是 JSON');
  }
  const gid = String(body.guild_id || env.GUILD_ID || '').trim();
  if (!gid) return jsonError(400, '缺少 guild_id');
  const at = Number(body.at ?? now);
  const bucket = Number.isInteger(body.bucket_start) ? Number(body.bucket_start) : Math.floor(at / 1800) * 1800;
  const items = (Array.isArray(body.sectors) ? body.sectors : [])
    .slice(0, 100)
    .map((s) => ({ key: String(s.key || '').trim().toUpperCase(), posts: Number(s.posts ?? 0), replies: Number(s.replies ?? 0) }))
    .filter((s) => s.key && Number.isFinite(s.posts) && Number.isFinite(s.replies));
  const people = (Array.isArray(body.people) ? body.people : [])
    .slice(0, 50)
    .map((p) => ({ user_id: String(p.user_id ?? '').trim(), posts: Number(p.posts ?? 0), messages: Number(p.messages ?? 0) }))
    .filter((p) => p.user_id && Number.isFinite(p.posts) && Number.isFinite(p.messages));
  if (!items.length && !people.length) {
    await logRejectedPush(env, 'empty_sectors', ts);
    return jsonError(400, 'sectors 为空');
  }
  // 测试推送（/板块股 code:X test:t）：只算不写，避免把真实价格打歪
  const isTest = body.test === true || String((body as Record<string, unknown>).test ?? '').toLowerCase() === 'true';
  if (isTest) {
    const dry = await applySectorPush(env, gid, bucket, items, true, people);
    try {
      await addStockPushLog(env.DB, gid, {
        bucketStart: bucket,
        at,
        received: items.length,
        applied: 0,
        skipped: dry.skipped,
        liquidated: 0,
        details: dry.details,
      });
    } catch (e) {
      console.error('[stock] test push log error', e);
    }
    return json({ ok: true, test: true, bucket_start: bucket, note: '测试推送，未计价', details: dry.details });
  }
  const r = await applySectorPush(env, gid, bucket, items, false, people);
  const channel = await getBroadcastChannel(env.DB, gid);
  // 只检查本次推送涉及的板块，别把大盘的空头也判一遍
  const pushedSymbols = r.details.filter((d) => d.status === 'applied').map((d) => d.symbol);
  const settlement = await runStockSettlements(env, gid, channel, pushedSymbols).catch((e) => ({ liquidated: 0, settledBets: 0, errors: [String(e)] }));
  const liquidated = settlement.liquidated;
  // 价格变动后重渲染走势图快照（每个标的一张，失败不影响推送结果）
  {
    const baseMap = new Map<string, number>();
    for (const t of await listSectors(env.DB, gid).catch(() => [])) baseMap.set(t.symbol, Number(t.base_price ?? STOCK_BASE));
    await Promise.all(
      [...new Set(pushedSymbols)].map((sym) => saveChartSnapshot(env, gid, sym, baseMap.get(sym) ?? STOCK_BASE).catch(() => null))
    );
  }
  // 推送明细：热度机器人到底喂了什么、哪些 key 被跳过、算出的涨跌
  try {
    const fallbackCount = r.details.filter((d) => d.reason === 'fallback_random' && d.status === 'applied').length;
    await addStockPushLog(env.DB, gid, {
      bucketStart: bucket,
      at,
      received: items.length,
      applied: Math.max(0, r.applied - fallbackCount),
      skipped: r.skipped,
      liquidated,
      fallback: fallbackCount,
      details: r.details,
    });
  } catch (e) {
    console.error('[stock] push log error', e);
  }
  if (settlement.errors.length) {
    return json({ ok: false, advanced: true, error: `板块价格已生效，但部分结算失败：${settlement.errors.join('；')}。对应走势点已标记为结算异常，禁止直接回滚，请检查日志后手动处理。`, bucket_start: bucket, applied: r.applied, skipped: r.skipped, liquidated }, 500);
  }
  return json({ ok: true, bucket_start: bucket, applied: r.applied, skipped: r.skipped, liquidated });
}

/** POST /api/stock/sectors —— 新建或更新板块股（仅 owner） */
export async function handleSaveSector(request: Request, env: Env): Promise<Response> {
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
  const id = typeof b.id === 'number' ? b.id : null;
  const symbol = String(b.symbol ?? '').trim().toUpperCase();
  const name = String(b.name ?? '').trim();
  const enabled = b.enabled === undefined ? 1 : b.enabled ? 1 : 0;
  const basePrice = Number(b.base_price ?? 10);
  const factor = Number(b.factor ?? 0.05);
  const windowMinutes = Number(b.window_minutes ?? 30);
  const maxStepPct = Number(b.max_step_pct ?? 5);
  // 该板块的每轮交易额度 / 敞口上限覆盖值（0 = 用板块全局配置）
  const sectorRoundQty = b.round_qty_limit === undefined || b.round_qty_limit === null || String(b.round_qty_limit).trim() === '' ? 0 : Number(b.round_qty_limit);
  const sectorExposure = b.exposure_cap === undefined || b.exposure_cap === null || String(b.exposure_cap).trim() === '' ? 0 : Number(b.exposure_cap);
  if (!/^[A-Z0-9_]{2,12}$/.test(symbol)) return jsonError(400, '代码须为 2-12 位大写字母/数字/下划线');
  if (!name || name.length > 20) return jsonError(400, '板块名称必填且不超过 20 字');
  if (!Number.isFinite(basePrice) || basePrice <= 0 || basePrice > 1000000) return jsonError(400, '基准价须为大于 0 的数值');
  if (!Number.isFinite(factor) || factor <= 0 || factor > 100) return jsonError(400, '敏感度须为 0-100 的数值');
  if (!Number.isInteger(windowMinutes) || windowMinutes < 5 || windowMinutes > 1440) return jsonError(400, '统计窗口须为 5-1440 分钟');
  if (!Number.isFinite(maxStepPct) || maxStepPct < 0 || maxStepPct > 100) return jsonError(400, '单次涨跌上限须为 0-100 的百分比');
  if (!Number.isInteger(sectorRoundQty) || sectorRoundQty < 0 || sectorRoundQty > 1000000) return jsonError(400, '该板块每轮额度须为 0-1000000 的整数（0 = 用板块全局值）');
  if (!Number.isInteger(sectorExposure) || sectorExposure < 0 || sectorExposure > 1000000) return jsonError(400, '该板块敞口上限须为 0-1000000 的整数（0 = 用板块全局值）');
  // 该板块的手续费比例 / 门槛（空 = 继承全局）
  const rawFeePct = b.fee_percent === undefined || b.fee_percent === null || String(b.fee_percent).trim() === '' ? null : Number(b.fee_percent);
  const rawFeeThreshold = b.fee_threshold === undefined || b.fee_threshold === null || String(b.fee_threshold).trim() === '' ? null : Number(b.fee_threshold);
  if (rawFeePct !== null && (!Number.isInteger(rawFeePct) || rawFeePct < STOCK_FEE_MIN || rawFeePct > STOCK_FEE_MAX)) {
    return jsonError(400, `该板块手续费须为 ${STOCK_FEE_MIN}-${STOCK_FEE_MAX} 的整数（留空 = 继承全局）`);
  }
  if (rawFeeThreshold !== null && (!Number.isInteger(rawFeeThreshold) || rawFeeThreshold < 0 || rawFeeThreshold > 100000000)) {
    return jsonError(400, '该板块手续费门槛须为 0 或正整数（留空 = 继承全局）');
  }
  await saveSector(env.DB, gid, {
    id,
    symbol,
    name,
    enabled,
    base_price: basePrice,
    factor,
    window_minutes: windowMinutes,
    max_step_pct: maxStepPct,
    round_qty_limit: sectorRoundQty,
    exposure_cap: sectorExposure,
    fee_percent: rawFeePct,
    fee_threshold: rawFeeThreshold,
  });
  await addAudit(env.DB, {
    actor_id: g.moderator.discord_id,
    actor_name: g.moderator.username,
    action: 'STOCK_SECTOR_SAVE',
    detail: `保存板块股 ${symbol}（${name}）基准 ${basePrice} 敏感度 ${factor} 窗口 ${windowMinutes} 上限 ${maxStepPct}% 每轮额度 ${sectorRoundQty} 张 敞口 ${sectorExposure} 张 手续费 ${rawFeePct == null ? '继承' : rawFeePct + '%'} 门槛 ${rawFeeThreshold == null ? '继承' : rawFeeThreshold + ' 资历'}`,
  });
  return json({ ok: true, sectors: await listSectors(env.DB, gid) });
}

/** DELETE /api/stock/sectors/:id */
export async function handleDeleteSector(request: Request, env: Env, id: number): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  await deleteSector(env.DB, gid, id);
  return json({ ok: true, sectors: await listSectors(env.DB, gid) });
}

/** GET /api/stock/push-log?limit=20 —— 板块推送明细（仅 owner） */
export async function handleStockPushLog(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  const limitRaw = Number(new URL(request.url).searchParams.get('limit') ?? 20);
  const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(100, Math.round(limitRaw))) : 20;
  const rows = await listStockPushLog(env.DB, gid, limit);
  return json({ ok: true, server_time: Math.floor(Date.now() / 1000), logs: rows });
}
