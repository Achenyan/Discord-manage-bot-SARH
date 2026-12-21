/** FS农场网页 API · 网页字段映射与昵称解析。 */
import { upsertUser } from '../../db';
import { discordApi } from '../../discord';
import { DEFAULT_FARM_GAME_CONFIG, FarmGameConfig, getFarmGameConfig } from '../../farm-config';
import { FarmShopCost } from '../../farmshop';
import { FSFARM_DISPLAY, formatDisplayText } from '../../fsfarm-display';
import { Env } from '../../types';
import { normalizeFarmToolKind } from '../catalog';
import { FarmCrop, parseFarmCropAttributes } from '../crops';
import { FarmLandDef, getFarmFertilizerGrowthMinutes } from '../foundation';
import { FARM_CROP_DISPLAY_META } from '../crop-display-meta';
import { FARM_CROP_REGISTRY, FARM_CROP_ROW_COUNT } from '../crop-registry';
import { getFarmOrnamentalFruitIconPath, getFarmOrnamentalSeedIconPath, getFarmOrnamentalStem, isFarmOrnamentalCrop } from '../ornamental';
import { FARM_WEATHERS, ensureFarmWeather, getFarmRadioForecast, getFarmWeatherDef } from '../weather';
import { farmExhibitImagePath } from '../../farm-exhibit';
import { getFarmWorkshopProductDef } from '../workshop-recipes';
const DEFAULT_GUILD_ID = '1512169941921562705';
export const WEB_ASSET_BASE = '/FSfarm/assets';

export function gidOf(env: Env): string { return env.GUILD_ID || DEFAULT_GUILD_ID; }
export function jsonResp(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}
export function okResp(data: Record<string, unknown> = {}): Response { return jsonResp({ ok: true, ...data }); }
export function errResp(message: string, status = 400): Response { return jsonResp({ ok: false, error: message }, status); }

export function webCropKey(crop: { id: number; name: string } | undefined | null): string {
  if (!crop) return '';
  const known = FARM_CROP_DISPLAY_META[crop.name];
  return known ? known.key : `crop_${crop.id}`;
}
export function webCropRow(crop: { id: number; name: string } | undefined | null): number {
  if (!crop) return 0;
  const known = FARM_CROP_DISPLAY_META[crop.name];
  return known ? known.row : Math.max(0, (Number(crop.id) - 1) % FARM_CROP_ROW_COUNT);
}
/** 网页作物 key → 实际果实/种子图片文件名（小麦、番茄的果实文件名并非 key.png） */
const WEB_CROP_ICON_FILES: Record<string, { seed: string; fruit: string }> = Object.fromEntries(
  FARM_CROP_REGISTRY.map((c) => [c.key, { seed: c.iconSeed, fruit: c.iconFruit }]),
);
export function seedIconForWebKey(key: string): string {
  const file = WEB_CROP_ICON_FILES[key]?.seed;
  return file ? `${WEB_ASSET_BASE}/icons/${file}` : FSFARM_DISPLAY.assets.icons.seedFallback;
}
function fruitIconForWebKey(key: string): string {
  const file = WEB_CROP_ICON_FILES[key]?.fruit;
  return file ? `${WEB_ASSET_BASE}/icons/${file}` : FSFARM_DISPLAY.assets.icons.fruitFallback;
}
export function toolIconForRow(row: any): string {
  const kind = normalizeFarmToolKind(row.tool_kind);
  const icons = FSFARM_DISPLAY.assets.icons;
  const name = String(row.name || '');
  if (name.includes('腐烂花朵')) return '/FSfarm/assets/ornamental/rotten_flower.png';
  if (Number(row.id) === 50 || name.includes('史丹利')) return icons.stanleyFertilizer;
  if (kind === 'WHEELBARROW') return icons.wheelbarrow;
  if (kind === 'GOLDEN_HOE') return icons.goldenHoe;
  if (kind === 'DIAMOND_HOE') return icons.diamondHoe;
  if (kind === 'POTATO_MINE') return icons.potatoMine;
  if (kind === 'HERBICIDE_SPRAY') return icons.herbicideSpray;
  if (kind === 'KOUJIAO_SAKE') return icons.koujiaoSake;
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
export function webToolEffect(kind: string, growthMinutes = 0, yieldPct = 0, landDef: FarmLandDef | null | undefined = null): string {
  const toolEffects = FSFARM_DISPLAY.tools.effects as Record<string, string>;
  if (kind === 'WHEELBARROW' || kind === 'GOLDEN_HOE' || kind === 'DIAMOND_HOE' || kind === 'GOLDEN_WATERING_CAN' || kind === 'GOLDEN_GLOVES' || kind === 'GOLDEN_WHEELBARROW' || kind === 'GOLDEN_SHOVEL'
    || kind === 'POTATO_MINE' || kind === 'HERBICIDE_SPRAY' || kind === 'KOUJIAO_SAKE'
    || kind === 'RADIO' || kind === 'MOWER' || kind === 'BASIN' || kind === 'SEED_BAG' || kind === 'TV') {
    return toolEffects[kind] || '';
  }
  if (kind === 'FERTILIZER') {
    const raw = Math.max(0, Number(growthMinutes) || 0);
    const effective = getFarmFertilizerGrowthMinutes(landDef, raw);
    const yp = Math.trunc(Number(yieldPct) || 0);
    const parts: string[] = [];
    if (effective > 0) parts.push(formatDisplayText(toolEffects.FERTILIZER_GROWTH || '', { minutes: effective }));
    if (yp > 0) parts.push(formatDisplayText(toolEffects.FERTILIZER_YIELD || '', { yieldPct: yp }));
    if (yp < 0) parts.push(`产量降低 ${Math.abs(yp)}%`);
    let text = parts.length ? parts.join(' · ') : (toolEffects.FERTILIZER_NONE || '');
    if (raw > 0 && effective !== raw && landDef && Number(landDef.fertilizerGrowthMultiplier) !== 1) {
      text += formatDisplayText(toolEffects.FERTILIZER_BLACK_NOTE || '', { land: landDef.name });
    }
    return text;
  }
  return toolEffects.FERTILIZER_NONE || '';
}
export function recycleIcon(rows: FarmShopCost[]): string {
  const product = rows.find((c) => String(c.product_key || '').trim());
  if (product?.product_key) return getFarmWorkshopProductDef(product.product_key)?.icon || `${WEB_ASSET_BASE}/icons/wheat_sheaf.png`;
  const exhibit = rows.find((c) => String(c.exhibit_key || '').trim());
  if (exhibit?.exhibit_key) return farmExhibitImagePath('yellow_land', exhibit.exhibit_key);
  const text = rows.map((c) => String(c.currency || '')).join(' ');
  if (text.includes('staple')) return `${WEB_ASSET_BASE}/icons/wheat_sheaf.png`;
  if (text.includes('fruit')) return `${WEB_ASSET_BASE}/icons/watermelon.png`;
  if (text.includes('vegetable')) return `${WEB_ASSET_BASE}/icons/cabbage.png`;
  return `${WEB_ASSET_BASE}/icons/wheat_sheaf.png`;
}

export function webLandDef(land: FarmLandDef, uiLands?: Record<string, any>): any {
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
export function webCropDef(crop: FarmCrop): any {
  const key = webCropKey(crop);
  const harvestAmount = Math.max(0, Math.trunc(Number(crop.harvest_amount) || 0));
  const ornamental = isFarmOrnamentalCrop(crop);
  return {
    id: key,
    name: crop.name,
    growMinutes: ornamental
      ? [Number(crop.grow_seed_minutes) || 0, Number(crop.grow_seedling_minutes) || 0, Number(crop.grow_growing_minutes) || 0, Number(crop.grow_flowering_minutes) || 0, Number(crop.grow_wither_minutes) || 0]
      : [Number(crop.grow_seedling_minutes) || 0, Number(crop.grow_growing_minutes) || 0, Number(crop.grow_flowering_minutes) || 0],
    harvestAmount,
    giantBaseYield: harvestAmount * 4,
    attributes: parseFarmCropAttributes(crop.attributes),
    spriteRow: webCropRow(crop),
    emoji: crop.emoji || '',
    seedIcon: ornamental ? getFarmOrnamentalSeedIconPath(crop) : (key ? seedIconForWebKey(key) : FSFARM_DISPLAY.assets.icons.seedFallback),
    fruitIcon: ornamental ? getFarmOrnamentalFruitIconPath(crop) : (key ? fruitIconForWebKey(key) : FSFARM_DISPLAY.assets.icons.fruitFallback),
    ornamental,
    fruitName: crop.fruit_name || '',
    costKey: ornamental ? getFarmOrnamentalStem(crop) : key,
  };
}
export function webWeatherDefs(tuning: FarmGameConfig = DEFAULT_FARM_GAME_CONFIG): Record<string, { name: string; effectText: string }> {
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
export function buildWebWeatherInfoFrom(info: any, tuning: FarmGameConfig, now: number, hasRadio = false, radioErrorReductionPct = 0): any {
  const def = info?.weather || getFarmWeatherDef('cloudy');
  const actualNext = info?.nextWeather || getFarmWeatherDef('cloudy');
  const rotationMinutes = Math.max(1, Number(info?.rotationMinutes) || 60);
  const nextSwitchAt = Number(info?.nextSwitchAt) || (now + rotationMinutes * 60000);
  const effectText = webWeatherDefs(tuning)[def.key]?.effectText || def.effectText;
  const forecast = hasRadio ? getFarmRadioForecast(actualNext, Math.random, radioErrorReductionPct) : null;
  return {
    key: def.key, name: def.name, effectText,
    nextWeather: { key: actualNext.key, name: actualNext.name },
    forecastName: forecast ? forecast.name : '',
    hasRadio: !!hasRadio,
    rotationMinutes, lastSwitchAt: nextSwitchAt - rotationMinutes * 60000, nextSwitchAt,
  };
}

export async function webWeatherInfo(env: Env, gid: string, now = Date.now(), hasRadio = false, prefetched?: { info?: any; tuning?: FarmGameConfig }): Promise<any> {
  const infoPromise = prefetched && Object.prototype.hasOwnProperty.call(prefetched, 'info')
    ? Promise.resolve(prefetched.info)
    : ensureFarmWeather(env, gid, now, prefetched?.tuning).catch(() => null);
  const tuningPromise = prefetched?.tuning
    ? Promise.resolve(prefetched.tuning)
    : getFarmGameConfig(env.DB, gid);
  const [info, tuning] = await Promise.all([infoPromise, tuningPromise]);
  return buildWebWeatherInfoFrom(info, tuning, now, hasRadio);
}

/** 解析玩家昵称：先查本站 users 缓存，缺失的用 bot 读取一次服务器成员列表并回写缓存，最后回退短 ID */
export async function getDisplayNames(env: Env, gid: string, ids: string[]): Promise<Map<string, string>> {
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
