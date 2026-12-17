/** 农场商店后台接口（内置在 FS农场 板块）
 *  商品表仍用 seniority_shop_items（shop_key='farm'）隔离；类别：SEED(种子) / FARM_RECYCLE(粮食回收) / FARM_TOOL(农具)
 *  种子：资历支付；粮食回收：使用 farm_shop_costs 兑换；农具：肥料/独轮手推车/金锄头/金水壶/金手套/金独轮车。
 */
import { json, jsonError } from '../auth';
import { addAudit } from '../db';
import { requireSeniorityPerm } from './seniority';
import { listShopItems, reorderShopItems } from '../seniority';
import { listFarmShopCosts } from '../farmshop';
import { listFarmCrops, getFarmCropAttributeDef, isSupportedFarmToolKind, getFarmToolKindLabel, FARM_TOOL_KIND_VALUES } from '../farm';
import type { Env } from '../types';

const ID_RE = /^\d{6,25}$/;
const SHOP_KEY = 'farm' as const;
const FARM_ITEM_TYPES = ['SEED', 'FARM_RECYCLE', 'FARM_TOOL'] as const;

function guildId(env: Env): string {
  return env.GUILD_ID ?? '';
}

function numOrNull(v: unknown): number | null {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = parseInt(String(v), 10);
  return Number.isFinite(n) ? n : null;
}

interface CostInput { currency?: string; crop_id?: number; quantity: number; }

/** GET /api/farm/shop —— 农场商店商品（带果实消耗清单）+ 可用作物（种子/回收配置用） */
export async function handleFarmShopList(request: Request, env: Env): Promise<Response> {
  const g = await requireSeniorityPerm(request, env, 'shop');
  if (!g.ok) return g.res;
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  const [items, costMap, crops] = await Promise.all([
    listShopItems(env.DB, gid, false, SHOP_KEY),
    listFarmShopCosts(env.DB, gid),
    listFarmCrops(env.DB, gid).catch(() => []),
  ]);
  const withCosts = items.map((it) => ({ ...it, costs: costMap.get(Number(it.id)) ?? [] }));
  return json({ ok: true, items: withCosts, crops });
}

/** POST /api/farm/shop —— 新建/更新农场商店商品 */
export async function handleFarmShopSave(request: Request, env: Env): Promise<Response> {
  const g = await requireSeniorityPerm(request, env, 'shop');
  if (!g.ok) return g.res;
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  let b: Record<string, unknown>;
  try {
    b = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonError(400, '请求体格式错误');
  }
  const id = numOrNull(b.id);
  const name = String(b.name ?? '').trim();
  const itemType = String(b.item_type ?? '').trim().toUpperCase();
  const priceRaw = numOrNull(b.price);
  let roleId = String(b.role_id ?? '').trim();
  const duration = numOrNull(b.duration_minutes);
  const perUserLimit = numOrNull(b.per_user_limit);
  const stock = numOrNull(b.stock);
  const restockTo = numOrNull(b.restock_to) ?? 0;
  const limitResetHours = numOrNull(b.limit_reset_hours) ?? 0;
  const announce = b.announce ? 1 : 0;
  const enabled = b.enabled === undefined ? 1 : b.enabled ? 1 : 0;
  const seedCropIdRaw = numOrNull(b.seed_crop_id) ?? 0;
  const seedEmoji = String(b.seed_emoji ?? '').trim();
  const rawCosts = Array.isArray(b.costs) ? (b.costs as Array<Record<string, unknown>>) : [];
  const toolKindRaw = String(b.tool_kind ?? 'FERTILIZER').trim().toUpperCase();
  const toolEmoji = String(b.tool_emoji ?? '').trim();
  const toolGrowthRaw = numOrNull(b.tool_growth_minutes) ?? 0;
  const toolYieldRaw = numOrNull(b.tool_yield_pct) ?? 0;
  const toolJishiRaw = (b.jishi_price === null || b.jishi_price === undefined || String(b.jishi_price).trim() === '') ? 0 : Number(b.jishi_price);
  const rewardSeniorityRaw = numOrNull(b.reward_seniority) ?? 0;
  const recRewardType = String(b.reward_type ?? '').trim().toUpperCase() === 'SENIORITY' || (String(b.reward_type ?? '').trim() === '' && rewardSeniorityRaw > 0) ? 'SENIORITY' : 'ROLE';

  if (!name || name.length > 200) return jsonError(400, '商品名称必填（最多 200 字符，可含 <:名字:ID> 自定义表情）');
  if (!FARM_ITEM_TYPES.includes(itemType as (typeof FARM_ITEM_TYPES)[number])) return jsonError(400, '农场商店类别仅支持：种子 / 粮食回收 / 农具');
  if (perUserLimit !== null && perUserLimit < 0) return jsonError(400, '每人限购必须为非负整数或留空');
  if (stock !== null && stock < 0) return jsonError(400, '库存必须为非负整数或留空');
  if (!Number.isInteger(restockTo) || restockTo < 0) return jsonError(400, '补货值必须为非负整数（0=未设置）');
  if (!Number.isInteger(limitResetHours) || limitResetHours < 0 || limitResetHours > 8760) return jsonError(400, '限购刷新时间须为 0-8760 的整数（小时，0=终身）');

  let price = 0;
  let roleIdForSave = '';
  let durationForSave: number | null = null;
  let seedCropId = 0;
  let seedEmojiForSave = '';
  let toolKindForSave = '';
  let toolEmojiForSave = '';
  let toolGrowthForSave = 0;
  let toolYieldForSave = 0;
  let jishiPriceForSave = 0;
  let rewardSeniorityForSave = 0;
  let costs: CostInput[] = [];

  if (itemType === 'FARM_RECYCLE') {
    // 粮食回收：不花资历，用属性货币兑换奖励；奖励可选 身份组 或 资历
    if (recRewardType === 'SENIORITY') {
      if (!Number.isInteger(rewardSeniorityRaw) || rewardSeniorityRaw < 1 || rewardSeniorityRaw > 1000000000) return jsonError(400, '奖励资历数量须为正整数');
      rewardSeniorityForSave = rewardSeniorityRaw;
      roleIdForSave = '';
      durationForSave = null;
    } else {
      if (!ID_RE.test(roleId)) return jsonError(400, '粮食回收的奖励身份组 ID 格式不正确');
      if (duration !== null && duration <= 0) return jsonError(400, '时长必须为正整数（分钟）或留空表示永久');
      roleIdForSave = roleId;
      durationForSave = duration;
    }
    price = 0;
    const byCurrency = new Map<string, number>();
    const byCrop = new Map<number, number>();
    for (const c of rawCosts) {
      const qty = numOrNull(c.quantity) ?? 0;
      if (!Number.isInteger(qty) || qty < 1 || qty > 100000000) return jsonError(400, '粮食消耗数量须为正整数');
      const def = getFarmCropAttributeDef(c.currency);
      if (def) {
        byCurrency.set(def.key, (byCurrency.get(def.key) ?? 0) + qty);
        continue;
      }
      const costCropId = numOrNull(c.crop_id) ?? 0;
      if (costCropId > 0) {
        byCrop.set(costCropId, (byCrop.get(costCropId) ?? 0) + qty);
        continue;
      }
      return jsonError(400, '粮食消耗项请选择指定作物或属性货币（主粮 / 水果 / 蔬菜）');
    }
    if (!byCurrency.size && !byCrop.size) return jsonError(400, '粮食回收至少要配置一种作物需求或属性货币需求');
    if (byCrop.size) {
      const crops = await listFarmCrops(env.DB, gid).catch(() => []);
      const cropIds = new Set(crops.map((c) => Number(c.id)));
      for (const cropId of byCrop.keys()) if (!cropIds.has(cropId)) return jsonError(400, `指定消耗的作物 #${cropId} 不存在`);
    }
    costs = [
      ...[...byCrop.entries()].map(([crop_id, quantity]) => ({ crop_id, currency: '', quantity })),
      ...[...byCurrency.entries()].map(([currency, quantity]) => ({ currency, crop_id: 0, quantity })),
    ];
  } else if (itemType === 'SEED') {
    if (priceRaw === null || priceRaw <= 0) return jsonError(400, '种子价格必须为正整数（资历）');
    if (!(seedCropIdRaw > 0)) return jsonError(400, '种子必须选择对应的作物');
    const crop = await env.DB.prepare('SELECT id FROM farm_crops WHERE guild_id = ? AND id = ?').bind(gid, seedCropIdRaw).first<{ id: number }>();
    if (!crop) return jsonError(400, '种子对应的作物不存在');
    if (seedEmoji.length > 100) return jsonError(400, '种子符号表情文本过长');
    price = priceRaw;
    seedCropId = seedCropIdRaw;
    seedEmojiForSave = seedEmoji;
  } else {
    // FARM_TOOL：肥料（消耗品）、独轮手推车与四种永久金农具；支持鸡屎代金
    const cashPrice = priceRaw ?? 0;
    if (cashPrice < 0) return jsonError(400, '农具的资历价格不能为负数');
    if (!Number.isFinite(toolJishiRaw) || toolJishiRaw < 0 || toolJishiRaw > 100000) return jsonError(400, '鸡屎价格须为 0-100000 的数字（斤）');
    if (cashPrice <= 0 && toolJishiRaw <= 0) return jsonError(400, '农具的资历价格与鸡屎价格不能都为 0');
    if (!isSupportedFarmToolKind(toolKindRaw)) return jsonError(400, `农具种类仅支持：${FARM_TOOL_KIND_VALUES.map((k) => getFarmToolKindLabel(k)).join(' / ')}`);
    if (toolEmoji.length > 100) return jsonError(400, '农具符号表情文本过长');
    if (toolKindRaw === 'FERTILIZER') {
      if (!Number.isInteger(toolGrowthRaw) || toolGrowthRaw < 0 || toolGrowthRaw > 1000000) return jsonError(400, '生长增快分钟数须为 0-1000000 的整数');
      if (!Number.isInteger(toolYieldRaw) || toolYieldRaw < 0 || toolYieldRaw > 1000000) return jsonError(400, '产量提升百分比须为 0-1000000 的整数');
      if (toolGrowthRaw <= 0 && toolYieldRaw <= 0) return jsonError(400, '肥料至少配置一种效果：生长增快分钟数 或 产量提升百分比');
    }
    price = cashPrice;
    jishiPriceForSave = Math.round(toolJishiRaw * 10000) / 10000;
    toolKindForSave = toolKindRaw;
    toolEmojiForSave = toolEmoji;
    toolGrowthForSave = toolKindRaw === 'FERTILIZER' ? toolGrowthRaw : 0;
    toolYieldForSave = toolKindRaw === 'FERTILIZER' ? toolYieldRaw : 0;
  }

  let itemId = id ?? 0;
  if (id) {
    const cur = await env.DB
      .prepare('SELECT id FROM seniority_shop_items WHERE id = ? AND guild_id = ? AND shop_key = ?')
      .bind(id, gid, SHOP_KEY)
      .first<{ id: number }>();
    if (!cur) return jsonError(404, '商品不存在');
    await env.DB
      .prepare("UPDATE seniority_shop_items SET name=?, price=?, jishi_price=?, reward_seniority=?, role_id=?, duration_minutes=?, per_user_limit=?, stock=?, announce=?, enabled=?, item_type=?, daily_income=0, settle_text='', card_days=0, restock_to=?, limit_reset_hours=?, prop_id=0, prop_quantity=1, seed_crop_id=?, seed_emoji=?, tool_kind=?, tool_emoji=?, tool_growth_minutes=?, tool_yield_pct=? WHERE id=? AND guild_id=? AND shop_key='farm'")
      .bind(name, price, jishiPriceForSave, rewardSeniorityForSave, roleIdForSave, durationForSave, perUserLimit, stock, announce, enabled, itemType, restockTo, limitResetHours, seedCropId, seedEmojiForSave, toolKindForSave, toolEmojiForSave, toolGrowthForSave, toolYieldForSave, id, gid)
      .run();
  } else {
    const res = await env.DB
      .prepare("INSERT INTO seniority_shop_items (guild_id, shop_key, name, price, jishi_price, reward_seniority, role_id, duration_minutes, per_user_limit, stock, announce, enabled, sort_order, item_type, daily_income, settle_text, card_days, restock_to, limit_reset_hours, prop_id, prop_quantity, seed_crop_id, seed_emoji, tool_kind, tool_emoji, tool_growth_minutes, tool_yield_pct) VALUES (?, 'farm', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM seniority_shop_items WHERE guild_id = ? AND shop_key = 'farm'), ?, 0, '', 0, ?, ?, 0, 1, ?, ?, ?, ?, ?, ?)")
      .bind(gid, name, price, jishiPriceForSave, rewardSeniorityForSave, roleIdForSave, durationForSave, perUserLimit, stock, announce, enabled, gid, itemType, restockTo, limitResetHours, seedCropId, seedEmojiForSave, toolKindForSave, toolEmojiForSave, toolGrowthForSave, toolYieldForSave)
      .run();
    itemId = Number((res.meta as { last_row_id?: number })?.last_row_id ?? 0);
  }
  await env.DB.prepare('DELETE FROM farm_shop_costs WHERE guild_id = ? AND item_id = ?').bind(gid, itemId).run();
  if (itemType === 'FARM_RECYCLE') {
    for (const c of costs) {
      await env.DB.prepare('INSERT INTO farm_shop_costs (guild_id, item_id, crop_id, currency, quantity) VALUES (?, ?, ?, ?, ?)').bind(gid, itemId, c.crop_id || 0, c.currency || '', c.quantity).run();
    }
  }
  await addAudit(env.DB, {
    actor_id: g.mod.discord_id,
    actor_name: g.mod.username,
    action: 'FARM_SHOP_SAVE',
    detail: `${id ? '修改' : '新增'}农场商店商品「${name}」 类别=${itemType} 价格=${price}资历 状态=${enabled ? '上架' : '下架'}`,
  });
  return json({ ok: true, id: itemId });
}

/** DELETE /api/farm/shop/:id */
export async function handleFarmShopDelete(request: Request, env: Env, id: number): Promise<Response> {
  const g = await requireSeniorityPerm(request, env, 'shop');
  if (!g.ok) return g.res;
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  const cur = await env.DB
    .prepare('SELECT id, name FROM seniority_shop_items WHERE id = ? AND guild_id = ? AND shop_key = ?')
    .bind(id, gid, SHOP_KEY)
    .first<{ id: number; name: string }>();
  if (!cur) return jsonError(404, '商品不存在');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM farm_shop_costs WHERE guild_id = ? AND item_id = ?').bind(gid, id),
    env.DB.prepare("DELETE FROM seniority_shop_items WHERE id = ? AND guild_id = ? AND shop_key = 'farm'").bind(id, gid),
  ]);
  await addAudit(env.DB, {
    actor_id: g.mod.discord_id,
    actor_name: g.mod.username,
    action: 'FARM_SHOP_DELETE',
    detail: `删除农场商店商品「${cur.name}」（#${id}）`,
  });
  return json({ ok: true });
}

/** POST /api/farm/shop/:id/restock */
export async function handleFarmShopRestock(request: Request, env: Env, id: number): Promise<Response> {
  const g = await requireSeniorityPerm(request, env, 'shop');
  if (!g.ok) return g.res;
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  const item = await env.DB
    .prepare('SELECT id, name, restock_to FROM seniority_shop_items WHERE id = ? AND guild_id = ? AND shop_key = ?')
    .bind(id, gid, SHOP_KEY)
    .first<{ id: number; name: string; restock_to: number }>();
  if (!item) return jsonError(404, '商品不存在');
  if (!item.restock_to || item.restock_to <= 0) return jsonError(400, '该商品未设置补货值，请先编辑商品填写「补货值」');
  await env.DB.prepare("UPDATE seniority_shop_items SET stock = ? WHERE id = ? AND guild_id = ? AND shop_key = 'farm'").bind(item.restock_to, id, gid).run();
  await addAudit(env.DB, {
    actor_id: g.mod.discord_id,
    actor_name: g.mod.username,
    action: 'FARM_SHOP_ITEM_RESTOCK',
    detail: `农场商店补货商品「${item.name}」（#${id}）至库存 ${item.restock_to}`,
  });
  return json({ ok: true, id, name: item.name, stock: item.restock_to });
}

/** PUT /api/farm/shop/reorder */
export async function handleFarmShopReorder(request: Request, env: Env): Promise<Response> {
  const g = await requireSeniorityPerm(request, env, 'shop');
  if (!g.ok) return g.res;
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  let b: Record<string, unknown>;
  try {
    b = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonError(400, '请求体格式错误');
  }
  const raw = b.item_ids ?? b.itemIds;
  if (!Array.isArray(raw) || raw.length === 0) return jsonError(400, 'item_ids 必须为非空数组');
  const ids = raw.map((x) => Number(x));
  if (ids.some((n) => !Number.isInteger(n))) return jsonError(400, '商品 ID 必须为整数');
  const r = await reorderShopItems(env.DB, gid, ids, SHOP_KEY);
  if (!r.ok) return jsonError(400, r.error || '排序保存失败');
  await addAudit(env.DB, {
    actor_id: g.mod.discord_id,
    actor_name: g.mod.username,
    action: 'FARM_SHOP_ITEM_REORDER',
    detail: `重排农场商店商品顺序：${ids.join(',')}（操作者 ${g.mod.username}，服务器 ${gid}）`,
  });
  const items = await listShopItems(env.DB, gid, false, SHOP_KEY);
  const costMap = await listFarmShopCosts(env.DB, gid);
  return json({ ok: true, items: items.map((it) => ({ ...it, costs: costMap.get(Number(it.id)) ?? [] })) });
}
