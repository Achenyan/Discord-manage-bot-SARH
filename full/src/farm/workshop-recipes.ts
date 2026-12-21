import { FARM_CROP_REGISTRY } from './crop-registry';
import { isFarmFoodInputKey, parseFarmFoodInputKey, FARM_RICE_BALL_FOOD_ITEM_ID, FARM_EGG_FOOD_ITEM_ID } from './food';
import { FARM_ORNAMENTAL_COST_KEYS, getFarmOrnamentalCropNameByStem } from './ornamental';
import { FARM_CROP_ATTRIBUTES, getFarmCropAttributeDef, type FarmCropAttribute } from './crops';
import type { FarmToolKind } from './catalog';
import type { FarmFoodEffectType } from './food-effects';
export const FARM_WORKSHOP_DEFAULT_STATION_KEY = 'brew_barrel';
export const FARM_WORKSHOP_UNKNOWN_FOOD_KEY = 'undescribable_food';
export const FARM_WORKSHOP_MAX_INPUT_ITEMS = 10;
/** 可直接当原料的作坊产物 key（稻叶白饭团，v162 注册为食材）。 */
export const FARM_WORKSHOP_MATERIAL_PRODUCT_KEYS: readonly string[] = ['rice_ball'];
export function isFarmWorkshopMaterialProductKey(key: unknown): boolean {
  return FARM_WORKSHOP_MATERIAL_PRODUCT_KEYS.includes(String(key ?? ''));
}
/** 上架为 FARM_FOOD 的稻叶白饭团（id=64）不享受通用食材等价，只认「旱稻酿酒」配方里显式的 rice_ball。 */
export const FARM_WORKSHOP_RESTRICTED_FOOD_ITEM_IDS: readonly number[] = [FARM_RICE_BALL_FOOD_ITEM_ID, FARM_EGG_FOOD_ITEM_ID];
export function isRestrictedFarmFoodInputKey(key: unknown): boolean {
  const id = parseFarmFoodInputKey(key);
  return id != null && FARM_WORKSHOP_RESTRICTED_FOOD_ITEM_IDS.includes(id);
}
export function restrictedFarmFoodInputKeyToIngredientKey(key: unknown): string {
  return parseFarmFoodInputKey(key) === FARM_RICE_BALL_FOOD_ITEM_ID ? 'rice_ball' : String(key ?? '');
}
/** 所有登记在作坊产品定义表中的产物统一携带的标签（粮食回收“生产制品”项目按此识别）。 */
export const FARM_WORKSHOP_PRODUCTION_TAG = 'production_goods';
export const FARM_WORKSHOP_PRODUCTION_TAG_NAME = '生产制品';
export const FARM_SHOP_PRODUCTION_CURRENCY = 'production_goods';
export type FarmWorkshopPropEffectType = 'TEXT_REVERSE' | 'LAFITE_TITLE' | 'HUOXINGWEN' | 'WUSU_STUTTER' | 'TAISA_TRANSLATOR' | 'UNDESCRIBABLE_FOOD' | 'QINGNIAO_BEER' | 'YONGCHUANG_BEER' | 'ASCENDED_SAKE';

export interface FarmWorkshopProductDef {
  key: string;
  name: string;
  icon: string;
  description: string;
  /** 领取后若进入道具背包，对应的道具 effect_type；未配置则进入作坊专用库存。 */
  propEffectType?: FarmWorkshopPropEffectType;
  /** 领取后若进入农具背包，对应的农场农具 tool_kind；未配置则按 propEffectType / 作坊库存处理。 */
  toolKind?: FarmToolKind;
  /** 可食用食物：领取进入 farm_food_inventory，名称需与隐藏 FARM_FOOD 商品行名称一致。 */
  foodEffectType?: FarmFoodEffectType;
}

export const FARM_WORKSHOP_PRODUCT_DEFS: FarmWorkshopProductDef[] = [
  { key: 'wine_bottle_foot_soak', name: '洗脚用红酒', icon: '/FSfarm/assets/brewing/wine_bottle_foot_soak.png', description: '酒厂作坊的产物，领取后放入道具背包：对指定的一个群友使用，使其下5次说话颠倒。', propEffectType: 'TEXT_REVERSE' },
  { key: 'wine_bottle_lafite_1944_82', name: '1944+82年拉菲', icon: '/FSfarm/assets/brewing/wine_bottle_lafite_1944_82.png', description: '酒厂作坊的产物，领取后放入道具背包：对指定的一个群友使用，使其获得@喝假酒吐身上了-10分钟。', propEffectType: 'LAFITE_TITLE' },
  { key: 'wine_bottle_manshanhong', name: '满山红葡萄酒', icon: '/FSfarm/assets/brewing/wine_bottle_manshanhong.png', description: '酒厂作坊的产物，领取后放入道具背包：对指定的一个群友使用，使其下5次说话变为火星文。', propEffectType: 'HUOXINGWEN' },
  { key: 'beer_bottle_qingniao', name: '青鸟啤酒', icon: '/FSfarm/assets/brewing/beer_bottle_qingniao.png', description: '对指定的一名群友使用，使其下一次使用的道具变为随机效果', propEffectType: 'QINGNIAO_BEER' },
  { key: 'beer_bottle_yongchuang', name: '勇闯地府', icon: '/FSfarm/assets/brewing/beer_bottle_yongchuang.png', description: '指定一个群友，使其发一张自己的讣告', propEffectType: 'YONGCHUANG_BEER' },
  { key: 'beer_bottle_wusu', name: '夺命大乌苏', icon: '/FSfarm/assets/brewing/beer_bottle_wusu.png', description: '对指定的一名群友使用，使其接下来5次成功改写的说话变成大舌头', propEffectType: 'WUSU_STUTTER' },
  { key: FARM_WORKSHOP_UNKNOWN_FOOD_KEY, name: '不可描述的食物', icon: '/FSfarm/assets/brewing/indescribable_food.png', description: '原料不匹配或差一点时出现的神秘产物，领取后直接放入道具背包。', propEffectType: 'UNDESCRIBABLE_FOOD' },
  { key: 'rice_ball', name: '稻叶白饭团', icon: '/FSfarm/assets/bigpot/rice_ball.png', description: '大锅产物：稻叶包着的白饭团。' },
  { key: 'heinz_ketchup', name: '亨氏番茄酱', icon: '/FSfarm/assets/bigpot/heinz_ketchup.png', description: '大锅产物：亨氏番茄酱。' },
  { key: 'stir_fried_cabbage', name: '炒白菜', icon: '/FSfarm/assets/bigpot/stir_fried_cabbage.png', description: '食用后，接下来5次种下的白菜最终产量×2。', foodEffectType: 'CABBAGE_PLANT_X2' },
  { key: 'jiuxian_koujiao_sake', name: '玖弦口嚼酒（剧毒之物）', icon: '/FSfarm/assets/bigpot/jiuxian_koujiao_sake.png', description: '消耗品：对普通作物任意生长阶段或普通巨大化使用，直接道具化并使当刻预计产量提高50%', toolKind: 'KOUJIAO_SAKE' },
  { key: 'japanese_sake', name: '日式清酒', icon: '/FSfarm/assets/bigpot/japanese_sake.png', description: '使指定一个群友下5次说话像大佐', propEffectType: 'TAISA_TRANSLATOR' },
  { key: 'ascended_sake', name: '升天·清酒', icon: '/FSfarm/assets/bigpot/ascended_sake.png', description: '指定一个群友，使其发一张自己的讣告', propEffectType: 'ASCENDED_SAKE' },
  { key: 'egg_fried_rice', name: '蛋炒饭', icon: '/FSfarm/assets/bigpot/egg_fried_rice.png', description: '食用后，接下来5次除草会使作物最终产量×1.5；红土地上每次施肥时同步触发。', foodEffectType: 'FRIED_RICE_WEED_X1_5' },
  { key: 'tomato_egg', name: '西红柿炒蛋', icon: '/FSfarm/assets/bigpot/tomato_egg.png', description: '食用后，接下来5次种下的西红柿（番茄）最终产量×1.5。', foodEffectType: 'TOMATO_PLANT_X1_5' },
  { key: 'scrambled_egg', name: '炒鸡蛋', icon: '/FSfarm/assets/bigpot/scrambled_egg.png', description: '食用后，接下来5次施肥的作物最终产量×1.25。', foodEffectType: 'SCRAMBLED_EGG_FERT_X1_25' },
];

export function getFarmWorkshopProductDef(key: string): FarmWorkshopProductDef | null {
  return FARM_WORKSHOP_PRODUCT_DEFS.find((p) => p.key === String(key || '')) || null;
}

export const FARM_WORKSHOP_ATTRIBUTE_SLOT_PREFIX = '@attr:';
export type FarmWorkshopCropAttributeMap = Record<string, readonly string[] | undefined>;
export function makeFarmWorkshopAttributeSlotKey(attribute: FarmCropAttribute): string {
  return `${FARM_WORKSHOP_ATTRIBUTE_SLOT_PREFIX}${attribute}`;
}
export function parseFarmWorkshopAttributeSlot(raw: unknown): FarmCropAttribute | null {
  const text = String(raw ?? '').trim();
  if (!text.startsWith(FARM_WORKSHOP_ATTRIBUTE_SLOT_PREFIX)) return null;
  return getFarmCropAttributeDef(text.slice(FARM_WORKSHOP_ATTRIBUTE_SLOT_PREFIX.length))?.key || null;
}
export function farmWorkshopIngredientAttribute(ingredient: { cropKey?: unknown; attribute?: unknown } | null | undefined): FarmCropAttribute | null {
  if (!ingredient) return null;
  if (ingredient.attribute != null && String(ingredient.attribute).trim() !== '') return getFarmCropAttributeDef(ingredient.attribute)?.key || null;
  return parseFarmWorkshopAttributeSlot(ingredient.cropKey);
}
export function farmWorkshopIngredientSlotKey(ingredient: { cropKey?: unknown; attribute?: unknown } | null | undefined): string {
  const attr = farmWorkshopIngredientAttribute(ingredient);
  return attr ? makeFarmWorkshopAttributeSlotKey(attr) : String(ingredient?.cropKey ?? '');
}

/** 所有作坊产物（无论最终放入道具背包还是作坊库存）都带“生产制品”标签。 */
export function getFarmWorkshopProductTags(key: string): string[] {
  return getFarmWorkshopProductDef(key) ? [FARM_WORKSHOP_PRODUCTION_TAG] : [];
}

export function getFarmWorkshopProductKeyByPropEffect(effectType: string): string | null {
  const effect = String(effectType || '').trim();
  return FARM_WORKSHOP_PRODUCT_DEFS.find((p) => p.propEffectType === effect)?.key || null;
}

export function isFarmWorkshopPropEffectType(effectType: string): boolean {
  return getFarmWorkshopProductKeyByPropEffect(effectType) !== null;
}

export interface FarmWorkshopSettings {
  workerHireCost: number;
  workerMax: number;
  workerDefault: number;
  unknownFoodDurationMinutes: number;
}

export interface FarmWorkshopStation {
  stationKey: string;
  name: string;
  description: string;
  icon: string;
  workingIcon?: string;
  unlockCostSeniority: number;
  sortOrder: number;
  enabled: boolean;
}

export interface FarmWorkshopIngredient {
  cropKey: string;
  /** 配方属性槽（仅配方定义可用）：该槽只接受带此 farm_crops.attributes 的作物果实。 */
  attribute?: FarmCropAttribute;
  quantity: number;
}

export interface FarmWorkshopOutput {
  productKey: string;
  weight: number;
}

export interface FarmWorkshopRecipe {
  id: number;
  recipeKey: string;
  stationKey: string;
  name: string;
  durationMinutes: number;
  ingredients: FarmWorkshopIngredient[];
  outputs: FarmWorkshopOutput[];
  enabled: boolean;
  sortOrder: number;
}

function num(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function cropNameOfKey(cropKey: string): string {
  const attribute = parseFarmWorkshopAttributeSlot(cropKey);
  if (attribute) return FARM_CROP_ATTRIBUTES.find((a) => a.key === attribute)?.name || attribute;
  if (parseFarmFoodInputKey(cropKey) === FARM_EGG_FOOD_ITEM_ID) return '鸡蛋';
  if (parseFarmFoodInputKey(cropKey) === FARM_RICE_BALL_FOOD_ITEM_ID) return '稻叶白饭团';
  return FARM_CROP_REGISTRY.find((c) => c.key === cropKey)?.name || getFarmOrnamentalCropNameByStem(cropKey) || getFarmWorkshopProductDef(cropKey)?.name || cropKey;
}

export function recipeProbabilityRows(recipe: FarmWorkshopRecipe): Array<{ productKey: string; weight: number; probabilityPct: number }> {
  const total = recipe.outputs.reduce((s, o) => s + Math.max(0, num(o.weight)), 0);
  return recipe.outputs.map((o) => ({ productKey: o.productKey, weight: o.weight, probabilityPct: total > 0 ? Math.round((Math.max(0, o.weight) / total) * 10000) / 100 : 0 }));
}

export type FarmWorkshopInputCheck = { ok: true; inputs: FarmWorkshopIngredient[]; total: number } | { ok: false; error: string };

/** 原料栏位：每种作物果实会按作物 key 聚合；合计最多 10 件。配方定义可用 allowAttributeSlots 加属性槽。 */
export function normalizeFarmWorkshopInputs(raw: unknown, opts: { allowAttributeSlots?: boolean } = {}): FarmWorkshopInputCheck {
  if (!Array.isArray(raw) || raw.length === 0) return { ok: false, error: '请先往原料栏位放入至少 1 件作物果实' };
  const map = new Map<string, number>();
  for (const row of raw as any[]) {
    const rawCropKey = String(row?.cropKey || '').trim();
    const rawAttribute = row?.attribute;
    const attribute = farmWorkshopIngredientAttribute(row);
    if (rawAttribute != null && String(rawAttribute).trim() !== '' && !attribute) return { ok: false, error: `未知的作物属性：${rawAttribute}` };
    if (attribute && !opts.allowAttributeSlots) return { ok: false, error: `未知的作物果实：${rawCropKey || '空'}` };
    let cropKey = rawCropKey;
    if (attribute) {
      if (rawCropKey && parseFarmWorkshopAttributeSlot(rawCropKey) !== attribute) return { ok: false, error: `属性原料格式错误：${rawCropKey}` };
      cropKey = makeFarmWorkshopAttributeSlotKey(attribute);
    } else if (!FARM_CROP_REGISTRY.some((c) => c.key === cropKey) && !FARM_ORNAMENTAL_COST_KEYS.includes(cropKey) && !isFarmFoodInputKey(cropKey) && !isFarmWorkshopMaterialProductKey(cropKey)) return { ok: false, error: `未知的作物果实：${cropKey || '空'}` };
    const qty = Number(row?.quantity);
    if (!Number.isFinite(qty) || !Number.isInteger(qty) || qty <= 0) return { ok: false, error: '原料数量必须是正整数' };
    map.set(cropKey, (map.get(cropKey) || 0) + qty);
  }
  const inputs = Array.from(map.entries()).map(([cropKey, quantity]) => {
    const attribute = parseFarmWorkshopAttributeSlot(cropKey);
    return attribute ? { cropKey, attribute, quantity } : { cropKey, quantity };
  });
  const total = inputs.reduce((s, i) => s + i.quantity, 0);
  if (total > FARM_WORKSHOP_MAX_INPUT_ITEMS) return { ok: false, error: `原料栏位最多放 ${FARM_WORKSHOP_MAX_INPUT_ITEMS} 件作物果实` };
  return { ok: true, inputs, total };
}

export interface FarmWorkshopOutcome {
  /** 实际产出配方产物时的配方 id；没命中/产出不可描述食物时为 null。 */
  recipeId: number | null;
  /** 对上的候选配方 id（即使按数量概率没命中）；没有候选时为 null。 */
  candidateRecipeId: number | null;
  productKey: string;
  quantity: number;
  /** 配方命中率（0-1），数量不足时为 数量/配方需要数量。 */
  hitChance: number;
}

/**
 * 原料匹配：精确原料槽只认同 key 材料；属性槽（@attr:vegetable 等）只接受 farm_crops.attributes 含该属性的作物果实。
 * 只有单一种类原料的配方允许按数量模糊判定；多种原料必须全部精确匹配（属性槽可由任意合格作物果实填）。
 */
export function resolveFarmWorkshopOutcome(
  recipes: FarmWorkshopRecipe[],
  inputs: FarmWorkshopIngredient[],
  random: number = Math.random(),
  cropAttributes: FarmWorkshopCropAttributeMap = {},
): FarmWorkshopOutcome {
  const inputMap = new Map<string, number>();
  for (const i of inputs) {
    const qty = Math.max(0, Math.trunc(Number(i.quantity) || 0));
    if (qty <= 0) continue;
    const attr = farmWorkshopIngredientAttribute(i);
    const key = attr ? makeFarmWorkshopAttributeSlotKey(attr) : restrictedFarmFoodInputKeyToIngredientKey(i.cropKey);
    inputMap.set(key, (inputMap.get(key) || 0) + qty);
  }
  const inputUnits: Array<{ key: string }> = [];
  for (const [key, qty] of inputMap) for (let i = 0; i < qty; i++) inputUnits.push({ key });
  const attrEligible = (key: string, attr: FarmCropAttribute): boolean => {
    const attrs = cropAttributes[key];
    return Array.isArray(attrs) && attrs.includes(attr);
  };
  const enabled = recipes.filter((r) => r.enabled && r.ingredients.length > 0 && r.outputs.length > 0);
  let candidate: FarmWorkshopRecipe | null = null;
  let hitChance = 0;
  const matchesExactly = (r: FarmWorkshopRecipe): boolean => {
    if (inputUnits.length === 0) return false;
    const needs: Array<{ exactKey?: string; attr?: FarmCropAttribute }> = [];
    for (const ing of r.ingredients) {
      const qty = Math.max(0, Math.trunc(Number(ing.quantity) || 0));
      const attr = farmWorkshopIngredientAttribute(ing);
      const exactKey = attr ? undefined : restrictedFarmFoodInputKeyToIngredientKey(ing.cropKey);
      for (let i = 0; i < qty; i++) needs.push(attr ? { attr } : { exactKey });
    }
    if (needs.length !== inputUnits.length) return false;
    const matchedInput = new Array<number>(inputUnits.length).fill(-1);
    const eligible = (need: { exactKey?: string; attr?: FarmCropAttribute }, unit: { key: string }): boolean => need.attr ? attrEligible(unit.key, need.attr) : unit.key === need.exactKey;
    const augment = (needIndex: number, seen: Set<number>): boolean => {
      for (let j = 0; j < inputUnits.length; j++) {
        if (seen.has(j) || !eligible(needs[needIndex], inputUnits[j])) continue;
        seen.add(j);
        if (matchedInput[j] === -1 || augment(matchedInput[j], seen)) { matchedInput[j] = needIndex; return true; }
      }
      return false;
    };
    for (let n = 0; n < needs.length; n++) if (!augment(n, new Set<number>())) return false;
    return true;
  };
  const exact = enabled.find((r) => matchesExactly(r));
  if (exact) {
    candidate = exact;
    hitChance = 1;
  } else {
    const totalQty = Array.from(inputMap.values()).reduce((sum, qty) => sum + qty, 0);
    const single = totalQty > 0 ? enabled.find((r) => {
      if (r.ingredients.length !== 1) return false;
      const attr = farmWorkshopIngredientAttribute(r.ingredients[0]);
      if (attr) {
        for (const [key, qty] of inputMap) if (qty > 0 && !attrEligible(key, attr)) return false;
        return true;
      }
      const needKey = restrictedFarmFoodInputKeyToIngredientKey(r.ingredients[0].cropKey);
      for (const [key, qty] of inputMap) if (qty > 0 && key !== needKey) return false;
      return true;
    }) : undefined;
    if (single) {
      candidate = single;
      const needQty = single.ingredients[0].quantity;
      hitChance = Math.max(0, Math.min(1, totalQty / Math.max(1, needQty)));
    }
  }
  if (!candidate) return { recipeId: null, candidateRecipeId: null, productKey: FARM_WORKSHOP_UNKNOWN_FOOD_KEY, quantity: 1, hitChance: 0 };
  const r = Math.max(0, Math.min(1, Number.isFinite(Number(random)) ? Number(random) : 0));
  if (r < hitChance) {
    const total = candidate.outputs.reduce((s, o) => s + Math.max(0, Number(o.weight) || 0), 0);
    if (total > 0) {
      let pick = Math.min(total - 1e-9, (r / hitChance) * total);
      for (const out of candidate.outputs) {
        const w = Math.max(0, Number(out.weight) || 0);
        if (pick < w) return { recipeId: candidate.id, candidateRecipeId: candidate.id, productKey: out.productKey, quantity: 1, hitChance };
        pick -= w;
      }
    }
  }
  return { recipeId: null, candidateRecipeId: candidate.id, productKey: FARM_WORKSHOP_UNKNOWN_FOOD_KEY, quantity: 1, hitChance };
}
