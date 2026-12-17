/** 股票商店后台接口 */
import { json, jsonError, requireOwner } from '../auth';
import { addAudit } from '../db';
import type { Env } from '../types';
import { deleteStockShopItem, listStockShopItems, saveStockShopItem, reorderStockShopItems, type StockShopCost } from '../stockshop';

function guildId(env: Env): string {
  return String(env.GUILD_ID || '').trim();
}

function parseCosts(raw: unknown): StockShopCost[] {
  if (!Array.isArray(raw)) return [];
  const out: StockShopCost[] = [];
  for (const c of raw.slice(0, 20)) {
    const o = c as Record<string, unknown>;
    const symbol = String(o.symbol ?? '').trim().toUpperCase();
    const quantity = Number(o.quantity ?? 0);
    if (!symbol) continue;
    if (!Number.isInteger(quantity) || quantity <= 0) continue;
    out.push({ symbol, quantity });
  }
  return out;
}

/** GET /api/stock/shop —— 商品列表（含消耗股） */

/** PUT /api/stock/shop/reorder —— 保存股票商店拖拽排序（仅 owner） */
export async function handleStockShopReorder(request: Request, env: Env): Promise<Response> {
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
  const raw = b.ids ?? b.item_ids;
  if (!Array.isArray(raw) || raw.length === 0) return jsonError(400, 'ids 必须为非空数组');
  const ids = raw.map((x) => Number(x));
  if (ids.some((n) => !Number.isInteger(n))) return jsonError(400, '商品 ID 必须为整数');
  const r = await reorderStockShopItems(env.DB, gid, ids);
  if (!r.ok) return jsonError(400, r.error || '排序保存失败');
  const items = await listStockShopItems(env.DB, gid);
  return json({ ok: true, items });
}

export async function handleStockShopList(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = env.GUILD_ID || '';
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  return json({ ok: true, items: await listStockShopItems(env.DB, gid, false) });
}

/** POST /api/stock/shop —— 新建 / 保存商品 */
export async function handleStockShopSave(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = env.GUILD_ID || '';
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  let b: Record<string, unknown>;
  try {
    b = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonError(400, '请求体格式错误');
  }
  const id = typeof b.id === 'number' ? b.id : null;
  const name = String(b.name ?? '').trim();
  const rawType = String(b.item_type ?? 'ROLE').toUpperCase();
  const itemType = rawType === 'JISHI' ? 'JISHI' : rawType === 'VIP' ? 'VIP' : 'ROLE';
  const roleId = String(b.role_id ?? '').trim();
  const jishiAmount = Number(b.jishi_amount ?? 0);
  const durationRaw = b.duration_minutes;
  const duration = durationRaw === undefined || durationRaw === null || String(durationRaw).trim() === '' ? null : Number(durationRaw);
  const perUserLimit = b.per_user_limit === undefined || b.per_user_limit === null || String(b.per_user_limit).trim() === '' ? null : Number(b.per_user_limit);
  const limitResetHours = Number(b.limit_reset_hours ?? 0);
  const stockRaw = b.stock;
  const stockVal = stockRaw === undefined || stockRaw === null || String(stockRaw).trim() === '' ? null : Number(stockRaw);
  const costs = parseCosts(b.costs);
  // VIP 卡配置（绝对数）：手续费减免百分点 / 积累税减免百分点 / 做空名义额上限增加（资历） / 有效期小时 / 可用次数
  const vipFeeCut = Number(b.vip_fee_cut ?? 0);
  const vipTaxCut = Number(b.vip_tax_cut ?? 0);
  const vipShortCapAdd = Number(b.vip_short_cap_add ?? 0);
  const vipDurationHours = Number(b.vip_duration_hours ?? 0);
  const vipMaxUses = Number(b.vip_max_uses ?? 0);

  if (!name || name.length > 40) return jsonError(400, '商品名称必填且不超过 40 字');
  if (!costs.length) return jsonError(400, '至少要配置一种消耗股');
  if (itemType === 'VIP') {
    if (!Number.isFinite(vipFeeCut) || vipFeeCut < 0 || vipFeeCut > 100) return jsonError(400, '手续费减免须为 0-100 的百分点');
    if (!Number.isFinite(vipTaxCut) || vipTaxCut < 0 || vipTaxCut > 100) return jsonError(400, '积累税减免须为 0-100 的百分点');
    if (!Number.isFinite(vipShortCapAdd) || vipShortCapAdd < 0 || vipShortCapAdd > 100000000) return jsonError(400, '做空名义额上限增加须为非负资历数');
    if (!Number.isFinite(vipDurationHours) || vipDurationHours < 0) return jsonError(400, '有效期须为非负小时数（0 = 不限时）');
    if (!Number.isInteger(vipMaxUses) || vipMaxUses < 0) return jsonError(400, '可用次数须为非负整数（0 = 不限次）');
    if (vipFeeCut <= 0 && vipTaxCut <= 0 && vipShortCapAdd <= 0) return jsonError(400, 'VIP 卡至少要配置一种效果（手续费减免 / 积累税减免 / 做空上限提升）');
  } else if (itemType === 'ROLE') {
    if (!/^\d{5,25}$/.test(roleId)) return jsonError(400, '奖励身份组须为纯数字 ID');
    if (duration !== null && (!Number.isFinite(duration) || duration <= 0)) return jsonError(400, '时长须为正整数分钟或留空（永久）');
  } else {
    if (!Number.isFinite(jishiAmount) || jishiAmount <= 0 || jishiAmount > 100000) return jsonError(400, '鸡屎数量须为 0-100000 的正数');
  }
  if (perUserLimit !== null && (!Number.isInteger(perUserLimit) || perUserLimit < 0)) return jsonError(400, '每人限购须为非负整数或留空');
  if (!Number.isInteger(limitResetHours) || limitResetHours < 0) return jsonError(400, '限购刷新须为非负整数小时');
  if (stockVal !== null && (!Number.isInteger(stockVal) || stockVal < 0)) return jsonError(400, '库存须为非负整数或留空');

  const itemId = await saveStockShopItem(env.DB, gid, {
    id,
    name,
    item_type: itemType,
    role_id: itemType === 'ROLE' ? roleId : '',
    duration_minutes: itemType === 'ROLE' ? duration : null,
    jishi_amount: itemType === 'JISHI' ? jishiAmount : 0,
    vip_fee_cut: itemType === 'VIP' ? vipFeeCut : 0,
    vip_tax_cut: itemType === 'VIP' ? vipTaxCut : 0,
    vip_short_cap_add: itemType === 'VIP' ? vipShortCapAdd : 0,
    vip_duration_hours: itemType === 'VIP' ? vipDurationHours : 0,
    vip_max_uses: itemType === 'VIP' ? vipMaxUses : 0,
    per_user_limit: perUserLimit,
    limit_reset_hours: limitResetHours,
    stock: stockVal,
    announce: b.announce ? 1 : 0,
    enabled: b.enabled === 0 ? 0 : 1,
    costs,
  });
  await addAudit(env.DB, {
    actor_id: g.moderator.discord_id,
    actor_name: g.moderator.username,
    action: 'STOCK_SHOP_SAVE',
    detail: `股票商店保存商品 #${itemId}「${name}」类型 ${itemType} 消耗 ${costs.map((c) => `${c.symbol}×${c.quantity}`).join(' + ')}`,
  });
  return json({ ok: true, id: itemId, items: await listStockShopItems(env.DB, gid, false) });
}

/** DELETE /api/stock/shop/:id */
export async function handleStockShopDelete(request: Request, env: Env, id: number): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = env.GUILD_ID || '';
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  await deleteStockShopItem(env.DB, gid, id);
  await addAudit(env.DB, {
    actor_id: g.moderator.discord_id,
    actor_name: g.moderator.username,
    action: 'STOCK_SHOP_DELETE',
    detail: `删除股票商店商品 #${id}`,
  });
  return json({ ok: true, items: await listStockShopItems(env.DB, gid, false) });
}
