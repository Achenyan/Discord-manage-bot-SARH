/** FS农场供销社 · 批量购买/回收（指令快捷入口与网页数量弹窗共用）
 * 数值x一律表示完整订单/商品个数，必须全部成交；all自动计算当前最大可成交整数数量。
 */
import type { Env } from './types';
import { getBalance, debitBatched, refundBatched, earn, addOrExtendWardrobe, listShopItems, type ShopItem } from './seniority';
import {
  addFarmSeeds, addFarmToolInventory, getFarmCrop, getFarmPlayer, getFarmLand, listFarmInventory, listFarmCrops,
  parseFarmCropAttributes, getFarmCropAttributeDef, getFarmFertilizerGrowthMinutes,
  normalizeFarmToolKind, describeFarmToolEffect, getFarmToolUseHint, ensureDailyRedFertilizerGrant, FARM_CROP_ATTRIBUTES,
  isRedLandExclusiveFarmItem, FARM_RED_LAND_EXCLUSIVE_ERROR, farmD1Changes,
  type FarmCrop, type FarmCropAttribute,
} from './farm';
import { getChickenShit, addChickenShit, formatJin } from './currency';
import { quoteFarmShopPrice, countFarmShopRedemptions, getFarmShopCosts, buildFarmShopLimitClaimGuard, type FarmShopPurchaseResult, type FarmShopCost } from './farmshop';

export const FARM_SHOP_BULK_MAX_QUANTITY = 1_000_000;

function addMinutesUtcLocal(baseIso: string | null, minutes: number): string {
  const base = baseIso ? new Date(baseIso.replace(' ', 'T') + 'Z') : new Date();
  return new Date(base.getTime() + minutes * 60000).toISOString().slice(0, 19).replace('T', ' ');
}

export interface FarmShopBulkQuery {
  mode: 'all' | 'exact';
  quantity?: number;
}

export function parseFarmShopBulkQuery(raw: unknown): { ok: boolean; query?: FarmShopBulkQuery; error?: string } {
  if (typeof raw === 'number') {
    if (Number.isSafeInteger(raw) && raw > 0 && raw <= FARM_SHOP_BULK_MAX_QUANTITY) return { ok: true, query: { mode: 'exact', quantity: raw } };
    return { ok: false, error: `数量请输入1-${FARM_SHOP_BULK_MAX_QUANTITY}的正整数，或输入 all` };
  }
  const text = String(raw ?? '').trim();
  if (/^all$/i.test(text)) return { ok: true, query: { mode: 'all' } };
  if (!/^\d+$/.test(text)) return { ok: false, error: '数量请输入正整数，或输入 all（全部）' };
  const n = Number(text);
  if (!Number.isSafeInteger(n) || n <= 0 || n > FARM_SHOP_BULK_MAX_QUANTITY) return { ok: false, error: `数量请输入1-${FARM_SHOP_BULK_MAX_QUANTITY}的正整数，或输入 all` };
  return { ok: true, query: { mode: 'exact', quantity: n } };
}

interface BulkResult extends FarmShopPurchaseResult {
  quantity?: number;
  announce?: string | null;
  wardrobeRole?: string | null;
}

function stockCapacity(item: ShopItem): number {
  return item.stock == null ? Infinity : Math.max(0, Math.trunc(Number(item.stock) || 0));
}

async function userLimitCapacity(env: Env, guildId: string, userId: string, item: ShopItem): Promise<number> {
  if (item.per_user_limit == null) return Infinity;
  const used = await countFarmShopRedemptions(env.DB, guildId, userId, item.id, Number(item.limit_reset_hours || 0));
  return Math.max(0, Math.trunc(Number(item.per_user_limit) || 0) - used);
}

/** 种子：严格指定数量必须全额成交；all 取余额、库存、限购允许的最大整数粒数 */
async function purchaseSeedBulk(env: Env, guildId: string, userId: string, item: ShopItem, query: FarmShopBulkQuery, quotePrice: number): Promise<BulkResult> {
  const price = Math.max(0, Math.trunc(Number(quotePrice) || 0));
  if (price <= 0) return { ok: false, message: '该种子商品尚未设置价格' };
  const cropId = Math.trunc(Number(item.seed_crop_id || 0));
  if (!(cropId > 0)) return { ok: false, message: '该种子商品尚未配置对应的作物' };
  const balance = await getBalance(env.DB, guildId, userId);
  const stockLeft = stockCapacity(item);
  const limitLeft = await userLimitCapacity(env, guildId, userId, item);
  const affordable = Math.floor(balance / price);
  const maxBuy = Math.max(0, Math.min(affordable, stockLeft, limitLeft));
  const qty = query.mode === 'all' ? maxBuy : Number(query.quantity) || 0;
  if (qty <= 0) {
    if (limitLeft <= 0) return { ok: false, message: '你已达该种子商品的每人限购上限' };
    if (stockLeft <= 0) return { ok: false, message: '该种子商品库存不足' };
    return { ok: false, message: `资历不足：该种子每粒需 ${price} 资历，你当前只有 ${balance}。` };
  }
  if (qty > maxBuy) {
    const reasons: string[] = [];
    if (qty > affordable) reasons.push(`资历只够买 ${affordable} 粒`);
    if (qty > stockLeft) reasons.push(`库存只剩 ${stockLeft} 粒`);
    if (qty > limitLeft) reasons.push(`限购最多还能买 ${limitLeft} 粒`);
    return { ok: false, message: `无法购买 ${qty} 粒${item.name}：${reasons.join('，')}。本次未扣任何资历，请输入不超过 ${maxBuy} 的数量或 all。` };
  }

  const totalCost = price * qty;
  const opKey = `farm-shop:${crypto.randomUUID()}`;
  const reason = `购买种子「${item.name}」×${qty}`;
  const limitGuard = buildFarmShopLimitClaimGuard(item, guildId, userId, qty);
  const claimGuards = [
    'EXISTS (SELECT 1 FROM seniority_accounts WHERE guild_id = ? AND user_id = ? AND balance >= ?)',
    "EXISTS (SELECT 1 FROM seniority_shop_items WHERE id = ? AND guild_id = ? AND shop_key = 'farm' AND enabled = 1 AND (stock IS NULL OR stock >= ?))",
    limitGuard.sql,
  ];
  const claimBinds: Array<string | number> = [guildId, userId, totalCost, item.id, guildId, qty, ...limitGuard.bindings];
  const stmts: D1PreparedStatement[] = [
    env.DB.prepare('INSERT OR IGNORE INTO seniority_accounts (guild_id, user_id, balance, total_earned) VALUES (?, ?, 0, 0)').bind(guildId, userId),
    env.DB.prepare(`INSERT INTO seniority_redemptions (guild_id, user_id, item_id, cost, status, quantity, operation_key) SELECT ?, ?, ?, ?, 'PROCESSING', ?, ? WHERE ${claimGuards.join(' AND ')}`)
      .bind(guildId, userId, item.id, totalCost, qty, opKey, ...claimBinds),
    env.DB.prepare("UPDATE seniority_accounts SET balance = balance - ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND balance >= ? AND changes() = 1").bind(totalCost, guildId, userId, totalCost),
  ];
  if (item.stock != null) {
    stmts.push(env.DB.prepare("UPDATE seniority_shop_items SET stock = stock - ? WHERE id = ? AND guild_id = ? AND shop_key = 'farm' AND stock IS NOT NULL AND stock >= ? AND changes() = 1").bind(qty, item.id, guildId, qty));
  }
  stmts.push(
    env.DB.prepare("INSERT INTO farm_seeds (guild_id, user_id, crop_id, quantity, updated_at) SELECT ?, ?, ?, ?, datetime('now') WHERE changes() = 1 ON CONFLICT(guild_id, user_id, crop_id) DO UPDATE SET quantity = farm_seeds.quantity + excluded.quantity, updated_at = datetime('now')").bind(guildId, userId, cropId, qty),
    env.DB.prepare("UPDATE seniority_redemptions SET status = 'DONE' WHERE operation_key = ? AND status = 'PROCESSING' AND changes() = 1").bind(opKey),
    env.DB.prepare("INSERT INTO seniority_ledger (guild_id, user_id, delta, balance_after, reason, ref_type, ref_id) SELECT ?, ?, ?, balance, ?, 'FARM_SHOP', ? FROM seniority_accounts WHERE guild_id = ? AND user_id = ? AND changes() = 1").bind(guildId, userId, -totalCost, reason, String(item.id), guildId, userId),
  );
  let results: D1Result[];
  try {
    results = await env.DB.batch(stmts);
  } catch (e) {
    console.error('[farmshop-bulk] atomic seed purchase error:', e);
    return { ok: false, message: `购买「${item.name}」×${qty}失败，本次未扣任何资源，请稍后重试` };
  }
  if (farmD1Changes(results[1]) < 1) {
    const bal = await getBalance(env.DB, guildId, userId);
    return { ok: false, message: `资历、库存或限购状态已变化，${qty} 粒需 ${totalCost} 资历，你当前只有 ${bal}。本次未购买。` };
  }
  const seedRow = await env.DB.prepare('SELECT quantity FROM farm_seeds WHERE guild_id = ? AND user_id = ? AND crop_id = ?').bind(guildId, userId, cropId).first<{ quantity: number }>();
  const left = Number(seedRow?.quantity || 0);
  const bal = await getBalance(env.DB, guildId, userId);
  const crop = await getFarmCrop(env.DB, guildId, cropId).catch(() => null);
  const cropName = crop?.name || `作物#${cropId}`;
  const seedEmoji = String(item.seed_emoji || crop?.emoji || '').trim();
  const seedText = `${seedEmoji ? seedEmoji + ' ' : ''}${item.name}`;
  const announce = item.announce ? `恭喜 <@${userId}> 在供销社购买了「${item.name}」（种子 ×${qty}）！已放入种子仓库。` : null;
  return {
    ok: true, quantity: qty, announce,
    message: `批量购买成功：${seedText} ×${qty}（可种出：${cropName}）。已放入种子仓库，当前「${cropName}」种子 ${left} 粒。（共扣 ${totalCost} 资历，单价 ${price}）剩余资历：${bal}`,
  };
}

/** 肥料：先按现有单次优先级模拟支付（鸡屎足够则扣鸡屎，否则扣资历），再一次性入库 */
async function purchaseFertilizerBulk(env: Env, guildId: string, userId: string, item: ShopItem, query: FarmShopBulkQuery, quotePrice: number, quoteJishi: number): Promise<BulkResult> {
  const price = Math.max(0, Math.trunc(Number(quotePrice) || 0));
  const jishiPrice = Math.max(0, Number(quoteJishi) || 0);
  if (price <= 0 && jishiPrice <= 0) return { ok: false, message: '该肥料尚未设置价格' };
  const kind = normalizeFarmToolKind(item.tool_kind);
  if (kind !== 'FERTILIZER') return { ok: false, message: '该商品不支持批量购买' };
  const growthMinutes = Math.max(0, Math.trunc(Number(item.tool_growth_minutes) || 0));
  const yieldPct = Math.max(0, Math.trunc(Number(item.tool_yield_pct) || 0));
  if (growthMinutes <= 0 && yieldPct <= 0) return { ok: false, message: '该肥料尚未配置效果' };

  const [balance, jishiHave, limitLeft] = await Promise.all([getBalance(env.DB, guildId, userId), jishiPrice > 0 ? getChickenShit(env, guildId, userId) : Promise.resolve(0), userLimitCapacity(env, guildId, userId, item)]);
  const stockLeft = stockCapacity(item);
  const jishiUnits = jishiPrice > 0 ? Math.max(0, Math.floor((jishiHave + 1e-9) / jishiPrice)) : 0;
  const cashUnits = price > 0 ? Math.floor(balance / price) : 0;
  const resourceUnits = jishiUnits + cashUnits;
  const maxBuy = Math.max(0, Math.min(stockLeft, limitLeft, resourceUnits));
  const qty = query.mode === 'all' ? maxBuy : Number(query.quantity) || 0;
  if (qty <= 0) {
    if (limitLeft <= 0) return { ok: false, message: '你已达该肥料的每人限购上限' };
    if (stockLeft <= 0) return { ok: false, message: '该肥料库存不足' };
    return { ok: false, message: `资源不足：当前最多可购买 ${maxBuy} 个${item.name}。` };
  }
  if (qty > maxBuy) {
    const reasons: string[] = [];
    if (qty > resourceUnits) reasons.push(`资历/鸡屎合计只够买 ${resourceUnits} 个`);
    if (qty > stockLeft) reasons.push(`库存只剩 ${stockLeft} 个`);
    if (qty > limitLeft) reasons.push(`限购最多还能买 ${limitLeft} 个`);
    return { ok: false, message: `无法购买 ${qty} 个${item.name}：${reasons.join('，')}。本次未扣任何资源，请输入不超过 ${maxBuy} 的数量或 all。` };
  }

  const poopUnits = Math.min(qty, jishiUnits);
  const cashUnitsNeeded = qty - poopUnits;
  const poopCost = Math.round(poopUnits * jishiPrice * 10000) / 10000;
  const cashCost = cashUnitsNeeded * price;
  const paidParts: string[] = [];
  if (poopUnits > 0) paidParts.push(`${poopUnits} 个用 ${formatJin(poopCost)} 斤鸡屎`);
  if (cashUnitsNeeded > 0) paidParts.push(`${cashUnitsNeeded} 个用 ${cashCost} 资历`);
  const payText = paidParts.join(' + ');
  const opKey = `farm-shop:${crypto.randomUUID()}`;
  const stmts: D1PreparedStatement[] = [
    env.DB.prepare('INSERT OR IGNORE INTO seniority_accounts (guild_id, user_id, balance, total_earned) VALUES (?, ?, 0, 0)').bind(guildId, userId),
  ];
  if (poopUnits > 0) {
    stmts.push(env.DB.prepare("INSERT OR IGNORE INTO chicken_shit (guild_id, user_id, amount, updated_at) VALUES (?, ?, 0, datetime('now'))").bind(guildId, userId));
  }
  const guardParts: string[] = ["EXISTS (SELECT 1 FROM seniority_shop_items WHERE id = ? AND guild_id = ? AND shop_key = 'farm' AND enabled = 1 AND (stock IS NULL OR stock >= ?))"];
  const guardBinds: Array<string | number> = [item.id, guildId, qty];
  if (poopUnits > 0) {
    guardParts.push('EXISTS (SELECT 1 FROM chicken_shit WHERE guild_id = ? AND user_id = ? AND amount + 1e-9 >= ?)');
    guardBinds.push(guildId, userId, poopCost);
  }
  if (cashCost > 0) {
    guardParts.push('EXISTS (SELECT 1 FROM seniority_accounts WHERE guild_id = ? AND user_id = ? AND balance >= ?)');
    guardBinds.push(guildId, userId, cashCost);
  }
  const limitGuard = buildFarmShopLimitClaimGuard(item, guildId, userId, qty);
  guardParts.push(limitGuard.sql);
  guardBinds.push(...limitGuard.bindings);
  const claimIndex = stmts.length;
  stmts.push(env.DB.prepare(`INSERT INTO seniority_redemptions (guild_id, user_id, item_id, cost, status, quantity, operation_key) SELECT ?, ?, ?, ?, 'PROCESSING', ?, ? WHERE ${guardParts.join(' AND ')}`)
    .bind(guildId, userId, item.id, cashCost, qty, opKey, ...guardBinds));
  if (poopUnits > 0) {
    stmts.push(env.DB.prepare('UPDATE chicken_shit SET amount = amount - ?, updated_at = datetime(\'now\') WHERE guild_id = ? AND user_id = ? AND amount + 1e-9 >= ? AND changes() = 1').bind(poopCost, guildId, userId, poopCost));
  }
  if (cashCost > 0) {
    stmts.push(env.DB.prepare("UPDATE seniority_accounts SET balance = balance - ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND balance >= ? AND changes() = 1").bind(cashCost, guildId, userId, cashCost));
  }
  if (item.stock != null) {
    stmts.push(env.DB.prepare("UPDATE seniority_shop_items SET stock = stock - ? WHERE id = ? AND guild_id = ? AND shop_key = 'farm' AND stock IS NOT NULL AND stock >= ? AND changes() = 1").bind(qty, item.id, guildId, qty));
  }
  stmts.push(
    env.DB.prepare("INSERT INTO farm_tool_inventory (guild_id, user_id, item_id, quantity, updated_at) SELECT ?, ?, ?, ?, datetime('now') WHERE changes() = 1 ON CONFLICT(guild_id, user_id, item_id) DO UPDATE SET quantity = farm_tool_inventory.quantity + excluded.quantity, updated_at = datetime('now')").bind(guildId, userId, item.id, qty),
    env.DB.prepare("UPDATE seniority_redemptions SET status = 'DONE' WHERE operation_key = ? AND status = 'PROCESSING' AND changes() = 1").bind(opKey),
  );
  if (poopUnits > 0) {
    stmts.push(env.DB.prepare("INSERT INTO chicken_shit_ledger (guild_id, user_id, delta, balance_after, reason) SELECT ?, ?, ?, amount, ? FROM chicken_shit WHERE guild_id = ? AND user_id = ? AND changes() = 1").bind(guildId, userId, -poopCost, `批量购买${item.name} ×${qty}`.slice(0, 60), guildId, userId));
  }
  if (cashCost > 0) {
    stmts.push(env.DB.prepare("INSERT INTO seniority_ledger (guild_id, user_id, delta, balance_after, reason, ref_type, ref_id) SELECT ?, ?, ?, balance, ?, 'FARM_SHOP', ? FROM seniority_accounts WHERE guild_id = ? AND user_id = ? AND changes() = 1").bind(guildId, userId, -cashCost, `购买农具「${item.name}」×${qty}（${cashUnitsNeeded} 个）`.slice(0, 60), String(item.id), guildId, userId));
  }
  let results: D1Result[];
  try {
    results = await env.DB.batch(stmts);
  } catch (e) {
    console.error('[farmshop-bulk] atomic fertilizer purchase error:', e);
    return { ok: false, message: `购买「${item.name}」×${qty}失败，本次未扣任何资源，请稍后重试` };
  }
  if (farmD1Changes(results[claimIndex]) < 1) {
    const balNow = await getBalance(env.DB, guildId, userId);
    return { ok: false, message: `库存、限购或资源状态已变化，本次未购买。当前资历：${balNow}` };
  }
  const toolRow = await env.DB.prepare('SELECT quantity FROM farm_tool_inventory WHERE guild_id = ? AND user_id = ? AND item_id = ?').bind(guildId, userId, item.id).first<{ quantity: number }>();
  const left = Number(toolRow?.quantity || 0);
  const bal = await getBalance(env.DB, guildId, userId);
  const emoji = String(item.tool_emoji || '').trim();
  const label = `${emoji ? emoji + ' ' : ''}${item.name}`;
  const owner = await getFarmPlayer(env.DB, guildId, userId).catch(() => null);
  const land = owner ? getFarmLand(owner.land) : null;
  const effectiveGrowthMinutes = getFarmFertilizerGrowthMinutes(land, growthMinutes);
  const effectText = describeFarmToolEffect(kind, effectiveGrowthMinutes, yieldPct);
  const useHint = getFarmToolUseHint(kind);
  const landEffectNote = land && land.fertilizerGrowthMultiplier !== 1 ? `（${land.name}肥料加速生长效果为 1/4，产量提升不变）` : '';
  const announce = item.announce ? `恭喜 <@${userId}> 在供销社购买了 ${label} ×${qty}！已放入农具背包。` : null;
  return {
    ok: true, quantity: qty, announce,
    message: `批量购买成功：${label} ×${qty}（${effectText}${landEffectNote}）。已放入农具背包，${useHint}；当前持有 ×${left}。支付：${payText}。剩余资历：${bal}，剩余鸡屎：${formatJin(jishiPrice > 0 ? await getChickenShit(env, guildId, userId) : 0)}。`,
  };
}

interface RecyclePlanRow { crop_id: number; name: string; quantity: number }

/** 回收：x=完整订单数；all=最大完整订单数。只扣完整订单所需，不够一单的果实不动 */
async function purchaseRecycleBulk(env: Env, guildId: string, userId: string, item: ShopItem, query: FarmShopBulkQuery): Promise<BulkResult> {
  const costs = await getFarmShopCosts(env.DB, guildId, item.id);
  if (!costs.length) return { ok: false, message: '该商品还没配置消耗的粮食属性' };
  const crops = await listFarmCrops(env.DB, guildId).catch(() => [] as FarmCrop[]);
  const cropMap = new Map<number, FarmCrop>();
  for (const c of crops) cropMap.set(Number(c.id), c);
  const invRows = await listFarmInventory(env.DB, guildId, userId);
  const inventory = new Map<number, number>();
  for (const r of invRows) inventory.set(Number(r.crop_id), Math.max(0, Number(r.quantity) || 0));
  const rewardPerOrder = Math.max(0, Math.trunc(Number(item.reward_seniority) || 0));
  if (rewardPerOrder <= 0 && !item.role_id) return { ok: false, message: '商品未配置奖励，请联系管理员' };

  const attrNeed = new Map<FarmCropAttribute, number>();
  const fixedNeed = new Map<number, number>();
  let hasInvalid = false;
  for (const c of costs) {
    const q = Math.max(0, Math.trunc(Number(c.quantity) || 0));
    if (q <= 0) continue;
    const def = getFarmCropAttributeDef(c.currency);
    if (def) attrNeed.set(def.key, (attrNeed.get(def.key) || 0) + q);
    else if (Number(c.crop_id) > 0) fixedNeed.set(Number(c.crop_id), (fixedNeed.get(Number(c.crop_id)) || 0) + q);
    else hasInvalid = true;
  }
  if (hasInvalid || (!attrNeed.size && !fixedNeed.size)) return { ok: false, message: '该商品的粮食回收需求配置无效，请联系管理员' };
  if (attrNeed.size && fixedNeed.size) return { ok: false, message: '该商品的混合回收需求暂不支持批量操作，请单次兑换或联系管理员' };
  if (attrNeed.size > 1) return { ok: false, message: '该商品需要多种属性，暂不支持批量回收，请单次兑换或联系管理员' };

  const limitLeft = await userLimitCapacity(env, guildId, userId, item);
  const stockLeft = stockCapacity(item);
  const capacity = Math.min(limitLeft, stockLeft);
  const lockText = (): string => limitLeft <= 0 ? '已达该商品的每人限购上限' : stockLeft <= 0 ? '该商品库存不足' : `库存或限购最多还能完成 ${capacity} 单`;
  if (capacity <= 0) return { ok: false, message: `${lockText()}，本次未扣任何果实。` };

  type Eligible = { crop_id: number; name: string; quantity: number; attrs: FarmCropAttribute[] };
  let eligible: Eligible[] = [];
  let perOrder = 0;
  let attrKey: FarmCropAttribute | null = null;
  let needLabel = '';
  if (attrNeed.size === 1) {
    const [key, n] = [...attrNeed.entries()][0];
    attrKey = key;
    perOrder = n;
    needLabel = `${n} 份${FARM_CROP_ATTRIBUTES.find((a) => a.key === key)?.name || key}`;
    eligible = [...inventory.entries()]
      .filter(([id, qty]) => qty > 0 && !!cropMap.get(id))
      .map(([id, qty]) => ({ crop_id: id, name: cropMap.get(id)!.name, quantity: qty, attrs: parseFarmCropAttributes(cropMap.get(id)!.attributes) }))
      .filter((h) => h.attrs.includes(key))
      .sort((a, b) => a.attrs.length - b.attrs.length || a.crop_id - b.crop_id);
  }
  const totalEligible = eligible.reduce((n, h) => n + h.quantity, 0);
  let maxByInventory = attrNeed.size === 1
    ? Math.floor(totalEligible / perOrder)
    : Math.min(...[...fixedNeed.entries()].map(([id, need]) => Math.floor((inventory.get(id) || 0) / need)));
  if (!Number.isFinite(maxByInventory)) maxByInventory = 0;
  const maxOrders = Math.max(0, Math.min(capacity, maxByInventory));
  const orders = query.mode === 'all' ? maxOrders : Number(query.quantity) || 0;
  if (query.mode === 'exact' && orders > capacity) return { ok: false, message: `${lockText()}，无法完成 ${orders} 单；本次未扣任何果实。` };
  if (orders <= 0 || orders > maxByInventory) {
    if (attrNeed.size === 1) {
      return { ok: false, message: `粮食不足：每单需要 ${needLabel}，当前可用于回收的${FARM_CROP_ATTRIBUTES.find((a) => a.key === attrKey)?.name || ''}共 ${totalEligible} 份，最多只能完成 ${maxByInventory} 单。本次未扣任何果实。` };
    }
    const details = [...fixedNeed.entries()].map(([id, need]) => `${cropMap.get(id)?.name || '作物#' + id} 每单需 ${need} 份，现有 ${inventory.get(id) || 0} 份`).join('；');
    return { ok: false, message: `粮食不足：${details}，最多只能完成 ${maxByInventory} 单。本次未扣任何果实。` };
  }

  const plan: RecyclePlanRow[] = [];
  if (attrNeed.size === 1) {
    let remaining = orders * perOrder;
    for (const h of eligible) {
      if (remaining <= 0) break;
      const take = Math.min(h.quantity, remaining);
      if (take > 0) { plan.push({ crop_id: h.crop_id, name: h.name, quantity: take }); remaining -= take; }
    }
    if (remaining > 0) return { ok: false, message: `粮食不足，无法完成 ${orders} 单；本次未扣任何果实。` };
  } else {
    for (const [id, need] of fixedNeed.entries()) {
      const qty = need * orders;
      if ((inventory.get(id) || 0) < qty) return { ok: false, message: `粮食不足，无法完成 ${orders} 单；本次未扣任何果实。` };
      plan.push({ crop_id: id, name: cropMap.get(id)?.name || `作物#${id}`, quantity: qty });
    }
  }

  const opKey = `farm-shop:${crypto.randomUUID()}`;
  const stmts: D1PreparedStatement[] = [];
  if (rewardPerOrder > 0) {
    stmts.push(env.DB.prepare('INSERT OR IGNORE INTO seniority_accounts (guild_id, user_id, balance, total_earned) VALUES (?, ?, 0, 0)').bind(guildId, userId));
  }
  const guardParts = ["EXISTS (SELECT 1 FROM seniority_shop_items WHERE id = ? AND guild_id = ? AND shop_key = 'farm' AND enabled = 1 AND (stock IS NULL OR stock >= ?))"];
  const guardBinds: Array<string | number> = [item.id, guildId, orders];
  for (const row of plan) {
    guardParts.push('EXISTS (SELECT 1 FROM farm_inventory WHERE guild_id = ? AND user_id = ? AND crop_id = ? AND quantity >= ?)');
    guardBinds.push(guildId, userId, row.crop_id, row.quantity);
  }
  const limitGuard = buildFarmShopLimitClaimGuard(item, guildId, userId, orders);
  guardParts.push(limitGuard.sql);
  guardBinds.push(...limitGuard.bindings);
  const claimIndex = stmts.length;
  stmts.push(env.DB.prepare(`INSERT INTO seniority_redemptions (guild_id, user_id, item_id, cost, status, quantity, operation_key) SELECT ?, ?, ?, 0, 'PROCESSING', ?, ? WHERE ${guardParts.join(' AND ')}`)
    .bind(guildId, userId, item.id, orders, opKey, ...guardBinds));
  if (item.stock != null) {
    stmts.push(env.DB.prepare("UPDATE seniority_shop_items SET stock = stock - ? WHERE id = ? AND guild_id = ? AND shop_key = 'farm' AND stock IS NOT NULL AND stock >= ? AND changes() = 1").bind(orders, item.id, guildId, orders));
  }
  for (const row of plan) {
    stmts.push(env.DB.prepare("UPDATE farm_inventory SET quantity = quantity - ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND crop_id = ? AND quantity >= ? AND changes() = 1").bind(row.quantity, guildId, userId, row.crop_id, row.quantity));
  }
  const paidText = plan.map((d) => {
    return `${d.name} ×${d.quantity}`;
  }).join(' + ');
  const leftoverNote = query.mode === 'all' ? '不足一单的剩余果实保留在仓库。' : '';

  if (rewardPerOrder > 0) {
    const totalReward = rewardPerOrder * orders;
    stmts.push(
      env.DB.prepare("UPDATE seniority_accounts SET balance = balance + ?, total_earned = total_earned + ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND changes() = 1").bind(totalReward, totalReward, guildId, userId),
      env.DB.prepare("UPDATE seniority_redemptions SET status = 'DONE' WHERE operation_key = ? AND status = 'PROCESSING' AND changes() = 1").bind(opKey),
      env.DB.prepare("INSERT INTO seniority_ledger (guild_id, user_id, delta, balance_after, reason, ref_type, ref_id) SELECT ?, ?, ?, balance, ?, 'FARM_RECYCLE', ? FROM seniority_accounts WHERE guild_id = ? AND user_id = ? AND changes() = 1").bind(guildId, userId, totalReward, `粮食回收：${item.name}×${orders}单`.slice(0, 60), String(item.id), guildId, userId),
    );
    let results: D1Result[];
    try { results = await env.DB.batch(stmts); } catch (e) {
      console.error('[farmshop-bulk] atomic recycle earn error:', e);
      return { ok: false, message: `回收「${item.name}」失败，本次未扣任何粮食，请稍后重试` };
    }
    if (farmD1Changes(results[claimIndex]) < 1) return { ok: false, message: '库存、限购或粮食状态已变化，本次未扣任何粮食，请刷新后重试。' };
    const earned = await getBalance(env.DB, guildId, userId);
    const message = `粮食回收成功：完成「${item.name}」${orders} 单，已回收 ${paidText}（每单需求：${needLabel}）；获得 ${totalReward} 资历，当前 ${earned} 资历。${leftoverNote}`;
    return { ok: true, quantity: orders, announce: item.announce ? message : null, message };
  }
  const roleId = String(item.role_id || '');
  const existing = await env.DB.prepare("SELECT id, expires_at, duration_minutes FROM seniority_wardrobe WHERE guild_id = ? AND user_id = ? AND role_id = ? AND status IN ('OWNED','EQUIPPED') ORDER BY id DESC LIMIT 1").bind(guildId, userId, roleId).first<{ id: number; expires_at: string | null; duration_minutes: number | null }>();
  const perOrderMinutes = Math.max(0, Number(item.duration_minutes) || 0);
  if (perOrderMinutes <= 0 || item.duration_minutes == null) {
    if (existing) {
      stmts.push(env.DB.prepare("UPDATE seniority_wardrobe SET duration_minutes = NULL, expires_at = NULL, item_name = ?, updated_at = datetime('now') WHERE id = ? AND changes() = 1").bind(item.name, existing.id));
    } else {
      stmts.push(env.DB.prepare("INSERT INTO seniority_wardrobe (guild_id, user_id, role_id, item_name, source, duration_minutes, expires_at, status) SELECT ?, ?, ?, ?, 'FARM_RECYCLE', NULL, NULL, 'OWNED' WHERE changes() = 1").bind(guildId, userId, roleId, item.name));
    }
  } else if (existing) {
    if (existing.expires_at != null) {
      const totalMinutes = perOrderMinutes * orders;
      stmts.push(env.DB.prepare("UPDATE seniority_wardrobe SET expires_at = ?, duration_minutes = COALESCE(duration_minutes, 0) + ?, item_name = ?, updated_at = datetime('now') WHERE id = ? AND changes() = 1").bind(addMinutesUtcLocal(existing.expires_at, totalMinutes), totalMinutes, item.name, existing.id));
    }
  } else {
    const totalMinutes = perOrderMinutes * orders;
    stmts.push(env.DB.prepare("INSERT INTO seniority_wardrobe (guild_id, user_id, role_id, item_name, source, duration_minutes, expires_at, status) SELECT ?, ?, ?, ?, 'FARM_RECYCLE', ?, ?, 'OWNED' WHERE changes() = 1").bind(guildId, userId, roleId, item.name, totalMinutes, addMinutesUtcLocal(null, totalMinutes)));
  }
  stmts.push(env.DB.prepare("UPDATE seniority_redemptions SET status = 'DONE' WHERE operation_key = ? AND status = 'PROCESSING' AND changes() = 1").bind(opKey));
  let results: D1Result[];
  try { results = await env.DB.batch(stmts); } catch (e) {
    console.error('[farmshop-bulk] atomic recycle wardrobe error:', e);
    return { ok: false, message: `兑换「${item.name}」失败，本次未扣任何粮食，请稍后重试` };
  }
  if (farmD1Changes(results[claimIndex]) < 1) return { ok: false, message: '库存、限购或粮食状态已变化，本次未扣任何粮食，请刷新后重试。' };
  const durText = item.duration_minutes == null ? '永久' : `${Math.round((item.duration_minutes / 60) * 10) / 10} 小时`;
  const message = `回收兑换成功：完成「${item.name}」${orders} 单，已回收 ${paidText}；奖励身份组：${durText}（已放入荣誉柜）。可用 /荣誉柜 穿戴。${leftoverNote}`;
  return { ok: true, quantity: orders, announce: item.announce ? message : null, message, wardrobeRole: item.role_id || null };
}

/** 供销社批量交易统一入口（种子/肥料/全部回收兑换商品） */
export async function purchaseFarmShopBulk(env: Env, guildId: string, userId: string, itemId: number, rawQuantity: unknown): Promise<BulkResult> {
  const parsed = parseFarmShopBulkQuery(rawQuantity);
  if (!parsed.ok || !parsed.query) return { ok: false, message: parsed.error || '数量格式不正确' };
  await ensureDailyRedFertilizerGrant(env, guildId, userId).catch(() => null);
  const all = await listShopItems(env.DB, guildId, false, 'farm');
  const item = all.find((x) => Number(x.id) === Number(itemId));
  if (!item || !item.enabled) return { ok: false, message: '商品不存在或已下架' };
  const category = String(item.item_type || '');
  if (category !== 'SEED' && category !== 'FARM_TOOL' && category !== 'FARM_RECYCLE') return { ok: false, message: '该商品类别未开放' };
  const kind = normalizeFarmToolKind(item.tool_kind);
  if (category === 'FARM_TOOL' && kind !== 'FERTILIZER') return { ok: false, message: '该商品不支持批量购买，请直接点击一次购买' };
  if (isRedLandExclusiveFarmItem(item)) {
    const owner = await getFarmPlayer(env.DB, guildId, userId).catch(() => null);
    if (String(owner?.land || '') !== 'red_land') return { ok: false, message: FARM_RED_LAND_EXCLUSIVE_ERROR };
  }
  if (category === 'FARM_RECYCLE') return await purchaseRecycleBulk(env, guildId, userId, item, parsed.query);
  if (item.per_user_limit != null) {
    const used = await countFarmShopRedemptions(env.DB, guildId, userId, itemId, Number(item.limit_reset_hours || 0));
    if (used >= item.per_user_limit) {
      const resetText = item.limit_reset_hours && item.limit_reset_hours > 0 ? `（每 ${item.limit_reset_hours} 小时刷新）` : `（${Number(item.limit_reset_hours) > 0 ? '本周期' : '终身'}）`;
      return { ok: false, message: `你已达该商品每人限购上限（${item.per_user_limit}）${resetText}` };
    }
  }
  const owner = await getFarmPlayer(env.DB, guildId, userId).catch(() => null);
  const land = owner ? getFarmLand(owner.land) : null;
  const quote = quoteFarmShopPrice(item, land);
  if (category === 'SEED') return await purchaseSeedBulk(env, guildId, userId, item, parsed.query, quote.price);
  return await purchaseFertilizerBulk(env, guildId, userId, item, parsed.query, quote.price, quote.jishiPrice);
}

/** 指令快捷入口：按快捷访问与类型解析实际商店商品（回收只匹配三种资历回收订单，种子匹配当前在售种子） */
export async function resolveFarmShopQuickItem(env: Env, guildId: string, shortcutRaw: unknown, typeRaw: unknown): Promise<{ ok: boolean; itemId?: number; itemName?: string; error?: string }> {
  const shortcut = String(shortcutRaw ?? '').trim();
  const type = String(typeRaw ?? '').trim();
  if (!shortcut) return { ok: false, error: '使用快捷批量交易时请先选择「快捷访问」：粮食回收 或 种子' };
  if (!type) return { ok: false, error: `请选择「类型」：${shortcut === '粮食回收' ? '主粮 / 水果 / 蔬菜' : shortcut === '种子' ? '小麦 / 西瓜 / 番茄 / 白菜' : '未知快捷访问'}` };
  const items = await listShopItems(env.DB, guildId, false, 'farm');
  if (shortcut === '粮食回收') {
    const expected: Record<string, { name: string; currency: string }> = {
      主粮: { name: '主粮回收', currency: 'staple' },
      水果: { name: '水果回收', currency: 'fruit' },
      蔬菜: { name: '蔬菜回收', currency: 'vegetable' },
    };
    const want = expected[type];
    if (!want) return { ok: false, error: '粮食回收的类型只能是：主粮、水果、蔬菜' };
    const candidates = items.filter((it) => it.enabled && it.item_type === 'FARM_RECYCLE' && Number(it.reward_seniority) > 0);
    for (const it of candidates) {
      if (String(it.name) === want.name) return { ok: true, itemId: Number(it.id), itemName: String(it.name) };
    }
    for (const it of candidates) {
      const costs = await getFarmShopCosts(env.DB, guildId, Number(it.id)).catch(() => [] as FarmShopCost[]);
      const positive = costs.filter((c) => Number(c.quantity) > 0);
      if (positive.length === 1 && positive[0].currency === want.currency && !(Number(positive[0].crop_id) > 0)) return { ok: true, itemId: Number(it.id), itemName: String(it.name) };
    }
    return { ok: false, error: `商店当前没有上架可用的「${want.name}」资历回收订单` };
  }
  if (shortcut === '种子') {
    const cropName: Record<string, string> = { 小麦: '小麦', 西瓜: '西瓜', 番茄: '番茄', 白菜: '大白菜', 大白菜: '大白菜' };
    const wantCrop = cropName[type];
    if (!wantCrop) return { ok: false, error: '种子的类型只能是：小麦、西瓜、番茄、白菜' };
    const crops = await listFarmCrops(env.DB, guildId).catch(() => [] as FarmCrop[]);
    const crop = crops.find((c) => String(c.name) === wantCrop);
    const seed = crop ? items.find((it) => it.enabled && it.item_type === 'SEED' && Number(it.seed_crop_id) === Number(crop.id)) : undefined;
    if (!seed) return { ok: false, error: `商店当前没有上架「${wantCrop}」种子` };
    return { ok: true, itemId: Number(seed.id), itemName: String(seed.name) };
  }
  return { ok: false, error: '快捷访问只能是：粮食回收 或 种子' };
}
