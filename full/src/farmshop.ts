/** 农场商店购买逻辑（/供销社）
 *  - SEED：资历购买 → 种子入库（farm_seeds）
 *  - FARM_RECYCLE：用对应数量的粮食兑换奖励身份组（类似股票商店用股票份额兑换）
 *  - FARM_TOOL：肥料（消耗品）、独轮手推车与四种金农具（购买后永久持有、不消耗）
 */
import type { Env } from './types';
import { getBalance, debit, refund, earn, addOrExtendWardrobe, listShopItems, type ShopItem } from './seniority';
import { addFarmSeeds, addFarmToolInventory, getFarmCrop, getFarmPlayer, getFarmLand, listFarmCrops, getFarmFruitEmoji, parseFarmCropAttributes, getFarmCropAttributeDef, FARM_CROP_ATTRIBUTES, normalizeFarmToolKind, isSupportedFarmToolKind, isLifetimeOneFarmToolKind, isRedLandExclusiveFarmItem, FARM_RED_LAND_EXCLUSIVE_ERROR, describeFarmToolEffect, getFarmToolUseHint, ensureDailyRedFertilizerGrant, getFarmFertilizerGrowthMinutes, farmD1Changes, type FarmCrop, type FarmCropAttribute, type FarmLandDef } from './farm';
import { getChickenShit, addChickenShit, formatJin } from './currency';

export interface FarmShopCost {
  /** 属性货币：staple 主粮 / fruit 水果 / vegetable 蔬菜（新配置使用；旧数据可能只有 crop_id） */
  currency: string;
  crop_id: number;
  quantity: number;
}

export interface FarmShopPurchaseResult {
  ok: boolean;
  message: string;
  announce?: string | null;
  wardrobeRole?: string | null;
}

export interface FarmShopPriceQuote {
  originalPrice: number;
  price: number;
  originalJishiPrice: number;
  jishiPrice: number;
  discountPct: number;
  discounted: boolean;
}

/**
 * 黄土地供销社折扣价：仅资历/鸡屎标价的种子与农具参与；粮食回收全部按原需求。
 * 资历折后向上取整，鸡屎最多保留 4 位小数；数据库只存原价，买家实际结算使用这里的折后价。
 */
export function quoteFarmShopPrice(
  item: { item_type?: unknown; price?: unknown; jishi_price?: unknown },
  land: Pick<FarmLandDef, 'shopDiscountPct'> | null | undefined
): FarmShopPriceQuote {
  const originalPrice = Math.max(0, Math.trunc(Number(item.price) || 0));
  const originalJishiPrice = Math.max(0, Number(item.jishi_price) || 0);
  const eligible = item.item_type === 'SEED' || item.item_type === 'FARM_TOOL';
  const rawPct = Number(land?.shopDiscountPct);
  const discountPct = eligible && Number.isFinite(rawPct) ? Math.max(0, Math.min(100, Math.trunc(rawPct))) : 0;
  const price = originalPrice > 0 && discountPct > 0
    ? Math.max(0, Math.ceil(originalPrice * (100 - discountPct) / 100))
    : originalPrice;
  const jishiPrice = originalJishiPrice > 0 && discountPct > 0
    ? Math.max(0, Math.round(originalJishiPrice * (100 - discountPct) / 100 * 10000) / 10000)
    : originalJishiPrice;
  return {
    originalPrice, price,
    originalJishiPrice, jishiPrice,
    discountPct,
    discounted: discountPct > 0 && (price !== originalPrice || jishiPrice !== originalJishiPrice),
  };
}

export async function quoteFarmShopItemForUser(
  env: Env,
  guildId: string,
  userId: string,
  item: { item_type?: unknown; price?: unknown; jishi_price?: unknown }
): Promise<FarmShopPriceQuote> {
  const player = await getFarmPlayer(env.DB, guildId, userId).catch(() => null);
  const land = player ? getFarmLand(player.land) : null;
  return quoteFarmShopPrice(item, land);
}

export async function getFarmShopCosts(db: D1Database, guildId: string, itemId: number): Promise<FarmShopCost[]> {
  const r = await db
    .prepare('SELECT currency, crop_id, quantity FROM farm_shop_costs WHERE guild_id = ? AND item_id = ? ORDER BY id ASC')
    .bind(guildId, itemId)
    .all<{ currency: string; crop_id: number; quantity: number }>();
  return (r.results ?? []).map((c) => ({ currency: String(c.currency || ''), crop_id: Number(c.crop_id) || 0, quantity: Number(c.quantity) }));
}

export async function listFarmShopCosts(db: D1Database, guildId: string): Promise<Map<number, FarmShopCost[]>> {
  const r = await db
    .prepare('SELECT item_id, currency, crop_id, quantity FROM farm_shop_costs WHERE guild_id = ? ORDER BY id ASC')
    .bind(guildId)
    .all<{ item_id: number; currency: string; crop_id: number; quantity: number }>();
  const map = new Map<number, FarmShopCost[]>();
  for (const c of r.results ?? []) {
    const id = Number(c.item_id);
    const list = map.get(id) ?? [];
    list.push({ currency: String(c.currency || ''), crop_id: Number(c.crop_id) || 0, quantity: Number(c.quantity) });
    map.set(id, list);
  }
  return map;
}

export async function countFarmShopRedemptions(db: D1Database, guildId: string, userId: string, itemId: number, resetHours = 0): Promise<number> {
  if (resetHours > 0) {
    // 整点小时块计时：购买按所在整点小时归块，保留当前块及之前 N-1 个整点小时块。
    const hours = Math.max(1, Math.floor(resetHours));
    const row = await db
      .prepare("SELECT COALESCE(SUM(quantity), 0) AS n FROM seniority_redemptions WHERE guild_id = ? AND user_id = ? AND item_id = ? AND status = 'DONE' AND CAST(strftime('%s', created_at) AS INTEGER) / 3600 >= CAST(strftime('%s', 'now') AS INTEGER) / 3600 - ?")
      .bind(guildId, userId, itemId, hours - 1)
      .first<{ n: number }>();
    return Number(row?.n ?? 0);
  }
  const row = await db
    .prepare("SELECT COALESCE(SUM(quantity), 0) AS n FROM seniority_redemptions WHERE guild_id = ? AND user_id = ? AND item_id = ? AND status = 'DONE'")
    .bind(guildId, userId, itemId)
    .first<{ n: number }>();
  return Number(row?.n ?? 0);
}

/**
 * 供销社 claim INSERT 内的原子限购条件：只统计已 DONE 的同用户同商品数量，
 * 当前 PROCESSING 记录不计入；整点小时窗口与 countFarmShopRedemptions 保持同一表达式。
 */
export function buildFarmShopLimitClaimGuard(
  item: Pick<ShopItem, 'id' | 'per_user_limit' | 'limit_reset_hours'>,
  guildId: string,
  userId: string,
  quantity: number
): { sql: string; bindings: Array<string | number> } {
  if (item.per_user_limit == null) return { sql: '1 = 1', bindings: [] };
  const limit = Math.max(0, Math.trunc(Number(item.per_user_limit) || 0));
  const resetHours = Math.max(0, Math.floor(Number(item.limit_reset_hours) || 0));
  const qty = Math.max(0, Math.trunc(Number(quantity) || 0));
  const windowSql = resetHours > 0
    ? `CAST(strftime('%s', created_at) AS INTEGER) / 3600 >= CAST(strftime('%s', 'now') AS INTEGER) / 3600 - ${Math.max(1, resetHours) - 1}`
    : '1 = 1';
  return {
    sql: `(SELECT COALESCE(SUM(quantity), 0) FROM seniority_redemptions WHERE guild_id = ? AND user_id = ? AND item_id = ? AND status = 'DONE' AND ${windowSql}) + ? <= ?`,
    bindings: [guildId, userId, item.id, qty, limit],
  };
}

async function purchaseFarmSeed(env: Env, guildId: string, userId: string, item: ShopItem): Promise<FarmShopPurchaseResult> {
  const price = Math.max(0, Math.trunc(Number(item.price || 0)));
  if (price <= 0) return { ok: false, message: '该种子商品尚未设置价格' };
  const cropId = Math.trunc(Number(item.seed_crop_id || 0));
  if (!(cropId > 0)) return { ok: false, message: '该种子商品尚未配置对应的作物' };
  const before = await getBalance(env.DB, guildId, userId);
  if (before < price) return { ok: false, message: `资历不足：该种子需 ${price} 资历，你当前只有 ${before}。` };

  const opKey = `farm-shop:${crypto.randomUUID()}`;
  const limitGuard = buildFarmShopLimitClaimGuard(item, guildId, userId, 1);
  const stmts: D1PreparedStatement[] = [
    env.DB.prepare('INSERT OR IGNORE INTO seniority_accounts (guild_id, user_id, balance, total_earned) VALUES (?, ?, 0, 0)').bind(guildId, userId),
    env.DB.prepare("INSERT INTO seniority_redemptions (guild_id, user_id, item_id, cost, status, quantity, operation_key) SELECT ?, ?, ?, ?, 'PROCESSING', 1, ? WHERE EXISTS (SELECT 1 FROM seniority_accounts WHERE guild_id = ? AND user_id = ? AND balance >= ?) AND EXISTS (SELECT 1 FROM seniority_shop_items WHERE id = ? AND guild_id = ? AND shop_key = 'farm' AND enabled = 1 AND (stock IS NULL OR stock >= 1)) AND " + limitGuard.sql)
      .bind(guildId, userId, item.id, price, opKey, guildId, userId, price, item.id, guildId, ...limitGuard.bindings),
    env.DB.prepare("UPDATE seniority_accounts SET balance = balance - ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND balance >= ? AND changes() = 1").bind(price, guildId, userId, price),
  ];
  if (item.stock != null) {
    stmts.push(env.DB.prepare("UPDATE seniority_shop_items SET stock = stock - 1 WHERE id = ? AND guild_id = ? AND shop_key = 'farm' AND stock IS NOT NULL AND stock >= 1 AND changes() = 1").bind(item.id, guildId));
  }
  stmts.push(
    env.DB.prepare("INSERT INTO farm_seeds (guild_id, user_id, crop_id, quantity, updated_at) SELECT ?, ?, ?, 1, datetime('now') WHERE changes() = 1 ON CONFLICT(guild_id, user_id, crop_id) DO UPDATE SET quantity = farm_seeds.quantity + 1, updated_at = datetime('now')").bind(guildId, userId, cropId),
    env.DB.prepare("UPDATE seniority_redemptions SET status = 'DONE' WHERE operation_key = ? AND status = 'PROCESSING' AND changes() = 1").bind(opKey),
    env.DB.prepare("INSERT INTO seniority_ledger (guild_id, user_id, delta, balance_after, reason, ref_type, ref_id) SELECT ?, ?, ?, balance, ?, 'FARM_SHOP', ? FROM seniority_accounts WHERE guild_id = ? AND user_id = ? AND changes() = 1").bind(guildId, userId, -price, `购买种子「${item.name}」`, String(item.id), guildId, userId),
  );
  let results: D1Result[];
  try {
    results = await env.DB.batch(stmts);
  } catch (e) {
    console.error('[farmshop] atomic seed purchase error:', e);
    return { ok: false, message: `购买「${item.name}」失败，本次未扣任何资源，请稍后重试` };
  }
  if (farmD1Changes(results[1]) < 1) {
    const bal = await getBalance(env.DB, guildId, userId);
    return { ok: false, message: `资历或库存状态已变化，该种子需 ${price} 资历，你当前只有 ${bal}。本次未购买。` };
  }
  const seedRow = await env.DB.prepare('SELECT quantity FROM farm_seeds WHERE guild_id = ? AND user_id = ? AND crop_id = ?').bind(guildId, userId, cropId).first<{ quantity: number }>();
  const left = Number(seedRow?.quantity || 0);
  const bal = await getBalance(env.DB, guildId, userId);
  const crop = await getFarmCrop(env.DB, guildId, cropId).catch(() => null);
  const cropName = crop?.name || `作物#${cropId}`;
  const seedEmoji = String(item.seed_emoji || crop?.emoji || '').trim();
  const seedText = `${seedEmoji ? seedEmoji + ' ' : ''}${item.name}`;
  const announce = `恭喜 <@${userId}> 在供销社购买了「${item.name}」（种子 ×1）！已放入种子仓库。`;
  return {
    ok: true,
    message: `购买成功：${seedText} ×1（可种出：${cropName}）。已放入种子仓库，当前「${cropName}」种子 ${left} 粒。（已扣 ${price} 资历）剩余资历：${bal}`,
    announce: item.announce ? announce : null,
  };
}

async function purchaseFarmTool(env: Env, guildId: string, userId: string, item: ShopItem): Promise<FarmShopPurchaseResult> {
  const price = Math.max(0, Math.trunc(Number(item.price || 0)));
  const jishiPrice = Math.max(0, Number(item.jishi_price || 0));
  if (price <= 0 && jishiPrice <= 0) return { ok: false, message: '该农具商品尚未设置价格' };
  const kind = normalizeFarmToolKind(item.tool_kind);
  if (!isSupportedFarmToolKind(kind)) return { ok: false, message: '该农具种类尚未开放' };
  const isFertilizer = kind === 'FERTILIZER';
  const growthMinutes = Math.max(0, Math.trunc(Number(item.tool_growth_minutes) || 0));
  const yieldPct = Math.max(0, Math.trunc(Number(item.tool_yield_pct) || 0));
  if (isFertilizer && growthMinutes <= 0 && yieldPct <= 0) return { ok: false, message: '该肥料尚未配置效果' };

  // 鸡屎代金：配了鸡屎价格且鸡屎足够时优先扣鸡屎；否则走资历
  const before = await getBalance(env.DB, guildId, userId);
  const jishiHave = jishiPrice > 0 ? await getChickenShit(env, guildId, userId) : 0;
  const payWithJishi = jishiPrice > 0 && jishiHave >= jishiPrice;
  const canPayCash = price > 0 && before >= price;
  if (!payWithJishi && !canPayCash) {
    if (price <= 0 && jishiPrice > 0) {
      return { ok: false, message: `鸡屎不足：该农具需 ${formatJin(jishiPrice)} 斤鸡屎，你当前 ${formatJin(jishiHave)} 斤。` };
    }
    const hint = jishiPrice > 0 ? `（或用 ${formatJin(jishiPrice)} 斤鸡屎，你当前 ${formatJin(jishiHave)} 斤）` : '';
    return { ok: false, message: `资历不足：该农具需 ${price} 资历，你当前只有 ${before}${hint}。` };
  }

  const paidJishi = payWithJishi ? jishiPrice : 0;
  const payText = paidJishi > 0 ? `${formatJin(paidJishi)} 斤鸡屎` : `${price} 资历`;
  const opKey = `farm-shop:${crypto.randomUUID()}`;
  const stmts: D1PreparedStatement[] = [];
  if (payWithJishi) {
    stmts.push(env.DB.prepare("INSERT OR IGNORE INTO chicken_shit (guild_id, user_id, amount, updated_at) VALUES (?, ?, 0, datetime('now'))").bind(guildId, userId));
  } else {
    stmts.push(env.DB.prepare('INSERT OR IGNORE INTO seniority_accounts (guild_id, user_id, balance, total_earned) VALUES (?, ?, 0, 0)').bind(guildId, userId));
  }
  const guardParts = ["EXISTS (SELECT 1 FROM seniority_shop_items WHERE id = ? AND guild_id = ? AND shop_key = 'farm' AND enabled = 1 AND (stock IS NULL OR stock >= 1))"];
  const guardBinds: Array<string | number> = [item.id, guildId];
  if (payWithJishi) {
    guardParts.push('EXISTS (SELECT 1 FROM chicken_shit WHERE guild_id = ? AND user_id = ? AND amount + 1e-9 >= ?)');
    guardBinds.push(guildId, userId, jishiPrice);
  } else {
    guardParts.push('EXISTS (SELECT 1 FROM seniority_accounts WHERE guild_id = ? AND user_id = ? AND balance >= ?)');
    guardBinds.push(guildId, userId, price);
  }
  if (isLifetimeOneFarmToolKind(kind)) {
    guardParts.push('NOT EXISTS (SELECT 1 FROM farm_tool_inventory WHERE guild_id = ? AND user_id = ? AND item_id = ? AND quantity > 0)');
    guardBinds.push(guildId, userId, item.id);
  }
  const limitGuard = buildFarmShopLimitClaimGuard(item, guildId, userId, 1);
  guardParts.push(limitGuard.sql);
  guardBinds.push(...limitGuard.bindings);
  const claimIndex = stmts.length;
  stmts.push(env.DB.prepare(`INSERT INTO seniority_redemptions (guild_id, user_id, item_id, cost, status, quantity, operation_key) SELECT ?, ?, ?, ?, 'PROCESSING', 1, ? WHERE ${guardParts.join(' AND ')}`)
    .bind(guildId, userId, item.id, paidJishi > 0 ? 0 : price, opKey, ...guardBinds));
  if (payWithJishi) {
    stmts.push(env.DB.prepare("UPDATE chicken_shit SET amount = amount - ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND amount + 1e-9 >= ? AND changes() = 1").bind(jishiPrice, guildId, userId, jishiPrice));
  } else {
    stmts.push(env.DB.prepare("UPDATE seniority_accounts SET balance = balance - ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND balance >= ? AND changes() = 1").bind(price, guildId, userId, price));
  }
  if (item.stock != null) {
    stmts.push(env.DB.prepare("UPDATE seniority_shop_items SET stock = stock - 1 WHERE id = ? AND guild_id = ? AND shop_key = 'farm' AND stock IS NOT NULL AND stock >= 1 AND changes() = 1").bind(item.id, guildId));
  }
  stmts.push(
    env.DB.prepare("INSERT INTO farm_tool_inventory (guild_id, user_id, item_id, quantity, updated_at) SELECT ?, ?, ?, 1, datetime('now') WHERE changes() = 1 ON CONFLICT(guild_id, user_id, item_id) DO UPDATE SET quantity = farm_tool_inventory.quantity + 1, updated_at = datetime('now')").bind(guildId, userId, item.id),
    env.DB.prepare("UPDATE seniority_redemptions SET status = 'DONE' WHERE operation_key = ? AND status = 'PROCESSING' AND changes() = 1").bind(opKey),
  );
  if (payWithJishi) {
    stmts.push(env.DB.prepare("INSERT INTO chicken_shit_ledger (guild_id, user_id, delta, balance_after, reason) SELECT ?, ?, ?, amount, ? FROM chicken_shit WHERE guild_id = ? AND user_id = ? AND changes() = 1").bind(guildId, userId, -jishiPrice, `购买农具「${item.name}」`.slice(0, 60), guildId, userId));
  } else {
    stmts.push(env.DB.prepare("INSERT INTO seniority_ledger (guild_id, user_id, delta, balance_after, reason, ref_type, ref_id) SELECT ?, ?, ?, balance, ?, 'FARM_SHOP', ? FROM seniority_accounts WHERE guild_id = ? AND user_id = ? AND changes() = 1").bind(guildId, userId, -price, `购买农具「${item.name}」`, String(item.id), guildId, userId));
  }
  let results: D1Result[];
  try {
    results = await env.DB.batch(stmts);
  } catch (e) {
    console.error('[farmshop] atomic tool purchase error:', e);
    return { ok: false, message: `购买「${item.name}」失败，本次未扣任何资源，请稍后重试` };
  }
  if (farmD1Changes(results[claimIndex]) < 1) {
    if (isLifetimeOneFarmToolKind(kind)) {
      const held = await env.DB.prepare('SELECT quantity FROM farm_tool_inventory WHERE guild_id = ? AND user_id = ? AND item_id = ?').bind(guildId, userId, item.id).first<{ quantity: number }>();
      if (Number(held?.quantity || 0) > 0) return { ok: false, message: `你已达该商品每人限购上限（${item.per_user_limit ?? 1}）（终身），本次未扣任何资源` };
    }
    return { ok: false, message: `资历、鸡屎或库存状态已变化，本次未购买、未扣任何资源` };
  }
  const toolRow = await env.DB.prepare('SELECT quantity FROM farm_tool_inventory WHERE guild_id = ? AND user_id = ? AND item_id = ?').bind(guildId, userId, item.id).first<{ quantity: number }>();
  const left = Number(toolRow?.quantity || 0);
  const bal = await getBalance(env.DB, guildId, userId);
  const emoji = String(item.tool_emoji || '').trim();
  const label = `${emoji ? emoji + ' ' : ''}${item.name}`;
  const owner = await getFarmPlayer(env.DB, guildId, userId).catch(() => null);
  const land = owner ? getFarmLand(owner.land) : null;
  const effectiveGrowthMinutes = kind === 'FERTILIZER' ? getFarmFertilizerGrowthMinutes(land, growthMinutes) : growthMinutes;
  const effectText = describeFarmToolEffect(kind, effectiveGrowthMinutes, yieldPct);
  const useHint = getFarmToolUseHint(kind);
  const landEffectNote = kind === 'FERTILIZER' && land && land.fertilizerGrowthMultiplier !== 1 ? `（${land.name}肥料加速生长效果为 1/4，产量提升不变）` : '';
  const announce = `恭喜 <@${userId}> 在供销社购买了 ${label} ×1！已放入农具背包。`;
  return {
    ok: true,
    message: `购买成功：${label} ×1（${effectText}${landEffectNote}）。已放入农具背包，${useHint}；当前持有 ×${left}。（已扣 ${payText}）剩余资历：${bal}`,
    announce: item.announce ? announce : null,
  };
}

interface FarmRecycleFlowEdge {
  to: number;
  rev: number;
  cap: number;
  orig: number;
}

/**
 * 粮食回收：按属性货币扣除库存。
 * 需求例如 1 水果 + 1 蔬菜：拥有水果/蔬菜属性的作物都可作为对应货币；多属性作物的 1 个单位只能抵 1 种所需属性。
 * 用最大流判断能否凑齐并得到每种作物的实际消耗数量（1 西红柿+1 白菜 或 2 西红柿 都可满足 1 水果+1 蔬菜）。
 */
async function purchaseFarmRecycle(env: Env, guildId: string, userId: string, item: ShopItem): Promise<FarmShopPurchaseResult> {
  const costs = await getFarmShopCosts(env.DB, guildId, item.id);
  if (!costs.length) return { ok: false, message: '该商品还没配置消耗的粮食属性' };
  const crops = await listFarmCrops(env.DB, guildId).catch(() => [] as FarmCrop[]);
  const cropMap = new Map<number, FarmCrop>();
  for (const c of crops) cropMap.set(Number(c.id), c);

  const attrName = (key: FarmCropAttribute): string => FARM_CROP_ATTRIBUTES.find((a) => a.key === key)?.name || String(key);
  const need: Record<FarmCropAttribute, number> = { staple: 0, fruit: 0, vegetable: 0 };
  const cropNeeds = new Map<number, number>();
  for (const c of costs) {
    const qty = Math.max(0, Math.trunc(Number(c.quantity) || 0));
    if (qty <= 0) continue;
    const def = getFarmCropAttributeDef(c.currency);
    if (def) {
      need[def.key] += qty;
      continue;
    }
    const cropId = Number(c.crop_id) || 0;
    if (cropId > 0) {
      cropNeeds.set(cropId, (cropNeeds.get(cropId) || 0) + qty);
      continue;
    }
    return { ok: false, message: '该商品的粮食回收需求配置无效，请联系管理员' };
  }
  const attrKeys = FARM_CROP_ATTRIBUTES.map((a) => a.key).filter((k) => need[k] > 0);
  const totalNeed = attrKeys.reduce((sum, k) => sum + need[k], 0);
  const totalCropNeed = [...cropNeeds.values()].reduce((sum, n) => sum + n, 0);
  if (totalNeed <= 0 && totalCropNeed <= 0) return { ok: false, message: '该商品还没配置有效的粮食需求' };
  const cropNeedParts = [...cropNeeds.entries()].map(([cropId, qty]) => {
    const crop = cropMap.get(cropId);
    return `${crop ? crop.name : ('作物#' + cropId)} ×${qty}`;
  });
  const attrNeedParts = attrKeys.map((k) => `${need[k]} ${attrName(k)}`);
  const needText = [...cropNeedParts, ...attrNeedParts].join(' + ');

  const invRows = await env.DB
    .prepare('SELECT crop_id, quantity FROM farm_inventory WHERE guild_id = ? AND user_id = ?')
    .bind(guildId, userId)
    .all<{ crop_id: number; quantity: number }>();
  const inventoryQty = new Map<number, number>();
  for (const r of invRows.results ?? []) inventoryQty.set(Number(r.crop_id), Number(r.quantity) || 0);

  // 指定作物兑换优先占用对应作物；剩余库存才参与属性货币的灵活分配
  const missingCrops: string[] = [];
  for (const [cropId, qty] of cropNeeds) {
    const have = inventoryQty.get(cropId) ?? 0;
    if (have < qty) {
      const crop = cropMap.get(cropId);
      missingCrops.push(`${crop ? crop.name : ('作物#' + cropId)} 需 ${qty} 个，你有 ${have} 个`);
    }
  }
  if (missingCrops.length) {
    return { ok: false, message: `粮食不足：需求 ${needText}。${missingCrops.join('；')}` };
  }

  type Holding = { crop_id: number; name: string; emoji: string; quantity: number; attrs: FarmCropAttribute[] };
  const holdings: Holding[] = [];
  for (const [cropId, qtyRaw] of inventoryQty) {
    const reserved = cropNeeds.get(cropId) || 0;
    const qty = qtyRaw - reserved;
    if (qty <= 0) continue;
    const crop = cropMap.get(cropId);
    if (!crop) continue;
    const attrs = parseFarmCropAttributes(crop.attributes);
    if (!attrs.length) continue;
    holdings.push({ crop_id: cropId, name: crop.name, emoji: getFarmFruitEmoji(crop) || '', quantity: qty, attrs });
  }

  const spentMap = new Map<number, number>();
  for (const [cropId, qty] of cropNeeds) spentMap.set(cropId, (spentMap.get(cropId) || 0) + qty);

  if (totalNeed > 0) {
    // 最大流：源点 → 剩余持有作物（容量=剩余数量）→ 该作物拥有的属性货币 → 属性需求 → 汇点
    const n = holdings.length;
    const source = 0;
    const cropBase = 1;
    const attrBase = cropBase + n;
    const attrIndex = new Map<FarmCropAttribute, number>();
    FARM_CROP_ATTRIBUTES.forEach((a, i) => attrIndex.set(a.key, attrBase + i));
    const sink = attrBase + FARM_CROP_ATTRIBUTES.length;
    const nodeCount = sink + 1;
    const graph: FarmRecycleFlowEdge[][] = Array.from({ length: nodeCount }, () => []);
    const addEdge = (u: number, v: number, capacity: number): FarmRecycleFlowEdge => {
      const forward: FarmRecycleFlowEdge = { to: v, rev: graph[v].length, cap: capacity, orig: capacity };
      const reverse: FarmRecycleFlowEdge = { to: u, rev: graph[u].length, cap: 0, orig: 0 };
      graph[u].push(forward);
      graph[v].push(reverse);
      return forward;
    };
    const matchEdges: Array<{ edge: FarmRecycleFlowEdge; ci: number }> = [];
    for (let ci = 0; ci < n; ci++) {
      const h = holdings[ci];
      addEdge(source, cropBase + ci, h.quantity);
      for (const attr of h.attrs) {
        const ai = attrIndex.get(attr);
        if (ai == null) continue;
        const edge = addEdge(cropBase + ci, ai, h.quantity);
        matchEdges.push({ edge, ci });
      }
    }
    for (const key of attrKeys) {
      const ai = attrIndex.get(key);
      if (ai != null) addEdge(ai, sink, need[key]);
    }
    let totalFlow = 0;
    for (;;) {
      const prevNode = new Array<number>(nodeCount).fill(-1);
      const prevEdge = new Array<number>(nodeCount).fill(-1);
      const queue: number[] = [source];
      prevNode[source] = source;
      for (let qi = 0; qi < queue.length; qi++) {
        const u = queue[qi];
        for (let ei = 0; ei < graph[u].length; ei++) {
          const e = graph[u][ei];
          if (e.cap > 0 && prevNode[e.to] === -1) {
            prevNode[e.to] = u;
            prevEdge[e.to] = ei;
            queue.push(e.to);
            if (e.to === sink) break;
          }
        }
        if (prevNode[sink] !== -1) break;
      }
      if (prevNode[sink] === -1) break;
      let augment = Infinity;
      for (let v = sink; v !== source; v = prevNode[v]) augment = Math.min(augment, graph[prevNode[v]][prevEdge[v]].cap);
      if (!(augment > 0) || !Number.isFinite(augment)) break;
      for (let v = sink; v !== source; v = prevNode[v]) {
        const u = prevNode[v];
        const e = graph[u][prevEdge[v]];
        e.cap -= augment;
        graph[v][e.rev].cap += augment;
      }
      totalFlow += augment;
    }
    if (totalFlow < totalNeed) {
      const haveText = holdings.length
        ? holdings.map((h) => `${h.name}${h.emoji ? h.emoji : ''}（${h.attrs.map(attrName).join('/')}）×${h.quantity}`).join('、')
        : '无';
      return { ok: false, message: `粮食不足：需求 ${needText}。扣除指定作物后，你拥有的可用作物：${haveText}` };
    }
    for (const me of matchEdges) {
      const used = me.edge.orig - me.edge.cap;
      if (used > 0) {
        const cropId = holdings[me.ci].crop_id;
        spentMap.set(cropId, (spentMap.get(cropId) || 0) + used);
      }
    }
  }

  const rewardSeniority = Math.max(0, Math.trunc(Number(item.reward_seniority) || 0));
  if (rewardSeniority <= 0 && !item.role_id) return { ok: false, message: '商品未配置奖励，请联系管理员' };
  const planRows = [...spentMap.entries()].filter(([, qty]) => qty > 0).map(([crop_id, quantity]) => ({ crop_id, quantity }));
  const paidText = planRows
    .map((d) => {
      const crop = cropMap.get(d.crop_id);
      return `${crop ? `${getFarmFruitEmoji(crop) || crop.name}` : ('作物#' + d.crop_id)} ×${d.quantity}`;
    })
    .join(' + ');
  const costText = `${paidText}（需求：${needText}）`;
  const opKey = `farm-shop:${crypto.randomUUID()}`;
  const stmts: D1PreparedStatement[] = [];
  if (rewardSeniority > 0) {
    stmts.push(env.DB.prepare('INSERT OR IGNORE INTO seniority_accounts (guild_id, user_id, balance, total_earned) VALUES (?, ?, 0, 0)').bind(guildId, userId));
  }
  const guardParts = ["EXISTS (SELECT 1 FROM seniority_shop_items WHERE id = ? AND guild_id = ? AND shop_key = 'farm' AND enabled = 1 AND (stock IS NULL OR stock >= 1))"];
  const guardBinds: Array<string | number> = [item.id, guildId];
  for (const row of planRows) {
    guardParts.push('EXISTS (SELECT 1 FROM farm_inventory WHERE guild_id = ? AND user_id = ? AND crop_id = ? AND quantity >= ?)');
    guardBinds.push(guildId, userId, row.crop_id, row.quantity);
  }
  const limitGuard = buildFarmShopLimitClaimGuard(item, guildId, userId, 1);
  guardParts.push(limitGuard.sql);
  guardBinds.push(...limitGuard.bindings);
  const claimIndex = stmts.length;
  stmts.push(env.DB.prepare(`INSERT INTO seniority_redemptions (guild_id, user_id, item_id, cost, status, quantity, operation_key) SELECT ?, ?, ?, 0, 'PROCESSING', 1, ? WHERE ${guardParts.join(' AND ')}`)
    .bind(guildId, userId, item.id, opKey, ...guardBinds));
  if (item.stock != null) {
    stmts.push(env.DB.prepare("UPDATE seniority_shop_items SET stock = stock - 1 WHERE id = ? AND guild_id = ? AND shop_key = 'farm' AND stock IS NOT NULL AND stock >= 1 AND changes() = 1").bind(item.id, guildId));
  }
  for (const row of planRows) {
    stmts.push(env.DB.prepare("UPDATE farm_inventory SET quantity = quantity - ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND crop_id = ? AND quantity >= ? AND changes() = 1").bind(row.quantity, guildId, userId, row.crop_id, row.quantity));
  }
  if (rewardSeniority > 0) {
    stmts.push(
      env.DB.prepare("UPDATE seniority_accounts SET balance = balance + ?, total_earned = total_earned + ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND changes() = 1").bind(rewardSeniority, rewardSeniority, guildId, userId),
      env.DB.prepare("UPDATE seniority_redemptions SET status = 'DONE' WHERE operation_key = ? AND status = 'PROCESSING' AND changes() = 1").bind(opKey),
      env.DB.prepare("INSERT INTO seniority_ledger (guild_id, user_id, delta, balance_after, reason, ref_type, ref_id) SELECT ?, ?, ?, balance, ?, 'FARM_RECYCLE', ? FROM seniority_accounts WHERE guild_id = ? AND user_id = ? AND changes() = 1").bind(guildId, userId, rewardSeniority, `粮食回收：${item.name}`.slice(0, 60), String(item.id), guildId, userId),
    );
    let results: D1Result[];
    try { results = await env.DB.batch(stmts); } catch (e) {
      console.error('[farmshop] atomic recycle seniority error:', e);
      return { ok: false, message: `兑换「${item.name}」失败，本次未扣任何粮食，请稍后重试` };
    }
    if (farmD1Changes(results[claimIndex]) < 1) return { ok: false, message: '库存、限购或粮食状态已变化，本次未扣任何粮食，请刷新后重试' };
    const earnedBalance = await getBalance(env.DB, guildId, userId);
    const announce = `恭喜 <@${userId}> 用 ${costText} 兑换了「${item.name}」！获得 ${rewardSeniority} 资历（当前 ${earnedBalance} 资历）。`;
    return { ok: true, message: announce, announce: item.announce ? announce : null };
  }

  const roleId = String(item.role_id || '');
  const existing = await env.DB.prepare("SELECT id, expires_at, duration_minutes FROM seniority_wardrobe WHERE guild_id = ? AND user_id = ? AND role_id = ? AND status IN ('OWNED','EQUIPPED') ORDER BY id DESC LIMIT 1").bind(guildId, userId, roleId).first<{ id: number; expires_at: string | null; duration_minutes: number | null }>();
  const minutes = Math.max(0, Number(item.duration_minutes) || 0);
  if (item.duration_minutes == null || minutes <= 0) {
    if (existing) {
      stmts.push(env.DB.prepare("UPDATE seniority_wardrobe SET duration_minutes = NULL, expires_at = NULL, item_name = ?, updated_at = datetime('now') WHERE id = ? AND changes() = 1").bind(item.name, existing.id));
    } else {
      stmts.push(env.DB.prepare("INSERT INTO seniority_wardrobe (guild_id, user_id, role_id, item_name, source, duration_minutes, expires_at, status) SELECT ?, ?, ?, ?, 'FARM_RECYCLE', NULL, NULL, 'OWNED' WHERE changes() = 1").bind(guildId, userId, roleId, item.name));
    }
  } else if (existing) {
    if (existing.expires_at != null) {
      const exp = new Date(new Date(existing.expires_at.replace(' ', 'T') + 'Z').getTime() + minutes * 60000).toISOString().slice(0, 19).replace('T', ' ');
      stmts.push(env.DB.prepare("UPDATE seniority_wardrobe SET expires_at = ?, duration_minutes = COALESCE(duration_minutes, 0) + ?, item_name = ?, updated_at = datetime('now') WHERE id = ? AND changes() = 1").bind(exp, minutes, item.name, existing.id));
    }
  } else {
    const exp = new Date(Date.now() + minutes * 60000).toISOString().slice(0, 19).replace('T', ' ');
    stmts.push(env.DB.prepare("INSERT INTO seniority_wardrobe (guild_id, user_id, role_id, item_name, source, duration_minutes, expires_at, status) SELECT ?, ?, ?, ?, 'FARM_RECYCLE', ?, ?, 'OWNED' WHERE changes() = 1").bind(guildId, userId, roleId, item.name, minutes, exp));
  }
  stmts.push(env.DB.prepare("UPDATE seniority_redemptions SET status = 'DONE' WHERE operation_key = ? AND status = 'PROCESSING' AND changes() = 1").bind(opKey));
  let checkResults: D1Result[];
  try { checkResults = await env.DB.batch(stmts); } catch (e) {
    console.error('[farmshop] atomic recycle wardrobe error:', e);
    return { ok: false, message: `兑换「${item.name}」失败，本次未扣任何粮食，请稍后重试` };
  }
  if (farmD1Changes(checkResults[claimIndex]) < 1) return { ok: false, message: '库存、限购或粮食状态已变化，本次未扣任何粮食，请刷新后重试' };
  const durText = item.duration_minutes == null ? '永久' : `${Math.round((item.duration_minutes / 60) * 10) / 10} 小时`;
  const announce = `恭喜 <@${userId}> 用 ${costText} 兑换了「${item.name}」！奖励身份组：${durText}（已放入荣誉柜）。`;
  return { ok: true, message: `${announce} 用 /荣誉柜 穿戴。`, announce: item.announce ? announce : null, wardrobeRole: item.role_id };
}

/** 农场商店统一购买入口：按商品类别分派；不扣鸡屎 */
export async function purchaseFarmShopItem(env: Env, guildId: string, userId: string, itemId: number): Promise<FarmShopPurchaseResult> {
  await ensureDailyRedFertilizerGrant(env, guildId, userId).catch(() => null);
  const all = await listShopItems(env.DB, guildId, false, 'farm');
  const item = all.find((x) => Number(x.id) === Number(itemId));
  if (!item || !item.enabled) return { ok: false, message: '商品不存在或已下架' };
  if (item.item_type !== 'SEED' && item.item_type !== 'FARM_RECYCLE' && item.item_type !== 'FARM_TOOL') return { ok: false, message: '该商品类别未开放' };
  if (isRedLandExclusiveFarmItem(item)) {
    const owner = await getFarmPlayer(env.DB, guildId, userId).catch(() => null);
    if (String(owner?.land || '') !== 'red_land') return { ok: false, message: FARM_RED_LAND_EXCLUSIVE_ERROR };
  }
  if (item.per_user_limit != null) {
    const cnt = await countFarmShopRedemptions(env.DB, guildId, userId, itemId, Number(item.limit_reset_hours || 0));
    if (cnt >= item.per_user_limit) {
      const resetText = item.limit_reset_hours && item.limit_reset_hours > 0 ? `（每 ${item.limit_reset_hours} 小时刷新）` : '（终身）';
      return { ok: false, message: `你已达该商品每人限购上限（${item.per_user_limit}）${resetText}` };
    }
  }
  if (item.item_type === 'FARM_RECYCLE') return await purchaseFarmRecycle(env, guildId, userId, item);
  const quote = await quoteFarmShopItemForUser(env, guildId, userId, item);
  const pricedItem = { ...item, price: quote.price, jishi_price: quote.jishiPrice };
  if (item.item_type === 'FARM_TOOL') return await purchaseFarmTool(env, guildId, userId, pricedItem);
  return await purchaseFarmSeed(env, guildId, userId, pricedItem);
}
