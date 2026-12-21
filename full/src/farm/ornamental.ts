/** FS农场 · 观赏作物：花坛专属、六阶段、无巨大化。 */
import type { FarmCrop } from './crops';

export const FARM_ORNAMENTAL_STAGES = ['seed', 'seedling', 'growing', 'flowering', 'fruiting', 'wilted'] as const;
export type FarmOrnamentalStage = (typeof FARM_ORNAMENTAL_STAGES)[number];

export function isFarmOrnamentalCrop(crop: { ornamental?: unknown } | null | undefined): boolean {
  return Number(crop?.ornamental) === 1;
}

/**
 * 可施肥阶段上限（stageIndex 小于该值才可施肥）：
 * 普通作物结果期（3）起不可用；观赏作物到结果期（4）起不可用（种子/幼苗/生长/花期可施肥）。
 */
export function getFarmFertilizableStageLimit(crop: Pick<FarmCrop, 'ornamental'> | null | undefined): number {
  return isFarmOrnamentalCrop(crop) ? 4 : 3;
}

export function isFarmWeatherAffectableStage(crop: Pick<FarmCrop, 'ornamental'> | null | undefined, stageIndex: number): boolean {
  return stageIndex < getFarmFertilizableStageLimit(crop);
}

/** 可采收阶段：普通作物=结果期（3）；观赏作物=花期(3)/结果期(4)/枯萎期(5)。 */
export function isFarmHarvestableStage(crop: Pick<FarmCrop, 'ornamental'> | null | undefined, stageIndex: number): boolean {
  if (isFarmOrnamentalCrop(crop)) return stageIndex >= 3 && stageIndex <= 5;
  return stageIndex >= 3;
}

export function isFarmTerminalStage(crop: Pick<FarmCrop, 'ornamental'> | null | undefined, stageIndex: number): boolean {
  return isFarmOrnamentalCrop(crop) ? stageIndex >= 5 : stageIndex >= 3;
}

/** 可偷取阶段：普通作物=结果期（3）；观赏作物只偷结果期（4）。 */
export function isFarmStealableStage(crop: Pick<FarmCrop, 'ornamental'> | null | undefined, stageIndex: number): boolean {
  return isFarmOrnamentalCrop(crop) ? stageIndex === 4 : stageIndex >= 3;
}

export type FarmOrnamentalHarvestKind = 'bouquet' | 'seeds' | 'rotten';

/** 观赏作物在各可采收阶段的产出类型；其他阶段/普通作物返回 null。 */
export function getFarmOrnamentalHarvestKind(crop: Pick<FarmCrop, 'ornamental'> | null | undefined, stageIndex: number): FarmOrnamentalHarvestKind | null {
  if (!isFarmOrnamentalCrop(crop)) return null;
  if (stageIndex === 3) return 'bouquet';
  if (stageIndex === 4) return 'seeds';
  if (stageIndex === 5) return 'rotten';
  return null;
}

/** 观赏作物果实名（作物果实：玫瑰花束 / 风信子花束 / 绣球花束）；普通作物回退为「作物名果实」。 */
export function getFarmCropFruitName(crop: { name?: unknown; fruit_name?: unknown } | null | undefined): string {
  const raw = String(crop?.fruit_name || '').trim();
  if (raw) return raw;
  return `${String(crop?.name || '作物')}果实`;
}

const FARM_ORNAMENTAL_STEMS: Record<string, string> = {
  红玫瑰花: 'red_rose',
  天蓝色风信子: 'blue_hyacinth',
  粉绣球花: 'pink_hydrangea',
};
const FARM_ORNAMENTAL_NAMES_BY_STEM: Record<string, string> = { red_rose: '红玫瑰花', blue_hyacinth: '天蓝色风信子', pink_hydrangea: '粉绣球花' };
const FARM_ORNAMENTAL_FRUIT_BY_STEM: Record<string, string> = { red_rose: '玫瑰花束', blue_hyacinth: '风信子花束', pink_hydrangea: '绣球花束' };
/** 观赏作物在科技树消耗品 cropKey 中使用的稳定键（red_rose / blue_hyacinth / pink_hydrangea）。 */
export const FARM_ORNAMENTAL_COST_KEYS: string[] = ['red_rose', 'blue_hyacinth', 'pink_hydrangea'];

export function getFarmOrnamentalCropNameByStem(stem: unknown): string {
  return FARM_ORNAMENTAL_NAMES_BY_STEM[String(stem || '').trim()] || '';
}

export function getFarmOrnamentalFruitNameByStem(stem: unknown): string {
  return FARM_ORNAMENTAL_FRUIT_BY_STEM[String(stem || '').trim()] || '';
}

/** 初始即可在供销社购买的观赏作物种子（其余观赏种子需土地改造树「园艺爱好者」节点解锁）。 */
export const FARM_ORNAMENTAL_DEFAULT_SHOP_SEED_NAMES: readonly string[] = ['红玫瑰花'];
export const FARM_ORNAMENTAL_SEED_UNLOCK_NODE_NAME = '土地改造 · 园艺爱好者 Ⅰ';

/** 观赏作物种子是否因科技树未解锁而不可购买（普通作物种子恒 false）。 */
export function isFarmOrnamentalSeedLocked(cropName: unknown, unlockedNames: Iterable<string> | null | undefined): boolean {
  const name = String(cropName || '').trim();
  if (!FARM_ORNAMENTAL_STEMS[name]) return false;
  if (FARM_ORNAMENTAL_DEFAULT_SHOP_SEED_NAMES.includes(name)) return false;
  for (const n of unlockedNames || []) if (String(n).trim() === name) return false;
  return true;
}

export function getFarmOrnamentalSeedLockMessage(): string {
  return `需解锁「${FARM_ORNAMENTAL_SEED_UNLOCK_NODE_NAME}」`;
}

export function getFarmOrnamentalStem(crop: { name?: unknown } | null | undefined): string {
  return FARM_ORNAMENTAL_STEMS[String(crop?.name || '').trim()] || '';
}

export function getFarmOrnamentalStageImagePath(crop: { name?: unknown; ornamental?: unknown } | null | undefined, stageIndex: number): string {
  const stem = getFarmOrnamentalStem(crop);
  if (!stem) return '';
  const suffix = ['01_seed', '02_seedling', '03_growing', '04_flowering', '05_fruiting', 'wilted'][stageIndex];
  return suffix ? `/FSfarm/assets/ornamental/${stem}_${suffix}.png` : '';
}

export function getFarmOrnamentalSeedIconPath(crop: { name?: unknown } | null | undefined): string {
  const stem = getFarmOrnamentalStem(crop);
  return stem ? `/FSfarm/assets/ornamental/${stem}_01_seed.png` : '';
}

export function getFarmOrnamentalFruitIconPath(crop: { name?: unknown } | null | undefined): string {
  const stem = getFarmOrnamentalStem(crop);
  return stem ? `/FSfarm/assets/ornamental/${stem}_harvest.png` : '';
}

/** 结果期采收：奖励「最终预计花束产量 ×2」的同类种子（紧接成功清地 changes()=1 原子入账）。 */
export function buildFarmOrnamentalSeedGrantStatement(db: D1Database, guildId: string, userId: string, cropId: number, quantity: number): D1PreparedStatement {
  const qty = Math.max(0, Math.trunc(Number(quantity) || 0));
  return db.prepare(`INSERT INTO farm_seeds (guild_id, user_id, crop_id, quantity, updated_at)
    SELECT ?, ?, ?, ?, datetime('now') WHERE changes() = 1
    ON CONFLICT(guild_id, user_id, crop_id) DO UPDATE SET quantity = quantity + excluded.quantity, updated_at = datetime('now')`)
    .bind(guildId, userId, cropId, qty);
}

/** 枯萎期采收：奖励农具「腐烂花朵」（放在肥料一栏）。 */
export function buildFarmOrnamentalRottenGrantStatement(db: D1Database, guildId: string, userId: string, itemId: number, quantity = 1): D1PreparedStatement {
  const qty = Math.max(1, Math.trunc(Number(quantity) || 1));
  return db.prepare(`INSERT INTO farm_tool_inventory (guild_id, user_id, item_id, quantity, updated_at)
    SELECT ?, ?, ?, ?, datetime('now') WHERE changes() = 1
    ON CONFLICT(guild_id, user_id, item_id) DO UPDATE SET quantity = quantity + excluded.quantity, updated_at = datetime('now')`)
    .bind(guildId, userId, itemId, qty);
}

/** 腐烂花朵的商品 ID（seniority_shop_items 中 shop_key=farm / FARM_TOOL / FERTILIZER / 名称=腐烂花朵）。 */
export async function getFarmRottenFlowerItemId(db: D1Database, guildId: string): Promise<number> {
  const row = await db.prepare("SELECT id FROM seniority_shop_items WHERE guild_id = ? AND shop_key = 'farm' AND item_type = 'FARM_TOOL' AND tool_kind = 'FERTILIZER' AND name = '腐烂花朵' LIMIT 1")
    .bind(guildId).first<{ id?: number }>().catch(() => null);
  return Number(row?.id) || 0;
}
