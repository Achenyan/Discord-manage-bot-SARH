/** FS农场 · 网页版自动背景：持久化最近一次触发的作物背景 */
import type { Env } from './types';
import { FARM_BACKGROUND_PRIORITY_KEYS, FARM_CROP_REGISTRY, farmCropNameForBackgroundKey, type FarmBackgroundKey as CropBackgroundKey } from './farm/crop-registry';

export type FarmBackgroundKey = '' | CropBackgroundKey;
/** 同时满足或首次补检测时的固定优先级 */
export const FARM_BACKGROUND_PRIORITY: Array<CropBackgroundKey> = [...FARM_BACKGROUND_PRIORITY_KEYS];
const BACKGROUND_BY_CROP: Record<string, CropBackgroundKey> = Object.fromEntries(
  FARM_CROP_REGISTRY.filter((c) => c.backgroundKey).map((c) => [c.name, c.backgroundKey!]),
);
/** 同类作物在土有效地块数量严格超过该值触发 */
export const FARM_BACKGROUND_COUNT_THRESHOLD = 10;

export function farmBackgroundKeyForCropName(name: unknown): FarmBackgroundKey {
  return BACKGROUND_BY_CROP[String(name ?? '').trim()] || '';
}

export function normalizeFarmBackgroundKey(key: unknown): FarmBackgroundKey {
  const k = String(key ?? '');
  return (FARM_BACKGROUND_PRIORITY as string[]).includes(k) ? (k as CropBackgroundKey) : '';
}

async function setFarmBackground(env: Env, guildId: string, userId: string, key: FarmBackgroundKey): Promise<boolean> {
  if (!key) return false;
  const r = await env.DB.prepare("UPDATE farm_players SET background_key = ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND COALESCE(background_key, '') <> ?").bind(key, guildId, userId, key).run();
  return Number((r?.meta as { changes?: number } | undefined)?.changes ?? 0) > 0;
}

/** 巨大化形成（普通/金）时立即触发；后排队的其他作物触发会自然覆盖 */
export async function onFarmGiantFormed(env: Env, guildId: string, userId: string, cropName: unknown): Promise<FarmBackgroundKey> {
  const key = farmBackgroundKeyForCropName(cropName);
  if (key) await setFarmBackground(env, guildId, userId, key);
  return key;
}

/** 成功播种后检测该作物有效地块数：严格大于10才触发 */
export async function onFarmCropPlanted(env: Env, guildId: string, userId: string, cropId: number): Promise<FarmBackgroundKey> {
  try {
    const crop = await env.DB.prepare('SELECT name FROM farm_crops WHERE id = ? AND guild_id = ?').bind(cropId, guildId).first<{ name: string }>();
    const key = farmBackgroundKeyForCropName(crop?.name);
    if (!key) return '';
    const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM farm_plots WHERE guild_id = ? AND user_id = ? AND crop_id = ? AND COALESCE(weather_destroyed, 0) = 0 AND COALESCE(dry_withered, 0) = 0 AND COALESCE(stolen_by, '') = ''").bind(guildId, userId, cropId).first<{ n: number }>();
    if (Number(row?.n ?? 0) > FARM_BACKGROUND_COUNT_THRESHOLD) {
      await setFarmBackground(env, guildId, userId, key);
      return key;
    }
  } catch (e) {
    console.error('[farm background] planted trigger error', e);
  }
  return '';
}

/**
 * 网页加载时确保背景状态：已有持久值直接保留（收获不换回）；
 * 仅在从未触发/无有效值时补检测现有巨大化与>10地块，按固定优先级触发一次。
 */
export interface FarmBackgroundPrefetch {
  player: { background_key?: unknown };
  crops: Array<{ id: number; name: string }>;
  plots: Array<{ crop_id: number; weather_destroyed?: unknown; dry_withered?: unknown; stolen_by?: unknown }>;
  giants: Array<{ crop_id: number }>;
}

export async function ensureFarmBackground(
  env: Env,
  guildId: string,
  userId: string,
  /** 网页农场已持有这些快照时直接复用，避免一次玩家读取和两次全田聚合。 */
  prefetched?: FarmBackgroundPrefetch,
): Promise<FarmBackgroundKey> {
  try {
    if (prefetched) {
      const existing = normalizeFarmBackgroundKey(prefetched.player.background_key);
      if (existing) return existing;
      const cropNames = new Map<number, string>();
      for (const crop of prefetched.crops) cropNames.set(Number(crop.id), String(crop.name || ''));
      const giantCrops = new Set<string>();
      for (const giant of prefetched.giants) {
        const name = cropNames.get(Number(giant.crop_id));
        if (name) giantCrops.add(name);
      }
      const counts = new Map<string, number>();
      for (const plot of prefetched.plots) {
        if (Number(plot.weather_destroyed) === 1 || Number(plot.dry_withered) === 1 || String(plot.stolen_by || '').trim()) continue;
        const name = cropNames.get(Number(plot.crop_id));
        if (name) counts.set(name, (counts.get(name) || 0) + 1);
      }
      for (const key of FARM_BACKGROUND_PRIORITY) {
        const name = farmCropNameForBackgroundKey(key);
        if (giantCrops.has(name) || (counts.get(name) || 0) > FARM_BACKGROUND_COUNT_THRESHOLD) {
          await setFarmBackground(env, guildId, userId, key);
          return key;
        }
      }
      return '';
    }
    const player = await env.DB.prepare('SELECT background_key FROM farm_players WHERE guild_id = ? AND user_id = ?').bind(guildId, userId).first<{ background_key?: string }>();
    if (!player) return '';
    const existing = normalizeFarmBackgroundKey(player.background_key);
    if (existing) return existing;

    const [giantsRes, countsRes] = await Promise.all([
      env.DB.prepare('SELECT DISTINCT c.name AS name FROM farm_giants g JOIN farm_crops c ON c.id = g.crop_id AND c.guild_id = g.guild_id WHERE g.guild_id = ? AND g.user_id = ?').bind(guildId, userId).all<{ name: string }>().catch(() => ({ results: [] as Array<{ name: string }> })),
      env.DB.prepare("SELECT c.name AS name, COUNT(*) AS n FROM farm_plots p JOIN farm_crops c ON c.id = p.crop_id AND c.guild_id = p.guild_id WHERE p.guild_id = ? AND p.user_id = ? AND COALESCE(p.weather_destroyed, 0) = 0 AND COALESCE(p.dry_withered, 0) = 0 AND COALESCE(p.stolen_by, '') = '' GROUP BY c.name").bind(guildId, userId).all<{ name: string; n: number }>().catch(() => ({ results: [] as Array<{ name: string; n: number }> })),
    ]);
    const giantCrops = new Set((giantsRes.results ?? []).map((r) => String(r.name || '')));
    const counts = new Map<string, number>();
    for (const r of countsRes.results ?? []) counts.set(String(r.name || ''), Number(r.n) || 0);
    for (const key of FARM_BACKGROUND_PRIORITY) {
      const name = farmCropNameForBackgroundKey(key);
      if (giantCrops.has(name) || (counts.get(name) || 0) > FARM_BACKGROUND_COUNT_THRESHOLD) {
        // 即使此前恰好同值也会因 existing='' 而需要落库；setFarmBackground 的条件 <> 对空值成立。
        await setFarmBackground(env, guildId, userId, key);
        return key;
      }
    }
  } catch (e) {
    console.error('[farm background] ensure error', e);
  }
  return '';
}
