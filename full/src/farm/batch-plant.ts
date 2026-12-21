import { onFarmCropPlanted } from '../farm-background';
import { applyFarmLandTuning, getFarmGameConfig, makeFarmPlotLandSnapshot } from '../farm-config';
import { FARM_OFFLINE_BLOCK_MESSAGE } from '../farm-offline';
import { Env } from '../types';
import { getFarmCrop } from './crops';
import { FARM_LANDS, farmD1Changes, getFarmLand } from './foundation';
import { FARM_FLOWERBED_LAND, farmAllowedSlots, getFarmLandTechEffects, isFlowerbedSlot } from './land-tech';
import { listFarmPlots } from './plot-repository';
import { FarmActionResult, listFarmSeeds } from './plots';
import { hasFarmToolKind } from './tool-ownership';
import { type FarmBatchContext, getBatchOwner, batchOwnerOffline, normalizeSelectedSlots } from './batch-context';
import { isFarmOrnamentalCrop } from './ornamental';
import { getFarmFoodEffect } from './food-effects';
import { getFarmCropRegistryByName } from './crop-registry';

/**
 * 种子袋：选择一种已拥有且已启用的作物种子，一键在所有空地上播种，直到空地或种子用尽。
 * 每块地仍复用 plantFarmCropWithSeed 的扣种、占位、失败退种与落地快照规则；持有即用、不消耗。
 */
export async function plantAllEmptyFarmPlots(env: Env, guildId: string, userId: string, cropId: number, selectedSlots?: number[], context: FarmBatchContext = {}): Promise<FarmActionResult & { planted?: number }> {
  const [hasBag, owner, landTech] = await Promise.all([
    hasFarmToolKind(env, guildId, userId, 'SEED_BAG').catch(() => false),
    getBatchOwner(env, guildId, userId, context),
    getFarmLandTechEffects(env.DB, guildId, userId),
  ]);
  if (batchOwnerOffline(owner)) return { ok: false, message: FARM_OFFLINE_BLOCK_MESSAGE };
  if (!hasBag) {
    return { ok: false, message: '还没有种子袋，无法一键播种。可在 /供销社 查看农具。' };
  }
  if (!owner?.land) return { ok: false, message: '请先使用 /我的农场 认领土地' };
  const cid = Math.trunc(Number(cropId) || 0);
  const crop = cid > 0 ? await getFarmCrop(env.DB, guildId, cid) : null;
  if (!crop || Number(crop.enabled) !== 1) return { ok: false, message: '请选择已启用的作物种子' };
  const [plots, seedRows] = await Promise.all([
    listFarmPlots(env.DB, guildId, userId),
    listFarmSeeds(env.DB, guildId, userId),
  ]);
  const occupied = new Set(plots.map((p) => Number(p.slot)));
  const emptySlots: number[] = [];
  for (const slot of farmAllowedSlots(landTech)) if (!occupied.has(slot)) emptySlots.push(slot);
  const selected = normalizeSelectedSlots(selectedSlots);
  if (selected && !selected.size) return { ok: false, message: '请先选择要播种的地块', planted: 0 };
  const ornCrop = isFarmOrnamentalCrop(crop);
  let targetSlots = selected ? emptySlots.filter((s) => selected.has(s)) : emptySlots;
  if (ornCrop) targetSlots = targetSlots.filter((s) => isFlowerbedSlot(s));
  if (!targetSlots.length) return { ok: false, message: ornCrop ? '没有可一键播种的花坛空地：观赏作物只能种植在花坛土地上。' : (selected ? '所选地块中没有可一键播种的空地。' : `没有可一键播种的空地：${farmAllowedSlots(landTech).length} 块地都已有作物或待清理。`), planted: 0 };
  const available = Number(seedRows.find((r) => Number(r.crop_id) === cid)?.quantity || 0);
  if (available <= 0) return { ok: false, message: `没有「${crop.name}」种子了，请先到 /供销社 购买。`, planted: 0 };
  const cfg = context.tuning ??= await getFarmGameConfig(env.DB, guildId);
  const plantedLand = applyFarmLandTuning(getFarmLand(owner.land) || FARM_LANDS[0], cfg);
  const landSnapshot = makeFarmPlotLandSnapshot(plantedLand, cfg.weedBonusPct, cfg.dryGrowthRatePct);
  const flowerbedSnapshot = makeFarmPlotLandSnapshot(FARM_FLOWERBED_LAND, cfg.weedBonusPct, cfg.dryGrowthRatePct);
  const activeFood = await getFarmFoodEffect(env.DB, guildId, userId).catch(() => null);
  const cropKey = getFarmCropRegistryByName(crop.name)?.key || '';
  const plantFood = activeFood?.def.kind === 'plant' && activeFood.def.cropKey === cropKey ? activeFood : null;
  let foodUsesLeft = plantFood ? activeFood!.remaining : 0;
  // 每个槽位的“占位插入 + 成功后才扣 1 粒”成对放入同一个 D1 batch：
  // 并发占用/种子不足时插入 changes()=0，紧邻的扣种语句不执行；全部成功/失败原子提交，不依赖退款。
  const stmts: D1PreparedStatement[] = [];
  const insertIndexes: number[] = [];
  for (const slot of targetSlots) {
    const foodBoost = !!plantFood && foodUsesLeft > 0;
    if (foodBoost) foodUsesLeft--;
    const foodMult = foodBoost ? plantFood!.multiplier : 1;
    insertIndexes.push(stmts.length);
    stmts.push(env.DB
      .prepare("INSERT INTO farm_plots (guild_id, user_id, slot, crop_id, planted_at, updated_at, land_snapshot, food_yield_mult) SELECT ?, ?, ?, ?, datetime('now'), datetime('now'), ?, ? FROM farm_seeds WHERE guild_id = ? AND user_id = ? AND crop_id = ? AND quantity > 0 ON CONFLICT(guild_id, user_id, slot) DO NOTHING")
      .bind(guildId, userId, slot, cid, isFlowerbedSlot(slot) ? flowerbedSnapshot : landSnapshot, foodMult, guildId, userId, cid));
    stmts.push(env.DB
      .prepare("UPDATE farm_seeds SET quantity = quantity - 1, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND crop_id = ? AND quantity > 0 AND changes() = 1")
      .bind(guildId, userId, cid));
    if (foodBoost) {
      stmts.push(env.DB.prepare("UPDATE farm_food_effects SET remaining = MAX(0, remaining - 1), updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND effect_type = ? AND remaining > 0 AND changes() = 1")
        .bind(guildId, userId, plantFood!.effectType));
    }
  }
  const reasons = new Map<string, number>();
  let planted = 0;
  try {
    const results = await env.DB.batch(stmts);
    for (const index of insertIndexes) {
      if (farmD1Changes(results[index]) > 0) planted++;
    }
  } catch (e) {
    console.error('[farm] seed bag batch plant error', e);
    return { ok: false, planted: 0, message: '一键播种失败，请稍后重试' };
  }
  const failedCount = insertIndexes.length - planted;
  if (failedCount > 0) reasons.set('这块地已经有作物了或种子已用完', failedCount);
  if (planted > 0) await onFarmCropPlanted(env, guildId, userId, cid).catch(() => '');
  const seedLeftRow = await env.DB.prepare('SELECT quantity FROM farm_seeds WHERE guild_id = ? AND user_id = ? AND crop_id = ?').bind(guildId, userId, cid).first<{ quantity: number }>();
  const remaining = Math.max(0, Number(seedLeftRow?.quantity || 0));
  const reasonText = Array.from(reasons.entries()).map(([reason, count]) => (count > 1 ? `${reason}（${count}块）` : reason)).join('；');
  if (planted <= 0) {
    return { ok: false, planted: 0, message: `一键播种失败${reasonText ? `：${reasonText}` : '，请稍后重试'}。` };
  }
  const unplanted = Math.max(0, targetSlots.length - planted);
  return {
    ok: true,
    planted,
    message: `一键播种完成：已在 ${planted} 块空地上种下「${crop.name}」，消耗 ${planted} 粒种子，剩余 ×${remaining}${unplanted ? `；还有 ${unplanted} 块空地${available < targetSlots.length ? '（种子不足）' : '未种植'}` : ''}${reasonText ? `；${reasonText}` : ''}。`,
  };
}
