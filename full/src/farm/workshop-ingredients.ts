/** 作坊原料库存统一规划：支持普通作物/观赏花、属性槽、食材背包(food:N)、饭团二合一(作坊+食材)库存；不直接写库，返回可原子提交的扣减语句。 */
import { getFarmCropRegistryByName } from './crop-registry';
import { getFarmOrnamentalStem } from './ornamental';
import { listFarmCrops, parseFarmCropAttributes } from './crops';
import {
  FARM_WORKSHOP_ATTRIBUTE_SLOT_PREFIX, cropNameOfKey,
  parseFarmWorkshopAttributeSlot, type FarmWorkshopIngredient,
} from './workshop-recipes';
import { FARM_RICE_BALL_FOOD_ITEM_ID, parseFarmFoodInputKey } from './food';

export type WorkshopIngredientDeduction =
  | { kind: 'crop'; cropId: number; quantity: number }
  | { kind: 'workshop'; productKey: string; quantity: number }
  | { kind: 'food'; itemId: number; quality: string; quantity: number };

export interface WorkshopIngredientState {
  crops: Array<{ cropId: number; cropKey: string; attributes: string[]; remaining: number }>;
  food: Map<number, Array<{ quality: string; remaining: number }>>;
  workshop: Map<string, number>;
  cropAttributes: Record<string, string[]>;
  deductions: Map<string, WorkshopIngredientDeduction>;
}
type WorkshopIngredientInput = Pick<FarmWorkshopIngredient, 'cropKey' | 'quantity'> & { attribute?: string | null };

function addDeduction(state: WorkshopIngredientState, d: WorkshopIngredientDeduction): void {
  if (!(d.quantity > 0)) return;
  const key = d.kind === 'crop' ? `crop:${d.cropId}` : d.kind === 'workshop' ? `workshop:${d.productKey}` : `food:${d.itemId}:${d.quality}`;
  const prev = state.deductions.get(key);
  if (!prev) { state.deductions.set(key, { ...d }); return; }
  prev.quantity += d.quantity;
}

export async function loadWorkshopIngredientState(db: D1Database, guildId: string, userId: string): Promise<WorkshopIngredientState> {
  const [crops, foodRes, workshopRes] = await Promise.all([
    listFarmCrops(db, guildId),
    db.prepare('SELECT item_id, quality, quantity FROM farm_food_inventory WHERE guild_id = ? AND user_id = ? AND quantity > 0 ORDER BY item_id ASC, quality ASC').bind(guildId, userId).all<any>(),
    db.prepare('SELECT product_key, quantity FROM farm_workshop_inventory WHERE guild_id = ? AND user_id = ? AND quantity > 0').bind(guildId, userId).all<any>(),
  ]);
  const state: WorkshopIngredientState = { crops: [], food: new Map(), workshop: new Map(), cropAttributes: {}, deductions: new Map() };
  for (const crop of crops) {
    const cropKey = getFarmCropRegistryByName(crop.name)?.key || getFarmOrnamentalStem(crop);
    const cropId = Number(crop.id);
    const attributes = parseFarmCropAttributes(crop.attributes);
    if (cropKey) {
      state.cropAttributes[cropKey] = attributes;
      state.crops.push({ cropId, cropKey, attributes, remaining: 0 });
    }
  }
  // listFarmCrops 不保证携带库存，单独查询库存并回填固定阵容。
  const invRows = (await db.prepare('SELECT crop_id, quantity FROM farm_inventory WHERE guild_id = ? AND user_id = ?').bind(guildId, userId).all<any>()).results ?? [];
  const inv = new Map(invRows.map((r) => [Number(r.crop_id), Math.max(0, Math.trunc(Number(r.quantity) || 0))]));
  for (const c of state.crops) c.remaining = inv.get(c.cropId) || 0;
  const food = new Map<number, Array<{ quality: string; remaining: number }>>();
  for (const r of foodRes.results ?? []) {
    const id = Number(r.item_id); const qty = Math.max(0, Math.trunc(Number(r.quantity) || 0));
    if (!(id > 0) || !(qty > 0)) continue;
    if (!food.has(id)) food.set(id, []);
    food.get(id)!.push({ quality: String(r.quality || 'normal'), remaining: qty });
  }
  // 食材优先消耗 normal，避免误用带品质可食用菜。
  for (const rows of food.values()) rows.sort((a, b) => (a.quality === 'normal' ? 0 : 1) - (b.quality === 'normal' ? 0 : 1) || a.quality.localeCompare(b.quality));
  state.food = food;
  for (const r of workshopRes.results ?? []) {
    const key = String(r.product_key || ''); const qty = Math.max(0, Math.trunc(Number(r.quantity) || 0));
    if (key && qty > 0) state.workshop.set(key, qty);
  }
  return state;
}

function slotKeyOf(ing: WorkshopIngredientInput): string {
  if (ing.attribute) return `${FARM_WORKSHOP_ATTRIBUTE_SLOT_PREFIX}${ing.attribute}`;
  const raw = String(ing.cropKey || '').trim();
  if (parseFarmFoodInputKey(raw) === FARM_RICE_BALL_FOOD_ITEM_ID) return 'rice_ball';
  return raw;
}

/** 从剩余库存状态扣除一组原料（贪心、可连续调用）；整组原料全部足够才写回状态，任一原料不足回滚已做的内存扣减，避免失败任务留下半扣原料。 */
export function consumeWorkshopIngredients(state: WorkshopIngredientState, ingredients: WorkshopIngredientInput[]): { ok: true } | { ok: false; message: string } {
  const work: WorkshopIngredientState = {
    crops: state.crops.map((c) => ({ ...c })),
    food: new Map(Array.from(state.food.entries()).map(([id, rows]) => [id, rows.map((r) => ({ ...r }))])),
    workshop: new Map(state.workshop),
    cropAttributes: state.cropAttributes,
    deductions: new Map(Array.from(state.deductions.entries()).map(([k, d]) => [k, { ...d }])),
  };
  for (const ing of ingredients) {
    const qty = Math.max(0, Math.trunc(Number(ing.quantity) || 0));
    if (qty <= 0) continue;
    const key = slotKeyOf(ing);
    if (key === 'rice_ball') {
      let need = qty;
      const wHave = work.workshop.get('rice_ball') || 0;
      const useW = Math.min(need, wHave);
      if (useW > 0) { work.workshop.set('rice_ball', wHave - useW); addDeduction(work, { kind: 'workshop', productKey: 'rice_ball', quantity: useW }); need -= useW; }
      const rows = work.food.get(FARM_RICE_BALL_FOOD_ITEM_ID) || [];
      for (const row of rows) { if (need <= 0) break; const take = Math.min(need, row.remaining); if (take > 0) { row.remaining -= take; addDeduction(work, { kind: 'food', itemId: FARM_RICE_BALL_FOOD_ITEM_ID, quality: row.quality, quantity: take }); need -= take; } }
      if (need > 0) return { ok: false, message: `库存材料不足：稻叶白饭团还差 ${need} 个` };
      continue;
    }
    const foodId = parseFarmFoodInputKey(key);
    if (foodId != null) {
      let need = qty;
      const rows = work.food.get(foodId) || [];
      for (const row of rows) { if (need <= 0) break; const take = Math.min(need, row.remaining); if (take > 0) { row.remaining -= take; addDeduction(work, { kind: 'food', itemId: foodId, quality: row.quality, quantity: take }); need -= take; } }
      if (need > 0) return { ok: false, message: `食材不足：${cropNameOfKey(key)}还差 ${need} 个` };
      continue;
    }
    const attr = parseFarmWorkshopAttributeSlot(key);
    if (attr) {
      let need = qty;
      for (const crop of work.crops) {
        if (need <= 0) break;
        if (!crop.attributes.includes(attr)) continue;
        const take = Math.min(need, crop.remaining);
        if (take > 0) { crop.remaining -= take; addDeduction(work, { kind: 'crop', cropId: crop.cropId, quantity: take }); need -= take; }
      }
      if (need > 0) return { ok: false, message: `属性原料不足：${cropNameOfKey(key)}还差 ${need} 个` };
      continue;
    }
    const crop = work.crops.find((c) => c.cropKey === key);
    if (!crop) return { ok: false, message: `找不到作物配置：${cropNameOfKey(key)}` };
    if (crop.remaining < qty) return { ok: false, message: `${cropNameOfKey(key)}果实需要 ${qty} 个，还差 ${qty - crop.remaining} 个` };
    crop.remaining -= qty;
    addDeduction(work, { kind: 'crop', cropId: crop.cropId, quantity: qty });
  }
  state.crops = work.crops;
  state.food = work.food;
  state.workshop = work.workshop;
  state.deductions = work.deductions;
  return { ok: true };
}

export function workshopIngredientDeductStatements(db: D1Database, guildId: string, userId: string, state: WorkshopIngredientState): D1PreparedStatement[] {
  const out: D1PreparedStatement[] = [];
  for (const d of state.deductions.values()) {
    if (d.kind === 'crop') out.push(db.prepare("UPDATE farm_inventory SET quantity = quantity - ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND crop_id = ? AND quantity >= ?").bind(d.quantity, guildId, userId, d.cropId, d.quantity));
    else if (d.kind === 'workshop') out.push(db.prepare("UPDATE farm_workshop_inventory SET quantity = quantity - ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND product_key = ? AND quantity >= ?").bind(d.quantity, guildId, userId, d.productKey, d.quantity));
    else out.push(db.prepare("UPDATE farm_food_inventory SET quantity = quantity - ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND item_id = ? AND quality = ? AND quantity >= ?").bind(d.quantity, guildId, userId, d.itemId, d.quality, d.quantity));
  }
  return out;
}
