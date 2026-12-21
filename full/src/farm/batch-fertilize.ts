import { prepareGigantamaxCompletion } from './gigantamax-settlement';
import { buildGigantamaxFertilizerGuard, checkGigantamaxFertilizer, getGigantamaxRecipeBinding, getGigantamaxRecipeState } from './gigantamax-recipe';
import { onFarmGiantFormed } from '../farm-background';
import { applyFarmLandTuning } from '../farm-config';
import { getFarmUserPreferences } from './user-preferences';
import { FARM_GIGANTAMAX_BLOCKS, FARM_GIGANTAMAX_FERTILIZER_SEQUENCE } from '../farm-gigantamax';
import { FARM_OFFLINE_BLOCK_MESSAGE } from '../farm-offline';
import { Env } from '../types';
import { FarmCrop, listFarmCrops } from './crops';
import { getFarmTechTreeEffectTotals } from './tech-effects';
import { FARM_LANDS, farmD1Changes, getFarmFertilizerGrowthMinutes, getFarmLand } from './foundation';
import { FarmPlot, FarmPlotBuff, getFarmGrowthForPlot, getFarmPlotLandForCrop, isGoldenFarmCompost, parseFarmFertBoostEvents } from './growth';
import { getFarmFoodEffect } from './food-effects';
import { listFarmPlotBuffs, listFarmPlots } from './plot-repository';
import { FarmActionResult } from './plots';
import { hasFarmToolKind } from './tool-ownership';
import { listOwnedFertilizers } from './tool-inventory';
import { type FarmBatchContext, getBatchOwner, batchOwnerOffline, getBatchWeather, settleBatchGiants, normalizeSelectedSlots } from './batch-context';
import { getFarmFertilizableStageLimit } from './ornamental';

/**
 * 屎盆子：选择一种自有肥料，一键给所有符合条件的自有作物各施用 1 份。
 * 批量实现：一次加载田块/作物/buff/极巨化配方快照，内存中完成全部资格判断与配方判断，
 * 一次性原子扣减 N 份肥料并批量写入所有目标；加速肥料统一在批量写入后结算干涸/巨大化一次。
 */
export async function fertilizeAllFarmPlots(env: Env, guildId: string, userId: string, itemId: number, selectedSlots?: number[], context: FarmBatchContext = {}): Promise<FarmActionResult & { applied?: number }> {
  const [hasBasin, owner, ownedBefore] = await Promise.all([
    hasFarmToolKind(env, guildId, userId, 'BASIN').catch(() => false),
    getBatchOwner(env, guildId, userId, context),
    listOwnedFertilizers(env, guildId, userId),
  ]);
  if (batchOwnerOffline(owner)) return { ok: false, message: FARM_OFFLINE_BLOCK_MESSAGE };
  if (!hasBasin) {
    return { ok: false, message: '还没有屎盆子，无法一键施肥。可在 /供销社 查看农具。' };
  }
  if (!owner?.land) return { ok: false, message: '请先使用 /我的农场 认领土地' };
  const fertilizerId = Math.trunc(Number(itemId) || 0);
  if (!(fertilizerId > 0)) return { ok: false, message: '请选择要使用的肥料类型' };
  const fertilizer = ownedBefore.find((it) => Number(it.item_id) === fertilizerId);
  if (!fertilizer) return { ok: false, message: '背包里没有这种肥料，无法一键施肥' };
  const label = `${fertilizer.emoji ? fertilizer.emoji + ' ' : ''}${fertilizer.name}`;
  const selected = normalizeSelectedSlots(selectedSlots);
  if (selected && !selected.size) return { ok: false, message: '请先选择要施肥的地块', applied: 0 };
  const { now, tuning } = await getBatchWeather(env, guildId, context);
  const land = applyFarmLandTuning(getFarmLand(owner.land) || FARM_LANDS[0], tuning);
  const gmaxEnabledByUser = (await getFarmUserPreferences(env.DB, guildId, userId).catch(() => null))?.gigantamaxEnabled !== false;
  const [plots, crops, buffs] = await Promise.all([
    listFarmPlots(env.DB, guildId, userId),
    listFarmCrops(env.DB, guildId),
    listFarmPlotBuffs(env.DB, guildId, userId),
  ]);
  if (!plots.length) return { ok: false, message: '没有可一键施肥的作物：你的农场里还没有作物。', applied: 0 };
  await settleBatchGiants(env, guildId, userId, land, now, context, crops, plots, buffs);
  const hasCenter = gmaxEnabledByUser && plots.some(plot => FARM_GIGANTAMAX_BLOCKS.some(block => block.centerSlot === Number(plot.slot))
    && Number(plot.giant_id) === 0 && (!selected || selected.has(Number(plot.slot))));
  const rolls = hasCenter ? (await env.DB
    .prepare('SELECT block_key, crop_id, plot_ids FROM farm_gigantamax_rolls WHERE guild_id = ? AND user_id = ?')
    .bind(guildId, userId)
    .all<{ block_key: string; crop_id: number; plot_ids: string }>()).results : [];

  const cropMap = new Map<number, FarmCrop>();
  for (const c of crops) cropMap.set(Number(c.id), c);
  const plotMap = new Map<number, FarmPlot>();
  for (const p of plots) plotMap.set(Number(p.slot), p);
  const buffBySlot = new Map<number, FarmPlotBuff>();
  for (const b of buffs) buffBySlot.set(Number(b.slot), b);
  const rollByBlock = new Map<string, { crop_id: number; plot_ids: string }>();
  for (const r of rolls) rollByBlock.set(String(r.block_key), { crop_id: Number(r.crop_id), plot_ids: String(r.plot_ids) });

  const fertTech = await getFarmTechTreeEffectTotals(env.DB, guildId, userId);
  const fertTechEffects = fertTech?.byCrop.fertilizer;
  const growthMinutes = Math.max(0, Math.trunc(Number(fertilizer.growth_minutes) || 0) + Math.max(0, Math.trunc(Number(fertTechEffects?.fertilizerGrowthMinutes) || 0)));
  const rawToolYieldPct = Math.trunc(Number(fertilizer.yield_pct) || 0);
  const yieldPct = rawToolYieldPct < 0
    ? rawToolYieldPct
    : Math.max(0, rawToolYieldPct + Math.max(0, Math.trunc(Number(fertTechEffects?.fertilizerYieldPct) || 0)));
  const effectiveGrowthMinutes = getFarmFertilizerGrowthMinutes(land, growthMinutes);
  const ownedQuantity = Math.max(0, Math.trunc(Number(fertilizer.quantity) || 0));
  const reasons = new Map<string, number>();
  const skip = (reason: string) => reasons.set(reason, (reasons.get(reason) || 0) + 1);
  const plans: Array<{ slot: number; plotId: number; stateVersion: number; cropId: number; bit: number; gmaxRecipeOverride: boolean; events: string; guard: ReturnType<typeof buildGigantamaxFertilizerGuard>; completion: D1PreparedStatement[]; foodBoost: boolean; foodMult: number; foodEffectType: string }> = [];
  const activeFood = await getFarmFoodEffect(env.DB, guildId, userId).catch(() => null);
  let foodUsesLeft = activeFood ? activeFood.remaining : 0;
  const rawSeq = FARM_GIGANTAMAX_FERTILIZER_SEQUENCE;
  for (const plot of plots) {
    const slot = Number(plot.slot);
    if (selected && !selected.has(slot)) continue;
    if (Number(plot.giant_id) > 0) { skip('巨大化作物已合并为同一株并进入结果期，只能采收'); continue; }
    if (Number(plot.weather_destroyed) === 1) { skip('植物已被暴雨摧毁，请点击地块清理后重新种植'); continue; }
    const crop = cropMap.get(Number(plot.crop_id));
    if (!crop) { skip('这个作物的配置已被删除'); continue; }
    if (Number(plot.dry_withered) === 1) { skip('植物因干涸枯死，请点击地块清理后重新种植'); continue; }
    if (growthMinutes <= 0 && yieldPct === 0) { skip('该肥料尚未配置效果'); continue; }
    const g = getFarmGrowthForPlot(crop, plot, now, land);
    const mask = Math.max(0, Math.trunc(Number(plot.fert_mask) || 0));
    const bit = 1 << g.stageIndex;
    const fertEvents = parseFarmFertBoostEvents(plot.fert_boost_events);
    const block = gmaxEnabledByUser ? FARM_GIGANTAMAX_BLOCKS.find(b => b.centerSlot === slot) : undefined;
    const recipe = getGigantamaxRecipeState(slot, plotMap, crop, s => isGoldenFarmCompost(buffBySlot.get(s)),
      land, now, block && rollByBlock.get(block.key));
    const decision = checkGigantamaxFertilizer(recipe, Number(fertilizerId));
    if (decision.error) { skip(decision.error); continue; }
    const gmaxRecipeOverride = decision.override;
    if (!gmaxRecipeOverride) {
      if (g.stageIndex >= getFarmFertilizableStageLimit(crop)) { skip('结果期/枯萎期不能再使用肥料了'); continue; }
      if (mask & bit) { skip('当前生长阶段已经使用过肥料了（每个阶段仅可使用一次任意肥料）'); continue; }
    }
    // 与旧逐块逻辑一致：库存用完后，遇到下一个本来符合条件的地块就停止判断后续地块。
    if (plans.length >= ownedQuantity) break;
    const newEvents = fertEvents.slice();
    if (effectiveGrowthMinutes > 0 || rawSeq.some(id => id === Number(fertilizerId))) {
      const event: { at: number; minutes: number; itemId: number; gmaxPlotIds?: number[]; gmaxCropIds?: number[] } = { at: now, minutes: effectiveGrowthMinutes, itemId: fertilizerId };
      if (rawSeq.some(id => id === Number(fertilizerId))) {
        const binding = getGigantamaxRecipeBinding(slot, plotMap);
        if (binding) {
          event.gmaxPlotIds = binding.plotIds;
          event.gmaxCropIds = binding.cropIds;
        }
      }
      newEvents.push(event);
    }
    newEvents.sort((a, b) => a.at - b.at);
    const completion = gmaxRecipeOverride && recipe && Number(fertilizerId) === rawSeq[2]
      ? prepareGigantamaxCompletion(env.DB, guildId, userId, recipe, crop, land, buffBySlot.get(slot), yieldPct, tuning)
      : [];
    const plotLand = getFarmPlotLandForCrop(plot, land);
    const foodActive = activeFood && (activeFood.def.kind === 'fertilize' || (activeFood.def.kind === 'weed' && plotLand.autoWeed)) ? activeFood : null;
    const foodBoost = !!foodActive && foodUsesLeft > 0;
    if (foodBoost) foodUsesLeft--;
    const foodMult = foodBoost ? foodActive!.multiplier : 1;
    plans.push({ completion, slot, plotId: Number(plot.id), stateVersion: Math.max(0, Math.trunc(Number(plot.state_version) || 0)), cropId: Number(plot.crop_id), bit, gmaxRecipeOverride, events: JSON.stringify(newEvents), guard: buildGigantamaxFertilizerGuard(gmaxRecipeOverride ? recipe : null, guildId, userId), foodBoost, foodMult, foodEffectType: foodActive?.effectType || '' });
  }
  if (!plans.length) {
    const reasonText = Array.from(reasons.entries()).map(([reason, count]) => (count > 1 ? `${reason}（${count}块）` : reason)).join('；');
    return { ok: false, applied: 0, message: `${selected ? '所选地块中没有可一键施肥的作物' : '没有可一键施肥的作物'}${reasonText ? `：${reasonText}` : `（背包里已没有 ${label}）`}。` };
  }

  // 每块地的“按 id+state_version 写入效果 → changes()=1 才扣 1 份肥料”成对放进同一个 batch；
  // 并发冲突不扣库存，全部提交失败则整体回滚，不依赖事后退款。
  const stmts: D1PreparedStatement[] = [];
  const updateIndexes: number[] = [];
  for (const plan of plans) {
    updateIndexes.push(stmts.length);
    const base = "UPDATE farm_plots SET fert_mask = fert_mask | ?, fert_yield_pct = fert_yield_pct + ?, food_yield_mult = COALESCE(food_yield_mult, 1) * ?, fert_boost_events = ?, state_version = COALESCE(state_version, 0) + 1, updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND user_id = ? AND crop_id = ? AND COALESCE(state_version, 0) = ? AND COALESCE(giant_id, 0) = 0 AND weather_destroyed = 0 AND dry_withered = 0 AND EXISTS (SELECT 1 FROM farm_tool_inventory i WHERE i.guild_id = ? AND i.user_id = ? AND i.item_id = ? AND i.quantity > 0)";
    stmts.push(plan.gmaxRecipeOverride
      ? env.DB.prepare(base + plan.guard.sql).bind(plan.bit, yieldPct, plan.foodMult, plan.events, plan.plotId, guildId, userId, plan.cropId, plan.stateVersion, guildId, userId, fertilizerId, ...plan.guard.args)
      : env.DB.prepare(`${base} AND (fert_mask & ?) = 0`).bind(plan.bit, yieldPct, plan.foodMult, plan.events, plan.plotId, guildId, userId, plan.cropId, plan.stateVersion, guildId, userId, fertilizerId, plan.bit));
    stmts.push(env.DB
      .prepare("UPDATE farm_tool_inventory SET quantity = quantity - 1, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND item_id = ? AND quantity > 0 AND changes() = 1 RETURNING quantity")
      .bind(guildId, userId, fertilizerId));
    if (plan.foodBoost) {
      stmts.push(env.DB.prepare("UPDATE farm_food_effects SET remaining = MAX(0, remaining - 1), updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND effect_type = ? AND remaining > 0 AND changes() = 1")
        .bind(guildId, userId, plan.foodEffectType));
    }
    stmts.push(...plan.completion);
  }
  let applied = 0;
  let remaining = ownedQuantity;
  const appliedPlans: typeof plans = [];
  try {
    const results = await env.DB.batch(stmts);
    for (let i = 0; i < plans.length; i++) {
      const changed = farmD1Changes(results[updateIndexes[i]]) > 0;
      if (changed) {
        applied++;
        appliedPlans.push(plans[i]);
        const inventory = (results[updateIndexes[i] + 1]?.results?.[0] as { quantity?: number } | undefined);
        remaining = Number(inventory?.quantity ?? remaining);
      } else {
        skip('操作时地块状态已变化');
      }
    }
  } catch (e) {
    console.error('[farm] basin batch fertilize error', e);
    return { ok: false, applied: 0, message: '一键施肥失败，请稍后重试' };
  }
  // 加速肥料可能跨阶段/改变巨大化条件；按确认后的规则：批量写入后统一结算一次干涸与巨大化。
  if (appliedPlans.some(plan => effectiveGrowthMinutes > 0 || plan.gmaxRecipeOverride)) {
    context.giantSettled = false;
    try {
      const updatedPlots = await listFarmPlots(env.DB, guildId, userId);
      await settleBatchGiants(env, guildId, userId, land, Date.now(), context, crops, updatedPlots, buffs);
    } catch (error) {
      // 肥料批次已经提交。回显或普通刷新可重新尝试后续的成长判定。
      console.error('[farm] batch fertilizer follow-up settlement', error);
    }
  }
  for (const plan of appliedPlans) {
    if (plan.completion.length < 3) continue;
    const crop = cropMap.get(plan.cropId);
    if (crop) await onFarmGiantFormed(env, guildId, userId, crop.name)
      .catch(error => console.error('[farm] giant background update', error));
  }
  const skipped = Array.from(reasons.values()).reduce((sum, n) => sum + n, 0);
  const reasonText = Array.from(reasons.entries()).map(([reason, count]) => (count > 1 ? `${reason}（${count}块）` : reason)).join('；');
  if (applied <= 0) {
    return { ok: false, applied: 0, message: `没有可一键施肥的作物${reasonText ? `：${reasonText}` : `（背包里已没有 ${label}）`}。` };
  }
  return {
    ok: true,
    applied,
    message: `一键施肥完成：已为 ${applied} 块地的作物各施用 ${label} ×1，背包剩余 ×${remaining}${skipped ? `；另有 ${skipped} 块地按规则跳过（${reasonText}）` : ''}。`,
  };
}
