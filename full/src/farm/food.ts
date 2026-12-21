/** FS农场 · 食材：供销社新分类的通用食材背包与「等同作物果实」的作坊原料键。 */
import { getFarmFoodQuality, type FarmFoodQualityKey } from './food-effects';
export const FARM_FOOD_ITEM_TYPE = 'FARM_FOOD';
export const FARM_FOOD_INPUT_PREFIX = 'food:';
/** 稻叶白饭团在 seniority_shop_items 的 FARM_FOOD 商品 id（v162 注册）。 */
export const FARM_RICE_BALL_FOOD_ITEM_ID = 64;
export const FARM_EGG_FOOD_ITEM_ID = 65;

export function makeFarmFoodInputKey(itemId: number): string {
  return `${FARM_FOOD_INPUT_PREFIX}${Math.max(0, Math.trunc(Number(itemId) || 0))}`;
}

export function parseFarmFoodInputKey(raw: unknown): number | null {
  const m = /^food:(\d+)$/.exec(String(raw ?? '').trim());
  if (!m) return null;
  const id = Number(m[1]);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function isFarmFoodInputKey(raw: unknown): boolean {
  return parseFarmFoodInputKey(raw) !== null;
}

export interface FarmFoodInventoryRow {
  itemId: number;
  name: string;
  emoji: string;
  quantity: number;
  quality: FarmFoodQualityKey;
}

/** 独立「食材背包」：只列数量 >0 的食材；名称/符号来自 seniority_shop_items 当前配置。 */
export async function listFarmFoodInventory(db: D1Database, guildId: string, userId: string): Promise<FarmFoodInventoryRow[]> {
  const r = await db
    .prepare(`SELECT f.item_id AS itemId, f.quantity AS quantity, f.quality AS quality,
        COALESCE(i.name, '食材') AS name, COALESCE(i.seed_emoji, '') AS emoji
      FROM farm_food_inventory f
      LEFT JOIN seniority_shop_items i ON i.id = f.item_id AND i.guild_id = f.guild_id
      WHERE f.guild_id = ? AND f.user_id = ? AND f.quantity > 0
      ORDER BY f.item_id ASC, f.quality ASC`)
    .bind(guildId, userId)
    .all<FarmFoodInventoryRow>();
  return (r.results ?? []).map((x) => ({
    itemId: Number(x.itemId) || 0,
    name: String(x.name || '食材'),
    emoji: String(x.emoji || ''),
    quantity: Math.max(0, Math.trunc(Number(x.quantity) || 0)),
    quality: getFarmFoodQuality(x.quality).key,
  }));
}

export async function addFarmFoodInventory(db: D1Database, guildId: string, userId: string, itemId: number, delta: number, qualityRaw: unknown = 'normal'): Promise<number> {
  const d = Math.trunc(Number(delta) || 0);
  const quality = getFarmFoodQuality(qualityRaw).key;
  const row = await db
    .prepare(`INSERT INTO farm_food_inventory (guild_id, user_id, item_id, quality, quantity, updated_at)
      VALUES (?, ?, ?, ?, MAX(0, ?), datetime('now'))
      ON CONFLICT(guild_id, user_id, item_id, quality) DO UPDATE SET quantity = MAX(0, quantity + ?), updated_at = datetime('now')
      RETURNING quantity`)
    .bind(guildId, userId, itemId, quality, d, d)
    .first<{ quantity?: number }>();
  return Number(row?.quantity ?? 0);
}
