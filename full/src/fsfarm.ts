/** FS农场网页版 · Worker API（/FSfarm/api/*）：复用 Discord 指令版的 D1 数据与规则 */
import type { Env, SessionPayload } from './types';
import { getAnySession, getSession, requireOwner } from './auth';
import { discordApi } from './discord';
import { upsertUser } from './db';
import { listShopItems, getBalance } from './seniority';
import { getChickenShit } from './currency';
import { listFarmShopCosts, purchaseFarmShopItem, quoteFarmShopPrice, type FarmShopCost } from './farmshop';
import { purchaseFarmShopBulk } from './farmshop-bulk';
import { FARM_RELAND_COLORS, FARM_RELAND_MAX_TIMES, changeFarmLand, getFarmRelandCost, normalizeFarmRelandCount } from './farm-reland';
import { FSFARM_DISPLAY, buildFsFarmDisplay, formatDisplayText } from './fsfarm-display';
import {
  getFarmVisitConfig, saveFarmVisitConfig, startFarmVisit, getFarmVisit, performFarmVisitAction,
  performFarmVisitFertilize, performFarmVisitSteal, consumeFarmVisitNotices, leaveFarmVisitMessage, canVisitorLeaveFarmMessage, FARM_VISIT_INTERACTIONS, getFarmVisitMaxInteractions,
} from './farm-visit';
import {
  FARM_LANDS, FARM_WEATHERS, getFarmLand, getFarmPlayer, claimFarmLand,
  getEffectiveFarmLand, listEffectiveFarmLands,
  listFarmCrops, listFarmPlots, listFarmPlotBuffs, getFarmPlot,
  getFarmGrowth, getFarmHarvestAmount, FARM_STAGE_LABEL,
  parseFarmWaterTimes, parseFarmSunEvents, parseFarmFertBoostEvents, parseFarmCropAttributes,
  countFarmWeedUses, ensureFarmWeather, getFarmWeatherConfig, getFarmWeatherDef,
  saveFarmWeatherConfig, getFarmGiantProbability, saveFarmGiantProbability, applyFarmWeatherToGuild,
  processFarmGiantCandidates, plantFarmCropWithSeed, harvestFarmPlot, waterFarmPlot, weedFarmPlot,
  compostFarmPlot, uprootFarmPlot, useFarmFertilizer, getFarmCropAttributeDef,
  getFarmCompostBonusPct, hasFarmCompostBuff, isGoldenFarmCompost, normalizeFarmWeatherHarvestMultiplier, listOwnedFarmToolKinds, waterAllFarmPlots, weedAllFarmPlots, clearAllDamagedFarmPlots,
  getFarmRadioForecast, harvestAllFruitingFarmPlots, fertilizeAllFarmPlots, plantAllEmptyFarmPlots, compostAllEligibleFarmPlots,
  placePotatoMine, listFarmPotatoMineTraps,
  isRedLandExclusiveFarmItem, isFarmShopItemLockedByLand,
  normalizeFarmToolKind, getFarmToolKindLabel, describeFarmToolEffect,
  getFarmEffectiveWeedCount, ensureDailyRedFertilizerGrant, farmDailyFertilizerGrantMessage,
  getFarmFertilizerGrowthMinutes,
  getFarmGigantamaxNextFertilizerFromState,
  getFarmGrowthForPlot, getFarmPlotLandForCrop,
  listFarmGiants,
  type FarmCrop, type FarmLandDef, type FarmPlotBuff,
} from './farm';
import { listGoldenStatues, setGoldenExhibit, FARM_EXHIBIT_CLEAR_VALUE, farmExhibitImagePath, getAnyExhibitByKey, GIGANTAMAX_EXHIBIT_PREFIX, TV_EXHIBIT_KEY, TV_EXHIBIT_DEF } from './farm-exhibit';
import { toggleFarmOffline, FARM_OFFLINE_BLOCK_MESSAGE } from './farm-offline';
import { ensureFarmBackground, normalizeFarmBackgroundKey } from './farm-background';
import { listGigantamaxStatues, gigantamaxStatueImagePath } from './farm-gigantamax';
import { parseFarmPlotLandSnapshot, applyFarmLandTuning, getFarmGameConfig, DEFAULT_FARM_GAME_CONFIG, type FarmGameConfig } from './farm-config';

const DEFAULT_GUILD_ID = '1512169941921562705';
const WEB_ASSET_BASE = '/FSfarm/assets';

const CROP_WEB: Record<string, { key: string; row: number }> = {
  小麦: { key: 'wheat', row: 0 },
  西瓜: { key: 'watermelon', row: 1 },
  番茄: { key: 'tomato', row: 2 },
  大白菜: { key: 'cabbage', row: 3 },
};

function gidOf(env: Env): string { return env.GUILD_ID || DEFAULT_GUILD_ID; }
function jsonResp(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}
function okResp(data: Record<string, unknown> = {}): Response { return jsonResp({ ok: true, ...data }); }
function errResp(message: string, status = 400): Response { return jsonResp({ ok: false, error: message }, status); }

function webCropKey(crop: { id: number; name: string } | undefined | null): string {
  if (!crop) return '';
  const known = CROP_WEB[crop.name];
  return known ? known.key : `crop_${crop.id}`;
}
function webCropRow(crop: { id: number; name: string } | undefined | null): number {
  if (!crop) return 0;
  const known = CROP_WEB[crop.name];
  return known ? known.row : Math.max(0, (Number(crop.id) - 1) % 4);
}
/** 网页作物 key → 实际果实/种子图片文件名（小麦、番茄的果实文件名并非 key.png） */
const WEB_CROP_ICON_FILES: Record<string, { seed: string; fruit: string }> = {
  wheat: { seed: 'wheat_01_seed.png', fruit: 'wheat_sheaf.png' },
  watermelon: { seed: 'watermelon_01_seed.png', fruit: 'watermelon.png' },
  tomato: { seed: 'tomato_01_seed.png', fruit: 'tomato_stack.png' },
  cabbage: { seed: 'cabbage_01_seed.png', fruit: 'cabbage.png' },
};
function seedIconForWebKey(key: string): string {
  const file = WEB_CROP_ICON_FILES[key]?.seed;
  return file ? `${WEB_ASSET_BASE}/icons/${file}` : FSFARM_DISPLAY.assets.icons.seedFallback;
}
function fruitIconForWebKey(key: string): string {
  const file = WEB_CROP_ICON_FILES[key]?.fruit;
  return file ? `${WEB_ASSET_BASE}/icons/${file}` : FSFARM_DISPLAY.assets.icons.fruitFallback;
}
function toolIconForRow(row: any): string {
  const kind = normalizeFarmToolKind(row.tool_kind);
  const icons = FSFARM_DISPLAY.assets.icons;
  const name = String(row.name || '');
  if (Number(row.id) === 50 || name.includes('史丹利')) return icons.stanleyFertilizer;
  if (kind === 'WHEELBARROW') return icons.wheelbarrow;
  if (kind === 'GOLDEN_HOE') return icons.goldenHoe;
  if (kind === 'DIAMOND_HOE') return icons.diamondHoe;
  if (kind === 'POTATO_MINE') return icons.potatoMine;
  if (kind === 'HERBICIDE_SPRAY') return icons.herbicideSpray;
  if (kind === 'GOLDEN_WATERING_CAN') return icons.goldenWateringCan;
  if (kind === 'GOLDEN_GLOVES') return icons.goldenGloves;
  if (kind === 'GOLDEN_WHEELBARROW') return icons.goldenWheelbarrow;
  if (kind === 'GOLDEN_SHOVEL') return icons.goldenShovel;
  if (kind === 'RADIO') return icons.radio;
  if (kind === 'MOWER') return icons.mower;
  if (kind === 'BASIN') return icons.basin;
  if (kind === 'SEED_BAG') return icons.seedBag;
  if (kind === 'TV') return icons.tv;
  if (name.includes('金坷垃')) return icons.jinkela;
  if (name.includes('高级')) return icons.advancedFertilizer;
  return icons.normalFertilizer;
}
function webToolEffect(kind: string, growthMinutes = 0, yieldPct = 0, landDef: FarmLandDef | null | undefined = null): string {
  const toolEffects = FSFARM_DISPLAY.tools.effects as Record<string, string>;
  if (kind === 'WHEELBARROW' || kind === 'GOLDEN_HOE' || kind === 'DIAMOND_HOE' || kind === 'GOLDEN_WATERING_CAN' || kind === 'GOLDEN_GLOVES' || kind === 'GOLDEN_WHEELBARROW' || kind === 'GOLDEN_SHOVEL'
    || kind === 'POTATO_MINE' || kind === 'HERBICIDE_SPRAY'
    || kind === 'RADIO' || kind === 'MOWER' || kind === 'BASIN' || kind === 'SEED_BAG' || kind === 'TV') {
    return toolEffects[kind] || '';
  }
  if (kind === 'FERTILIZER') {
    const raw = Math.max(0, Number(growthMinutes) || 0);
    const effective = getFarmFertilizerGrowthMinutes(landDef, raw);
    const yp = Math.max(0, Math.trunc(Number(yieldPct) || 0));
    const parts: string[] = [];
    if (effective > 0) parts.push(formatDisplayText(toolEffects.FERTILIZER_GROWTH || '', { minutes: effective }));
    if (yp > 0) parts.push(formatDisplayText(toolEffects.FERTILIZER_YIELD || '', { yieldPct: yp }));
    let text = parts.length ? parts.join(' · ') : (toolEffects.FERTILIZER_NONE || '');
    if (raw > 0 && effective !== raw && landDef && Number(landDef.fertilizerGrowthMultiplier) !== 1) {
      text += formatDisplayText(toolEffects.FERTILIZER_BLACK_NOTE || '', { land: landDef.name });
    }
    return text;
  }
  return toolEffects.FERTILIZER_NONE || '';
}
function recycleIcon(rows: FarmShopCost[]): string {
  const text = rows.map((c) => String(c.currency || '')).join(' ');
  if (text.includes('staple')) return `${WEB_ASSET_BASE}/icons/wheat_sheaf.png`;
  if (text.includes('fruit')) return `${WEB_ASSET_BASE}/icons/watermelon.png`;
  if (text.includes('vegetable')) return `${WEB_ASSET_BASE}/icons/cabbage.png`;
  return `${WEB_ASSET_BASE}/icons/wheat_sheaf.png`;
}

function webLandDef(land: FarmLandDef, uiLands?: Record<string, any>): any {
  const ui = ((uiLands || FSFARM_DISPLAY.lands) as Record<string, any>)[land.key] || {};
  return {
    ...land,
    effectText: ui.claimDescription || land.effectText,
    image: `${WEB_ASSET_BASE}${land.image}`,
    theme: ui.theme || '',
    pitColumn: Number(ui.pitColumn) || 0,
    claimDescription: ui.claimDescription || '',
    shopHint: ui.shopHint || '',
    fertilizerNote: ui.fertilizerNote || '',
  };
}
function webCropDef(crop: FarmCrop): any {
  const key = webCropKey(crop);
  const harvestAmount = Math.max(0, Math.trunc(Number(crop.harvest_amount) || 0));
  return {
    id: key,
    name: crop.name,
    growMinutes: [Number(crop.grow_seedling_minutes) || 0, Number(crop.grow_growing_minutes) || 0, Number(crop.grow_flowering_minutes) || 0],
    harvestAmount,
    giantBaseYield: harvestAmount * 4,
    attributes: parseFarmCropAttributes(crop.attributes),
    spriteRow: webCropRow(crop),
    emoji: crop.emoji || '',
    seedIcon: key ? seedIconForWebKey(key) : FSFARM_DISPLAY.assets.icons.seedFallback,
    fruitIcon: key ? fruitIconForWebKey(key) : FSFARM_DISPLAY.assets.icons.fruitFallback,
  };
}
function webWeatherDefs(tuning: FarmGameConfig = DEFAULT_FARM_GAME_CONFIG): Record<string, { name: string; effectText: string }> {
  const out: Record<string, { name: string; effectText: string }> = {};
  for (const w of FARM_WEATHERS) {
    const effectText = w.key === 'sunny' ? `每次晴天生效使非结果期作物生长速度 +${tuning.sunnyGrowthBonusPct}%（×${Math.round((1 + tuning.sunnyGrowthBonusPct / 100) * 100) / 100}，永久可累计）`
      : w.key === 'storm' ? `结果期前生效：收成减少${tuning.stormYieldPenaltyPct}%；预估收成≤1会被摧毁`
      : w.key === 'manure_rain' ? `直接到结果期，收成提高${tuning.manureRainYieldBonusPct}%（×${Math.round((1 + tuning.manureRainYieldBonusPct / 100) * 100) / 100}）`
      : w.effectText;
    out[w.key] = { name: w.name, effectText };
  }
  return out;
}
function buildWebWeatherInfoFrom(info: any, tuning: FarmGameConfig, now: number, hasRadio = false): any {
  const def = info?.weather || getFarmWeatherDef('cloudy');
  const actualNext = info?.nextWeather || getFarmWeatherDef('cloudy');
  const rotationMinutes = Math.max(1, Number(info?.rotationMinutes) || 60);
  const nextSwitchAt = Number(info?.nextSwitchAt) || (now + rotationMinutes * 60000);
  const effectText = webWeatherDefs(tuning)[def.key]?.effectText || def.effectText;
  const forecast = hasRadio ? getFarmRadioForecast(actualNext) : null;
  return {
    key: def.key, name: def.name, effectText,
    nextWeather: { key: actualNext.key, name: actualNext.name },
    forecastName: forecast ? forecast.name : '',
    hasRadio: !!hasRadio,
    rotationMinutes, lastSwitchAt: nextSwitchAt - rotationMinutes * 60000, nextSwitchAt,
  };
}

async function webWeatherInfo(env: Env, gid: string, now = Date.now(), hasRadio = false, prefetched?: { info?: any; tuning?: FarmGameConfig }): Promise<any> {
  const infoPromise = prefetched && Object.prototype.hasOwnProperty.call(prefetched, 'info')
    ? Promise.resolve(prefetched.info)
    : ensureFarmWeather(env, gid, now).catch(() => null);
  const tuningPromise = prefetched?.tuning
    ? Promise.resolve(prefetched.tuning)
    : getFarmGameConfig(env.DB, gid);
  const [info, tuning] = await Promise.all([infoPromise, tuningPromise]);
  return buildWebWeatherInfoFrom(info, tuning, now, hasRadio);
}

/** 解析玩家昵称：先查本站 users 缓存，缺失的用 bot 读取一次服务器成员列表并回写缓存，最后回退短 ID */
async function getDisplayNames(env: Env, gid: string, ids: string[]): Promise<Map<string, string>> {
  const unique = Array.from(new Set(ids.map((x) => String(x || '').trim()).filter(Boolean)));
  const map = new Map<string, string>();
  for (let i = 0; i < unique.length; i += 50) {
    const chunk = unique.slice(i, i + 50);
    try {
      const ph = chunk.map(() => '?').join(',');
      const res = await env.DB.prepare(`SELECT discord_id, COALESCE(NULLIF(global_name,''), username) AS name FROM users WHERE discord_id IN (${ph})`).bind(...chunk).all<{ discord_id: string; name: string }>();
      for (const r of res.results ?? []) if (r.name) map.set(String(r.discord_id), String(r.name));
    } catch { /* 忽略缓存读取错误 */ }
  }
  const missing = unique.filter((id) => !map.has(id));
  if (missing.length && env.BOT_TOKEN && gid) {
    let batchDone = false;
    try {
      const res = await discordApi('GET', `/guilds/${gid}/members?limit=1000`, { botToken: env.BOT_TOKEN });
      if (res.ok) {
        batchDone = true;
        const list = (await res.json()) as any[];
        const byId = new Map<string, any>();
        for (const m of Array.isArray(list) ? list : []) if (m?.user?.id) byId.set(String(m.user.id), m);
        for (const id of missing) {
          const m = byId.get(id);
          if (!m) continue;
          const u = m.user || {};
          const name = String(m.nick || u.global_name || u.username || '').trim();
          if (!name) continue;
          map.set(id, name);
          if (u.username) {
            await upsertUser(env.DB, { discord_id: id, username: String(u.username), global_name: u.global_name ?? null, avatar_hash: u.avatar ?? null }).catch(() => null);
          }
        }
      }
    } catch { /* 无权限或网络失败时使用回退名 */ }
    // 某些服务器不允许批量成员接口或返回不完整时，逐个补查缺失昵称（查到后写入 users 缓存，下次不再请求）
    const still = unique.filter((id) => !map.has(id));
    if (!batchDone && still.length) {
      await Promise.all(still.slice(0, 40).map(async (id) => {
        try {
          const res = await discordApi('GET', `/guilds/${gid}/members/${id}`, { botToken: env.BOT_TOKEN! });
          if (!res.ok) return;
          const m = (await res.json()) as any;
          const u = m.user || {};
          const name = String(m.nick || u.global_name || u.username || '').trim();
          if (!name) return;
          map.set(id, name);
          if (u.username) await upsertUser(env.DB, { discord_id: id, username: String(u.username), global_name: u.global_name ?? null, avatar_hash: u.avatar ?? null }).catch(() => null);
        } catch { /* 单个失败继续用回退名 */ }
      }));
    }
  }
  for (const id of unique) if (!map.has(id)) map.set(id, `成员${id.slice(-4)}`);
  return map;
}

async function buildWebPlayer(env: Env, gid: string, userId: string, name: string, crops: FarmCrop[], prefetched?: { buffRows?: FarmPlotBuff[]; farmPlayer?: any; tuning?: FarmGameConfig }): Promise<any> {
  const [farmPlayer, seniority, chickenShit, seedsRes, toolsRes, invRes, buffRows, ownedKindsSet, statues, gmaxStatues] = await Promise.all([
    prefetched?.farmPlayer !== undefined ? Promise.resolve(prefetched.farmPlayer) : getFarmPlayer(env.DB, gid, userId).catch(() => null),
    getBalance(env.DB, gid, userId).catch(() => 0),
    getChickenShit(env, gid, userId).catch(() => 0),
    env.DB.prepare('SELECT crop_id, quantity FROM farm_seeds WHERE guild_id = ? AND user_id = ? AND quantity > 0').bind(gid, userId).all<{ crop_id: number; quantity: number }>().catch(() => ({ results: [] as any[] })),
    env.DB.prepare('SELECT item_id, quantity FROM farm_tool_inventory WHERE guild_id = ? AND user_id = ? AND quantity > 0').bind(gid, userId).all<{ item_id: number; quantity: number }>().catch(() => ({ results: [] as any[] })),
    env.DB.prepare('SELECT crop_id, quantity FROM farm_inventory WHERE guild_id = ? AND user_id = ? AND quantity > 0').bind(gid, userId).all<{ crop_id: number; quantity: number }>().catch(() => ({ results: [] as any[] })),
    prefetched?.buffRows ? Promise.resolve(prefetched.buffRows) : listFarmPlotBuffs(env.DB, gid, userId).catch(() => []),
    listOwnedFarmToolKinds(env, gid, userId).catch(() => new Set<string>()),
    listGoldenStatues(env.DB, gid, userId).catch(() => []),
    listGigantamaxStatues(env.DB, gid, userId).catch(() => []),
  ]);
  const cropMap = new Map<number, FarmCrop>();
  for (const c of crops) cropMap.set(Number(c.id), c);
  const seeds: Record<string, number> = {};
  for (const r of seedsRes.results ?? []) {
    const key = webCropKey(cropMap.get(Number(r.crop_id)));
    if (key) seeds[key] = Number(r.quantity) || 0;
  }
  const tools: Record<string, number> = {};
  for (const r of toolsRes.results ?? []) tools[String(r.item_id)] = Number(r.quantity) || 0;
  const harvests: Record<string, number> = {};
  for (const r of invRes.results ?? []) {
    const key = webCropKey(cropMap.get(Number(r.crop_id)));
    if (key) harvests[key] = Number(r.quantity) || 0;
  }
  const buffs = Array.from({ length: 12 }, () => false);
  const buffPct = Array.from({ length: 12 }, () => 0);
  const buffGolden = Array.from({ length: 12 }, () => 0);
  for (const b of buffRows) {
    if (Number(b.compost) !== 1 || !Number.isInteger(Number(b.slot))) continue;
    const pct = getFarmCompostBonusPct(b);
    buffs[Number(b.slot)] = true;
    buffPct[Number(b.slot)] = pct;
    buffGolden[Number(b.slot)] = isGoldenFarmCompost(b) ? 1 : 0;
  }
  const hasGoldenHoe = ownedKindsSet.has('GOLDEN_HOE') || ownedKindsSet.has('DIAMOND_HOE');
  const tuning = prefetched?.tuning || await getFarmGameConfig(env.DB, gid);
  const exhibitLandKey = farmPlayer?.land || 'yellow_land';
  const exhibitOptions: any[] = [
    ...statues.map((d: any) => ({ key: d.key, name: d.statueName, quantity: d.quantity, kind: 'golden', image: farmExhibitImagePath(exhibitLandKey, d.key) })),
    ...gmaxStatues.map((d: any) => {
      const key = `${GIGANTAMAX_EXHIBIT_PREFIX}${d.key}`;
      return { key, name: d.statueName, quantity: d.quantity, kind: 'gigantamax', image: farmExhibitImagePath(exhibitLandKey, key) };
    }),
    ...(ownedKindsSet.has('TV') ? [{ key: TV_EXHIBIT_KEY, name: TV_EXHIBIT_DEF.statueName, quantity: 1, kind: 'tv', image: farmExhibitImagePath(exhibitLandKey, TV_EXHIBIT_KEY) }] : []),
  ];
  return {
    id: userId,
    name: name || `成员${userId.slice(-4)}`,
    seniority: Number(seniority) || 0,
    chickenShit: Number(chickenShit) || 0,
    land: farmPlayer?.land || null,
    claimed: !!farmPlayer?.land,
    seeds, tools, crops: harvests, buffs, buffPct, buffGolden,
    ownedToolKinds: Array.from(ownedKindsSet),
    hasGoldenHoe,
    nextCompostPct: hasGoldenHoe ? tuning.goldCompostBonusPct : tuning.normalCompostBonusPct,
    nextCompostMultiplier: hasGoldenHoe ? Math.round((1 + tuning.goldCompostBonusPct / 100) * 100) / 100 : Math.round((1 + tuning.normalCompostBonusPct / 100) * 100) / 100,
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
async function buildWebFarmView(env: Env, gid: string, userId: string, name: string, opts: { crops?: FarmCrop[]; names?: Map<string, string>; consumeNotices?: boolean; exhibitTitle?: string; tuning?: FarmGameConfig; farmPlayer?: any; weatherInfo?: any; visitorMineView?: boolean } = {}): Promise<any> {
  let now = Date.now();
  const prefetchedPlayer = opts.farmPlayer;
  const prefetchedOffline = prefetchedPlayer
    ? Number(prefetchedPlayer.offline_mode) === 1 && Number(prefetchedPlayer.offline_started_at) > 0
    : false;
  const prefetchedWeatherNow = prefetchedOffline ? Number(prefetchedPlayer.offline_started_at) : now;
  // 天气到点切换会更新 farm_plots，因此必须先完成天气结算，再读取地块。
  const ensureWeatherPromise = opts.weatherInfo !== undefined
    ? Promise.resolve(opts.weatherInfo)
    : prefetchedPlayer !== undefined
      ? ensureFarmWeather(env, gid, prefetchedWeatherNow).catch(() => null)
      : null;
  const [crops, farmPlayer, runtimeTuning] = await Promise.all([
    opts.crops ? Promise.resolve(opts.crops) : listFarmCrops(env.DB, gid).catch(() => [] as FarmCrop[]),
    prefetchedPlayer !== undefined ? Promise.resolve(prefetchedPlayer) : getFarmPlayer(env.DB, gid, userId).catch(() => null),
    opts.tuning ? Promise.resolve(opts.tuning) : getFarmGameConfig(env.DB, gid),
  ]);
  if (!farmPlayer?.land) {
    const [player, weatherInfo] = await Promise.all([
      buildWebPlayer(env, gid, userId, name, crops, { farmPlayer, tuning: runtimeTuning }),
      ensureWeatherPromise || ensureFarmWeather(env, gid, now).catch(() => null),
    ]);
    const hasRadio = Array.isArray(player.ownedToolKinds) && player.ownedToolKinds.includes('RADIO');
    return { player, land: null, plots: [], weather: buildWebWeatherInfoFrom(weatherInfo, runtimeTuning, now, hasRadio), timeScale: 1, notices: '' };
  }
  const offlineActive = Number(farmPlayer.offline_mode) === 1 && Number(farmPlayer.offline_started_at) > 0;
  if (offlineActive) now = Number(farmPlayer.offline_started_at);
  const landDef = applyFarmLandTuning(getFarmLand(farmPlayer.land) || FARM_LANDS[0], runtimeTuning);
  const runtimeDisplay = buildFsFarmDisplay({ tuning: runtimeTuning });
  const storedBackgroundKey = normalizeFarmBackgroundKey(farmPlayer.background_key);
  const weatherInfo = await (ensureWeatherPromise || ensureFarmWeather(env, gid, now).catch(() => null));
  const [plotRows, buffRows, backgroundKey] = await Promise.all([
    listFarmPlots(env.DB, gid, userId).catch(() => [] as any[]),
    listFarmPlotBuffs(env.DB, gid, userId).catch(() => [] as FarmPlotBuff[]),
    storedBackgroundKey ? Promise.resolve(storedBackgroundKey) : ensureFarmBackground(env, gid, userId).catch(() => ''),
  ]);
  // 沤肥快照只读一次：判定阶段与玩家状态组装共用。判定成功时原地更新同一批地块对象，
  // 不再二次读 farm_plots；判定不改变沤肥快照。
  await processFarmGiantCandidates(env, gid, userId, landDef, now, crops, plotRows as any, offlineActive, buffRows).catch(() => null);
  const cropMap = new Map<number, FarmCrop>();
  for (const c of crops) cropMap.set(Number(c.id), c);
  const plotMap = new Map<number, any>();
  for (const p of plotRows) plotMap.set(Number(p.slot), p);
  const [player, giantsRes, gmaxRollsRes] = await Promise.all([
    buildWebPlayer(env, gid, userId, name, crops, { buffRows, farmPlayer, tuning: runtimeTuning }),
    env.DB.prepare('SELECT id, base_amount, is_gold, is_gigantamax, reward_multiplier FROM farm_giants WHERE guild_id = ? AND user_id = ?').bind(gid, userId).all<{ id: number; base_amount: number; is_gold: number; is_gigantamax?: number; reward_multiplier?: number }>().catch(() => ({ results: [] as any[] })),
    (plotMap.has(5) || plotMap.has(6))
      ? env.DB.prepare('SELECT block_key, crop_id, plot_ids FROM farm_gigantamax_rolls WHERE guild_id = ? AND user_id = ?').bind(gid, userId).all<{ block_key: string; crop_id: number; plot_ids: string }>().catch(() => ({ results: [] as any[] }))
      : Promise.resolve({ results: [] as any[] }),
  ]);
  if (backgroundKey) player.backgroundKey = backgroundKey;
  const giantMap = new Map<number, { base: number; multiplier: number }>();
  const goldGiantIds = new Set<number>();
  const gigantamaxIds = new Set<number>();
  for (const g of giantsRes.results ?? []) {
    giantMap.set(Number(g.id), { base: Number(g.base_amount) || 0, multiplier: Number(g.reward_multiplier) > 0 ? Number(g.reward_multiplier) : (Number(g.is_gigantamax) === 1 ? runtimeTuning.gigantamaxYieldMultiplier : runtimeTuning.giantYieldMultiplier) });
    if (Number(g.is_gold) === 1) goldGiantIds.add(Number(g.id));
    if (Number(g.is_gigantamax) === 1) gigantamaxIds.add(Number(g.id));
  }
  const giantReps = new Map<number, number>();
  for (let slot = 0; slot < 12; slot++) {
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
  for (const centerSlot of [5, 6]) {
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
  for (let slot = 0; slot < 12; slot++) {
    const p = plotMap.get(slot);
    if (!p || !p.crop_id) {
      const emptyBuffPct = Number(player.buffPct?.[slot] || 0);
      plots.push({ slot, empty: true, buff: !!player.buffs[slot], buffPct: emptyBuffPct, buffMultiplier: emptyBuffPct > 0 ? Math.round((1 + emptyBuffPct / 100) * 100) / 100 : 1, blocked: false, potatoMine: false });
      continue;
    }
    const crop = cropMap.get(Number(p.crop_id));
    if (!crop) {
      const emptyBuffPct = Number(player.buffPct?.[slot] || 0);
      plots.push({ slot, empty: true, buff: !!player.buffs[slot], buffPct: emptyBuffPct, buffMultiplier: emptyBuffPct > 0 ? Math.round((1 + emptyBuffPct / 100) * 100) / 100 : 1, blocked: false, potatoMine: false });
      continue;
    }
    const waterTimes = parseFarmWaterTimes(p.water_times);
    const g = getFarmGrowthForPlot(crop, p, now, landDef);
    const isGiant = Number(p.giant_id) > 0;
    const giantId = Number(p.giant_id) || 0;
    const repSlot = isGiant ? (giantReps.get(giantId) ?? slot) : slot;
    const stolenBy = String(p.stolen_by || '').trim();
    const blocked = Number(p.weather_destroyed) === 1 || Number(p.dry_withered) === 1 || !!stolenBy;
    const bit = 1 << g.stageIndex;
    const buffPct = Number(player.buffPct?.[slot] || 0);
    const plotLand = getFarmPlotLandForCrop(p, landDef);
    const effectiveWeedCount = getFarmEffectiveWeedCount(plotLand, p.weed_mask);
    const weedBonusPct = effectiveWeedCount * (parseFarmPlotLandSnapshot(p.land_snapshot).weedBonusPct ?? 10);
    const giantBaseAmount = giantMap.get(giantId)?.base || 0;
    const isGmaxPlot = isGiant && gigantamaxIds.has(giantId);
    const giantMultiplier = giantMap.get(giantId)?.multiplier || (isGmaxPlot ? runtimeTuning.gigantamaxYieldMultiplier : runtimeTuning.giantYieldMultiplier);
    const buffActive = !!player.buffs[slot];
    const estimated = isGiant ? giantBaseAmount * giantMultiplier : getFarmHarvestAmount(crop, plotLand, {
      weedCount: getFarmEffectiveWeedCount(plotLand, p.weed_mask),
      weedBonusPct: parseFarmPlotLandSnapshot(p.land_snapshot).weedBonusPct ?? 10,
      compost: buffActive,
      compostBonusPct: buffActive ? buffPct : undefined,
      weatherMultiplier: normalizeFarmWeatherHarvestMultiplier(p.weather_harvest_mult),
      fertilizerPct: Number(p.fert_yield_pct) || 0,
    });
    plots.push({
      slot,
      empty: false,
      cropId: webCropKey(crop),
      cropName: crop.name,
      cropRow: webCropRow(crop),
      giantId,
      isGold: isGiant && goldGiantIds.has(giantId),
      isGigantamax: isGmaxPlot,
      gigantamaxYield: isGmaxPlot ? giantBaseAmount * giantMultiplier : 0,
      giantRep: repSlot,
      isGiant,
      giantYield: isGiant ? giantBaseAmount * giantMultiplier : 0,
      buff: buffActive,
      buffPct,
      buffMultiplier: buffActive ? Math.round((1 + buffPct / 100) * 100) / 100 : 1,
      stageIndex: g.stageIndex,
      stage: g.stage,
      stageLabel: FARM_STAGE_LABEL[g.stage],
      dry: !!g.dry && !blocked,
      blocked,
      destroyed: Number(p.weather_destroyed) === 1,
      destroyedReason: stolenBy ? 'stolen' : '',
      dryWithered: Number(p.dry_withered) === 1,
      stolenBy,
      stolenByName: stolenBy ? (names.get(stolenBy) || `成员${stolenBy.slice(-4)}`) : '',
      weatherMult: normalizeFarmWeatherHarvestMultiplier(p.weather_harvest_mult),
      weedCount: effectiveWeedCount,
      weedBonusPct,
      weedAuto: !!plotLand.autoWeed,
      fertPct: Math.max(0, Number(p.fert_yield_pct) || 0),
      estimatedYield: estimated,
      nextAtReal: g.nextAtMs,
      remainRealMs: g.remainMs,
      canWater: !blocked && !isGiant && g.stageIndex < 3 && plotLand.needsWater && waterTimes[g.stageIndex] == null,
      canWeed: !blocked && !isGiant && !plotLand.autoWeed && g.stageIndex < 3 && !(Number(p.weed_mask || 0) & bit),
      gigantamaxNextFertilizerId: gmaxNextFert.get(slot) || null,
      canFertilizeBase: !blocked && !isGiant && g.stageIndex < 3 && !(Number(p.fert_mask || 0) & bit) || !!gmaxNextFert.get(slot),
      canHarvest: !blocked && (isGiant || g.stageIndex >= 3),
      canCompost: !blocked && !isGiant && g.stageIndex >= 2 && !buffActive,
      canUproot: !blocked && !isGiant,
      canClear: blocked,
      potatoMine: Number(p.potato_mine) === 1,
    });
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
        if (!Number.isInteger(n) || n < 0 || n >= 12) continue;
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
  return { player, land: webLandDef(landDef, runtimeDisplay.lands), plots, weather: buildWebWeatherInfoFrom(weatherInfo, runtimeTuning, now, hasRadio), timeScale: 1, exhibit, clearableCount, canBulkClear };
}

function costTextFor(costRows: FarmShopCost[], cropMap: Map<number, FarmCrop>): string {
  if (!costRows.length) return '未配置';
  return costRows.map((c) => {
    const attr = getFarmCropAttributeDef(c.currency);
    if (attr) return `${attr.name} ×${Number(c.quantity) || 0}`;
    const crop = cropMap.get(Number(c.crop_id));
    return `${crop ? crop.name : `作物#${c.crop_id}`} ×${Number(c.quantity) || 0}`;
  }).join(' + ');
}

async function buildWebShopItems(env: Env, gid: string, crops: FarmCrop[], landDef: FarmLandDef | null = null): Promise<any[]> {
  const rows = await listShopItems(env.DB, gid, false, 'farm').catch(() => [] as any[]);
  const costMap = await listFarmShopCosts(env.DB, gid).catch(() => new Map<number, FarmShopCost[]>());
  const cropMap = new Map<number, FarmCrop>();
  for (const c of crops) cropMap.set(Number(c.id), c);
  const out: any[] = [];
  for (const row of rows as any[]) {
    const category = String(row.item_type || '');
    const quote = quoteFarmShopPrice(row, landDef);
    const isRecycle = category === 'FARM_RECYCLE';
    const base = {
      id: String(row.id),
      name: String(row.name || ''),
      category,
      price: isRecycle ? (Number(row.price) || 0) : quote.price,
      jishiPrice: isRecycle ? (Number(row.jishi_price) || 0) : quote.jishiPrice,
      originalPrice: quote.originalPrice,
      originalJishiPrice: quote.originalJishiPrice,
      discountPct: isRecycle ? 0 : quote.discountPct,
      discounted: isRecycle ? false : quote.discounted,
      discountLabel: !isRecycle && quote.discounted
        ? (Number(quote.discountPct) === 50 ? FSFARM_DISPLAY.shop.discountLabel : formatDisplayText(FSFARM_DISPLAY.shop.discountGeneric, { pct: quote.discountPct }))
        : '',
      stock: row.stock == null ? null : Number(row.stock),
      perUserLimit: row.per_user_limit == null ? null : Number(row.per_user_limit),
      limitResetHours: Number(row.limit_reset_hours) || 0,
      enabled: Number(row.enabled) === 1,
      redLandOnly: isRedLandExclusiveFarmItem(row),
      landLocked: isFarmShopItemLockedByLand(row, landDef?.key || ''),
    };
    if (category === 'SEED') {
      const crop = cropMap.get(Number(row.seed_crop_id));
      const key = webCropKey(crop);
      out.push({
        ...base,
        cropId: key,
        description: `长大后：${crop ? crop.name : '未配置作物'}`,
        icon: key ? seedIconForWebKey(key) : `${WEB_ASSET_BASE}/icons/wheat_01_seed.png`,
      });
    } else if (category === 'FARM_TOOL') {
      const toolKind = normalizeFarmToolKind(row.tool_kind);
      const gm = Math.max(0, Math.trunc(Number(row.tool_growth_minutes) || 0));
      const yp = Math.max(0, Math.trunc(Number(row.tool_yield_pct) || 0));
      const effectiveGrowthMinutes = toolKind === 'FERTILIZER' ? getFarmFertilizerGrowthMinutes(landDef, gm) : gm;
      let description = webToolEffect(toolKind, gm, yp, landDef);
      if (isRedLandExclusiveFarmItem(row)) {
        const baseEffect = `基础效果：${formatDisplayText(FSFARM_DISPLAY.tools.effects.FERTILIZER_GROWTH, { minutes: gm })} · ${formatDisplayText(FSFARM_DISPLAY.tools.effects.FERTILIZER_YIELD, { yieldPct: yp })}`;
        description = effectiveGrowthMinutes !== gm && landDef
          ? `${baseEffect}；当前土地生效：${description}。${FSFARM_DISPLAY.shop.redLandExclusiveDesc}`
          : `${baseEffect}。${FSFARM_DISPLAY.shop.redLandExclusiveDesc}`;
      }
      out.push({
        ...base,
        toolKind,
        toolKindLabel: getFarmToolKindLabel(toolKind),
        growthMinutes: effectiveGrowthMinutes,
        rawGrowthMinutes: gm,
        effectiveGrowthMinutes,
        yieldPct: yp,
        description,
        icon: toolIconForRow(row),
      });
    } else if (category === 'FARM_RECYCLE') {
      const costRows = costMap.get(Number(row.id)) || [];
      const rewardSeniority = Math.max(0, Math.trunc(Number(row.reward_seniority) || 0));
      out.push({
        ...base,
        costText: costTextFor(costRows, cropMap),
        rewardSeniority,
        rewardTitle: String(row.name || '永久称号'),
        description: `需求：${costTextFor(costRows, cropMap)}`,
        icon: recycleIcon(costRows),
      });
    }
  }
  return out;
}

async function buildBootstrap(env: Env, gid: string, session: SessionPayload): Promise<any> {
  const crops = await listFarmCrops(env.DB, gid).catch(() => [] as FarmCrop[]);
  const playersRes = await env.DB.prepare('SELECT user_id, land, reland_count FROM farm_players WHERE guild_id = ? ORDER BY claimed_at ASC').bind(gid).all<{ user_id: string; land: string; reland_count?: number }>().catch(() => ({ results: [] as any[] }));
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
    listEffectiveFarmLands(env.DB, gid),
    currentRow?.land ? getEffectiveFarmLand(env.DB, gid, currentRow.land) : Promise.resolve(null),
  ]);
  const currentOwnedKinds = await listOwnedFarmToolKinds(env, gid, session.uid).catch(() => new Set<string>());
  const [weather, giantProbability, visitCfg, weatherCfg, shopItems] = await Promise.all([
    webWeatherInfo(env, gid, Date.now(), currentOwnedKinds.has('RADIO')),
    getFarmGiantProbability(env.DB, gid).catch(() => 5),
    getFarmVisitConfig(env.DB, gid).catch(() => ({ cooldown_minutes: 60 })),
    getFarmWeatherConfig(env.DB, gid).catch(() => ({ rotation_minutes: 60, weights: {} as Record<string, number> })),
    buildWebShopItems(env, gid, crops, currentLand),
  ]);
  const relandCount = normalizeFarmRelandCount(currentRow?.reland_count);
  const nextRelandCost = getFarmRelandCost(relandCount);
  const visitCooldownMinutes = Number.isFinite(Number(visitCfg.cooldown_minutes)) ? Math.max(0, Math.trunc(Number(visitCfg.cooldown_minutes))) : 60;
  const tuning = await getFarmGameConfig(env.DB, gid);
  const runtimeDisplay = buildFsFarmDisplay({ visitCooldownMinutes, tuning });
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
      weatherRotationMinutes: Math.max(1, Number(weatherCfg.rotation_minutes) || 60),
      weatherWeights: weatherCfg.weights || {},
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
    isOwner: false,
  };
}

async function buildVisitPayload(env: Env, gid: string, visit: any): Promise<any> {
  const [names, crops, rows, tuning] = await Promise.all([
    getDisplayNames(env, gid, [String(visit.owner_id), String(visit.visitor_id)]),
    listFarmCrops(env.DB, gid).catch(() => [] as FarmCrop[]),
    listShopItems(env.DB, gid, false, 'farm').catch(() => [] as any[]),
    getFarmGameConfig(env.DB, gid),
  ]);
  const ownerName = names.get(String(visit.owner_id)) || `成员${String(visit.owner_id).slice(-4)}`;
  const visitorName = names.get(String(visit.visitor_id)) || `成员${String(visit.visitor_id).slice(-4)}`;
  const [host, visitorBase] = await Promise.all([
    buildWebFarmView(env, gid, String(visit.owner_id), ownerName, { crops, names, exhibitTitle: FSFARM_DISPLAY.visit.exhibitTitle, tuning, visitorMineView: true }),
    buildWebPlayer(env, gid, String(visit.visitor_id), visitorName, crops, { tuning }),
  ]);
  const itemMap = new Map<string, any>();
  for (const r of rows as any[]) itemMap.set(String(r.id), r);
  const toolsView: any[] = [];
  let wheelbarrowCount = 0;
  let goldenWheelbarrowCount = 0;
  for (const [itemId, qty] of Object.entries(visitorBase.tools || {})) {
    if (!(Number(qty) > 0)) continue;
    const row = itemMap.get(String(itemId));
    if (!row) continue;
    const toolKind = normalizeFarmToolKind(row.tool_kind);
    if (toolKind === 'WHEELBARROW') wheelbarrowCount += Number(qty) || 0;
    if (toolKind === 'GOLDEN_WHEELBARROW') goldenWheelbarrowCount += Number(qty) || 0;
    const rawGrowthMinutes = Math.max(0, Math.trunc(Number(row.tool_growth_minutes) || 0));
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
      yieldPct: Math.max(0, Math.trunc(Number(row.tool_yield_pct) || 0)),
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
      ownerName, remaining: Number(visit.remaining) || 0, maxInteractions: getFarmVisitMaxInteractions(visit), createdAt: visit.created_at,
      message: String(visit.visitor_message || ''),
      canLeaveMessage: canVisitorLeaveFarmMessage(visit) && String(visit.visitor_message || '') === '',
    },
    host,
    visitor,
  };
}

async function resolveCropId(env: Env, gid: string, webCropId: unknown): Promise<number | null> {
  const crops = await listFarmCrops(env.DB, gid).catch(() => [] as FarmCrop[]);
  const want = String(webCropId || '');
  for (const c of crops) if (webCropKey(c) === want) return Number(c.id);
  const n = Number(want);
  if (Number.isInteger(n) && crops.some((c) => Number(c.id) === n)) return n;
  return null;
}

async function handleFarmAction(env: Env, gid: string, userId: string, b: Record<string, unknown>, sessionName = ''): Promise<Response> {
  const player = await getFarmPlayer(env.DB, gid, userId).catch(() => null);
  if (!player?.land) return errResp('请先认领土地', 400);
  const offlineActive = Number(player.offline_mode) === 1 && Number(player.offline_started_at) > 0;
  if (offlineActive) return errResp(FARM_OFFLINE_BLOCK_MESSAGE);
  let actorName = String(sessionName || '').trim();
  let actionWeatherInfo: any = undefined;
  const finish = async (payload: Record<string, unknown>): Promise<Response> => {
    const freshPlayerPromise = getFarmPlayer(env.DB, gid, userId).catch(() => null);
    if (!actorName) {
      const names = await getDisplayNames(env, gid, [userId]).catch(() => new Map<string, string>());
      actorName = names.get(userId) || sessionName || `成员${userId.slice(-4)}`;
    }
    // 动作可能由共享规则触发 onFarmCropPlanted/onFarmGiantFormed 并更新 background_key，不能复用动作前的玩家快照。
    const freshPlayer = await freshPlayerPromise;
    const [farmView, notices] = await Promise.all([
      buildWebFarmView(env, gid, userId, actorName, { farmPlayer: freshPlayer, ...(actionWeatherInfo !== undefined ? { weatherInfo: actionWeatherInfo } : {}) }),
      consumeVisitNoticesSafe(env, gid, userId).catch(() => ''),
    ]);
    return okResp({ ...payload, farm: { ...farmView, notices } });
  };
  const action = String(b.action || '');
  // 金水壶 / 金手套：复用指令版批量照料（逐块按单株规则，持有不消耗）
  if (action === 'water_all' || action === 'weed_all') {
    const r = action === 'water_all'
      ? await waterAllFarmPlots(env, gid, userId)
      : await weedAllFarmPlots(env, gid, userId);
    return r.ok ? await finish({ message: r.message }) : errResp(r.message);
  }
  if (action === 'clear_all') {
    const r = await clearAllDamagedFarmPlots(env, gid, userId);
    return r.ok ? await finish({ message: r.message, cleared: r.cleared ?? 0, slots: r.slots ?? [] }) : errResp(r.message);
  }
  if (action === 'compost_all') {
    if (b.confirm !== true) return errResp('一键沤肥需要二次确认');
    const r = await compostAllEligibleFarmPlots(env, gid, userId);
    return r.ok ? await finish({ message: r.message, composted: r.composted ?? 0 }) : errResp(r.message);
  }
  if (action === 'harvest_all') {
    const r = await harvestAllFruitingFarmPlots(env, gid, userId);
    return r.ok ? await finish({ message: r.message, harvested: r.harvested ?? 0 }) : errResp(r.message);
  }
  if (action === 'fertilize_all') {
    const itemId = Number(b.itemId);
    if (!Number.isInteger(itemId) || itemId <= 0) return errResp('肥料不存在');
    const r = await fertilizeAllFarmPlots(env, gid, userId, itemId);
    return r.ok ? await finish({ message: r.message, applied: r.applied ?? 0 }) : errResp(r.message);
  }
  if (action === 'plant_all') {
    const cropId = await resolveCropId(env, gid, b.cropId);
    if (!cropId) return errResp('作物不存在');
    const r = await plantAllEmptyFarmPlots(env, gid, userId, cropId);
    return r.ok ? await finish({ message: r.message, planted: r.planted ?? 0 }) : errResp(r.message);
  }
  const slot = Number(b.slot);
  if (!Number.isInteger(slot) || slot < 0 || slot >= 12) return errResp('未知地块');
  const now = Date.now();
  actionWeatherInfo = await ensureFarmWeather(env, gid, now).catch(() => null);
  // 各操作在内部只结算其需要的规则（采收/施肥会自行判定巨大化）；这里不再对每个动作重复全田扫描。
  if (action === 'place_mine') {
    const r = await placePotatoMine(env, gid, userId, slot);
    return r.ok ? await finish({ message: r.message }) : errResp(r.message);
  }
  if (action === 'plant') {
    const cropId = await resolveCropId(env, gid, b.cropId);
    if (!cropId) return errResp('作物不存在');
    const r = await plantFarmCropWithSeed(env, gid, userId, slot, cropId);
    if (!r.ok) return errResp(r.error || '播种失败');
    const crop = await env.DB.prepare('SELECT name FROM farm_crops WHERE id = ? AND guild_id = ?').bind(cropId, gid).first<{ name: string }>().catch(() => null);
    return await finish({ message: `播种成功：${crop?.name || '作物'}，已消耗 1 粒对应种子` });
  }
  if (action === 'clear') {
    const plot = await getFarmPlot(env.DB, gid, userId, slot).catch(() => null);
    if (!plot) return errResp('这块地没有作物');
    const blocked = Number(plot.weather_destroyed) === 1 || Number(plot.dry_withered) === 1 || !!String(plot.stolen_by || '').trim();
    if (!blocked) return errResp('当前地块不需要清理');
    await env.DB.prepare('DELETE FROM farm_plots WHERE id = ? AND guild_id = ? AND user_id = ? AND (weather_destroyed = 1 OR dry_withered = 1 OR stolen_by <> ?)').bind(plot.id, gid, userId, '').run();
    return await finish({ message: '已清理地块，可以重新播种；翻地沤肥加成保留' });
  }
  if (action === 'harvest') {
    const r = await harvestFarmPlot(env, gid, userId, slot);
    if (!r.ok) return errResp(r.error || '采收失败');
    if (r.gigantamax) {
      const statue = r.gigantamaxStatue ? `；额外获得「${r.gigantamaxStatue.name}」×1（已放入极巨化雕像仓库，当前持有×${r.gigantamaxStatue.quantity}）` : '';
      return await finish({ message: `采收极巨化作物成功：${r.crop?.name || '作物'} ×${r.amount}，已放入仓库${statue}`, gigantamax: true, gigantamaxStatue: r.gigantamaxStatue || null });
    }
    if (r.gold) {
      const statue = r.goldStatue ? `；额外获得「${r.goldStatue.name}」×1（已放入雕像仓库，当前持有×${r.goldStatue.quantity}）` : '';
      return await finish({ message: `采收金巨大化作物成功：${r.crop?.name || '作物'} ×${r.amount}，已放入仓库${statue}`, gold: true, goldStatue: r.goldStatue || null });
    }
    return await finish({ message: `采收成功：${r.crop?.name || '作物'} ×${r.amount}，已放入仓库${r.giant ? '（巨大化作物）' : ''}` });
  }
  if (action === 'water') {
    const r = await waterFarmPlot(env, gid, userId, slot);
    return r.ok ? await finish({ message: r.message }) : errResp(r.message);
  }
  if (action === 'weed') {
    const r = await weedFarmPlot(env, gid, userId, slot);
    return r.ok ? await finish({ message: r.message }) : errResp(r.message);
  }
  if (action === 'compost') {
    const r = await compostFarmPlot(env, gid, userId, slot);
    return r.ok ? await finish({ message: r.message }) : errResp(r.message);
  }
  if (action === 'uproot') {
    const r = await uprootFarmPlot(env, gid, userId, slot);
    return r.ok ? await finish({ message: r.message }) : errResp(r.message);
  }
  if (action === 'fertilize') {
    const itemId = Number(b.itemId);
    if (!Number.isFinite(itemId)) return errResp('未知肥料');
    const r = await useFarmFertilizer(env, gid, userId, slot, itemId);
    return r.ok ? await finish({ message: r.message }) : errResp(r.message);
  }
  return errResp('未知操作');
}

async function handleAdminConfig(env: Env, gid: string, b: Record<string, unknown>): Promise<Response> {
  if (b.giantProbabilityPct !== undefined) {
    const r = await saveFarmGiantProbability(env, gid, b.giantProbabilityPct);
    if (!r.ok) return errResp(r.error || '保存巨大化概率失败');
  }
  if (b.visitCooldownMinutes !== undefined) {
    const r = await saveFarmVisitConfig(env, gid, b.visitCooldownMinutes);
    if (!r.ok) return errResp(r.error || '保存拜访冷却失败');
  }
  if (b.weatherRotationMinutes !== undefined || b.weatherWeights !== undefined) {
    const cur = await getFarmWeatherConfig(env.DB, gid).catch(() => ({ rotation_minutes: 60, weights: {} as Record<string, number> }));
    const weights: Record<string, number> = { ...(cur.weights || {}) };
    if (b.weatherWeights && typeof b.weatherWeights === 'object') {
      for (const w of FARM_WEATHERS) {
        const raw = (b.weatherWeights as Record<string, unknown>)[w.key];
        if (raw !== undefined) weights[w.key] = Number(raw);
      }
    }
    const rotation = b.weatherRotationMinutes !== undefined ? Number(b.weatherRotationMinutes) : Number(cur.rotation_minutes) || 60;
    const r = await saveFarmWeatherConfig(env, gid, { rotation_minutes: rotation, weights });
    if (!r.ok) return errResp(r.error || '保存天气配置失败');
  }
  return okResp({ message: '农场设置已保存，Discord 指令版同步生效' });
}

async function handleAdminWeather(env: Env, gid: string, b: Record<string, unknown>): Promise<Response> {
  const weather = String(b.weather || '');
  if (!FARM_WEATHERS.some((w) => w.key === weather)) return errResp('未知天气');
  const now = Date.now();
  await ensureFarmWeather(env, gid, now).catch(() => null);
  await applyFarmWeatherToGuild(env, gid, weather as any, now);
  const cfg = await getFarmWeatherConfig(env.DB, gid).catch(() => ({ rotation_minutes: 60, weights: {} as Record<string, number> }));
  const rotation = Math.max(1, Number(cfg.rotation_minutes) || 60);
  await env.DB.prepare("UPDATE farm_weather_state SET current_weather = ?, last_switch_at = ?, next_switch_at = ?, updated_at = datetime('now') WHERE guild_id = ?").bind(weather, now, now + rotation * 60000, gid).run();
  const def = getFarmWeatherDef(weather);
  return okResp({ message: `天气已切换为${def.name}`, weather: await webWeatherInfo(env, gid, now) });
}

/** 处理 /FSfarm/api/* 请求 */
export async function handleFsFarmApi(request: Request, env: Env, url: URL): Promise<Response> {
  const path = url.pathname.replace(/^\/FSfarm\/api\/?/, '');
  const method = request.method || 'GET';
  // 公开显示清单：无需登录、不读数据库、不含任何会话/玩家/余额数据
  if (path === 'ui' && method === 'GET') {
    const gid = gidOf(env);
    const [visitCfg, tuning] = await Promise.all([getFarmVisitConfig(env.DB, gid).catch(() => ({ cooldown_minutes: 60 })), getFarmGameConfig(env.DB, gid)]);
    return okResp({ display: buildFsFarmDisplay({ visitCooldownMinutes: visitCfg.cooldown_minutes, tuning }) });
  }
  const session = await getAnySession(request, env);
  if (!session) return errResp('未登录', 401);
  const gid = gidOf(env);
  const uid = session.uid;
  let body: Record<string, unknown> = {};
  if (method === 'POST') {
    try { body = (await request.json()) as Record<string, unknown>; } catch { return errResp('请求体格式错误'); }
  }
  try {
    if (path === 'bootstrap' && method === 'GET') {
      const data = await buildBootstrap(env, gid, session);
      // buildBootstrap 内部不能拿 request 计算管理员身份，这里补上 owner 标记
      const mod = await getSession(request, env).catch(() => null);
      data.isOwner = !!(mod && mod.ok && mod.moderator.role === 'owner');
      return okResp(data);
    }
    if (path === 'farm' && method === 'GET') {
      // 仅当前登录用户打开自己的农场时触发红土地每日肥料发放；拜访东道主不走这里
      const sessionName = String(session.name || '').trim();
      const namePromise = sessionName
        ? Promise.resolve(sessionName)
        : getDisplayNames(env, gid, [uid]).catch(() => new Map<string, string>()).then((m) => m.get(uid) || session.name || `成员${uid.slice(-4)}`);
      const noticesPromise = consumeVisitNoticesSafe(env, gid, uid).catch(() => '');
      const farmPlayer = await getFarmPlayer(env.DB, gid, uid).catch(() => null);
      const dailyGrantInfo = await ensureDailyRedFertilizerGrant(env, gid, uid, Date.now(), farmPlayer).catch(() => null);
      const dailyGrant = farmDailyFertilizerGrantMessage(dailyGrantInfo);
      const name = await namePromise;
      const [view, notices] = await Promise.all([
        buildWebFarmView(env, gid, uid, name, { farmPlayer }),
        noticesPromise,
      ]);
      return okResp({ ...view, notices, dailyGrant });
    }
    if (path === 'farm/action' && method === 'POST') return await handleFarmAction(env, gid, uid, body, session.name || '');
    if (path === 'player/claim' && method === 'POST') {
      const existing = await getFarmPlayer(env.DB, gid, uid).catch(() => null);
      if (existing?.land) return errResp('你已经认领过土地了');
      const landKey = String(body.landKey || '');
      if (!FARM_LANDS.some((l) => l.key === landKey)) return errResp('未知土地类型');
      const ok = await claimFarmLand(env.DB, gid, uid, landKey);
      if (!ok) return errResp('认领失败，可能已经认领过土地');
      const land = await getEffectiveFarmLand(env.DB, gid, landKey) || FARM_LANDS[0];
      return okResp({ message: `已认领${land.name}，开始种地吧`, farm: await buildWebFarmView(env, gid, uid, session.name || `成员${uid.slice(-4)}`) });
    }
    if ((path === 'shop/buy' || path === 'shop/recycle') && method === 'POST') {
      const itemId = Number(body.itemId);
      if (!Number.isFinite(itemId)) return errResp('未知商品');
      const r = body.quantity !== undefined && body.quantity !== null
        ? await purchaseFarmShopBulk(env, gid, uid, itemId, body.quantity)
        : await purchaseFarmShopItem(env, gid, uid, itemId);
      return r.ok ? okResp({ message: r.message }) : errResp(r.message);
    }
    if (path === 'visit/start' && method === 'POST') {
      const ownerId = String(body.ownerId || '');
      if (!ownerId) return errResp('请选择拜访对象');
      const r = await startFarmVisit(env, gid, uid, ownerId);
      if (!r.ok || !r.visit) return errResp(r.message || '无法发起拜访');
      const ownerName = (await getDisplayNames(env, gid, [ownerId])).get(ownerId) || `成员${ownerId.slice(-4)}`;
      return okResp({ visitId: r.visit.id, message: `已进入 ${ownerName} 的土地，本次最多互动 ${getFarmVisitMaxInteractions(r.visit)} 次` });
    }
    if (path === 'visit' && method === 'GET') {
      const visitId = Number(url.searchParams.get('visitId') || 0);
      const visit = await getFarmVisit(env.DB, visitId);
      if (!visit || visit.guild_id !== gid) return errResp('拜访记录不存在，请重新发起拜访');
      if (String(visit.visitor_id) !== String(uid)) return errResp('只有发起本次拜访的人可以查看');
      return okResp(await buildVisitPayload(env, gid, visit));
    }
    if (path === 'visit/action' && method === 'POST') {
      const visitId = Number(body.visitId);
      const slot = Number(body.slot);
      const action = String(body.action || '');
      if (!Number.isInteger(slot) || slot < 0 || slot >= 12) return errResp('未知地块');
      let r: { ok: boolean; message: string; stolen?: number; mineTriggered?: boolean; mineFee?: number };
      if (action === 'water' || action === 'weed') r = await performFarmVisitAction(env, gid, visitId, uid, slot, action);
      else if (action === 'fertilize') {
        const itemId = Number(body.itemId);
        if (!Number.isFinite(itemId)) return errResp('未知肥料');
        r = await performFarmVisitFertilize(env, gid, visitId, uid, slot, itemId);
      } else if (action === 'steal') r = await performFarmVisitSteal(env, gid, visitId, uid, slot);
      else return errResp('未知互动');
      if (!r.ok) return errResp(r.message || '互动失败');
      if (r.mineTriggered) return okResp({ message: r.message, mineTriggered: true, mineFee: r.mineFee ?? 0 });
      const visit = await getFarmVisit(env.DB, visitId);
      if (!visit) return errResp('拜访记录不存在，请重新发起拜访');
      const message = await humanizeMentions(env, gid, r.message);
      return okResp({ message, ...(r.stolen !== undefined ? { stolen: r.stolen } : {}), ...(await buildVisitPayload(env, gid, visit)) });
    }
    if (path === 'visit/message' && method === 'POST') {
      const visitId = Number(body.visitId);
      if (!Number.isInteger(visitId) || visitId <= 0) return errResp('拜访记录不存在');
      const r = await leaveFarmVisitMessage(env, gid, visitId, uid, body.message);
      if (!r.ok) return errResp(r.error || '留言保存失败，请稍后重试');
      return okResp({ saved: !!r.saved, text: r.text || '', message: r.message || '' });
    }
    if (path === 'land/change' && method === 'POST') {
      const landKey = String(body.landKey || '');
      const r = await changeFarmLand(env, gid, uid, landKey);
      if (!r.ok) {
        const status = r.code === 'conflict' ? 409 : 400;
        return jsonResp({ ok: false, error: r.message, code: r.code, balance: r.balance }, status);
      }
      return okResp({ message: r.message, balance: r.balance, landKey: r.land?.key || landKey });
    }
    if (path === 'exhibit' && method === 'POST') {
      const r = await setGoldenExhibit(env, gid, uid, body.key);
      if (!r.ok) return errResp(r.message);
      const farm = await buildWebFarmView(env, gid, uid, session.name || `成员${uid.slice(-4)}`, { exhibitTitle: FSFARM_DISPLAY.farm.exhibit.title });
      return okResp({ message: r.message, exhibitKey: r.key || '', farm });
    }
    if (path === 'offline/toggle' && method === 'POST') {
      const r = await toggleFarmOffline(env, gid, uid);
      if (!r.ok) return errResp(r.message);
      return okResp({ active: r.active, offlineStartedAt: r.active ? r.startedAt ?? null : null, message: r.message, durationMs: r.durationMs ?? 0, periods: r.periods ?? 0, rewards: r.rewards ?? [], rewardText: r.rewardText ?? '', showPopup: !!r.showPopup });
    }
    if (path === 'admin/config' && method === 'POST') {
      const owner = await requireOwner(request, env);
      if (!owner.ok) return errResp(owner.error, owner.status);
      return await handleAdminConfig(env, gid, body);
    }
    if (path === 'admin/weather' && method === 'POST') {
      const owner = await requireOwner(request, env);
      if (!owner.ok) return errResp(owner.error, owner.status);
      return await handleAdminWeather(env, gid, body);
    }
    return errResp('接口不存在', 404);
  } catch (e) {
    console.error('[fsfarm] api error', e);
    return errResp('服务器内部错误', 500);
  }
}

async function humanizeMentions(env: Env, gid: string, text: string): Promise<string> {
  if (!text) return '';
  const ids = Array.from(new Set(Array.from(text.matchAll(/<@!?(\d+)>/g)).map((m) => m[1])));
  if (!ids.length) return text;
  const names = await getDisplayNames(env, gid, ids).catch(() => new Map<string, string>());
  return text.replace(/<@!?(\d+)>/g, (_m, id) => `@${names.get(String(id)) || `成员${String(id).slice(-4)}`}`);
}

async function consumeVisitNoticesSafe(env: Env, gid: string, uid: string): Promise<string> {
  const text = await consumeFarmVisitNotices(env, gid, uid).catch(() => '');
  return humanizeMentions(env, gid, text);
}
