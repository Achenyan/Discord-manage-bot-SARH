import { parseFarmPlotLandSnapshot } from '../farm-config';
import { FARM_OFFLINE_BLOCK_MESSAGE } from '../farm-offline';
import { Env } from '../types';
import { FarmCrop, listFarmCrops } from './crops';
import { FARM_LANDS, farmD1Changes, getFarmLand } from './foundation';
import { FARM_SLOT_COUNT, getFarmGrowthForPlot, getFarmPlotEffectiveWeedMask, getFarmPlotGrowthArgs, getFarmPlotLandForCrop } from './growth';
import { listFarmPlots } from './plot-repository';
import { FarmActionResult } from './plots';
import { hasFarmToolKind } from './tool-ownership';
import { type FarmBatchContext, getBatchOwner, batchOwnerOffline, getBatchWeather, settleBatchGiants, normalizeSelectedSlots } from './batch-context';
import { FARM_FLOWERBED_SLOT_BASE, FARM_MAIN_SLOT_COUNT_EXPANDED, isFlowerbedSlot } from './land-tech';
import { getFarmFoodEffect } from './food-effects';

/** 金水壶 / 金手套的批量照料：逐块复用单株规则（每阶段一次、跳过结果期/巨大化/异常地块），不消耗工具 */
async function runFarmBatchCare(env: Env, guildId: string, userId: string, action: 'water' | 'weed', context: FarmBatchContext): Promise<FarmActionResult> {
  const requiredKind = action === 'water' ? 'GOLDEN_WATERING_CAN' : 'GOLDEN_GLOVES';
  const toolName = action === 'water' ? '金水壶' : '金手套';
  const verb = action === 'water' ? '浇水' : '除草';
  const [hasTool, owner] = await Promise.all([
    hasFarmToolKind(env, guildId, userId, requiredKind),
    getBatchOwner(env, guildId, userId, context),
  ]);
  if (batchOwnerOffline(owner)) return { ok: false, message: FARM_OFFLINE_BLOCK_MESSAGE };
  if (!hasTool) {
    return { ok: false, message: `还没有${toolName}，无法一键${verb}。可在 /供销社 农具类别购买。` };
  }
  if (!owner?.land) return { ok: false, message: '请先使用 /我的农场 认领土地' };
  const land = getFarmLand(owner.land) || FARM_LANDS[0];
  const { now } = await getBatchWeather(env, guildId, context);
  const [plots, crops] = await Promise.all([
    listFarmPlots(env.DB, guildId, userId),
    listFarmCrops(env.DB, guildId),
  ]);
  await settleBatchGiants(env, guildId, userId, land, now, context, crops, plots);
  const cropMap = new Map<number, FarmCrop>();
  for (const c of crops) cropMap.set(Number(c.id), c);
  const reasons = new Map<string, number>();
  const planned: Array<{ slot: number; statements: D1PreparedStatement[]; bonusPct?: number }> = [];
  const activeFood = action === 'weed' ? await getFarmFoodEffect(env.DB, guildId, userId).catch(() => null) : null;
  const weedFood = activeFood?.def.kind === 'weed' ? activeFood : null;
  let foodUsesLeft = weedFood ? weedFood.remaining : 0;
  const skip = (reason: string) => reasons.set(reason, (reasons.get(reason) || 0) + 1);
  for (const plot of plots) {
    if (Number(plot.giant_id) > 0) { skip('巨大化作物已合并为同一株并进入结果期，只能采收'); continue; }
    if (Number(plot.weather_destroyed) === 1) { skip('植物已被暴雨摧毁，请点击地块清理后重新种植'); continue; }
    const crop = cropMap.get(Number(plot.crop_id));
    if (!crop) { skip('这个作物的配置已被删除'); continue; }
    if (Number(plot.dry_withered) === 1) { skip('植物因干涸枯死，请点击地块清理后重新种植'); continue; }
    const plotLand = getFarmPlotLandForCrop(plot, land);
    if (action === 'water') {
      if (!plotLand.needsWater) { skip('红土地不需要浇水'); continue; }
      const waterTimes = getFarmPlotGrowthArgs(plot, land).opts.waterTimes;
      const g = getFarmGrowthForPlot(crop, { ...plot, water_times: JSON.stringify(waterTimes) }, now, land);
      if (g.stageIndex >= 3) { skip('结果期不能再浇水了'); continue; }
      if (waterTimes[g.stageIndex] != null) { skip('这个阶段已经浇过水或已自动免浇水了'); continue; }
      waterTimes[g.stageIndex] = now;
      planned.push({
        slot: Number(plot.slot),
        statements: [env.DB
          .prepare("UPDATE farm_plots SET water_times = ?, state_version = COALESCE(state_version, 0) + 1, updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND user_id = ? AND COALESCE(state_version, 0) = ? AND COALESCE(giant_id, 0) = 0 AND weather_destroyed = 0 AND dry_withered = 0")
          .bind(JSON.stringify(waterTimes), plot.id, guildId, userId, Math.max(0, Math.trunc(Number(plot.state_version) || 0)))],
      });
    } else {
      const weedBonusPct = parseFarmPlotLandSnapshot(plot.land_snapshot).weedBonusPct ?? 10;
      if (plotLand.autoWeed) { skip(`红土地无需除草：作物已自动获得每阶段除草加成（共 +${weedBonusPct * 3}%）`); continue; }
      const g = getFarmGrowthForPlot(crop, plot, now, land);
      if (g.stageIndex >= 3) { skip('结果期不能再除草了'); continue; }
      const mask = getFarmPlotEffectiveWeedMask(plot, plot.weed_mask);
      const bit = 1 << g.stageIndex;
      if (mask & bit) { skip('这个阶段已经除过草或已自动除草了'); continue; }
      const foodBoost = !!weedFood && foodUsesLeft > 0;
      if (foodBoost) foodUsesLeft--;
      const foodMult = foodBoost ? weedFood!.multiplier : 1;
      const statements: D1PreparedStatement[] = [env.DB
        .prepare("UPDATE farm_plots SET weed_mask = weed_mask | ?, food_yield_mult = COALESCE(food_yield_mult, 1) * ?, state_version = COALESCE(state_version, 0) + 1, updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND user_id = ? AND COALESCE(state_version, 0) = ? AND COALESCE(giant_id, 0) = 0 AND weather_destroyed = 0 AND dry_withered = 0 AND (weed_mask & ?) = 0")
        .bind(bit, foodMult, plot.id, guildId, userId, Math.max(0, Math.trunc(Number(plot.state_version) || 0)), bit)];
      if (foodBoost) {
        statements.push(env.DB.prepare("UPDATE farm_food_effects SET remaining = MAX(0, remaining - 1), updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND effect_type = ? AND remaining > 0 AND changes() = 1")
          .bind(guildId, userId, weedFood!.effectType));
      }
      planned.push({ slot: Number(plot.slot), bonusPct: weedBonusPct, statements });
    }
  }
  let success = 0;
  if (planned.length) {
    const results = await env.DB.batch(planned.flatMap((p) => p.statements));
    let cursor = 0;
    for (let i = 0; i < planned.length; i++) {
      const changed = farmD1Changes(results[cursor]) > 0;
      cursor += planned[i].statements.length;
      if (changed) success++;
      else skip('操作时地块状态已变化');
    }
  }
  const skipped = Array.from(reasons.values()).reduce((sum, n) => sum + n, 0);
  const reasonSummary = Array.from(reasons.entries()).map(([reason, count]) => (count > 1 ? `${reason}（${count}块）` : reason)).join('；');
  if (success === 0) {
    return { ok: false, message: `没有可一键${verb}的作物${reasonSummary ? `：${reasonSummary}` : ''}。` };
  }
  const resultText = action === 'water' ? '解除当前阶段干涸' : '按各地块作物快照累计除草加成';
  return {
    ok: true,
    message: `一键${verb}完成：已处理 ${success} 块地，${resultText}${skipped ? `；另有 ${skipped} 块地按现有规则跳过（${reasonSummary}）` : ''}。`,
  };
}

/** 金水壶：一键为所有可浇水的自有作物浇水（持有永久有效、不消耗） */
export async function waterAllFarmPlots(env: Env, guildId: string, userId: string, context: FarmBatchContext = {}): Promise<FarmActionResult> {
  return runFarmBatchCare(env, guildId, userId, 'water', context);
}

/** 金手套：一键为所有可除草的自有作物除草（持有永久有效、不消耗） */
export async function weedAllFarmPlots(env: Env, guildId: string, userId: string, context: FarmBatchContext = {}): Promise<FarmActionResult> {
  return runFarmBatchCare(env, guildId, userId, 'weed', context);
}

/**
 * 金铲子：一键清理被偷光 / 暴雨摧毁 / 干涸枯死的地块，恢复为空地。
 * 只删除受损的农作物记录，保留该格的翻地沤肥等增益；持有即永久可用、不消耗；离线模式禁用。
 */
export async function clearAllDamagedFarmPlots(env: Env, guildId: string, userId: string, selectedSlots?: number[], context: FarmBatchContext = {}): Promise<FarmActionResult & { cleared?: number; slots?: number[] }> {
  const [owner, hasTool] = await Promise.all([
    getBatchOwner(env, guildId, userId, context),
    hasFarmToolKind(env, guildId, userId, 'GOLDEN_SHOVEL').catch(() => false),
  ]);
  if (batchOwnerOffline(owner)) return { ok: false, message: FARM_OFFLINE_BLOCK_MESSAGE };
  if (!hasTool) {
    return { ok: false, message: '还没有金铲子，无法一键清理。可在 /供销社 农具类别购买。' };
  }
  if (!owner?.land) return { ok: false, message: '请先使用 /我的农场 认领土地' };
  const land = getFarmLand(owner.land) || FARM_LANDS[0];
  const selected = normalizeSelectedSlots(selectedSlots);
  if (selected && !selected.size) return { ok: false, message: '请先选择要清理的地块', cleared: 0, slots: [] };
  // 先把到点天气/干涸结算到当前时刻，再统一清理此时已受损的地块
  const { now } = await getBatchWeather(env, guildId, context);
  await settleBatchGiants(env, guildId, userId, land, now, context);
  const slotFilter = selected ? ` AND slot IN (${Array.from(selected).map(() => '?').join(',')})` : '';
  const binds: Array<number | string> = [guildId, userId];
  if (selected) binds.push(...Array.from(selected));
  const deleted = await env.DB
    .prepare(`DELETE FROM farm_plots WHERE guild_id = ? AND user_id = ? AND (weather_destroyed = 1 OR dry_withered = 1 OR TRIM(COALESCE(stolen_by, '')) <> '')${slotFilter} RETURNING slot`)
    .bind(...binds)
    .all<{ slot: number }>();
  const slots = (deleted.results ?? []).map((r) => Number(r.slot)).filter((slot) => Number.isInteger(slot) && ((slot >= 0 && slot < FARM_MAIN_SLOT_COUNT_EXPANDED) || isFlowerbedSlot(slot))).sort((a, b) => a - b);
  if (!slots.length) return { ok: false, message: selected ? '所选地块中没有可清理的受损作物（被偷光、被暴雨摧毁或因干涸枯死）。' : '没有可一键清理的地块：没有被偷光、被暴雨摧毁或因干涸枯死的作物。', cleared: 0, slots: [] };
  return { ok: true, cleared: slots.length, slots, message: `一键清理完成：已清理 ${slots.length} 块受损土地（${slots.map((s) => isFlowerbedSlot(s) ? `花坛${s - FARM_FLOWERBED_SLOT_BASE + 1}号地` : `${s + 1}号地`).join('、')}），已恢复为空地，可以重新播种；翻地沤肥等加成保留。` };
}

export { type FarmBatchContext } from './batch-context';
export { type FarmDiamondCompostPreview, getFarmDiamondHoeCompostPreview, compostAllEligibleFarmPlots } from './batch-compost';
export { harvestAllFruitingFarmPlots } from './batch-harvest';
export { fertilizeAllFarmPlots } from './batch-fertilize';
export { plantAllEmptyFarmPlots } from './batch-plant';
