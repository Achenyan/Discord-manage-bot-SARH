import { parseFarmPlotLandSnapshot } from '../farm-config';
import { FARM_OFFLINE_BLOCK_MESSAGE, isFarmerOffline } from '../farm-offline';
import { Env } from '../types';
import { getFarmCrop } from './crops';
import { useFarmFertilizer } from './fertilizer';
import { farmD1Changes } from './foundation';
import { getFarmGrowthForPlot, getFarmPlotEffectiveWeedMask, getFarmPlotGrowthArgs, getFarmPlotLandForCrop } from './growth';
import { getFarmPlot } from './plot-repository';
import { getFarmVisit, getFarmVisitHelpRemaining, getFarmVisitStealRemaining } from './visit-core';
import { loadVisitContext, refreshVisitHost } from './visit-session';
import { buildFarmStealTicketGrantStatement } from './steal-tickets';
import { HELP_MAX, quotaText, revisitSuffix } from './visit-quota-text';
import { getFarmFertilizableStageLimit } from './ornamental';
import { getFarmFoodEffect } from './food-effects';

/** 访客帮忙浇水/除草；成功后扣 1 次照料额度，失败不扣 */
export async function performFarmVisitAction(env: Env, guildId: string, visitId: number, visitorId: string, slot: number, action: 'water' | 'weed'): Promise<{ ok: boolean; message: string }> {
  const ctx = await loadVisitContext(env, guildId, visitId);
  if (!ctx) return { ok: false, message: '拜访记录不存在，请重新使用 /拜访土地' };
  if (String(ctx.visit.visitor_id) !== String(visitorId)) return { ok: false, message: '只有发起本次拜访的人可以互动' };
  if (await isFarmerOffline(env.DB, guildId, ctx.visit.owner_id)) return { ok: false, message: FARM_OFFLINE_BLOCK_MESSAGE };
  if (Number(ctx.visit.is_revenge) === 1) return { ok: false, message: '复仇拜访仅可偷菜，不能帮忙照料' };
  if (Number(ctx.visit.used_super_steal) === 1) return { ok: false, message: '超级偷窃拜访只有偷菜额度，不能帮忙照料' };
  const helpBefore = getFarmVisitHelpRemaining(ctx.visit);
  if (!(helpBefore > 0)) return { ok: false, message: `本次拜访的 ${HELP_MAX} 次照料额度已用完，${revisitSuffix(env)}` };
  await refreshVisitHost(env, guildId, ctx);
  const ownerId = ctx.visit.owner_id;
  const plot = await getFarmPlot(env.DB, guildId, ownerId, slot);
  if (!plot) return { ok: false, message: '这块地没有作物' };
  if (Number(plot.giant_id) > 0) return { ok: false, message: '巨大化作物已合并为同一株并进入结果期，只能采收' };
  if (Number(plot.weather_destroyed) === 1) return { ok: false, message: '植物已被暴雨摧毁，请点击地块清理后重新种植' };
  if (Number(plot.dry_withered) === 1) return { ok: false, message: '植物因干涸枯死，请点击地块清理后重新种植' };
  const crop = await getFarmCrop(env.DB, guildId, plot.crop_id);
  if (!crop) return { ok: false, message: '这个作物的配置已被删除' };
  const now = Date.now();
  const plotLand = getFarmPlotLandForCrop(plot, ctx.land);
  const g = getFarmGrowthForPlot(crop, plot, now, ctx.land);
  if (g.stageIndex >= getFarmFertilizableStageLimit(crop)) return { ok: false, message: action === 'water' ? '当前阶段不能再浇水了' : '当前阶段不能再除草了' };
  const verb = action === 'water' ? '浇水' : '除草';
  let hostStatement: D1PreparedStatement;
  let actionMessage = '';
  let weedFood: Awaited<ReturnType<typeof getFarmFoodEffect>> = null;
  if (action === 'water') {
    if (!plotLand.needsWater) return { ok: false, message: '这块地的作物快照无需浇水' };
    const waterTimes = getFarmPlotGrowthArgs(plot, ctx.land).opts.waterTimes;
    if (waterTimes[g.stageIndex] != null) return { ok: false, message: '这个阶段已经浇过水或已自动免浇水了' };
    waterTimes[g.stageIndex] = now;
    actionMessage = '已浇水，干涸状态解除';
    hostStatement = env.DB
      .prepare("UPDATE farm_plots SET water_times = ?, state_version = COALESCE(state_version, 0) + 1, updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND user_id = ? AND COALESCE(state_version, 0) = ? AND COALESCE(giant_id, 0) = 0 AND weather_destroyed = 0 AND dry_withered = 0 AND EXISTS (SELECT 1 FROM farm_visits WHERE id = ? AND guild_id = ? AND visitor_id = ? AND COALESCE(is_revenge, 0) = 0 AND help_remaining > 0)")
      .bind(JSON.stringify(waterTimes), plot.id, guildId, ownerId, Math.max(0, Math.trunc(Number(plot.state_version) || 0)), visitId, guildId, visitorId);
  } else {
    if (plotLand.autoWeed) return { ok: false, message: '这块地的作物快照无需手动除草' };
    const mask = getFarmPlotEffectiveWeedMask(plot, plot.weed_mask);
    const bit = 1 << g.stageIndex;
    if (mask & bit) return { ok: false, message: '这个阶段已经除过草或已自动除草了' };
    const weedBonusPct = parseFarmPlotLandSnapshot(plot.land_snapshot).weedBonusPct ?? 10;
    const activeFood = await getFarmFoodEffect(env.DB, guildId, ownerId).catch(() => null);
    weedFood = activeFood?.def.kind === 'weed' ? activeFood : null;
    const foodMult = weedFood ? weedFood.multiplier : 1;
    actionMessage = `已除草，最终产量 +${weedBonusPct}%${weedFood ? `；蛋炒饭效果使本次最终产量×${weedFood.multiplier}` : ''}`;
    hostStatement = env.DB
      .prepare("UPDATE farm_plots SET weed_mask = weed_mask | ?, food_yield_mult = COALESCE(food_yield_mult, 1) * ?, state_version = COALESCE(state_version, 0) + 1, updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND user_id = ? AND COALESCE(state_version, 0) = ? AND COALESCE(giant_id, 0) = 0 AND weather_destroyed = 0 AND dry_withered = 0 AND (weed_mask & ?) = 0 AND EXISTS (SELECT 1 FROM farm_visits WHERE id = ? AND guild_id = ? AND visitor_id = ? AND COALESCE(is_revenge, 0) = 0 AND help_remaining > 0)")
      .bind(bit, foodMult, plot.id, guildId, ownerId, Math.max(0, Math.trunc(Number(plot.state_version) || 0)), bit, visitId, guildId, visitorId);
  }
  const helpText = `给${slot + 1}号地的${crop.name}${verb}`;
  const visitStatement = env.DB
    .prepare("UPDATE farm_visits SET help_remaining = help_remaining - 1, remaining = MAX(0, help_remaining - 1) + MAX(0, COALESCE(steal_remaining, 0)), activity_version = activity_version + 1, help_log = json_insert(COALESCE(help_log, '[]'), '$[#]', json_object('text',?,'version',activity_version+1)), activity_started_at = COALESCE(activity_started_at, datetime('now')), updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND visitor_id = ? AND COALESCE(is_revenge, 0) = 0 AND help_remaining > 0 AND changes() = 1 RETURNING help_remaining, steal_remaining")
    .bind(helpText, visitId, guildId, visitorId);
  let results: D1Result[];
  try {
    const statements = [hostStatement, visitStatement, buildFarmStealTicketGrantStatement(env.DB, guildId, visitorId, 0.5)];
    if (weedFood) {
      statements.push(env.DB.prepare("UPDATE farm_food_effects SET remaining = MAX(0, remaining - 1), updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND effect_type = ? AND remaining > 0 AND EXISTS (SELECT 1 FROM farm_plots WHERE id = ? AND COALESCE(state_version, 0) = ?)")
        .bind(guildId, ownerId, weedFood.effectType, plot.id, Math.max(0, Math.trunc(Number(plot.state_version) || 0)) + 1));
    }
    results = await env.DB.batch(statements);
  } catch (e) {
    console.error('[farmvisit] atomic care action error', e);
    return { ok: false, message: `${verb}失败，本次未扣除照料额度，请稍后重试` };
  }
  const row = (results[1]?.results ?? [])[0] as { help_remaining?: number; steal_remaining?: number } | undefined;
  if (farmD1Changes(results[0]) < 1 || !row) {
    return { ok: false, message: '这株作物的状态已经变化，本次未扣除照料额度，请刷新后重试' };
  }
  const helpRemaining = Math.max(0, Number(row.help_remaining) || 0);
  const stealRemaining = Math.max(0, Number(row.steal_remaining) || 0);
  return { ok: true, message: `已帮 <@${ctx.visit.owner_id}> 完成${verb}：${actionMessage}。${quotaText(helpRemaining, stealRemaining, ctx.visit)}` };
}

/** 访客用自己的肥料给东道主作物施肥；成功后扣 1 次照料额度，失败退还 */
export async function performFarmVisitFertilize(env: Env, guildId: string, visitId: number, visitorId: string, slot: number, itemId: number): Promise<{ ok: boolean; message: string }> {
  const ctx = await loadVisitContext(env, guildId, visitId);
  if (!ctx) return { ok: false, message: '拜访记录不存在，请重新使用 /拜访土地' };
  if (String(ctx.visit.visitor_id) !== String(visitorId)) return { ok: false, message: '只有发起本次拜访的人可以互动' };
  if (await isFarmerOffline(env.DB, guildId, ctx.visit.owner_id)) return { ok: false, message: FARM_OFFLINE_BLOCK_MESSAGE };
  if (Number(ctx.visit.is_revenge) === 1) return { ok: false, message: '复仇拜访仅可偷菜，不能帮忙照料' };
  if (Number(ctx.visit.used_super_steal) === 1) return { ok: false, message: '超级偷窃拜访只有偷菜额度，不能帮忙照料' };
  if (!(getFarmVisitHelpRemaining(ctx.visit) > 0)) return { ok: false, message: `本次拜访的 ${HELP_MAX} 次照料额度已用完，${revisitSuffix(env)}` };
  await refreshVisitHost(env, guildId, ctx);
  const res = await useFarmFertilizer(env, guildId, ctx.visit.owner_id, slot, itemId, visitorId, { visitId, skipProcess: true });
  if (!res.ok) return res;
  const remaining = await getFarmVisit(env.DB, visitId).catch(() => null);
  const quota = remaining ? quotaText(getFarmVisitHelpRemaining(remaining), getFarmVisitStealRemaining(remaining), remaining) : '';
  return { ok: true, message: `已帮 <@${ctx.visit.owner_id}> 使用肥料：${res.message}${quota}` };
}

export { performFarmVisitSteal } from './visit-steal';
