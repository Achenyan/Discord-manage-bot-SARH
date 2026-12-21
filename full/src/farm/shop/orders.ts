import { FARM_SHOP_BULK_MAX_QUANTITY } from './query';
/** 供销社 · 统一订单引擎。单次入口是数量 1 的订单，批量入口共用同一套规划与原子落库。 */
import { formatJin, getChickenShit } from '../../currency';
import { getBalance, listShopItems, type ShopItem } from '../../seniority';
import { getFarmCrop, listFarmCrops } from '../crops';
import { getFarmCropRegistryByName } from '../crop-registry';
import { getFarmTechTreeEffectTotals } from '../tech-effects';
import { getFarmOrnamentalSeedLockMessage, isFarmOrnamentalSeedLocked } from '../ornamental';
import { farmD1Changes, getEffectiveFarmLand, getFarmPlayer } from '../foundation';
import { listFarmInventory } from '../plot-repository';
import { ensureDailyRedFertilizerGrant } from '../supplies';
import { prepareFarmRecycleTax } from '../../farm-tax';
import { prepareProductionVatSettlement } from '../../production-vat';
import { loadRecyclableExhibitInventory, resolveRecyclableExhibitStorage } from '../../farm-exhibit';
import { allocateFarmWorkshopProductionDeductions, loadFarmWorkshopProductionInventory } from '../workshop-goods';
import { parseFarmShopOrderQuery, type FarmShopOrderQuery } from './query';
import { maxRecycleOrders, normalizeRecycleRule, planRecycleOrders } from './recycle-plan';
import type { Env } from '../../types';
import {
normalizeFarmToolKind,
isSupportedFarmToolKind,
isLifetimeOneFarmToolKind,
isRedLandExclusiveFarmItem,
FARM_RED_LAND_EXCLUSIVE_ERROR
} from '../catalog';
import {
buildFarmShopLimitClaimGuard,
farmShopStockCapacity,
farmShopUserLimitCapacity,
getFarmShopCosts,
quoteFarmShopPrice,
type FarmShopPriceQuote,
} from './pricing';

export interface FarmShopPurchaseResult {
  ok: boolean;
  message: string;
  announce?: string | null;
  wardrobeRole?: string | null;
}

export interface FarmShopOrderResult extends FarmShopPurchaseResult {
  quantity?: number;
}

type CheckoutStyle = 'single' | 'bulk';

/** 网页与 Discord 共用的精简提示：只保留行为、数量与资历花费，不返回自定义表情标签。 */
function plainShopName(raw: unknown): string {
  const text = String(raw ?? '').replace(/<a?:[A-Za-z0-9_]{2,32}:\d+>/g, '').replace(/\s+/g, ' ').trim();
  return text || '商品';
}
function compactMessage(action: '购买' | '回收', rawName: unknown, quantity: number, seniorityCost = 0): string {
  return `${action} ${plainShopName(rawName)} x ${quantity}${seniorityCost > 0 ? ` 花费：${seniorityCost}` : ''}`;
}

function shopError(_name: string, quantity: number, message: string): FarmShopOrderResult {
  return { ok: false, quantity, message };
}

/** 种子订单：余额、库存、限购任一不足则整单不成交。 */
async function buySeedOrder(
  env: Env,
  guildId: string,
  userId: string,
  item: ShopItem,
  quote: FarmShopPriceQuote,
  query: FarmShopOrderQuery,
  style: CheckoutStyle,
): Promise<FarmShopOrderResult> {
  const price = quote.price;
  if (!quote.techFree && price <= 0) return shopError(item.name, 0, '该种子商品尚未设置价格');
  const cropId = Math.trunc(Number(item.seed_crop_id || 0));
  if (!(cropId > 0)) return shopError(item.name, 0, '该种子商品尚未配置对应的作物');

  const [balance, limitLeft] = await Promise.all([
    getBalance(env.DB, guildId, userId),
    farmShopUserLimitCapacity(env, guildId, userId, item),
  ]);
  const stockLeft = farmShopStockCapacity(item);
  const affordable = quote.techFree ? Infinity : Math.floor(balance / price);
  const maxBuy = Math.max(0, Math.min(affordable, stockLeft, limitLeft));
  if (quote.techFree && query.mode === 'all' && !Number.isFinite(maxBuy)) return shopError(item.name, 0, '免费商品未设库存或限购，请填写具体数量');
  const quantity = query.mode === 'all' ? (quote.techFree ? Math.min(maxBuy, FARM_SHOP_BULK_MAX_QUANTITY) : maxBuy) : Number(query.quantity) || 0;
  if (quantity <= 0) {
    if (limitLeft <= 0) return shopError(item.name, 0, '你已达该种子商品的每人限购上限');
    if (stockLeft <= 0) return shopError(item.name, 0, '该种子商品库存不足');
    return shopError(item.name, 0, `资历不足：该种子每粒需 ${price} 资历，你当前只有 ${balance}。`);
  }
  if (quantity > maxBuy) {
    const reasons: string[] = [];
    if (quantity > affordable) reasons.push(`资历只够买 ${affordable} 粒`);
    if (quantity > stockLeft) reasons.push(`库存只剩 ${stockLeft} 粒`);
    if (quantity > limitLeft) reasons.push(`限购最多还能买 ${limitLeft} 粒`);
    return shopError(item.name, quantity, `无法购买 ${quantity} 粒${item.name}：${reasons.join('，')}。本次未扣任何资历，请输入不超过 ${maxBuy} 的数量或 all。`);
  }

  const totalCost = price * quantity;
  const opKey = `farm-shop:${crypto.randomUUID()}`;
  const limitGuard = buildFarmShopLimitClaimGuard(item, guildId, userId, quantity);
  const stmts: D1PreparedStatement[] = [
    env.DB.prepare('INSERT OR IGNORE INTO seniority_accounts (guild_id, user_id, balance, total_earned) VALUES (?, ?, 0, 0)').bind(guildId, userId),
  ];
  const claimIndex = stmts.length;
  stmts.push(env.DB.prepare(
    "INSERT INTO seniority_redemptions (guild_id, user_id, item_id, cost, status, quantity, operation_key) "
    + "SELECT ?, ?, ?, ?, 'PROCESSING', ?, ? WHERE "
    + "EXISTS (SELECT 1 FROM seniority_accounts WHERE guild_id = ? AND user_id = ? AND balance >= ?) "
    + "AND EXISTS (SELECT 1 FROM seniority_shop_items WHERE id = ? AND guild_id = ? AND shop_key = 'farm' AND enabled = 1 AND farm_config_version = ? AND (stock IS NULL) = ? AND (stock IS NULL OR stock >= ?)) "
    + `AND ${limitGuard.sql}`,
  ).bind(
    guildId, userId, item.id, totalCost, quantity, opKey,
    guildId, userId, totalCost,
    item.id, guildId, item.farm_config_version ?? 0, item.stock == null ? 1 : 0, quantity,
    ...limitGuard.bindings,
  ));
  stmts.push(env.DB.prepare("UPDATE seniority_accounts SET balance = balance - ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND balance >= ? AND changes() = 1").bind(totalCost, guildId, userId, totalCost));
  if (item.stock != null) {
    stmts.push(env.DB.prepare("UPDATE seniority_shop_items SET stock = stock - ? WHERE id = ? AND guild_id = ? AND shop_key = 'farm' AND stock IS NOT NULL AND stock >= ? AND changes() = 1").bind(quantity, item.id, guildId, quantity));
  }
  stmts.push(
    env.DB.prepare("INSERT INTO farm_seeds (guild_id, user_id, crop_id, quantity, updated_at) SELECT ?, ?, ?, ?, datetime('now') WHERE changes() = 1 ON CONFLICT(guild_id, user_id, crop_id) DO UPDATE SET quantity = farm_seeds.quantity + excluded.quantity, updated_at = datetime('now')").bind(guildId, userId, cropId, quantity),
    env.DB.prepare("UPDATE seniority_redemptions SET status = 'DONE' WHERE operation_key = ? AND status = 'PROCESSING' AND changes() = 1").bind(opKey),
    env.DB.prepare("INSERT INTO seniority_ledger (guild_id, user_id, delta, balance_after, reason, ref_type, ref_id) SELECT ?, ?, ?, balance, ?, 'FARM_SHOP', ? FROM seniority_accounts WHERE guild_id = ? AND user_id = ? AND changes() = 1").bind(guildId, userId, -totalCost, (style === 'single' ? `购买种子「${item.name}」` : `购买种子「${item.name}」×${quantity}`).slice(0, 60), String(item.id), guildId, userId),
  );
  let results: D1Result[];
  try {
    results = await env.DB.batch(stmts);
  } catch (error) {
    console.error('[farmshop] atomic seed purchase error:', error);
    return shopError(item.name, quantity, `购买「${item.name}」×${quantity}失败，本次未扣任何资源，请稍后重试`);
  }
  if (farmD1Changes(results[claimIndex]) < 1) {
    const now = await getBalance(env.DB, guildId, userId);
    return shopError(item.name, quantity, `资历、库存或限购状态已变化，${quantity} 粒需 ${totalCost} 资历，你当前只有 ${now}。本次未购买。`);
  }

  const message = compactMessage('购买', item.name, quantity, totalCost) + (quote.techFree ? '（免费）' : '');
  return { ok: true, quantity, message, announce: item.announce ? message : null };
}

/** 食材订单：与种子同样的余额/库存/限购原子结算，买到后进入独立「食材背包」。 */
async function buyFoodOrder(
  env: Env,
  guildId: string,
  userId: string,
  item: ShopItem,
  quote: FarmShopPriceQuote,
  query: FarmShopOrderQuery,
  style: CheckoutStyle,
): Promise<FarmShopOrderResult> {
  const price = quote.price;
  if (!quote.techFree && price <= 0) return shopError(item.name, 0, '该食材商品尚未设置价格');
  const [balance, limitLeft] = await Promise.all([
    getBalance(env.DB, guildId, userId),
    farmShopUserLimitCapacity(env, guildId, userId, item),
  ]);
  const stockLeft = farmShopStockCapacity(item);
  const affordable = quote.techFree ? Infinity : Math.floor(balance / price);
  const maxBuy = Math.max(0, Math.min(affordable, stockLeft, limitLeft));
  if (quote.techFree && query.mode === 'all' && !Number.isFinite(maxBuy)) return shopError(item.name, 0, '免费商品未设库存或限购，请填写具体数量');
  const quantity = query.mode === 'all' ? (quote.techFree ? Math.min(maxBuy, FARM_SHOP_BULK_MAX_QUANTITY) : maxBuy) : Number(query.quantity) || 0;
  if (quantity <= 0) {
    if (limitLeft <= 0) return shopError(item.name, 0, '你已达该食材商品的每人限购上限');
    if (stockLeft <= 0) return shopError(item.name, 0, '该食材商品库存不足');
    return shopError(item.name, 0, `资历不足：该食材每个需 ${price} 资历，你当前只有 ${balance}。`);
  }
  if (quantity > maxBuy) {
    const reasons: string[] = [];
    if (quantity > affordable) reasons.push(`资历只够买 ${affordable} 个`);
    if (quantity > stockLeft) reasons.push(`库存只剩 ${stockLeft} 个`);
    if (quantity > limitLeft) reasons.push(`限购最多还能买 ${limitLeft} 个`);
    return shopError(item.name, quantity, `无法购买 ${quantity} 个${item.name}：${reasons.join('，')}。本次未扣任何资历，请输入不超过 ${maxBuy} 的数量或 all。`);
  }
  const totalCost = price * quantity;
  const opKey = `farm-shop:${crypto.randomUUID()}`;
  const limitGuard = buildFarmShopLimitClaimGuard(item, guildId, userId, quantity);
  const stmts: D1PreparedStatement[] = [
    env.DB.prepare('INSERT OR IGNORE INTO seniority_accounts (guild_id, user_id, balance, total_earned) VALUES (?, ?, 0, 0)').bind(guildId, userId),
  ];
  const claimIndex = stmts.length;
  stmts.push(env.DB.prepare(
    "INSERT INTO seniority_redemptions (guild_id, user_id, item_id, cost, status, quantity, operation_key) "
    + "SELECT ?, ?, ?, ?, 'PROCESSING', ?, ? WHERE "
    + "EXISTS (SELECT 1 FROM seniority_accounts WHERE guild_id = ? AND user_id = ? AND balance >= ?) "
    + "AND EXISTS (SELECT 1 FROM seniority_shop_items WHERE id = ? AND guild_id = ? AND shop_key = 'farm' AND item_type = 'FARM_FOOD' AND enabled = 1 AND farm_config_version = ? AND (stock IS NULL) = ? AND (stock IS NULL OR stock >= ?)) "
    + `AND ${limitGuard.sql}`,
  ).bind(
    guildId, userId, item.id, totalCost, quantity, opKey,
    guildId, userId, totalCost,
    item.id, guildId, item.farm_config_version ?? 0, item.stock == null ? 1 : 0, quantity,
    ...limitGuard.bindings,
  ));
  stmts.push(env.DB.prepare("UPDATE seniority_accounts SET balance = balance - ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND balance >= ? AND changes() = 1").bind(totalCost, guildId, userId, totalCost));
  if (item.stock != null) {
    stmts.push(env.DB.prepare("UPDATE seniority_shop_items SET stock = stock - ? WHERE id = ? AND guild_id = ? AND shop_key = 'farm' AND stock IS NOT NULL AND stock >= ? AND changes() = 1").bind(quantity, item.id, guildId, quantity));
  }
  stmts.push(
    env.DB.prepare("INSERT INTO farm_food_inventory (guild_id, user_id, item_id, quality, quantity, updated_at) SELECT ?, ?, ?, 'normal', ?, datetime('now') WHERE changes() = 1 ON CONFLICT(guild_id, user_id, item_id, quality) DO UPDATE SET quantity = farm_food_inventory.quantity + excluded.quantity, updated_at = datetime('now')").bind(guildId, userId, item.id, quantity),
    env.DB.prepare("UPDATE seniority_redemptions SET status = 'DONE' WHERE operation_key = ? AND status = 'PROCESSING' AND changes() = 1").bind(opKey),
    env.DB.prepare("INSERT INTO seniority_ledger (guild_id, user_id, delta, balance_after, reason, ref_type, ref_id) SELECT ?, ?, ?, balance, ?, 'FARM_SHOP', ? FROM seniority_accounts WHERE guild_id = ? AND user_id = ? AND changes() = 1").bind(guildId, userId, -totalCost, (style === 'single' ? `购买食材「${item.name}」` : `购买食材「${item.name}」×${quantity}`).slice(0, 60), String(item.id), guildId, userId),
  );
  let results: D1Result[];
  try {
    results = await env.DB.batch(stmts);
  } catch (error) {
    console.error('[farmshop] atomic food purchase error:', error);
    return shopError(item.name, quantity, `购买「${item.name}」×${quantity}失败，本次未扣任何资源，请稍后重试`);
  }
  if (farmD1Changes(results[claimIndex]) < 1) {
    const now = await getBalance(env.DB, guildId, userId);
    return shopError(item.name, quantity, `资历、库存或限购状态已变化，${quantity} 个需 ${totalCost} 资历，你当前只有 ${now}。本次未购买。`);
  }
  const message = compactMessage('购买', item.name, quantity, totalCost) + (quote.techFree ? '（免费）' : '');
  return { ok: true, quantity, message, announce: item.announce ? message : null };
}

/** 农具订单：肥料允许任意整数数量并可从鸡屎/资历组合支付；一次性工具只允许数量 1。 */
async function buyToolOrder(
  env: Env,
  guildId: string,
  userId: string,
  item: ShopItem,

  quote: FarmShopPriceQuote,
  query: FarmShopOrderQuery,
  style: CheckoutStyle,
): Promise<FarmShopOrderResult> {
  const price = quote.price;
  const jishiPrice = quote.jishiPrice;
  if (!quote.techFree && price <= 0 && jishiPrice <= 0) return shopError(item.name, 0, '该农具商品尚未设置价格');
  const kind = normalizeFarmToolKind(item.tool_kind);
  if (!isSupportedFarmToolKind(kind)) return shopError(item.name, 0, '该农具种类尚未开放');
  const isFertilizer = kind === 'FERTILIZER';
  if (style === 'bulk' && !isFertilizer) return shopError(item.name, 0, '该商品不支持批量购买，请直接点击一次购买');
  if (query.mode === 'exact' && Number(query.quantity) !== 1 && !isFertilizer) {
    return shopError(item.name, 0, '该商品不支持多件购买，请直接点击一次购买');
  }
  const growthMinutes = Math.max(0, Math.trunc(Number(item.tool_growth_minutes) || 0));
  const yieldPct = Math.trunc(Number(item.tool_yield_pct) || 0);
  if (isFertilizer && growthMinutes <= 0 && yieldPct === 0) return shopError(item.name, 0, '该肥料尚未配置效果');

  const [balance, jishiHave, limitLeft] = await Promise.all([
    getBalance(env.DB, guildId, userId),
    jishiPrice > 0 ? getChickenShit(env, guildId, userId) : Promise.resolve(0),
    farmShopUserLimitCapacity(env, guildId, userId, item),
  ]);
  const stockLeft = farmShopStockCapacity(item);
  const jishiUnits = jishiPrice > 0 ? Math.max(0, Math.floor((jishiHave + 1e-9) / jishiPrice)) : 0;
  const cashUnits = price > 0 ? Math.floor(balance / price) : 0;
  const resourceUnits = quote.techFree ? Infinity : jishiUnits + cashUnits;
  const maxBuy = Math.max(0, Math.min(stockLeft, limitLeft, resourceUnits));
  if (quote.techFree && query.mode === 'all' && !Number.isFinite(maxBuy)) return shopError(item.name, 0, '免费商品未设库存或限购，请填写具体数量');
  const quantity = query.mode === 'all' ? (quote.techFree ? Math.min(maxBuy, FARM_SHOP_BULK_MAX_QUANTITY) : maxBuy) : Number(query.quantity) || 0;
  if (quantity <= 0) {
    if (limitLeft <= 0) return shopError(item.name, 0, `你已达该商品的每人限购上限（${item.per_user_limit ?? 1}）`);
    if (stockLeft <= 0) return shopError(item.name, 0, '该商品库存不足');
    if (price <= 0 && jishiPrice > 0) return shopError(item.name, 0, `鸡屎不足：该农具需 ${formatJin(jishiPrice)} 斤鸡屎，你当前 ${formatJin(jishiHave)} 斤。`);
    return shopError(item.name, 0, `资历不足：该农具需 ${price} 资历，你当前只有 ${balance}${jishiPrice > 0 ? `（或用 ${formatJin(jishiPrice)} 斤鸡屎，你当前 ${formatJin(jishiHave)} 斤）` : ''}。`);
  }
  if (quantity > maxBuy || (query.mode === 'exact' && quantity > 1 && !isFertilizer)) {
    const reasons: string[] = [];
    if (quantity > resourceUnits) reasons.push(`资历/鸡屎合计只够买 ${resourceUnits} 个`);
    if (quantity > stockLeft) reasons.push(`库存只剩 ${stockLeft} 个`);
    if (quantity > limitLeft) reasons.push(`限购最多还能买 ${limitLeft} 个`);
    return shopError(item.name, quantity, `无法购买 ${quantity} 个${item.name}：${reasons.join('，')}。本次未扣任何资源，请输入不超过 ${maxBuy} 的数量或 all。`);
  }

  const poopUnits = Math.min(quantity, jishiUnits);
  const cashUnitsNeeded = quantity - poopUnits;
  const poopCost = Math.round(poopUnits * jishiPrice * 10000) / 10000;
  const cashCost = cashUnitsNeeded * price;

  const opKey = `farm-shop:${crypto.randomUUID()}`;
  const stmts: D1PreparedStatement[] = [
    env.DB.prepare('INSERT OR IGNORE INTO seniority_accounts (guild_id, user_id, balance, total_earned) VALUES (?, ?, 0, 0)').bind(guildId, userId),
  ];
  if (poopUnits > 0) {
    stmts.push(env.DB.prepare("INSERT OR IGNORE INTO chicken_shit (guild_id, user_id, amount, updated_at) VALUES (?, ?, 0, datetime('now'))").bind(guildId, userId));
  }
  const guardParts = ["EXISTS (SELECT 1 FROM seniority_shop_items WHERE id = ? AND guild_id = ? AND shop_key = 'farm' AND enabled = 1 AND farm_config_version = ? AND (stock IS NULL) = ? AND (stock IS NULL OR stock >= ?))"];
  const guardBinds: Array<string | number> = [item.id, guildId, item.farm_config_version ?? 0, item.stock == null ? 1 : 0, quantity];
  if (poopUnits > 0) {
    guardParts.push('EXISTS (SELECT 1 FROM chicken_shit WHERE guild_id = ? AND user_id = ? AND amount + 1e-9 >= ?)');
    guardBinds.push(guildId, userId, poopCost);
  }
  if (cashCost > 0) {
    guardParts.push('EXISTS (SELECT 1 FROM seniority_accounts WHERE guild_id = ? AND user_id = ? AND balance >= ?)');
    guardBinds.push(guildId, userId, cashCost);
  }
  if (isLifetimeOneFarmToolKind(kind)) {
    guardParts.push('NOT EXISTS (SELECT 1 FROM farm_tool_inventory WHERE guild_id = ? AND user_id = ? AND item_id = ? AND quantity > 0)');
    guardBinds.push(guildId, userId, item.id);
  }
  const limitGuard = buildFarmShopLimitClaimGuard(item, guildId, userId, quantity);
  guardParts.push(limitGuard.sql);
  guardBinds.push(...limitGuard.bindings);
  const claimIndex = stmts.length;
  stmts.push(env.DB.prepare(
    `INSERT INTO seniority_redemptions (guild_id, user_id, item_id, cost, status, quantity, operation_key) SELECT ?, ?, ?, ?, 'PROCESSING', ?, ? WHERE ${guardParts.join(' AND ')}`,
  ).bind(guildId, userId, item.id, cashCost, quantity, opKey, ...guardBinds));
  if (poopUnits > 0) {
    stmts.push(env.DB.prepare("UPDATE chicken_shit SET amount = amount - ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND amount + 1e-9 >= ? AND changes() = 1").bind(poopCost, guildId, userId, poopCost));
  }
  if (cashCost > 0) {
    stmts.push(env.DB.prepare("UPDATE seniority_accounts SET balance = balance - ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND balance >= ? AND changes() = 1").bind(cashCost, guildId, userId, cashCost));
  }
  if (item.stock != null) {
    stmts.push(env.DB.prepare("UPDATE seniority_shop_items SET stock = stock - ? WHERE id = ? AND guild_id = ? AND shop_key = 'farm' AND stock IS NOT NULL AND stock >= ? AND changes() = 1").bind(quantity, item.id, guildId, quantity));
  }
  stmts.push(
    env.DB.prepare("INSERT INTO farm_tool_inventory (guild_id, user_id, item_id, quantity, updated_at) SELECT ?, ?, ?, ?, datetime('now') WHERE changes() = 1 ON CONFLICT(guild_id, user_id, item_id) DO UPDATE SET quantity = farm_tool_inventory.quantity + excluded.quantity, updated_at = datetime('now')").bind(guildId, userId, item.id, quantity),
    env.DB.prepare("UPDATE seniority_redemptions SET status = 'DONE' WHERE operation_key = ? AND status = 'PROCESSING' AND changes() = 1").bind(opKey),
  );
  if (poopUnits > 0) {
    const reason = style === 'single' ? `购买农具「${item.name}」` : `批量购买${item.name} ×${quantity}`;
    stmts.push(env.DB.prepare("INSERT INTO chicken_shit_ledger (guild_id, user_id, delta, balance_after, reason) SELECT ?, ?, ?, amount, ? FROM chicken_shit WHERE guild_id = ? AND user_id = ? AND changes() = 1").bind(guildId, userId, -poopCost, reason.slice(0, 60), guildId, userId));
  }
  if (cashCost > 0) {
    const reason = style === 'single' ? `购买农具「${item.name}」` : `购买农具「${item.name}」×${quantity}（${cashUnitsNeeded} 个）`;
    stmts.push(env.DB.prepare("INSERT INTO seniority_ledger (guild_id, user_id, delta, balance_after, reason, ref_type, ref_id) SELECT ?, ?, ?, balance, ?, 'FARM_SHOP', ? FROM seniority_accounts WHERE guild_id = ? AND user_id = ? AND changes() = 1").bind(guildId, userId, -cashCost, reason.slice(0, 60), String(item.id), guildId, userId));
  }
  let results: D1Result[];
  try {
    results = await env.DB.batch(stmts);
  } catch (error) {
    console.error('[farmshop] atomic tool purchase error:', error);
    return shopError(item.name, quantity, `购买「${item.name}」×${quantity}失败，本次未扣任何资源，请稍后重试`);
  }
  if (farmD1Changes(results[claimIndex]) < 1) {
    if (isLifetimeOneFarmToolKind(kind)) {
      const held = await env.DB.prepare('SELECT quantity FROM farm_tool_inventory WHERE guild_id = ? AND user_id = ? AND item_id = ?').bind(guildId, userId, item.id).first<{ quantity: number }>();
      if (Number(held?.quantity || 0) > 0) return shopError(item.name, quantity, `你已达该商品每人限购上限（${item.per_user_limit ?? 1}）（终身），本次未扣任何资源`);
    }
    const now = await getBalance(env.DB, guildId, userId);
    return shopError(item.name, quantity, `资历、鸡屎、库存或限购状态已变化，本次未购买、未扣任何资源。当前资历：${now}`);
  }

  const message = compactMessage('购买', item.name, quantity, cashCost) + (quote.techFree ? '（免费）' : '');
  return { ok: true, quantity, message, announce: item.announce ? message : null };
}

/** 回收订单：固定作物先占用，再对剩余库存做最大流分配，支持混合需求与任意完整订单数。 */
async function buyRecycleOrder(
  env: Env,
  guildId: string,
  userId: string,
  item: ShopItem,
  query: FarmShopOrderQuery,
  style: CheckoutStyle,
  taxRetries = 1,
): Promise<FarmShopOrderResult> {
  const [costs, crops, inventoryRows, limitLeft, exhibitInventory, productionInventory] = await Promise.all([
    getFarmShopCosts(env.DB, guildId, item.id),
    listFarmCrops(env.DB, guildId),
    listFarmInventory(env.DB, guildId, userId),
    farmShopUserLimitCapacity(env, guildId, userId, item),
    loadRecyclableExhibitInventory(env.DB, guildId, userId),
    loadFarmWorkshopProductionInventory(env.DB, guildId, userId),
  ]);
  if (!costs.length) return shopError(item.name, 0, '该商品还没配置消耗的粮食属性');
  const rewardPerOrder = Math.max(0, Math.trunc(Number(item.reward_seniority) || 0));
  if (rewardPerOrder <= 0 && !item.role_id) return shopError(item.name, 0, '商品未配置奖励，请联系管理员');
  const normalized = normalizeRecycleRule(costs);
  if (!normalized.ok) return shopError(item.name, 0, normalized.message);
  // 生产制品回收税种边界：仅整单所有正数需求都是生产制品时归增值税，并完全不计农税；
  // 含作物/属性/展品的混合订单仍整笔归农税。历史成交不因后续配置修改而重算。
  const pureProductionGoodsRecycle = normalized.rule.productNeed.size > 0
    && normalized.rule.fixedNeed.size === 0
    && normalized.rule.attrNeed.size === 0
    && normalized.rule.exhibitNeed.size === 0;
  const inventory = new Map<number, number>();
  for (const row of inventoryRows) inventory.set(Number(row.crop_id), Math.max(0, Number(row.quantity) || 0));
  const stockLeft = farmShopStockCapacity(item);
  const capacity = Math.min(stockLeft, limitLeft);
  const maxByInventory = maxRecycleOrders(crops, inventory, normalized.rule, exhibitInventory, productionInventory.byProduct);
  const quantity = query.mode === 'all' ? Math.max(0, Math.min(capacity, maxByInventory)) : Number(query.quantity) || 0;
  const lockMessage = limitLeft <= 0 ? '已达该商品的每人限购上限' : stockLeft <= 0 ? '该商品库存不足' : `库存或限购最多还能完成 ${capacity} 单`;
  if (query.mode === 'exact' && quantity > capacity) {
    return shopError(item.name, quantity, `${lockMessage}，无法完成 ${quantity} 单；本次未扣任何果实。`);
  }
  if (quantity <= 0 || quantity > maxByInventory) {
    const failed = planRecycleOrders(crops, inventory, normalized.rule, quantity > 0 ? quantity : 1, exhibitInventory, productionInventory.byProduct);
    const prefix = query.mode === 'all' ? `当前最多只能完成 ${Math.max(0, Math.min(capacity, maxByInventory))} 单。` : '';
    return shopError(item.name, quantity, `${failed.ok ? `粮食不足，无法完成 ${quantity || 1} 单` : failed.message}${prefix ? ` ${prefix}` : ''}`);
  }
  const plan = planRecycleOrders(crops, inventory, normalized.rule, quantity, exhibitInventory, productionInventory.byProduct);
  if (!plan.ok) return shopError(item.name, quantity, plan.message);
  const productionDeductions = allocateFarmWorkshopProductionDeductions(plan.productRows, productionInventory);
  if (!productionDeductions.ok) return shopError(item.name, quantity, productionDeductions.message);

  const opKey = `farm-shop:${crypto.randomUUID()}`;
  const stmts: D1PreparedStatement[] = [];
  if (rewardPerOrder > 0) {
    stmts.push(env.DB.prepare('INSERT OR IGNORE INTO seniority_accounts (guild_id, user_id, balance, total_earned) VALUES (?, ?, 0, 0)').bind(guildId, userId));
  }
  const guardParts = ["EXISTS (SELECT 1 FROM seniority_shop_items WHERE id = ? AND guild_id = ? AND shop_key = 'farm' AND enabled = 1 AND item_type = 'FARM_RECYCLE' AND farm_config_version = ? AND (stock IS NULL) = ? AND (stock IS NULL OR stock >= ?))"];
  const guardBinds: Array<string | number> = [item.id, guildId, item.farm_config_version ?? 0, item.stock == null ? 1 : 0, quantity];
  for (const row of plan.rows) {
    guardParts.push('EXISTS (SELECT 1 FROM farm_inventory WHERE guild_id = ? AND user_id = ? AND crop_id = ? AND quantity >= ?)');
    guardBinds.push(guildId, userId, row.crop_id, row.quantity);
  }
  const exhibitUpdates: Array<{ storage: ReturnType<typeof resolveRecyclableExhibitStorage>; quantity: number }> = [];
  for (const row of plan.exhibitRows) {
    const storage = resolveRecyclableExhibitStorage(row.exhibit_key);
    if (!storage) return shopError(item.name, quantity, '该商品的展品回收需求已失效，请联系管理员');
    guardParts.push(`EXISTS (SELECT 1 FROM ${storage.table} WHERE guild_id = ? AND user_id = ? AND statue_key = ? AND quantity >= ?)`);
    guardBinds.push(guildId, userId, storage.statueKey, row.quantity);
    exhibitUpdates.push({ storage, quantity: row.quantity });
  }
  for (const row of productionDeductions.propUpdates) {
    guardParts.push('EXISTS (SELECT 1 FROM prop_inventory WHERE guild_id = ? AND user_id = ? AND prop_id = ? AND quantity >= ?)');
    guardBinds.push(guildId, userId, row.propId, row.quantity);
  }
  for (const row of productionDeductions.workshopUpdates) {
    guardParts.push('EXISTS (SELECT 1 FROM farm_workshop_inventory WHERE guild_id = ? AND user_id = ? AND product_key = ? AND quantity >= ?)');
    guardBinds.push(guildId, userId, row.productKey, row.quantity);
  }
  const limitGuard = buildFarmShopLimitClaimGuard(item, guildId, userId, quantity);
  guardParts.push(limitGuard.sql);
  guardBinds.push(...limitGuard.bindings);
  const totalReward = rewardPerOrder * quantity;
  let taxQuote: Awaited<ReturnType<typeof prepareFarmRecycleTax>> | undefined;
  let taxKind: 'farm' | 'vat' | null = null;
  const roleId = String(item.role_id || '');
  const perOrderMinutes = Math.max(0, Number(item.duration_minutes) || 0);
  if (totalReward > 0) {
    taxKind = pureProductionGoodsRecycle ? 'vat' : 'farm';
    try {
      taxQuote = taxKind === 'vat'
        ? await prepareProductionVatSettlement(env.DB, guildId, userId, totalReward)
        : await prepareFarmRecycleTax(env.DB, guildId, userId, totalReward);
    } catch (error) {
      console.error(`[farmshop] recycle ${taxKind} tax read failed`, error);
      return shopError(item.name, quantity, `${taxKind === 'vat' ? '生产制品增值税' : '农税'}暂时无法核验，回收未成交`);
    }
    guardParts.push(taxQuote.guard);
    guardBinds.push(...taxQuote.bindings);
  } else {
    if (perOrderMinutes === 0 && quantity !== 1) return shopError(item.name, quantity, '永久身份组只能兑换一份');
    const permanent = await env.DB.prepare("SELECT 1 AS owned FROM seniority_wardrobe WHERE guild_id=? AND user_id=? AND role_id=? AND status IN ('OWNED','EQUIPPED') AND expires_at IS NULL")
      .bind(guildId,userId,roleId).first();
    if (permanent) return shopError(item.name, quantity, '你已经永久拥有该身份组，本次未扣材料');
    guardParts.push("NOT EXISTS (SELECT 1 FROM seniority_wardrobe WHERE guild_id = ? AND user_id = ? AND role_id = ? AND status IN ('OWNED','EQUIPPED') AND expires_at IS NULL)");
    guardBinds.push(guildId, userId, roleId);
  }
  const claimIndex = stmts.length;
  stmts.push(env.DB.prepare(`INSERT INTO seniority_redemptions (guild_id, user_id, item_id, cost, status, quantity, operation_key) SELECT ?, ?, ?, 0, 'PROCESSING', ?, ? WHERE ${guardParts.join(' AND ')}`)
    .bind(guildId, userId, item.id, quantity, opKey, ...guardBinds));
  if (item.stock != null) {
    stmts.push(env.DB.prepare("UPDATE seniority_shop_items SET stock = stock - ? WHERE id = ? AND guild_id = ? AND shop_key = 'farm' AND stock IS NOT NULL AND stock >= ? AND changes() = 1").bind(quantity, item.id, guildId, quantity));
  }
  for (const row of plan.rows) {
    stmts.push(env.DB.prepare("UPDATE farm_inventory SET quantity = quantity - ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND crop_id = ? AND quantity >= ? AND changes() = 1").bind(row.quantity, guildId, userId, row.crop_id, row.quantity));
  }
  for (const row of exhibitUpdates) {
    const storage = row.storage!;
    stmts.push(env.DB.prepare(`UPDATE ${storage.table} SET quantity = quantity - ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND statue_key = ? AND quantity >= ? AND changes() = 1`).bind(row.quantity, guildId, userId, storage.statueKey, row.quantity));
  }
  for (const row of productionDeductions.propUpdates) {
    stmts.push(env.DB.prepare("UPDATE prop_inventory SET quantity = quantity - ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND prop_id = ? AND quantity >= ? AND changes() = 1").bind(row.quantity, guildId, userId, row.propId, row.quantity));
  }
  for (const row of productionDeductions.workshopUpdates) {
    stmts.push(env.DB.prepare("UPDATE farm_workshop_inventory SET quantity = quantity - ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND product_key = ? AND quantity >= ? AND changes() = 1").bind(row.quantity, guildId, userId, row.productKey, row.quantity));
  }

  if (taxQuote) {
    const netReward = taxQuote.net;
    const taxIncomeTable = taxKind === 'vat' ? 'farm_vat_income' : 'farm_tax_income';
    stmts.push(
      env.DB.prepare("UPDATE seniority_accounts SET balance = balance + ?, total_earned = total_earned + ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND changes() = 1").bind(netReward, netReward, guildId, userId),
      env.DB.prepare(`INSERT INTO ${taxIncomeTable} (guild_id, user_id, operation_key, gross_income, tax, net_income, rate) SELECT ?, ?, ?, ?, ?, ?, ? WHERE changes() = 1`).bind(guildId, userId, opKey, totalReward, taxQuote.tax, netReward, taxQuote.rate),
      env.DB.prepare("UPDATE seniority_redemptions SET status = 'DONE' WHERE operation_key = ? AND status = 'PROCESSING' AND changes() = 1").bind(opKey),
      env.DB.prepare("INSERT INTO seniority_ledger (guild_id, user_id, delta, balance_after, reason, ref_type, ref_id) SELECT ?, ?, ?, balance, ?, 'FARM_RECYCLE', ? FROM seniority_accounts WHERE guild_id = ? AND user_id = ? AND changes() = 1").bind(guildId, userId, netReward, (style === 'single' ? `粮食回收：${item.name}` : `粮食回收：${item.name}×${quantity}单`).slice(0, 60), String(item.id), guildId, userId),
    );
    try {
      const results = await env.DB.batch(stmts);
      if (farmD1Changes(results[claimIndex]) < 1) {
        if (taxRetries > 0) {
          const latest = taxKind === 'vat'
            ? await prepareProductionVatSettlement(env.DB, guildId, userId, totalReward)
            : await prepareFarmRecycleTax(env.DB, guildId, userId, totalReward);
          const [, priorConfig, , , priorDay, priorWeek] = taxQuote.bindings;
          const [, newConfig, , , newDay, newWeek] = latest.bindings;
          if (priorConfig === newConfig && (priorDay !== newDay || priorWeek !== newWeek)) {
            return buyRecycleOrder(env, guildId, userId, item, { mode: 'exact', quantity }, style, taxRetries - 1);
          }
        }
        return shopError(item.name, quantity, '库存、限购、税额或商品状态已变化，本次未成交，请刷新后重试。');
      }
    } catch (error) {
      console.error('[farmshop] atomic recycle reward error:', error);
      return shopError(item.name, quantity, `回收「${item.name}」失败，本次未扣除任何作物、展品或生产制品，请稍后重试`);
    }
    const message = compactMessage('回收', item.name, quantity);
    return { ok: true, quantity, announce: item.announce ? message : null, message };
  }

  const totalMinutes = perOrderMinutes * quantity;
  // 在事务内取最新权益，续期从当前到期时间或当前时刻（取较晚）起算。
  // 更新既有权益和创建新权益都以本单的 PROCESSING 记录为条件。
  stmts.push(env.DB.prepare(`UPDATE seniority_wardrobe
    SET expires_at = CASE WHEN ? > 0 THEN datetime(MAX(COALESCE(expires_at, datetime('now')),datetime('now')), '+' || ? || ' minutes') ELSE NULL END,
      duration_minutes = CASE WHEN ? > 0 THEN COALESCE(duration_minutes,0) + ? ELSE NULL END,
      item_name = ?, updated_at = datetime('now')
    WHERE id = (SELECT id FROM seniority_wardrobe WHERE guild_id = ? AND user_id = ? AND role_id = ?
      AND status IN ('OWNED','EQUIPPED') ORDER BY id DESC LIMIT 1)
      AND EXISTS (SELECT 1 FROM seniority_redemptions WHERE operation_key = ? AND status = 'PROCESSING')`)
    .bind(totalMinutes, totalMinutes, totalMinutes, totalMinutes, item.name, guildId, userId, roleId, opKey));
  stmts.push(env.DB.prepare(`INSERT INTO seniority_wardrobe (guild_id,user_id,role_id,item_name,source,duration_minutes,expires_at,status)
    SELECT ?,?,?,?,'FARM_RECYCLE',NULLIF(?,0),CASE WHEN ? > 0 THEN datetime('now', '+' || ? || ' minutes') END,'OWNED'
    WHERE changes() = 0 AND EXISTS (SELECT 1 FROM seniority_redemptions WHERE operation_key = ? AND status = 'PROCESSING')`)
    .bind(guildId, userId, roleId, item.name, totalMinutes, totalMinutes, totalMinutes, opKey));
  stmts.push(env.DB.prepare("UPDATE seniority_redemptions SET status = 'DONE' WHERE operation_key = ? AND status = 'PROCESSING'").bind(opKey));
  try {
    const results = await env.DB.batch(stmts);
    if (farmD1Changes(results[claimIndex]) < 1) return shopError(item.name, quantity, '库存、限购或回收材料状态已变化，本次未扣除任何作物、展品或生产制品，请刷新后重试。');
  } catch (error) {
    console.error('[farmshop] atomic recycle wardrobe error:', error);
    return shopError(item.name, quantity, `兑换「${item.name}」失败，本次未扣除任何作物、展品或生产制品，请稍后重试`);
  }
  const message = compactMessage('回收', item.name, quantity);
  return {
    ok: true,
    quantity,
    announce: item.announce ? message : null,
    message,
    wardrobeRole: item.role_id || null,
  };
}

async function executeFarmShopOrder(
  env: Env,
  guildId: string,
  userId: string,
  itemId: number,
  query: FarmShopOrderQuery,
  style: CheckoutStyle,
): Promise<FarmShopOrderResult> {
  // 红土地每日发放与折扣/专属校验共用同一份玩家读取，避免每单重复查询 farm_players。
  const player = await getFarmPlayer(env.DB, guildId, userId);
  await ensureDailyRedFertilizerGrant(env, guildId, userId, Date.now(), player).catch(() => null);
  const items = await listShopItems(env.DB, guildId, false, 'farm');
  const item = items.find((entry) => Number(entry.id) === Number(itemId));
  if (!item || !item.enabled) return { ok: false, message: '商品不存在或已下架' };
  if (item.item_type !== 'SEED' && item.item_type !== 'FARM_RECYCLE' && item.item_type !== 'FARM_TOOL' && item.item_type !== 'FARM_FOOD') {
    return { ok: false, message: '该商品类别未开放' };
  }
  if (isRedLandExclusiveFarmItem(item) && String(player?.land || '') !== 'red_land') {
    return { ok: false, message: FARM_RED_LAND_EXCLUSIVE_ERROR };
  }
  if (item.item_type === 'SEED') {
    const seedCrop = await getFarmCrop(env.DB, guildId, Number(item.seed_crop_id));
    if (seedCrop) {
      const totals = await getFarmTechTreeEffectTotals(env.DB, guildId, userId);
      if (isFarmOrnamentalSeedLocked(seedCrop.name, totals?.byCrop?.land_transform?.ornamentalSeedUnlockNames || [])) {
        return shopError(item.name, 0, `${getFarmOrnamentalSeedLockMessage()}后才可购买`);
      }
    }
  }

  if (item.item_type === 'FARM_RECYCLE') return buyRecycleOrder(env, guildId, userId, item, query, style);
  const land = player ? await getEffectiveFarmLand(env.DB, guildId, player.land) : null;
  let seedPricePct: number | null = null;
  let fertilizerPricePct: number | null = null;
  if (item.item_type === 'SEED') {
    const crop = await getFarmCrop(env.DB, guildId, Number(item.seed_crop_id));
    if (!crop) return shopError(item.name,0,'种子对应的作物不存在，请刷新后重试');
    const key = crop ? getFarmCropRegistryByName(crop.name)?.key || '' : '';
    if (key) {
      const totals = await getFarmTechTreeEffectTotals(env.DB, guildId, userId);
      seedPricePct = totals?.byCrop[key]?.seedPricePct ?? null;
    }
  } else if (item.item_type === 'FARM_TOOL' && String(item.tool_kind || '').toUpperCase() === 'FERTILIZER') {
    const totals = await getFarmTechTreeEffectTotals(env.DB, guildId, userId);
    fertilizerPricePct = totals?.byCrop.fertilizer?.fertilizerPricePct ?? null;
  }
  const quote = quoteFarmShopPrice(item, land, seedPricePct, fertilizerPricePct);
  if (item.item_type === 'FARM_TOOL') return buyToolOrder(env, guildId, userId, item, quote, query, style);
  if (item.item_type === 'FARM_FOOD') return buyFoodOrder(env, guildId, userId, item, quote, query, style);
  return buySeedOrder(env, guildId, userId, item, quote, query, style);
}

export async function purchaseFarmShopItem(
  env: Env,
  guildId: string,
  userId: string,
  itemId: number,
): Promise<FarmShopPurchaseResult> {
  return executeFarmShopOrder(env, guildId, userId, itemId, { mode: 'exact', quantity: 1 }, 'single');
}

export async function purchaseFarmShopBulk(
  env: Env,
  guildId: string,
  userId: string,
  itemId: number,
  rawQuantity: unknown,
): Promise<FarmShopOrderResult> {
  const parsed = parseFarmShopOrderQuery(rawQuantity);
  if (!parsed.ok || !parsed.query) return { ok: false, message: parsed.error || '数量格式不正确' };
  return executeFarmShopOrder(env, guildId, userId, itemId, parsed.query, 'bulk');
}
