/** FS农场网页 API · bootstrap 与拜访响应。 */
import { getFarmGameConfig } from '../../farm-config';
import { isTestMode } from '../../auth';
import { FARM_RELAND_COLORS, FARM_RELAND_MAX_TIMES, getFarmRelandCost, normalizeFarmRelandCount } from '../../farm-reland';
import { FSFARM_DISPLAY, buildFsFarmDisplay } from '../../fsfarm-display';
import { listShopItems } from '../../seniority';
import { Env, SessionPayload } from '../../types';
import { getFarmToolKindLabel, normalizeFarmToolKind } from '../catalog';
import { FarmCrop, listFarmCrops } from '../crops';
import { getEffectiveFarmLand, getFarmFertilizerGrowthMinutes, listEffectiveFarmLands } from '../foundation';
import { getFarmGiantProbability } from '../giant-repository';
import { listOwnedFarmToolKinds } from '../tool-ownership';
import { DEFAULT_FARM_USER_PREFERENCES, getFarmUserPreferences } from '../user-preferences';
import { canVisitorLeaveFarmMessage, getFarmVisitHelpRemaining, getFarmVisitMaxInteractions, getFarmVisitQuotaMax, getFarmVisitStealRemaining, getFarmVisitTheftPenaltyPct } from '../visit-core';
import { getEffectiveFarmVisitCooldownMinutes } from '../visit-effective-config';
import { FARM_STEAL_TICKET_MAX, FARM_STEAL_TICKET_UNITS_PER_TICKET, getFarmStealTicketState } from '../steal-tickets';
import { getFarmTechTreeEffectTotals } from '../tech-effects';
import { ensureFarmWeather } from '../weather';
import { buildWebShopItems } from './web-catalog';
import { buildWebFarmView, buildWebPlayer } from './web-farm';
import { buildWebWeatherInfoFrom, getDisplayNames, toolIconForRow, webCropDef, webLandDef, webWeatherDefs } from './web-model';
export async function buildBootstrap(env: Env, gid: string, session: SessionPayload): Promise<any> {
  // 三份互不依赖的基础数据并行读取；数值配置在本请求只读一次。
  const [crops, tuning, playersRes] = await Promise.all([
    listFarmCrops(env.DB, gid).catch(() => [] as FarmCrop[]),
    getFarmGameConfig(env.DB, gid),
    env.DB.prepare('SELECT user_id, land, reland_count FROM farm_players WHERE guild_id = ? ORDER BY claimed_at ASC').bind(gid).all<{ user_id: string; land: string; reland_count?: number }>().catch(() => ({ results: [] as any[] })),
  ]);
  const farmRows = playersRes.results ?? [];
  const allIds = farmRows.map((p) => p.user_id);
  if (!allIds.includes(session.uid)) allIds.push(session.uid);
  const names = await getDisplayNames(env, gid, allIds);
  if (session.name && names.get(session.uid)?.startsWith('成员')) names.set(session.uid, session.name);
  const currentName = names.get(session.uid) || session.name || `成员${session.uid.slice(-4)}`;
  const players = farmRows.map((p) => ({ id: p.user_id, name: names.get(p.user_id) || `成员${p.user_id.slice(-4)}`, claimed: true, land: p.land || null }));
  if (!players.some((p) => p.id === session.uid)) players.push({ id: session.uid, name: currentName, claimed: false, land: null });
  const currentRow = farmRows.find((p) => p.user_id === session.uid);
  const [effectiveLands, currentLand] = await Promise.all([
    listEffectiveFarmLands(env.DB, gid, tuning),
    currentRow?.land ? getEffectiveFarmLand(env.DB, gid, currentRow.land, tuning) : Promise.resolve(null),
  ]);
  const currentOwnedKinds = await listOwnedFarmToolKinds(env, gid, session.uid).catch(() => new Set<string>());
  const now = Date.now();
  const [weatherInfo, giantProbability, visitCooldownRaw, shopItems] = await Promise.all([
    ensureFarmWeather(env, gid, now, tuning).catch(() => null),
    getFarmGiantProbability(env.DB, gid).catch(() => 5),
    getEffectiveFarmVisitCooldownMinutes(env, gid).catch(() => 60),
    buildWebShopItems(env, gid, crops, currentLand, session.uid),
  ]);
  const preferences = await getFarmUserPreferences(env.DB, gid, session.uid).catch(() => ({ ...DEFAULT_FARM_USER_PREFERENCES }));
  const stealTicket = await getFarmStealTicketState(env.DB, gid, session.uid).catch(() => ({ tickets: 0, harvestProgress: 0 }));
  const weather = buildWebWeatherInfoFrom(weatherInfo, tuning, now, currentOwnedKinds.has('RADIO'));
  const relandCount = normalizeFarmRelandCount(currentRow?.reland_count);
  const nextRelandCost = getFarmRelandCost(relandCount);
  const visitCooldownMinutes = Number.isFinite(Number(visitCooldownRaw)) ? Math.max(0, Math.trunc(Number(visitCooldownRaw))) : 60;
  const runtimeDisplay = buildFsFarmDisplay({ visitCooldownMinutes, tuning, testMode: isTestMode(env) });
  return {
    ok: true,
    currentUserId: session.uid,
    currentUser: { id: session.uid, name: currentName },
    players,
    lands: effectiveLands.map((l) => webLandDef(l, runtimeDisplay.lands)),
    crops: crops.map(webCropDef),
    shopItems,
    weatherDefs: webWeatherDefs(tuning),
    config: {
      timeScale: 1,
      giantProbabilityPct: Number(giantProbability) || 0,
      visitCooldownMinutes,
      weatherRotationMinutes: Math.max(1, Number(weatherInfo?.rotationMinutes) || 60),
      weatherWeights: weatherInfo?.weights || {},
      currentWeather: weather.key,
    },
    weather,
    reland: {
      cost: nextRelandCost ?? 0,
      used: relandCount,
      maxTimes: FARM_RELAND_MAX_TIMES,
      canChange: nextRelandCost !== null,
      colors: Object.fromEntries(Object.entries(FARM_RELAND_COLORS).map(([key, color]) => [key, `#${Number(color).toString(16).padStart(6, '0')}`])),
    },
    display: runtimeDisplay,
    preferences,
    stealTickets: { tickets: stealTicket.tickets, max: FARM_STEAL_TICKET_MAX, harvestProgress: stealTicket.harvestProgress, progressMax: FARM_STEAL_TICKET_UNITS_PER_TICKET },
    isOwner: false,
  };
}

export async function buildVisitPayload(env: Env, gid: string, visit: any): Promise<any> {
  const [names, crops, rows, tuning] = await Promise.all([
    getDisplayNames(env, gid, [String(visit.owner_id), String(visit.visitor_id)]),
    listFarmCrops(env.DB, gid).catch(() => [] as FarmCrop[]),
    listShopItems(env.DB, gid, false, 'farm').catch(() => [] as any[]),
    getFarmGameConfig(env.DB, gid),
  ]);
  const ownerName = names.get(String(visit.owner_id)) || `成员${String(visit.owner_id).slice(-4)}`;
  const visitorName = names.get(String(visit.visitor_id)) || `成员${String(visit.visitor_id).slice(-4)}`;
  const usedSuperSteal = Number(visit.used_super_steal) === 1;
  const { helpMax, stealMax } = getFarmVisitQuotaMax(visit);
  const [host, visitorBase] = await Promise.all([
    buildWebFarmView(env, gid, String(visit.owner_id), ownerName, { crops, names, exhibitTitle: FSFARM_DISPLAY.visit.exhibitTitle, tuning, visitorMineView: true }),
    buildWebPlayer(env, gid, String(visit.visitor_id), visitorName, crops, { tuning }),
  ]);
  const itemMap = new Map<string, any>();
  for (const r of rows as any[]) itemMap.set(String(r.id), r);
  const toolsView: any[] = [];
  let wheelbarrowCount = 0;
  let goldenWheelbarrowCount = 0;
  const visitorFertTech = (await getFarmTechTreeEffectTotals(env.DB, gid, String(visit.visitor_id)))?.byCrop.fertilizer;
  for (const [itemId, qty] of Object.entries(visitorBase.tools || {})) {
    if (!(Number(qty) > 0)) continue;
    const row = itemMap.get(String(itemId));
    if (!row) continue;
    const toolKind = normalizeFarmToolKind(row.tool_kind);
    if (toolKind === 'WHEELBARROW') wheelbarrowCount += Number(qty) || 0;
    if (toolKind === 'GOLDEN_WHEELBARROW') goldenWheelbarrowCount += Number(qty) || 0;
    const rawGrowthMinutes = Math.max(0, Math.trunc(Number(row.tool_growth_minutes) || 0)) + (toolKind === 'FERTILIZER' ? Math.max(0, Math.trunc(Number(visitorFertTech?.fertilizerGrowthMinutes) || 0)) : 0);
    const effectiveGrowthMinutes = toolKind === 'FERTILIZER' ? getFarmFertilizerGrowthMinutes(host?.land, rawGrowthMinutes) : rawGrowthMinutes;
    toolsView.push({
      id: String(itemId),
      name: String(row.name || ''),
      toolKind,
      toolKindLabel: getFarmToolKindLabel(toolKind),
      qty: Number(qty) || 0,
      growthMinutes: effectiveGrowthMinutes,
      rawGrowthMinutes,
      effectiveGrowthMinutes,
      yieldPct: (() => { const raw = Math.trunc(Number(row.tool_yield_pct) || 0); return raw < 0 ? raw : raw + (toolKind === 'FERTILIZER' ? Math.max(0, Math.trunc(Number(visitorFertTech?.fertilizerYieldPct) || 0)) : 0); })(),
      icon: toolIconForRow(row),
    });
  }
  const ownedToolKinds = Array.isArray(visitorBase.ownedToolKinds) ? visitorBase.ownedToolKinds as string[] : [];
  const hasGoldenWheelbarrow = ownedToolKinds.includes('GOLDEN_WHEELBARROW') || goldenWheelbarrowCount > 0;
  const hasWheelbarrow = hasGoldenWheelbarrow || ownedToolKinds.includes('WHEELBARROW') || wheelbarrowCount > 0;
  const visitor = {
    ...visitorBase,
    tools: toolsView,
    wheelbarrowCount,
    goldenWheelbarrowCount,
    hasWheelbarrow,
    hasGoldenWheelbarrow,
    canStealOrdinary: hasWheelbarrow,
    canStealGiant: hasGoldenWheelbarrow,
    ownedToolKinds,
  };
  return {
    visit: {
      id: Number(visit.id), visitorId: String(visit.visitor_id), ownerId: String(visit.owner_id),
      ownerName,
      remaining: getFarmVisitHelpRemaining(visit) + getFarmVisitStealRemaining(visit),
      helpRemaining: getFarmVisitHelpRemaining(visit),
      stealRemaining: getFarmVisitStealRemaining(visit),
      maxHelp: helpMax,
      maxSteal: stealMax,
      theftPenaltyPct: getFarmVisitTheftPenaltyPct(visit),
      isRevenge: Number(visit.is_revenge) === 1,
      usedStealTicket: Number(visit.used_steal_ticket) === 1 || Number(visit.steal_remaining) > 0,
      usedSuperSteal,
      maxInteractions: getFarmVisitMaxInteractions(visit), createdAt: visit.created_at,
      message: String(visit.visitor_message || ''),
      canLeaveMessage: canVisitorLeaveFarmMessage(visit) && String(visit.visitor_message || '') === '',
    },
    host,
    visitor,
  };
}
