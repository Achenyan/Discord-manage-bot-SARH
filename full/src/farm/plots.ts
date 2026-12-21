import { plotHarvest } from './harvest-calculation';
import { harvestCredit } from './harvest-settlement';
/** FS农场 · 单株采收、照料、翻地沤肥与播种。 */
import { processFarmDroughtForPlot } from './drought';
import { getFarmPlot, getFarmPlotBuff } from './plot-repository';
import { getFarmFoodEffect } from './food-effects';
import { getFarmCropRegistryByName } from './crop-registry';
import { hasFarmToolKind } from './tool-ownership';
import { getPropById } from '../props';
import { onFarmCropPlanted } from '../farm-background';
import { applyFarmLandTuning, getFarmGameConfig, makeFarmPlotLandSnapshot, parseFarmPlotLandSnapshot } from '../farm-config';
import { FARM_OFFLINE_BLOCK_MESSAGE, isFarmerOffline } from '../farm-offline';
import { Env } from '../types';
import { FarmCrop, getFarmCrop } from './crops';
import { FARM_LANDS, FarmPlayer, farmD1Changes, getFarmLand, getFarmPlayer } from './foundation';
import { getFarmGiantById, harvestFarmGiantPlot, processFarmGiantCandidates } from './giants';
import { FARM_STAGE_LABEL, FarmPlot, getFarmCompostMultiplierText, getFarmGrowthForPlot, getFarmPlotEffectiveWeedMask, getFarmPlotGrowthArgs, getFarmPlotLandForCrop, hasFarmCompostBuff } from './growth';
import { FARM_LONG_TERM_MAX_HARVESTS, applyFarmLongTermYield, buildFarmLongTermResetStatement, getFarmLongTermHarvestCount, getFarmLongTermYieldPercent, isFarmLongTermEligiblePlot, wouldFarmLongTermHarvestEnd } from './long-term-crops';
import { buildFarmStealTicketGrantStatement, type FarmStealTicketState } from './steal-tickets';
import { FARM_FLOWERBED_LAND, buildFarmSeedRetentionInsert, getFarmLandTechEffects, isFarmSlotAllowed, isFlowerbedSlot, rollFarmLandChance } from './land-tech';
import { buildFarmOrnamentalRottenGrantStatement, buildFarmOrnamentalSeedGrantStatement, getFarmCropFruitName, getFarmOrnamentalHarvestKind, getFarmRottenFlowerItemId, isFarmOrnamentalCrop, type FarmOrnamentalHarvestKind } from './ornamental';
export interface FarmActionResult {
  ok: boolean;
  message: string;
}

export interface FarmOrnamentalHarvestReward {
  kind: FarmOrnamentalHarvestKind;
  name: string;
  amount: number;
}

/**
 * 采收：只有结果期可收。
 * 数量 = 基础 × 土地倍率 × 除草倍率 × 翻地沤肥倍率；采收成功后清空地块并消耗翻地沤肥 buff。
 */
export async function harvestFarmPlot(env: Env, guildId: string, userId: string, slot: number, opts?: { skipProcess?: boolean; owner?: FarmPlayer | null; crops?: FarmCrop[] }): Promise<{ ok: boolean; amount: number; crop: FarmCrop | null; error?: string; giant?: boolean; clearedSlots?: number[]; gold?: boolean; goldStatue?: { key: string; name: string; quantity: number } | null; gigantamax?: boolean; gigantamaxStatue?: { key: string; name: string; quantity: number } | null; prop?: { id: number; name: string; quantity: number } | null; longTerm?: { harvestsDone: number; remaining: number; exhausted: boolean; nextYieldPct: number } | null; stealTicket?: FarmStealTicketState; seedRetained?: boolean; ornamental?: FarmOrnamentalHarvestReward }> {
  const owner = opts?.owner !== undefined ? opts.owner : await getFarmPlayer(env.DB, guildId, userId);
  if (owner?.offline_mode === 1 && Number(owner.offline_started_at) > 0) return { ok: false, amount: 0, crop: null, error: FARM_OFFLINE_BLOCK_MESSAGE };
  const land = getFarmLand(owner?.land || '') || FARM_LANDS[0];
  const now = Date.now();
  // 采收前先处理巨大化判定：可能本次刚达到概率并立即合并
  if (!opts?.skipProcess) await processFarmGiantCandidates(env, guildId, userId, land, now);
  const plot = await getFarmPlot(env.DB, guildId, userId, slot);
  if (!plot) return { ok: false, amount: 0, crop: null, error: '这块地没有作物' };
  const crop = opts?.crops !== undefined
    ? opts.crops.find((c) => Number(c.id) === Number(plot.crop_id)) || null
    : await getFarmCrop(env.DB, guildId, plot.crop_id);
  if (!crop) return { ok: false, amount: 0, crop: null, error: '这个作物的配置已被删除' };
  if (Number(plot.giant_id) > 0) return await harvestFarmGiantPlot(env, guildId, userId, slot, land, plot, crop);
  if (Number(plot.weather_destroyed) === 1) return { ok: false, amount: 0, crop: null, error: '植物已被暴雨摧毁，请点击地块清理后重新种植' };
  if (Number(plot.dry_withered) === 1) return { ok: false, amount: 0, crop, error: '植物因干涸枯死，请点击地块清理后重新种植' };
  const growth = getFarmGrowthForPlot(crop, plot, now, land);
  if (isFarmOrnamentalCrop(crop)) {
    const kind = getFarmOrnamentalHarvestKind(crop, growth.stageIndex);
    if (!kind) return { ok: false, amount: 0, crop, error: `还没到采收阶段（当前${FARM_STAGE_LABEL[growth.stage]}）` };
    const buff = await getFarmPlotBuff(env.DB, guildId, userId, slot);
    const hasCompost = hasFarmCompostBuff(buff);
    const bouquetPreview = plotHarvest(crop, land, plot, buff);
    const amount = kind === 'bouquet' ? bouquetPreview : kind === 'seeds' ? bouquetPreview * 2 : 1;
    const rewardName = kind === 'bouquet' ? getFarmCropFruitName(crop) : kind === 'seeds' ? `${crop.name}种子` : '腐烂花朵';
    if (kind === 'rotten' && !(await getFarmRottenFlowerItemId(env.DB, guildId))) {
      return { ok: false, amount: 0, crop, error: '腐烂花朵商品配置缺失，请稍后重试' };
    }
    const version = Math.max(0, Math.trunc(Number(plot.state_version) || 0));
    const stmts: D1PreparedStatement[] = [];
    const occupy = env.DB
      .prepare(`DELETE FROM farm_plots WHERE id = ? AND guild_id = ? AND user_id = ? AND slot = ? AND crop_id = ? AND COALESCE(giant_id, 0) = 0 AND weather_destroyed = 0 AND dry_withered = 0 AND TRIM(COALESCE(stolen_by, '')) = '' AND COALESCE(state_version, 0) = ? RETURNING id`)
      .bind(plot.id, guildId, userId, slot, crop.id, version);
    stmts.push(occupy);
    const seedRetained = rollFarmLandChance(Number(plot.tech_land_seed_retention_pct) || 0);
    if (seedRetained) stmts.push(buildFarmSeedRetentionInsert(env.DB, guildId, userId, Number(crop.id)));
    const ticketIndex = stmts.length;
    stmts.push(buildFarmStealTicketGrantStatement(env.DB, guildId, userId, 1));
    if (kind === 'bouquet') {
      stmts.push(harvestCredit(env.DB, guildId, userId, { cropId: Number(crop.id), amount, propId: 0, propQuantity: 0 }));
    } else if (kind === 'seeds') {
      stmts.push(buildFarmOrnamentalSeedGrantStatement(env.DB, guildId, userId, Number(crop.id), amount));
    } else {
      const rottenItemId = await getFarmRottenFlowerItemId(env.DB, guildId);
      stmts.push(buildFarmOrnamentalRottenGrantStatement(env.DB, guildId, userId, rottenItemId, amount));
    }
    if (hasCompost) stmts.push(env.DB.prepare('DELETE FROM farm_plot_buffs WHERE guild_id = ? AND user_id = ? AND slot = ? AND changes() = 1').bind(guildId, userId, slot));
    let results: D1Result[];
    try {
      results = await env.DB.batch(stmts);
    } catch (e) {
      console.error('[farm] ornamental harvest batch error', e);
      return { ok: false, amount: 0, crop, error: '采收结算失败，请稍后重试' };
    }
    if (farmD1Changes(results[0]) < 1) return { ok: false, amount: 0, crop, error: '这块地已经被采收过了' };
    const ticketRow = (results[ticketIndex]?.results ?? [])[0] as { tickets?: number; harvest_progress?: number } | undefined;
    const stealTicket = ticketRow ? { tickets: Number(ticketRow.tickets) || 0, harvestProgress: Number(ticketRow.harvest_progress) || 0 } : undefined;
    return { ok: true, amount, crop, ...(stealTicket ? { stealTicket } : {}), ...(seedRetained ? { seedRetained: true } : {}), ornamental: { kind, name: rewardName, amount } };
  }
  if (growth.stage !== 'fruiting') return { ok: false, amount: 0, crop, error: `还没到结果期（当前${FARM_STAGE_LABEL[growth.stage]}）` };
  const buff = await getFarmPlotBuff(env.DB, guildId, userId, slot);
  const hasCompost = hasFarmCompostBuff(buff);
  const baseAmount = plotHarvest(crop,land,plot,buff);
  const mutationPropId = Number(plot.mutation_prop_id) || 0;
  const mutationQuantity = Math.max(0, Math.trunc(Number(plot.mutation_quantity) || 0));
  const mutated = mutationPropId > 0 && mutationQuantity > 0;
  const longTermEligible = !mutated && isFarmLongTermEligiblePlot(crop, plot);
  const longTermCount = getFarmLongTermHarvestCount(plot);
  const longTermExhausted = longTermEligible && wouldFarmLongTermHarvestEnd(longTermCount);
  const longTermReset = longTermEligible && !longTermExhausted;
  const amount = longTermEligible ? applyFarmLongTermYield(baseAmount, longTermCount) : baseAmount;
  const version = Math.max(0, Math.trunc(Number(plot.state_version) || 0));
  const versionCase = "COALESCE(state_version, 0) = ?";
  const occupyStatement = longTermReset
    ? buildFarmLongTermResetStatement(env.DB, guildId, userId, plot, longTermCount + 1, now)
    : env.DB
      .prepare(`DELETE FROM farm_plots WHERE id = ? AND guild_id = ? AND user_id = ? AND slot = ? AND crop_id = ? AND COALESCE(giant_id, 0) = 0 AND weather_destroyed = 0 AND dry_withered = 0 AND TRIM(COALESCE(stolen_by, '')) = '' AND ${versionCase} RETURNING id`)
      .bind(plot.id, guildId, userId, slot, crop.id, version);
  const stmts: D1PreparedStatement[] = [occupyStatement];
  // 省事改造Ⅱ：主人完整收获主要作物（清地/长期最后一次；变异作物不计）各独立判一次50%，原子进入种子背包。
  const seedRetained = !mutated && !longTermReset && rollFarmLandChance(Number(plot.tech_land_seed_retention_pct) || 0);
  if (seedRetained) stmts.push(buildFarmSeedRetentionInsert(env.DB, guildId, userId, Number(crop.id)));
  // 紧接成功 DELETE/长期重置的 changes()=1 累计：普通一次性作物1计数；长期作物每次（含第6次清地）仅0.5计数。
  // 巨大化/极巨化走 harvestFarmGiantPlot 的按清空格数路径。
  const ticketIndex = stmts.length;
  stmts.push(buildFarmStealTicketGrantStatement(env.DB, guildId, userId, longTermEligible ? 0.5 : 1));
  stmts.push(harvestCredit(env.DB,guildId,userId,{cropId:crop.id,amount,propId:mutationPropId,propQuantity:mutationQuantity}));
  if (hasCompost && !longTermReset) {
    stmts.push(env.DB.prepare('DELETE FROM farm_plot_buffs WHERE guild_id = ? AND user_id = ? AND slot = ? AND changes() = 1').bind(guildId, userId, slot));
  }
  let results: D1Result[];
  try {
    results = await env.DB.batch(stmts);
  } catch (e) {
    console.error('[farm] harvest batch error', e);
    return { ok: false, amount: 0, crop, error: '采收结算失败，请稍后重试' };
  }
  if (farmD1Changes(results[0]) < 1) return { ok: false, amount: 0, crop, error: '这块地已经被采收过了' };
  const ticketRow = (results[ticketIndex]?.results ?? [])[0] as { tickets?: number; harvest_progress?: number } | undefined;
  const stealTicket = ticketRow ? { tickets: Number(ticketRow.tickets) || 0, harvestProgress: Number(ticketRow.harvest_progress) || 0 } : undefined;
  let prop: { id: number; name: string; quantity: number } | null = null;
  if (mutated) {
    const propMeta = await getPropById(env.DB, guildId, mutationPropId).catch(() => null);
    prop = { id: mutationPropId, name: propMeta?.name || '变异道具', quantity: mutationQuantity };
  }
  const longTerm = longTermEligible ? {
    harvestsDone: longTermCount + 1,
    remaining: longTermExhausted ? 0 : FARM_LONG_TERM_MAX_HARVESTS - (longTermCount + 1),
    exhausted: longTermExhausted,
    nextYieldPct: longTermExhausted ? 0 : getFarmLongTermYieldPercent(longTermCount + 1),
  } : null;
  return { ok: true, amount, crop, prop, ...(longTerm ? { longTerm } : {}), ...(stealTicket ? { stealTicket } : {}), ...(seedRetained ? { seedRetained: true } : {}) };
}

/** 浇水：解除本阶段干涸；每阶段一次，结果期不可用，红土地不需要浇水 */
export async function waterFarmPlot(env: Env, guildId: string, userId: string, slot: number): Promise<FarmActionResult> {
  const [offline, plot] = await Promise.all([
    isFarmerOffline(env.DB, guildId, userId),
    getFarmPlot(env.DB, guildId, userId, slot),
  ]);
  if (offline) return { ok: false, message: FARM_OFFLINE_BLOCK_MESSAGE };
  if (!plot) return { ok: false, message: '这块地没有作物' };
  if (Number(plot.giant_id) > 0) return { ok: false, message: '巨大化作物已合并为同一株并进入结果期，只能采收' };
  if (Number(plot.weather_destroyed) === 1) return { ok: false, message: '植物已被暴雨摧毁，请点击地块清理后重新种植' };
  const [crop, owner] = await Promise.all([
    getFarmCrop(env.DB, guildId, plot.crop_id),
    getFarmPlayer(env.DB, guildId, userId),
  ]);
  if (!crop) return { ok: false, message: '这个作物的配置已被删除' };
  const land = getFarmLand(owner?.land || '') || FARM_LANDS[0];
  await processFarmDroughtForPlot(env, plot, getFarmPlotLandForCrop(plot, land), crop, Date.now());
  if (Number(plot.dry_withered) === 1) return { ok: false, message: '植物因干涸枯死，请点击地块清理后重新种植' };
  const plotLand = getFarmPlotLandForCrop(plot, land);
  if (!plotLand.needsWater) return { ok: false, message: '红土地不需要浇水' };
  const waterTimes = getFarmPlotGrowthArgs(plot, land).opts.waterTimes;
  const g = getFarmGrowthForPlot(crop, { ...plot, water_times: JSON.stringify(waterTimes) }, Date.now(), land);
  if (g.stageIndex >= 3) return { ok: false, message: '结果期不能再浇水了' };
  if (waterTimes[g.stageIndex] != null) return { ok: false, message: '这个阶段已经浇过水或已自动免浇水了' };
  waterTimes[g.stageIndex] = Date.now();
  const upd = await env.DB
    .prepare("UPDATE farm_plots SET water_times = ?, state_version = COALESCE(state_version, 0) + 1, updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND user_id = ? AND COALESCE(state_version, 0) = ?")
    .bind(JSON.stringify(waterTimes), plot.id, guildId, userId, Math.max(0, Math.trunc(Number(plot.state_version) || 0)))
    .run();
  if (farmD1Changes(upd) < 1) return { ok: false, message: '这块地的状态已经变化，请刷新后重试' };
  return { ok: true, message: '已浇水，干涸状态解除' };
}

/** 除草：每阶段一次，结果期不可用；每次最终产量 +10%（相加，最多 3 次 +30%） */
export async function weedFarmPlot(env: Env, guildId: string, userId: string, slot: number): Promise<FarmActionResult> {
  const [offline, plot] = await Promise.all([
    isFarmerOffline(env.DB, guildId, userId),
    getFarmPlot(env.DB, guildId, userId, slot),
  ]);
  if (offline) return { ok: false, message: FARM_OFFLINE_BLOCK_MESSAGE };
  if (!plot) return { ok: false, message: '这块地没有作物' };
  if (Number(plot.giant_id) > 0) return { ok: false, message: '巨大化作物已合并为同一株并进入结果期，只能采收' };
  if (Number(plot.weather_destroyed) === 1) return { ok: false, message: '植物已被暴雨摧毁，请点击地块清理后重新种植' };
  const [crop, owner] = await Promise.all([
    getFarmCrop(env.DB, guildId, plot.crop_id),
    getFarmPlayer(env.DB, guildId, userId),
  ]);
  if (!crop) return { ok: false, message: '这个作物的配置已被删除' };
  const land = getFarmLand(owner?.land || '') || FARM_LANDS[0];
  const plotLand = getFarmPlotLandForCrop(plot, land);
  const weedBonusPct = parseFarmPlotLandSnapshot(plot.land_snapshot).weedBonusPct ?? 10;
  if (plotLand.autoWeed) return { ok: false, message: `红土地无需除草：作物已自动获得每阶段除草加成（共 +${weedBonusPct * 3}%）` };
  await processFarmDroughtForPlot(env, plot, plotLand, crop, Date.now());
  if (Number(plot.dry_withered) === 1) return { ok: false, message: '植物因干涸枯死，请点击地块清理后重新种植' };
  const g = getFarmGrowthForPlot(crop, plot, Date.now(), land);
  if (g.stageIndex >= 3) return { ok: false, message: '结果期不能再除草了' };
  const mask = getFarmPlotEffectiveWeedMask(plot, plot.weed_mask);
  const bit = 1 << g.stageIndex;
  if (mask & bit) return { ok: false, message: '这个阶段已经除过草或已自动除草了' };
  const activeFood = await getFarmFoodEffect(env.DB, guildId, userId).catch(() => null);
  const weedFood = activeFood?.def.kind === 'weed' ? activeFood : null;
  const foodMult = weedFood ? weedFood.multiplier : 1;
  const statements: D1PreparedStatement[] = [
    env.DB
      .prepare("UPDATE farm_plots SET weed_mask = weed_mask | ?, food_yield_mult = COALESCE(food_yield_mult, 1) * ?, state_version = COALESCE(state_version, 0) + 1, updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND user_id = ? AND COALESCE(state_version, 0) = ?")
      .bind(bit, foodMult, plot.id, guildId, userId, Math.max(0, Math.trunc(Number(plot.state_version) || 0))),
  ];
  if (weedFood) {
    statements.push(env.DB.prepare("UPDATE farm_food_effects SET remaining = MAX(0, remaining - 1), updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND effect_type = ? AND remaining > 0 AND changes() = 1 RETURNING remaining")
      .bind(guildId, userId, weedFood.effectType));
  }
  let results: D1Result[];
  try {
    results = await env.DB.batch(statements);
  } catch (e) {
    console.error('[farm] weed atomic error', e);
    return { ok: false, message: '除草失败，请稍后重试' };
  }
  if (farmD1Changes(results[0]) < 1) return { ok: false, message: '这块地的状态已经变化，请刷新后重试' };
  const foodRow = weedFood ? ((results[1]?.results ?? [])[0] as { remaining?: number } | undefined) : undefined;
  const foodRemaining = Number(foodRow?.remaining ?? 0);
  return { ok: true, message: `已除草，最终产量 +${weedBonusPct}%${weedFood ? `；蛋炒饭效果使本次最终产量×${weedFood.multiplier}（剩余 ${foodRemaining} 次）` : ''}` };
}

/** 铲除植物：清空地块；翻地沤肥的 buff 不消失（按规则保留到下一棵作物被采收） */
export async function uprootFarmPlot(env: Env, guildId: string, userId: string, slot: number): Promise<FarmActionResult> {
  const [offline, plot] = await Promise.all([
    isFarmerOffline(env.DB, guildId, userId),
    getFarmPlot(env.DB, guildId, userId, slot),
  ]);
  if (offline) return { ok: false, message: FARM_OFFLINE_BLOCK_MESSAGE };
  if (!plot) return { ok: false, message: '这块地没有作物' };
  if (Number(plot.giant_id) > 0) return { ok: false, message: '巨大化作物已合并为同一株并进入结果期，只能采收' };
  const del = await env.DB
    .prepare('DELETE FROM farm_plots WHERE id = ? AND guild_id = ? AND user_id = ? AND COALESCE(state_version, 0) = ? RETURNING id')
    .bind(plot.id, guildId, userId, Math.max(0, Math.trunc(Number(plot.state_version) || 0)))
    .first<{ id: number }>();
  if (!del) return { ok: false, message: '这块地的状态已经变化，请刷新后重试' };
  return { ok: true, message: '已铲除植物，土地已恢复' };
}

/**
 * 翻地沤肥：清掉当前作物，按施放时是否持有金锄头记录下一棵作物的产量倍率（×2 或 ×3）；生效中不能再次使用，直到下一棵作物被采收。
 * 仅普通巨大化（四株、非金化、非极巨化）允许沤肥：整组四株全部清除且不收获，四格均获得按当前基础沤肥档位翻倍的增益（普通/金基础 ×2）。
 * 金巨大化与极巨化禁止沤肥（详情单株与一键沤肥均不可），只能采收。
 */
export async function compostFarmPlot(env: Env, guildId: string, userId: string, slot: number, tier?: 'normal' | 'gold' | string): Promise<FarmActionResult> {
  const requestedTier = tier === 'normal' || tier === 'gold' ? tier : null;
  if (tier !== undefined && tier !== null && tier !== '' && !requestedTier) return { ok: false, message: '未知沤肥档位' };
  const [offline, plot] = await Promise.all([
    isFarmerOffline(env.DB, guildId, userId),
    getFarmPlot(env.DB, guildId, userId, slot),
  ]);
  if (offline) return { ok: false, message: FARM_OFFLINE_BLOCK_MESSAGE };
  if (!plot) return { ok: false, message: '这块地没有作物' };
  if (Number(plot.weather_destroyed) === 1) return { ok: false, message: '植物已被暴雨摧毁，请点击地块清理后重新种植' };
  const [crop, owner] = await Promise.all([
    getFarmCrop(env.DB, guildId, plot.crop_id),
    getFarmPlayer(env.DB, guildId, userId),
  ]);
  if (!crop) return { ok: false, message: '这个作物的配置已被删除' };
  const land = getFarmLand(owner?.land || '') || FARM_LANDS[0];
  const [hasGoldenHoe, hasDiamondHoe, cfg] = await Promise.all([
    hasFarmToolKind(env, guildId, userId, 'GOLDEN_HOE'),
    hasFarmToolKind(env, guildId, userId, 'DIAMOND_HOE'),
    getFarmGameConfig(env.DB, guildId),
  ]);
  const hasGoldCompostTool = hasGoldenHoe || hasDiamondHoe;
  // 新网页端必须明确传档位：普通档即使持有锄头也按 normalCompostBonusPct 记录 is_golden=0；
  // 不传 tier 的旧内部调用沿用“持有金/钻石锄头自动最高档”，避免影响 Discord 等旧入口。
  if (requestedTier === 'gold' && !hasGoldCompostTool) return { ok: false, message: '持有金锄头或钻石锄头才能选择金档沤肥' };
  const useGold = requestedTier === 'gold' || (requestedTier === null && hasGoldCompostTool);
  const baseCompostBonusPct = useGold ? cfg.goldCompostBonusPct : cfg.normalCompostBonusPct;
  const hoeNote = useGold ? (hasDiamondHoe ? '（钻石锄头金档生效）' : '（金锄头金档生效）') : '（普通档）';
  const giantId = Number(plot.giant_id) || 0;
  if (giantId > 0) {
    const giant = await getFarmGiantById(env.DB, guildId, userId, giantId).catch(() => null);
    if (!giant) return { ok: false, message: '巨大化记录不存在，请刷新后重试' };
    if (Number(giant.is_gold) === 1 || Number(giant.is_gigantamax) === 1) {
      return { ok: false, message: '金巨大化和极巨化作物不能翻地沤肥，只能采收；仅普通巨大化四株可沤肥' };
    }
    const expectedCount = 4;
    const groupRes = await env.DB
      .prepare('SELECT id, slot, crop_id, giant_id, weather_destroyed, dry_withered, stolen_by, COALESCE(state_version, 0) AS state_version FROM farm_plots WHERE guild_id = ? AND user_id = ? AND giant_id = ? ORDER BY slot ASC')
      .bind(guildId, userId, giantId)
      .all<FarmPlot>();
    const group = groupRes.results ?? [];
    if (group.length !== expectedCount || group.some((p) => Number(p.crop_id) !== Number(crop.id) || Number(p.weather_destroyed) === 1 || Number(p.dry_withered) === 1 || String(p.stolen_by || '').trim())) {
      return { ok: false, message: '这株巨大化作物的状态已经变化，请刷新后重试' };
    }
    const slots = group.map((p) => Number(p.slot));
    // 普通巨大化四格允许在已有沤肥增益的土地上再次翻地沤肥：清组后四格统一覆盖为本次的双倍基础档增益。
    const bonusPct = Math.min(1000000, Math.max(0, Math.trunc(Number(baseCompostBonusPct) || 0)) * 2);
    const ids = group.map((p) => Number(p.id));
    const matchClause = group.map(() => '(q.id = ? AND COALESCE(q.state_version, 0) = ? AND q.crop_id = ? AND COALESCE(q.giant_id, 0) = ? AND q.weather_destroyed = 0 AND q.dry_withered = 0 AND TRIM(COALESCE(q.stolen_by, \'\')) = \'\')').join(' OR ');
    const matchBinds: Array<number | string> = [];
    for (const p of group) matchBinds.push(Number(p.id), Math.max(0, Math.trunc(Number(p.state_version) || 0)), Number(p.crop_id), giantId);
    const delPlots = env.DB
      .prepare(`DELETE FROM farm_plots WHERE guild_id = ? AND user_id = ? AND giant_id = ? AND id IN (${ids.map(() => '?').join(',')})
        AND EXISTS (SELECT 1 FROM farm_giants WHERE id = ? AND guild_id = ? AND user_id = ?)
        AND (SELECT COUNT(*) FROM farm_plots q WHERE q.guild_id = ? AND q.user_id = ? AND q.giant_id = ? AND (${matchClause})) = ?
        RETURNING id`)
      .bind(guildId, userId, giantId, ...ids, giantId, guildId, userId, guildId, userId, giantId, ...matchBinds, expectedCount);
    const valueRows = slots.map(() => 'SELECT ? AS guild_id, ? AS user_id, ? AS slot, ? AS pct, ? AS gold').join(' UNION ALL ');
    const buffBinds: Array<number | string> = [];
    for (const s of slots) buffBinds.push(guildId, userId, s, bonusPct, useGold ? 1 : 0);
    const insertBuffs = env.DB
      .prepare(`INSERT INTO farm_plot_buffs (guild_id, user_id, slot, compost, compost_bonus_pct, is_golden, updated_at)
        SELECT v.guild_id, v.user_id, v.slot, 1, v.pct, v.gold, datetime('now')
        FROM (${valueRows}) AS v WHERE changes() = ?
        ON CONFLICT(guild_id, user_id, slot) DO UPDATE SET compost = 1, compost_bonus_pct = excluded.compost_bonus_pct, is_golden = excluded.is_golden, updated_at = datetime('now')`)
      .bind(...buffBinds, expectedCount);
    const delGiant = env.DB
      .prepare('DELETE FROM farm_giants WHERE id = ? AND guild_id = ? AND user_id = ? AND changes() = ?')
      .bind(giantId, guildId, userId, expectedCount);
    const delRolls = env.DB
      .prepare('DELETE FROM farm_giant_rolls WHERE guild_id = ? AND user_id = ? AND block_key = ? AND NOT EXISTS (SELECT 1 FROM farm_plots WHERE guild_id = ? AND user_id = ? AND giant_id = ?)')
      .bind(guildId, userId, String(giant.block_key || ''), guildId, userId, giantId);
    let results: D1Result[];
    try {
      results = await env.DB.batch([delPlots, insertBuffs, delGiant, delRolls]);
    } catch (e) {
      console.error('[farm] giant compost batch error', e);
      return { ok: false, message: '巨大化作物翻地沤肥失败，请稍后重试' };
    }
    if (farmD1Changes(results[0]) < expectedCount) return { ok: false, message: '这块地的状态已经变化，请刷新后重试' };
    return {
      ok: true,
      message: `已翻地沤肥：清除了 ${expectedCount} 格巨大化${crop.name}（不收获），这 ${expectedCount} 格下一棵作物的产量获得双倍沤肥增益${getFarmCompostMultiplierText(bonusPct)}${hoeNote}`,
    };
  }
  await processFarmDroughtForPlot(env, plot, getFarmPlotLandForCrop(plot, land), crop, Date.now());
  if (Number(plot.dry_withered) === 1) return { ok: false, message: '植物因干涸枯死，请点击地块清理后重新种植' };
  const growth = getFarmGrowthForPlot(crop, plot, Date.now(), land);
  if (growth.stage !== 'flowering' && growth.stage !== 'fruiting') {
    return { ok: false, message: '翻地沤肥仅可在花期或结果期使用' };
  }
  const buff = await getFarmPlotBuff(env.DB, guildId, userId, slot);
  if (hasFarmCompostBuff(buff)) return { ok: false, message: '翻地沤肥生效中，必须采收下一棵作物后才能再次使用' };
  const compostBonusPct = baseCompostBonusPct;
  const results = await env.DB.batch([
    env.DB
      .prepare('DELETE FROM farm_plots WHERE id = ? AND guild_id = ? AND user_id = ? AND COALESCE(state_version, 0) = ? RETURNING id')
      .bind(plot.id, guildId, userId, Math.max(0, Math.trunc(Number(plot.state_version) || 0))),
    env.DB
      .prepare("INSERT INTO farm_plot_buffs (guild_id, user_id, slot, compost, compost_bonus_pct, is_golden, updated_at) SELECT ?, ?, ?, 1, ?, ?, datetime('now') WHERE changes() = 1 ON CONFLICT(guild_id, user_id, slot) DO UPDATE SET compost = 1, compost_bonus_pct = excluded.compost_bonus_pct, is_golden = excluded.is_golden, updated_at = datetime('now')")
      .bind(guildId, userId, slot, compostBonusPct, useGold ? 1 : 0),
  ]);
  if (farmD1Changes(results[0]) < 1) return { ok: false, message: '这块地的状态已经变化，请刷新后重试' };
  return { ok: true, message: `已翻地沤肥：下一棵作物的产量${getFarmCompostMultiplierText(compostBonusPct)}${hoeNote}` };
}

// ---------------- FS农场 · 种子库存与播种消耗 ----------------

/** 给用户增加/扣除种子（cropId = 对应作物，可长成的作物）返回改后数量 */
export async function addFarmSeeds(db: D1Database, guildId: string, userId: string, cropId: number, delta: number): Promise<number> {
  const d = Math.trunc(Number(delta) || 0);
  const row = await db
    .prepare("INSERT INTO farm_seeds (guild_id, user_id, crop_id, quantity, updated_at) VALUES (?, ?, ?, MAX(0, ?), datetime('now')) ON CONFLICT(guild_id, user_id, crop_id) DO UPDATE SET quantity = MAX(0, quantity + ?), updated_at = datetime('now') RETURNING quantity")
    .bind(guildId, userId, cropId, d, d)
    .first<{ quantity: number }>();
  return Number(row?.quantity ?? 0);
}

export async function listFarmSeeds(db: D1Database, guildId: string, userId: string): Promise<Array<{ crop_id: number; quantity: number }>> {
  const r = await db.prepare('SELECT crop_id, quantity FROM farm_seeds WHERE guild_id = ? AND user_id = ? ORDER BY crop_id ASC').bind(guildId, userId).all<{ crop_id: number; quantity: number }>();
  return r.results ?? [];
}

/** 原子扣 1 粒种子；没有种子返回 false */
export async function consumeFarmSeed(db: D1Database, guildId: string, userId: string, cropId: number): Promise<boolean> {
  const r = await db
    .prepare("UPDATE farm_seeds SET quantity = quantity - 1, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND crop_id = ? AND quantity > 0")
    .bind(guildId, userId, cropId)
    .run();
  return (((r.meta as { changes?: number })?.changes ?? 0) > 0);
}

/**
 * 播种（需要种子）：先原子扣 1 粒对应种子，再占空地；若地块已被占用则退还种子。
 * 旧调用方仍可使用 plantFarmCrop；当前指令入口应使用本函数。
 */
export async function plantFarmCropWithSeed(env: Env, guildId: string, userId: string, slot: number, cropId: number): Promise<{ ok: boolean; error?: string }> {
  if (await isFarmerOffline(env.DB, guildId, userId)) return { ok: false, error: FARM_OFFLINE_BLOCK_MESSAGE };
  const [owner, cfg, landTech, crop] = await Promise.all([getFarmPlayer(env.DB, guildId, userId), getFarmGameConfig(env.DB, guildId), getFarmLandTechEffects(env.DB, guildId, userId), getFarmCrop(env.DB, guildId, cropId)]);
  if (!crop) return { ok: false, error: '作物不存在' };
  if (isFarmOrnamentalCrop(crop) && !isFlowerbedSlot(slot)) return { ok: false, error: '观赏作物只能种植在花坛土地上' };
  if (!isFarmSlotAllowed(slot, landTech)) return { ok: false, error: isFlowerbedSlot(slot) ? '尚未解锁花坛，或花坛地块无效' : '该地块尚未解锁（需要土地改造·土地扩展）' };
  const mainLand = applyFarmLandTuning(getFarmLand(owner?.land || '') || FARM_LANDS[0], cfg);
  const land = isFlowerbedSlot(slot) ? FARM_FLOWERBED_LAND : mainLand;
  const landSnapshot = makeFarmPlotLandSnapshot(land, cfg.weedBonusPct, cfg.dryGrowthRatePct);
  const activeFood = await getFarmFoodEffect(env.DB, guildId, userId).catch(() => null);
  const cropKey = getFarmCropRegistryByName(crop.name)?.key || '';
  const plantFood = activeFood?.def.kind === 'plant' && activeFood.def.cropKey === cropKey ? activeFood : null;
  const foodMult = plantFood ? plantFood.multiplier : 1;
  const statements: D1PreparedStatement[] = [
    env.DB
      .prepare("INSERT INTO farm_plots (guild_id, user_id, slot, crop_id, planted_at, updated_at, land_snapshot, food_yield_mult) SELECT ?, ?, ?, ?, datetime('now'), datetime('now'), ?, ? FROM farm_seeds WHERE guild_id = ? AND user_id = ? AND crop_id = ? AND quantity > 0 ON CONFLICT(guild_id, user_id, slot) DO NOTHING")
      .bind(guildId, userId, slot, cropId, landSnapshot, foodMult, guildId, userId, cropId),
    env.DB
      .prepare("UPDATE farm_seeds SET quantity = quantity - 1, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND crop_id = ? AND quantity > 0 AND changes() = 1")
      .bind(guildId, userId, cropId),
  ];
  if (plantFood) {
    statements.push(env.DB.prepare("UPDATE farm_food_effects SET remaining = MAX(0, remaining - 1), updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND effect_type = ? AND remaining > 0 AND changes() = 1")
      .bind(guildId, userId, plantFood.effectType));
  }
  let results: D1Result[];
  try {
    results = await env.DB.batch(statements);
  } catch (e) {
    console.error('[farm] single plant atomic error', e);
    return { ok: false, error: '播种失败，请稍后重试' };
  }
  if (farmD1Changes(results[0]) < 1) {
    const occupied = await getFarmPlot(env.DB, guildId, userId, slot);
    if (occupied) return { ok: false, error: '这块地已经有作物了' };
    return { ok: false, error: '种子不足，请先到 /供销社 购买对应种子' };
  }
  if (farmD1Changes(results[1]) < 1) {
    console.error('[farm] single plant seed deduction missing after claim', { guildId, userId, slot, cropId });
    return { ok: false, error: '这块地已经有作物了' };
  }
  await onFarmCropPlanted(env, guildId, userId, cropId).catch(() => '');
  return { ok: true };
}
