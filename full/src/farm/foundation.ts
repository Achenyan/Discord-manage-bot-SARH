/** FS农场 · 土地、玩家与通用数据基础。 */
import { applyFarmLandTuning, getFarmGameConfig, type FarmGameConfig } from '../farm-config';
import { Env } from '../types';
/** FS农场 主题色：泥土色 */
export const FARM_SOIL_COLOR = 0x8b5a2b;

export type FarmLandKey = 'yellow_land' | 'red_land' | 'black_land';

export interface FarmLandDef {
  key: FarmLandKey;
  name: string;
  /** 地图图片（相对站点根路径） */
  image: string;
  /** 环境增益说明（显示在认领预览 / 农场里） */
  effectText: string;
  /** 生长速度倍率：1.5 = 生长速度 +50%；0.25 = 生长速度 -75%（各阶段耗时 ×4） */
  growthSpeedMultiplier: number;
  /** 是否需要浇水；红土地为不需要 */
  needsWater: boolean;
  /** 是否自动视为已完成每阶段除草；红土地自动获得满额 +30% 除草加成，不再手动除草 */
  autoWeed: boolean;
  /** 采收数量倍率：1.1 = 产量 +10%；2 = 产量 +100% */
  harvestMultiplier: number;
  /** 供销社资历/鸡屎标价的种子与农具折扣百分比（粮食回收不参与）；0=无折扣 */
  shopDiscountPct: number;
  /** 红土地每日自动发放到农具背包的普通肥料数量（仅当天，不补发） */
  dailyFreeNormalFertilizer: number;
  /** 红土地每日自动发放到农具背包的高级肥料数量（仅当天，不补发） */
  dailyFreeAdvancedFertilizer: number;
  /** 红土地每日自动发放到农具背包的史丹利复合肥数量（仅当天，不补发） */
  dailyFreeStanleyFertilizer: number;
  /** 肥料本次使用的加速生长倍率：黑土地为 1/4，其余土地为 1；不影响产量提升部分 */
  fertilizerGrowthMultiplier: number;
}

export const FARM_LANDS: FarmLandDef[] = [
  { key: 'yellow_land', name: '黄土地', image: '/farm/map/yellow_land_map.png', effectText: '植物生长速度提升50%；供销社种子与农具的资历、鸡屎价格降低50%（粮食回收不参与）', growthSpeedMultiplier: 1.5, needsWater: true, autoWeed: false, harvestMultiplier: 1, shopDiscountPct: 50, dailyFreeNormalFertilizer: 0, dailyFreeAdvancedFertilizer: 0, dailyFreeStanleyFertilizer: 0, fertilizerGrowthMultiplier: 1 },
  { key: 'red_land', name: '红土地', image: '/farm/map/red_land_map.png', effectText: '无需浇水、无需除草（自动获得满额除草加成）；作物产量提升10%；每天自动获得普通肥料×5、高级肥料×1、史丹利复合肥×3', growthSpeedMultiplier: 1, needsWater: false, autoWeed: true, harvestMultiplier: 1.1, shopDiscountPct: 0, dailyFreeNormalFertilizer: 5, dailyFreeAdvancedFertilizer: 1, dailyFreeStanleyFertilizer: 3, fertilizerGrowthMultiplier: 1 },
  { key: 'black_land', name: '黑土地', image: '/farm/map/black_land_map.png', effectText: '作物产量提升100%；作物生长速度降低75%（各阶段耗时变为原来的4倍）；肥料加速生长效果为1/4', growthSpeedMultiplier: 0.25, needsWater: true, autoWeed: false, harvestMultiplier: 2, shopDiscountPct: 0, dailyFreeNormalFertilizer: 0, dailyFreeAdvancedFertilizer: 0, dailyFreeStanleyFertilizer: 0, fertilizerGrowthMultiplier: 0.25 },
];

export function getFarmLand(key: string): FarmLandDef | null {
  for (const l of FARM_LANDS) if (l.key === key) return l;
  return null;
}

/** D1 batch / run 结果是否实际发生变化（兼容 RETURNING 结果与 meta.changes）。 */
export function farmD1Changes(res: D1Result | undefined | null): number {
  const n = Number((res?.meta as { changes?: number } | undefined)?.changes);
  if (Number.isFinite(n) && n > 0) return n;
  return Array.isArray(res?.results) ? res.results.length : 0;
}
/** 当前生效土地配置（后台数值覆盖默认定义）。 */
export async function getEffectiveFarmLand(db: D1Database, guildId: string, key: string, prefetchedConfig?: FarmGameConfig): Promise<FarmLandDef | null> {
  const base = getFarmLand(key);
  if (!base) return null;
  return applyFarmLandTuning(base, prefetchedConfig || await getFarmGameConfig(db, guildId));
}
export async function listEffectiveFarmLands(db: D1Database, guildId: string, prefetchedConfig?: FarmGameConfig): Promise<FarmLandDef[]> {
  const cfg = prefetchedConfig || await getFarmGameConfig(db, guildId);
  return FARM_LANDS.map((l) => applyFarmLandTuning(l, cfg));
}

/** 当前土地实际生效的肥料加速生长分钟数（黑土地为配置值的 1/4；产量提升部分不受影响） */
export function getFarmFertilizerGrowthMinutes(land: Pick<FarmLandDef, 'fertilizerGrowthMultiplier'> | null | undefined, configuredMinutes: number): number {
  const raw = Math.max(0, Number(configuredMinutes) || 0);
  const mult = Number(land?.fertilizerGrowthMultiplier);
  const factor = Number.isFinite(mult) && mult > 0 ? mult : 1;
  return Math.round(raw * factor * 10000) / 10000;
}

export function farmImageUrl(env: Env, land: FarmLandDef): string {
  const origin = String(env.ORIGIN ?? 'https://fs.achenyan.xyz').replace(/\/$/, '');
  return origin + land.image;
}

export interface FarmPlayer {
  guild_id: string;
  user_id: string;
  land: string;
  claimed_at: string;
  updated_at: string;
  /** 当前展示的金巨大化雕像 key；空字符串=未配置 */
  exhibit_key?: string;
  /** 1=离线模式中：作物暂停生长，田地操作与访客互动暂停 */
  offline_mode?: number;
  /** 离线模式开启的毫秒时间戳 */
  offline_started_at?: number | null;
  /** 网页版持久背景 key：空=默认，tomato/watermelon/cabbage=对应作物背景 */
  background_key?: string;
  /** 已成功更换土地次数（终身最多10次，下一次费用按10的幂递增） */
  reland_count?: number;
}

export async function getFarmPlayer(db: D1Database, guildId: string, userId: string): Promise<FarmPlayer | null> {
  return db
    .prepare('SELECT guild_id, user_id, land, claimed_at, updated_at, exhibit_key, offline_mode, offline_started_at, background_key, reland_count FROM farm_players WHERE guild_id = ? AND user_id = ?')
    .bind(guildId, userId)
    .first<FarmPlayer>();
}

/** 认领一块土地（每人只有一次；已认领过返回 false） */
export async function claimFarmLand(db: D1Database, guildId: string, userId: string, land: string): Promise<boolean> {
  const res = await db
    .prepare(
      "INSERT INTO farm_players (guild_id, user_id, land, claimed_at, updated_at) VALUES (?, ?, ?, datetime('now'), datetime('now')) ON CONFLICT(guild_id, user_id) DO NOTHING"
    )
    .bind(guildId, userId, land)
    .run();
  return Number((res.meta as { changes?: number })?.changes ?? 0) > 0;
}
