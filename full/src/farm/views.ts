import { plotHarvest } from './harvest-calculation';
import { giantFruitReward } from './giant-reward';
/** FS农场 · 农场 Discord 视图组装。 */
import { FarmGameConfig, getFarmGameConfig, parseFarmPlotLandSnapshot } from '../farm-config';
import { buildGoldenExhibitEmbed, getGoldenExhibitByCropName } from '../farm-exhibit';
import { FARM_GIGANTAMAX_MULTIPLIER, getGigantamaxDefByCropName } from '../farm-gigantamax';
import { effectiveFarmNow, getFarmOfflineStatus, isFarmerOffline } from '../farm-offline';
import { getPropById } from '../props';
import { Env } from '../types';
import { getFarmDiamondHoeCompostPreview } from './batch-compost';
import { FARM_DIAMOND_HOE_EMOJI, FARM_GOLDEN_TOOL_EMOJI, FARM_POTATO_MINE_EMOJI, FARM_SUPPLY_EMOJI, FARM_TOOL_EMOJI, getFarmFruitEmoji, getFarmFruitEmojiObject, parseFarmCustomEmoji } from './catalog';
import { FarmCrop, getFarmCrop, listFarmCrops } from './crops';
import { fertEffectText } from './fertilizer';
import { FARM_LANDS, FARM_SOIL_COLOR, FarmLandDef, FarmLandKey, FarmPlayer, farmImageUrl, getFarmFertilizerGrowthMinutes, getFarmLand, getFarmPlayer } from './foundation';
import { FARM_GIANT_MULTIPLIER, getFarmGiantById, listFarmGiants, processFarmGiantCandidates } from './giants';
import { FARM_SLOT_COUNT, FARM_STAGE_LABEL, FarmPlot, FarmPlotBuff, getFarmCompostBonusPct, getFarmCompostMultiplierText, getFarmEffectiveWeedCount, getFarmGrowthForPlot, getFarmHarvestAmount, getFarmPlotEffectiveWeedMask, getFarmPlotGrowthArgs, getFarmPlotLandForCrop, getFarmStageEmoji, hasFarmCompostBuff } from './growth';
import { getFarmPlot, getFarmPlotBuff, listFarmInventory, listFarmPlotBuffs, listFarmPlots } from './plot-repository';
import { FARM_KOUJIAO_SAKE_TOOL_KIND, getFarmKoujiaoMutationQuantity, getFarmPropCropConfig, getFarmPlotPropSnapshot } from './prop-mutations';
import { listFarmSeeds } from './plots';
import { hasFarmToolKind, listOwnedFarmToolKinds } from './tool-ownership';
import { OwnedFarmFertilizer, getFarmGigantamaxNextFertilizer, listOwnedFertilizers } from './tool-inventory';
import { ensureDailyRedFertilizerGrant, farmDailyFertilizerGrantMessage } from './supplies';
import { FARM_WEATHER_DEFAULT_ROTATION_MINUTES, FarmWeatherInfo, buildFarmWeatherDetailLine, ensureFarmWeather, getFarmWeatherDef } from './weather';
import { getFarmCropRegistryByName } from './crop-registry';
import { FARM_LONG_TERM_MAX_HARVESTS, applyFarmLongTermYield, getFarmLongTermHarvestCount, getFarmLongTermYieldPercent, isFarmLongTermEligiblePlot } from './long-term-crops';
import { getFarmTechTreeEffectTotals } from './tech-effects';
import { FARM_FLOWERBED_LAND, getFarmLandTechEffects, isFlowerbedSlot } from './land-tech';
import { getFarmCropFruitName, getFarmFertilizableStageLimit, getFarmOrnamentalHarvestKind, isFarmHarvestableStage, isFarmOrnamentalCrop, isFarmTerminalStage } from './ornamental';
/** 土地效果文案（待填） */

/** 首次进入：认领土地预览界面（点土地按钮切换预览图） */
export function buildFarmClaimView(env: Env, picked: FarmLandKey): { embeds: any[]; components: any[] } {
  const land = getFarmLand(picked) ?? FARM_LANDS[0];
  const embed = {
    title: '认领你的土地',
    description: `欢迎来到FS农场，先来认领你的土地吧！\n当前查看：${land.name}（${land.effectText}）`,
    color: FARM_SOIL_COLOR,
    image: { url: farmImageUrl(env, land) },
  };
  const components: any[] = [
    {
      type: 1,
      components: FARM_LANDS.map((l) => ({
        type: 2,
        style: l.key === land.key ? 3 : 2,
        label: l.name,
        custom_id: `farm_pick:${l.key}`,
      })),
    },
    {
      type: 1,
      components: [
        { type: 2, style: 3, label: '确定认领', custom_id: `farm_claim:${land.key}` },
        { type: 2, style: 2, label: '我再想想', custom_id: `farm_think:${land.key}` },
      ],
    },
  ];
  return { embeds: [embed], components };
}


/** 已认领：我的农场界面（12 块地 + 种植/采收按钮） */
export async function buildFarmView(
  env: Env,
  guildId: string,
  userId: string,
  land: FarmLandDef,
  opts?: {
    /** 调用方刚完成天气切换/巨大化判定，跳过本函数内再次全田扫描 */
    skipProcess?: boolean;
    /** 日常操作回显无需重复发放/查询红土地每日肥料 */
    skipDailyGrant?: boolean;
    /** 调用方已读取天气状态时直接复用，避免重复查询 */
    weatherInfo?: FarmWeatherInfo | null;
    /** 调用方已读取当前玩家（含离线/土地信息）时复用 */
    player?: FarmPlayer | null;
    nowMs?: number;
  },
): Promise<{ embeds: any[]; components: any[] }> {
  // 互不依赖的前置读取一次并行：天气结算、每日发放、离线状态、巨大化名单、展品
  const playerPromise = opts?.player !== undefined ? Promise.resolve(opts.player) : getFarmPlayer(env.DB, guildId, userId).catch(() => null);
  const [weatherInfo, dailyGrant, offlineStatus, giantRows, exhibit] = await Promise.all([
  opts?.weatherInfo !== undefined ? Promise.resolve(opts.weatherInfo) : ensureFarmWeather(env, guildId, opts?.nowMs),
    playerPromise.then((player) => opts?.skipDailyGrant ? null : ensureDailyRedFertilizerGrant(env, guildId, userId, opts?.nowMs, player).catch(() => null)),
    playerPromise.then((player) => getFarmOfflineStatus(env.DB, guildId, userId, player)),
    listFarmGiants(env.DB, guildId, userId),
    buildGoldenExhibitEmbed(env, guildId, userId, land.key, '我的展品').catch(() => null),
  ]);
  const weatherDef = weatherInfo?.weather || getFarmWeatherDef('cloudy');
  const [crops, plots, inv, buffs, ownedToolKinds] = await Promise.all([
    listFarmCrops(env.DB, guildId),
    listFarmPlots(env.DB, guildId, userId),
    listFarmInventory(env.DB, guildId, userId),
    listFarmPlotBuffs(env.DB, guildId, userId),
    listOwnedFarmToolKinds(env, guildId, userId).catch(() => new Set<string>()),
  ]);
  const cropMap = new Map<number, FarmCrop>();
  for (const c of crops) cropMap.set(Number(c.id), c);
  const plotMap = new Map<number, FarmPlot>();
  for (const p of plots) plotMap.set(Number(p.slot), p);
  const buffMap = new Map<number, FarmPlotBuff>();
  for (const b of buffs) if (hasFarmCompostBuff(b)) buffMap.set(Number(b.slot), b);
  const now = effectiveFarmNow(offlineStatus, opts?.nowMs ?? Date.now());
  // 统一结算干涸扣产/枯死，并检测相邻 2×2 同作物且至少一格结果期的巨大化机会（内部只遍历一次地块）
  if (!opts?.skipProcess) {
  await processFarmGiantCandidates(env, guildId, userId, land, now, crops, plots, offlineStatus.active, buffs);
  }
  const goldGiantIds = new Set<number>();
  const gigantamaxIds = new Set<number>();
  for (const g of giantRows) {
    if (Number(g.is_gold) === 1) goldGiantIds.add(Number(g.id));
    if (Number(g.is_gigantamax) === 1) gigantamaxIds.add(Number(g.id));
  }
  const actualNextWeather = weatherInfo?.nextWeather || getFarmWeatherDef('cloudy');
  const landTechForWeather = await getFarmLandTechEffects(env.DB, guildId, userId);
  const weatherLine = buildFarmWeatherDetailLine(
    { weather: weatherDef, nextWeather: actualNextWeather, nextSwitchAt: Number(weatherInfo?.nextSwitchAt ?? now), rotationMinutes: Number(weatherInfo?.rotationMinutes ?? FARM_WEATHER_DEFAULT_ROTATION_MINUTES) },
    ownedToolKinds.has('RADIO'),
    Math.random,
    landTechForWeather.radioErrorReductionPct,
  );
  const lines: string[] = [
    weatherLine,
    `土地：${land.name}（${land.effectText}） · 共 ${FARM_SLOT_COUNT} 块地（点击地块按钮：空地播种 / 有作物进入植物状态）`,
  ];
  if (offlineStatus.active) lines.push('离线模式：已开启 · 作物暂停生长、天气对田地失效，田地操作与访客互动暂停；再次输入 /离线模式 关闭并结算离线收益。');
  const dailyGrantMsg = farmDailyFertilizerGrantMessage(dailyGrant);
  if (dailyGrantMsg) lines.push(dailyGrantMsg);
  const slotTexts: string[] = [];
  for (let slot = 0; slot < FARM_SLOT_COUNT; slot++) {
    const p = plotMap.get(slot);
    let text = `${slot + 1}号地：`;
    if (!p) {
      const buff = buffMap.get(slot);
      text += buff ? `空（已翻地沤肥：下一棵产量${getFarmCompostMultiplierText(getFarmCompostBonusPct(buff))}）` : '空';
    } else {
      const c = cropMap.get(Number(p.crop_id));
      if (!c) {
        text += '未知作物';
      } else if (Number(p.giant_id) > 0) {
        text = `${slot + 1}号地：${c.name}(${gigantamaxIds.has(Number(p.giant_id)) ? '极巨化' : goldGiantIds.has(Number(p.giant_id)) ? '金巨大化' : '巨大化'})`;
      } else if (String(p.stolen_by || '').trim()) {
        text = `${slot + 1}号地：${c.name}（被<@${String(p.stolen_by).trim()}>偷走了）`;
      } else if (Number(p.weather_destroyed) === 1) {
        text = `${slot + 1}号地 · ${c.name} 被暴雨摧毁`;
      } else if (Number(p.dry_withered) === 1) {
        text = `${slot + 1}号地 · ${c.name} 因干涸枯死`;
      } else {

        const g = getFarmGrowthForPlot(c, p, now, land);
        const em = getFarmStageEmoji(c, g.stage);
        text += `${em ? em + ' ' : ''}${c.name} · ${FARM_STAGE_LABEL[g.stage]}${g.dry ? ' · 干涸' : ''}`;
        if (isFarmHarvestableStage(c, g.stageIndex)) {
          let amount = plotHarvest(c,land,p,buffMap.get(slot));
          if (isFarmLongTermEligiblePlot(c, p)) amount = applyFarmLongTermYield(amount, getFarmLongTermHarvestCount(p));
          const fe = getFarmFruitEmoji(c);
          if (isFarmOrnamentalCrop(c)) {
            const kind = getFarmOrnamentalHarvestKind(c, g.stageIndex);
            if (kind === 'bouquet') text += ` · 可采收（${getFarmCropFruitName(c)} ×${amount}）`;
            else if (kind === 'seeds') text += ` · 可采收（${c.name}种子 ×${amount * 2}）`;
            else if (kind === 'rotten') text += ` · 可采收（腐烂花朵 ×1）`;
          } else {
            text += ` · 可采收（${fe ? `${fe} ×${amount}` : `${amount} 个`}）`;
          }
        }
      }
    }
    slotTexts.push(text);
  }
  // 每行显示两块地：1号地：xxx 2号地：xxx
  for (let i = 0; i < slotTexts.length; i += 2) {
    lines.push(slotTexts[i + 1] ? `${slotTexts[i]} ${slotTexts[i + 1]}` : slotTexts[i]);
  }
  if (inv.length) {
    lines.push('');
    lines.push('已收获：' + inv.map((r) => {
      const c = cropMap.get(Number(r.crop_id));
      const fe = getFarmFruitEmoji(c);
      return `${fe ? fe + ' ' : ''}${c?.name || '作物#' + r.crop_id} ×${r.quantity}`;
    }).join('、'));
  }
  // 图片用动态合成接口：土地底图 + 当前种植作物的生长阶段（版本号用当前时间戳，保证每次刷新拿到最新图）
  const origin = String(env.ORIGIN ?? 'https://fs.achenyan.xyz').replace(/\/$/, '');
  const farmViewImage = `${origin}/api/farm/image?u=${encodeURIComponent(userId)}&v=${now}`;
  const embed = { title: '我的农场', description: lines.join('\n').slice(0, 4000), color: FARM_SOIL_COLOR, image: { url: farmViewImage } };
  const components: any[] = [];
  for (let r = 0; r < 3; r++) {
    const row: any[] = [];
    for (let ci = 0; ci < 4; ci++) {
      const slot = r * 4 + ci;
      const p = plotMap.get(slot);
      let label = `${slot + 1}号地 · 空`;
      let style = 2;
      if (p) {
        const c = cropMap.get(Number(p.crop_id));
        if (c) {
          if (Number(p.giant_id) > 0) {
            label = `${slot + 1}号地 · ${c.name}(${gigantamaxIds.has(Number(p.giant_id)) ? '极巨化' : goldGiantIds.has(Number(p.giant_id)) ? '金巨大化' : '巨大化'})`;
            style = 3;
          } else if (String(p.stolen_by || '').trim()) {
            label = `${slot + 1}号地 · ${c.name}（被偷走了）`;
          } else if (Number(p.weather_destroyed) === 1) {
            label = `${slot + 1}号地 · ${c.name} 被暴雨摧毁`;
          } else if (Number(p.dry_withered) === 1) {
            label = `${slot + 1}号地 · ${c.name} 因干涸枯死`;
          } else {
            const g = getFarmGrowthForPlot(c, p, now, land);
            label = `${slot + 1}号地 · ${c.name} ${FARM_STAGE_LABEL[g.stage]}`;
            if (isFarmHarvestableStage(c, g.stageIndex)) style = 3;
          }
        } else {
          label = `${slot + 1}号地 · 未知`;
        }
      }
      row.push({ type: 2, style, label: label.slice(0, 80), custom_id: `farm_plot:${slot}` });
    }
    components.push({ type: 1, components: row });
  }
  const bottomButtons: any[] = [];
  const seenHarvestGiants = new Set<number>();
  let harvestableCount = 0;
  let compostableCount = 0;
  for (const p of plots) {
    if (String(p.stolen_by || '').trim() || Number(p.weather_destroyed) === 1 || Number(p.dry_withered) === 1) continue;
    const c = cropMap.get(Number(p.crop_id));
    if (!c) continue;
    if (Number(p.giant_id) > 0) {
      const gid = Number(p.giant_id);
      if (seenHarvestGiants.has(gid)) continue;
      seenHarvestGiants.add(gid);
      harvestableCount++;
      continue;
    }
    const g = getFarmGrowthForPlot(c, p, now, land);
    if (isFarmHarvestableStage(c, g.stageIndex)) harvestableCount++;
    if ((isFarmOrnamentalCrop(c) ? (g.stage === 'flowering' || g.stage === 'fruiting') : g.stageIndex >= 2) && !hasFarmCompostBuff(buffMap.get(Number(p.slot)))) compostableCount++;
  }
  const emptyPlotCount = Math.max(0, FARM_SLOT_COUNT - plots.length);
  const clearableCount = plots.filter((p) => Number(p.weather_destroyed) === 1 || Number(p.dry_withered) === 1 || !!String(p.stolen_by || '').trim()).length;
  if (!offlineStatus.active && ownedToolKinds.has('MOWER') && harvestableCount > 0) {
    bottomButtons.push({ type: 2, style: 2, label: `一键收割（${harvestableCount}株）`, custom_id: 'farm_mower_all', emoji: { id: FARM_SUPPLY_EMOJI.mower.id, name: FARM_SUPPLY_EMOJI.mower.name } });
  }
  if (!offlineStatus.active && ownedToolKinds.has('SEED_BAG') && emptyPlotCount > 0) {
    bottomButtons.push({ type: 2, style: 2, label: `一键播种（${emptyPlotCount}块空地）`, custom_id: 'farm_seedbag_menu', emoji: { id: FARM_SUPPLY_EMOJI.seedBag.id, name: FARM_SUPPLY_EMOJI.seedBag.name } });
  }
  if (!offlineStatus.active && ownedToolKinds.has('BASIN') && plots.length > 0) {
    bottomButtons.push({ type: 2, style: 2, label: '一键施肥', custom_id: 'farm_basin_menu', emoji: { id: FARM_SUPPLY_EMOJI.basin.id, name: FARM_SUPPLY_EMOJI.basin.name } });
  }
  if (!offlineStatus.active && ownedToolKinds.has('GOLDEN_WATERING_CAN') && land.needsWater) {
    bottomButtons.push({ type: 2, style: 2, label: '一键浇水', custom_id: 'farm_water_all', emoji: FARM_GOLDEN_TOOL_EMOJI.watering_can });
  }
  if (!offlineStatus.active && ownedToolKinds.has('GOLDEN_GLOVES') && !land.autoWeed) {
    bottomButtons.push({ type: 2, style: 2, label: '一键除草', custom_id: 'farm_weed_all', emoji: FARM_GOLDEN_TOOL_EMOJI.gloves });
  }
  if (!offlineStatus.active && ownedToolKinds.has('GOLDEN_SHOVEL') && clearableCount > 0) {
    bottomButtons.push({ type: 2, style: 2, label: `一键清理（${clearableCount}块）`, custom_id: 'farm_shovel_all' });
  }
  if (!offlineStatus.active && ownedToolKinds.has('DIAMOND_HOE') && compostableCount > 0) {
    bottomButtons.push({ type: 2, style: 2, label: `一键沤肥（${compostableCount}块）`, custom_id: 'farm_diamond_compost', emoji: { id: FARM_DIAMOND_HOE_EMOJI.diamondHoe.id, name: FARM_DIAMOND_HOE_EMOJI.diamondHoe.name } });
  }
  bottomButtons.push({ type: 2, style: 2, label: '刷新', custom_id: 'farm_refresh' });
  for (let i = 0; i < bottomButtons.length; i += 5) {
    components.push({ type: 1, components: bottomButtons.slice(i, i + 5) });
  }
  return { embeds: exhibit ? [exhibit, embed] : [embed], components };
}

/** 点空地块：选择要种植的作物（种植后默认幼苗期；若该地块翻地沤肥生效中，按记录的倍率预览下一棵产量） */
export async function buildFarmCropPicker(env: Env, slot: number, crops: FarmCrop[], land: FarmLandDef = FARM_LANDS[0], compostState: boolean | Pick<FarmPlotBuff, 'compost' | 'compost_bonus_pct'> | null = false, seedCounts: Map<number, number> = new Map(), userId = ''): Promise<{ embeds: any[]; components: any[] }> {
  const flowerbed = isFlowerbedSlot(slot);
  const pickerLand = flowerbed ? FARM_FLOWERBED_LAND : land;
  const enabled = crops.filter((c) => Number(c.enabled) === 1 && (flowerbed || !isFarmOrnamentalCrop(c)));
  const techTotals = userId && enabled.length ? await getFarmTechTreeEffectTotals(env.DB, String(crops[0]?.guild_id || env.GUILD_ID || ''), userId) : null;
  const compostPct = typeof compostState === 'boolean'
    ? (compostState ? 100 : 0)
    : getFarmCompostBonusPct(compostState);
  const compostActive = typeof compostState === 'boolean' ? compostState : hasFarmCompostBuff(compostState);
  const lines = [`第 ${slot + 1} 号地 · 选择要种植的作物（普通作物种下后为幼苗期；观赏作物从种子期开始）`, `当前土地：${pickerLand.name}（${pickerLand.effectText}）`];
  if (compostActive) lines.push(`这块地已翻地沤肥：下一棵作物产量${getFarmCompostMultiplierText(compostPct)}，直到采收完成`);
  lines.push('种植需要消耗 1 粒对应种子（每粒种子只能种一次，采收后土地变为空地、不返还种子）；种子可在 /供销社 购买。');
  if (!enabled.length) lines.push('暂无已启用的作物，请先到后台 FS农场 配置。');
  const speed = pickerLand.growthSpeedMultiplier > 0 ? pickerLand.growthSpeedMultiplier : 1;
  const fmtMin = (m: number) => { const v = Number(m) || 0; if (!(v > 0)) return '未配置'; const eff = Math.round((v / speed) * 100) / 100; return `${eff} 分钟`; };
  enabled.forEach((c, i) => {
    const t = (isFarmOrnamentalCrop(c)
      ? [c.grow_seed_minutes, c.grow_seedling_minutes, c.grow_growing_minutes, c.grow_flowering_minutes, c.grow_wither_minutes]
      : [c.grow_seedling_minutes, c.grow_growing_minutes, c.grow_flowering_minutes]).map(fmtMin).join(' → ');
    const fe = getFarmFruitEmoji(c);
    const techYieldPct = techTotals?.byCrop[getFarmCropRegistryByName(c.name)?.key || '']?.yieldPct || 0;
    const amount = getFarmHarvestAmount(c, pickerLand, { weedCount: getFarmEffectiveWeedCount(pickerLand, 0), compost: compostActive, compostBonusPct: compostActive ? compostPct : undefined, techYieldPct });
    const have = Number(seedCounts.get(Number(c.id)) || 0);
    lines.push(`${i + 1}. ${c.emoji ? c.emoji + ' ' : ''}${c.name} — ${t} · 采收 ${fe ? fe + ' ' : ''}×${amount} · 种子 ${have} 粒`);
  });
  const embed = { title: '选择作物', description: lines.join('\n').slice(0, 4000), color: FARM_SOIL_COLOR };
  const list = enabled.slice(0, 20);
  const components: any[] = [];
  for (let i = 0; i < list.length; i += 5) {
    components.push({ type: 1, components: list.slice(i, i + 5).map((c) => {
      const have = Number(seedCounts.get(Number(c.id)) || 0);
      return { type: 2, style: 2, label: `种植：${c.name}`.slice(0, 80), custom_id: `farm_plant:${slot}:${c.id}`, disabled: have <= 0 };
    }) });
  }
  components.push({ type: 1, components: [{ type: 2, style: 2, label: '返回农场', custom_id: 'farm_refresh' }] });
  return { embeds: [embed], components };
}

/**
 * 植物状态界面：点击地块里的作物进入。
 * 只显示当前可用的操作（铲除 / 除草 / 浇水 / 翻地沤肥，结果期额外显示采收）。
 */
export async function buildFarmPlantView(env: Env, guildId: string, userId: string, slot: number, land: FarmLandDef, opts?: { skipRefresh?: boolean; nowMs?: number; skipDailyGrant?: boolean; player?: FarmPlayer | null }): Promise<{ embeds: any[]; components: any[] } | null> {
  const offlineStatus = await getFarmOfflineStatus(env.DB, guildId, userId, opts?.player);
  const offlineActive = offlineStatus.active;
  const now = offlineActive ? effectiveFarmNow(offlineStatus, Date.now()) : (opts?.nowMs ?? Date.now());
  if (!opts?.skipDailyGrant) await ensureDailyRedFertilizerGrant(env, guildId, userId, now, opts?.player).catch(() => null);
  if (!opts?.skipRefresh) {
  await ensureFarmWeather(env, guildId);
  await processFarmGiantCandidates(env, guildId, userId, land, now);
  }
  const plot = await getFarmPlot(env.DB, guildId, userId, slot);
  if (!plot) return null;
  const [crop, buff] = await Promise.all([
    getFarmCrop(env.DB, guildId, plot.crop_id),
    getFarmPlotBuff(env.DB, guildId, userId, slot),
  ]);
  if (!crop) return null;
  if (Number(plot.giant_id) > 0) return await buildFarmGiantPlantView(env, guildId, userId, slot, land, plot, crop);
  if (Number(plot.weather_destroyed) === 1) return null;
  if (Number(plot.dry_withered) === 1) return null;
  const waterTimes = getFarmPlotGrowthArgs(plot, land).opts.waterTimes;
  const plotLand = getFarmPlotLandForCrop(plot, land);
  const weedBonusPct = parseFarmPlotLandSnapshot(plot.land_snapshot).weedBonusPct ?? 10;
  const g = getFarmGrowthForPlot(crop, plot, now, land);
  const weedMask = getFarmPlotEffectiveWeedMask(plot, plot.weed_mask);
  const weedCount = getFarmEffectiveWeedCount(plotLand, plot.weed_mask, plot);
  const compostPct = getFarmCompostBonusPct(buff);
  const hasCompost = hasFarmCompostBuff(buff);
  const mutationPropId = Number(plot.mutation_prop_id) || 0;
  const mutationQuantity = Math.max(0, Math.trunc(Number(plot.mutation_quantity) || 0));
  const mutated = mutationPropId > 0 && mutationQuantity > 0;
  const longTermEligible = !mutated && isFarmLongTermEligiblePlot(crop, plot);
  const longTermCount = getFarmLongTermHarvestCount(plot);
  const previewBase = plotHarvest(crop,land,plot,buff);
  const preview = longTermEligible ? applyFarmLongTermYield(previewBase, longTermCount) : previewBase;
  const mutationPropMeta = mutated ? await getPropById(env.DB, guildId, mutationPropId).catch(() => null) : null;
  const mutationPropName = mutationPropMeta?.name || '变异道具';
  const propCropConfig = !offlineActive && !isFarmOrnamentalCrop(crop) && !mutated
    ? await getFarmPropCropConfig(env.DB, guildId, Number(crop.id)).catch(() => null)
    : null;
  const canUseMutationHerbicide = !offlineActive && !isFarmOrnamentalCrop(crop) && !mutated && g.stageIndex >= 3 && !!propCropConfig && propCropConfig.trigger_type === 'tool' && propCropConfig.trigger_value === 'herbicide';
  const canUseMutationKoujiao = !offlineActive && !isFarmOrnamentalCrop(crop) && !mutated && !!propCropConfig && Number(propCropConfig.prop_id) > 0;
  const fertPct = Math.trunc(Number(plot.fert_yield_pct) || 0);
  const fertMask = Math.max(0, Math.trunc(Number(plot.fert_mask) || 0));
  const fertLimit = getFarmFertilizableStageLimit(crop);
  const fertUsedThisStage = g.stageIndex < fertLimit && !!(fertMask & (1 << g.stageIndex));
  const gmaxNextId = !offlineActive ? await getFarmGigantamaxNextFertilizer(env, guildId, userId, slot) : null;
  const ownedFerts = (g.stageIndex < fertLimit || gmaxNextId) ? await listOwnedFertilizers(env, guildId, userId).catch(() => [] as OwnedFarmFertilizer[]) : [];
  const canFert = !offlineActive && ((g.stageIndex < fertLimit && !fertUsedThisStage && ownedFerts.length > 0) || gmaxNextId != null);
  const canHarvest = !offlineActive && isFarmHarvestableStage(crop, g.stageIndex);
  const canWeed = !offlineActive && !plotLand.autoWeed && g.stageIndex < fertLimit && !(weedMask & (1 << g.stageIndex));
  const canWater = !offlineActive && plotLand.needsWater && g.stageIndex < fertLimit && waterTimes[g.stageIndex] == null;
  const canCompost = !offlineActive && (g.stage === 'flowering' || g.stage === 'fruiting') && !hasCompost;
  let hasGoldenHoe = false;
  let hasDiamondHoe = false;
  let compostTuning: FarmGameConfig | null = null;
  if (canCompost) {
    const [golden, diamond, tuning] = await Promise.all([
      hasFarmToolKind(env, guildId, userId, 'GOLDEN_HOE'),
      hasFarmToolKind(env, guildId, userId, 'DIAMOND_HOE'),
      getFarmGameConfig(env.DB, guildId),
    ]);
    hasGoldenHoe = golden;
    hasDiamondHoe = diamond;
    compostTuning = tuning;
  }
  const potatoMine = Number(plot.potato_mine) === 1;
  const canPlacePotatoMine = !offlineActive && !potatoMine && !String(plot.stolen_by || '').trim()
    ? await hasFarmToolKind(env, guildId, userId, 'POTATO_MINE').catch(() => false)
    : false;

  const lines: string[] = [];
  if (offlineActive) lines.push('离线模式：已开启 · 作物暂停生长，田地操作暂停，关闭后恢复。');
  lines.push(`当前状态：${FARM_STAGE_LABEL[g.stage]}${g.dry ? ` · 干涸（生长速度 ${getFarmPlotGrowthArgs(plot, land).dryRatePct}%）` : ''}${weedCount ? ` · 除草加成 +${Math.round(weedCount * weedBonusPct * 100) / 100}%${plotLand.autoWeed ? '（红土地自动满额）' : ''}` : ''}${fertPct ? ` · 肥料加成 ${fertPct > 0 ? '+' : ''}${fertPct}%` : ''}${hasCompost ? ` · 翻地沤肥：本次产量${getFarmCompostMultiplierText(compostPct)}` : ''}${fertUsedThisStage ? ' · 本阶段已施肥' : ''}`);
  if (longTermEligible) {
    const currentPct = getFarmLongTermYieldPercent(longTermCount);
    const remaining = Math.max(0, FARM_LONG_TERM_MAX_HARVESTS - longTermCount);
    const lastHarvest = longTermCount + 1 >= FARM_LONG_TERM_MAX_HARVESTS;
    const nextPct = lastHarvest ? 0 : getFarmLongTermYieldPercent(longTermCount + 1);
    lines.push(`长期作物：累计已收获 ${longTermCount} 次 · 剩余可收 ${remaining} 次（含本次）· 当前产量倍率 ${currentPct}% · 下次产量 ${nextPct}%${lastHarvest ? '（本次为最后一次，收获后清地）' : ''}`);
  }
  const fruitEmoji = getFarmFruitEmoji(crop);
  const ornKind = getFarmOrnamentalHarvestKind(crop, g.stageIndex);
  if (isFarmOrnamentalCrop(crop)) {
    if (ornKind === 'bouquet') lines.push(`预计采收：${getFarmCropFruitName(crop)} ×${preview}`);
    else if (ornKind === 'seeds') lines.push(`预计采收：${crop.name}种子 ×${preview * 2}`);
    else if (ornKind === 'rotten') lines.push('预计采收：腐烂花朵 ×1');
    else lines.push(`预计采收：暂无（当前${FARM_STAGE_LABEL[g.stage]}）`);
  } else {
    lines.push(mutated
      ? `道具化变异：预计获得 道具「${mutationPropName}」×${mutationQuantity}（数量已按变异瞬间最终产量锁定）`
      : `预计采收：${fruitEmoji ? fruitEmoji + ' ' : ''}×${preview}`);
  }
  if (g.nextAtMs != null) {
    const mins = Math.max(1, Math.ceil(g.remainMs / 60000));
    lines.push(`生长到下一阶段：**${mins}** 分钟`);
  } else if (!isFarmTerminalStage(crop, g.stageIndex)) {
    lines.push('生长到下一阶段：未配置');
  }
  lines.push(`是否埋雷：${potatoMine ? '是' : '否'}`);
  lines.push('');
  const actionButtons: any[] = [];
  const addAction = (key: string, label: string, line: string, emoji?: { id: string; name: string } | null, disabled = false) => {
    lines.push(line);
    const btn: any = { type: 2, style: 2, label, custom_id: `farm_action:${slot}:${key}`, ...(disabled ? { disabled: true } : {}) };
    if (emoji) btn.emoji = emoji;
    actionButtons.push(btn);
  };
  if (canHarvest) {
    if (isFarmOrnamentalCrop(crop)) {
      const rewardText = ornKind === 'bouquet' ? `${getFarmCropFruitName(crop)} ×${preview}` : ornKind === 'seeds' ? `${crop.name}种子 ×${preview * 2}` : '腐烂花朵 ×1';
      addAction('harvest', '采收', `采收 · 获得 ${rewardText}`, null);
    } else {
      addAction('harvest', '采收', mutated
        ? `采收 · 获得 道具「${mutationPropName}」×${mutationQuantity}`
        : `采收 · 收获 ${fruitEmoji ? fruitEmoji + ' ' : ''}×${preview}`, getFarmFruitEmojiObject(crop));
    }
  }
  if (!offlineActive) addAction('uproot', '铲除植物', `${FARM_TOOL_EMOJI.shovel.tag} 铲除植物 · 恢复这块地`, { id: FARM_TOOL_EMOJI.shovel.id, name: FARM_TOOL_EMOJI.shovel.name });
  if (canWeed) addAction('weed', '除草', `${FARM_TOOL_EMOJI.gloves.tag} 除草 · 增加最终产量${weedBonusPct}%`, { id: FARM_TOOL_EMOJI.gloves.id, name: FARM_TOOL_EMOJI.gloves.name });
  if (canWater) addAction('water', '浇水', `${FARM_TOOL_EMOJI.watering_can.tag} 浇水 · 解除干涸状态`, { id: FARM_TOOL_EMOJI.watering_can.id, name: FARM_TOOL_EMOJI.watering_can.name });
  if (canFert) {
    const fEmoji = ownedFerts[0]?.emoji || '';
    if (gmaxNextId != null) {
      const nextName = gmaxNextId === 28 ? '普通肥料' : gmaxNextId === 29 ? '高级肥料' : '金坷垃';
      lines.push(`极巨化配方：九格同种均已结果，九格金档满额沤肥（金锄头或钻石锄头金档）。中心必须按普通肥料→高级肥料→金坷垃顺序各用一次；下一步只能使用「${nextName}」。`);
    } else {
      lines.push(`${fEmoji ? fEmoji + ' ' : ''}使用肥料 · 选择一种肥料（每个生长阶段仅可使用一次任意肥料）`);
    }
    const fbtn: any = { type: 2, style: 2, label: '使用肥料', custom_id: `farm_fert_menu:${slot}` };
    const fem = parseFarmCustomEmoji(fEmoji);
    if (fem) fbtn.emoji = fem;
    actionButtons.push(fbtn);
  }
  if (canCompost) {
    const goldTool = hasDiamondHoe || hasGoldenHoe;
    const nextPct = goldTool ? (compostTuning?.goldCompostBonusPct ?? 200) : (compostTuning?.normalCompostBonusPct ?? 100);
    const hoeEmoji = hasDiamondHoe
      ? FARM_DIAMOND_HOE_EMOJI.diamondHoe
      : hasGoldenHoe
        ? { tag: `<:${FARM_GOLDEN_TOOL_EMOJI.hoe.name}:${FARM_GOLDEN_TOOL_EMOJI.hoe.id}>`, ...FARM_GOLDEN_TOOL_EMOJI.hoe }
        : FARM_TOOL_EMOJI.hoe;
    const hoeName = hasDiamondHoe ? '钻石锄头' : hasGoldenHoe ? '金锄头' : '';
    addAction('compost', '翻地沤肥', `${hoeEmoji.tag} 翻地沤肥 · 仅花期/结果期可用，将此作物翻地沤肥，下一棵作物产量${getFarmCompostMultiplierText(nextPct)}${goldTool ? `（${hoeName}生效）` : ''}`, { id: hoeEmoji.id, name: hoeEmoji.name });
  }
  if (canPlacePotatoMine) {
    addAction('place_mine', '埋设土豆地雷', `${FARM_POTATO_MINE_EMOJI.potatoMine.tag} 埋设土豆地雷 · 消耗1个，在此地块埋雷`, { id: FARM_POTATO_MINE_EMOJI.potatoMine.id, name: FARM_POTATO_MINE_EMOJI.potatoMine.name });
  }
  if (canUseMutationHerbicide && propCropConfig) {
    const herbPropMeta = await getPropById(env.DB, guildId, Number(propCropConfig.prop_id)).catch(() => null);
    const herbPropName = herbPropMeta?.name || '变异道具';
    const herbQuantity = getFarmPlotPropSnapshot(crop, plot, land, buff);
    const hasHerbicide = await hasFarmToolKind(env, guildId, userId, 'HERBICIDE_SPRAY').catch(() => false);
    if (hasHerbicide) {
      addAction('mutation_herbicide', '使用除草剂变异', `使用除草剂变异 · 消耗1个除草剂，100%变异，预计获得 道具「${herbPropName}」×${herbQuantity}`);
    } else {
      addAction('mutation_herbicide', '使用除草剂变异', '使用除草剂变异（除草剂不足：需要1个，可在供销社购买）', null, true);
    }
  }
  if (canUseMutationKoujiao && propCropConfig) {
    const kouPropMeta = await getPropById(env.DB, guildId, Number(propCropConfig.prop_id)).catch(() => null);
    const kouPropName = kouPropMeta?.name || '变异道具';
    const kouQuantity = getFarmKoujiaoMutationQuantity(previewBase);
    const hasKoujiao = await hasFarmToolKind(env, guildId, userId, FARM_KOUJIAO_SAKE_TOOL_KIND).catch(() => false);
    if (hasKoujiao) {
      addAction('mutation_koujiao', '使用玖弦口嚼酒', `使用玖弦口嚼酒 · 消耗1个，立即道具化并使当刻产量+50%，预计获得 道具「${kouPropName}」×${kouQuantity}`);
    } else {
      addAction('mutation_koujiao', '使用玖弦口嚼酒', '使用玖弦口嚼酒（玖弦口嚼酒不足：需要1个，由酿酒桶产出）', null, true);
    }
  }

  const components: any[] = [];
  if (actionButtons.length) components.push({ type: 1, components: actionButtons });
  components.push({ type: 1, components: [{ type: 2, style: 2, label: '返回农场', custom_id: 'farm_refresh' }] });
  const embed = { title: `${slot + 1}号地 · ${crop.name}`, description: lines.join('\n').slice(0, 4000), color: FARM_SOIL_COLOR, footer: { text: '好好珍惜你的作物哦' } };
  return { embeds: [embed], components };
}



/** 钻石锄头一键沤肥的二次确认界面（Discord）。 */
export async function buildDiamondCompostConfirmView(env: Env, guildId: string, userId: string): Promise<{ embeds: any[]; components: any[] }> {
  const preview = await getFarmDiamondHoeCompostPreview(env, guildId, userId);
  const backBtn = { type: 2, style: 2, label: '返回农场', custom_id: 'farm_refresh' };
  if (!preview.ok) {
    return {
      embeds: [{ title: '一键沤肥 · 钻石锄头', description: preview.message, color: FARM_SOIL_COLOR }],
      components: [{ type: 1, components: [backBtn] }],
    };
  }
  const slots = preview.slots || [];
  if (!slots.length) {
    return {
      embeds: [{ title: '一键沤肥 · 钻石锄头', description: '当前没有可一键沤肥的作物：\n需要处于花期或结果期的普通作物（已有沤肥增益的普通单格不可用），或四格完整同种的普通巨大化整组（金巨大化/极巨化不可用）。', color: FARM_SOIL_COLOR }],
      components: [{ type: 1, components: [backBtn] }],
    };
  }
  const lines = [
    '钻石锄头：拥有后可一键把符合条件的自有作物翻地沤肥；使用前需要二次确认，钻石锄头不消耗。',
    '',
    `本次将一键沤肥：**${slots.length} 块地**（${slots.map((s) => `${s + 1}号地`).join('、')}）。`,
    '符合条件：正在花期或结果期的普通作物（已有沤肥增益的普通单格除外），或四格完整同种的普通巨大化整组（已有沤肥增益也可再次沤肥并覆盖）。',
    `沤肥倍率：与金锄头一致，下一棵作物产量 **${preview.multiplierText || getFarmCompostMultiplierText(preview.bonusPct || 0)}**（+${preview.bonusPct || 0}%）。`,
    '确认后将清空上述地块的当前作物并生成沤肥增益，不可撤销；钻石锄头本身不会被消耗。',
  ];
  const confirmBtn: any = { type: 2, style: 3, label: `确认一键沤肥（${slots.length}块）`.slice(0, 80), custom_id: 'farm_diamond_compost_confirm', emoji: { id: FARM_DIAMOND_HOE_EMOJI.diamondHoe.id, name: FARM_DIAMOND_HOE_EMOJI.diamondHoe.name } };
  return {
    embeds: [{ title: '一键沤肥 · 确认使用钻石锄头', description: lines.join('\n').slice(0, 4000), color: FARM_SOIL_COLOR }],
    components: [{ type: 1, components: [{ type: 2, style: 2, label: '取消', custom_id: 'farm_refresh' }, confirmBtn] }],
  };
}


/** 种子袋：选择要一键播种的种子类型（仅显示已启用作物且背包中数量 > 0 的种子）。 */
export async function buildFarmSeedBagMenu(env: Env, guildId: string, userId: string): Promise<{ embeds: any[]; components: any[] }> {
  const [crops, seedRows] = await Promise.all([
    listFarmCrops(env.DB, guildId).catch(() => [] as FarmCrop[]),
    listFarmSeeds(env.DB, guildId, userId).catch(() => [] as Array<{ crop_id: number; quantity: number }>),
  ]);
  const cropMap = new Map<number, FarmCrop>();
  for (const c of crops) if (Number(c.enabled) === 1) cropMap.set(Number(c.id), c);
  const owned = seedRows
    .map((r) => ({ crop: cropMap.get(Number(r.crop_id)), quantity: Number(r.quantity) || 0 }))
    .filter((x): x is { crop: FarmCrop; quantity: number } => !!x.crop && x.quantity > 0);
  const lines = [
    '选择要播撒的种子：将依次种在全部空地上，每块空地消耗 1 粒对应种子，直到空地或种子用尽。',
    '种子袋永久持有、不消耗；该操作不会动已有作物或待清理的地块。',
  ];
  if (!owned.length) lines.push('', '你当前没有可一键播种的种子（仅列出已启用作物且数量大于 0 的种子），请先到 /供销社 购买。');
  const embed = { title: '一键播种 · 选择种子类型', description: lines.join('\n').slice(0, 4000), color: FARM_SOIL_COLOR };
  const components: any[] = [];
  // 4 个按钮一行，最多 4 行种子 + 1 行返回 = Discord 组件上限 5 行
  const list = owned.slice(0, 16);
  for (let i = 0; i < list.length; i += 4) {
    components.push({
      type: 1,
      components: list.slice(i, i + 4).map((x) => {
        const btn: any = { type: 2, style: 2, label: `一键播种：${x.crop.name}（${x.quantity}粒）`.slice(0, 80), custom_id: `farm_seedbag_all:${x.crop.id}` };
        const emoji = parseFarmCustomEmoji(x.crop.emoji || '');
        if (emoji) btn.emoji = emoji;
        return btn;
      }),
    });
  }
  components.push({ type: 1, components: [{ type: 2, style: 2, label: '返回农场', custom_id: 'farm_refresh' }] });
  return { embeds: [embed], components };
}

/** 屎盆子：选择要一键施用的肥料（仅显示背包中数量 > 0 的肥料商品）。 */
export async function buildFarmBasinMenu(env: Env, guildId: string, userId: string): Promise<{ embeds: any[]; components: any[] }> {
  await ensureDailyRedFertilizerGrant(env, guildId, userId).catch(() => null);
  const [owner, owned] = await Promise.all([
    getFarmPlayer(env.DB, guildId, userId).catch(() => null),
    listOwnedFertilizers(env, guildId, userId).catch(() => [] as OwnedFarmFertilizer[]),
  ]);
  const fertTech = (await getFarmTechTreeEffectTotals(env.DB, guildId, userId))?.byCrop.fertilizer;
  const land = getFarmLand(owner?.land || '') || FARM_LANDS[0];
  const lines = [
    '选择要批量施用的肥料：将依次给每块可施肥的自有作物使用 1 份所选肥料，肥料不足时自动停止。',
    '仍遵守每阶段仅能使用一次任意肥料、结果期不可用、巨大化作物只能采收的规则；极巨化配方中心格只接受其下一步所需肥料。',
    '屎盆子永久持有、不消耗；只有实际成功施肥的地块才会消耗 1 份对应肥料。',
  ];
  if (!owned.length) lines.push('', '你当前没有可用肥料，请先到 /供销社 购买。');
  else {
    lines.push('');
    owned.forEach((it) => {
      const effYield = Number(it.yield_pct) < 0 ? Number(it.yield_pct) : Number(it.yield_pct) + (fertTech?.fertilizerYieldPct || 0);
      lines.push(`- ${it.emoji ? it.emoji + ' ' : ''}${it.name}（持有 ×${it.quantity}）— ${fertEffectText(getFarmFertilizerGrowthMinutes(land, it.growth_minutes + (fertTech?.fertilizerGrowthMinutes || 0)), effYield)}`);
    });
    if (land.fertilizerGrowthMultiplier !== 1) lines.push(`当前土地：${land.name} · 肥料加速生长效果为 ${land.fertilizerGrowthMultiplier === 0.25 ? '1/4' : `${land.fertilizerGrowthMultiplier} 倍`}，产量提升不变。`);
  }
  const embed = { title: '一键施肥 · 选择肥料类型', description: lines.join('\n').slice(0, 4000), color: FARM_SOIL_COLOR };
  const components: any[] = [];
  // 4 个按钮一行，最多 4 行肥料 + 1 行返回 = Discord 组件上限 5 行
  const list = owned.slice(0, 16);
  for (let i = 0; i < list.length; i += 4) {
    components.push({
      type: 1,
      components: list.slice(i, i + 4).map((it) => {
        const btn: any = { type: 2, style: 2, label: `施肥全部：${it.name}（×${it.quantity}）`.slice(0, 80), custom_id: `farm_basin_all:${it.item_id}` };
        const emoji = parseFarmCustomEmoji(it.emoji || '');
        if (emoji) btn.emoji = emoji;
        return btn;
      }),
    });
  }
  components.push({ type: 1, components: [{ type: 2, style: 2, label: '返回农场', custom_id: 'farm_refresh' }] });
  return { embeds: [embed], components };
}


/** 植物详情里点“使用肥料”打开的肥料选择界面 */
export async function buildFarmFertilizerMenu(env: Env, guildId: string, userId: string, slot: number, land: FarmLandDef): Promise<{ embeds: any[]; components: any[] } | null> {
  await ensureFarmWeather(env, guildId);
  await ensureDailyRedFertilizerGrant(env, guildId, userId).catch(() => null);
  const now = Date.now();
  await processFarmGiantCandidates(env, guildId, userId, land, now);
  const plot = await getFarmPlot(env.DB, guildId, userId, slot);
  if (!plot) return null;
  if (Number(plot.giant_id) > 0) return null;
  if (Number(plot.weather_destroyed) === 1) return null;
  const crop = await getFarmCrop(env.DB, guildId, plot.crop_id);
  if (!crop) return null;
  if (Number(plot.dry_withered) === 1) return null;
  const g = getFarmGrowthForPlot(crop, plot, now, land);
  const fertPct = Math.trunc(Number(plot.fert_yield_pct) || 0);
  const mask = Math.max(0, Math.trunc(Number(plot.fert_mask) || 0));
  const fertLimit = getFarmFertilizableStageLimit(crop);
  const used = g.stageIndex < fertLimit && !!(mask & (1 << g.stageIndex));
  const gmaxNextId = await getFarmGigantamaxNextFertilizer(env, guildId, userId, slot);
  const allOwned = await listOwnedFertilizers(env, guildId, userId).catch(() => [] as OwnedFarmFertilizer[]);
  const owned = gmaxNextId != null ? allOwned.filter((it) => Number(it.item_id) === gmaxNextId) : allOwned;
  const fertTech = (await getFarmTechTreeEffectTotals(env.DB, guildId, userId))?.byCrop.fertilizer;
  const lines: string[] = [
    `第 ${slot + 1} 号地 · ${crop.name} · ${FARM_STAGE_LABEL[g.stage]}`,
    `当前肥料累计产量加成：${fertPct > 0 ? '+' : ''}${fertPct}%`,
    ...(gmaxNextId != null ? [] : ['每个生长阶段仅可使用一次任意肥料（结果期不可用）。']),
  ];
  const canUse = gmaxNextId != null || (g.stageIndex < fertLimit && !used);
  if (gmaxNextId != null) {
    const nextName = gmaxNextId === 28 ? '普通肥料' : gmaxNextId === 29 ? '高级肥料' : '金坷垃';
    lines.push(`极巨化配方专用通道：九格同种、全部结果、全部金档满额沤肥（金锄头或钻石锄头金档）。中心须按普通肥料→高级肥料→金坷垃各一次，当前下一步只能使用「${nextName}」。`);
    if (!owned.length) lines.push(`背包里没有「${nextName}」，请先到 /供销社 购买；本配方不消耗其他阶段次数，也不会接受其他肥料。`);
  } else if (g.stageIndex >= fertLimit) lines.push('当前已到结果期或枯萎期，不能使用肥料。');
  else if (used) lines.push('本阶段已经使用过肥料了，进入下一阶段后才能再次使用。');
  else if (!owned.length) lines.push('背包里没有可用的肥料，请到 /供销社 购买。');
    else {
      lines.push('');
      if (land.fertilizerGrowthMultiplier !== 1) lines.push(`当前土地：${land.name} · 肥料加速生长效果为${land.fertilizerGrowthMultiplier === 0.25 ? '1/4' : ` ${land.fertilizerGrowthMultiplier} 倍`}，产量提升不变。`);
      lines.push('选择要使用的肥料：');
      owned.forEach((it, i) => {
      const effYield = Number(it.yield_pct) < 0 ? Number(it.yield_pct) : Number(it.yield_pct) + (fertTech?.fertilizerYieldPct || 0);
      lines.push(`${i + 1}. ${it.emoji ? it.emoji + ' ' : ''}${it.name}（持有 ×${it.quantity}）— ${fertEffectText(getFarmFertilizerGrowthMinutes(land, it.growth_minutes + (fertTech?.fertilizerGrowthMinutes || 0)), effYield)}`);
      });
  }
  const embed = { title: gmaxNextId != null ? '使用肥料 · 极巨化配方' : '使用肥料', description: lines.join('\n').slice(0, 4000), color: gmaxNextId != null ? 0xb73a5c : FARM_SOIL_COLOR, footer: { text: gmaxNextId != null ? '极巨化配方专用通道：仅中心格按普通→高级→金坷垃顺序使用' : '每个生长阶段仅可使用一次任意肥料' } };
  const components: any[] = [];
  if (canUse && owned.length) {
    const list = owned.slice(0, 20);
    for (let i = 0; i < list.length; i += 4) {
      components.push({
        type: 1,
        components: list.slice(i, i + 4).map((it) => {
          const btn: any = { type: 2, style: 2, label: `施肥：${it.name}`.slice(0, 80), custom_id: `farm_fert:${slot}:${it.item_id}` };
          const em = parseFarmCustomEmoji(it.emoji || '');
          if (em) btn.emoji = em;
          return btn;
        }),
      });
    }
  }
  components.push({ type: 1, components: [{ type: 2, style: 2, label: '返回植物', custom_id: `farm_plot:${slot}` }] });
  return { embeds: [embed], components };
}


/** 巨大化作物详情（任意一格点击都进入同一株巨大化作物的详情） */
export async function buildFarmGiantPlantView(
  env: Env,
  guildId: string,
  userId: string,
  slot: number,
  land: FarmLandDef,
  plot: FarmPlot,
  crop: FarmCrop
): Promise<{ embeds: any[]; components: any[] } | null> {
  const offlineActive = await isFarmerOffline(env.DB, guildId, userId);
  const giant = await getFarmGiantById(env.DB, guildId, userId, Number(plot.giant_id));
  if (!giant) return null;
  const gigantamax = Number(giant.is_gigantamax) === 1;
  const gold = !gigantamax && Number(giant.is_gold) === 1;
  const slotsRes = await env.DB
    .prepare('SELECT slot FROM farm_plots WHERE guild_id = ? AND user_id = ? AND giant_id = ? ORDER BY slot ASC')
    .bind(guildId, userId, plot.giant_id)
    .all<{ slot: number }>()
    .catch(() => ({ results: [] as Array<{ slot: number }> }));
  const slots = (slotsRes.results ?? []).map((r) => Number(r.slot));
  const baseAmount = Math.max(1, Math.trunc(Number(giant.base_amount) || 0));
  const multiplier = Number(giant.reward_multiplier) > 0 ? Number(giant.reward_multiplier) : (gigantamax ? FARM_GIGANTAMAX_MULTIPLIER : FARM_GIANT_MULTIPLIER);
  const totalAmount = giantFruitReward(baseAmount, multiplier, plot.tech_tree_yield_pct);
  const giantPropId = Number(giant.mutation_prop_id) || 0;
  const giantPropQuantity = Math.max(0, Math.trunc(Number(giant.mutation_quantity) || 0));
  const giantMutated = giantPropId > 0 && giantPropQuantity > 0;
  const giantPropMeta = giantMutated ? await getPropById(env.DB, guildId, giantPropId).catch(() => null) : null;
  const giantPropName = giantPropMeta?.name || '变异道具';
  const giantPropConfig = !offlineActive && !gold && !gigantamax && !giantMutated
    ? await getFarmPropCropConfig(env.DB, guildId, Number(crop.id)).catch(() => null)
    : null;
  const giantHerbicideEligible = !!giantPropConfig && giantPropConfig.trigger_type === 'tool' && giantPropConfig.trigger_value === 'herbicide';
  const giantKoujiaoEligible = !!giantPropConfig && Number(giantPropConfig.prop_id) > 0;
  let giantHerbPropName = '变异道具';
  let giantHasHerbicide = false;
  if (giantHerbicideEligible) {
    const meta = await getPropById(env.DB, guildId, Number(giantPropConfig!.prop_id)).catch(() => null);
    giantHerbPropName = meta?.name || '变异道具';
    giantHasHerbicide = await hasFarmToolKind(env, guildId, userId, 'HERBICIDE_SPRAY').catch(() => false);
  }
  let giantKoujiaoPropName = '变异道具';
  let giantHasKoujiao = false;
  let giantKoujiaoQuantity = 0;
  if (giantKoujiaoEligible) {
    const meta = await getPropById(env.DB, guildId, Number(giantPropConfig!.prop_id)).catch(() => null);
    giantKoujiaoPropName = meta?.name || '变异道具';
    giantHasKoujiao = await hasFarmToolKind(env, guildId, userId, FARM_KOUJIAO_SAKE_TOOL_KIND).catch(() => false);
    giantKoujiaoQuantity = getFarmKoujiaoMutationQuantity(totalAmount);
  }
  const fruitEmoji = getFarmFruitEmoji(crop);
  const lines = [
    `当前状态：${gigantamax ? '极巨化作物' : gold ? '金巨大化作物' : '巨大化作物'} · 可采收`,
    `占据地块：${slots.length ? slots.map((s) => `${s + 1}号地`).join('、') : '四格'}`,
    `${gigantamax ? '极巨化中心' : '触发巨大化的地块'}：${Number(giant.trigger_slot) + 1}号地`,
    `预计采收：${fruitEmoji ? fruitEmoji + ' ' : ''}×${totalAmount}（${gigantamax ? '中心最终预估产量' : '触发格最终产量'} ${baseAmount} ×${multiplier}）`,
    ...(giantMutated ? [`道具化变异：整组预计获得 道具「${giantPropName}」×${giantPropQuantity}（数量已按变异瞬间整组采收产量锁定）`] : []),
    ...(giantHerbicideEligible ? [giantHasHerbicide
      ? `使用除草剂变异 · 消耗1个除草剂，100%变异，预计获得 道具「${giantHerbPropName}」×${totalAmount}`
      : '使用除草剂变异（除草剂不足：需要1个，可在供销社购买）'] : []),
    ...(giantKoujiaoEligible ? [giantHasKoujiao
      ? `使用玖弦口嚼酒 · 消耗1个，直接道具化并使当刻产量+50%，预计获得 道具「${giantKoujiaoPropName}」×${giantKoujiaoQuantity}`
      : '使用玖弦口嚼酒（玖弦口嚼酒不足：需要1个，由酿酒桶产出）'] : []),
    `是否埋雷：${Number(plot.potato_mine) === 1 ? '是' : '否'}`,
    ...(gigantamax ? ['极巨化作物受到保护：访客即使持有金独轮车也无法偷取，只能由东道主采收。', `额外收藏奖励：采收后获得「${getGigantamaxDefByCropName(crop.name)?.statueName || '极巨化作物雕像'}」×1（进入独立极巨化雕像仓库，不消耗，可在 /我的农场 配置展示）。`] : gold ? ['金巨大化作物受到保护：访客即使持有金独轮车也无法偷取。', `额外收藏奖励：采收后获得「${getGoldenExhibitByCropName(crop.name)?.statueName || '金巨大化作物雕像'}」×1（直接进入雕像仓库，可在 /我的农场 配置展示）。`] : []),
    `${gigantamax ? '九格' : '四格'}已合并为同一株：在任意一格点击采收，都会一次清空这${gigantamax ? '九' : '四'}格，只发放一份 ×${multiplier} 收成；不返还种子。`,
  ];
  if (offlineActive) lines.push('离线模式：已开启 · 作物已冻结，暂时不能采收；关闭离线模式后恢复。');
  const embed = {
    title: `${slot + 1}号地 · ${crop.name}(${gigantamax ? '极巨化' : gold ? '金巨大化' : '巨大化'})`,
    description: lines.join('\n').slice(0, 4000),
    color: gigantamax ? 0xb73a5c : gold ? 0xd6a63c : FARM_SOIL_COLOR,
    footer: { text: gigantamax ? '极巨化作物 · 传世收藏' : gold ? '金巨大化作物 · 荣耀收藏' : '好好珍惜你的巨大化作物哦' },
  };
  const harvestBtn: any = { type: 2, style: 3, label: `采收 ${crop.name}(${gigantamax ? '极巨化' : gold ? '金巨大化' : '巨大化'})`.slice(0, 80), custom_id: `farm_action:${slot}:harvest` };
  const feObj = getFarmFruitEmojiObject(crop);
  if (feObj) harvestBtn.emoji = feObj;
  const giantHerbBtn: any = giantHerbicideEligible ? { type: 2, style: 2, label: '使用除草剂变异'.slice(0, 80), custom_id: `farm_action:${slot}:mutation_herbicide`, ...(giantHasHerbicide ? {} : { disabled: true }) } : null;
  const giantKoujiaoBtn: any = giantKoujiaoEligible ? { type: 2, style: 2, label: '使用玖弦口嚼酒'.slice(0, 80), custom_id: `farm_action:${slot}:mutation_koujiao`, ...(giantHasKoujiao ? {} : { disabled: true }) } : null;
  const components = [
    { type: 1, components: [...(offlineActive ? [] : [harvestBtn]), ...(giantHerbBtn ? [giantHerbBtn] : []), ...(giantKoujiaoBtn ? [giantKoujiaoBtn] : []), { type: 2, style: 2, label: '返回农场', custom_id: 'farm_refresh' }] },
  ];
  return { embeds: [embed], components };
}
