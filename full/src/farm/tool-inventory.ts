import { getGigantamaxRecipeState } from './gigantamax-recipe';
/** FS农场 · 农具背包、可用肥料与极巨化配方查询。 */
import { Env } from '../types';
import { FARM_GOLD_HOE_COMPOST_PCT } from '../farm-exhibit';
import { FARM_GIGANTAMAX_BLOCKS } from '../farm-gigantamax';
import { FarmCrop, listFarmCrops } from './crops';
import { FARM_LANDS, FarmLandDef, getFarmLand, getFarmPlayer } from './foundation';
import { FARM_SLOT_COUNT, FarmPlot, FarmPlotBuff, getFarmCompostBonusPct, isGoldenFarmCompost } from './growth';
import { listFarmPlotBuffs, listFarmPlots } from './plot-repository';
export interface FarmToolInventoryRow {
  item_id: number;
  quantity: number;
}

export async function addFarmToolInventory(db: D1Database, guildId: string, userId: string, itemId: number, delta: number): Promise<number> {
  const d = Math.trunc(Number(delta) || 0);
  const row = await db
    .prepare("INSERT INTO farm_tool_inventory (guild_id, user_id, item_id, quantity, updated_at) VALUES (?, ?, ?, MAX(0, ?), datetime('now')) ON CONFLICT(guild_id, user_id, item_id) DO UPDATE SET quantity = MAX(0, quantity + ?), updated_at = datetime('now') RETURNING quantity")
    .bind(guildId, userId, itemId, d, d)
    .first<{ quantity: number }>();
  return Number(row?.quantity ?? 0);
}

export async function listFarmToolInventory(db: D1Database, guildId: string, userId: string): Promise<FarmToolInventoryRow[]> {
  const r = await db
    .prepare('SELECT item_id, quantity FROM farm_tool_inventory WHERE guild_id = ? AND user_id = ? AND quantity > 0 ORDER BY item_id ASC')
    .bind(guildId, userId)
    .all<FarmToolInventoryRow>();
  return r.results ?? [];
}

export interface OwnedFarmFertilizer {
  item_id: number;
  quantity: number;
  name: string;
  emoji: string;
  growth_minutes: number;
  yield_pct: number;
}

/** 用户背包里可用的肥料（关联农场商店 FARM_TOOL / FERTILIZER 商品，按商品排序） */
export async function listOwnedFertilizers(env: Env, guildId: string, userId: string): Promise<OwnedFarmFertilizer[]> {
  const r = await env.DB
    .prepare(
      `SELECT inv.item_id AS item_id, inv.quantity AS quantity, i.name AS name, i.tool_emoji AS emoji, i.tool_growth_minutes AS growth_minutes, i.tool_yield_pct AS yield_pct
         FROM farm_tool_inventory inv
         JOIN seniority_shop_items i ON i.id = inv.item_id
        WHERE inv.guild_id = ? AND inv.user_id = ? AND inv.quantity > 0
          AND i.guild_id = ? AND i.shop_key = 'farm' AND i.item_type = 'FARM_TOOL' AND i.tool_kind = 'FERTILIZER'
        ORDER BY i.sort_order ASC, i.id ASC`
    )
    .bind(guildId, userId, guildId)
    .all<OwnedFarmFertilizer>();
  return (r.results ?? []).map((x) => ({
    item_id: Number(x.item_id),
    quantity: Number(x.quantity) || 0,
    name: String(x.name || ''),
    emoji: String(x.emoji || ''),
    growth_minutes: Math.max(0, Math.trunc(Number(x.growth_minutes) || 0)),
    yield_pct: Math.max(0, Math.trunc(Number(x.yield_pct) || 0)),
  }));
}



/**
 * 对指定地块使用一个肥料：消耗背包 1 个，每个生长阶段仅可使用一次任意肥料；结果期不可用。
 * - 生长增快 x 分钟：按基础生长分钟直接跳过进度，可跨阶段
 * - 产量提升 x%：累加到该作物 final 产量加成（加法叠加）
 */
/**
 * 网页/界面提示用纯函数：只使用调用方已经读取的地块、作物、沤肥加成与判定记录计算
 * 极巨化配方下一环肥料（28→29→30）。不发任何 D1 查询，非合格中心格返回 null。
 */
export function getFarmGigantamaxNextFertilizerFromState(
  slot: number,
  plots: FarmPlot[],
  crops: FarmCrop[],
  buffPctBySlot: ArrayLike<number>,
  rolls: Array<{ block_key: string; crop_id: number; plot_ids: string }>,
  land: FarmLandDef,
  nowMs: number = Date.now(),
  buffGoldenBySlot?: ArrayLike<number>
): number | null {
  const block = FARM_GIGANTAMAX_BLOCKS.find(b => b.centerSlot === slot);
  const map = new Map(plots.map(p => [Number(p.slot), p]));
  const crop = crops.find(c => Number(c.id) === Number(map.get(slot)?.crop_id));
  if (!block || !crop) return null;
  const state = getGigantamaxRecipeState(slot, map, crop, s => buffGoldenBySlot
    ? Number(buffGoldenBySlot[s]) === 1
    : Number(buffPctBySlot[s]) === FARM_GOLD_HOE_COMPOST_PCT,
    land, nowMs, rolls.find(r => r.block_key === block.key));
  return state?.ready && !state.broken ? state.nextId : null;
}

/** Discord 菜单等无预加载上下文的入口：批量读取一次状态后复用纯函数计算。 */
export async function getFarmGigantamaxNextFertilizer(env: Env, guildId: string, userId: string, slot: number): Promise<number | null> {
  try {
    if (!FARM_GIGANTAMAX_BLOCKS.some((b) => b.centerSlot === slot)) return null;
    const [plots, owner, crops, buffRows, rollsRes] = await Promise.all([
      listFarmPlots(env.DB, guildId, userId).catch(() => [] as FarmPlot[]),
      getFarmPlayer(env.DB, guildId, userId).catch(() => null),
      listFarmCrops(env.DB, guildId).catch(() => [] as FarmCrop[]),
      listFarmPlotBuffs(env.DB, guildId, userId).catch(() => [] as FarmPlotBuff[]),
      env.DB.prepare('SELECT block_key, crop_id, plot_ids FROM farm_gigantamax_rolls WHERE guild_id = ? AND user_id = ?').bind(guildId, userId).all<{ block_key: string; crop_id: number; plot_ids: string }>().catch(() => ({ results: [] as Array<{ block_key: string; crop_id: number; plot_ids: string }> })),
    ]);
    if (!owner?.land) return null;
    const buffPct = Array.from({ length: FARM_SLOT_COUNT }, () => 0);
    const buffGolden = Array.from({ length: FARM_SLOT_COUNT }, () => 0);
    for (const b of buffRows) { buffPct[Number(b.slot)] = getFarmCompostBonusPct(b); buffGolden[Number(b.slot)] = isGoldenFarmCompost(b) ? 1 : 0; }
    return getFarmGigantamaxNextFertilizerFromState(slot, plots, crops, buffPct, rollsRes.results ?? [], getFarmLand(owner.land) || FARM_LANDS[0], Date.now(), buffGolden);
  } catch { return null; }
}
