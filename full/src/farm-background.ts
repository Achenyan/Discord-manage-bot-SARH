/** FS农场 · 网页版自动背景：持久化最近一次触发的作物背景 */
import type { Env } from './types';

export type FarmBackgroundKey = '' | 'tomato' | 'watermelon' | 'cabbage';
/** 同时满足或首次补检测时的固定优先级 */
export const FARM_BACKGROUND_PRIORITY: Array<'tomato' | 'watermelon' | 'cabbage'> = ['tomato', 'watermelon', 'cabbage'];
const BACKGROUND_BY_CROP: Record<string, 'tomato' | 'watermelon' | 'cabbage'> = {
  番茄: 'tomato',
  西瓜: 'watermelon',
  大白菜: 'cabbage',
};
/** 同类作物在土有效地块数量严格超过该值触发 */
export const FARM_BACKGROUND_COUNT_THRESHOLD = 10;

export function farmBackgroundKeyForCropName(name: unknown): FarmBackgroundKey {
  return BACKGROUND_BY_CROP[String(name ?? '').trim()] || '';
}

export function normalizeFarmBackgroundKey(key: unknown): FarmBackgroundKey {
  const k = String(key ?? '');
  return k === 'tomato' || k === 'watermelon' || k === 'cabbage' ? k : '';
}

async function setFarmBackground(env: Env, guildId: string, userId: string, key: FarmBackgroundKey): Promise<boolean> {
  if (!key) return false;
  const r = await env.DB.prepare("UPDATE farm_players SET background_key = ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND COALESCE(background_key, '') <> ?").bind(key, guildId, userId, key).run().catch(() => null);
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
export async function ensureFarmBackground(env: Env, guildId: string, userId: string): Promise<FarmBackgroundKey> {
  try {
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
      const name = key === 'tomato' ? '番茄' : key === 'watermelon' ? '西瓜' : '大白菜';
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
