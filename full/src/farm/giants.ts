import { plotHarvest } from './harvest-calculation';
import { giantFruitReward } from './giant-reward';
import { FARM_BACKGROUND_PRIORITY, onFarmGiantFormed } from '../farm-background';
import { farmCropNameForBackgroundKey } from './crop-registry';
import { FarmGameConfig, getFarmGameConfig } from '../farm-config';
import { FARM_GOLD_FERTILIZER_ITEM_ID, getGoldenExhibitByCropName } from '../farm-exhibit';
import { FARM_GIGANTAMAX_BLOCKS, getFarmGigantamaxRecipeProgress, getGigantamaxDefByCropName } from '../farm-gigantamax';
import { isFarmerOffline } from '../farm-offline';
import { Env } from '../types';
import { FarmCrop, listFarmCrops } from './crops';
import { FarmLandDef, farmD1Changes } from './foundation';
import { FarmGrowth, FarmPlot, FarmPlotBuff, getFarmGrowthForPlot, isGoldenFarmCompost, parseFarmFertBoostEvents } from './growth';
import { listFarmPlotBuffs, listFarmPlots } from './plot-repository';
import { settleDrought } from './drought';
import { getGigantamaxRecipeCutoff } from './gigantamax-recipe';
import { FarmPropCropConfig, getFarmCurrentWeatherKey, getFarmPropCropConfigMap, processFarmPropFruitingMutations, rollFarmPropMutation } from './prop-mutations';
import { FARM_GIANT_MULTIPLIER, FARM_GIANT_BLOCKS, getFarmGiantProbability } from './giant-repository';
import { getFarmUserPreferences } from './user-preferences';
import { isFarmOrnamentalCrop } from './ornamental';

/**
 * 检测并处理巨大化：
 * 相邻 2×2 四格种着相同作物，任一格达到结果期时，对该格判定一次概率（每次四格组合/每一格仅判定一次）。
 * 成功则四格合并为一株巨大化作物：所有四格标记同一个 giant_id，并记录触发格与触发时的最终产量（采收时 ×4）。
 */
export async function processFarmGiantCandidates(
  env: Env,
  guildId: string,
  userId: string,
  land: FarmLandDef,
  nowMs: number = Date.now(),
  cropsArg?: FarmCrop[],
  plotsArg?: FarmPlot[],
  /** 调用方已读取过离线状态时传入，避免重复 D1 查询 */
  offlineAlreadyChecked?: boolean,
  /** 调用方已读取过本玩家全部沤肥快照时传入，避免逐格重复查询 */
  buffsArg?: FarmPlotBuff[],
  /** 调用方已读取过当前数值配置时传入，避免同一请求重复读取 JSON 配置 */
  tuningArg?: FarmGameConfig
): Promise<{ changed: boolean; plotsChanged: boolean }> {
  const unchanged = { changed: false, plotsChanged: false };
  // 离线模式冻结整块田地：不推进干涸/枯死、不判定巨大化，等待关闭后恢复
  if (offlineAlreadyChecked === true || (offlineAlreadyChecked === undefined && await isFarmerOffline(env.DB, guildId, userId))) return unchanged;
  const [plots, crops] = await Promise.all([
    plotsArg ? Promise.resolve(plotsArg) : listFarmPlots(env.DB, guildId, userId),
    cropsArg ? Promise.resolve(cropsArg) : listFarmCrops(env.DB, guildId),
  ]);
  if (!plots.length || !crops.length) return unchanged;
  const cropMap = new Map<number, FarmCrop>();
  for (const c of crops) cropMap.set(Number(c.id), c);

  // 先结算干涸：枯死/被摧毁的植物不能参与巨大化
  let changedAny = false;
  let plotsChanged = false;
  let tuning: FarmGameConfig | null = tuningArg || null;
  const getTuning = async (): Promise<FarmGameConfig> => tuning || (tuning = await getFarmGameConfig(env.DB, guildId));
  if (await settleDrought(env, plots, cropMap, land, nowMs, getTuning)) {
    changedAny = true;
    plotsChanged = true;
  }
  // 普通巨大化概率为 0 时只是关闭常规判定；满足金化配方的保底巨大化仍应生效
  const plotMap = new Map<number, FarmPlot>();
  for (const p of plots) plotMap.set(Number(p.slot), p);
  const growthCache = new Map<number, FarmGrowth>();
  const getGrowthFor = (p: FarmPlot, crop: FarmCrop): FarmGrowth => {
    const key = Number(p.id);
    const cached = growthCache.get(key);
    if (cached) return cached;
    const g = getFarmGrowthForPlot(crop, p, nowMs, land);
    growthCache.set(key, g);
    return g;
  };
  // 整个判定过程最多查询一次沤肥表；调用方已加载时零查询。
  let buffCache: Promise<Map<number, FarmPlotBuff>> | undefined;
  if (buffsArg) buffCache = Promise.resolve(new Map(buffsArg.map(row => [Number(row.slot), row])));
  const getBuffFor = async (slot: number): Promise<FarmPlotBuff | null> => {
    buffCache ??= listFarmPlotBuffs(env.DB, guildId, userId)
      .then(rows => new Map(rows.map(row => [Number(row.slot), row])));
    return (await buffCache).get(slot) ?? null;
  };

  // 先处理“刚进入结果期”的道具化果实判定：成功变异的作物会在此处写入快照，并立即阻止其参与任何巨大化。
  let propConfigMap: Map<number, FarmPropCropConfig> | null = null;
  const getPropConfigFor = async (cropId: number): Promise<FarmPropCropConfig | null> => {
    if (!propConfigMap) propConfigMap = await getFarmPropCropConfigMap(env.DB, guildId);
    return propConfigMap.get(cropId) || null;
  };
  const propMutationResult = await processFarmPropFruitingMutations(env, guildId, userId, land, nowMs, plots, crops, {
    getBuff: getBuffFor,
    getConfig: getPropConfigFor,
    getGrowth: (p, c) => getGrowthFor(p, c),
  });
  if (propMutationResult.changed) {
    changedAny = true;
    plotsChanged = true;
  }

  const newlyFormedCropNames = new Set<string>();
  const reservedForGigantamax = new Map<string, number[]>();
  // 普通/金巨大化概率只在确有可判定的2×2成熟候选时才读取，普通刷新不再无条件查配置。
  let cachedGiantProbability: number | null = null;
  const getProbabilityOnce = async (): Promise<number> => {
    if (cachedGiantProbability === null) cachedGiantProbability = await getFarmGiantProbability(env.DB, guildId);
    return cachedGiantProbability;
  };
  // 普通巨大化批次判定次数：首次需要时一次读回本玩家全部记录，最多 6 个 2×2 区域共享。
  type GiantRollCacheRow = { crop_id: number; plot_ids: string; rolled_mask: number };
  let giantRollCache: Map<string, GiantRollCacheRow> | null = null;
  const getGiantRollOnce = async (blockKey: string): Promise<GiantRollCacheRow | null> => {
    if (!giantRollCache) {
      const rows = await env.DB
        .prepare('SELECT block_key, crop_id, plot_ids, rolled_mask FROM farm_giant_rolls WHERE guild_id = ? AND user_id = ?')
        .bind(guildId, userId)
        .all<{ block_key: string } & GiantRollCacheRow>();
      giantRollCache = new Map();
      for (const row of rows.results ?? []) giantRollCache.set(String(row.block_key), row);
    }
    return giantRollCache.get(blockKey) || null;
  };
  // 个人设置：仅本人“启用作物极巨化”开启时才进入极巨化配方判定（默认开启）。
  const gmaxPref = await getFarmUserPreferences(env.DB, guildId, userId).catch(() => null);
  const gmaxEnabledByUser = gmaxPref?.gigantamaxEnabled !== false;
  // 极巨化九宫格：先于普通2×2判定。合格候选在定型前不参与普通/金巨大化概率抽取。
  if (gmaxEnabledByUser) for (const gblock of FARM_GIGANTAMAX_BLOCKS) {
    const ggroup = gblock.slots.map((s) => plotMap.get(s));
    if (ggroup.some((p) => !p)) continue;
    const group = ggroup as FarmPlot[];
    if (group.some((p) => Number(p.giant_id) > 0 || Number(p.weather_destroyed) === 1 || Number(p.dry_withered) === 1 || Number(p.mutation_prop_id) > 0)) continue;
    const cropId = Number(group[0].crop_id);
    if (!group.every((p) => Number(p.crop_id) === cropId)) continue;
    const crop = cropMap.get(cropId);
    if (!crop || isFarmOrnamentalCrop(crop) || !getGigantamaxDefByCropName(crop.name)) continue;
    const gbuffs = await Promise.all(group.map((p) => getBuffFor(Number(p.slot))));
    if (!gbuffs.every((b) => isGoldenFarmCompost(b))) continue;
    const ids = group.map((p) => Number(p.id));
    const center = group.find((p) => Number(p.slot) === gblock.centerSlot)!;
    const recipe = getFarmGigantamaxRecipeProgress(
      parseFarmFertBoostEvents(center.fert_boost_events),
      getGigantamaxRecipeCutoff(group),
      { plotIds: ids, cropIds: group.map(p => Number(p.crop_id)) },
    );
    const sequenceReady = recipe.progress === 3 && !recipe.broken;
    const sequenceCanProgress = !recipe.broken && recipe.progress < 3;
    if (!sequenceReady) {
      // 正确的配方前缀（包括尚未施肥的空序列）继续等待；用错肥料/序列已无法继续的九格释放保留，
      // 让它们可以按普通/金巨大化规则照常判定，避免永久卡在等待状态。
      if (sequenceCanProgress) reservedForGigantamax.set(gblock.key, ids);
      continue;
    }
    reservedForGigantamax.set(gblock.key, ids);
    if (!group.every((p) => getGrowthFor(p, crop).stageIndex >= 3)) continue;
    const signature = ids.join(',');
    const priorRoll = await env.DB.prepare('SELECT crop_id, plot_ids, success FROM farm_gigantamax_rolls WHERE guild_id = ? AND user_id = ? AND block_key = ?').bind(guildId, userId, gblock.key).first<{ crop_id: number; plot_ids: string; success: number }>();
    if (priorRoll && Number(priorRoll.crop_id) === cropId && String(priorRoll.plot_ids) === signature) {
      // 本批极巨化已经判定过：极巨化本身不重抽；若本批没有对应的已合并地块，释放九格给普通/金巨大化规则。
      reservedForGigantamax.delete(gblock.key);
      continue;
    }
    const cfg = await getTuning();
    const success = Math.random() * 100 < cfg.gigantamaxChancePct;
    const centerBuff = gbuffs[group.indexOf(center)];
    const baseAmount = plotHarvest(crop, land, center, centerBuff, { giantBase: true });
    const versions = JSON.stringify(group.map(p => ({ id: Number(p.id), version: Number(p.state_version) || 0 })));
    const claimRoll = env.DB.prepare(`INSERT INTO farm_gigantamax_rolls (guild_id,user_id,block_key,crop_id,plot_ids,center_slot,success,created_at)
      SELECT ?,?,?,?,?,?,?,datetime('now')
      WHERE EXISTS (SELECT 1 FROM farm_players WHERE guild_id = ? AND user_id = ? AND offline_mode = 0)
      AND (SELECT COUNT(*) FROM json_each(?) j
        JOIN farm_plots p ON p.id = json_extract(j.value,'$.id') AND p.state_version = json_extract(j.value,'$.version')
        JOIN farm_plot_buffs b ON b.guild_id = p.guild_id AND b.user_id = p.user_id AND b.slot = p.slot
        WHERE p.guild_id = ? AND p.user_id = ? AND p.crop_id = ? AND p.giant_id = 0
          AND p.weather_destroyed = 0 AND p.dry_withered = 0 AND p.mutation_prop_id = 0 AND p.stolen_by = ''
          AND b.compost = 1 AND b.is_golden = 1 AND COALESCE(b.compost_bonus_pct, 0) >= 200) = 9
      ON CONFLICT(guild_id,user_id,block_key) DO UPDATE SET crop_id=excluded.crop_id,
        plot_ids=excluded.plot_ids,center_slot=excluded.center_slot,success=excluded.success,created_at=excluded.created_at
      WHERE farm_gigantamax_rolls.crop_id <> excluded.crop_id OR farm_gigantamax_rolls.plot_ids <> excluded.plot_ids`)
      .bind(guildId, userId, gblock.key, cropId, signature, gblock.centerSlot, success ? 1 : 0,
        guildId, userId, versions, guildId, userId, cropId);
    const statements = [claimRoll];
    if (success) statements.push(
      env.DB.prepare(`INSERT INTO farm_giants (guild_id,user_id,crop_id,trigger_slot,base_amount,block_key,is_gold,is_gigantamax,reward_multiplier)
        SELECT ?,?,?,?,?,?,0,1,? WHERE changes() = 1 RETURNING id`)
        .bind(guildId, userId, cropId, gblock.centerSlot, baseAmount, gblock.key, cfg.gigantamaxYieldMultiplier),
      env.DB.prepare(`UPDATE farm_plots SET giant_id=last_insert_rowid(),state_version=state_version+1,updated_at=datetime('now')
        WHERE id IN (SELECT json_extract(value,'$.id') FROM json_each(?)) AND changes()=1`).bind(versions),
    );
    const results = await env.DB.batch(statements);
    if (!farmD1Changes(results[0])) continue;
    changedAny = true;
    if (!success) {
      reservedForGigantamax.delete(gblock.key);
      continue;
    }
    const giant = results[1]?.results?.[0] as { id: number } | undefined;
    if (giant) {
      for (const p of group) {
        p.giant_id = giant.id;
        p.state_version = (Number(p.state_version) || 0) + 1;
      }
      plotsChanged = true;
      newlyFormedCropNames.add(crop.name);
    }
  }
  const reservedPlots = new Set([...reservedForGigantamax.values()].flat());
  for (const block of FARM_GIANT_BLOCKS) {
    const ps = block.slots.map((s) => plotMap.get(s));
    if (ps.some((p) => !p)) continue;
    const group = ps as FarmPlot[];
    if (group.some((p) => reservedPlots.has(Number(p.id)))) continue;
    if (group.some((p) => Number(p.giant_id) > 0)) continue;
    if (group.some((p) => Number(p.weather_destroyed) === 1 || Number(p.dry_withered) === 1)) continue;
    // 已变异的作物不再参与可巨大化判定：四格组内任意一株已变异，整组都不形成普通/金巨大化
    if (group.some((p) => Number(p.mutation_prop_id) > 0)) continue;
    const cropId = Number(group[0].crop_id);
    if (!group.every((p) => Number(p.crop_id) === cropId)) continue;
    const crop = cropMap.get(cropId);
    if (!crop || isFarmOrnamentalCrop(crop)) continue;
    const gs = group.map((p) => getGrowthFor(p, crop));
    const fruitingIdx: number[] = [];
    for (let i = 0; i < gs.length; i++) if (gs[i].stageIndex >= 3) fruitingIdx.push(i);
    if (!fruitingIdx.length) continue;

    const signature = group.map((p) => Number(p.id)).join(',');
    const rollRow = await getGiantRollOnce(block.key);
    const rolledMask = (rollRow && Number(rollRow.crop_id) === cropId && String(rollRow.plot_ids) === signature) ? (Number(rollRow.rolled_mask) || 0) : 0;

    // 金化配方：四格全部达到结果期、四格均为金锄头沤肥快照、四格同种可金化作物，
    // 且至少触发判定的这一格本次生长使用过金坷垃。配方保底普通巨大化，再做一次独立的 10% 金化判定。
    let goldTriggerIdx = -1;
    if (getGoldenExhibitByCropName(crop.name) && fruitingIdx.length === 4) {
      const triggerGoldIdx = fruitingIdx.find((idx) => parseFarmFertBoostEvents(group[idx].fert_boost_events).some((e) => e.itemId === FARM_GOLD_FERTILIZER_ITEM_ID));
      if (triggerGoldIdx !== undefined) {
        const recipeBuffs = await Promise.all(group.map((p) => getBuffFor(Number(p.slot))));
        if (recipeBuffs.every((b) => isGoldenFarmCompost(b))) goldTriggerIdx = triggerGoldIdx;
      }
    }

    const expected = JSON.stringify(group.map(p => ({ id: p.id, version: Number(p.state_version) || 0 })));
    const groupGuard = `EXISTS (SELECT 1 FROM farm_players WHERE guild_id=? AND user_id=? AND offline_mode=0)
      AND (SELECT COUNT(*) FROM farm_plots p JOIN json_each(?) j ON p.id=json_extract(j.value,'$.id')
        AND p.state_version=json_extract(j.value,'$.version') WHERE p.guild_id=? AND p.user_id=? AND p.crop_id=?
        AND p.giant_id=0 AND p.weather_destroyed=0 AND p.dry_withered=0 AND p.mutation_prop_id=0 AND p.stolen_by='')=4`;
    const groupArgs = [guildId, userId, expected, guildId, userId, cropId];
    const claim = (mask: number) => env.DB.prepare(`INSERT INTO farm_giant_rolls (guild_id,user_id,block_key,crop_id,plot_ids,rolled_mask,updated_at)
      SELECT ?,?,?,?,?,?,datetime('now') WHERE ${groupGuard}
      ON CONFLICT(guild_id,user_id,block_key) DO UPDATE SET crop_id=excluded.crop_id,plot_ids=excluded.plot_ids,
        rolled_mask=CASE WHEN farm_giant_rolls.crop_id=excluded.crop_id AND farm_giant_rolls.plot_ids=excluded.plot_ids
          THEN farm_giant_rolls.rolled_mask | excluded.rolled_mask ELSE excluded.rolled_mask END,updated_at=excluded.updated_at
      WHERE farm_giant_rolls.crop_id<>excluded.crop_id OR farm_giant_rolls.plot_ids<>excluded.plot_ids
        OR (farm_giant_rolls.rolled_mask & excluded.rolled_mask)<>excluded.rolled_mask`)
      .bind(guildId, userId, block.key, cropId, signature, mask, ...groupArgs);
    const tryForm = async (idx: number, goldEligible: boolean, missedMask = 0): Promise<boolean> => {
      const trigger = group[idx];
      const buff = await getBuffFor(block.slots[idx]);
      const baseAmount = plotHarvest(crop, land, trigger, buff, { giantBase: true });
      // 配方保底形成巨大化；仅配方合格时消耗一次金化随机数。
      const cfg = goldEligible ? await getTuning() : null;
      const gold = goldEligible && Math.random() * 100 < (cfg?.goldGiantChancePct ?? 0);
      const giantCfg = cfg ?? await getTuning();
      const giantYieldMultiplier = Number(giantCfg.giantYieldMultiplier) > 0 ? Number(giantCfg.giantYieldMultiplier) : FARM_GIANT_MULTIPLIER;
      let mutationPropId = 0;
      let mutationQuantity = 0;
      // 普通巨大化形成时按“基础概率 + 天气条件”判定一次；金巨大化不参与，农具条件只能靠详情页手动使用除草剂触发。
      if (!gold) {
        const propCfg = await getPropConfigFor(cropId);
        if (propCfg) {
          const weatherKey = propCfg.trigger_type === 'weather' ? await getFarmCurrentWeatherKey(env.DB, guildId) : undefined;
          if (rollFarmPropMutation(propCfg, { weatherKey })) {
            mutationPropId = Number(propCfg.prop_id) || 0;
            mutationQuantity = mutationPropId > 0 ? giantFruitReward(baseAmount, giantYieldMultiplier, trigger.tech_tree_yield_pct) : 0;
          }
        }
      }
      const statements: D1PreparedStatement[] = [];
      if (missedMask) statements.push(claim(missedMask));
      if (!goldEligible) statements.push(claim(1 << idx));
      const condition = goldEligible ? groupGuard + ` AND (SELECT COUNT(*) FROM farm_plot_buffs
        WHERE guild_id=? AND user_id=? AND compost=1 AND is_golden=1 AND COALESCE(compost_bonus_pct, 0) >= 200 AND slot IN (SELECT value FROM json_each(?)))=4` : 'changes()=1';
      statements.push(env.DB.prepare(`INSERT INTO farm_giants
        (guild_id,user_id,crop_id,trigger_slot,base_amount,block_key,is_gold,reward_multiplier,mutation_prop_id,mutation_quantity)
        SELECT ?,?,?,?,?,?,?,?,?,? WHERE ${condition} RETURNING id`)
        .bind(guildId, userId, cropId, block.slots[idx], baseAmount, block.key, gold ? 1 : 0,
          giantYieldMultiplier, mutationPropId, mutationQuantity,
          ...(goldEligible ? [...groupArgs, guildId, userId, JSON.stringify(block.slots)] : [])));
      statements.push(env.DB.prepare(`UPDATE farm_plots SET giant_id=last_insert_rowid(),state_version=state_version+1,updated_at=datetime('now')
        WHERE id IN (SELECT json_extract(value,'$.id') FROM json_each(?)) AND changes()=1`).bind(expected));
      const results = await env.DB.batch(statements);
      if (missedMask && farmD1Changes(results[0])) changedAny = true;
      const giant = results[statements.length - 2]?.results?.[0] as { id: number } | undefined;
      if (!giant) return false;
      for (const p of group) {
        p.giant_id = giant.id;
        p.state_version = (Number(p.state_version) || 0) + 1;
      }
      changedAny = true;
      plotsChanged = true;
      newlyFormedCropNames.add(crop.name);
      return true;
    };

    if (goldTriggerIdx >= 0 && await tryForm(goldTriggerIdx, true)) continue;
    const probability = await getProbabilityOnce();
    if (probability <= 0) continue;
    // 未命中的格子只合并标记。命中仍先领取自己的位，再在同一事务中合并地块。
    let missedMask = 0;
    for (const idx of fruitingIdx) {
      const bit = 1 << idx;
      if (idx === goldTriggerIdx || (rolledMask & bit)) continue;
      if (Math.random() * 100 >= probability) {
        missedMask |= bit;
        continue;
      }
      const formed = await tryForm(idx, false, missedMask);
      missedMask = 0;
      if (formed) break;
    }
    if (missedMask && farmD1Changes(await claim(missedMask).run())) changedAny = true;
  }
  // 网页版背景：本次检测若同时形成多种巨大化，按注册表背景优先级取一个；不同时间的触发后者覆盖。
  for (const bgKey of FARM_BACKGROUND_PRIORITY) {
    const cropName = farmCropNameForBackgroundKey(bgKey);
    if (cropName && newlyFormedCropNames.has(cropName)) {
      await onFarmGiantFormed(env, guildId, userId, cropName);
      break;
    }
  }
  return { changed: changedAny, plotsChanged };
}

export { FARM_GIANT_DEFAULT_PROBABILITY, FARM_GIANT_MULTIPLIER, FARM_GIANT_BLOCKS, type FarmGiant, getFarmGiantById, listFarmGiants, getFarmGiantProbability, saveFarmGiantProbability } from './giant-repository';
export { harvestFarmGiantPlot } from './giant-harvest';
