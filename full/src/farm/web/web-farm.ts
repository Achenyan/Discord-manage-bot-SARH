import { plotHarvest } from '../harvest-calculation';
import { giantFruitReward } from '../giant-reward';
/** FS农场网页 API · 玩家与农场展示模型。 */
import { getChickenShit } from '../../currency';
import { ensureFarmBackground, normalizeFarmBackgroundKey } from '../../farm-background';
import { FarmGameConfig, applyFarmLandTuning, getFarmGameConfig, parseFarmPlotLandSnapshot } from '../../farm-config';
import { GIGANTAMAX_EXHIBIT_PREFIX, TV_EXHIBIT_DEF, TV_EXHIBIT_KEY, farmExhibitImagePath, getAnyExhibitByKey, listGoldenStatues } from '../../farm-exhibit';
import { gigantamaxStatueImagePath, listGigantamaxStatues } from '../../farm-gigantamax';
import { FSFARM_DISPLAY, buildFsFarmDisplay } from '../../fsfarm-display';
import { listProps } from '../../props';
import { getBalance } from '../../seniority';
import { Env } from '../../types';
import { FarmCrop, listFarmCrops } from '../crops';
import { FARM_LANDS, getFarmLand, getFarmPlayer } from '../foundation';
import { processFarmGiantCandidates } from '../giants';
import { FARM_STAGE_LABEL, FarmPlotBuff, getFarmCompostBonusPct, getFarmEffectiveWeedCount, getFarmGrowth, getFarmPlotEffectiveWeedMask, getFarmPlotGrowthArgs, isGoldenFarmCompost, normalizeFarmWeatherHarvestMultiplier } from '../growth';
import { FARM_LONG_TERM_MAX_HARVESTS, applyFarmLongTermYield, getFarmLongTermHarvestCount, getFarmLongTermYieldPercent, isFarmLongTermEligiblePlot } from '../long-term-crops';
import { listFarmPotatoMineTraps } from '../mines';
import { listFarmPlotBuffs, listFarmPlots } from '../plot-repository';
import { getFarmPropCropConfigMap, getFarmPropVisualByEffectType, getFarmKoujiaoMutationQuantity } from '../prop-mutations';
import { getFarmEdibleFoodDefByName, getFarmFoodEffect, getFarmFoodQuality, getFarmEdibleFoodEffective, describeFarmEdibleFoodEffect } from '../food-effects';
import { FARM_FLOWERBED_LAND, FARM_FLOWERBED_SLOT_BASE, farmAllowedSlots, farmFlowerbedSlotCount, farmMainSlotCount, getFarmLandTechEffects, isFlowerbedSlot, type FarmLandTechEffects } from '../land-tech';
import { getFarmGigantamaxNextFertilizerFromState } from '../tool-inventory';
import { ensureFarmWeather } from '../weather';
import { getFarmTaxStatus } from '../../farm-tax';
import { getProductionVatStatus } from '../../production-vat';
import { getFarmCropFruitName, getFarmFertilizableStageLimit, getFarmOrnamentalHarvestKind, getFarmOrnamentalStageImagePath, isFarmHarvestableStage, isFarmOrnamentalCrop, isFarmStealableStage } from '../ornamental';
import { buildWebWeatherInfoFrom, getDisplayNames, webCropKey, webCropRow, webLandDef } from './web-model';
const EMPTY_FARM_TAX_STATUS = { configured: false, day: 0, week: 0, dayRate: 0, weekRate: 0, effectiveRate: 0 };
const EMPTY_PRODUCTION_VAT_STATUS = { configured: false, day: 0, week: 0, dayRate: 0, weekRate: 0, effectiveRate: 0 };
export async function buildWebPlayer(env: Env, gid: string, userId: string, name: string, crops: FarmCrop[], prefetched?: { buffRows?: FarmPlotBuff[]; farmPlayer?: any; tuning?: FarmGameConfig }): Promise<any> {
  const [farmPlayer, seniority, chickenShit, holdingsRes, buffRows, statues, gmaxStatues] = await Promise.all([
    prefetched?.farmPlayer !== undefined ? Promise.resolve(prefetched.farmPlayer) : getFarmPlayer(env.DB, gid, userId).catch(() => null),
    getBalance(env.DB, gid, userId).catch(() => 0),
    getChickenShit(env, gid, userId).catch(() => 0),
    // 三份背包一次取回；农具查询同时带回种类，替代原来额外的 listOwnedFarmToolKinds 查询。
    env.DB.prepare(
      "SELECT 'seed' AS kind, crop_id AS item_id, quantity, '' AS tool_kind FROM farm_seeds WHERE guild_id = ? AND user_id = ? AND quantity > 0 "
      + "UNION ALL SELECT 'harvest', crop_id, quantity, '' FROM farm_inventory WHERE guild_id = ? AND user_id = ? AND quantity > 0 "
      + "UNION ALL SELECT 'tool', inv.item_id, inv.quantity, COALESCE(i.tool_kind, '') FROM farm_tool_inventory inv "
      + "LEFT JOIN seniority_shop_items i ON i.id = inv.item_id AND i.guild_id = ? AND i.shop_key = 'farm' AND i.item_type = 'FARM_TOOL' "
      + 'WHERE inv.guild_id = ? AND inv.user_id = ? AND inv.quantity > 0',
    ).bind(gid, userId, gid, userId, gid, gid, userId).all<{ kind: string; item_id: number; quantity: number; tool_kind: string }>().catch(() => ({ results: [] as any[] })),
    prefetched?.buffRows ? Promise.resolve(prefetched.buffRows) : listFarmPlotBuffs(env.DB, gid, userId),
    listGoldenStatues(env.DB, gid, userId).catch(() => []),
    listGigantamaxStatues(env.DB, gid, userId).catch(() => []),
  ]);
  const cropMap = new Map<number, FarmCrop>();
  for (const c of crops) cropMap.set(Number(c.id), c);
  const seeds: Record<string, number> = {};
  const tools: Record<string, number> = {};
  const harvests: Record<string, number> = {};
  const ownedKindsSet = new Set<string>();
  let herbicideQty = 0;
  let koujiaoSakeQty = 0;
  for (const row of holdingsRes.results ?? []) {
    const quantity = Number(row.quantity) || 0;
    if (row.kind === 'tool') {
      tools[String(row.item_id)] = quantity;
      const toolKind = String(row.tool_kind || '').trim().toUpperCase();
      if (toolKind) ownedKindsSet.add(toolKind);
      if (toolKind === 'HERBICIDE_SPRAY') herbicideQty += quantity;
      if (toolKind === 'KOUJIAO_SAKE') koujiaoSakeQty += quantity;
      continue;
    }
    const key = webCropKey(cropMap.get(Number(row.item_id)));
    if (!key) continue;
    if (row.kind === 'seed') seeds[key] = quantity;
    else if (row.kind === 'harvest') harvests[key] = quantity;
  }
  const buffSlotCapacity = FARM_FLOWERBED_SLOT_BASE + 4;
  const buffs = Array.from({ length: buffSlotCapacity }, () => false);
  const buffPct = Array.from({ length: buffSlotCapacity }, () => 0);
  const buffGolden = Array.from({ length: buffSlotCapacity }, () => 0);
  for (const b of buffRows) {
    if (Number(b.compost) !== 1 || !Number.isInteger(Number(b.slot))) continue;
    const pct = getFarmCompostBonusPct(b);
    buffs[Number(b.slot)] = true;
    buffPct[Number(b.slot)] = pct;
    buffGolden[Number(b.slot)] = isGoldenFarmCompost(b) ? 1 : 0;
  }
  const hasGoldenHoe = ownedKindsSet.has('GOLDEN_HOE') || ownedKindsSet.has('DIAMOND_HOE');
  const tuning = prefetched?.tuning || await getFarmGameConfig(env.DB, gid);
  const normalCompostPct = tuning.normalCompostBonusPct;
  const goldCompostPct = tuning.goldCompostBonusPct;
  const exhibitLandKey = farmPlayer?.land || 'yellow_land';
  const exhibitOptions: any[] = [
    ...statues.map((d: any) => ({ key: d.key, name: d.statueName, quantity: d.quantity, kind: 'golden', image: farmExhibitImagePath(exhibitLandKey, d.key) })),
    ...gmaxStatues.map((d: any) => {
      const key = `${GIGANTAMAX_EXHIBIT_PREFIX}${d.key}`;
      return { key, name: d.statueName, quantity: d.quantity, kind: 'gigantamax', image: farmExhibitImagePath(exhibitLandKey, key) };
    }),
    ...(ownedKindsSet.has('TV') ? [{ key: TV_EXHIBIT_KEY, name: TV_EXHIBIT_DEF.statueName, quantity: 1, kind: 'tv', image: farmExhibitImagePath(exhibitLandKey, TV_EXHIBIT_KEY) }] : []),
  ];
  const [foodRes, activeFood] = await Promise.all([
    env.DB.prepare(`SELECT f.item_id AS itemId, f.quantity AS quantity, f.quality AS quality, COALESCE(i.name, '食材') AS name, COALESCE(i.food_icon, '') AS icon
      FROM farm_food_inventory f
      LEFT JOIN seniority_shop_items i ON i.id = f.item_id AND i.guild_id = f.guild_id AND i.shop_key = 'farm' AND i.item_type = 'FARM_FOOD'
      WHERE f.guild_id = ? AND f.user_id = ? AND f.quantity > 0 ORDER BY f.item_id ASC, f.quality ASC`).bind(gid, userId).all<any>(),
    getFarmFoodEffect(env.DB, gid, userId).catch(() => null),
  ]);
  const foodInventory = (foodRes.results ?? []).map((row: any) => {
    const name = String(row.name || '食材');
    const def = getFarmEdibleFoodDefByName(name);
    const quality = getFarmFoodQuality(row.quality);
    const effective = def ? getFarmEdibleFoodEffective(def, quality) : null;
    return {
      itemId: Number(row.itemId) || 0,
      name,
      quantity: Math.max(0, Math.trunc(Number(row.quantity) || 0)),
      icon: String(row.icon || '') || (def?.icon || ''),
      qualityKey: quality.key,
      qualityName: quality.name,
      qualityColorName: quality.colorName,
      qualityColor: quality.color,
      qualityMultiplier: quality.multiplier,
      edible: !!def,
      effectType: def?.effectType || '',
      effectiveMultiplier: effective?.multiplier ?? 1,
      effectiveUses: effective?.uses ?? 0,
      description: def ? describeFarmEdibleFoodEffect(def, quality) : '食材：可在农场作坊工作站作为原料使用。',
    };
  }).filter((row: any) => row.quantity > 0);
  return {
    id: userId,
    name: name || `成员${userId.slice(-4)}`,
    seniority: Number(seniority) || 0,
    chickenShit: Number(chickenShit) || 0,
    land: farmPlayer?.land || null,
    claimed: !!farmPlayer?.land,
    seeds, tools, crops: harvests, buffs, buffPct, buffGolden,
    ownedToolKinds: Array.from(ownedKindsSet),
    herbicideQty,
    koujiaoSakeQty,
    foodInventory,
    activeFoodEffect: activeFood ? { effectType: activeFood.effectType, label: activeFood.def.name, remaining: activeFood.remaining, multiplier: activeFood.multiplier, description: activeFood.def.description } : null,
    hasGoldenHoe,
    normalCompostPct,
    normalCompostMultiplier: Math.round((1 + normalCompostPct / 100) * 100) / 100,
    goldCompostPct,
    goldCompostMultiplier: Math.round((1 + goldCompostPct / 100) * 100) / 100,
    // 旧字段保留给未刷新的旧页面；新页面按用户明确选择读取 normalCompost* / goldCompost*。
    nextCompostPct: hasGoldenHoe ? goldCompostPct : normalCompostPct,
    nextCompostMultiplier: hasGoldenHoe ? Math.round((1 + goldCompostPct / 100) * 100) / 100 : Math.round((1 + normalCompostPct / 100) * 100) / 100,
    statues: statues.map((d) => ({ key: d.key, name: d.statueName, quantity: d.quantity })),
    gigantamaxStatues: gmaxStatues.map((d) => ({ key: d.key, exhibitKey: `${GIGANTAMAX_EXHIBIT_PREFIX}${d.key}`, name: d.statueName, quantity: d.quantity, image: gigantamaxStatueImagePath(d.key, farmPlayer?.land === 'red_land' ? 'red' : farmPlayer?.land === 'black_land' ? 'black' : 'yellow') })),
    exhibitOptions,
    exhibitKey: String(farmPlayer?.exhibit_key || ''),
    offlineMode: Number(farmPlayer?.offline_mode) === 1 && Number(farmPlayer?.offline_started_at) > 0,
    offlineStartedAt: Number(farmPlayer?.offline_mode) === 1 ? Number(farmPlayer?.offline_started_at) || null : null,
    backgroundKey: normalizeFarmBackgroundKey(farmPlayer?.background_key),
    titles: [],
  };
}

/** 读取农场并返回网页版前端形状；会自动结算天气、干涸和巨大化结果 */
export async function buildWebFarmView(env: Env, gid: string, userId: string, name: string, opts: { crops?: FarmCrop[]; names?: Map<string, string>; consumeNotices?: boolean; exhibitTitle?: string; tuning?: FarmGameConfig; farmPlayer?: any; weatherInfo?: any; visitorMineView?: boolean; now?: number; giantSettled?: boolean } = {}): Promise<any> {
  let now = opts.now !== undefined && Number.isFinite(Number(opts.now)) ? Number(opts.now) : Date.now();
  const prefetchedPlayer = opts.farmPlayer;
  const prefetchedOffline = prefetchedPlayer
    ? Number(prefetchedPlayer.offline_mode) === 1 && Number(prefetchedPlayer.offline_started_at) > 0
    : false;
  const prefetchedWeatherNow = prefetchedOffline ? Number(prefetchedPlayer.offline_started_at) : now;
  const runtimeTuningPromise = opts.tuning ? Promise.resolve(opts.tuning) : getFarmGameConfig(env.DB, gid);
  // 天气到点切换会更新 farm_plots，因此必须先完成天气结算，再读取地块。
  const ensureWeatherPromise = opts.weatherInfo !== undefined
    ? Promise.resolve(opts.weatherInfo)
    : prefetchedPlayer !== undefined
      ? runtimeTuningPromise.then((tuning) => ensureFarmWeather(env, gid, prefetchedWeatherNow, tuning)).catch(() => null)
      : null;
  const taxPromise = getFarmTaxStatus(env.DB, gid, userId).catch(() => EMPTY_FARM_TAX_STATUS);
  const vatTaxPromise = getProductionVatStatus(env.DB, gid, userId).catch(() => EMPTY_PRODUCTION_VAT_STATUS);
  const [crops, farmPlayer, runtimeTuning, tax, vatTax] = await Promise.all([
    opts.crops ? Promise.resolve(opts.crops) : listFarmCrops(env.DB, gid),
    prefetchedPlayer !== undefined ? Promise.resolve(prefetchedPlayer) : getFarmPlayer(env.DB, gid, userId).catch(() => null),
    runtimeTuningPromise,
    taxPromise,
    vatTaxPromise,
  ]);
  const landTech = await getFarmLandTechEffects(env.DB, gid, userId);
  if (!farmPlayer?.land) {
    const [player, weatherInfo] = await Promise.all([
      buildWebPlayer(env, gid, userId, name, crops, { farmPlayer, tuning: runtimeTuning }),
      ensureWeatherPromise || ensureFarmWeather(env, gid, now, runtimeTuning).catch(() => null),
    ]);
    const hasRadio = Array.isArray(player.ownedToolKinds) && player.ownedToolKinds.includes('RADIO');
    return { player, land: null, plots: [], weather: buildWebWeatherInfoFrom(weatherInfo, runtimeTuning, now, hasRadio, landTech.radioErrorReductionPct), timeScale: 1, notices: '', tax, vatTax };
  }
  const offlineActive = Number(farmPlayer.offline_mode) === 1 && Number(farmPlayer.offline_started_at) > 0;
  if (offlineActive) now = Number(farmPlayer.offline_started_at);
  const landDef = applyFarmLandTuning(getFarmLand(farmPlayer.land) || FARM_LANDS[0], runtimeTuning);
  const mainSlotCount = farmMainSlotCount(landTech);
  const landDisplayDef = landTech.extraLandSlots >= 4
    ? { ...landDef, image: landDef.image.replace('_map.png', '_map_4x4.png') }
    : landDef;
  const flowerbedLandView = { ...webLandDef(FARM_FLOWERBED_LAND, {}), slotCount: farmFlowerbedSlotCount(landTech), enabled: farmFlowerbedSlotCount(landTech) > 0 };
  const runtimeDisplay = buildFsFarmDisplay({ tuning: runtimeTuning });
  const storedBackgroundKey = normalizeFarmBackgroundKey(farmPlayer.background_key);
  const weatherInfo = await (ensureWeatherPromise || ensureFarmWeather(env, gid, now, runtimeTuning).catch(() => null));
  const [plotRows, buffRows] = await Promise.all([
    listFarmPlots(env.DB, gid, userId),
    listFarmPlotBuffs(env.DB, gid, userId),
  ]);
  // 沤肥快照只读一次：判定阶段与玩家状态组装共用。判定成功时原地更新同一批地块对象，
  // 不再二次读 farm_plots；判定不改变沤肥快照。
  // 直接复用本轮已读取的数值配置，避免判定内部再次读取同一份 config_json。
  if (opts.giantSettled !== true) {
    await processFarmGiantCandidates(env, gid, userId, landDef, now, crops, plotRows as any, offlineActive, buffRows, runtimeTuning);
  }
  const cropMap = new Map<number, FarmCrop>();
  for (const c of crops) cropMap.set(Number(c.id), c);
  const plotMap = new Map<number, any>();
  for (const p of plotRows) plotMap.set(Number(p.slot), p);
  const [player, giantsRes, gmaxRollsRes, propCropConfigs, propItems] = await Promise.all([
    buildWebPlayer(env, gid, userId, name, crops, { buffRows, farmPlayer, tuning: runtimeTuning }),
    env.DB.prepare('SELECT id, crop_id, base_amount, is_gold, is_gigantamax, reward_multiplier, COALESCE(mutation_prop_id, 0) AS mutation_prop_id, COALESCE(mutation_quantity, 0) AS mutation_quantity FROM farm_giants WHERE guild_id = ? AND user_id = ?').bind(gid, userId).all<{ id: number; crop_id: number; base_amount: number; is_gold: number; is_gigantamax?: number; reward_multiplier?: number; mutation_prop_id?: number; mutation_quantity?: number }>().catch(() => ({ results: [] as any[] })),
    (plotMap.has(5) || plotMap.has(6))
      ? env.DB.prepare('SELECT block_key, crop_id, plot_ids FROM farm_gigantamax_rolls WHERE guild_id = ? AND user_id = ?').bind(gid, userId).all<{ block_key: string; crop_id: number; plot_ids: string }>().catch(() => ({ results: [] as any[] }))
      : Promise.resolve({ results: [] as any[] }),
    getFarmPropCropConfigMap(env.DB, gid),
    listProps(env.DB, gid).catch(() => []),
  ]);
  // 背景判定复用本轮已读取的玩家、作物、地块和巨大化快照，普通刷新不再额外跑三次查询。
  const backgroundKey = storedBackgroundKey || await ensureFarmBackground(env, gid, userId, {
    player: farmPlayer,
    crops,
    plots: plotRows,
    giants: giantsRes.results ?? [],
  }).catch(() => '');
  if (backgroundKey) player.backgroundKey = backgroundKey;
  const giantMap = new Map<number, { base: number; multiplier: number }>();
  const giantMutationMap = new Map<number, { propId: number; quantity: number }>();
  const goldGiantIds = new Set<number>();
  const gigantamaxIds = new Set<number>();
  for (const g of giantsRes.results ?? []) {
    giantMap.set(Number(g.id), { base: Number(g.base_amount) || 0, multiplier: Number(g.reward_multiplier) > 0 ? Number(g.reward_multiplier) : (Number(g.is_gigantamax) === 1 ? runtimeTuning.gigantamaxYieldMultiplier : runtimeTuning.giantYieldMultiplier) });
    if (Number(g.is_gold) === 1) goldGiantIds.add(Number(g.id));
    if (Number(g.is_gigantamax) === 1) gigantamaxIds.add(Number(g.id));
    const gMutProp = Number(g.mutation_prop_id) || 0;
    const gMutQty = Math.max(0, Math.trunc(Number(g.mutation_quantity) || 0));
    if (gMutProp > 0 && gMutQty > 0) giantMutationMap.set(Number(g.id), { propId: gMutProp, quantity: gMutQty });
  }
  const propInfoMap = new Map<number, { name: string; effectType: string }>();
  for (const item of propItems) propInfoMap.set(Number(item.id), { name: String(item.name || ''), effectType: String((item as any).effect_type || '') });
  const herbicideQty = Math.max(0, Number(player.herbicideQty) || 0);
  const koujiaoSakeQty = Math.max(0, Number(player.koujiaoSakeQty) || 0);
  const giantReps = new Map<number, number>();
  for (let slot = 0; slot < mainSlotCount; slot++) {
    const p = plotMap.get(slot);
    const giantId = Number(p?.giant_id) || 0;
    if (giantId > 0) {
      const prev = giantReps.get(giantId);
      if (prev == null || slot < prev) giantReps.set(giantId, slot);
    }
  }
  const stolenIds = plotRows.map((p) => String(p.stolen_by || '').trim()).filter(Boolean);
  const gmaxNextFert = new Map<number, number>();
  // 零额外 D1 查询：直接使用本次已加载的地块、作物、buffPct、生长计算与判定记录。
  for (const centerSlot of [5, 6, 9, 10]) {
    if (!plotMap.has(centerSlot)) continue;
    const nextId = getFarmGigantamaxNextFertilizerFromState(centerSlot, plotRows as any, crops, player.buffPct || [], gmaxRollsRes.results ?? [], landDef, now, player.buffGolden || []);
    if (nextId) gmaxNextFert.set(centerSlot, nextId);
  }
  const names = new Map(opts.names || []);
  if (stolenIds.some((id) => !names.has(id))) {
    const extra = await getDisplayNames(env, gid, stolenIds.filter((id) => !names.has(id)));
    for (const [id, name] of extra) names.set(id, name);
  }

  const plots: any[] = [];
  for (const slot of farmAllowedSlots(landTech)) {
    const p = plotMap.get(slot);
    const isFlowerbed = isFlowerbedSlot(slot);
    const baseLand = isFlowerbed ? FARM_FLOWERBED_LAND : landDef;
    if (!p || !p.crop_id) {
      const emptyBuffPct = Number(player.buffPct?.[slot] || 0);
      plots.push({ slot, area: isFlowerbed ? 'flowerbed' : 'main', empty: true, buff: !!player.buffs[slot], buffPct: emptyBuffPct, buffMultiplier: emptyBuffPct > 0 ? Math.round((1 + emptyBuffPct / 100) * 100) / 100 : 1, blocked: false, potatoMine: false });
      continue;
    }
    const crop = cropMap.get(Number(p.crop_id));
    if (!crop) {
      const emptyBuffPct = Number(player.buffPct?.[slot] || 0);
      plots.push({ slot, area: isFlowerbed ? 'flowerbed' : 'main', empty: true, buff: !!player.buffs[slot], buffPct: emptyBuffPct, buffMultiplier: emptyBuffPct > 0 ? Math.round((1 + emptyBuffPct / 100) * 100) / 100 : 1, blocked: false, potatoMine: false });
      continue;
    }
    const isOrnamental = isFarmOrnamentalCrop(crop);
    // 一次解析土地快照、浇水/晴天/肥料事件，并与产量、能力判定共用同一组结果。
    const growthInput = getFarmPlotGrowthArgs(p, baseLand);
    const waterTimes = growthInput.opts.waterTimes;
    const techGrowthMul = 1 + (Number(p.tech_tree_growth_pct) || 0) / 100;
    const g = getFarmGrowth(crop, p.planted_at, now, growthInput.speed * techGrowthMul, growthInput.opts);
    const isGiant = Number(p.giant_id) > 0;
    const giantId = Number(p.giant_id) || 0;
    const repSlot = isGiant ? (giantReps.get(giantId) ?? slot) : slot;
    const stolenBy = String(p.stolen_by || '').trim();
    const blocked = Number(p.weather_destroyed) === 1 || Number(p.dry_withered) === 1 || !!stolenBy;
    const bit = 1 << g.stageIndex;
    const buffPct = Number(player.buffPct?.[slot] || 0);
    const plotLand = growthInput.land;
    const effectiveWeedCount = getFarmEffectiveWeedCount(plotLand, p.weed_mask, p);
    const snapshot = parseFarmPlotLandSnapshot(p.land_snapshot);
    const weedBonusPct = effectiveWeedCount * (snapshot.weedBonusPct ?? 10);
    const weatherMult = normalizeFarmWeatherHarvestMultiplier(p.weather_harvest_mult);
    const giantBaseAmount = giantMap.get(giantId)?.base || 0;
    const isGmaxPlot = isGiant && gigantamaxIds.has(giantId);
    const propConfig = propCropConfigs.get(Number(crop.id)) || null;
    const mutationInfo = isGiant
      ? giantMutationMap.get(giantId) || null
      : (Number(p.mutation_prop_id) > 0 && Number(p.mutation_quantity) > 0 ? { propId: Number(p.mutation_prop_id), quantity: Math.max(0, Math.trunc(Number(p.mutation_quantity) || 0)) } : null);
    const mutated = !!mutationInfo;
    const mutationPropName = mutationInfo ? (propInfoMap.get(mutationInfo.propId)?.name || '变异道具') : '';
    const mutationVisual = mutationInfo ? getFarmPropVisualByEffectType(propInfoMap.get(mutationInfo.propId)?.effectType) : null;
    const mutationFruitingImage = mutated && !isGiant && !isOrnamental && g.stageIndex >= 3 && mutationVisual ? mutationVisual.fruitingImage : '';
    const mutationGiantImage = mutated && isGiant && mutationVisual ? mutationVisual.giantImage : '';
    const mutationFruitIcon = mutated && mutationVisual ? mutationVisual.fruitImage : '';
    const mutationHerbicideEligible = !offlineActive && !blocked && !isOrnamental && !mutated && !!propConfig && propConfig.trigger_type === 'tool' && propConfig.trigger_value === 'herbicide'
      && ((!isGiant && g.stageIndex >= 3) || (isGiant && !goldGiantIds.has(giantId) && !gigantamaxIds.has(giantId)));
    const giantMultiplier = giantMap.get(giantId)?.multiplier || (isGmaxPlot ? runtimeTuning.gigantamaxYieldMultiplier : runtimeTuning.giantYieldMultiplier);
    const buffActive = !!player.buffs[slot];
    const giantYield = isGiant ? giantFruitReward(giantBaseAmount, giantMultiplier, p.tech_tree_yield_pct) : 0;
    const longTermEligible = !isGiant && !mutated && isFarmLongTermEligiblePlot(crop, p);
    const longTermCount = getFarmLongTermHarvestCount(p);
    const estimatedBase = isGiant ? giantYield : plotHarvest(crop,baseLand,p,null,{compostPct:buffActive ? buffPct : undefined});
    const estimated = longTermEligible ? applyFarmLongTermYield(estimatedBase, longTermCount) : estimatedBase;
    const mutationKoujiaoEligible = !offlineActive && !blocked && !isOrnamental && !mutated && !!propConfig && Number(propConfig.prop_id) > 0
      && (!isGiant || (!goldGiantIds.has(giantId) && !gigantamaxIds.has(giantId)));
    const mutationKoujiaoPropName = mutationKoujiaoEligible ? (propInfoMap.get(Number(propConfig?.prop_id))?.name || '变异道具') : '';
    const mutationKoujiaoQuantity = mutationKoujiaoEligible ? getFarmKoujiaoMutationQuantity(isGiant ? giantYield : estimatedBase) : 0;
    const mutationHerbicidePropName = mutationHerbicideEligible ? (propInfoMap.get(Number(propConfig?.prop_id))?.name || '变异道具') : '';
    const mutationHerbicideQuantity = mutationHerbicideEligible ? Math.max(1, Math.trunc(Number(estimated) || 0)) : 0;
    plots.push({
      slot,
      area: isFlowerbed ? 'flowerbed' : 'main',
      empty: false,
      cropId: webCropKey(crop),
      cropName: crop.name,
      cropRow: webCropRow(crop),
      giantId,
      isGold: isGiant && goldGiantIds.has(giantId),
      isGigantamax: isGmaxPlot,
      gigantamaxYield: isGmaxPlot ? giantYield : 0,
      giantRep: repSlot,
      isGiant,
      giantYield: isGiant ? giantYield : 0,
      buff: buffActive,
      buffPct,
      buffMultiplier: buffActive ? Math.round((1 + buffPct / 100) * 100) / 100 : 1,
      stageIndex: g.stageIndex,
      stage: g.stage,
      stageLabel: FARM_STAGE_LABEL[g.stage],
      ornamental: isOrnamental,
      ornamentalKind: getFarmOrnamentalHarvestKind(crop, g.stageIndex),
      ornamentalStageImage: isOrnamental ? getFarmOrnamentalStageImagePath(crop, g.stageIndex) : '',
      ornamentalFruitName: isOrnamental ? getFarmCropFruitName(crop) : '',
      dry: !!g.dry && !blocked,
      blocked,
      destroyed: Number(p.weather_destroyed) === 1,
      destroyedReason: stolenBy ? 'stolen' : '',
      dryWithered: Number(p.dry_withered) === 1,
      stolenBy,
      stolenByName: stolenBy ? (names.get(stolenBy) || `成员${stolenBy.slice(-4)}`) : '',
      weatherMult,
      weedCount: effectiveWeedCount,
      weedBonusPct,
      weedAuto: !!plotLand.autoWeed,
      fertPct: Math.trunc(Number(p.fert_yield_pct) || 0),
      estimatedYield: estimated,
      longTerm: longTermEligible,
      longTermCount,
      longTermRemaining: longTermEligible ? Math.max(0, FARM_LONG_TERM_MAX_HARVESTS - longTermCount) : 0,
      longTermMultiplierPct: longTermEligible ? getFarmLongTermYieldPercent(longTermCount) : 100,
      nextAtReal: g.nextAtMs,
      remainRealMs: g.remainMs,
      canWater: !blocked && !isGiant && g.stageIndex < 3 && plotLand.needsWater && waterTimes[g.stageIndex] == null,
      canWeed: !blocked && !isGiant && !plotLand.autoWeed && g.stageIndex < 3 && !((getFarmPlotEffectiveWeedMask(p, p.weed_mask) || 0) & bit),
      gigantamaxNextFertilizerId: gmaxNextFert.get(slot) || null,
      canFertilizeBase: !blocked && !isGiant && g.stageIndex < getFarmFertilizableStageLimit(crop) && !(Number(p.fert_mask || 0) & bit) || (!isFlowerbed && !!gmaxNextFert.get(slot)),
      canHarvest: !blocked && (isGiant || isFarmHarvestableStage(crop, g.stageIndex)),
      canCompost: !blocked && !isGiant && (g.stage === 'flowering' || g.stage === 'fruiting') && !buffActive,
      visitCareBlocked: g.stageIndex >= getFarmFertilizableStageLimit(crop),
      visitCanSteal: isFarmStealableStage(crop, g.stageIndex),
      canUproot: !blocked && !isGiant,
      canClear: blocked,
      potatoMine: !isFlowerbed && Number(p.potato_mine) === 1,
      mutated,
      mutationPropId: mutationInfo?.propId || 0,
      mutationPropName,
      mutationQuantity: mutationInfo?.quantity || 0,
      mutationHerbicideEligible,
      mutationHerbicideQty: herbicideQty,
      mutationHerbicidePropName,
      mutationHerbicideQuantity,
      mutationKoujiaoEligible,
      mutationKoujiaoPropName,
      mutationKoujiaoQuantity,
      mutationKoujiaoQty: koujiaoSakeQty,
      mutationFruitingImage,
      mutationGiantImage,
      mutationFruitIcon,
    });
  }
  // 仅普通巨大化（四株、非金化、非极巨化）整组可沤肥：要求整组株数完整、同种作物、未受损、巨大化记录存在；
  // 普通巨大化四格即使已有沤肥增益也可再次翻地沤肥（新双倍基础档覆盖旧增益）；金巨大化与极巨化禁止沤肥。
  const giantCompostGroups = new Map<number, any[]>();
  for (const p of plots) {
    if (!p || p.empty || !p.isGiant || !(Number(p.giantId) > 0)) continue;
    const list = giantCompostGroups.get(Number(p.giantId)) || [];
    list.push(p);
    giantCompostGroups.set(Number(p.giantId), list);
  }
  for (const [gidNum, group] of giantCompostGroups) {
    if (!giantMap.has(gidNum)) continue;
    if (goldGiantIds.has(gidNum) || gigantamaxIds.has(gidNum)) continue;
    const expectedCount = 4;
    if (group.length !== expectedCount) continue;
    if (group.some((x) => x.isGold || x.isGigantamax || x.blocked || x.empty || x.isMineTrap)) continue;
    if (group.some((x) => String(x.cropId) !== String(group[0].cropId))) continue;
    for (const x of group) x.canCompost = true;
  }
  if (opts.visitorMineView) {
    const traps = listFarmPotatoMineTraps(plotRows as any, crops);
    for (const trap of traps) {
      const trapCrop = cropMap.get(Number(trap.cropId));
      const fakeCropId = trapCrop ? webCropKey(trapCrop) : '';
      const fakeCropRow = trapCrop ? webCropRow(trapCrop) : 0;
      const fakeCropName = trap.cropName || trapCrop?.name || '';
      for (const blockSlot of trap.blockSlots) {
        const n = Number(blockSlot);
        if (!Number.isInteger(n) || n < 0 || n >= 16) continue;
        plots[n] = {
          slot: n, empty: false,
          cropId: fakeCropId, cropName: fakeCropName, cropRow: fakeCropRow,
          isGiant: true, isGold: false, isGigantamax: false, gigantamaxYield: 0, giantRep: Number(trap.repSlot),
          isMineTrap: true, blocked: false, destroyed: false, dry: false,
          canWater: false, canWeed: false, canFertilizeBase: false, canHarvest: false, canCompost: false, canUproot: false, canClear: false,
          potatoMine: false, giantId: 0, giantYield: 0, estimatedYield: 0, buff: false, buffPct: 0, buffMultiplier: 1,
          stageIndex: 3, stage: 'fruiting', stageLabel: FARM_STAGE_LABEL.fruiting, weatherMult: 1, weedCount: 0, weedBonusPct: 0, fertPct: 0,
          dryWithered: false, stolenBy: '', stolenByName: '', remainRealMs: 0, nextAtReal: now,
        };
      }
    }
    for (const p of plots) p.potatoMine = false;
  }
  const hasRadio = Array.isArray(player.ownedToolKinds) && player.ownedToolKinds.includes('RADIO');
  const exhibitKey = String(player.exhibitKey || '');
  const exhibitDef = getAnyExhibitByKey(exhibitKey);
  const ownsExhibit = !!exhibitDef && (exhibitDef.kind === 'gigantamax'
    ? Array.isArray(player.gigantamaxStatues) && player.gigantamaxStatues.some((s: any) => `${GIGANTAMAX_EXHIBIT_PREFIX}${s.key}` === exhibitDef.key && Number(s.quantity) > 0)
    : exhibitDef.kind === 'tv'
      ? Array.isArray(player.ownedToolKinds) && player.ownedToolKinds.includes('TV')
      : Array.isArray(player.statues) && player.statues.some((s: any) => s.key === exhibitDef.key && Number(s.quantity) > 0));
  const exhibit = ownsExhibit && exhibitDef ? { key: exhibitDef.key, title: opts.exhibitTitle || FSFARM_DISPLAY.farm.exhibit.title, image: farmExhibitImagePath(landDef.key, exhibitDef.key), alt: exhibitDef.statueName } : null;
  const clearableCount = plots.filter((p: any) => p.blocked === true).length;
  const canBulkClear = Array.isArray(player.ownedToolKinds) && player.ownedToolKinds.includes('GOLDEN_SHOVEL') && clearableCount > 0 && !player.offlineMode;
  const webLand = { ...webLandDef(landDisplayDef, runtimeDisplay.lands), slotCount: mainSlotCount, expanded4x4: landTech.extraLandSlots >= 4, harvestBonusPct: landTech.landHarvestBonusPct };
  return { player, land: webLand, plots, flowerbed: flowerbedLandView, weather: buildWebWeatherInfoFrom(weatherInfo, runtimeTuning, now, hasRadio, landTech.radioErrorReductionPct), timeScale: 1, exhibit, clearableCount, canBulkClear, tax, vatTax };
}
