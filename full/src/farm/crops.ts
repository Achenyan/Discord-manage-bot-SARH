/** FS农场 · 作物配置与存取。 */
// ---------------- FS农场 · 作物配置（后台配置，类似道具系统） ----------------

export type FarmCropAttribute = 'staple' | 'fruit' | 'vegetable';

/** 作物属性（也是粮食回收的属性货币）：主粮 / 水果 / 蔬菜 */
export const FARM_CROP_ATTRIBUTES: Array<{ key: FarmCropAttribute; name: string }> = [
  { key: 'staple', name: '主粮' },
  { key: 'fruit', name: '水果' },
  { key: 'vegetable', name: '蔬菜' },
];

export function getFarmCropAttributeDef(key: unknown): { key: FarmCropAttribute; name: string } | null {
  const k = String(key ?? '').trim().toLowerCase();
  return FARM_CROP_ATTRIBUTES.find((a) => a.key === k) || null;
}

/** 解析 farm_crops.attributes（JSON 字符串 / 数组），去重并只保留合法属性 key */
export function parseFarmCropAttributes(raw: unknown): FarmCropAttribute[] {
  let arr: unknown = raw;
  if (typeof raw === 'string') {
    try { arr = JSON.parse(raw || '[]'); } catch { arr = []; }
  }
  if (!Array.isArray(arr)) return [];
  const seen = new Set<string>();
  const out: FarmCropAttribute[] = [];
  for (const item of arr) {
    const k = String(item ?? '').trim().toLowerCase();
    if (!seen.has(k) && FARM_CROP_ATTRIBUTES.some((a) => a.key === k)) {
      seen.add(k);
      out.push(k as FarmCropAttribute);
    }
  }
  return out;
}

export interface FarmCrop {
  id: number;
  guild_id: string;
  name: string;
  /** 观赏作物标记：1=花坛专属六阶段观赏作物（无巨大化） */
  ornamental: number;
  /** 种子 → 幼苗期 所需分钟（仅观赏作物使用） */
  grow_seed_minutes: number;
  /** 结果期 → 枯萎期 所需分钟（仅观赏作物使用） */
  grow_wither_minutes: number;
  /** 作物果实名（观赏作物：玫瑰花束/风信子花束/绣球花束） */
  fruit_name: string;
  /** 种子阶段表情（主表情） */
  emoji: string;
  emoji_seedling: string;
  emoji_growing: string;
  emoji_flowering: string;
  emoji_fruiting: string;
  effect: string;
  effect_type: string;
  /** 作物属性 JSON 数组：staple 主粮 / fruit 水果 / vegetable 蔬菜（可多选） */
  attributes: string;
  /** 幼苗期 → 生长期 所需分钟（0 = 不生长） */
  grow_seedling_minutes: number;
  /** 生长期 → 花期 所需分钟 */
  grow_growing_minutes: number;
  /** 花期 → 结果期 所需分钟 */
  grow_flowering_minutes: number;
  /** 结果期采收基础数量（受后续农场道具/环境影响） */
  harvest_amount: number;
  /** 是否为长期作物：1=普通植株可重复收获；0=一次性收获 */
  long_term: number;
  enabled: number;
  created_at?: string;
}

export async function listFarmCrops(db: D1Database, guildId: string): Promise<FarmCrop[]> {
  const rows = await db
    .prepare(
      'SELECT id, guild_id, name, ornamental, grow_seed_minutes, grow_wither_minutes, fruit_name, emoji, emoji_seedling, emoji_growing, emoji_flowering, emoji_fruiting, effect, effect_type, attributes, grow_seedling_minutes, grow_growing_minutes, grow_flowering_minutes, harvest_amount, long_term, enabled, created_at FROM farm_crops WHERE guild_id = ? ORDER BY id ASC'
    )
    .bind(guildId)
    .all<FarmCrop>();
  return rows.results ?? [];
}

export async function getFarmCrop(db: D1Database, guildId: string, id: number): Promise<FarmCrop | null> {
  return db
    .prepare(
      'SELECT id, guild_id, name, ornamental, grow_seed_minutes, grow_wither_minutes, fruit_name, emoji, emoji_seedling, emoji_growing, emoji_flowering, emoji_fruiting, effect, effect_type, attributes, grow_seedling_minutes, grow_growing_minutes, grow_flowering_minutes, harvest_amount, long_term, enabled, created_at FROM farm_crops WHERE guild_id = ? AND id = ?'
    )
    .bind(guildId, id)
    .first<FarmCrop>();
}

export type FarmCropInput = {
  id?: number | null;
  name: string;
  emoji?: string;
  emoji_seedling?: string;
  emoji_growing?: string;
  emoji_flowering?: string;
  emoji_fruiting?: string;
  effect?: string;
  effect_type?: string;
  attributes?: string[];
  grow_seedling_minutes?: number;
  grow_growing_minutes?: number;
  grow_flowering_minutes?: number;
  harvest_amount?: number;
  long_term?: number;
  enabled?: number;
};

export async function saveFarmCrop(db: D1Database, guildId: string, input: FarmCropInput): Promise<number> {
  const name = String(input.name || '').trim();
  const emoji = String(input.emoji ?? '').trim();
  const emoji_seedling = String(input.emoji_seedling ?? '').trim();
  const emoji_growing = String(input.emoji_growing ?? '').trim();
  const emoji_flowering = String(input.emoji_flowering ?? '').trim();
  const emoji_fruiting = String(input.emoji_fruiting ?? '').trim();
  const effect = String(input.effect ?? '').trim();
  const effectType = String(input.effect_type ?? '').trim().toUpperCase();
  const attributes = JSON.stringify(parseFarmCropAttributes(input.attributes ?? []));
  const growSeedling = Math.max(0, Math.trunc(Number(input.grow_seedling_minutes) || 0));
  const growGrowing = Math.max(0, Math.trunc(Number(input.grow_growing_minutes) || 0));
  const growFlowering = Math.max(0, Math.trunc(Number(input.grow_flowering_minutes) || 0));
  const harvestAmount = Math.max(0, Math.trunc(Number(input.harvest_amount) || 0));
  const longTerm = input.long_term ? 1 : 0;
  const enabled = input.enabled === 0 ? 0 : 1;
  const id = Number(input.id || 0);
  if (id > 0) {
    await db
      .prepare(
        'UPDATE farm_crops SET name = ?, emoji = ?, emoji_seedling = ?, emoji_growing = ?, emoji_flowering = ?, emoji_fruiting = ?, effect = ?, effect_type = ?, attributes = ?, grow_seedling_minutes = ?, grow_growing_minutes = ?, grow_flowering_minutes = ?, harvest_amount = ?, long_term = ?, enabled = ? WHERE id = ? AND guild_id = ?'
      )
      .bind(name, emoji, emoji_seedling, emoji_growing, emoji_flowering, emoji_fruiting, effect, effectType, attributes, growSeedling, growGrowing, growFlowering, harvestAmount, longTerm, enabled, id, guildId)
      .run();
    return id;
  }
  const res = await db
    .prepare(
      'INSERT INTO farm_crops (guild_id, name, emoji, emoji_seedling, emoji_growing, emoji_flowering, emoji_fruiting, effect, effect_type, attributes, grow_seedling_minutes, grow_growing_minutes, grow_flowering_minutes, harvest_amount, long_term, enabled) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .bind(guildId, name, emoji, emoji_seedling, emoji_growing, emoji_flowering, emoji_fruiting, effect, effectType, attributes, growSeedling, growGrowing, growFlowering, harvestAmount, longTerm, enabled)
    .run();
  return Number((res.meta as { last_row_id?: number }).last_row_id ?? 0);
}

export async function deleteFarmCrop(db: D1Database, guildId: string, id: number): Promise<void> {
  await db.prepare('DELETE FROM farm_crops WHERE guild_id = ? AND id = ?').bind(guildId, id).run();
}


// ---------------- FS农场 · 种植 / 生长 / 采收 ----------------
