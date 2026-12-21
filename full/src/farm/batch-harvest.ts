import { plotHarvest } from './harvest-calculation';
import { harvestCredit } from './harvest-settlement';
import { giantFruitReward } from './giant-reward';
import { getGoldenExhibitByCropName } from '../farm-exhibit';
import { FARM_GIGANTAMAX_MULTIPLIER, getGigantamaxDefByCropName } from '../farm-gigantamax';
import { FARM_OFFLINE_BLOCK_MESSAGE } from '../farm-offline';
import { getPropById } from '../props';
import { Env } from '../types';
import { FarmCrop, listFarmCrops } from './crops';
import { FARM_STEAL_TICKET_UNITS_PER_TICKET, buildFarmStealTicketGrantStatement, getFarmStealTicketState, type FarmStealTicketState } from './steal-tickets';
import { FARM_LANDS, farmD1Changes, getFarmLand } from './foundation';
import { FARM_GIANT_MULTIPLIER, FarmGiant, listFarmGiants } from './giant-repository';
import { FarmPlot, FarmPlotBuff, getFarmGrowthForPlot, hasFarmCompostBuff } from './growth';
import { applyFarmLongTermYield, buildFarmLongTermResetStatement, getFarmLongTermHarvestCount, isFarmLongTermEligiblePlot, wouldFarmLongTermHarvestEnd } from './long-term-crops';
import { listFarmPlotBuffs, listFarmPlots } from './plot-repository';
import { FarmActionResult } from './plots';
import { hasFarmToolKind } from './tool-ownership';
import { type FarmBatchContext, getBatchOwner, batchOwnerOffline, getBatchWeather, settleBatchGiants, normalizeSelectedSlots } from './batch-context';
import { buildFarmSeedRetentionInsert, rollFarmLandChance } from './land-tech';
import { buildFarmOrnamentalRottenGrantStatement, buildFarmOrnamentalSeedGrantStatement, getFarmCropFruitName, getFarmOrnamentalHarvestKind, getFarmRottenFlowerItemId, isFarmOrnamentalCrop, type FarmOrnamentalHarvestKind } from './ornamental';

/**
 * 小推车：一键采收所有已到结果期的自有作物（含可采收的巨大化/极巨化）。
 * 批量实现：一次加载田块/作物/buff/巨大化快照并纯计算采收计划，再用条件 DELETE 批量占位；
 * 只对真正删除成功的地块在一个奖励 batch 中统一入仓、发放雕像和清理 buff，不再逐块复用单株查询。
 */
export async function harvestAllFruitingFarmPlots(env: Env, guildId: string, userId: string, selectedSlots?: number[], context: FarmBatchContext = {}): Promise<FarmActionResult & { harvested?: number; stealTicket?: FarmStealTicketState }> {
  const [hasMower, owner] = await Promise.all([
    hasFarmToolKind(env, guildId, userId, 'MOWER').catch(() => false),
    getBatchOwner(env, guildId, userId, context),
  ]);
  if (batchOwnerOffline(owner)) return { ok: false, message: FARM_OFFLINE_BLOCK_MESSAGE };
  if (!hasMower) {
    return { ok: false, message: '还没有小推车，无法一键收割。可在 /供销社 查看农具。' };
  }
  if (!owner?.land) return { ok: false, message: '请先使用 /我的农场 认领土地' };
  const land = getFarmLand(owner.land) || FARM_LANDS[0];
  const selected = normalizeSelectedSlots(selectedSlots);
  if (selected && !selected.size) return { ok: false, message: '请先选择要收割的地块', harvested: 0 };
  const { now } = await getBatchWeather(env, guildId, context);
  const [plots, crops, buffs] = await Promise.all([
    listFarmPlots(env.DB, guildId, userId),
    listFarmCrops(env.DB, guildId),
    listFarmPlotBuffs(env.DB, guildId, userId),
  ]);
  await settleBatchGiants(env, guildId, userId, land, now, context, crops, plots, buffs);
  const giants = plots.some(plot => Number(plot.giant_id) > 0) ? await listFarmGiants(env.DB, guildId, userId) : [];
  const cropMap = new Map<number, FarmCrop>();
  for (const c of crops) cropMap.set(Number(c.id), c);
  const buffMap = new Map<number, FarmPlotBuff>();
  for (const b of buffs) if (hasFarmCompostBuff(b) && Number.isInteger(Number(b.slot))) buffMap.set(Number(b.slot), b);
  const giantMap = new Map<number, FarmGiant>();
  for (const g of giants) giantMap.set(Number(g.id), g);

  const normalPlans: Array<{ plot: FarmPlot; slot: number; cropId: number; cropName: string; amount: number; consumeBuff: boolean; propId: number; propQuantity: number; longTermEligible: boolean; longTermReset: boolean; longTermCount: number; seedRetained: boolean; ornamentalKind?: FarmOrnamentalHarvestKind; ornamentalName?: string }> = [];
  const giantPlans: Array<{ giantId: number; plots: FarmPlot[]; cropId: number; cropName: string; amount: number; goldKey: string; goldName: string; gmaxKey: string; gmaxName: string; propId: number; propQuantity: number; seedRetained: boolean }> = [];
  const seenGiants = new Set<number>();
  const reasons = new Map<string, number>();
  const skip = (reason: string) => reasons.set(reason, (reasons.get(reason) || 0) + 1);
  for (const p of plots) {
    if (selected && !selected.has(Number(p.slot))) continue;
    if (String(p.stolen_by || '').trim() || Number(p.weather_destroyed) === 1 || Number(p.dry_withered) === 1) continue;
    const crop = cropMap.get(Number(p.crop_id));
    if (!crop) continue;
    const giantId = Number(p.giant_id);
    if (giantId > 0) {
      if (seenGiants.has(giantId)) continue;
      seenGiants.add(giantId);
      const giant = giantMap.get(giantId);
      if (!giant) { skip('巨大化记录不存在，请返回农场刷新'); continue; }
      const gigantamax = Number(giant.is_gigantamax) === 1;
      const gold = !gigantamax && Number(giant.is_gold) === 1;
      const group = plots.filter((x) => Number(x.giant_id) === giantId).sort((a, b) => Number(a.slot) - Number(b.slot));
      const expectedCount = gigantamax ? 9 : 4;
      if (group.length !== expectedCount || group.some((x) => Number(x.crop_id) !== Number(crop.id) || Number(x.weather_destroyed) === 1 || Number(x.dry_withered) === 1 || String(x.stolen_by || '').trim())) {
        skip('巨大化作物状态异常，请刷新农场后再试');
        continue;
      }
      const multiplier = Number(giant.reward_multiplier) > 0 ? Number(giant.reward_multiplier) : (gigantamax ? FARM_GIGANTAMAX_MULTIPLIER : FARM_GIANT_MULTIPLIER);
      const amount = giantFruitReward(Number(giant.base_amount), multiplier, p.tech_tree_yield_pct);
      const giantPropId = Number(giant.mutation_prop_id) || 0;
      const giantPropQuantity = Math.max(0, Math.trunc(Number(giant.mutation_quantity) || 0));
      const goldDef = gold ? getGoldenExhibitByCropName(crop.name) : undefined;
      const gmaxDef = gigantamax ? getGigantamaxDefByCropName(crop.name) : undefined;
      giantPlans.push({
        giantId,
        plots: group,
        cropId: Number(crop.id),
        cropName: crop.name,
        amount,
        goldKey: goldDef?.key || '',
        goldName: goldDef?.statueName || '',
        gmaxKey: gmaxDef?.key || '',
        gmaxName: gmaxDef?.statueName || '',
        propId: giantPropId > 0 && giantPropQuantity > 0 ? giantPropId : 0,
        propQuantity: giantPropId > 0 && giantPropQuantity > 0 ? giantPropQuantity : 0,
        seedRetained: !(giantPropId > 0 && giantPropQuantity > 0) && rollFarmLandChance(Number(p.tech_land_seed_retention_pct) || 0),
      });
      continue;
    }
    const growth = getFarmGrowthForPlot(crop, p, now, land);
    if (isFarmOrnamentalCrop(crop)) {
      const kind = getFarmOrnamentalHarvestKind(crop, growth.stageIndex);
      if (!kind) continue;
      const bouquetPreview = plotHarvest(crop, land, p, buffMap.get(Number(p.slot)));
      const amount = kind === 'bouquet' ? bouquetPreview : kind === 'seeds' ? bouquetPreview * 2 : 1;
      const ornamentalName = kind === 'bouquet' ? getFarmCropFruitName(crop) : kind === 'seeds' ? `${crop.name}种子` : '腐烂花朵';
      normalPlans.push({
        plot: p,
        slot: Number(p.slot),
        cropId: Number(crop.id),
        cropName: crop.name,
        amount,
        consumeBuff: hasFarmCompostBuff(buffMap.get(Number(p.slot))),
        propId: 0,
        propQuantity: 0,
        longTermEligible: false,
        longTermReset: false,
        longTermCount: 0,
        seedRetained: rollFarmLandChance(Number(p.tech_land_seed_retention_pct) || 0),
        ornamentalKind: kind,
        ornamentalName,
      });
      continue;
    }
    if (growth.stageIndex < 3) continue;
    const plotPropId = Number(p.mutation_prop_id) || 0;
    const plotPropQuantity = Math.max(0, Math.trunc(Number(p.mutation_quantity) || 0));
    const mutated = plotPropId > 0 && plotPropQuantity > 0;
    const longTermEligible = !mutated && isFarmLongTermEligiblePlot(crop, p);
    const longTermCount = getFarmLongTermHarvestCount(p);
    const longTermEnds = longTermEligible && wouldFarmLongTermHarvestEnd(longTermCount);
    const amount = longTermEligible ? applyFarmLongTermYield(plotHarvest(crop, land, p, buffMap.get(Number(p.slot))), longTermCount) : plotHarvest(crop, land, p, buffMap.get(Number(p.slot)));
    normalPlans.push({
      plot: p,
      slot: Number(p.slot),
      cropId: Number(crop.id),
      cropName: crop.name,
      amount,
      consumeBuff: hasFarmCompostBuff(buffMap.get(Number(p.slot))),
      propId: plotPropId > 0 && plotPropQuantity > 0 ? plotPropId : 0,
      propQuantity: plotPropId > 0 && plotPropQuantity > 0 ? plotPropQuantity : 0,
      longTermEligible,
      longTermReset: longTermEligible && !longTermEnds,
      longTermCount,
      seedRetained: !mutated && !(longTermEligible && !longTermEnds) && rollFarmLandChance(Number(p.tech_land_seed_retention_pct) || 0),
    });
  }
  if (!normalPlans.length && !giantPlans.length && reasons.size === 0) {
    return { ok: false, message: selected ? '所选地块中没有可一键收割的作物：没有已到结果期或可采收的巨大化作物。' : '没有可一键收割的作物：当前没有已到结果期的自有作物。', harvested: 0 };
  }

  // 所有地块删除、仓库入账、buff 清理、雕像发放和巨大化记录删除放进同一个 D1 batch：
  // 每个计划都先以 id + state_version 条件删除占用实例，再用 changes() 紧邻原子入账，冲突则不产生任何奖励。
  const stmts: D1PreparedStatement[] = [];
  type DeleteTrack = { kind: 'normal' | 'giant'; index: number; expected: number; plan: typeof normalPlans[number] | typeof giantPlans[number] };
  const tracks: DeleteTrack[] = [];
  let rottenItemId = 0;
  if (normalPlans.some((plan) => plan.ornamentalKind === 'rotten')) {
    rottenItemId = await getFarmRottenFlowerItemId(env.DB, guildId);
    if (!rottenItemId) return { ok: false, message: '腐烂花朵商品配置缺失，请稍后重试', harvested: 0 };
  }
  for (const plan of normalPlans) {
    const index = stmts.length;
    const occupyStatement = plan.longTermReset
      ? buildFarmLongTermResetStatement(env.DB, guildId, userId, { ...plan.plot, long_term_harvest_count: plan.longTermCount }, plan.longTermCount + 1, now)
      : env.DB
        .prepare("DELETE FROM farm_plots WHERE id = ? AND guild_id = ? AND user_id = ? AND slot = ? AND crop_id = ? AND COALESCE(giant_id, 0) = 0 AND weather_destroyed = 0 AND dry_withered = 0 AND TRIM(COALESCE(stolen_by, '')) = '' AND COALESCE(state_version, 0) = ? RETURNING id")
        .bind(plan.plot.id, guildId, userId, plan.slot, plan.cropId, Math.max(0, Math.trunc(Number(plan.plot.state_version) || 0)));
    stmts.push(occupyStatement);
    if (plan.seedRetained) stmts.push(buildFarmSeedRetentionInsert(env.DB, guildId, userId, plan.cropId));
    stmts.push(buildFarmStealTicketGrantStatement(env.DB, guildId, userId, plan.longTermEligible ? 0.5 : 1));
    if (!plan.ornamentalKind || plan.ornamentalKind === 'bouquet') {
      stmts.push(harvestCredit(env.DB, guildId, userId, plan));
    } else if (plan.ornamentalKind === 'seeds') {
      stmts.push(buildFarmOrnamentalSeedGrantStatement(env.DB, guildId, userId, plan.cropId, plan.amount));
    } else if (plan.ornamentalKind === 'rotten') {
      stmts.push(buildFarmOrnamentalRottenGrantStatement(env.DB, guildId, userId, rottenItemId, plan.amount));
    }
    if (plan.consumeBuff && !plan.longTermReset) {
      stmts.push(env.DB
        .prepare('DELETE FROM farm_plot_buffs WHERE guild_id = ? AND user_id = ? AND slot = ? AND changes() = 1')
        .bind(guildId, userId, plan.slot));
    }
    tracks.push({ kind: 'normal', index, expected: 1, plan });
  }
  for (const plan of giantPlans) {
    const index = stmts.length;
    const ids = plan.plots.map((p) => Number(p.id));
    const matchClause = plan.plots.map(() => '(q.id = ? AND COALESCE(q.state_version, 0) = ? AND q.crop_id = ? AND COALESCE(q.giant_id, 0) = ? AND q.weather_destroyed = 0 AND q.dry_withered = 0 AND TRIM(COALESCE(q.stolen_by, \'\')) = \'\')').join(' OR ');
    const matchBinds: Array<number | string> = [];
    for (const p of plan.plots) matchBinds.push(Number(p.id), Math.max(0, Math.trunc(Number(p.state_version) || 0)), Number(p.crop_id), plan.giantId);
    const delSql = `DELETE FROM farm_plots
      WHERE guild_id = ? AND user_id = ? AND giant_id = ? AND id IN (${ids.map(() => '?').join(',')})
        AND EXISTS (SELECT 1 FROM farm_giants WHERE id = ? AND guild_id = ? AND user_id = ? AND mutation_prop_id = ? AND mutation_quantity = ?)
        AND (SELECT COUNT(*) FROM farm_plots q WHERE q.guild_id = ? AND q.user_id = ? AND q.giant_id = ? AND (${matchClause})) = ?
      RETURNING id`;
    stmts.push(env.DB.prepare(delSql).bind(guildId, userId, plan.giantId, ...ids, plan.giantId, guildId, userId, plan.propId, plan.propQuantity, guildId, userId, plan.giantId, ...matchBinds, plan.plots.length));
    if (plan.seedRetained) stmts.push(buildFarmSeedRetentionInsert(env.DB, guildId, userId, plan.cropId));
    stmts.push(harvestCredit(env.DB, guildId, userId, plan, plan.plots.length));
    if (plan.goldKey) {
      stmts.push(env.DB
        .prepare("INSERT INTO farm_golden_statues (guild_id, user_id, statue_key, quantity, updated_at) SELECT ?, ?, ?, 1, datetime('now') WHERE changes() = 1 ON CONFLICT(guild_id, user_id, statue_key) DO UPDATE SET quantity = MAX(0, farm_golden_statues.quantity + excluded.quantity), updated_at = datetime('now')")
        .bind(guildId, userId, plan.goldKey));
    }
    if (plan.gmaxKey) {
      stmts.push(env.DB
        .prepare("INSERT INTO farm_gigantamax_statues (guild_id, user_id, statue_key, quantity, updated_at) SELECT ?, ?, ?, 1, datetime('now') WHERE changes() = 1 ON CONFLICT(guild_id, user_id, statue_key) DO UPDATE SET quantity = MAX(0, farm_gigantamax_statues.quantity + excluded.quantity), updated_at = datetime('now')")
        .bind(guildId, userId, plan.gmaxKey));
    }
    stmts.push(env.DB
      .prepare('DELETE FROM farm_giants WHERE id = ? AND guild_id = ? AND user_id = ? AND changes() = 1')
      .bind(plan.giantId, guildId, userId));
    stmts.push(buildFarmStealTicketGrantStatement(env.DB, guildId, userId, plan.plots.length));
    stmts.push(env.DB
      .prepare(`DELETE FROM farm_plot_buffs WHERE guild_id = ? AND user_id = ? AND slot IN (${plan.plots.map(() => '?').join(',')}) AND changes() = 1`)
      .bind(guildId, userId, ...plan.plots.map((p) => Number(p.slot))));
    tracks.push({ kind: 'giant', index, expected: plan.plots.length, plan });
  }
  let batchResults: D1Result[] = [];
  if (stmts.length) {
    try {
      batchResults = await env.DB.batch(stmts);
    } catch (e) {
      console.error('[farm] harvest all atomic batch error', e);
      return { ok: false, message: '一键收割结算失败，本次未扣除任何作物，请稍后重试', harvested: 0 };
    }
  }
  const rewardByCrop = new Map<number, { cropId: number; cropName: string; amount: number }>();
  const propRewardById = new Map<number, number>();
  const ornSeedRewardByCrop = new Map<number, { cropName: string; amount: number }>();
  let ornRottenReward = 0;
  const addReward = (cropId: number, cropName: string, amount: number) => {
    const cur = rewardByCrop.get(cropId) || { cropId, cropName, amount: 0 };
    cur.amount += Math.max(0, Math.trunc(Number(amount) || 0));
    rewardByCrop.set(cropId, cur);
  };
  const statueNames: string[] = [];
  const goldCounts = new Map<string, number>();
  const gmaxCounts = new Map<string, number>();
  let harvested = 0;
  let longTermHarvested = 0;
  let ticketUnits = 0;
  let seedRetainedCount = 0;
  for (const track of tracks) {
    const deleted = farmD1Changes(batchResults[track.index]) >= track.expected;
    if (!deleted) {
      skip(track.kind === 'giant' ? '这株巨大化作物已经被采收或状态已变化' : '这块地已经被采收或状态已变化');
      continue;
    }
    const plan = track.plan;
    harvested++;
    if (plan.seedRetained) seedRetainedCount++;
    if (track.kind === 'normal' && (plan as typeof normalPlans[number]).longTermEligible) longTermHarvested++;
    if (track.kind === 'giant') ticketUnits += (plan as typeof giantPlans[number]).plots.length;
    else ticketUnits += 1;
    if (track.kind === 'normal' && (plan as typeof normalPlans[number]).ornamentalKind) {
      const op = plan as typeof normalPlans[number];
      if (op.ornamentalKind === 'bouquet') addReward(op.cropId, op.ornamentalName || op.cropName, op.amount);
      else if (op.ornamentalKind === 'seeds') {
        const cur = ornSeedRewardByCrop.get(op.cropId) || { cropName: op.ornamentalName || op.cropName, amount: 0 };
        cur.amount += op.amount;
        ornSeedRewardByCrop.set(op.cropId, cur);
      } else if (op.ornamentalKind === 'rotten') ornRottenReward += op.amount;
    } else if (plan.propId > 0 && plan.propQuantity > 0) {
      propRewardById.set(plan.propId, (propRewardById.get(plan.propId) || 0) + plan.propQuantity);
    } else {
      addReward(plan.cropId, plan.cropName, plan.amount);
    }
    if (track.kind === 'giant') {
      const gp = plan as typeof giantPlans[number];
      if (gp.goldKey) {
        statueNames.push(gp.goldName);
        goldCounts.set(gp.goldKey, (goldCounts.get(gp.goldKey) || 0) + 1);
      }
      if (gp.gmaxKey) {
        statueNames.push(gp.gmaxName);
        gmaxCounts.set(gp.gmaxKey, (gmaxCounts.get(gp.gmaxKey) || 0) + 1);
      }
    }
  }
  if (harvested <= 0) {
    const detail = Array.from(reasons.entries()).map(([reason, count]) => (count > 1 ? `${reason}（${count}株）` : reason)).join('；');
    return { ok: false, message: `一键收割失败${detail ? `：${detail}` : ''}`, harvested: 0 };
  }
  // 雕像计数仅用于文案；数据库增量和删除已经与地块占用在同一原子 batch 内完成。
  void goldCounts;
  void gmaxCounts;

  const harvestedByCropName = new Map<string, number>();
  for (const info of rewardByCrop.values()) {
    if (info.amount > 0) harvestedByCropName.set(info.cropName, (harvestedByCropName.get(info.cropName) || 0) + info.amount);
  }
  const fruitText = Array.from(harvestedByCropName.entries()).map(([name, amount]) => `${name} ×${amount}`).join('、');
  const propRewards = await Promise.all(Array.from(propRewardById, async ([propId, quantity]) => {
    const meta = await getPropById(env.DB, guildId, propId).catch(() => null);
    return { name: meta?.name || '变异道具', quantity };
  }));
  const propText = propRewards.map((p) => `道具「${p.name}」×${p.quantity}`).join('、');
  const ornSeedText = Array.from(ornSeedRewardByCrop.values()).map((x) => `${x.cropName} ×${x.amount}`).join('、');
  const rewardParts: string[] = [];
  if (fruitText) rewardParts.push(`${fruitText}（已放入农场仓库）`);
  if (ornSeedText) rewardParts.push(`${ornSeedText}（已放入种子背包）`);
  if (ornRottenReward > 0) rewardParts.push(`农具「腐烂花朵」×${ornRottenReward}（已放入农具背包）`);
  if (propText) rewardParts.push(`${propText}（已放入道具背包，可用 /我的道具 查看）`);
  const rewardText = rewardParts.join('、') || '作物';
  const statueText = statueNames.length ? `；额外获得 ${statueNames.map((name) => `「${name}」×1`).join('、')}（已进入雕像仓库）` : '';
  const skipped = Array.from(reasons.values()).reduce((sum, n) => sum + n, 0);
  const reasonText = Array.from(reasons.entries()).map(([reason, count]) => (count > 1 ? `${reason}（${count}株）` : reason)).join('；');
  const stealTicket = ticketUnits > 0 ? await getFarmStealTicketState(env.DB, guildId, userId) : undefined;
  const ticketNote = stealTicket ? `；偷菜券 ${stealTicket.tickets}/10（进度 ${stealTicket.harvestProgress}/${FARM_STEAL_TICKET_UNITS_PER_TICKET}）` : '';
  const longTermNote = longTermHarvested > 0 ? `；其中长期作物 ${longTermHarvested} 株已按长期减产规则结算` : '';
  const seedNote = seedRetainedCount > 0 ? `；土地改造留存种子 ${seedRetainedCount} 颗（已进入种子背包）` : '';
  return {
    ok: true,
    harvested,
    ...(stealTicket ? { stealTicket } : {}),
    message: `一键收割完成：已采收 ${harvested} 株结果期作物，共获得 ${rewardText}${statueText}${longTermNote}${seedNote}${skipped ? `；另有 ${skipped} 株未采收（${reasonText}）` : ''}${ticketNote}。`,
  };
}
