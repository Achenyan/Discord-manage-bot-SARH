import { onFarmGiantFormed } from '../farm-background';
import { prepareGigantamaxCompletion } from './gigantamax-settlement';
import { buildGigantamaxFertilizerGuard, checkGigantamaxFertilizer, getGigantamaxRecipeBinding, getGigantamaxRecipeState } from './gigantamax-recipe';
/** FS农场 · 单株肥料使用。 */
import { getFarmGameConfig } from '../farm-config';
import { getFarmUserPreferences } from './user-preferences';
import { FARM_GIGANTAMAX_BLOCKS, FARM_GIGANTAMAX_CHANCE_PCT, FARM_GIGANTAMAX_FERTILIZER_SEQUENCE, FARM_GIGANTAMAX_MULTIPLIER } from '../farm-gigantamax';
import { FARM_OFFLINE_BLOCK_MESSAGE, isFarmerOffline } from '../farm-offline';
import { Env } from '../types';
import { FarmCrop, getFarmCrop } from './crops';
import { FARM_LANDS, FarmPlayer, farmD1Changes, getFarmFertilizerGrowthMinutes, getEffectiveFarmLand, getFarmPlayer } from './foundation';
import { getFarmGiantById, processFarmGiantCandidates } from './giants';
import { FarmPlot, getFarmGrowthForPlot, getFarmPlotLandForCrop, isGoldenFarmCompost, parseFarmFertBoostEvents } from './growth';
import { getFarmFoodEffect } from './food-effects';
import { getFarmPlot, listFarmPlotBuffs, listFarmPlots } from './plot-repository';
import { processFarmDroughtForPlot } from './drought';
import { ensureFarmWeather } from './weather';
import { buildFarmStealTicketGrantStatement, buildFarmStealTicketPenaltyStatement } from './steal-tickets';
import { getFarmTechTreeEffectTotals } from './tech-effects';
import { getFarmFertilizableStageLimit } from './ornamental';
export function fertEffectText(growthMinutes: number, yieldPct: number): string {
  const parts: string[] = [];
  if (growthMinutes > 0) parts.push(`生长增快 ${growthMinutes} 分钟`);
  if (yieldPct > 0) parts.push(`产量提升 ${yieldPct}%`);
  if (yieldPct < 0) parts.push(`产量降低 ${Math.abs(yieldPct)}%`);
  return parts.length ? parts.join(' · ') : '未配置效果';
}

export interface FarmFertilizerUseContext {
  owner?: FarmPlayer | null;
  crops?: FarmCrop[];
  item?: { id: number; name: string; tool_emoji: string; tool_growth_minutes: number; tool_yield_pct: number } | null;
  /** 批量入口已检查离线与天气，逐块复用规则时跳过重复公共查询 */
  skipOfflineCheck?: boolean;
  skipWeather?: boolean;
  /** 批量入口已在循环前完成过巨大化/干涸预检 */
  skipProcess?: boolean;
  visitId?: number;
}

export async function useFarmFertilizer(env: Env, guildId: string, userId: string, slot: number, itemId: number, fertilizerUserId: string = userId, opts?: FarmFertilizerUseContext): Promise<{ ok: boolean; message: string }> {
  const [offline, , owner] = await Promise.all([
    opts?.skipOfflineCheck ? Promise.resolve(false) : isFarmerOffline(env.DB, guildId, userId),
  opts?.skipWeather ? Promise.resolve(null) : ensureFarmWeather(env, guildId),
    opts?.owner !== undefined ? Promise.resolve(opts.owner) : getFarmPlayer(env.DB, guildId, userId),
  ]);
  if (offline) return { ok: false, message: FARM_OFFLINE_BLOCK_MESSAGE };
  const land = await getEffectiveFarmLand(env.DB, guildId, owner?.land || '') || FARM_LANDS[0];
  const now = Date.now();
  if (!opts?.skipProcess) await processFarmGiantCandidates(env, guildId, userId, land, now, undefined, undefined, false);
  const plot = await getFarmPlot(env.DB, guildId, userId, slot);
  if (!plot) return { ok: false, message: '这块地没有作物' };
  if (Number(plot.giant_id) > 0) return { ok: false, message: '巨大化作物已合并为同一株并进入结果期，只能采收' };
  if (Number(plot.weather_destroyed) === 1) return { ok: false, message: '植物已被暴雨摧毁，请点击地块清理后重新种植' };
  const crop = opts?.crops !== undefined
    ? opts.crops.find((c) => Number(c.id) === Number(plot.crop_id)) || null
    : await getFarmCrop(env.DB, guildId, plot.crop_id);
  if (!crop) return { ok: false, message: '这个作物的配置已被删除' };
  if (Number(plot.dry_withered) === 1) return { ok: false, message: '植物因干涸枯死，请点击地块清理后重新种植' };
  const item = opts?.item !== undefined
    ? opts.item
    : await env.DB
      .prepare("SELECT id, name, tool_emoji, tool_growth_minutes, tool_yield_pct FROM seniority_shop_items WHERE id = ? AND guild_id = ? AND shop_key = 'farm' AND item_type = 'FARM_TOOL' AND tool_kind = 'FERTILIZER'")
      .bind(itemId, guildId)
      .first<{ id: number; name: string; tool_emoji: string; tool_growth_minutes: number; tool_yield_pct: number }>();
  if (!item) return { ok: false, message: '找不到该肥料商品' };
  const fertTech = await getFarmTechTreeEffectTotals(env.DB, guildId, fertilizerUserId);
  const fertTechEffects = fertTech?.byCrop.fertilizer;
  const growthMinutes = Math.max(0, Math.trunc(Number(item.tool_growth_minutes) || 0) + Math.max(0, Math.trunc(Number(fertTechEffects?.fertilizerGrowthMinutes) || 0)));
  const rawToolYieldPct = Math.trunc(Number(item.tool_yield_pct) || 0);
  const yieldPct = rawToolYieldPct < 0
    ? rawToolYieldPct
    : Math.max(0, rawToolYieldPct + Math.max(0, Math.trunc(Number(fertTechEffects?.fertilizerYieldPct) || 0)));
  const effectiveGrowthMinutes = getFarmFertilizerGrowthMinutes(land, growthMinutes);
  if (growthMinutes <= 0 && yieldPct === 0) return { ok: false, message: '该肥料尚未配置效果' };

  const fertEvents = parseFarmFertBoostEvents(plot.fert_boost_events);
  const g = getFarmGrowthForPlot(crop, plot, now, land);
  const mask = Math.max(0, Math.trunc(Number(plot.fert_mask) || 0));
  const bit = 1 << g.stageIndex;
  const seq = FARM_GIGANTAMAX_FERTILIZER_SEQUENCE;
  const block = FARM_GIGANTAMAX_BLOCKS.find(b => b.centerSlot === slot);
  const gmaxEnabledByUser = (await getFarmUserPreferences(env.DB, guildId, userId).catch(() => null))?.gigantamaxEnabled !== false;
  let centerBuff: Awaited<ReturnType<typeof listFarmPlotBuffs>>[number] | undefined;
  let recipeState: ReturnType<typeof getGigantamaxRecipeState> = null;
  let recipeBinding: ReturnType<typeof getGigantamaxRecipeBinding> = null;
  if (block && gmaxEnabledByUser) {
    const [plots, buffs, roll] = await Promise.all([
      listFarmPlots(env.DB, guildId, userId),
      listFarmPlotBuffs(env.DB, guildId, userId),
      env.DB.prepare('SELECT crop_id, plot_ids FROM farm_gigantamax_rolls WHERE guild_id = ? AND user_id = ? AND block_key = ?')
        .bind(guildId, userId, block.key).first<{ crop_id: number; plot_ids: string }>(),
    ]);
    centerBuff = buffs.find(b => Number(b.slot) === slot);
    const plotMap = new Map(plots.map(p => [Number(p.slot), p]));
    plotMap.set(slot, plot);
    recipeBinding = getGigantamaxRecipeBinding(slot, plotMap);
    const golden = new Set(buffs.filter(isGoldenFarmCompost).map(b => Number(b.slot)));
    recipeState = getGigantamaxRecipeState(slot, plotMap, crop, s => golden.has(s), land, now, roll);
  }
  const decision = checkGigantamaxFertilizer(recipeState, Number(itemId));
  if (decision.error) return { ok: false, message: decision.error };
  const gmaxRecipeOverride = decision.override;
  if (!gmaxRecipeOverride) {
    if (g.stageIndex >= getFarmFertilizableStageLimit(crop)) return { ok: false, message: '结果期/枯萎期不能再使用肥料了' };
    if (mask & bit) return { ok: false, message: '当前生长阶段已经使用过肥料了（每个阶段仅可使用一次任意肥料）' };
  }

  if (effectiveGrowthMinutes > 0 || seq.some(id => id === Number(itemId))) {
    const event: { at: number; minutes: number; itemId: number; gmaxPlotIds?: number[]; gmaxCropIds?: number[] } = { at: now, minutes: effectiveGrowthMinutes, itemId };
    if (recipeBinding && seq.some(id => id === Number(itemId))) {
      event.gmaxPlotIds = recipeBinding.plotIds;
      event.gmaxCropIds = recipeBinding.cropIds;
    }
    fertEvents.push(event);
  }
  const newEvents = fertEvents.sort((a, b) => a.at - b.at);
  // 同一个 D1 batch：先以 plot.id + state_version 和背包数量条件写入效果，changes()=1 才扣 1 份肥料。
  // 并发导致阶段/实例变化或库存耗尽时不改地块也不扣肥；数据库异常则整批回滚。
  const version = Math.max(0, Math.trunc(Number(plot.state_version) || 0));
  const plotLand = getFarmPlotLandForCrop(plot, land);
  const activeFood = await getFarmFoodEffect(env.DB, guildId, userId).catch(() => null);
  const fertFood = activeFood && (activeFood.def.kind === 'fertilize' || (activeFood.def.kind === 'weed' && plotLand.autoWeed)) ? activeFood : null;
  const foodMult = fertFood ? fertFood.multiplier : 1;
  const baseUpdate = "UPDATE farm_plots SET fert_mask = fert_mask | ?, fert_yield_pct = fert_yield_pct + ?, food_yield_mult = COALESCE(food_yield_mult, 1) * ?, fert_boost_events = ?, state_version = COALESCE(state_version, 0) + 1, updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND user_id = ? AND COALESCE(state_version, 0) = ? AND COALESCE(giant_id, 0) = 0 AND weather_destroyed = 0 AND dry_withered = 0 AND EXISTS (SELECT 1 FROM farm_tool_inventory i WHERE i.guild_id = ? AND i.user_id = ? AND i.item_id = ? AND i.quantity > 0)";
  const visitGuard = opts?.visitId == null ? '' :
    ' AND EXISTS (SELECT 1 FROM farm_visits WHERE id=? AND guild_id=? AND visitor_id=? AND owner_id=? AND is_revenge=0 AND help_remaining>0)';
  const offlineGuard = ' AND EXISTS (SELECT 1 FROM farm_players WHERE guild_id=? AND user_id=? AND offline_mode=0)';
  const stageGuard = gmaxRecipeOverride ? '' : ' AND (fert_mask & ?) = 0';
  const recipeGuard = buildGigantamaxFertilizerGuard(gmaxRecipeOverride ? recipeState : null, guildId, userId);
  const updateStmt = env.DB.prepare(baseUpdate + offlineGuard + stageGuard + visitGuard + recipeGuard.sql)
    .bind(bit,yieldPct,foodMult,JSON.stringify(newEvents),plot.id,guildId,userId,version,guildId,fertilizerUserId,itemId,
      guildId,userId,...(gmaxRecipeOverride ? [] : [bit]),
      ...(opts?.visitId == null ? [] : [opts.visitId,guildId,fertilizerUserId,userId]),...recipeGuard.args);
  const consumeStmt = env.DB
    .prepare("UPDATE farm_tool_inventory SET quantity = quantity - 1, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND item_id = ? AND quantity > 0 AND changes() = 1")
    .bind(guildId, fertilizerUserId, itemId);
  let fertResults: D1Result[];
  try {
    const statements = [updateStmt, consumeStmt];
    if (fertFood) {
      statements.push(env.DB.prepare("UPDATE farm_food_effects SET remaining = MAX(0, remaining - 1), updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND effect_type = ? AND remaining > 0 AND EXISTS (SELECT 1 FROM farm_plots WHERE id = ? AND COALESCE(state_version, 0) = ?)")
        .bind(guildId, userId, fertFood.effectType, plot.id, version + 1));
    }
    if (opts?.visitId != null) statements.push(env.DB.prepare(`UPDATE farm_visits SET
      help_remaining=help_remaining-1, remaining=help_remaining-1+steal_remaining,
      help_log=json_insert(help_log,'$[#]',json_object('text',?,'version',activity_version+1)),
      activity_version=activity_version+1,activity_started_at=COALESCE(activity_started_at,datetime('now')),updated_at=datetime('now')
      WHERE id=? AND changes()=1`).bind(`给${slot+1}号地的${crop.name}施肥`,opts.visitId));
    if (opts?.visitId != null) statements.push(rawToolYieldPct < 0
      ? buildFarmStealTicketPenaltyStatement(env.DB, guildId, fertilizerUserId, 1)
      : buildFarmStealTicketGrantStatement(env.DB, guildId, fertilizerUserId, 0.5));
    if (gmaxRecipeOverride && recipeState && Number(itemId) === seq[2]) statements.push(...prepareGigantamaxCompletion(
      env.DB,guildId,userId,recipeState,crop,land,centerBuff,yieldPct,await getFarmGameConfig(env.DB,guildId)));
    fertResults = await env.DB.batch(statements);
  } catch (e) {
    console.error('[farm] single fertilize atomic error', e);
    return { ok: false, message: '施肥失败，本次未扣肥料，请稍后重试' };
  }
  if (farmD1Changes(fertResults[0]) < 1) {
    return { ok: false, message: '当前生长阶段已经使用过肥料、地块状态变化或背包里没有这种肥料了' };
  }
  const em = String(item.tool_emoji || '').trim();
  const label = `${em ? em + ' ' : ''}${item.name}`;
  // 只有加速生长肥料会让作物跨阶段；纯增产肥料不重读地块、不重复全田扫描。
  let formedPlot: FarmPlot | null = plot;
  if (effectiveGrowthMinutes > 0) {
    // 肥料可能让作物在干涸状态下跨阶段，立刻结算干涸扣产（不会枯死）
    const freshAfter = await getFarmPlot(env.DB, guildId, userId, slot).catch(() => null);
    if (freshAfter) {
  await processFarmDroughtForPlot(env, freshAfter, land, crop, Date.now());
      formedPlot = freshAfter;
    }
  }
  // 生长跨阶段或极巨化配方完成后才需要立即检测巨大化/金化
  if (effectiveGrowthMinutes > 0 || gmaxRecipeOverride) {
  await processFarmGiantCandidates(env, guildId, userId, land, Date.now(), opts?.crops, undefined, false);
    formedPlot = await getFarmPlot(env.DB, guildId, userId, slot).catch(() => formedPlot);
  }
  let giantNote = '';
  const formedGiant = formedPlot && Number(formedPlot.giant_id) > 0 ? await getFarmGiantById(env.DB, guildId, userId, Number(formedPlot.giant_id)).catch(() => null) : null;
  const gmaxRoll = gmaxRecipeOverride && Number(itemId) === seq[seq.length - 1]
    ? await env.DB.prepare('SELECT success FROM farm_gigantamax_rolls WHERE guild_id = ? AND user_id = ? AND center_slot = ?').bind(guildId, userId, slot).first<{ success: number }>().catch(() => null)
    : null;
  if (gmaxRecipeOverride && Number(itemId) === seq[seq.length - 1] && gmaxRoll && Number(gmaxRoll.success) !== 1) {
    const cfg = await getFarmGameConfig(env.DB, guildId).catch(() => null);
    const chancePct = Number.isFinite(Number(cfg?.gigantamaxChancePct)) ? Number(cfg?.gigantamaxChancePct) : FARM_GIGANTAMAX_CHANCE_PCT;
    const missedText = `极巨化判定未成功（本次${chancePct}%未命中）`;
    if (formedGiant && Number(formedGiant.is_gigantamax) !== 1) {
      giantNote = formedGiant.is_gold
        ? `\n${missedText}，本批不可重试；九格已释放，并继续按普通/金化规则判定，四格已保底形成金巨大化作物。`
        : `\n${missedText}，本批不可重试；九格已释放，并继续按普通/金化规则判定，四格已合并为普通巨大化作物。`;
    } else {
      giantNote = `\n${missedText}：九格保留为普通成熟作物，本批不可重试；九格已释放，继续按普通2×2/金巨大化规则判定。`;
    }
  } else if (formedPlot && Number(formedPlot.giant_id) > 0) {
    const giant = formedGiant;
    if (Number(giant?.is_gigantamax) === 1) {
      await onFarmGiantFormed(env,guildId,userId,crop.name).catch(error => console.error('[farm] giant background update',error));
      const storedMultiplier = Number(giant?.reward_multiplier);
      const cfg = storedMultiplier > 0 ? null : await getFarmGameConfig(env.DB, guildId).catch(() => null);
      const multiplier = storedMultiplier > 0 ? storedMultiplier : (Number.isFinite(Number(cfg?.gigantamaxYieldMultiplier)) ? Number(cfg?.gigantamaxYieldMultiplier) : FARM_GIGANTAMAX_MULTIPLIER);
      giantNote = `\n极巨化成功！九格已合并为极巨化${crop.name}，受到保护无法被偷取；采收可获得中心最终预估产量 ×${multiplier} 的果实，并额外获得对应极巨化雕像×1。`;
    }
    else giantNote = giant?.is_gold ? '\n金化成功！四格已合并为金巨大化作物，金巨大化受到保护、无法被偷取，采收可额外获得对应雕像。' : '\n四格已合并为巨大化作物，可在农场中点击查看。';
  }
  const landNote = land.fertilizerGrowthMultiplier !== 1 ? `（${land.name}肥料加速生长效果为 ${land.fertilizerGrowthMultiplier === 0.25 ? '1/4' : `${land.fertilizerGrowthMultiplier} 倍`}）` : '';
  return { ok: true, message: `已对第 ${slot + 1} 号地的「${crop.name}」使用 ${label}：${fertEffectText(effectiveGrowthMinutes, yieldPct)}${landNote}。${giantNote}` };
}
