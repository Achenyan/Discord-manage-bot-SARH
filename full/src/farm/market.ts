/** FS农场 · 农贸市场：玩家自由上架供销社未出售库存；固定价资历出售（可部分购买）或以物换物（整单）。 */
import { commitSettlement, requireChange } from '../settlement';
import { getBalance } from '../seniority-accounts';
import { Env } from '../types';
import { FARM_CROP_REGISTRY } from './crop-registry';
import { FarmCrop, listFarmCrops } from './crops';
import { getFarmCropFruitName, getFarmOrnamentalFruitIconPath, isFarmOrnamentalCrop } from './ornamental';
import { FARM_WORKSHOP_PRODUCT_DEFS, getFarmWorkshopProductDef, getFarmWorkshopProductKeyByPropEffect } from './workshop-recipes';
import { FARM_EDIBLE_FOOD_DEFS, FARM_FOOD_QUALITIES, getFarmEdibleFoodDefByName, getFarmFoodQuality, type FarmFoodQualityKey } from './food-effects';
import { getFarmPropVisualByEffectType } from './prop-mutations';
import { getDisplayNames, toolIconForRow } from './web/web-model';
import { FARM_GOLDEN_EXHIBITS, getGoldenExhibitByKey } from '../farm-exhibit';
import { FARM_GIGANTAMAX_DEFS, getGigantamaxDefByKey, gigantamaxStatueImagePath } from '../farm-gigantamax';
import { goldenExhibitImagePath } from './crop-registry';

export type FarmMarketItemKind = 'harvest' | 'workshop' | 'food' | 'ingredient' | 'prop' | 'tool' | 'golden_statue' | 'gigantamax_statue';
export type FarmMarketMode = 'seniority' | 'barter';
/** 资历挂单上架手续费率：整单标价×1%，向下取整，最低1资历。 */
export const FARM_MARKET_LISTING_FEE_PCT = 1;
/** 资历挂单成交手续费率：每次成交额×5%，向下取整，最低1资历（从卖家所得扣，买家只付标价）。 */
export const FARM_MARKET_SALE_FEE_PCT = 5;
/** 旧导出兼容：表示挂单（上架）手续费率。 */
export const FARM_MARKET_FEE_PCT = FARM_MARKET_LISTING_FEE_PCT;
export const FARM_MARKET_BARTER_FEE = 5;
export const FARM_MARKET_DURATION_MS = 24 * 60 * 60 * 1000;
export const FARM_MARKET_MAX_ACTIVE = 20;
export const FARM_MARKET_MAX_QUANTITY = 999;
export const FARM_MARKET_MAX_UNIT_PRICE = 1_000_000;
export const FARM_MARKET_SLOGAN_MAX_LEN = 200;
export const FARM_MARKET_KIND_LABELS: Record<FarmMarketItemKind, string> = {
  harvest: '仓库果实', workshop: '作坊产品', food: '食物', ingredient: '食材', prop: '道具', tool: '隐藏农具', golden_statue: '金巨大化雕像', gigantamax_statue: '极巨化雕像',
};
const MARKET_ITEM_KINDS: FarmMarketItemKind[] = ['harvest', 'workshop', 'food', 'ingredient', 'prop', 'tool', 'golden_statue', 'gigantamax_statue'];

export interface FarmMarketItemDef {
  kind: FarmMarketItemKind;
  ref: string;
  quality: string;
  key: string;
  name: string;
  icon: string;
  category: string;
}
export interface FarmMarketItemWithQty extends FarmMarketItemDef { quantity: number }

interface MarketDefs { crops: FarmCrop[]; props: any[]; shopRows: any[] }
function itemKey(kind: string, ref: string, quality = ''): string {
  return `${kind}:${ref}${kind === 'food' && quality ? `:${quality}` : ''}`;
}
function kindLabel(kind: string): string { return FARM_MARKET_KIND_LABELS[kind as FarmMarketItemKind] || String(kind || ''); }
function cropIcon(crop: FarmCrop): string {
  const reg = FARM_CROP_REGISTRY.find((r) => r.name === crop.name);
  if (reg) return `/FSfarm/assets/icons/${reg.iconFruit}`;
  if (isFarmOrnamentalCrop(crop)) return getFarmOrnamentalFruitIconPath(crop);
  return '/FSfarm/assets/icons/wheat_sheaf.png';
}
function propIcon(defs: MarketDefs, prop: any): string {
  const effect = String(prop?.effect_type || '').trim();
  const productKey = getFarmWorkshopProductKeyByPropEffect(effect);
  const product = productKey ? getFarmWorkshopProductDef(productKey) : null;
  return product?.icon || getFarmPropVisualByEffectType(effect)?.fruitImage || '/FSfarm/assets/tools/backpack_pixel.png';
}
async function loadDefs(env: Env, guildId: string): Promise<MarketDefs> {
  const [crops, propRes, shopRes] = await Promise.all([
    listFarmCrops(env.DB, guildId).catch(() => [] as FarmCrop[]),
    env.DB.prepare('SELECT id, name, emoji, effect_type, enabled FROM props WHERE guild_id = ? ORDER BY id ASC').bind(guildId).all<any>(),
    env.DB.prepare("SELECT id, guild_id, shop_key, name, item_type, enabled, prop_id, food_icon, tool_kind, tool_emoji FROM seniority_shop_items WHERE guild_id = ?").bind(guildId).all<any>(),
  ]);
  return { crops, props: propRes.results ?? [], shopRows: shopRes.results ?? [] };
}
function resolveMarketItem(defs: MarketDefs, kindRaw: unknown, refRaw: unknown, qualityRaw: unknown = ''): FarmMarketItemDef | null {
  const kind = String(kindRaw || '').trim() as FarmMarketItemKind;
  const ref = String(refRaw ?? '').trim();
  if (!MARKET_ITEM_KINDS.includes(kind) || !ref) return null;
  if (kind === 'harvest') {
    const crop = defs.crops.find((c) => String(c.id) === ref);
    if (!crop) return null;
    return { kind, ref, quality: '', key: itemKey(kind, ref), name: getFarmCropFruitName(crop), icon: cropIcon(crop), category: kindLabel(kind) };
  }
  if (kind === 'workshop') {
    const product = getFarmWorkshopProductDef(ref);
    // 只有真正落入 farm_workshop_inventory 的产物才能按作坊产品交易；
    // 道具/食物/农具类产物领取后会进入各自专用背包，不能以“作坊产品”形态在市场上架或求换。
    const staysInWorkshopInventory = !!product && !product.propEffectType && !product.toolKind && !product.foodEffectType;
    if (!product || !staysInWorkshopInventory) return null;
    return { kind, ref, quality: '', key: itemKey(kind, ref), name: product.name, icon: product.icon, category: kindLabel(kind) };
  }
  if (kind === 'food') {
    const row = defs.shopRows.find((r) => String(r.id) === ref && r.shop_key === 'farm' && r.item_type === 'FARM_FOOD' && Number(r.enabled) === 0);
    const quality = String(qualityRaw || '').trim();
    if (!row) return null;
    const def = getFarmEdibleFoodDefByName(row.name);
    if (!def || !FARM_FOOD_QUALITIES.some((q) => q.key === quality)) return null;
    return { kind, ref: String(row.id), quality, key: itemKey(kind, String(row.id), quality), name: String(row.name || ''), icon: String(row.food_icon || def?.icon || ''), category: kindLabel(kind) };
  }
  if (kind === 'ingredient') {
    const row = defs.shopRows.find((r) => String(r.id) === ref && r.shop_key === 'farm' && r.item_type === 'FARM_FOOD' && Number(r.enabled) === 0);
    if (!row || getFarmEdibleFoodDefByName(row.name)) return null;
    return { kind, ref: String(row.id), quality: '', key: itemKey(kind, String(row.id)), name: String(row.name || ''), icon: String(row.food_icon || ''), category: kindLabel(kind) };
  }
  if (kind === 'prop') {
    const prop = defs.props.find((p) => String(p.id) === ref && Number(p.enabled) === 1);
    if (!prop) return null;
    const sold = defs.shopRows.some((r) => r.item_type === 'PROP' && Number(r.enabled) === 1 && String(r.prop_id || '') === ref);
    if (sold) return null;
    return { kind, ref, quality: '', key: itemKey(kind, ref), name: String(prop.name || ''), icon: propIcon(defs, prop), category: kindLabel(kind) };
  }
  if (kind === 'golden_statue') {
    const def = getGoldenExhibitByKey(ref);
    if (!def) return null;
    return { kind, ref, quality: '', key: itemKey(kind, ref), name: def.statueName, icon: goldenExhibitImagePath('yellow', def.key), category: kindLabel(kind) };
  }
  if (kind === 'gigantamax_statue') {
    const def = getGigantamaxDefByKey(ref);
    if (!def) return null;
    return { kind, ref, quality: '', key: itemKey(kind, ref), name: def.statueName, icon: gigantamaxStatueImagePath(ref, 'yellow'), category: kindLabel(kind) };
  }
  const row = defs.shopRows.find((r) => String(r.id) === ref && r.shop_key === 'farm' && r.item_type === 'FARM_TOOL' && Number(r.enabled) === 0);
  if (!row) return null;
  return { kind: 'tool', ref: String(row.id), quality: '', key: itemKey('tool', String(row.id)), name: String(row.name || ''), icon: toolIconForRow(row), category: kindLabel('tool') };
}
function qualityMeta(kind: string, quality: string): { qualityName: string; qualityColorName: string; qualityColor: string } {
  if (kind !== 'food' || !quality) return { qualityName: '', qualityColorName: '', qualityColor: '' };
  const q = getFarmFoodQuality(quality);
  return { qualityName: q.name, qualityColorName: q.colorName, qualityColor: q.color };
}
function kindOrder(kind: string): number { return MARKET_ITEM_KINDS.indexOf(kind as FarmMarketItemKind); }

async function listSellableItems(env: Env, guildId: string, userId: string, defs: MarketDefs): Promise<FarmMarketItemWithQty[]> {
  const [harvestRes, workshopRes, foodRes, propRes, toolRes, goldenRes, gmaxRes] = await Promise.all([
    env.DB.prepare('SELECT crop_id, quantity FROM farm_inventory WHERE guild_id = ? AND user_id = ? AND quantity > 0').bind(guildId, userId).all<any>(),
    env.DB.prepare('SELECT product_key, quantity FROM farm_workshop_inventory WHERE guild_id = ? AND user_id = ? AND quantity > 0').bind(guildId, userId).all<any>(),
    env.DB.prepare('SELECT item_id, quality, quantity FROM farm_food_inventory WHERE guild_id = ? AND user_id = ? AND quantity > 0').bind(guildId, userId).all<any>(),
    env.DB.prepare('SELECT prop_id, quantity FROM prop_inventory WHERE guild_id = ? AND user_id = ? AND quantity > 0').bind(guildId, userId).all<any>(),
    env.DB.prepare('SELECT item_id, quantity FROM farm_tool_inventory WHERE guild_id = ? AND user_id = ? AND quantity > 0').bind(guildId, userId).all<any>(),
    env.DB.prepare('SELECT statue_key, quantity FROM farm_golden_statues WHERE guild_id = ? AND user_id = ? AND quantity > 0').bind(guildId, userId).all<any>(),
    env.DB.prepare('SELECT statue_key, quantity FROM farm_gigantamax_statues WHERE guild_id = ? AND user_id = ? AND quantity > 0').bind(guildId, userId).all<any>(),
  ]);
  const out: FarmMarketItemWithQty[] = [];
  const add = (item: FarmMarketItemDef | null, quantity: unknown) => { const qty = Math.max(0, Math.trunc(Number(quantity) || 0)); if (item && qty > 0) out.push({ ...item, quantity: qty }); };
  for (const r of harvestRes.results ?? []) add(resolveMarketItem(defs, 'harvest', r.crop_id, ''), r.quantity);
  for (const r of workshopRes.results ?? []) add(resolveMarketItem(defs, 'workshop', r.product_key, ''), r.quantity);
  for (const r of foodRes.results ?? []) {
    const shopRow = defs.shopRows.find((s) => String(s.id) === String(r.item_id) && s.shop_key === 'farm' && s.item_type === 'FARM_FOOD');
    const kind = shopRow && getFarmEdibleFoodDefByName(shopRow.name) ? 'food' : 'ingredient';
    add(resolveMarketItem(defs, kind, r.item_id, r.quality), r.quantity);
  }
  for (const r of propRes.results ?? []) add(resolveMarketItem(defs, 'prop', r.prop_id, ''), r.quantity);
  for (const r of toolRes.results ?? []) add(resolveMarketItem(defs, 'tool', r.item_id, ''), r.quantity);
  for (const r of goldenRes.results ?? []) add(resolveMarketItem(defs, 'golden_statue', r.statue_key, ''), r.quantity);
  for (const r of gmaxRes.results ?? []) add(resolveMarketItem(defs, 'gigantamax_statue', r.statue_key, ''), r.quantity);
  return out.sort((a, b) => kindOrder(a.kind) - kindOrder(b.kind) || a.name.localeCompare(b.name, 'zh-CN') || a.quality.localeCompare(b.quality));
}
async function listCatalogItems(env: Env, guildId: string, defs: MarketDefs): Promise<FarmMarketItemDef[]> {
  const out: FarmMarketItemDef[] = [];
  const add = (item: FarmMarketItemDef | null) => { if (item) out.push(item); };
  for (const crop of defs.crops) if (Number(crop.enabled) === 1) add(resolveMarketItem(defs, 'harvest', crop.id, ''));
  for (const product of FARM_WORKSHOP_PRODUCT_DEFS) {
    if (product.propEffectType || product.toolKind || product.foodEffectType) continue;
    add(resolveMarketItem(defs, 'workshop', product.key, ''));
  }
  for (const row of defs.shopRows) {
    if (row.shop_key !== 'farm' || row.item_type !== 'FARM_FOOD' || Number(row.enabled) !== 0) continue;
    if (getFarmEdibleFoodDefByName(row.name)) for (const q of FARM_FOOD_QUALITIES) add(resolveMarketItem(defs, 'food', row.id, q.key));
    else add(resolveMarketItem(defs, 'ingredient', row.id, ''));
  }
  for (const prop of defs.props) if (Number(prop.enabled) === 1) add(resolveMarketItem(defs, 'prop', prop.id, ''));
  for (const row of defs.shopRows) if (row.shop_key === 'farm' && row.item_type === 'FARM_TOOL' && Number(row.enabled) === 0) add(resolveMarketItem(defs, 'tool', row.id, ''));
  for (const def of FARM_GOLDEN_EXHIBITS) add(resolveMarketItem(defs, 'golden_statue', def.key, ''));
  for (const def of FARM_GIGANTAMAX_DEFS) add(resolveMarketItem(defs, 'gigantamax_statue', def.key, ''));
  const seen = new Set<string>();
  return out.filter((i) => { if (seen.has(i.key)) return false; seen.add(i.key); return true; })
    .sort((a, b) => kindOrder(a.kind) - kindOrder(b.kind) || a.name.localeCompare(b.name, 'zh-CN') || FARM_FOOD_QUALITIES.findIndex((q) => q.key === a.quality) - FARM_FOOD_QUALITIES.findIndex((q) => q.key === b.quality));
}

async function ownedQuantity(db: D1Database, guildId: string, userId: string, item: { kind: string; ref: string; quality?: string }): Promise<number> {
  let row: any;
  if (item.kind === 'harvest') row = await db.prepare('SELECT quantity FROM farm_inventory WHERE guild_id = ? AND user_id = ? AND crop_id = ?').bind(guildId, userId, Number(item.ref)).first();
  else if (item.kind === 'workshop') row = await db.prepare('SELECT quantity FROM farm_workshop_inventory WHERE guild_id = ? AND user_id = ? AND product_key = ?').bind(guildId, userId, item.ref).first();
  else if (item.kind === 'food' || item.kind === 'ingredient') row = await db.prepare('SELECT quantity FROM farm_food_inventory WHERE guild_id = ? AND user_id = ? AND item_id = ? AND quality = ?').bind(guildId, userId, Number(item.ref), getFarmFoodQuality(item.quality).key).first();
  else if (item.kind === 'prop') row = await db.prepare('SELECT quantity FROM prop_inventory WHERE guild_id = ? AND user_id = ? AND prop_id = ?').bind(guildId, userId, Number(item.ref)).first();
  else if (item.kind === 'tool') row = await db.prepare('SELECT quantity FROM farm_tool_inventory WHERE guild_id = ? AND user_id = ? AND item_id = ?').bind(guildId, userId, Number(item.ref)).first();
  else if (item.kind === 'golden_statue') row = await db.prepare('SELECT quantity FROM farm_golden_statues WHERE guild_id = ? AND user_id = ? AND statue_key = ?').bind(guildId, userId, item.ref).first();
  else if (item.kind === 'gigantamax_statue') row = await db.prepare('SELECT quantity FROM farm_gigantamax_statues WHERE guild_id = ? AND user_id = ? AND statue_key = ?').bind(guildId, userId, item.ref).first();
  return Math.max(0, Math.trunc(Number(row?.quantity) || 0));
}
function deductItemStatement(db: D1Database, guildId: string, userId: string, item: { kind: string; ref: string; quality?: string }, quantity: number, dependOnPreviousChange: boolean): D1PreparedStatement {
  const cond = dependOnPreviousChange ? ' AND changes() = 1' : '';
  if (item.kind === 'harvest') return db.prepare(`UPDATE farm_inventory SET quantity = quantity - ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND crop_id = ? AND quantity >= ?${cond}`).bind(quantity, guildId, userId, Number(item.ref), quantity);
  if (item.kind === 'workshop') return db.prepare(`UPDATE farm_workshop_inventory SET quantity = quantity - ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND product_key = ? AND quantity >= ?${cond}`).bind(quantity, guildId, userId, item.ref, quantity);
  if (item.kind === 'food' || item.kind === 'ingredient') return db.prepare(`UPDATE farm_food_inventory SET quantity = quantity - ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND item_id = ? AND quality = ? AND quantity >= ?${cond}`).bind(quantity, guildId, userId, Number(item.ref), getFarmFoodQuality(item.quality).key, quantity);
  if (item.kind === 'prop') return db.prepare(`UPDATE prop_inventory SET quantity = quantity - ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND prop_id = ? AND quantity >= ?${cond}`).bind(quantity, guildId, userId, Number(item.ref), quantity);
  if (item.kind === 'golden_statue') return db.prepare(`UPDATE farm_golden_statues SET quantity = quantity - ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND statue_key = ? AND quantity >= ?${cond}`).bind(quantity, guildId, userId, item.ref, quantity);
  if (item.kind === 'gigantamax_statue') return db.prepare(`UPDATE farm_gigantamax_statues SET quantity = quantity - ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND statue_key = ? AND quantity >= ?${cond}`).bind(quantity, guildId, userId, item.ref, quantity);
  return db.prepare(`UPDATE farm_tool_inventory SET quantity = quantity - ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND item_id = ? AND quantity >= ?${cond}`).bind(quantity, guildId, userId, Number(item.ref), quantity);
}
function grantItemStatement(db: D1Database, guildId: string, userId: string, item: { kind: string; ref: string; quality?: string }, quantity: number, dependOnPreviousChange: boolean): D1PreparedStatement {
  const where = dependOnPreviousChange ? ' WHERE changes() = 1' : '';
  if (item.kind === 'harvest') return db.prepare(`INSERT INTO farm_inventory (guild_id, user_id, crop_id, quantity, updated_at) SELECT ?, ?, ?, ?, datetime('now')${where} ON CONFLICT(guild_id, user_id, crop_id) DO UPDATE SET quantity = farm_inventory.quantity + excluded.quantity, updated_at = datetime('now')`).bind(guildId, userId, Number(item.ref), quantity);
  if (item.kind === 'workshop') return db.prepare(`INSERT INTO farm_workshop_inventory (guild_id, user_id, product_key, quantity, updated_at) SELECT ?, ?, ?, ?, datetime('now')${where} ON CONFLICT(guild_id, user_id, product_key) DO UPDATE SET quantity = farm_workshop_inventory.quantity + excluded.quantity, updated_at = datetime('now')`).bind(guildId, userId, item.ref, quantity);
  if (item.kind === 'food' || item.kind === 'ingredient') return db.prepare(`INSERT INTO farm_food_inventory (guild_id, user_id, item_id, quality, quantity, updated_at) SELECT ?, ?, ?, ?, ?, datetime('now')${where} ON CONFLICT(guild_id, user_id, item_id, quality) DO UPDATE SET quantity = farm_food_inventory.quantity + excluded.quantity, updated_at = datetime('now')`).bind(guildId, userId, Number(item.ref), getFarmFoodQuality(item.quality).key, quantity);
  if (item.kind === 'prop') return db.prepare(`INSERT INTO prop_inventory (guild_id, user_id, prop_id, quantity, updated_at) SELECT ?, ?, ?, ?, datetime('now')${where} ON CONFLICT(guild_id, user_id, prop_id) DO UPDATE SET quantity = prop_inventory.quantity + excluded.quantity, updated_at = datetime('now')`).bind(guildId, userId, Number(item.ref), quantity);
  if (item.kind === 'golden_statue') return db.prepare(`INSERT INTO farm_golden_statues (guild_id, user_id, statue_key, quantity, updated_at) SELECT ?, ?, ?, ?, datetime('now')${where} ON CONFLICT(guild_id, user_id, statue_key) DO UPDATE SET quantity = farm_golden_statues.quantity + excluded.quantity, updated_at = datetime('now')`).bind(guildId, userId, item.ref, quantity);
  if (item.kind === 'gigantamax_statue') return db.prepare(`INSERT INTO farm_gigantamax_statues (guild_id, user_id, statue_key, quantity, updated_at) SELECT ?, ?, ?, ?, datetime('now')${where} ON CONFLICT(guild_id, user_id, statue_key) DO UPDATE SET quantity = farm_gigantamax_statues.quantity + excluded.quantity, updated_at = datetime('now')`).bind(guildId, userId, item.ref, quantity);
  return db.prepare(`INSERT INTO farm_tool_inventory (guild_id, user_id, item_id, quantity, updated_at) SELECT ?, ?, ?, ?, datetime('now')${where} ON CONFLICT(guild_id, user_id, item_id) DO UPDATE SET quantity = farm_tool_inventory.quantity + excluded.quantity, updated_at = datetime('now')`).bind(guildId, userId, Number(item.ref), quantity);
}

export function farmMarketListingFee(mode: FarmMarketMode, unitPrice: number, quantity: number): number {
  if (mode === 'barter') return FARM_MARKET_BARTER_FEE;
  return Math.max(1, Math.floor(unitPrice * quantity * FARM_MARKET_LISTING_FEE_PCT / 100));
}
export function farmMarketSaleFee(gross: number): number {
  return Math.max(1, Math.floor(Math.max(0, gross) * FARM_MARKET_SALE_FEE_PCT / 100));
}

export async function expireFarmMarketListings(db: D1Database, guildId: string, now = Date.now()): Promise<number> {
  const res = await db.prepare("SELECT id, seller_id, item_kind, item_ref, item_quality, remaining_quantity FROM farm_market_listings WHERE guild_id = ? AND status = 'active' AND expires_at <= ? ORDER BY id ASC LIMIT 200").bind(guildId, now).all<any>();
  let expired = 0;
  for (const row of res.results ?? []) {
    const remaining = Math.max(0, Math.trunc(Number(row.remaining_quantity) || 0));
    const statements: D1PreparedStatement[] = [
      db.prepare("UPDATE farm_market_listings SET status = 'expired', remaining_quantity = 0, updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND status = 'active' AND expires_at <= ?").bind(row.id, guildId, now),
    ];
    if (remaining > 0) statements.push(grantItemStatement(db, guildId, String(row.seller_id), { kind: row.item_kind, ref: row.item_ref, quality: row.item_quality }, remaining, true));
    statements.push(requireChange(db));
    if (await commitSettlement(db, statements)) expired++;
  }
  return expired;
}

export async function createFarmMarketListing(env: Env, guildId: string, sellerId: string, input: any, now = Date.now()): Promise<{ ok: boolean; message: string; listingId?: number }> {
  const db = env.DB;
  const mode = String(input?.mode || '').trim();
  if (mode !== 'seniority' && mode !== 'barter') return { ok: false, message: '无效的挂单模式' };
  const quantity = Number(input?.quantity);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > FARM_MARKET_MAX_QUANTITY) return { ok: false, message: `上架数量必须是 1~${FARM_MARKET_MAX_QUANTITY} 的整数` };
  const defs = await loadDefs(env, guildId);
  const item = resolveMarketItem(defs, input?.itemKind, input?.itemRef, input?.itemQuality);
  if (!item) return { ok: false, message: '该物品不可上架（必须是供销社当前未出售的库存物品）' };
  let unitPrice = 0;
  let want: FarmMarketItemDef | null = null;
  let wantQuantity = 0;
  if (mode === 'seniority') {
    unitPrice = Number(input?.unitPrice);
    if (!Number.isInteger(unitPrice) || unitPrice < 1 || unitPrice > FARM_MARKET_MAX_UNIT_PRICE) return { ok: false, message: `资历单价必须是 1~${FARM_MARKET_MAX_UNIT_PRICE} 的整数` };
  } else {
    wantQuantity = Number(input?.wantQuantity);
    if (!Number.isInteger(wantQuantity) || wantQuantity < 1 || wantQuantity > FARM_MARKET_MAX_QUANTITY) return { ok: false, message: `想换数量必须是 1~${FARM_MARKET_MAX_QUANTITY} 的整数` };
    want = resolveMarketItem(defs, input?.wantKind, input?.wantRef, input?.wantQuality);
    if (!want) return { ok: false, message: '想换的物品不可交易（必须是供销社当前未出售的物品）' };
  }
  await expireFarmMarketListings(db, guildId, now);
  const active = await db.prepare("SELECT COUNT(*) AS n FROM farm_market_listings WHERE guild_id = ? AND seller_id = ? AND status = 'active' AND expires_at > ?").bind(guildId, sellerId, now).first<{ n?: number }>();
  if (Number(active?.n || 0) >= FARM_MARKET_MAX_ACTIVE) return { ok: false, message: `每人最多同时挂 ${FARM_MARKET_MAX_ACTIVE} 个活跃挂单` };
  const owned = await ownedQuantity(db, guildId, sellerId, item);
  if (owned < quantity) return { ok: false, message: `物品库存不足：${item.name} 还差 ${quantity - owned} 个` };
  const listingFee = farmMarketListingFee(mode as FarmMarketMode, unitPrice, quantity);
  const balance = await getBalance(db, guildId, sellerId);
  if (balance < listingFee) return { ok: false, message: `资历不足：上架手续费需要 ${listingFee} 资历，你当前只有 ${balance}` };
  const expiresAt = now + FARM_MARKET_DURATION_MS;
  const statements: D1PreparedStatement[] = [
    db.prepare('INSERT OR IGNORE INTO seniority_accounts (guild_id, user_id, balance, total_earned) VALUES (?, ?, 0, 0)').bind(guildId, sellerId),
    deductItemStatement(db, guildId, sellerId, item, quantity, false),
    db.prepare(`INSERT INTO farm_market_listings
      (guild_id, seller_id, mode, item_kind, item_ref, item_quality, item_name, item_icon, quantity, remaining_quantity, unit_price, want_kind, want_ref, want_quality, want_name, want_icon, want_quantity, status, listing_fee, created_at, expires_at, updated_at)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, datetime('now'), ?, datetime('now')
      WHERE changes() = 1 AND (SELECT COUNT(*) FROM farm_market_listings WHERE guild_id = ? AND seller_id = ? AND status = 'active' AND expires_at > ?) < ?`)
      .bind(guildId, sellerId, mode, item.kind, item.ref, item.quality, item.name, item.icon, quantity, quantity, unitPrice, want?.kind || '', want?.ref || '', want?.quality || '', want?.name || '', want?.icon || '', wantQuantity, listingFee, expiresAt, guildId, sellerId, now, FARM_MARKET_MAX_ACTIVE),
    db.prepare("UPDATE seniority_accounts SET balance = balance - ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND balance >= ? AND changes() = 1").bind(listingFee, guildId, sellerId, listingFee),
    db.prepare("INSERT INTO seniority_ledger (guild_id, user_id, delta, balance_after, reason, ref_type, ref_id) SELECT guild_id, user_id, ?, balance, ?, 'FARM_MARKET', NULL FROM seniority_accounts WHERE guild_id = ? AND user_id = ? AND changes() = 1").bind(-listingFee, '农贸市场上架手续费', guildId, sellerId),
    requireChange(db),
  ];
  let results: D1Result[] | null = null;
  try { results = await commitSettlement(db, statements); } catch (e) { console.error('[farm-market] create listing error', e); return { ok: false, message: '上架失败，请稍后重试' }; }
  if (!results) return { ok: false, message: '上架失败：资历不足、物品不足或挂单已达上限，未扣任何资源' };
  const listingId = Number((results[2]?.meta as { last_row_id?: number } | undefined)?.last_row_id || 0);
  return { ok: true, listingId, message: `已上架${item.name}×${quantity}${mode === 'barter' ? `，想换${want!.name}×${wantQuantity}` : `，单价${unitPrice}资历`}；手续费${listingFee}资历，24小时后自动下架` };
}

export async function cancelFarmMarketListing(db: D1Database, guildId: string, sellerId: string, listingIdRaw: unknown, now = Date.now()): Promise<{ ok: boolean; message: string }> {
  const listingId = Math.trunc(Number(listingIdRaw) || 0);
  if (!(listingId > 0)) return { ok: false, message: '无效的挂单编号' };
  await expireFarmMarketListings(db, guildId, now);
  const row = await db.prepare('SELECT * FROM farm_market_listings WHERE id = ? AND guild_id = ?').bind(listingId, guildId).first<any>();
  if (!row) return { ok: false, message: '挂单不存在' };
  if (String(row.seller_id) !== String(sellerId)) return { ok: false, message: '只能取消自己的挂单' };
  if (row.status !== 'active') return { ok: false, message: '该挂单已结束，不能取消' };
  const remaining = Math.max(0, Math.trunc(Number(row.remaining_quantity) || 0));
  const statements: D1PreparedStatement[] = [
    db.prepare("UPDATE farm_market_listings SET status = 'cancelled', remaining_quantity = 0, updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND seller_id = ? AND status = 'active' AND expires_at > ?").bind(listingId, guildId, sellerId, now),
  ];
  if (remaining > 0) statements.push(grantItemStatement(db, guildId, sellerId, { kind: row.item_kind, ref: row.item_ref, quality: row.item_quality }, remaining, true));
  statements.push(requireChange(db));
  let results: D1Result[] | null = null;
  try { results = await commitSettlement(db, statements); } catch (e) { console.error('[farm-market] cancel listing error', e); return { ok: false, message: '下架失败，请稍后重试' }; }
  if (!results) return { ok: false, message: '下架失败：挂单状态已变化' };
  return { ok: true, message: `已下架「${row.item_name}」并退回${remaining}个到背包；上架手续费不退还` };
}

export async function buyFarmMarketListing(env: Env, guildId: string, buyerId: string, listingIdRaw: unknown, quantityRaw: unknown, now = Date.now()): Promise<{ ok: boolean; message: string; quantity?: number; gross?: number; fee?: number; net?: number }> {
  const db = env.DB;
  const listingId = Math.trunc(Number(listingIdRaw) || 0);
  const quantity = Math.trunc(Number(quantityRaw) || 0);
  if (!(listingId > 0)) return { ok: false, message: '无效的挂单编号' };
  if (!(quantity > 0) || quantity > FARM_MARKET_MAX_QUANTITY) return { ok: false, message: '购买数量无效' };
  await expireFarmMarketListings(db, guildId, now);
  const row = await db.prepare('SELECT * FROM farm_market_listings WHERE id = ? AND guild_id = ?').bind(listingId, guildId).first<any>();
  if (!row) return { ok: false, message: '挂单不存在' };
  if (row.status !== 'active' || Number(row.expires_at) <= now) return { ok: false, message: '挂单已结束或已过期' };
  if (row.mode !== 'seniority') return { ok: false, message: '这是以物换物挂单，请使用接受交换' };
  if (String(row.seller_id) === String(buyerId)) return { ok: false, message: '不能购买自己的挂单' };
  const remaining = Math.max(0, Math.trunc(Number(row.remaining_quantity) || 0));
  if (quantity > remaining) return { ok: false, message: `购买数量超过挂单剩余数量（剩 ${remaining} 个）` };
  const unitPrice = Math.max(1, Math.trunc(Number(row.unit_price) || 0));
  const gross = unitPrice * quantity;
  if (!Number.isSafeInteger(gross)) return { ok: false, message: '金额超出限制' };
  const fee = farmMarketSaleFee(gross);
  const net = gross - fee;
  const balance = await getBalance(db, guildId, buyerId);
  if (balance < gross) return { ok: false, message: `资历不足：需要 ${gross} 资历，你当前只有 ${balance}` };
  const item = { kind: String(row.item_kind), ref: String(row.item_ref), quality: String(row.item_quality || '') };
  const sellerId = String(row.seller_id);
  const statements: D1PreparedStatement[] = [
    db.prepare('INSERT OR IGNORE INTO seniority_accounts (guild_id, user_id, balance, total_earned) VALUES (?, ?, 0, 0)').bind(guildId, buyerId),
    db.prepare('INSERT OR IGNORE INTO seniority_accounts (guild_id, user_id, balance, total_earned) VALUES (?, ?, 0, 0)').bind(guildId, sellerId),
    db.prepare("UPDATE farm_market_listings SET remaining_quantity = remaining_quantity - ?, status = CASE WHEN remaining_quantity - ? = 0 THEN 'sold' ELSE 'active' END, updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND mode = 'seniority' AND status = 'active' AND expires_at > ? AND remaining_quantity >= ?").bind(quantity, quantity, listingId, guildId, now, quantity),
    grantItemStatement(db, guildId, buyerId, item, quantity, true),
    db.prepare("UPDATE seniority_accounts SET balance = balance - ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND balance >= ? AND changes() = 1").bind(gross, guildId, buyerId, gross),
    db.prepare("INSERT INTO seniority_ledger (guild_id, user_id, delta, balance_after, reason, ref_type, ref_id) SELECT guild_id, user_id, ?, balance, ?, 'FARM_MARKET', ? FROM seniority_accounts WHERE guild_id = ? AND user_id = ? AND changes() = 1").bind(-gross, `农贸市场购买「${row.item_name}」×${quantity}`, String(listingId), guildId, buyerId),
    db.prepare("UPDATE seniority_accounts SET balance = balance + ?, total_earned = total_earned + ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND changes() = 1").bind(net, net, guildId, sellerId),
    db.prepare("INSERT INTO seniority_ledger (guild_id, user_id, delta, balance_after, reason, ref_type, ref_id) SELECT guild_id, user_id, ?, balance, ?, 'FARM_MARKET', ? FROM seniority_accounts WHERE guild_id = ? AND user_id = ? AND changes() = 1").bind(net, `农贸市场出售「${row.item_name}」×${quantity}`, String(listingId), guildId, sellerId),
    requireChange(db),
  ];
  let results: D1Result[] | null = null;
  try { results = await commitSettlement(db, statements); } catch (e) { console.error('[farm-market] buy listing error', e); return { ok: false, message: '购买失败，请稍后重试' }; }
  if (!results) return { ok: false, message: '购买失败：资历不足或挂单数量已变化' };
  return { ok: true, quantity, gross, fee, net, message: `购买成功：${row.item_name}×${quantity}，支付 ${gross} 资历（卖家实收 ${net}，手续费 ${fee}）` };
}

export async function acceptFarmMarketBarter(env: Env, guildId: string, buyerId: string, listingIdRaw: unknown, now = Date.now()): Promise<{ ok: boolean; message: string }> {
  const db = env.DB;
  const listingId = Math.trunc(Number(listingIdRaw) || 0);
  if (!(listingId > 0)) return { ok: false, message: '无效的挂单编号' };
  await expireFarmMarketListings(db, guildId, now);
  const row = await db.prepare('SELECT * FROM farm_market_listings WHERE id = ? AND guild_id = ?').bind(listingId, guildId).first<any>();
  if (!row) return { ok: false, message: '挂单不存在' };
  if (row.status !== 'active' || Number(row.expires_at) <= now) return { ok: false, message: '挂单已结束或已过期' };
  if (row.mode !== 'barter') return { ok: false, message: '这是资历出售挂单，请使用购买' };
  if (String(row.seller_id) === String(buyerId)) return { ok: false, message: '不能接受自己的以物换物挂单' };
  const offered = { kind: String(row.item_kind), ref: String(row.item_ref), quality: String(row.item_quality || '') };
  const wanted = { kind: String(row.want_kind), ref: String(row.want_ref), quality: String(row.want_quality || '') };
  const quantity = Math.max(0, Math.trunc(Number(row.remaining_quantity) || 0));
  const wantQuantity = Math.max(0, Math.trunc(Number(row.want_quantity) || 0));
  if (quantity <= 0 || wantQuantity <= 0) return { ok: false, message: '挂单内容异常' };
  const owned = await ownedQuantity(db, guildId, buyerId, wanted);
  if (owned < wantQuantity) return { ok: false, message: `你的物品不足：需要 ${row.want_name}×${wantQuantity}，当前只有 ${owned}` };
  const sellerId = String(row.seller_id);
  const statements: D1PreparedStatement[] = [
    db.prepare("UPDATE farm_market_listings SET status = 'sold', remaining_quantity = 0, updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND mode = 'barter' AND status = 'active' AND expires_at > ? AND remaining_quantity = ?").bind(listingId, guildId, now, quantity),
    deductItemStatement(db, guildId, buyerId, wanted, wantQuantity, true),
    grantItemStatement(db, guildId, buyerId, offered, quantity, true),
    grantItemStatement(db, guildId, sellerId, wanted, wantQuantity, true),
    requireChange(db),
  ];
  let results: D1Result[] | null = null;
  try { results = await commitSettlement(db, statements); } catch (e) { console.error('[farm-market] accept barter error', e); return { ok: false, message: '交换失败，请稍后重试' }; }
  if (!results) return { ok: false, message: '交换失败：挂单状态或你的物品数量已变化' };
  return { ok: true, message: `交换成功：你给出 ${row.want_name}×${wantQuantity}，获得 ${row.item_name}×${quantity}` };
}

/** 保存玩家农贸市场宣传语（原文存储，前端安全渲染Markdown；可为空=隐藏）。 */
export async function saveFarmMarketSlogan(env: Env, guildId: string, userId: string, rawSlogan: unknown): Promise<{ ok: boolean; message: string; slogan?: string }> {
  if (typeof rawSlogan !== 'string') return { ok: false, message: '宣传语格式无效' };
  const normalized = rawSlogan.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  if (Array.from(normalized).length > FARM_MARKET_SLOGAN_MAX_LEN) return { ok: false, message: `宣传语最多 ${FARM_MARKET_SLOGAN_MAX_LEN} 个字符` };
  try {
    if (!normalized) {
      await env.DB.prepare('DELETE FROM farm_market_slogans WHERE guild_id = ? AND user_id = ?').bind(guildId, userId).run();
      return { ok: true, message: '宣传语已清空，其他玩家将不会看到你的宣传语', slogan: '' };
    }
    await env.DB.prepare(`INSERT INTO farm_market_slogans (guild_id, user_id, slogan, updated_at)
      VALUES (?, ?, ?, datetime('now'))
      ON CONFLICT(guild_id, user_id) DO UPDATE SET slogan = excluded.slogan, updated_at = datetime('now')`).bind(guildId, userId, normalized).run();
    return { ok: true, message: '宣传语已保存', slogan: normalized };
  } catch (e) {
    console.error('[farm-market] save slogan error', e);
    return { ok: false, message: '宣传语保存失败，请稍后重试' };
  }
}

function serializeListing(row: any, userId: string, names: Map<string, string>, now: number, slogans: Map<string, string> = new Map()) {
  const itemMeta = qualityMeta(String(row.item_kind), String(row.item_quality || ''));
  const wantMeta = row.mode === 'barter' ? qualityMeta(String(row.want_kind), String(row.want_quality || '')) : null;
  return {
    id: Number(row.id), sellerId: String(row.seller_id), sellerName: names.get(String(row.seller_id)) || `成员${String(row.seller_id).slice(-4)}`, sellerSlogan: slogans.get(String(row.seller_id)) || '',
    isMine: String(row.seller_id) === String(userId), mode: String(row.mode), status: String(row.status),
    kind: String(row.item_kind), ref: String(row.item_ref), quality: String(row.item_quality || ''), itemKey: itemKey(String(row.item_kind), String(row.item_ref), String(row.item_quality || '')),
    name: String(row.item_name || ''), icon: String(row.item_icon || ''), category: kindLabel(String(row.item_kind)), ...itemMeta,
    quantity: Math.max(0, Math.trunc(Number(row.quantity) || 0)), remainingQuantity: Math.max(0, Math.trunc(Number(row.remaining_quantity) || 0)),
    unitPrice: Math.max(0, Math.trunc(Number(row.unit_price) || 0)), listingFee: Math.max(0, Math.trunc(Number(row.listing_fee) || 0)),
    createdAt: String(row.created_at || ''), expiresAt: Number(row.expires_at) || 0, remainingMs: Math.max(0, (Number(row.expires_at) || 0) - now),
    want: row.mode === 'barter' ? {
      kind: String(row.want_kind || ''), ref: String(row.want_ref || ''), quality: String(row.want_quality || ''), itemKey: itemKey(String(row.want_kind), String(row.want_ref), String(row.want_quality || '')),
      name: String(row.want_name || ''), icon: String(row.want_icon || ''), category: kindLabel(String(row.want_kind)), quantity: Math.max(0, Math.trunc(Number(row.want_quantity) || 0)), ...(wantMeta || { qualityName: '', qualityColorName: '', qualityColor: '' }),
    } : null,
    canCancel: String(row.seller_id) === String(userId) && row.status === 'active' && Number(row.expires_at) > now,
  };
}

export async function getFarmMarketState(env: Env, guildId: string, userId: string, opts: { tab?: string; kind?: string; q?: string } = {}, now = Date.now()) {
  const db = env.DB;
  await expireFarmMarketListings(db, guildId, now);
  const tab = opts.tab === 'barter' || opts.tab === 'mine' ? opts.tab : 'seniority';
  const kind = MARKET_ITEM_KINDS.includes(String(opts.kind || '') as FarmMarketItemKind) ? String(opts.kind) : '';
  const q = String(opts.q || '').trim().slice(0, 50);
  const defs = await loadDefs(env, guildId);
  const [sellableItems, catalogItems, balance] = await Promise.all([
    listSellableItems(env, guildId, userId, defs),
    listCatalogItems(env, guildId, defs),
    getBalance(db, guildId, userId),
  ]);
  const clauses = ['guild_id = ?'];
  const binds: any[] = [guildId];
  if (tab === 'mine') {
    clauses.push('seller_id = ?'); binds.push(userId);
    if (kind) { clauses.push('item_kind = ?'); binds.push(kind); }
    if (q) { clauses.push('(instr(lower(item_name), lower(?)) > 0 OR instr(lower(want_name), lower(?)) > 0)'); binds.push(q, q); }
  } else {
    clauses.push("status = 'active'", 'expires_at > ?', 'mode = ?'); binds.push(now, tab);
    if (kind) { clauses.push('item_kind = ?'); binds.push(kind); }
    if (q) { clauses.push('(instr(lower(item_name), lower(?)) > 0 OR instr(lower(want_name), lower(?)) > 0)'); binds.push(q, q); }
  }
  const order = tab === 'mine' ? "CASE status WHEN 'active' THEN 0 ELSE 1 END, id DESC" : 'id DESC';
  const rows = await db.prepare(`SELECT * FROM farm_market_listings WHERE ${clauses.join(' AND ')} ORDER BY ${order} LIMIT 200`).bind(...binds).all<any>();
  const rawRows = rows.results ?? [];
  const names = await getDisplayNames(env, guildId, rawRows.map((r) => String(r.seller_id))).catch(() => new Map<string, string>());
  const sloganIds = Array.from(new Set([...rawRows.map((r) => String(r.seller_id)), String(userId)]));
  const slogans = new Map<string, string>();
  try {
    const ph = sloganIds.map(() => '?').join(',');
    const sloganRes = await db.prepare(`SELECT user_id, slogan FROM farm_market_slogans WHERE guild_id = ? AND user_id IN (${ph})`).bind(guildId, ...sloganIds).all<{ user_id?: string; slogan?: string }>();
    for (const r of sloganRes.results ?? []) if (r.user_id && r.slogan) slogans.set(String(r.user_id), String(r.slogan));
  } catch { /* 迁移前的空库兼容：无宣传语表时按空宣传语返回 */ }
  const enrich = (i: FarmMarketItemDef) => ({ ...i, ...qualityMeta(i.kind, i.quality) });
  return {
    ok: true, guildId, currentUserId: userId, now, tab, kind, q, balance, mySlogan: slogans.get(String(userId)) || '',
    listings: rawRows.map((r) => serializeListing(r, userId, names, now, slogans)),
    sellableItems: sellableItems.map(enrich), catalog: catalogItems.map(enrich),
    settings: { feePct: FARM_MARKET_LISTING_FEE_PCT, listingFeePct: FARM_MARKET_LISTING_FEE_PCT, saleFeePct: FARM_MARKET_SALE_FEE_PCT, listingFeeMin: 1, barterFee: FARM_MARKET_BARTER_FEE, durationHours: 24, maxActive: FARM_MARKET_MAX_ACTIVE, maxQuantity: FARM_MARKET_MAX_QUANTITY, maxUnitPrice: FARM_MARKET_MAX_UNIT_PRICE },
  };
}
