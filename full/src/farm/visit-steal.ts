import { plotHarvest } from './harvest-calculation';
import { isTestMode } from '../auth';
import { FARM_OFFLINE_BLOCK_MESSAGE, isFarmerOffline } from '../farm-offline';
import { getPropById } from '../props';
import { Env } from '../types';
import { listFarmCrops } from './crops';
import { farmD1Changes } from './foundation';
import { getFarmGrowthForPlot, normalizeFarmWeatherHarvestMultiplier } from './growth';
import { FARM_LONG_TERM_MAX_HARVESTS, applyFarmLongTermYield, buildFarmLongTermResetWaterTimes, getFarmLongTermHarvestCount, getFarmLongTermYieldPercent, isFarmLongTermEligiblePlot, wouldFarmLongTermHarvestEnd } from './long-term-crops';
import { FarmPotatoMineTrap, findMineTool, getFarmPotatoMineTrapForSlot } from './mines';
import { getFarmPlotBuff, listFarmPlots } from './plot-repository';
import { listOwnedFarmToolKinds } from './tool-ownership';
import { FarmVisit, FARM_VISIT_GIANT_STEAL_COST, getFarmVisitGiantStealMultiplier, getFarmVisitQuotaMax, getFarmVisitStealRemaining, getFarmVisitTheftPenaltyPct, getFarmVisitTheftYieldBonusPct } from './visit-core';
import { loadVisitContext, refreshVisitHost } from './visit-session';
import { STEAL_MAX, quotaText, revisitSuffix } from './visit-quota-text';
import { getFarmLandTechEffects, rollFarmLandChance } from './land-tech';
import { isFarmOrnamentalCrop, isFarmStealableStage } from './ornamental';

function prepareRevengeCredit(env: Env, visit: FarmVisit, guildId: string, ownerId: string, thiefId: string, at: number): D1PreparedStatement[] {
  if (Number(visit.is_revenge) === 1) return [];
  return [env.DB.prepare(`INSERT INTO farm_revenge_credits (guild_id,owner_id,thief_id,source_visit_id,source_at,source_key)
    SELECT ?,?,?,?,?,? WHERE changes()=1`).bind(guildId, ownerId, thiefId, visit.id, at, `theft:${visit.id}:${at}:${crypto.randomUUID()}`)];
}

/**
 * 触发被伪装的土豆地雷：移除该颗地雷、按偷菜者余额扣除最多100资历（不足则扣到0），
 * 并立即把本次拜访剩余照料与偷菜额度清零、把冷却起点设为现在（复仇拜访除外）。东道主真实作物不做任何修改。
 */
async function triggerFarmPotatoMine(
  env: Env,
  guildId: string,
  visitId: number,
  visitorId: string,
  ownerId: string,
  trap: FarmPotatoMineTrap,
  maxSteal: number = STEAL_MAX,
): Promise<{ ok: boolean; message: string; mineTriggered?: boolean; mineFee?: number; herbicideTriggered?: boolean; herbicideUsed?: number; mineRetained?: boolean }> {
  const herbicide = await findMineTool(env, guildId, visitorId, 'HERBICIDE_SPRAY');
  const ownerLandTech = herbicide ? null : await getFarmLandTechEffects(env.DB, guildId, ownerId);
  const mineRetained = !herbicide && rollFarmLandChance(Number(ownerLandTech?.mineReuseChancePct) || 0);
  const inventoryGuard = herbicide
    ? 'AND EXISTS (SELECT 1 FROM farm_tool_inventory WHERE guild_id = ? AND user_id = ? AND item_id = ? AND quantity > 0)'
    : '';
  const statements = [
    env.DB.prepare(`UPDATE farm_plots SET potato_mine=?,state_version=state_version+1,updated_at=datetime('now')
      WHERE id=? AND state_version=? AND guild_id=? AND user_id=? AND potato_mine=1
        AND EXISTS (SELECT 1 FROM farm_players WHERE guild_id=? AND user_id=? AND offline_mode=0)
        AND EXISTS (SELECT 1 FROM farm_visits WHERE id=? AND guild_id=? AND visitor_id=? AND owner_id=? AND steal_remaining>0)
      ${inventoryGuard}`).bind(mineRetained ? 1 : 0, trap.mineId, trap.mineVersion, guildId, ownerId, guildId, ownerId, visitId, guildId, visitorId, ownerId,
      ...(herbicide ? [guildId, visitorId, herbicide.item_id] : [])),
  ];
  let feeIndex: number | undefined;
  if (herbicide) {
    statements.push(env.DB.prepare("UPDATE farm_tool_inventory SET quantity=quantity-1,updated_at=datetime('now') WHERE guild_id=? AND user_id=? AND item_id=? AND changes()=1")
      .bind(guildId, visitorId, herbicide.item_id));
    statements.push(env.DB.prepare(`UPDATE farm_visits SET steal_remaining=steal_remaining-1,remaining=help_remaining+steal_remaining-1,
      activity_version=activity_version+1,mine_log=json_insert(mine_log,'$[#]',json_object('text',?,'version',activity_version+1)),
      activity_started_at=CASE WHEN is_revenge=1 THEN activity_started_at ELSE COALESCE(activity_started_at,datetime('now')) END,updated_at=datetime('now')
      WHERE id=? AND changes()=1 RETURNING steal_remaining`).bind('使用除草剂拆除了你的土豆地雷', visitId));
  } else {
    statements.push(env.DB.prepare(`UPDATE farm_visits SET help_remaining=0,steal_remaining=0,remaining=0,
      activity_started_at=CASE WHEN is_revenge=1 OR ?=1 THEN activity_started_at ELSE datetime('now') END,
      updated_at=datetime('now') WHERE id=? AND changes()=1`).bind(isTestMode(env) ? 1 : 0, visitId));
    feeIndex = statements.length;
    statements.push(env.DB.prepare(`INSERT INTO seniority_ledger (guild_id,user_id,delta,balance_after,reason,ref_type,ref_id)
      SELECT guild_id,user_id,-MIN(100,balance),balance-MIN(100,balance),?,'FARM_POTATO_MINE',?
      FROM seniority_accounts WHERE guild_id=? AND user_id=? AND balance>0 AND changes()=1 RETURNING delta`)
      .bind('踩到土豆地雷的医药费', ownerId, guildId, visitorId));
    statements.push(env.DB.prepare("UPDATE seniority_accounts SET balance=balance-MIN(100,balance),updated_at=datetime('now') WHERE guild_id=? AND user_id=? AND changes()=1")
      .bind(guildId, visitorId));
  }
  const results = await env.DB.batch(statements);
  if (!farmD1Changes(results[0])) return { ok: false, message: '地雷或拜访状态已变化，请刷新后重试' };
  if (herbicide) {
    const remaining = (results[2]?.results?.[0] as { steal_remaining: number })?.steal_remaining;
    return {
      ok: true, herbicideTriggered: true, herbicideUsed: 1,
      message: `除草剂生效：消耗 1 个除草剂拆除了土豆地雷，本次未损失资历。剩余偷菜额度：${remaining}/${maxSteal}`
    };
  }
  const fee = -Number((results[feeIndex!]?.results?.[0] as { delta?: number } | undefined)?.delta ?? 0);
  return { ok: true, mineTriggered: true, mineFee: fee, ...(mineRetained ? { mineRetained: true } : {}), message: `你被伪装的土豆地雷骗了！医药费-${fee}${mineRetained ? '；土地改造生效：这颗地雷未被消耗，仍会继续埋伏' : ''}` };
}

export async function performFarmVisitSteal(env: Env, guildId: string, visitId: number, visitorId: string, slot: number): Promise<{ ok: boolean; message: string; full?: boolean; stolen?: number; mineTriggered?: boolean; mineFee?: number; herbicideTriggered?: boolean; herbicideUsed?: number; mineRetained?: boolean }> {
  const ctx = await loadVisitContext(env, guildId, visitId);
  if (!ctx) return { ok: false, message: '拜访记录不存在，请重新使用 /拜访土地' };
  if (String(ctx.visit.visitor_id) !== String(visitorId)) return { ok: false, message: '只有发起本次拜访的人可以互动' };
  if (await isFarmerOffline(env.DB, guildId, ctx.visit.owner_id)) return { ok: false, message: FARM_OFFLINE_BLOCK_MESSAGE };
  const { stealMax } = getFarmVisitQuotaMax(ctx.visit);
  const stealRemainingBefore = getFarmVisitStealRemaining(ctx.visit);
  const theftYieldBonusPct = getFarmVisitTheftYieldBonusPct(ctx.visit);
  const theftYieldMultiplier = 1 + theftYieldBonusPct / 100;
  if (!(stealRemainingBefore > 0)) return { ok: false, message: `本次拜访的 ${stealMax} 次偷菜额度已用完，${revisitSuffix(env)}` };
  const ownedKinds = await listOwnedFarmToolKinds(env, guildId, visitorId).catch(() => new Set<string>());
  const hasGoldWheelbarrow = ownedKinds.has('GOLDEN_WHEELBARROW');
  if (!hasGoldWheelbarrow && !ownedKinds.has('WHEELBARROW')) {
    return { ok: false, message: '你没有独轮手推车或金独轮车，无法偷菜（可在 /供销社 农具类别购买，持有即可，不消耗）' };
  }
  await refreshVisitHost(env, guildId, ctx);
  const ownerId = ctx.visit.owner_id;
  const [hostPlots, hostCrops] = await Promise.all([
    listFarmPlots(env.DB, guildId, ownerId),
    listFarmCrops(env.DB, guildId),
  ]);
  const mineTrap = getFarmPotatoMineTrapForSlot(hostPlots, hostCrops, slot);
  if (mineTrap) return await triggerFarmPotatoMine(env, guildId, visitId, visitorId, ownerId, mineTrap, stealMax);
  const plot = hostPlots.find((p) => Number(p.slot) === Number(slot));
  if (!plot) return { ok: false, message: '这块地没有作物' };

  // 金独轮车偷巨大化：拆回四株干净的花期小作物，不额外减产；访客获得四颗作物的基础产量之和；消耗 3 次偷菜额度
  if (Number(plot.giant_id) > 0) {
    if (!hasGoldWheelbarrow) return { ok: false, message: '巨大化作物需要金独轮车才能偷取' };
    if (stealRemainingBefore < FARM_VISIT_GIANT_STEAL_COST) {
      return { ok: false, message: `偷取巨大化作物需要消耗 ${FARM_VISIT_GIANT_STEAL_COST} 次偷菜额度，本次剩余 ${stealRemainingBefore}/${stealMax}，额度不足` };
    }
    const giantCrop = hostCrops.find(c => Number(c.id) === Number(plot.crop_id));
    if (!giantCrop) return { ok: false, message: '这个作物的配置已被删除' };
    const giantStealMultiplier = getFarmVisitGiantStealMultiplier(ctx.visit);
    const requestedReward = Math.max(0, Math.trunc(Math.max(0, Number(giantCrop.harvest_amount) || 0) * giantStealMultiplier));
    const giant = await env.DB
      .prepare('SELECT id, block_key, is_gold, is_gigantamax, COALESCE(mutation_prop_id, 0) AS mutation_prop_id, COALESCE(mutation_quantity, 0) AS mutation_quantity FROM farm_giants WHERE id = ? AND guild_id = ? AND user_id = ?')
      .bind(plot.giant_id, guildId, ownerId)
      .first<{ id: number; block_key: string; is_gold: number; is_gigantamax?: number; mutation_prop_id?: number; mutation_quantity?: number }>()
      .catch(() => null);
    if (!giant) return { ok: false, message: '巨大化记录不存在，请刷新土地后重试' };
    if (Number(giant.is_gigantamax) === 1) return { ok: false, message: '这株极巨化作物受到保护，即使是金独轮车也无法偷取；只能由东道主采收。' };
    if (Number(giant.is_gold) === 1) return { ok: false, message: '这株金巨大化作物受到保护，无法被偷取；只能由东道主采收。' };
    const giantGroup = hostPlots.filter(p => Number(p.giant_id) === Number(plot.giant_id)).sort((a, b) => Number(a.slot) - Number(b.slot));
    const giantSlots = giantGroup.map((r) => Number(r.slot));
    if (giantSlots.length !== 4 || giantGroup.some((p) => Number(p.crop_id) !== Number(giantCrop.id) || Number(p.weather_destroyed) === 1 || Number(p.dry_withered) === 1 || String(p.stolen_by || '').trim())) {
      return { ok: false, message: '这株巨大化作物的状态已经变化，请刷新土地后重试' };
    }
    const now = Date.now();
    const giantId = Number(plot.giant_id);
    const giantMutationPropId = Number(giant.mutation_prop_id) || 0;
    const giantMutationQty = Math.max(0, Math.trunc(Number(giant.mutation_quantity) || 0));
    const giantMutated = giantMutationPropId > 0 && giantMutationQty > 0;
    const giantReward = giantMutated
      ? Math.min(giantMutationQty, requestedReward)
      : Math.floor(requestedReward * theftYieldMultiplier);
    const giantPropMeta = giantMutated ? await getPropById(env.DB, guildId, giantMutationPropId).catch(() => null) : null;
    const giantPropName = giantPropMeta?.name || '变异道具';
    const giantIds = giantGroup.map((p) => Number(p.id));
    const slotPlaceholders = giantSlots.map(() => '?').join(',');
    const matchClause = giantGroup.map(() => '(q.id = ? AND COALESCE(q.state_version, 0) = ? AND q.crop_id = ? AND q.weather_destroyed = 0 AND q.dry_withered = 0 AND TRIM(COALESCE(q.stolen_by, \'\')) = \'\')').join(' OR ');
    const matchBinds: Array<number | string> = [];
    for (const p of giantGroup) matchBinds.push(Number(p.id), Math.max(0, Math.trunc(Number(p.state_version) || 0)), Number(p.crop_id));
    const opKey = crypto.randomUUID();
    const stealEntry = { opKey, slot, crop: giantCrop.name, reduced: false, after: 0, giant: true, slots: giantSlots, taken: giantReward, at: now };
    try {
      const guardedUpdate = env.DB
        .prepare(
          `UPDATE farm_plots
              SET giant_id = 0,
                  mutation_prop_id = 0,
                  mutation_quantity = 0,
                  mutation_rolled = 0,
                  weed_mask = 0,
                  water_times = '[]',
                  weather_sun_events = '[]',
                   weather_sun_bonus_pcts = '[]',
                  weather_harvest_mult = 1,
                  weather_storm_hit = 0,
                  weather_destroyed = 0,
                  force_fruiting = 0,
                  fert_mask = 0,
                  fert_yield_pct = 0,
                  fert_boost_events = '[]',
                  dry_mask = 0,
                  dry_withered = 0,
                  flowering_reset_at = ?,
                  stolen_by = '',
                  state_version = COALESCE(state_version, 0) + 1,
                  updated_at = datetime('now')
            WHERE guild_id = ? AND user_id = ? AND giant_id = ? AND id IN (${giantIds.map(() => '?').join(',')})
              AND EXISTS (SELECT 1 FROM farm_giants WHERE id = ? AND guild_id = ? AND user_id = ? AND COALESCE(is_gold, 0) = 0 AND COALESCE(is_gigantamax, 0) = 0 AND mutation_prop_id = ? AND mutation_quantity = ?)
              AND EXISTS (SELECT 1 FROM farm_visits v JOIN farm_players p ON p.guild_id = v.guild_id AND p.user_id = v.owner_id WHERE v.id = ? AND v.guild_id = ? AND v.visitor_id = ? AND v.steal_remaining >= 3 AND p.offline_mode = 0)
              AND (SELECT COUNT(*) FROM farm_plots q WHERE q.guild_id = ? AND q.user_id = ? AND q.giant_id = ? AND (${matchClause})) = 4
            RETURNING slot`
        )
        .bind(now, guildId, ownerId, giantId, ...giantIds, giantId, guildId, ownerId, giantMutationPropId, giantMutationQty, visitId, guildId, visitorId, guildId, ownerId, giantId, ...matchBinds);
      const visitUpdate = env.DB
        .prepare("UPDATE farm_visits SET steal_remaining = steal_remaining - ?, remaining = MAX(0, COALESCE(help_remaining, 0)) + MAX(0, steal_remaining - ?), activity_version = activity_version + 1, steal_log = json_insert(COALESCE(steal_log, '[]'), '$[#]', json_set(json(?),'$.version',activity_version+1)), activity_started_at = CASE WHEN COALESCE(is_revenge, 0) = 1 THEN activity_started_at ELSE COALESCE(activity_started_at, datetime('now')) END, updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND visitor_id = ? AND steal_remaining >= 3 AND changes() = 4 RETURNING steal_remaining, help_remaining")
        .bind(FARM_VISIT_GIANT_STEAL_COST, FARM_VISIT_GIANT_STEAL_COST, JSON.stringify(stealEntry), visitId, guildId, visitorId);
      const clearBuffs = env.DB
        .prepare(
          `DELETE FROM farm_plot_buffs
            WHERE guild_id = ? AND user_id = ? AND slot IN (${slotPlaceholders})
              AND EXISTS (SELECT 1 FROM farm_visits WHERE id = ? AND json_extract(steal_log, '$[#-1].opKey') = ?)`
        )
        .bind(guildId, ownerId, ...giantSlots, visitId, opKey);
      const deleteGiant = env.DB
        .prepare(
          `DELETE FROM farm_giants
            WHERE id = ? AND guild_id = ? AND user_id = ?
              AND EXISTS (SELECT 1 FROM farm_visits WHERE id = ? AND json_extract(steal_log, '$[#-1].opKey') = ?)`
        )
        .bind(giantId, guildId, ownerId, visitId, opKey);
      const resetRolls = env.DB
        .prepare(
          `DELETE FROM farm_giant_rolls
            WHERE guild_id = ? AND user_id = ? AND block_key = ? AND plot_ids = ?
              AND EXISTS (SELECT 1 FROM farm_visits WHERE id = ? AND json_extract(steal_log, '$[#-1].opKey') = ?)`
        )
        .bind(guildId, ownerId, String(giant.block_key || ''), giantIds.join(','), visitId, opKey);
      const addReward = giantMutated
        ? env.DB
          .prepare(
            `INSERT INTO prop_inventory (guild_id, user_id, prop_id, quantity, updated_at)
             SELECT ?, ?, ?, ?, datetime('now') WHERE changes() = 1
             ON CONFLICT(guild_id, user_id, prop_id) DO UPDATE SET
               quantity = prop_inventory.quantity + excluded.quantity,
               updated_at = datetime('now')`
          )
          .bind(guildId, visitorId, giantMutationPropId, giantReward)
        : env.DB
          .prepare(
            `INSERT INTO farm_inventory (guild_id, user_id, crop_id, quantity, updated_at)
             SELECT ?, ?, ?, ?, datetime('now') WHERE changes() = 1
             ON CONFLICT(guild_id, user_id, crop_id) DO UPDATE SET
               quantity = farm_inventory.quantity + excluded.quantity,
               updated_at = datetime('now')`
          )
          .bind(guildId, visitorId, giantCrop.id, giantReward);
      const credits = prepareRevengeCredit(env, ctx.visit, guildId, ownerId, visitorId, now);
      const batchResults = await env.DB.batch([guardedUpdate, visitUpdate, ...(giantReward > 0 ? [addReward] : []), ...credits, clearBuffs, deleteGiant, resetRolls]);
      const row = (batchResults[1]?.results ?? [])[0] as { steal_remaining?: number; help_remaining?: number } | undefined;
      if (farmD1Changes(batchResults[0]) < 4 || !row) {
        return { ok: false, message: '这株巨大化作物的状态已经变化或偷菜额度不足，偷取失败，本次未扣除偷菜额度' };
      }
      const remaining = Math.max(0, Number(row.steal_remaining) || 0);
      const helpRemaining = Math.max(0, Number(row.help_remaining) || 0);
      const slotText = giantSlots.map((s) => `${s + 1}号地`).join('、');
      return {
        ok: true,
        stolen: giantReward,
        message: giantMutated
          ? `偷取成功：用金独轮车偷走了 <@${ownerId}> 的${slotText}变异巨大化${giantCrop.name}，获得 道具「${giantPropName}」×${giantReward}（已放入你的道具背包，可用 /我的道具 查看）；四格已变为四株花期的${giantCrop.name}（变异已清除、清空为基础状态，不额外减产）。本次偷取消耗 ${FARM_VISIT_GIANT_STEAL_COST} 次偷菜额度。${quotaText(helpRemaining, remaining, ctx.visit)}`
          : `偷取成功：用金独轮车偷走了 <@${ownerId}> 的${slotText}巨大化${giantCrop.name}，获得 ${giantCrop.name} ×${giantReward}（已放入你的农场仓库）；四格已变为四株花期的${giantCrop.name}（清空为基础状态，不额外减产）。本次偷取消耗 ${FARM_VISIT_GIANT_STEAL_COST} 次偷菜额度。${quotaText(helpRemaining, remaining, ctx.visit)}`,
      };
    } catch (e) {
      console.error('[farmvisit] golden wheelbarrow giant steal error', e);
      return { ok: false, message: '偷取巨大化作物失败，请稍后重试' };
    }
  }

  if (String(plot.stolen_by || '').trim()) return { ok: false, message: '这株作物已经被偷光了' };
  if (Number(plot.weather_destroyed) === 1) return { ok: false, message: '植物已被暴雨摧毁，无法偷取' };
  if (Number(plot.dry_withered) === 1) return { ok: false, message: '植物因干涸枯死，无法偷取' };
  const crop = hostCrops.find(c => Number(c.id) === Number(plot.crop_id));
  if (!crop) return { ok: false, message: '这个作物的配置已被删除' };
  const now = Date.now();
  const g = getFarmGrowthForPlot(crop, plot, now, ctx.land);
  if (!isFarmStealableStage(crop, g.stageIndex)) return { ok: false, message: isFarmOrnamentalCrop(crop) ? '观赏作物只能偷取结果期' : '只能偷取结果期的植物' };

  const penaltyPct = getFarmVisitTheftPenaltyPct(ctx.visit);

  const mult = normalizeFarmWeatherHarvestMultiplier(plot.weather_harvest_mult);
  const newMult = Math.round(mult * (1 - penaltyPct / 100) * 1000000) / 1000000;
  const buff = await getFarmPlotBuff(env.DB, guildId, ownerId, slot);
  const beforeAmount = plotHarvest(crop, ctx.land, plot, buff, { weather: mult });
  const afterAmount = plotHarvest(crop, ctx.land, plot, buff, { weather: newMult });
  const mutationPropId = Number(plot.mutation_prop_id) || 0;
  const mutationQuantity = Math.max(0, Math.trunc(Number(plot.mutation_quantity) || 0));
  const mutated = mutationPropId > 0 && mutationQuantity > 0;
  const longTermEligible = !mutated && isFarmLongTermEligiblePlot(crop, plot);
  const longTermCount = getFarmLongTermHarvestCount(plot);
  const longTermBeforeAmount = longTermEligible ? applyFarmLongTermYield(beforeAmount, longTermCount) : beforeAmount;
  const longTermAfterSameCount = longTermEligible ? applyFarmLongTermYield(afterAmount, longTermCount) : afterAmount;
  const rawReduction = Math.max(1, beforeAmount - afterAmount);
  const reduction = longTermEligible ? Math.max(1, longTermBeforeAmount - longTermAfterSameCount) : rawReduction;
  const full = afterAmount <= 1 || (mutated && rawReduction >= mutationQuantity);
  // 变异时已定量，后续科技或天气变化不能凭空增减这份道具。
  const longTermExhausted = longTermEligible && wouldFarmLongTermHarvestEnd(longTermCount);
  const longTermReset = longTermEligible && !longTermExhausted;
  const longTermNextCount = longTermEligible ? longTermCount + 1 : longTermCount;
  const stolenAmount = full ? (mutated ? mutationQuantity : longTermBeforeAmount) : reduction;
  // “偷窃最终获得收益”只放大普通作物到手的果实与巨大化果实；变异道具按东道主原剩余数量定量。
  // 完整偷光时封顶东道主偷前预计最终产量；向下取整。
  let rewardAmount = stolenAmount;
  if (!mutated) {
    rewardAmount = Math.floor(stolenAmount * theftYieldMultiplier);
    if (full) rewardAmount = Math.min(rewardAmount, longTermBeforeAmount);
  }
  const propMeta = mutated ? await getPropById(env.DB, guildId, mutationPropId).catch(() => null) : null;
  const propName = propMeta?.name || '变异道具';
  const ownerMutationRemaining = mutated ? Math.max(0, mutationQuantity - stolenAmount) : 0;
  const ownerAfterAmount = longTermReset
    ? applyFarmLongTermYield(afterAmount, longTermNextCount)
    : longTermExhausted ? 0 : full ? 0 : mutated ? ownerMutationRemaining : afterAmount;
  const version = Math.max(0, Math.trunc(Number(plot.state_version) || 0));
  const stealEntry = {
    slot, crop: crop.name, reduced: !full, reducedPct: penaltyPct, after: ownerAfterAmount, taken: rewardAmount, at: now,
    ...(longTermEligible ? { longTerm: true, longTermCount: longTermNextCount, longTermExhausted } : {}),
  };
  const visitGuardSql = "AND EXISTS (SELECT 1 FROM farm_visits v JOIN farm_players p ON p.guild_id = v.guild_id AND p.user_id = v.owner_id WHERE v.id = ? AND v.guild_id = ? AND v.visitor_id = ? AND v.steal_remaining >= 1 AND p.offline_mode = 0)";
  const longTermResetUpdate = env.DB
    .prepare(`UPDATE farm_plots SET weather_harvest_mult = ?, long_term_harvest_count = ?, water_times = ?, weed_mask = COALESCE(weed_mask, 0) & ~4, fert_mask = COALESCE(fert_mask, 0) & ~4, flowering_reset_at = ?, force_fruiting = 0, stolen_by = '', mutation_prop_id = 0, mutation_quantity = 0, mutation_rolled = 0, state_version = COALESCE(state_version, 0) + 1, updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND user_id = ? AND crop_id = ? AND COALESCE(giant_id, 0) = 0 AND COALESCE(state_version, 0) = ? AND COALESCE(long_term_harvest_count, 0) = ? AND weather_destroyed = 0 AND dry_withered = 0 AND TRIM(COALESCE(stolen_by, '')) = '' ${visitGuardSql}`)
    .bind(newMult, longTermNextCount, buildFarmLongTermResetWaterTimes(plot.water_times), now, plot.id, guildId, ownerId, crop.id, version, longTermCount, visitId, guildId, visitorId);
  const longTermExhaustedUpdate = env.DB
    .prepare(`UPDATE farm_plots SET weather_harvest_mult = ?, weather_destroyed = 1, stolen_by = ?, long_term_harvest_count = ?, mutation_prop_id = 0, mutation_quantity = 0, mutation_rolled = 0, state_version = COALESCE(state_version, 0) + 1, updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND user_id = ? AND crop_id = ? AND COALESCE(giant_id, 0) = 0 AND COALESCE(state_version, 0) = ? AND COALESCE(long_term_harvest_count, 0) = ? AND weather_destroyed = 0 AND dry_withered = 0 AND TRIM(COALESCE(stolen_by, '')) = '' ${visitGuardSql}`)
    .bind(newMult, visitorId, longTermNextCount, plot.id, guildId, ownerId, crop.id, version, longTermCount, visitId, guildId, visitorId);
  const hostUpdate = longTermReset
    ? longTermResetUpdate
    : longTermExhausted
      ? longTermExhaustedUpdate
      : full
    ? env.DB
      .prepare("UPDATE farm_plots SET weather_harvest_mult = ?, weather_destroyed = 1, stolen_by = ?, mutation_prop_id = 0, mutation_quantity = 0, mutation_rolled = 0, state_version = COALESCE(state_version, 0) + 1, updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND user_id = ? AND crop_id = ? AND COALESCE(giant_id, 0) = 0 AND COALESCE(state_version, 0) = ? AND weather_destroyed = 0 AND dry_withered = 0 AND TRIM(COALESCE(stolen_by, '')) = '' AND EXISTS (SELECT 1 FROM farm_visits v JOIN farm_players p ON p.guild_id = v.guild_id AND p.user_id = v.owner_id WHERE v.id = ? AND v.guild_id = ? AND v.visitor_id = ? AND v.steal_remaining >= 1 AND p.offline_mode = 0)")
      .bind(newMult, visitorId, plot.id, guildId, ownerId, crop.id, version, visitId, guildId, visitorId)
    : env.DB
      .prepare("UPDATE farm_plots SET weather_harvest_mult = ?, flowering_reset_at = ?, force_fruiting = 0, stolen_by = '', mutation_quantity = CASE WHEN mutation_prop_id > 0 THEN MAX(0, mutation_quantity - ?) ELSE 0 END, mutation_rolled = 0, state_version = COALESCE(state_version, 0) + 1, updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND user_id = ? AND crop_id = ? AND COALESCE(giant_id, 0) = 0 AND COALESCE(state_version, 0) = ? AND weather_destroyed = 0 AND dry_withered = 0 AND TRIM(COALESCE(stolen_by, '')) = '' AND EXISTS (SELECT 1 FROM farm_visits v JOIN farm_players p ON p.guild_id = v.guild_id AND p.user_id = v.owner_id WHERE v.id = ? AND v.guild_id = ? AND v.visitor_id = ? AND v.steal_remaining >= 1 AND p.offline_mode = 0)")
      .bind(newMult, now, stolenAmount, plot.id, guildId, ownerId, crop.id, version, visitId, guildId, visitorId);
  const visitUpdate = env.DB
    .prepare("UPDATE farm_visits SET steal_remaining = steal_remaining - 1, remaining = MAX(0, COALESCE(help_remaining, 0)) + MAX(0, steal_remaining - 1), activity_version = activity_version + 1, steal_log = json_insert(COALESCE(steal_log, '[]'), '$[#]', json_set(json(?),'$.version',activity_version+1)), activity_started_at = CASE WHEN COALESCE(is_revenge, 0) = 1 THEN activity_started_at ELSE COALESCE(activity_started_at, datetime('now')) END, updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND visitor_id = ? AND steal_remaining >= 1 AND changes() = 1 RETURNING steal_remaining, help_remaining")
    .bind(JSON.stringify(stealEntry), visitId, guildId, visitorId);
  const addReward = mutated
    ? env.DB
      .prepare(
        `INSERT INTO prop_inventory (guild_id, user_id, prop_id, quantity, updated_at)
         SELECT ?, ?, ?, ?, datetime('now') WHERE changes() = 1
         ON CONFLICT(guild_id, user_id, prop_id) DO UPDATE SET
           quantity = prop_inventory.quantity + excluded.quantity,
           updated_at = datetime('now')`
      )
      .bind(guildId, visitorId, mutationPropId, stolenAmount)
    : env.DB
      .prepare(
        `INSERT INTO farm_inventory (guild_id, user_id, crop_id, quantity, updated_at)
         SELECT ?, ?, ?, ?, datetime('now') WHERE changes() = 1
         ON CONFLICT(guild_id, user_id, crop_id) DO UPDATE SET
           quantity = farm_inventory.quantity + excluded.quantity,
           updated_at = datetime('now')`
      )
        .bind(guildId, visitorId, crop.id, rewardAmount);
  let results: D1Result[];
  const credits = prepareRevengeCredit(env, ctx.visit, guildId, ownerId, visitorId, now);
  try {
    results = await env.DB.batch([hostUpdate, visitUpdate, addReward, ...credits]);
  } catch (e) {
    console.error('[farmvisit] steal update error', e);
    return { ok: false, message: '偷菜失败，本次未扣除偷菜额度，请稍后重试' };
  }
  const row = (results[1]?.results ?? [])[0] as { steal_remaining?: number; help_remaining?: number } | undefined;
  if (farmD1Changes(results[0]) < 1 || !row) {
    return { ok: false, message: '这株作物状态已经变化或偷菜额度不足，偷菜失败，本次未扣除偷菜额度' };
  }
  const remaining = Math.max(0, Number(row.steal_remaining) || 0);
  const helpRemaining = Math.max(0, Number(row.help_remaining) || 0);
  if (longTermReset) {
    return {
      ok: true,
      full,
      stolen: rewardAmount,
      message: `偷菜成功：从 <@${ownerId}> 的${slot + 1}号地偷走了${crop.name} ×${rewardAmount}（已放入你的农场仓库）；长期作物退回花期并重置花期浇水/除草/施肥资格，本次为累计第 ${longTermNextCount}/${FARM_LONG_TERM_MAX_HARVESTS} 次收获，下次产量按 ${getFarmLongTermYieldPercent(longTermNextCount)}%（偷后东道主预计收成 ${ownerAfterAmount}，已含长期减产与偷窃减产${penaltyPct}%）。${quotaText(helpRemaining, remaining, ctx.visit)}`,
    };
  }
  if (longTermExhausted) {
    return {
      ok: true,
      full: true,
      stolen: rewardAmount,
      message: `偷菜成功：从 <@${ownerId}> 的${slot + 1}号地偷走了${crop.name} ×${rewardAmount}（已放入你的农场仓库）；长期作物累计第 ${longTermNextCount}/${FARM_LONG_TERM_MAX_HARVESTS} 次收获，已达上限并结束生长，土地标注“被<@${visitorId}>偷走了”。${quotaText(helpRemaining, remaining, ctx.visit)}`,
    };
  }
  if (full) {
    return {
      ok: true,
      full: true,
      stolen: rewardAmount,
      message: mutated
        ? `偷菜成功：从 <@${ownerId}> 的${slot + 1}号地偷走了变异${crop.name}，获得 道具「${propName}」×${rewardAmount}（已放入你的道具背包，可用 /我的道具 查看）；东道主这株作物已被偷光，变异已清除，土地标注“被<@${visitorId}>偷走了”。${quotaText(helpRemaining, remaining, ctx.visit)}`
        : `偷菜成功：从 <@${ownerId}> 的${slot + 1}号地偷走了${crop.name} ×${rewardAmount}（已放入你的农场仓库）；东道主这株作物已被偷光，土地标注“被<@${visitorId}>偷走了”。${quotaText(helpRemaining, remaining, ctx.visit)}`,
    };
  }
  return {
    ok: true,
    full: false,
    stolen: rewardAmount,
    message: mutated
    ? `偷菜成功：从 <@${ownerId}> 的${slot + 1}号地偷走了变异${crop.name}，获得 道具「${propName}」×${rewardAmount}（已放入你的道具背包，可用 /我的道具 查看）；东道主剩余仍为变异状态，剩余道具数量 ${ownerMutationRemaining}；植物回退到花期并减产${penaltyPct}%（偷后东道主预计收成 ${ownerMutationRemaining}）。${quotaText(helpRemaining, remaining, ctx.visit)}`
    : `偷菜成功：从 <@${ownerId}> 的${slot + 1}号地偷走了${crop.name} ×${rewardAmount}（已放入你的农场仓库）；植物回退到花期并减产${penaltyPct}%（偷后东道主预计收成 ${afterAmount}）。${quotaText(helpRemaining, remaining, ctx.visit)}`,
  };
}
