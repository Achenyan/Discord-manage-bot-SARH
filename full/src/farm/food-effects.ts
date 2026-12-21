/** FS农场 · 可食用食物与食物效果：复用 farm_food_inventory 食物背包，全局仅一个生效效果，新食用覆盖旧效果。 */
import type { Env } from '../types';

export const FARM_FOOD_EFFECT_TABLE = 'farm_food_effects';
export const FARM_EDIBLE_FOOD_USES = 5;
export type FarmFoodEffectType = 'CABBAGE_PLANT_X2' | 'FRIED_RICE_WEED_X1_5' | 'TOMATO_PLANT_X1_5' | 'SCRAMBLED_EGG_FERT_X1_25';
export type FarmFoodEffectKind = 'plant' | 'weed' | 'fertilize';
export type FarmFoodQualityKey = 'vomit' | 'unpalatable' | 'mixed' | 'normal' | 'fragrant' | 'delicious' | 'shop_ready' | 'stir_king' | 'perfect';

export interface FarmFoodQualityDef {
  key: FarmFoodQualityKey;
  name: string;
  colorName: string;
  color: string;
  multiplier: number;
  weight: number;
}

/** 品质从差到好；概率权重按用户给定数值（总和91）。品质影响最终倍率与实际可用次数（5×品质倍率向下取整）。 */
export const FARM_FOOD_QUALITIES: readonly FarmFoodQualityDef[] = [
  { key: 'vomit', name: '呕吐物', colorName: '黑色', color: '#111111', multiplier: 0, weight: 10 },
  { key: 'unpalatable', name: '难以下咽', colorName: '灰色', color: '#808080', multiplier: 0.25, weight: 10 },
  { key: 'mixed', name: '差强人意', colorName: '淡灰色', color: '#b8b8b8', multiplier: 0.75, weight: 15 },
  { key: 'normal', name: '还算正常', colorName: '白色', color: '#ffffff', multiplier: 1, weight: 15 },
  { key: 'fragrant', name: '香喷喷', colorName: '绿色', color: '#2e9b4f', multiplier: 1.25, weight: 15 },
  { key: 'delicious', name: '好吃', colorName: '蓝色', color: '#2f7ed8', multiplier: 1.5, weight: 10 },
  { key: 'shop_ready', name: '可以开店了', colorName: '紫色', color: '#8e44ad', multiplier: 1.75, weight: 10 },
  { key: 'stir_king', name: '炒王', colorName: '橙色', color: '#e67e22', multiplier: 2, weight: 5 },
  { key: 'perfect', name: '色香味俱全', colorName: '红色', color: '#d93025', multiplier: 3, weight: 1 },
];
export const FARM_FOOD_QUALITY_TOTAL_WEIGHT = FARM_FOOD_QUALITIES.reduce((sum, q) => sum + q.weight, 0);

export function getFarmFoodQuality(key: unknown): FarmFoodQualityDef {
  const code = String(key ?? '').trim();
  return FARM_FOOD_QUALITIES.find((q) => q.key === code) || FARM_FOOD_QUALITIES.find((q) => q.key === 'normal')!;
}
/** 按 黑10/灰10/淡灰15/白15/绿15/蓝10/紫10/橙5/红1 加权随机。 */
export function rollFarmFoodQuality(random: () => number = Math.random): FarmFoodQualityDef {
  const raw = Number(random());
  const r = Number.isFinite(raw) ? Math.min(0.999999999, Math.max(0, raw)) : 0;
  let roll = r * FARM_FOOD_QUALITY_TOTAL_WEIGHT;
  for (const q of FARM_FOOD_QUALITIES) {
    if (roll < q.weight) return q;
    roll -= q.weight;
  }
  return FARM_FOOD_QUALITIES[FARM_FOOD_QUALITIES.length - 1];
}
export function getFarmEdibleFoodEffective(def: FarmEdibleFoodDef, quality: FarmFoodQualityDef): { uses: number; multiplier: number } {
  return { uses: Math.max(0, Math.floor(def.uses * quality.multiplier)), multiplier: def.multiplier * quality.multiplier };
}
export function describeFarmEdibleFoodEffect(def: FarmEdibleFoodDef, quality: FarmFoodQualityDef): string {
  const eff = getFarmEdibleFoodEffective(def, quality);
  if (eff.uses <= 0) return `品质「${quality.name}（${quality.colorName}）」效果×${quality.multiplier}，食用后不会获得效果。`;
  const mult = Number(eff.multiplier.toFixed(4));
  if (def.kind === 'plant') {
    const crop = def.cropKey === 'cabbage' ? '白菜' : def.cropKey === 'tomato' ? '西红柿（番茄）' : '指定作物';
    return `食用后，接下来${eff.uses}次种下的${crop}最终产量×${mult}。`;
  }
  if (def.kind === 'weed') return `食用后，接下来${eff.uses}次除草会使作物最终产量×${mult}；红土地上每次施肥时同步触发。`;
  return `食用后，接下来${eff.uses}次施肥的作物最终产量×${mult}。`;
}

export interface FarmEdibleFoodDef {
  productKey: string;
  name: string;
  effectType: FarmFoodEffectType;
  kind: FarmFoodEffectKind;
  cropKey: string;
  uses: number;
  multiplier: number;
  description: string;
  icon: string;
}

export const FARM_EDIBLE_FOOD_DEFS: readonly FarmEdibleFoodDef[] = [
  { productKey: 'stir_fried_cabbage', name: '炒白菜', effectType: 'CABBAGE_PLANT_X2', kind: 'plant', cropKey: 'cabbage', uses: 5, multiplier: 2, description: '食用后，接下来5次种下的白菜最终产量×2。', icon: '/FSfarm/assets/bigpot/stir_fried_cabbage.png' },
  { productKey: 'egg_fried_rice', name: '蛋炒饭', effectType: 'FRIED_RICE_WEED_X1_5', kind: 'weed', cropKey: '', uses: 5, multiplier: 1.5, description: '食用后，接下来5次除草会使作物最终产量×1.5；红土地上每次施肥时同步触发。', icon: '/FSfarm/assets/bigpot/egg_fried_rice.png' },
  { productKey: 'tomato_egg', name: '西红柿炒蛋', effectType: 'TOMATO_PLANT_X1_5', kind: 'plant', cropKey: 'tomato', uses: 5, multiplier: 1.5, description: '食用后，接下来5次种下的西红柿（番茄）最终产量×1.5。', icon: '/FSfarm/assets/bigpot/tomato_egg.png' },
  { productKey: 'scrambled_egg', name: '炒鸡蛋', effectType: 'SCRAMBLED_EGG_FERT_X1_25', kind: 'fertilize', cropKey: '', uses: 5, multiplier: 1.25, description: '食用后，接下来5次施肥的作物最终产量×1.25。', icon: '/FSfarm/assets/bigpot/scrambled_egg.png' },
];

export function getFarmEdibleFoodDefByName(name: unknown): FarmEdibleFoodDef | null {
  const text = String(name ?? '').trim();
  return FARM_EDIBLE_FOOD_DEFS.find((d) => d.name === text) || null;
}
export function getFarmEdibleFoodDefByProductKey(key: unknown): FarmEdibleFoodDef | null {
  const text = String(key ?? '').trim();
  return FARM_EDIBLE_FOOD_DEFS.find((d) => d.productKey === text) || null;
}
export function getFarmFoodEffectDef(effectType: unknown): FarmEdibleFoodDef | null {
  const code = String(effectType ?? '').trim();
  return FARM_EDIBLE_FOOD_DEFS.find((d) => d.effectType === code) || null;
}

/** 已写入地块的最终产量倍率；非法/旧数据回落 1。 */
export function normalizeFarmFoodYieldMultiplier(raw: unknown): number {
  if (raw === null || raw === undefined || raw === '') return 1;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 1;
}
/** 在现有最终产量（全部加成、向下取整后）再乘食物倍率，向下取整至少 1；原产量为 0 仍为 0。 */
export function applyFarmFoodYieldMultiplier(amount: unknown, multiplier: unknown): number {
  const base = Math.trunc(Number(amount) || 0);
  if (base <= 0) return 0;
  return Math.floor(base * normalizeFarmFoodYieldMultiplier(multiplier));
}

export interface FarmActiveFoodEffect {
  effectType: FarmFoodEffectType;
  remaining: number;
  multiplier: number;
  def: FarmEdibleFoodDef;
}

export async function getFarmFoodEffect(db: D1Database, guildId: string, userId: string): Promise<FarmActiveFoodEffect | null> {
  const row = await db.prepare('SELECT effect_type, remaining, multiplier FROM farm_food_effects WHERE guild_id = ? AND user_id = ?')
    .bind(guildId, userId).first<{ effect_type?: string; remaining?: number; multiplier?: number }>().catch(() => null);
  const remaining = Math.max(0, Math.trunc(Number(row?.remaining) || 0));
  const def = getFarmFoodEffectDef(row?.effect_type);
  if (!def || remaining <= 0) return null;
  return { effectType: def.effectType, remaining, multiplier: normalizeFarmFoodYieldMultiplier(row?.multiplier), def };
}

/** 食用一个可食用食物：扣 1 个对应食物，并把该用户唯一生效效果覆盖为 5 次。 */
export async function eatFarmFood(
  env: Env,
  guildId: string,
  userId: string,
  itemIdRaw: unknown,
  qualityRaw: unknown = 'normal',
): Promise<{ ok: boolean; message: string; effect?: { effectType: FarmFoodEffectType; label: string; remaining: number; multiplier: number; description: string; qualityKey: FarmFoodQualityKey; qualityName: string; qualityColor: string } }> {
  const itemId = Math.trunc(Number(itemIdRaw) || 0);
  if (!(itemId > 0)) return { ok: false, message: '无效的食物' };
  const quality = getFarmFoodQuality(qualityRaw);
  const row = await env.DB.prepare(`SELECT f.item_id AS item_id, f.quantity AS quantity, COALESCE(i.name, '食材') AS name
      FROM farm_food_inventory f
      LEFT JOIN seniority_shop_items i ON i.id = f.item_id AND i.guild_id = f.guild_id AND i.shop_key = 'farm' AND i.item_type = 'FARM_FOOD'
      WHERE f.guild_id = ? AND f.user_id = ? AND f.item_id = ? AND f.quality = ? AND f.quantity > 0`)
    .bind(guildId, userId, itemId, quality.key).first<{ item_id?: number; quantity?: number; name?: string }>();
  if (!row) return { ok: false, message: '食物不足或已经吃完了' };
  const def = getFarmEdibleFoodDefByName(row.name);
  if (!def) return { ok: false, message: `「${row.name || '食材'}」仍仅作食材，不能直接食用` };
  const effective = getFarmEdibleFoodEffective(def, quality);
  const results = await env.DB.batch([
    env.DB.prepare(`UPDATE farm_food_inventory SET quantity = quantity - 1, updated_at = datetime('now')
      WHERE guild_id = ? AND user_id = ? AND item_id = ? AND quality = ? AND quantity > 0 RETURNING quantity`).bind(guildId, userId, itemId, quality.key),
    env.DB.prepare(`INSERT INTO farm_food_effects (guild_id, user_id, effect_type, remaining, multiplier, updated_at)
      SELECT ?, ?, ?, ?, ?, datetime('now') WHERE changes() = 1
      ON CONFLICT(guild_id, user_id) DO UPDATE SET effect_type = excluded.effect_type, remaining = excluded.remaining, multiplier = excluded.multiplier, updated_at = datetime('now')`)
      .bind(guildId, userId, def.effectType, effective.uses, effective.multiplier),
  ]);
  const changed = Number((results[0]?.meta as { changes?: number } | undefined)?.changes || 0);
  if (changed < 1) return { ok: false, message: '食物不足或已经吃完了' };
  return {
    ok: true,
    message: effective.uses > 0
      ? `食用「${def.name}·${quality.name}」成功：效果×${effective.multiplier}，剩余 ${effective.uses} 次。`
      : `食用「${def.name}·${quality.name}」成功，但品质为${quality.name}（${quality.colorName}），效果×0，未获得效果。`,
    effect: { effectType: def.effectType, label: def.name, remaining: effective.uses, multiplier: effective.multiplier, description: def.description, qualityKey: quality.key, qualityName: quality.name, qualityColor: quality.color },
  };
}
