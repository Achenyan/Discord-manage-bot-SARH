import { FARM_CROP_REGISTRY } from './crop-registry';
export const FARM_WORKSHOP_DEFAULT_STATION_KEY = 'brew_barrel';
export const FARM_WORKSHOP_UNKNOWN_FOOD_KEY = 'undescribable_food';
export const FARM_WORKSHOP_MAX_INPUT_ITEMS = 10;
/** 所有登记在作坊产品定义表中的产物统一携带的标签（粮食回收“生产制品”项目按此识别）。 */
export const FARM_WORKSHOP_PRODUCTION_TAG = 'production_goods';
export const FARM_WORKSHOP_PRODUCTION_TAG_NAME = '生产制品';
export const FARM_SHOP_PRODUCTION_CURRENCY = 'production_goods';
export type FarmWorkshopPropEffectType = 'WINE_TRUNCATE' | 'LAFITE_TITLE' | 'HUOXINGWEN' | 'UNDESCRIBABLE_FOOD';

export interface FarmWorkshopProductDef {
  key: string;
  name: string;
  icon: string;
  description: string;
  /** 领取后若进入道具背包，对应的道具 effect_type；未配置则进入作坊专用库存。 */
  propEffectType?: FarmWorkshopPropEffectType;
}

export const FARM_WORKSHOP_PRODUCT_DEFS: FarmWorkshopProductDef[] = [
  { key: 'wine_bottle_foot_soak', name: '洗脚用红酒', icon: '/FSfarm/assets/brewing/wine_bottle_foot_soak.png', description: '酒厂作坊的产物，领取后放入道具背包：对指定的群友使用，使其下5次说话胡言乱语。', propEffectType: 'WINE_TRUNCATE' },
  { key: 'wine_bottle_lafite_1944_82', name: '1944+82年拉菲', icon: '/FSfarm/assets/brewing/wine_bottle_lafite_1944_82.png', description: '酒厂作坊的产物，领取后放入道具背包：对指定的一个群友使用，使其获得@喝假酒吐身上了-10分钟。', propEffectType: 'LAFITE_TITLE' },
  { key: 'wine_bottle_manshanhong', name: '满山红葡萄酒', icon: '/FSfarm/assets/brewing/wine_bottle_manshanhong.png', description: '酒厂作坊的产物，领取后放入道具背包：对指定的一个群友使用，使其下5次说话变为火星文。', propEffectType: 'HUOXINGWEN' },
  { key: FARM_WORKSHOP_UNKNOWN_FOOD_KEY, name: '不可描述的食物', icon: '/FSfarm/assets/brewing/indescribable_food.png', description: '原料不匹配或差一点时出现的神秘产物，领取后直接放入道具背包。', propEffectType: 'UNDESCRIBABLE_FOOD' },
];

export function getFarmWorkshopProductDef(key: string): FarmWorkshopProductDef | null {
  return FARM_WORKSHOP_PRODUCT_DEFS.find((p) => p.key === String(key || '')) || null;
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
  unlockCostSeniority: number;
  sortOrder: number;
  enabled: boolean;
}

export interface FarmWorkshopIngredient {
  cropKey: string;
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
  return FARM_CROP_REGISTRY.find((c) => c.key === cropKey)?.name || cropKey;
}

export function recipeProbabilityRows(recipe: FarmWorkshopRecipe): Array<{ productKey: string; weight: number; probabilityPct: number }> {
  const total = recipe.outputs.reduce((s, o) => s + Math.max(0, num(o.weight)), 0);
  return recipe.outputs.map((o) => ({ productKey: o.productKey, weight: o.weight, probabilityPct: total > 0 ? Math.round((Math.max(0, o.weight) / total) * 10000) / 100 : 0 }));
}

export type FarmWorkshopInputCheck = { ok: true; inputs: FarmWorkshopIngredient[]; total: number } | { ok: false; error: string };

/** 原料栏位：每种作物果实会按作物 key 聚合；合计最多 10 件。 */
export function normalizeFarmWorkshopInputs(raw: unknown): FarmWorkshopInputCheck {
  if (!Array.isArray(raw) || raw.length === 0) return { ok: false, error: '请先往原料栏位放入至少 1 件作物果实' };
  const map = new Map<string, number>();
  for (const row of raw as any[]) {
    const cropKey = String(row?.cropKey || '').trim();
    if (!FARM_CROP_REGISTRY.some((c) => c.key === cropKey)) return { ok: false, error: `未知的作物果实：${cropKey || '空'}` };
    const qty = Number(row?.quantity);
    if (!Number.isFinite(qty) || !Number.isInteger(qty) || qty <= 0) return { ok: false, error: '原料数量必须是正整数' };
    map.set(cropKey, (map.get(cropKey) || 0) + qty);
  }
  const inputs = Array.from(map.entries()).map(([cropKey, quantity]) => ({ cropKey, quantity }));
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

/** 当前只有单一种类原料的配方允许按数量模糊判定；多种原料的配方必须完全匹配才命中。 */
export function resolveFarmWorkshopOutcome(recipes: FarmWorkshopRecipe[], inputs: FarmWorkshopIngredient[], random: number = Math.random()): FarmWorkshopOutcome {
  const inputMap = new Map(inputs.map((i) => [i.cropKey, i.quantity]));
  const enabled = recipes.filter((r) => r.enabled && r.ingredients.length > 0 && r.outputs.length > 0);
  let candidate: FarmWorkshopRecipe | null = null;
  let hitChance = 0;
  const exact = enabled.find((r) => r.ingredients.length === inputMap.size && r.ingredients.every((i) => inputMap.get(i.cropKey) === i.quantity));
  if (exact) {
    candidate = exact;
    hitChance = 1;
  } else if (inputMap.size === 1) {
    const [cropKey, qty] = Array.from(inputMap.entries())[0];
    const single = enabled.find((r) => r.ingredients.length === 1 && r.ingredients[0].cropKey === cropKey);
    if (single) {
      candidate = single;
      hitChance = Math.max(0, Math.min(1, qty / Math.max(1, single.ingredients[0].quantity)));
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
