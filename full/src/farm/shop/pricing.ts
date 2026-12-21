/** 供销社 · 报价、限购查询与原子限购条件。 */
import { getFarmLand, getFarmPlayer, type FarmLandDef } from '../foundation';
import type { Env } from '../../types';
import type { ShopItem } from '../../seniority';

export interface FarmShopCost {
  /** 属性货币：staple 主粮 / fruit 水果 / vegetable 蔬菜 / production_goods 生产制品（旧数据可能只有 crop_id）。 */
  currency: string;
  crop_id: number;
  /** 固定展品需求：金巨大化 key 或 gmax:<key>；旧作物/属性需求为空字符串。 */
  exhibit_key?: string;
  /** 固定作坊产物需求：具体产品 key；与 crop_id 类似不可互相替代。 */
  product_key?: string;
  quantity: number;
}

export interface FarmShopPriceQuote {
  originalPrice: number;
  price: number;
  originalJishiPrice: number;
  jishiPrice: number;
  discountPct: number;
  discounted: boolean;
  techFree: boolean;
}

/** 黄土地折扣只作用于资历/鸡屎标价的种子与农具，回收按原需求。 */
export function quoteFarmShopPrice(
  item: { item_type?: unknown; price?: unknown; jishi_price?: unknown; tool_kind?: unknown; red_land_discount_pct?: unknown },
  land: (Pick<FarmLandDef, 'shopDiscountPct'> & { key?: unknown }) | null | undefined,
  seedPricePct: number | null = null,
  fertilizerPricePct: number | null = null,
): FarmShopPriceQuote {
  const originalPrice = Math.max(0, Math.trunc(Number(item.price) || 0));
  const originalJishiPrice = Math.max(0, Number(item.jishi_price) || 0);
  const eligible = item.item_type === 'SEED' || item.item_type === 'FARM_TOOL';
  const rawPct = Number(land?.shopDiscountPct);
  const baseDiscountPct = eligible && Number.isFinite(rawPct)
    ? Math.max(0, Math.min(100, Math.trunc(rawPct)))
    : 0;
  // 种子专属红土地折扣：仅该商品在红土地生效，与全局土地折扣取较高（不叠加）。
  const redRawPct = Number(item.red_land_discount_pct);
  const redLandPct = eligible && String(land?.key || '') === 'red_land' && Number.isFinite(redRawPct)
    ? Math.max(0, Math.min(100, Math.trunc(redRawPct)))
    : 0;
  const discountPct = Math.max(baseDiscountPct, redLandPct);
  let price = originalPrice > 0 && discountPct > 0
    ? Math.max(0, Math.ceil(originalPrice * (100 - discountPct) / 100))
    : originalPrice;
  let jishiPrice = originalJishiPrice > 0 && discountPct > 0
    ? Math.max(0, Math.round(originalJishiPrice * (100 - discountPct) / 100 * 10000) / 10000)
    : originalJishiPrice;
  // 科技树「种子价格」：value 为原价应付百分比，土地折扣先算，再与科技折扣叠乘（资历价/鸡屎价都吃）。
  const isFertilizer = item.item_type === 'FARM_TOOL' && String(item.tool_kind || '').toUpperCase() === 'FERTILIZER';
  const rawTechPct = item.item_type === 'SEED' ? seedPricePct : isFertilizer ? fertilizerPricePct : null;
  const techPct = rawTechPct !== null && rawTechPct !== undefined && Number.isFinite(Number(rawTechPct))
    ? Math.max(0, Math.min(100, Number(rawTechPct)))
    : 100;
  if (techPct < 100) {
    if (price > 0) price = Math.max(0, Math.ceil(price * techPct / 100));
    if (jishiPrice > 0) jishiPrice = Math.round(jishiPrice * techPct / 100 * 10000) / 10000;
  }
  return {
    originalPrice,
    price,
    originalJishiPrice,
    jishiPrice,
    discountPct,
    techFree: techPct === 0 && (originalPrice > 0 || (isFertilizer && originalJishiPrice > 0)),
    discounted: (discountPct > 0 || techPct < 100) && (price !== originalPrice || jishiPrice !== originalJishiPrice),
  };
}

export async function quoteFarmShopItemForUser(
  env: Env,
  guildId: string,
  userId: string,
  item: { item_type?: unknown; price?: unknown; jishi_price?: unknown },
): Promise<FarmShopPriceQuote> {
  const player = await getFarmPlayer(env.DB, guildId, userId).catch(() => null);
  return quoteFarmShopPrice(item, player ? getFarmLand(player.land) : null);
}

export async function getFarmShopCosts(db: D1Database, guildId: string, itemId: number): Promise<FarmShopCost[]> {
  const result = await db
    .prepare('SELECT currency, crop_id, exhibit_key, product_key, quantity FROM farm_shop_costs WHERE guild_id = ? AND item_id = ? ORDER BY id ASC')
    .bind(guildId, itemId)
    .all<{ currency: string; crop_id: number; exhibit_key?: string; product_key?: string; quantity: number }>();
  return (result.results ?? []).map((cost) => ({
    currency: String(cost.currency || ''),
    crop_id: Number(cost.crop_id) || 0,
    exhibit_key: String(cost.exhibit_key || ''),
    product_key: String(cost.product_key || ''),
    quantity: Number(cost.quantity),
  }));
}

export async function listFarmShopCosts(db: D1Database, guildId: string): Promise<Map<number, FarmShopCost[]>> {
  const result = await db
    .prepare('SELECT item_id, currency, crop_id, exhibit_key, product_key, quantity FROM farm_shop_costs WHERE guild_id = ? ORDER BY id ASC')
    .bind(guildId)
    .all<{ item_id: number; currency: string; crop_id: number; exhibit_key?: string; product_key?: string; quantity: number }>();
  const map = new Map<number, FarmShopCost[]>();
  for (const cost of result.results ?? []) {
    const id = Number(cost.item_id);
    const rows = map.get(id) ?? [];
    rows.push({
      currency: String(cost.currency || ''),
      crop_id: Number(cost.crop_id) || 0,
      exhibit_key: String(cost.exhibit_key || ''),
      product_key: String(cost.product_key || ''),
      quantity: Number(cost.quantity),
    });
    map.set(id, rows);
  }
  return map;
}

/** 已成交限购数量：整点小时块与原子 claim 中的窗口表达式保持一致。 */
export async function countFarmShopRedemptions(
  db: D1Database,
  guildId: string,
  userId: string,
  itemId: number,
  resetHours = 0,
): Promise<number> {
  if (resetHours > 0) {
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

/** claim INSERT 内的限购条件：未完成订单不占额度。 */
export function buildFarmShopLimitClaimGuard(
  item: Pick<ShopItem, 'id' | 'per_user_limit' | 'limit_reset_hours'>,
  guildId: string,
  userId: string,
  quantity: number,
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

export function farmShopStockCapacity(item: Pick<ShopItem, 'stock'>): number {
  return item.stock == null ? Infinity : Math.max(0, Math.trunc(Number(item.stock) || 0));
}

export async function farmShopUserLimitCapacity(
  env: Env,
  guildId: string,
  userId: string,
  item: Pick<ShopItem, 'id' | 'per_user_limit' | 'limit_reset_hours'>,
): Promise<number> {
  if (item.per_user_limit == null) return Infinity;
  const used = await countFarmShopRedemptions(env.DB, guildId, userId, item.id, Number(item.limit_reset_hours || 0));
  return Math.max(0, Math.trunc(Number(item.per_user_limit) || 0) - used);
}
