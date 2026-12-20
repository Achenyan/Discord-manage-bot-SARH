import { parseFarmWaterTimes } from './growth';
import type { FarmCrop } from './crops';
import type { FarmPlot } from './growth';

/** 长期作物：首收原产，之后每收一次按 75% 连乘；首收 + 5 轮重收，共最多 6 次。 */
export const FARM_LONG_TERM_MAX_HARVESTS = 6;
export const FARM_LONG_TERM_REHARVEST_ROUNDS = 5;
export const FARM_LONG_TERM_YIELD_MULTIPLIER = 0.75;
export const FARM_LONG_TERM_FLOWER_STAGE = 2;
const FARM_LONG_TERM_FLOWER_BIT = 1 << FARM_LONG_TERM_FLOWER_STAGE;

export function isFarmLongTermCrop(crop: Pick<FarmCrop, 'long_term'> | null | undefined): boolean {
  return Number(crop?.long_term) === 1;
}

/** 只普通植株（非巨大化、非变异道具态）走长期循环。 */
export function isFarmLongTermEligiblePlot(crop: Pick<FarmCrop, 'long_term'> | null | undefined, plot: Pick<FarmPlot, 'giant_id' | 'mutation_prop_id' | 'mutation_quantity'> | null | undefined): boolean {
  if (!isFarmLongTermCrop(crop) || !plot) return false;
  if (Number(plot.giant_id) > 0) return false;
  const propId = Number(plot.mutation_prop_id) || 0;
  const quantity = Number(plot.mutation_quantity) || 0;
  return !(propId > 0 && quantity > 0);
}

export function getFarmLongTermHarvestCount(plot: Pick<FarmPlot, 'long_term_harvest_count'> | null | undefined): number {
  return Math.max(0, Math.min(FARM_LONG_TERM_MAX_HARVESTS, Math.trunc(Number(plot?.long_term_harvest_count) || 0)));
}

export function getFarmLongTermYieldMultiplier(countOrPlot: number | Pick<FarmPlot, 'long_term_harvest_count'>): number {
  const count = typeof countOrPlot === 'number' ? Math.max(0, Math.min(FARM_LONG_TERM_MAX_HARVESTS, Math.trunc(Number(countOrPlot) || 0))) : getFarmLongTermHarvestCount(countOrPlot);
  return Math.pow(FARM_LONG_TERM_YIELD_MULTIPLIER, count);
}

/** 最终产量 ×0.75^已长期收获次数，向下取整且至少 1（原产量为 0 时仍为 0）。 */
export function applyFarmLongTermYield(amount: number, countOrPlot: number | Pick<FarmPlot, 'long_term_harvest_count'>): number {
  const base = Math.max(0, Math.trunc(Number(amount) || 0));
  if (base <= 0) return 0;
  return Math.max(1, Math.floor(base * getFarmLongTermYieldMultiplier(countOrPlot)));
}

export function getFarmLongTermYieldPercent(countOrPlot: number | Pick<FarmPlot, 'long_term_harvest_count'>): number {
  return Math.max(0, Math.floor(getFarmLongTermYieldMultiplier(countOrPlot) * 100));
}

export function wouldFarmLongTermHarvestEnd(countOrPlot: number | Pick<FarmPlot, 'long_term_harvest_count'>): boolean {
  const count = typeof countOrPlot === 'number' ? Math.trunc(Number(countOrPlot) || 0) : getFarmLongTermHarvestCount(countOrPlot);
  return count + 1 >= FARM_LONG_TERM_MAX_HARVESTS;
}

/** 退回花期时仅清花期的浇水/除草/施肥资格；其余浇水、除草、沤肥、天气、肥料累计等保留。 */
export function buildFarmLongTermResetWaterTimes(raw: unknown): string {
  const parsed = parseFarmWaterTimes(raw);
  const waterTimes: Array<number | null> = [parsed[0] ?? null, parsed[1] ?? null, null, parsed[3] ?? null];
  return JSON.stringify(waterTimes);
}

/**
 * 原子重置普通长期作物的花期状态（不改 weather_harvest_mult、fert_yield_pct、dry_mask、沤肥 buff）。
 * 以 state_version + 原长期次数守卫；RETURNING id 让后续偷菜券/入仓语句继续用 changes()=1 判定成功。
 */
export function buildFarmLongTermResetStatement(
  db: D1Database,
  guildId: string,
  userId: string,
  plot: Pick<FarmPlot, 'id' | 'slot' | 'crop_id' | 'state_version' | 'water_times' | 'long_term_harvest_count'>,
  newCount: number,
  nowMs: number,
): D1PreparedStatement {
  const version = Math.max(0, Math.trunc(Number(plot.state_version) || 0));
  const oldCount = getFarmLongTermHarvestCount(plot);
  return db.prepare(`UPDATE farm_plots SET
      long_term_harvest_count = ?,
      water_times = ?,
      weed_mask = COALESCE(weed_mask, 0) & ~${FARM_LONG_TERM_FLOWER_BIT},
      fert_mask = COALESCE(fert_mask, 0) & ~${FARM_LONG_TERM_FLOWER_BIT},
      flowering_reset_at = ?,
      force_fruiting = 0,
      stolen_by = '',
      mutation_prop_id = 0,
      mutation_quantity = 0,
      mutation_rolled = 0,
      state_version = COALESCE(state_version, 0) + 1,
      updated_at = datetime('now')
    WHERE id = ? AND guild_id = ? AND user_id = ? AND slot = ? AND crop_id = ?
      AND COALESCE(giant_id, 0) = 0
      AND COALESCE(state_version, 0) = ?
      AND weather_destroyed = 0 AND dry_withered = 0 AND TRIM(COALESCE(stolen_by, '')) = ''
      AND COALESCE(long_term_harvest_count, 0) = ?
    RETURNING id`)
    .bind(newCount, buildFarmLongTermResetWaterTimes(plot.water_times), nowMs, plot.id, guildId, userId, plot.slot, plot.crop_id, version, oldCount);
}
