import { commitRequired } from '../settlement';
import { plotHarvest } from './harvest-calculation';
import { giantFruitReward } from './giant-reward';
/** FS农场 · 道具化果实（白名单配置、结果期/巨大化变异判定、产量快照、除草剂主动变异）。 */
import { FARM_OFFLINE_BLOCK_MESSAGE, isFarmerOffline } from '../farm-offline';
import { getPropById } from '../props';
import { getPropEffectMeta } from '../prop-effect-types';
import { Env } from '../types';
import { FarmCrop, getFarmCrop } from './crops';
import { FARM_LANDS, FarmLandDef, farmD1Changes, getFarmLand, getFarmPlayer } from './foundation';
import {
FarmGrowth,
FarmPlot,
FarmPlotBuff, getFarmGrowthForPlot
} from './growth';
import { getFarmPlot, getFarmPlotBuff } from './plot-repository';
import { isFarmOrnamentalCrop } from './ornamental';

export type FarmPropMutationTriggerType = '' | 'weather' | 'tool';

/** 第一批道具化果实 100% 必变异条件；天气与农具互斥，每作物最多选择一种。 */
export const FARM_PROP_WEATHER_TRIGGER_OPTIONS = [{ value: 'storm', label: '暴雨' }] as const;
export const FARM_PROP_TOOL_TRIGGER_OPTIONS = [{ value: 'herbicide', label: '除草剂' }] as const;
const WEATHER_TRIGGER_VALUES = new Set<string>(FARM_PROP_WEATHER_TRIGGER_OPTIONS.map((x) => x.value));
const TOOL_TRIGGER_VALUES = new Set<string>(FARM_PROP_TOOL_TRIGGER_OPTIONS.map((x) => x.value));
/** 普通巨大化默认采收倍率；正常记录均带 reward_multiplier 快照，仅作旧数据兜底。 */
const FARM_ORDINARY_GIANT_FALLBACK_MULTIPLIER = 4;

/** 道具化果实的专属贴图（道具图标 / 普通结果期 / 普通巨大化）。 */
export interface FarmPropVisualDef {
  fruitingImage: string;
  giantImage: string;
  fruitImage: string;
  discordFruitingAsset: string;
  discordGiantAsset: string;
}
export const FARM_PROP_VISUALS: Record<'rotten_tomato' | 'ice_watermelon' | 'pumpkin_shell', FarmPropVisualDef> = {
  rotten_tomato: {
    fruitingImage: '/FSfarm/assets/mutations/rotten_tomato_fruiting.png',
    giantImage: '/FSfarm/assets/mutations/rotten_tomato_giant.png',
    fruitImage: '/FSfarm/assets/mutations/rotten_tomato_fruit.png',
    discordFruitingAsset: '/farm/mutations/rotten_tomato_fruiting.png',
    discordGiantAsset: '/farm/mutations/rotten_tomato_giant.png',
  },
  ice_watermelon: {
    fruitingImage: '/FSfarm/assets/mutations/ice_watermelon_fruiting.png',
    giantImage: '/FSfarm/assets/mutations/ice_giant_watermelon.png',
    fruitImage: '/FSfarm/assets/mutations/ice_watermelon_fruit.png',
    discordFruitingAsset: '/farm/mutations/ice_watermelon_fruiting.png',
    discordGiantAsset: '/farm/mutations/ice_giant_watermelon.png',
  },
  pumpkin_shell: {
    fruitingImage: '/FSfarm/assets/mutations/pumpkin_shell_fruiting.png',
    giantImage: '/FSfarm/assets/mutations/pumpkin_shell_giant.png',
    fruitImage: '/FSfarm/assets/mutations/pumpkin_shell_fruit.png',
    discordFruitingAsset: '/farm/mutations/pumpkin_shell_fruiting.png',
    discordGiantAsset: '/farm/mutations/pumpkin_shell_giant.png',
  },
};
export function getFarmPropVisualByEffectType(effectType: unknown): FarmPropVisualDef | null {
  const visualKey = getPropEffectMeta(effectType)?.visualKey;
  return visualKey ? FARM_PROP_VISUALS[visualKey] : null;
}

export interface FarmPropCropConfig {
  guild_id: string;
  crop_id: number;
  prop_id: number;
  /** 基础变异概率（%），0-100；与 100% 条件叠加时条件命中优先为 100% */
  mutation_pct: number;
  trigger_type: FarmPropMutationTriggerType;
  trigger_value: string;
  updated_at?: string;
}

function normalizeConfigRow(row: any): FarmPropCropConfig {
  const type = String(row?.trigger_type || '').trim().toLowerCase();
  return {
    guild_id: String(row?.guild_id || ''),
    crop_id: Number(row?.crop_id) || 0,
    prop_id: Number(row?.prop_id) || 0,
    mutation_pct: Math.max(0, Math.min(100, Number(row?.mutation_pct) || 0)),
    trigger_type: type === 'weather' || type === 'tool' ? type : '',
    trigger_value: String(row?.trigger_value || ''),
    updated_at: row?.updated_at ? String(row.updated_at) : undefined,
  };
}

export async function listFarmPropCropConfigs(db: D1Database, guildId: string): Promise<FarmPropCropConfig[]> {
  const rows = await db
    .prepare('SELECT guild_id, crop_id, prop_id, mutation_pct, trigger_type, trigger_value, updated_at FROM farm_prop_crop_config WHERE guild_id = ? ORDER BY crop_id ASC')
    .bind(guildId)
    .all<any>();
  return (rows.results ?? []).map(normalizeConfigRow);
}

export async function getFarmPropCropConfigMap(db: D1Database, guildId: string): Promise<Map<number, FarmPropCropConfig>> {
  const map = new Map<number, FarmPropCropConfig>();
  try {
    for (const row of await listFarmPropCropConfigs(db, guildId)) map.set(Number(row.crop_id), row);
  } catch {
    // 迁移缺失/读取失败时按空白名单处理：旧农场保持原玩法
  }
  return map;
}

export async function getFarmPropCropConfig(db: D1Database, guildId: string, cropId: number): Promise<FarmPropCropConfig | null> {
  const row = await db
    .prepare('SELECT guild_id, crop_id, prop_id, mutation_pct, trigger_type, trigger_value, updated_at FROM farm_prop_crop_config WHERE guild_id = ? AND crop_id = ?')
    .bind(guildId, cropId)
    .first<any>()
    .catch(() => null);
  return row ? normalizeConfigRow(row) : null;
}

export async function saveFarmPropCropConfig(
  env: Env,
  guildId: string,
  input: { cropId: unknown; propId: unknown; mutationPct: unknown; triggerType: unknown; triggerValue: unknown },
): Promise<{ ok: boolean; error?: string; config?: FarmPropCropConfig }> {
  const cropId = Math.trunc(Number(input.cropId) || 0);
  if (!(cropId > 0)) return { ok: false, error: '请选择要加入白名单的作物' };
  const crop = await getFarmCrop(env.DB, guildId, cropId);
  if (!crop) return { ok: false, error: '作物不存在' };
  const propId = Math.trunc(Number(input.propId) || 0);
  if (!(propId > 0)) return { ok: false, error: '请选择变异产出的现有道具' };
  const prop = await getPropById(env.DB, guildId, propId);
  if (!prop) return { ok: false, error: '变异产物道具不存在，请先在道具管理中创建' };
  const pctRaw = Number(input.mutationPct);
  if (!Number.isFinite(pctRaw) || pctRaw < 0 || pctRaw > 100) return { ok: false, error: '变异概率须为 0-100 的数字（%）' };
  const mutation_pct = Math.round(pctRaw * 100) / 100;
  const typeRaw = String(input.triggerType || '').trim().toLowerCase();
  if (typeRaw !== '' && typeRaw !== 'weather' && typeRaw !== 'tool') return { ok: false, error: '必变异条件类型无效' };
  const trigger_type = typeRaw as FarmPropMutationTriggerType;
  let trigger_value = '';
  if (trigger_type === 'weather') {
    trigger_value = String(input.triggerValue || '').trim().toLowerCase();
    if (!WEATHER_TRIGGER_VALUES.has(trigger_value)) return { ok: false, error: '必变异天气目前仅支持：暴雨' };
  } else if (trigger_type === 'tool') {
    trigger_value = String(input.triggerValue || '').trim().toLowerCase();
    if (!TOOL_TRIGGER_VALUES.has(trigger_value)) return { ok: false, error: '必变异农具目前仅支持：除草剂' };
  }
  await env.DB
    .prepare(`INSERT INTO farm_prop_crop_config (guild_id, crop_id, prop_id, mutation_pct, trigger_type, trigger_value, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(guild_id, crop_id) DO UPDATE SET
        prop_id = excluded.prop_id,
        mutation_pct = excluded.mutation_pct,
        trigger_type = excluded.trigger_type,
        trigger_value = excluded.trigger_value,
        updated_at = datetime('now')`)
    .bind(guildId, cropId, propId, mutation_pct, trigger_type, trigger_value)
    .run();
  return {
    ok: true,
    config: { guild_id: guildId, crop_id: cropId, prop_id: propId, mutation_pct, trigger_type, trigger_value },
  };
}

export async function deleteFarmPropCropConfig(db: D1Database, guildId: string, cropId: number): Promise<void> {
  await db.prepare('DELETE FROM farm_prop_crop_config WHERE guild_id = ? AND crop_id = ?').bind(guildId, cropId).run();
}

/** 当前全服天气；未初始化时按初始天气多云处理。 */
export async function getFarmCurrentWeatherKey(db: D1Database, guildId: string): Promise<string> {
  const row = await db.prepare('SELECT current_weather FROM farm_weather_state WHERE guild_id = ?').bind(guildId).first<{ current_weather?: string }>().catch(() => null);
  return String(row?.current_weather || 'cloudy');
}

/**
 * 获取某个历史时刻的全服天气：用 farm_weather_events 中不晚于该时刻的最近一次天气切换还原；
 * 初始无事件时为多云。用于自然成长/施肥跨入结果期时按“进入当刻”判定天气条件。
 */
export async function getFarmWeatherAtTime(db: D1Database, guildId: string, atMs: number): Promise<string> {
  const at = Math.trunc(Number(atMs) || 0);
  if (!(at > 0)) return await getFarmCurrentWeatherKey(db, guildId);
  const row = await db
    .prepare('SELECT weather FROM farm_weather_events WHERE guild_id = ? AND switch_at <= ? ORDER BY switch_at DESC, id DESC LIMIT 1')
    .bind(guildId, at)
    .first<{ weather?: string }>()
    .catch(() => null);
  if (row?.weather) return String(row.weather);
  // 迁移前/尚未记录任何天气事件时，退回当前天气；若历史上已有更晚的事件，则该时刻属于初始多云阶段。
  const anyEvent = await db
    .prepare('SELECT id FROM farm_weather_events WHERE guild_id = ? LIMIT 1')
    .bind(guildId)
    .first<{ id?: number }>()
    .catch(() => null);
  return anyEvent ? 'cloudy' : await getFarmCurrentWeatherKey(db, guildId);
}

async function getWeatherAtPlotFruitingEntry(env: Env, guildId: string, plot: FarmPlot, growth: FarmGrowth): Promise<string> {
  // 大粪雨强制结果期：取应用给该地块的天气事件；无事件记录时退回当前天气
  if (Number(plot.force_fruiting) === 1) {
    const eventId = Math.trunc(Number(plot.last_weather_event_id) || 0);
    if (eventId > 0) {
      const ev = await env.DB
        .prepare('SELECT weather FROM farm_weather_events WHERE id = ? AND guild_id = ?')
        .bind(eventId, guildId)
        .first<{ weather?: string }>()
        .catch(() => null);
      if (ev?.weather) return String(ev.weather);
    }
    return await getFarmCurrentWeatherKey(env.DB, guildId);
  }
  return await getFarmWeatherAtTime(env.DB, guildId, Number(growth.stageStartedAtMs) || Date.now());
}

/**
 * 判定一次道具化变异：
 * - 天气条件命中（进入结果期/形成普通巨大化当刻的全服天气）时 100%；
 * - 其他情况按该作物的基础概率；农具条件不会自动触发（需要在详情页消耗除草剂）。
 */
export function rollFarmPropMutation(
  config: FarmPropCropConfig | null | undefined,
  opts: { weatherKey?: string; random?: number } = {},
): boolean {
  if (!config) return false;
  const random = typeof opts.random === 'number' && Number.isFinite(opts.random) ? opts.random : Math.random();
  if (config.trigger_type === 'weather' && config.trigger_value && opts.weatherKey === config.trigger_value) return true;
  return random * 100 < Math.max(0, Math.min(100, Number(config.mutation_pct) || 0));
}

/** 普通作物在变异瞬间的最终产量快照（与单株采收公式一致）。 */
export function getFarmPlotPropSnapshot(crop: FarmCrop, plot: FarmPlot, land: FarmLandDef, buff?: FarmPlotBuff | null): number {
  return Math.max(1,plotHarvest(crop,land,plot,buff));
}

/** 普通巨大化整组一次采收的产物总数（与 harvestFarmGiantPlot 一致）。 */
export function getFarmGiantPropSnapshot(giant: { base_amount?: unknown; reward_multiplier?: unknown; is_gigantamax?: unknown }, techPct:unknown=0): number {
  const multiplier = Number(giant?.reward_multiplier) > 0 ? Number(giant.reward_multiplier) : FARM_ORDINARY_GIANT_FALLBACK_MULTIPLIER;
  return giantFruitReward(Number(giant?.base_amount),multiplier,techPct);
}

/**
 * 处理所有刚进入结果期、尚未判定过道具化变异的作物（每次生长周期最多判定一次）。
 * 由 processFarmGiantCandidates 在巨大化判定之前调用，因此会就地更新传入的 plots 数组，
 * 让后续巨大化检测立即看到 mutation_prop_id 并阻止已变异作物参与巨大化。
 */
export async function processFarmPropFruitingMutations(
  env: Env,
  guildId: string,
  userId: string,
  land: FarmLandDef,
  nowMs: number,
  plots: FarmPlot[],
  crops: FarmCrop[],
  opts?: {
    getBuff?: (slot: number) => Promise<FarmPlotBuff | null>;
    getGrowth?: (plot: FarmPlot, crop: FarmCrop) => FarmGrowth;
    configs?: Map<number, FarmPropCropConfig>;
    getConfig?: (id:number) => Promise<FarmPropCropConfig|null>;
  },
): Promise<{ changed: boolean }> {
  let changed = false;
  if (!plots.length) return { changed };
  const cropMap = new Map<number, FarmCrop>();
  for (const c of crops) cropMap.set(Number(c.id), c);
  let configMap: Map<number, FarmPropCropConfig> | null = opts?.configs || null;
  const getConfig = async (cropId: number): Promise<FarmPropCropConfig | null> => {
    if (!configMap) configMap = await getFarmPropCropConfigMap(env.DB, guildId);
    return configMap.get(cropId) || null;
  };
  const getBuff = opts?.getBuff || ((slot: number) => getFarmPlotBuff(env.DB, guildId, userId, slot));
  const getGrowth = opts?.getGrowth || ((plot: FarmPlot, crop: FarmCrop) => getFarmGrowthForPlot(crop, plot, nowMs, land));
  const pending: {plot:FarmPlot; version:number; propId:number; quantity:number; statement:D1PreparedStatement}[] = [];
  for (const plot of plots) {
    if (!plot || Number(plot.giant_id) > 0 || Number(plot.weather_destroyed) === 1 || Number(plot.dry_withered) === 1 || String(plot.stolen_by || '').trim()) continue;
    if (Number(plot.mutation_prop_id) > 0) continue;
    if (Number(plot.mutation_rolled) === 1) continue;
    const crop = cropMap.get(Number(plot.crop_id));
    if (!crop) continue;
    if (isFarmOrnamentalCrop(crop)) continue;
    const growth = getGrowth(plot, crop);
    if (growth.stageIndex < 3) continue;

    const config = await (opts?.getConfig ?? getConfig)(Number(crop.id));
    let success = false;
    let quantity = 0;
    if (config) {
      const weatherKey = config.trigger_type === 'weather' ? await getWeatherAtPlotFruitingEntry(env, guildId, plot, growth) : undefined;
      success = rollFarmPropMutation(config, { weatherKey });
      if (success) {
        const buff = await getBuff(Number(plot.slot));
        quantity = getFarmPlotPropSnapshot(crop, plot, land, buff);
      }
    }

    const version = Math.max(0, Math.trunc(Number(plot.state_version) || 0));
    const guard = `guild_id = ? AND user_id = ? AND id = ? AND COALESCE(state_version, 0) = ? AND COALESCE(giant_id, 0) = 0 AND weather_destroyed = 0 AND dry_withered = 0 AND TRIM(COALESCE(stolen_by, '')) = ''`;
    let statement: D1PreparedStatement;
    if (success && config) {
      statement = env.DB
        .prepare(`UPDATE farm_plots SET mutation_prop_id = ?, mutation_quantity = ?, mutation_rolled = 1, state_version = COALESCE(state_version, 0) + 1, updated_at = datetime('now') WHERE ${guard}`)
        .bind(Number(config.prop_id), quantity, guildId, userId, Number(plot.id), version);
    } else {
      statement = env.DB
        .prepare(`UPDATE farm_plots SET mutation_rolled = 1, state_version = COALESCE(state_version, 0) + 1, updated_at = datetime('now') WHERE ${guard}`)
        .bind(guildId, userId, Number(plot.id), version);
    }
    pending.push({plot, version, propId:success && config ? Number(config.prop_id) : 0, quantity, statement});
  }
  if (!pending.length) return {changed};
  const rows = await commitRequired(env.DB, pending.map(item => item.statement));
  if (!rows) throw new Error('变异判定期间地块已变化，请刷新');
  for (const item of pending) {
    if (item.propId) {
      item.plot.mutation_prop_id = item.propId;
      item.plot.mutation_quantity = item.quantity;
    }
    item.plot.mutation_rolled = 1;
    item.plot.state_version = item.version+1;
    changed = true;
  }
  return { changed };
}

export const FARM_KOUJIAO_SAKE_TOOL_KIND = 'KOUJIAO_SAKE';
export const FARM_KOUJIAO_SAKE_YIELD_BONUS_PCT = 50;
/** 玖弦口嚼酒道具化：使用当刻预计产量 ×1.5，向下取整，至少 1。 */
export function getFarmKoujiaoMutationQuantity(baseQuantity: unknown): number {
  const base = Math.max(1, Math.trunc(Number(baseQuantity) || 0));
  return Math.max(1, Math.floor(base * (1 + FARM_KOUJIAO_SAKE_YIELD_BONUS_PCT / 100)));
}

async function getOwnedHerbicideRow(env: Env, guildId: string, userId: string, toolKind: string = 'HERBICIDE_SPRAY'): Promise<{ item_id: number; quantity: number } | null> {
  return env.DB
    .prepare(
      `SELECT inv.item_id AS item_id, inv.quantity AS quantity
         FROM farm_tool_inventory inv
         JOIN seniority_shop_items i ON i.id = inv.item_id AND i.guild_id = inv.guild_id
        WHERE inv.guild_id = ? AND inv.user_id = ? AND inv.quantity > 0
          AND i.guild_id = ? AND i.shop_key = 'farm' AND i.item_type = 'FARM_TOOL'
          AND UPPER(TRIM(i.tool_kind)) = UPPER(TRIM(?))
        ORDER BY inv.item_id ASC LIMIT 1`
    )
    .bind(guildId, userId, guildId, toolKind)
    .first<{ item_id: number; quantity: number }>()
    .catch(() => null);
}

interface FarmMutationToolOptions {
  toolKind: string;
  toolName: string;
  yieldBonusPct: number;
  allowAllStages: boolean;
  requireHerbicideTrigger: boolean;
  sourceHint: string;
}

/**
 * 详情页主动使用除草剂：仅白名单且必变异条件配置为“农具：除草剂”的作物可用。
 * - 普通作物必须在结果期且未变异；消耗 1 个现有农场背包的除草剂；
 * - 普通巨大化（非金/非极巨化）也可在详情页使用；整组一次、按现有巨大化采收总数锁快照，消耗 1 个除草剂。
 */
async function useFarmMutationTool(
  env: Env,
  guildId: string,
  userId: string,
  slot: number,
  opts: FarmMutationToolOptions,
): Promise<{ ok: boolean; message: string; propId?: number; propName?: string; quantity?: number }> {
  const toolName = opts.toolName;
  const boostedQuantity = (baseQuantity: number): number => {
    const base = Math.max(1, Math.trunc(Number(baseQuantity) || 0));
    if (opts.yieldBonusPct === 0) return base;
    return Math.max(1, Math.floor(base * (1 + opts.yieldBonusPct / 100)));
  };
  if (await isFarmerOffline(env.DB, guildId, userId)) return { ok: false, message: FARM_OFFLINE_BLOCK_MESSAGE };
  const owner = await getFarmPlayer(env.DB, guildId, userId).catch(() => null);
  if (!owner?.land) return { ok: false, message: '请先认领土地' };
  const land = getFarmLand(owner.land) || FARM_LANDS[0];
  const plot = await getFarmPlot(env.DB, guildId, userId, slot);
  if (!plot) return { ok: false, message: '这块地没有作物' };
  if (Number(plot.weather_destroyed) === 1 || Number(plot.dry_withered) === 1 || String(plot.stolen_by || '').trim()) {
    return { ok: false, message: `当前地块状态无法使用${toolName}` };
  }
  const crop = await getFarmCrop(env.DB, guildId, plot.crop_id);
  if (!crop) return { ok: false, message: '这个作物的配置已被删除' };
  if (isFarmOrnamentalCrop(crop)) return { ok: false, message: '观赏作物不参与道具化变异' };
  const config = await getFarmPropCropConfig(env.DB, guildId, Number(crop.id));
  if (opts.requireHerbicideTrigger) {
    if (!config || config.trigger_type !== 'tool' || config.trigger_value !== 'herbicide') {
      return { ok: false, message: '该作物未配置“农具：除草剂”的必变异条件' };
    }
  } else if (!config || !(Number(config.prop_id) > 0)) {
    return { ok: false, message: `该作物未配置道具化产物，无法使用${toolName}` };
  }
  const prop = await getPropById(env.DB, guildId, Number(config.prop_id));
  if (!prop) return { ok: false, message: `该作物配置的道具化产物不存在，无法使用${toolName}` };
  const propName = prop.name;

  if (Number(plot.giant_id) > 0) {
    const giant = await env.DB
      .prepare('SELECT id, guild_id, user_id, crop_id, trigger_slot, base_amount, block_key, is_gold, is_gigantamax, reward_multiplier, COALESCE(mutation_prop_id, 0) AS mutation_prop_id, COALESCE(mutation_quantity, 0) AS mutation_quantity FROM farm_giants WHERE id = ? AND guild_id = ? AND user_id = ?')
      .bind(plot.giant_id, guildId, userId)
      .first<any>()
      .catch(() => null);
    if (!giant) return { ok: false, message: '巨大化记录不存在，请刷新农场' };
    if (Number(giant.is_gold) === 1 || Number(giant.is_gigantamax) === 1) return { ok: false, message: '金巨大化与极巨化不参与道具化变异' };
    if (Number(giant.mutation_prop_id) > 0 && Number(giant.mutation_quantity) > 0) return { ok: false, message: `这株巨大化作物已经变异，无需再使用${toolName}` };
    const groupRes = await env.DB
      .prepare('SELECT id, crop_id, weather_destroyed, dry_withered, stolen_by FROM farm_plots WHERE guild_id = ? AND user_id = ? AND giant_id = ?')
      .bind(guildId, userId, giant.id)
      .all<any>();
    const group = groupRes.results ?? [];
    if (group.length !== 4 || group.some((p) => Number(p.crop_id) !== Number(crop.id) || Number(p.weather_destroyed) === 1 || Number(p.dry_withered) === 1 || String(p.stolen_by || '').trim())) {
      return { ok: false, message: '这株巨大化作物的状态已变化，请刷新后重试' };
    }
    const herbicide = await getOwnedHerbicideRow(env, guildId, userId, opts.toolKind);
    if (!herbicide) return { ok: false, message: `${toolName}不足：需要持有并使用 1 个${toolName}${opts.sourceHint}` };
    const quantity = boostedQuantity(getFarmGiantPropSnapshot(giant,plot.tech_tree_yield_pct));
    try {
      const results = await env.DB.batch([
        env.DB
          .prepare(`UPDATE farm_giants SET mutation_prop_id = ?, mutation_quantity = ?
            WHERE id = ? AND guild_id = ? AND user_id = ? AND COALESCE(is_gold, 0) = 0 AND COALESCE(is_gigantamax, 0) = 0 AND COALESCE(mutation_prop_id, 0) = 0
              AND EXISTS (SELECT 1 FROM farm_tool_inventory WHERE guild_id = ? AND user_id = ? AND item_id = ? AND quantity > 0)
              AND (SELECT COUNT(*) FROM farm_plots WHERE guild_id = ? AND user_id = ? AND giant_id = ? AND crop_id = ? AND weather_destroyed = 0 AND dry_withered = 0 AND TRIM(COALESCE(stolen_by, '')) = '') = 4
            RETURNING id`)
          .bind(config.prop_id, quantity, giant.id, guildId, userId, guildId, userId, herbicide.item_id, guildId, userId, giant.id, Number(crop.id)),
        env.DB
          .prepare("UPDATE farm_tool_inventory SET quantity = quantity - 1, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND item_id = ? AND quantity > 0 AND changes() = 1")
          .bind(guildId, userId, herbicide.item_id),
      ]);
      if (farmD1Changes(results[0]) < 1 || farmD1Changes(results[1]) < 1) {
        return { ok: false, message: `${toolName}使用失败：库存不足或巨大化状态已变化，未发生变异` };
      }
    } catch (e) {
      console.error('[farm] giant mutation tool error', e);
      return { ok: false, message: `${toolName}使用失败，请稍后重试` };
    }
    return {
      ok: true,
      propId: Number(config.prop_id),
      propName,
      quantity,
      message: opts.yieldBonusPct > 0
        ? `使用${toolName}成功：这株普通巨大化${crop.name}直接进入道具化并提高产量${opts.yieldBonusPct}%，预计收获道具「${propName}」×${quantity}（收获后放入 /我的道具 背包）。`
        : `使用${toolName}成功：这株普通巨大化${crop.name}发生100%变异，预计收获道具「${propName}」×${quantity}（收获后放入 /我的道具 背包）。`,
    };
  }

  if (!opts.allowAllStages) {
    const growth = getFarmGrowthForPlot(crop, plot, Date.now(), land);
    if (growth.stageIndex < 3) return { ok: false, message: '除草剂变异仅可在结果期使用' };
  }
  if (Number(plot.mutation_prop_id) > 0 && Number(plot.mutation_quantity) > 0) return { ok: false, message: `这株作物已经变异，无需再使用${toolName}` };
  const herbicide = await getOwnedHerbicideRow(env, guildId, userId, opts.toolKind);
  if (!herbicide) return { ok: false, message: `${toolName}不足：需要持有并使用 1 个${toolName}${opts.sourceHint}` };
  const buff = await getFarmPlotBuff(env.DB, guildId, userId, slot);
  const quantity = boostedQuantity(getFarmPlotPropSnapshot(crop, plot, land, buff));
  const version = Math.max(0, Math.trunc(Number(plot.state_version) || 0));
  try {
    const results = await env.DB.batch([
      env.DB
        .prepare(`UPDATE farm_plots SET mutation_prop_id = ?, mutation_quantity = ?, mutation_rolled = 1, state_version = COALESCE(state_version, 0) + 1, updated_at = datetime('now')
          WHERE id = ? AND guild_id = ? AND user_id = ? AND crop_id = ? AND COALESCE(giant_id, 0) = 0 AND COALESCE(state_version, 0) = ?
            AND weather_destroyed = 0 AND dry_withered = 0 AND TRIM(COALESCE(stolen_by, '')) = ''
            AND EXISTS (SELECT 1 FROM farm_tool_inventory WHERE guild_id = ? AND user_id = ? AND item_id = ? AND quantity > 0)
          RETURNING id`)
        .bind(config.prop_id, quantity, plot.id, guildId, userId, crop.id, version, guildId, userId, herbicide.item_id),
      env.DB
        .prepare("UPDATE farm_tool_inventory SET quantity = quantity - 1, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND item_id = ? AND quantity > 0 AND changes() = 1")
        .bind(guildId, userId, herbicide.item_id),
    ]);
    if (farmD1Changes(results[0]) < 1 || farmD1Changes(results[1]) < 1) {
      return { ok: false, message: `${toolName}使用失败：库存不足或作物状态已变化，未发生变异` };
    }
  } catch (e) {
    console.error('[farm] mutation tool error', e);
    return { ok: false, message: `${toolName}使用失败，请稍后重试` };
  }
  return {
    ok: true,
    propId: Number(config.prop_id),
    propName,
    quantity,
    message: opts.yieldBonusPct > 0
      ? `使用${toolName}成功：${slot + 1}号地${crop.name}直接进入道具化并提高产量${opts.yieldBonusPct}%，预计收获道具「${propName}」×${quantity}（收获后放入 /我的道具 背包）。`
      : `使用${toolName}成功：${slot + 1}号地${crop.name}发生100%变异，预计收获道具「${propName}」×${quantity}（收获后放入 /我的道具 背包）。`,
  };
}

/** 除草剂主动变异：仅白名单且必变异条件为“农具：除草剂”的作物可用，普通作物须到结果期，普通巨大化整组可用。 */
export async function useFarmMutationHerbicide(
  env: Env,
  guildId: string,
  userId: string,
  slot: number,
): Promise<{ ok: boolean; message: string; propId?: number; propName?: string; quantity?: number }> {
  return useFarmMutationTool(env, guildId, userId, slot, {
    toolKind: 'HERBICIDE_SPRAY',
    toolName: '除草剂',
    yieldBonusPct: 0,
    allowAllStages: false,
    requireHerbicideTrigger: true,
    sourceHint: '（可在供销社购买）',
  });
}

/** 玖弦口嚼酒：普通作物任意生长阶段或普通巨大化可用，直接按作物配置道具化并使当刻产量快照 +50%。 */
export async function useFarmMutationKoujiao(
  env: Env,
  guildId: string,
  userId: string,
  slot: number,
): Promise<{ ok: boolean; message: string; propId?: number; propName?: string; quantity?: number }> {
  return useFarmMutationTool(env, guildId, userId, slot, {
    toolKind: FARM_KOUJIAO_SAKE_TOOL_KIND,
    toolName: '玖弦口嚼酒',
    yieldBonusPct: FARM_KOUJIAO_SAKE_YIELD_BONUS_PCT,
    allowAllStages: true,
    requireHerbicideTrigger: false,
    sourceHint: '（由酿酒桶产出）',
  });
}
