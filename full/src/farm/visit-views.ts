/** FS农场拜访 · 拜访 Discord 视图。 */
import { parseFarmPlotLandSnapshot } from '../farm-config';
import { isTestMode } from '../auth';
import { buildGoldenExhibitEmbed } from '../farm-exhibit';
import { effectiveFarmNow, getFarmOfflineStatus, isFarmerOffline } from '../farm-offline';
import { Env } from '../types';
import { FarmCrop, getFarmCrop, listFarmCrops } from './crops';
import { FARM_SOIL_COLOR, getFarmFertilizerGrowthMinutes } from './foundation';
import { getFarmGiantById, listFarmGiants, processFarmGiantCandidates } from './giants';
import { FARM_SLOT_COUNT, FARM_STAGE_LABEL, FarmPlot, getFarmEffectiveWeedCount, getFarmGrowthForPlot, getFarmPlotEffectiveWeedMask, getFarmPlotGrowthArgs, getFarmPlotLandForCrop, getFarmStageEmoji } from './growth';
import { FarmPotatoMineTrap, getFarmPotatoMineTrapForSlot, listFarmPotatoMineTraps } from './mines';
import { getFarmPlot, listFarmPlots } from './plot-repository';
import { listOwnedFarmToolKinds } from './tool-ownership';
import { listOwnedFertilizers } from './tool-inventory';
import { FARM_VISIT_GIANT_STEAL_COST, FARM_VISIT_HELP_INTERACTIONS, FARM_VISIT_STEAL_INTERACTIONS, getFarmVisitHelpRemaining, getFarmVisitQuotaMax, getFarmVisitStealRemaining, getFarmVisitTheftPenaltyPct, hasGoldenWheelbarrow } from './visit-core';
import { loadVisitContext, refreshVisitHost, visitPlotButtonLabel } from './visit-session';
import { buildFarmWeatherDetailLine, ensureFarmWeather, getFarmWeatherDef } from './weather';
import { farmStealTicketNeedText, getFarmStealTicketState } from './steal-tickets';
import { getFarmTechTreeEffectTotals } from './tech-effects';
import { getFarmLandTechEffects } from './land-tech';
import { getFarmFertilizableStageLimit, isFarmStealableStage } from './ornamental';
/** 拜访土地总览 */
export async function buildFarmVisitView(env: Env, guildId: string, visitId: number): Promise<{ embeds: any[]; components: any[] } | null> {
  const ctx = await loadVisitContext(env, guildId, visitId);
  if (!ctx) return null;
  const offlineStatus = await getFarmOfflineStatus(env.DB, guildId, ctx.visit.owner_id);
  const now = effectiveFarmNow(offlineStatus, Date.now());
  const weatherInfo = await ensureFarmWeather(env, guildId);
  const weatherDef = weatherInfo?.weather || getFarmWeatherDef('cloudy');
  const [crops, plots, visitorToolKinds] = await Promise.all([
    listFarmCrops(env.DB, guildId).catch(() => [] as FarmCrop[]),
    listFarmPlots(env.DB, guildId, ctx.visit.owner_id).catch(() => [] as FarmPlot[]),
    listOwnedFarmToolKinds(env, guildId, String(ctx.visit.visitor_id)).catch(() => new Set<string>()),
  ]);
  // processFarmGiantCandidates 内部同时结算干涸/枯死并检测巨大化
  await processFarmGiantCandidates(env, guildId, ctx.visit.owner_id, ctx.land, now, crops, plots);
  const goldGiantIds = new Set<number>();
  const gigantamaxIds = new Set<number>();
  for (const g of await listFarmGiants(env.DB, guildId, ctx.visit.owner_id)) {
    if (Number(g.is_gold) === 1) goldGiantIds.add(Number(g.id));
    if (Number(g.is_gigantamax) === 1) gigantamaxIds.add(Number(g.id));
  }
  const cropMap = new Map<number, FarmCrop>();
  for (const c of crops) cropMap.set(Number(c.id), c);
  const plotMap = new Map<number, FarmPlot>();
  for (const p of plots) plotMap.set(Number(p.slot), p);
  const mineTraps = listFarmPotatoMineTraps(plots, crops);
  const mineTrapBySlot = new Map<number, FarmPotatoMineTrap>();
  for (const trap of mineTraps) for (const s of trap.blockSlots) mineTrapBySlot.set(Number(s), trap);

  const helpRemaining = getFarmVisitHelpRemaining(ctx.visit);
  const stealRemaining = getFarmVisitStealRemaining(ctx.visit);
  const revenge = Number(ctx.visit.is_revenge) === 1;
  const superSteal = Number(ctx.visit.used_super_steal) === 1;
  const { helpMax, stealMax } = getFarmVisitQuotaMax(ctx.visit);
  const usedStealTicket = Number(ctx.visit.used_steal_ticket) === 1 || stealRemaining > 0;
  const visitorLandTech = await getFarmLandTechEffects(env.DB, guildId, String(ctx.visit.visitor_id));
  const lines: string[] = [
    buildFarmWeatherDetailLine({ weather: weatherDef, nextWeather: weatherInfo?.nextWeather || getFarmWeatherDef('cloudy'), nextSwitchAt: Number(weatherInfo?.nextSwitchAt ?? now), rotationMinutes: Number(weatherInfo?.rotationMinutes ?? 60) }, visitorToolKinds.has('RADIO'), Math.random, visitorLandTech.radioErrorReductionPct),
    `东道主：<@${ctx.visit.owner_id}> · 土地：${ctx.land.name}（${ctx.land.effectText}）`,
    revenge
      ? `复仇拜访（无冷却）：**仅可偷菜，偷菜额度 ${stealRemaining}/${stealMax}**（普通偷取消耗 1 次，巨大化偷取消耗 ${FARM_VISIT_GIANT_STEAL_COST} 次）`
      : usedStealTicket
        ? `${superSteal ? '超级偷窃' : '本次拜访'}剩余额度：**照料 ${helpRemaining}/${helpMax} · 偷菜 ${stealRemaining}/${stealMax}**（浇水 / 除草 / 施肥消耗 1 次照料额度；普通偷取消耗 1 次偷菜额度，巨大化偷取消耗 ${FARM_VISIT_GIANT_STEAL_COST} 次）`
        : `本次拜访剩余额度：**照料 ${helpRemaining}/${helpMax} · 偷菜 0/${stealMax}（本次未使用偷菜券，无偷菜次数）**（仅可浇水 / 除草 / 施肥，消耗 1 次照料额度；用偷菜券可发起有偷菜次数的拜访）`,
  ];
  const ticketState = await getFarmStealTicketState(env.DB, guildId, String(ctx.visit.visitor_id)).catch(() => null);
  if (ticketState) lines.push(`你的偷菜券：${farmStealTicketNeedText(ticketState)}`);
  if (offlineStatus.active) lines.push('东道主当前开启了离线模式：作物暂停生长、天气对田地失效，只能查看，暂时无法进行任何访客互动或偷菜。');
  const slotTexts: string[] = [];
  for (let slot = 0; slot < FARM_SLOT_COUNT; slot++) {
    const p = plotMap.get(slot);
    let text = `${slot + 1}号地：`;
    const mineTrap = mineTrapBySlot.get(slot);
    if (mineTrap) text += `${mineTrap.cropName}(巨大化)`;
    else if (!p) text += '空';
    else {
      const c = cropMap.get(Number(p.crop_id));
      if (!c) text += '未知作物';
      else if (Number(p.giant_id) > 0) text += `${c.name}(${gigantamaxIds.has(Number(p.giant_id)) ? '极巨化' : goldGiantIds.has(Number(p.giant_id)) ? '金巨大化' : '巨大化'})`;
      else if (String(p.stolen_by || '').trim()) text += `${c.name}（被<@${String(p.stolen_by).trim()}>偷走了）`;
      else if (Number(p.weather_destroyed) === 1) text += `${c.name} 被暴雨摧毁`;
      else if (Number(p.dry_withered) === 1) text += `${c.name} 因干涸枯死`;
      else {
        const g = getFarmGrowthForPlot(c, p, now, ctx.land);
        const em = getFarmStageEmoji(c, g.stage);
        text += `${em ? em + ' ' : ''}${c.name} · ${FARM_STAGE_LABEL[g.stage]}${g.dry ? ' · 干涸' : ''}`;
      }
    }
    slotTexts.push(text);
  }
  for (let i = 0; i < slotTexts.length; i += 2) lines.push(slotTexts[i + 1] ? `${slotTexts[i]} ${slotTexts[i + 1]}` : slotTexts[i]);

  const components: any[] = [];
  for (let r = 0; r < 3; r++) {
    const row: any[] = [];
    for (let ci = 0; ci < 4; ci++) {
      const slot = r * 4 + ci;
      const p = plotMap.get(slot);
      const c = p ? cropMap.get(Number(p.crop_id)) : undefined;
      const mineTrap = mineTrapBySlot.get(slot);
      const label = mineTrap ? `${slot + 1}号地 · ${mineTrap.cropName}(巨大化)` : visitPlotButtonLabel(slot, p, c, ctx.land, now, goldGiantIds, gigantamaxIds);
      let style = mineTrap || (p && c && Number(p.weather_destroyed) !== 1 && Number(p.dry_withered) !== 1) ? 3 : 2;
      row.push({ type: 2, style, label, custom_id: `visitfarm_plot:${ctx.visit.id}:${slot}` });
    }
    components.push({ type: 1, components: row });
  }
  components.push({ type: 1, components: [
    { type: 2, style: 2, label: '刷新土地', custom_id: `visitfarm_view:${ctx.visit.id}` },
    { type: 2, style: 2, label: '离开', custom_id: `visitfarm_leave:${ctx.visit.id}` },
  ] });
  const origin = String(env.ORIGIN ?? 'https://fs.achenyan.xyz').replace(/\/$/, '');
  const embed = {
    title: '拜访土地',
    description: lines.join('\n').slice(0, 4000),
    color: FARM_SOIL_COLOR,
    image: { url: `${origin}/api/farm/image?u=${encodeURIComponent(ctx.visit.owner_id)}&v=${now}` },
  footer: { text: `普通拜访照料 ${FARM_VISIT_HELP_INTERACTIONS} 次 · 使用偷菜券有 ${FARM_VISIT_STEAL_INTERACTIONS} 次偷菜额度（巨大化耗 ${FARM_VISIT_GIANT_STEAL_COST} 次）· 超级偷窃为 0 次照料 + 16 次偷菜 · 施肥会消耗你自己的 1 个肥料` },
  };
  const exhibit = await buildGoldenExhibitEmbed(env, guildId, ctx.visit.owner_id, ctx.land.key, '东道主的展品').catch(() => null);
  return { embeds: exhibit ? [exhibit, embed] : [embed], components };
}

/** 拜访时点击某一株作物：只显示可帮忙的操作（浇水/除草/施肥），不显示采收/翻地沤肥等东道主专属操作 */
export async function buildFarmVisitPlantView(env: Env, guildId: string, visitId: number, slot: number): Promise<{ embeds: any[]; components: any[] } | null> {
  const ctx = await loadVisitContext(env, guildId, visitId);
  if (!ctx) return null;
  if (await isFarmerOffline(env.DB, guildId, ctx.visit.owner_id)) {
    return { embeds: [{ title: `${slot + 1}号地 · 离线模式`, description: `东道主：<@${ctx.visit.owner_id}>\n东道主开启了离线模式，作物已暂停生长，只能查看，暂时无法进行任何访客互动。`, color: FARM_SOIL_COLOR }], components: [{ type: 1, components: [{ type: 2, style: 2, label: '返回土地', custom_id: `visitfarm_view:${ctx.visit.id}` }] }] };
  }
  const now = Date.now();
  await refreshVisitHost(env, guildId, ctx, now);
  const { helpMax, stealMax } = getFarmVisitQuotaMax(ctx.visit);
  const helpRemaining = getFarmVisitHelpRemaining(ctx.visit);
  const stealRemaining = getFarmVisitStealRemaining(ctx.visit);
  const revenge = Number(ctx.visit.is_revenge) === 1;
  const usedStealTicket = Number(ctx.visit.used_steal_ticket) === 1 || stealRemaining > 0;
  const quotaLine = revenge
    ? `复仇拜访（无冷却）：仅可偷菜，偷菜额度：**${stealRemaining}/${stealMax}**（普通偷取耗 1，巨大化偷取耗 ${FARM_VISIT_GIANT_STEAL_COST}）`
    : usedStealTicket
      ? `本次拜访剩余额度：**照料 ${helpRemaining}/${helpMax} · 偷菜 ${stealRemaining}/${stealMax}**（普通偷取耗 1，巨大化偷取耗 ${FARM_VISIT_GIANT_STEAL_COST}）`
      : `本次拜访剩余额度：**照料 ${helpRemaining}/${helpMax} · 偷菜 0/${stealMax}（本次未使用偷菜券，无偷菜次数）**（仅可浇水 / 除草 / 施肥）`;
  const theftPenaltyPct = getFarmVisitTheftPenaltyPct(ctx.visit);
  const backBtn = { type: 2, style: 2, label: '返回土地', custom_id: `visitfarm_view:${ctx.visit.id}` };
  const [hostPlots, hostCrops] = await Promise.all([
    listFarmPlots(env.DB, guildId, ctx.visit.owner_id).catch(() => [] as FarmPlot[]),
    listFarmCrops(env.DB, guildId).catch(() => [] as FarmCrop[]),
  ]);
  const trap = getFarmPotatoMineTrapForSlot(hostPlots, hostCrops, slot);
  if (trap) {
    const lines: string[] = [
      `东道主：<@${ctx.visit.owner_id}>`,
      quotaLine,
      `当前状态：${trap.cropName}(巨大化) · 结果期`,
    ];
    const actionButtons: any[] = [];
    if (stealRemaining <= 0) {
      lines.push(usedStealTicket ? `本次拜访的偷菜额度已用完，无法偷取巨大化作物。` : `本次未使用偷菜券，无偷菜次数，无法偷取巨大化作物。`);
    } else {
      const visitorKinds = await listOwnedFarmToolKinds(env, guildId, ctx.visit.visitor_id).catch(() => new Set<string>());
      const hasWheel = visitorKinds.has('WHEELBARROW') || visitorKinds.has('GOLDEN_WHEELBARROW');
      if (hasWheel) {
        lines.push('这是一颗可采摘的巨大化果实：可以尝试偷取，偷取操作会消耗 1 次偷菜额度。');
        actionButtons.push({ type: 2, style: 3, label: '偷取巨大化果实', custom_id: `visitfarm_steal:${ctx.visit.id}:${trap.repSlot}` });
      } else {
        lines.push('偷菜需要独轮手推车或金独轮车（可在 /供销社 农具类别购买，持有即可，不消耗）。');
      }
    }
    const components: any[] = [];
    if (actionButtons.length) components.push({ type: 1, components: actionButtons });
    components.push({ type: 1, components: [backBtn] });
    return {
      embeds: [{ title: `${slot + 1}号地 · ${trap.cropName}(巨大化)`, description: lines.join('\n').slice(0, 4000), color: FARM_SOIL_COLOR, footer: { text: '好好珍惜你的作物哦' } }],
      components,
    };
  }
  const plot = hostPlots.find((p) => Number(p.slot) === Number(slot));
  if (!plot) {
    return { embeds: [{ title: `${slot + 1}号地 · 空地`, description: `东道主：<@${ctx.visit.owner_id}>\n这块地现在是空的，还没有种植作物。\n${quotaLine}`, color: FARM_SOIL_COLOR }], components: [{ type: 1, components: [backBtn] }] };
  }
  const crop = hostCrops.find((c) => Number(c.id) === Number(plot.crop_id)) || null;
  if (!crop) {
    return { embeds: [{ title: `${slot + 1}号地`, description: '这个作物的配置已被删除。', color: FARM_SOIL_COLOR }], components: [{ type: 1, components: [backBtn] }] };
  }
  const lines: string[] = [`东道主：<@${ctx.visit.owner_id}>`, quotaLine];
  const actionButtons: any[] = [];

  if (Number(plot.giant_id) > 0) {
    const giantInfo = await getFarmGiantById(env.DB, guildId, ctx.visit.owner_id, Number(plot.giant_id));
    if (Number(giantInfo?.is_gigantamax) === 1) {
      lines.push(`当前状态：${crop.name}(极巨化) · 结果期`);
      lines.push('极巨化作物受到保护：访客即使持有金独轮车也无法偷取，只能由东道主采收。');
    } else if (Number(giantInfo?.is_gold) === 1) {
      lines.push(`当前状态：${crop.name}(金巨大化) · 结果期`);
      lines.push('金巨大化作物受到保护：访客无法偷取，只能由东道主采收。');
    } else if (stealRemaining <= 0) {
      lines.push(usedStealTicket ? `本次拜访的偷菜额度已用完，无法偷取巨大化作物。` : `本次未使用偷菜券，无偷菜次数，无法偷取巨大化作物。`);
    } else if (stealRemaining < FARM_VISIT_GIANT_STEAL_COST) {
      lines.push(`偷取巨大化作物需要消耗 ${FARM_VISIT_GIANT_STEAL_COST} 次偷菜额度，本次剩余 ${stealRemaining}/${stealMax}，额度不足。`);
    } else if (await hasGoldenWheelbarrow(env, guildId, ctx.visit.visitor_id)) {
      lines.push(`金独轮车偷取巨大化：偷取后巨大化消失，变为四株花期的对应小作物；四格清空为基础状态，不额外减产。本次偷取消耗 ${FARM_VISIT_GIANT_STEAL_COST} 次偷菜额度。`);
      actionButtons.push({ type: 2, style: 3, label: '用金独轮车偷巨大化', custom_id: `visitfarm_steal:${ctx.visit.id}:${slot}` });
    } else {
      lines.push('巨大化作物只能由东道主采收；访客持有金独轮车时可以偷取，偷后变为四株花期的对应小作物。');
    }
  } else if (String(plot.stolen_by || '').trim()) {
    lines.push(`当前状态：${crop.name}（被<@${String(plot.stolen_by).trim()}>偷走了）`);
    lines.push('这株作物已经被偷光，需要东道主点击地块清理后重新种植。');
  } else if (Number(plot.weather_destroyed) === 1) {
    lines.push(`当前状态：${crop.name} 被暴雨摧毁`);
    lines.push('被摧毁的植物无法互动，需要东道主清理后重新种植。');
  } else if (Number(plot.dry_withered) === 1) {
    lines.push(`当前状态：${crop.name} 因持续干涸枯死`);
    lines.push('已经枯死的植物无法互动，需要东道主清理后重新种植。');
  } else {
    const waterTimes = getFarmPlotGrowthArgs(plot, ctx.land).opts.waterTimes;
    const plotLand = getFarmPlotLandForCrop(plot, ctx.land);
    const g = getFarmGrowthForPlot(crop, plot, now, ctx.land);
    const weedMask = getFarmPlotEffectiveWeedMask(plot, plot.weed_mask);
    const weedCount = getFarmEffectiveWeedCount(plotLand, plot.weed_mask, plot);
    const weedBonusPct = parseFarmPlotLandSnapshot(plot.land_snapshot).weedBonusPct ?? 10;
    const dryRatePct = parseFarmPlotLandSnapshot(plot.land_snapshot).dryGrowthRatePct ?? 50;
    const fertMask = Math.max(0, Math.trunc(Number(plot.fert_mask) || 0));
    const fertPct = Math.trunc(Number(plot.fert_yield_pct) || 0);
    lines.push(`当前状态：${FARM_STAGE_LABEL[g.stage]}${g.dry ? ` · 干涸（生长速度 ${dryRatePct}%）` : ''}${weedCount ? ` · 除草加成 +${Math.round(weedCount * weedBonusPct * 100) / 100}%${plotLand.autoWeed ? '（红土地自动满额）' : ''}` : ''}${fertPct ? ` · 肥料加成 ${fertPct > 0 ? '+' : ''}${fertPct}%` : ''}`);
    if (g.stageIndex >= getFarmFertilizableStageLimit(crop)) {
      lines.push('当前阶段只能由东道主采收，访客不能浇水、除草或施肥。');
      if (!isFarmStealableStage(crop, g.stageIndex)) {
        lines.push('当前阶段无法偷取。');
      } else if (stealRemaining <= 0) {
        lines.push(usedStealTicket ? `本次拜访的偷菜额度已用完，无法偷菜。` : `本次未使用偷菜券，无偷菜次数，无法偷菜。`);
      } else {
        const toolKinds = await listOwnedFarmToolKinds(env, guildId, ctx.visit.visitor_id).catch(() => new Set<string>());
        const hasGoldWheel = toolKinds.has('GOLDEN_WHEELBARROW');
        const hasWheel = hasGoldWheel || toolKinds.has('WHEELBARROW');
        if (hasWheel) {
          lines.push(hasGoldWheel
            ? `偷菜 · 使用金独轮车偷走该普通作物（持有即可，不消耗；普通作物仍回退到花期并减产${theftPenaltyPct}%）。金独轮车还可偷取巨大化作物。`
            : `偷菜 · 使用独轮手推车偷走该作物（持有即可，不消耗；偷后植物回退到花期并减产${theftPenaltyPct}%）`);
          actionButtons.push({ type: 2, style: 3, label: hasGoldWheel ? '用金独轮车偷菜' : '用手推车偷菜', custom_id: `visitfarm_steal:${ctx.visit.id}:${slot}` });
        } else {
          lines.push('偷菜需要独轮手推车或金独轮车：持有 1 个即可，不消耗；可在 /供销社 农具类别购买。');
        }
      }
    } else if (revenge) {
      lines.push('复仇拜访仅可偷菜，不能帮忙照料。');
    } else if (helpRemaining <= 0) {
      lines.push(isTestMode(env)
        ? `本次拜访的 ${helpMax} 次照料额度已用完，测试服无冷却，可立即重新使用 /拜访土地 发起新拜访。`
        : `本次拜访的 ${helpMax} 次照料额度已用完，冷却结束后重新使用 /拜访土地 可再次拜访。`);
    } else {
      const bit = 1 << g.stageIndex;
      const canWater = plotLand.needsWater && waterTimes[g.stageIndex] == null;
      const canWeed = !plotLand.autoWeed && !(weedMask & bit);
      const ownedFerts = await listOwnedFertilizers(env, guildId, ctx.visit.visitor_id).catch(() => []);
      const canFert = !(fertMask & bit) && ownedFerts.length > 0;
      if (canWater) {
        lines.push('浇水 · 帮东道主解除当前阶段干涸');
        actionButtons.push({ type: 2, style: 2, label: '帮忙浇水', custom_id: `visitfarm_action:${ctx.visit.id}:${slot}:water` });
      }
      if (canWeed) {
        lines.push(`除草 · 帮东道主的最终产量 +${weedBonusPct}%`);
        actionButtons.push({ type: 2, style: 2, label: '帮忙除草', custom_id: `visitfarm_action:${ctx.visit.id}:${slot}:weed` });
      }
      if (canFert) {
        lines.push('施肥 · 消耗你自己的 1 个肥料（每个生长阶段限一次任意肥料）');
        actionButtons.push({ type: 2, style: 2, label: '使用我的肥料', custom_id: `visitfarm_fert_menu:${ctx.visit.id}:${slot}` });
      } else if (!(fertMask & bit) && ownedFerts.length === 0) {
        lines.push('你的农具背包里没有可用肥料，无法帮忙施肥（可到 /供销社 购买）。');
      }
      if (!canWater && !canWeed && !canFert) lines.push('这株作物当前没有可帮忙的操作。');
    }
  }

  const components: any[] = [];
  if (actionButtons.length) components.push({ type: 1, components: actionButtons });
  components.push({ type: 1, components: [backBtn] });
  const embed = { title: `${slot + 1}号地 · ${crop.name}`, description: lines.join('\n').slice(0, 4000), color: FARM_SOIL_COLOR };
  return { embeds: [embed], components };
}

/** 访客选择自己的肥料给东道主作物施肥 */
export async function buildFarmVisitFertilizerMenu(env: Env, guildId: string, visitId: number, slot: number): Promise<{ embeds: any[]; components: any[] } | null> {
  const ctx = await loadVisitContext(env, guildId, visitId);
  if (!ctx) return null;
  const now = Date.now();
  await refreshVisitHost(env, guildId, ctx, now);
  const plot = await getFarmPlot(env.DB, guildId, ctx.visit.owner_id, slot);
  const crop = plot ? await getFarmCrop(env.DB, guildId, plot.crop_id) : null;
  const backBtn = { type: 2, style: 2, label: '返回植物', custom_id: `visitfarm_plot:${ctx.visit.id}:${slot}` };
  if (!plot || !crop) {
    return { embeds: [{ title: '使用肥料', description: '这块地现在没有可施肥的作物。', color: FARM_SOIL_COLOR }], components: [{ type: 1, components: [backBtn] }] };
  }
  const { helpMax } = getFarmVisitQuotaMax(ctx.visit);
  const helpRemaining = getFarmVisitHelpRemaining(ctx.visit);
  const lines: string[] = [`东道主：<@${ctx.visit.owner_id}> · ${slot + 1}号地 · ${crop.name}`, `本次拜访剩余照料额度：**${helpRemaining}/${helpMax}**`, '选择要用在东道主作物上的肥料（会消耗你自己的 1 个）：'];
  const components: any[] = [];
  if (Number(ctx.visit.is_revenge) === 1) {
    lines.push('复仇拜访仅可偷菜，不能帮忙照料。');
  } else if (helpRemaining <= 0) {
    lines.push(`本次拜访的 ${helpMax} 次照料额度已用完，无法继续施肥。`);
  } else {
    const owned = await listOwnedFertilizers(env, guildId, ctx.visit.visitor_id).catch(() => []);
    if (!owned.length) lines.push('你的农具背包里没有可用肥料，可到 /供销社 购买。');
    else {
      if (ctx.land.fertilizerGrowthMultiplier !== 1) lines.push(`东道主的${ctx.land.name}：肥料加速生长效果为${ctx.land.fertilizerGrowthMultiplier === 0.25 ? '1/4' : ` ${ctx.land.fertilizerGrowthMultiplier} 倍`}，产量提升不变。`);
      const fertTech = (await getFarmTechTreeEffectTotals(env.DB, guildId, String(ctx.visit.visitor_id)))?.byCrop.fertilizer;
      for (let i = 0; i < owned.length && i < 20; i++) {
        const it = owned[i];
        const parts: string[] = [];
        const effectiveGrowthMinutes = getFarmFertilizerGrowthMinutes(ctx.land, it.growth_minutes + (fertTech?.fertilizerGrowthMinutes || 0));
        if (effectiveGrowthMinutes > 0) parts.push(`生长增快 ${effectiveGrowthMinutes} 分钟`);
        const effYield = Number(it.yield_pct) < 0 ? Number(it.yield_pct) : it.yield_pct + (fertTech?.fertilizerYieldPct || 0);
        if (effYield > 0) parts.push(`产量提升 ${effYield}%`);
        else if (effYield < 0) parts.push(`产量降低 ${Math.abs(effYield)}%`);
        lines.push(`· ${it.emoji ? it.emoji + ' ' : ''}${it.name}（持有 ×${it.quantity}）：${parts.join(' · ') || '未配置效果'}`);
      }
      const list = owned.slice(0, 20);
      for (let i = 0; i < list.length; i += 4) {
        components.push({ type: 1, components: list.slice(i, i + 4).map((it) => {
          const btn: any = { type: 2, style: 2, label: `施肥：${it.name}`.slice(0, 80), custom_id: `visitfarm_fert:${ctx.visit.id}:${slot}:${it.item_id}` };
          const m = /^<(a?):([^:]+):(\d+)>$/.exec(String(it.emoji || '').trim());
          if (m) btn.emoji = { animated: m[1] === 'a', name: m[2], id: m[3] };
          return btn;
        }) });
      }
    }
  }
  components.push({ type: 1, components: [backBtn] });
  return { embeds: [{ title: `帮 ${crop.name} 施肥`, description: lines.join('\n').slice(0, 4000), color: FARM_SOIL_COLOR }], components };
}
