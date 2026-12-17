/** FS农场 · 后台可调数值配置（只影响保存后新产生的状态） */
export type FarmLandKey = 'yellow_land' | 'red_land' | 'black_land';
export interface FarmLandTuning {
  growthSpeedMultiplier: number;
  needsWater: boolean;
  autoWeed: boolean;
  harvestMultiplier: number;
  shopDiscountPct: number;
  dailyFreeNormalFertilizer: number;
  dailyFreeAdvancedFertilizer: number;
  dailyFreeStanleyFertilizer: number;
  fertilizerGrowthMultiplier: number;
}
export interface FarmGameConfig {
  giantYieldMultiplier: number;
  goldGiantChancePct: number;
  normalCompostBonusPct: number;
  goldCompostBonusPct: number;
  gigantamaxChancePct: number;
  gigantamaxYieldMultiplier: number;
  weedBonusPct: number;
  dryGrowthRatePct: number;
  dryBreachPenaltyPct: number;
  sunnyGrowthBonusPct: number;
  stormYieldPenaltyPct: number;
  manureRainYieldBonusPct: number;
  offlinePeriodMinutes: number;
  offlineYieldPct: number;
  offlinePopupMinMinutes: number;
  visitInteractions: number;
  theftPenaltyPct: number;
  giantStealBaseMultiplier: number;
  visitMessageMaxChars: number;
  relandBaseCost: number;
  relandCostMultiplier: number;
  relandMaxTimes: number;
  backgroundCountThreshold: number;
  lands: Record<FarmLandKey, FarmLandTuning>;
}
export const DEFAULT_FARM_GAME_CONFIG: FarmGameConfig = {
  giantYieldMultiplier: 4,
  goldGiantChancePct: 10,
  normalCompostBonusPct: 100,
  goldCompostBonusPct: 200,
  gigantamaxChancePct: 50,
  gigantamaxYieldMultiplier: 9,
  weedBonusPct: 10,
  dryGrowthRatePct: 50,
  dryBreachPenaltyPct: 20,
  sunnyGrowthBonusPct: 50,
  stormYieldPenaltyPct: 50,
  manureRainYieldBonusPct: 1000,
  offlinePeriodMinutes: 120,
  offlineYieldPct: 50,
  offlinePopupMinMinutes: 30,
  visitInteractions: 4,
  theftPenaltyPct: 50,
  giantStealBaseMultiplier: 4,
  visitMessageMaxChars: 30,
  relandBaseCost: 1,
  relandCostMultiplier: 10,
  relandMaxTimes: 10,
  backgroundCountThreshold: 10,
  lands: {
    yellow_land: { growthSpeedMultiplier: 1.5, needsWater: true, autoWeed: false, harvestMultiplier: 1, shopDiscountPct: 50, dailyFreeNormalFertilizer: 0, dailyFreeAdvancedFertilizer: 0, dailyFreeStanleyFertilizer: 0, fertilizerGrowthMultiplier: 1 },
    red_land: { growthSpeedMultiplier: 1, needsWater: false, autoWeed: true, harvestMultiplier: 1.1, shopDiscountPct: 0, dailyFreeNormalFertilizer: 5, dailyFreeAdvancedFertilizer: 1, dailyFreeStanleyFertilizer: 3, fertilizerGrowthMultiplier: 1 },
    black_land: { growthSpeedMultiplier: 0.25, needsWater: true, autoWeed: false, harvestMultiplier: 2, shopDiscountPct: 0, dailyFreeNormalFertilizer: 0, dailyFreeAdvancedFertilizer: 0, dailyFreeStanleyFertilizer: 0, fertilizerGrowthMultiplier: 0.25 },
  },
};

const cloneDefaults = (): FarmGameConfig => JSON.parse(JSON.stringify(DEFAULT_FARM_GAME_CONFIG)) as FarmGameConfig;
function num(v: unknown, fallback: number, min: number, max: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}
function int(v: unknown, fallback: number, min: number, max: number): number {
  return Math.trunc(num(v, fallback, min, max));
}
function bool(v: unknown, fallback: boolean): boolean { return typeof v === 'boolean' ? v : fallback; }
/** 容错归一化：用于读取旧JSON或管理员保存，范围与后台输入校验一致。 */
export function normalizeFarmGameConfig(raw: unknown): FarmGameConfig {
  const src = raw && typeof raw === 'object' ? raw as Record<string, any> : {};
  const d = cloneDefaults();
  const out: FarmGameConfig = {
    giantYieldMultiplier: int(src.giantYieldMultiplier, d.giantYieldMultiplier, 1, 1000000),
    goldGiantChancePct: num(src.goldGiantChancePct, d.goldGiantChancePct, 0, 100),
    normalCompostBonusPct: int(src.normalCompostBonusPct, d.normalCompostBonusPct, 0, 1000000),
    goldCompostBonusPct: int(src.goldCompostBonusPct, d.goldCompostBonusPct, 0, 1000000),
    gigantamaxChancePct: num(src.gigantamaxChancePct, d.gigantamaxChancePct, 0, 100),
    gigantamaxYieldMultiplier: int(src.gigantamaxYieldMultiplier, d.gigantamaxYieldMultiplier, 1, 1000000),
    weedBonusPct: num(src.weedBonusPct, d.weedBonusPct, 0, 100000),
    dryGrowthRatePct: num(src.dryGrowthRatePct, d.dryGrowthRatePct, 1, 100),
    dryBreachPenaltyPct: num(src.dryBreachPenaltyPct, d.dryBreachPenaltyPct, 0, 100),
    sunnyGrowthBonusPct: num(src.sunnyGrowthBonusPct, d.sunnyGrowthBonusPct, 0, 100000),
    stormYieldPenaltyPct: num(src.stormYieldPenaltyPct, d.stormYieldPenaltyPct, 0, 100),
    manureRainYieldBonusPct: num(src.manureRainYieldBonusPct, d.manureRainYieldBonusPct, 0, 100000),
    offlinePeriodMinutes: int(src.offlinePeriodMinutes, d.offlinePeriodMinutes, 1, 43200),
    offlineYieldPct: num(src.offlineYieldPct, d.offlineYieldPct, 0, 100000),
    offlinePopupMinMinutes: int(src.offlinePopupMinMinutes, d.offlinePopupMinMinutes, 0, 43200),
    visitInteractions: int(src.visitInteractions, d.visitInteractions, 1, 100),
    theftPenaltyPct: num(src.theftPenaltyPct, d.theftPenaltyPct, 1, 100),
    giantStealBaseMultiplier: num(src.giantStealBaseMultiplier, d.giantStealBaseMultiplier, 1, 1000000),
    visitMessageMaxChars: int(src.visitMessageMaxChars, d.visitMessageMaxChars, 1, 500),
    relandBaseCost: int(src.relandBaseCost, d.relandBaseCost, 0, 1000000000),
    relandCostMultiplier: num(src.relandCostMultiplier, d.relandCostMultiplier, 1, 1000000),
    relandMaxTimes: int(src.relandMaxTimes, d.relandMaxTimes, 1, 1000),
    backgroundCountThreshold: int(src.backgroundCountThreshold, d.backgroundCountThreshold, 1, 1000000),
    lands: d.lands,
  };
  for (const key of Object.keys(d.lands) as FarmLandKey[]) {
    const ls = src.lands && typeof src.lands === 'object' && src.lands[key] && typeof src.lands[key] === 'object' ? src.lands[key] : {};
    const ld = d.lands[key];
    out.lands[key] = {
      growthSpeedMultiplier: num(ls.growthSpeedMultiplier, ld.growthSpeedMultiplier, 0.01, 1000),
      needsWater: bool(ls.needsWater, ld.needsWater),
      autoWeed: bool(ls.autoWeed, ld.autoWeed),
      harvestMultiplier: num(ls.harvestMultiplier, ld.harvestMultiplier, 0.01, 1000000),
      shopDiscountPct: num(ls.shopDiscountPct, ld.shopDiscountPct, 0, 100),
      dailyFreeNormalFertilizer: int(ls.dailyFreeNormalFertilizer, ld.dailyFreeNormalFertilizer, 0, 1000000),
      dailyFreeAdvancedFertilizer: int(ls.dailyFreeAdvancedFertilizer, ld.dailyFreeAdvancedFertilizer, 0, 1000000),
      dailyFreeStanleyFertilizer: int(ls.dailyFreeStanleyFertilizer, ld.dailyFreeStanleyFertilizer, 0, 1000000),
      fertilizerGrowthMultiplier: num(ls.fertilizerGrowthMultiplier, ld.fertilizerGrowthMultiplier, 0.01, 1000),
    };
  }
  return out;
}

export async function getFarmGameConfig(db: D1Database, guildId: string): Promise<FarmGameConfig> {
  try {
    const row = await db.prepare('SELECT config_json FROM farm_game_config WHERE guild_id = ?').bind(guildId).first<{ config_json: string }>();
    if (!row?.config_json) return cloneDefaults();
    return normalizeFarmGameConfig(JSON.parse(row.config_json));
  } catch { return cloneDefaults(); }
}
export async function saveFarmGameConfig(db: D1Database, guildId: string, raw: unknown): Promise<FarmGameConfig> {
  const cfg = normalizeFarmGameConfig(raw);
  await db.prepare("INSERT INTO farm_game_config (guild_id, config_json, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(guild_id) DO UPDATE SET config_json = excluded.config_json, updated_at = datetime('now')").bind(guildId, JSON.stringify(cfg)).run();
  return cfg;
}

/** 给栽培/展示用的土地对象叠加当前配置；历史地块可再用 farm_plots.land_snapshot 覆盖。 */
export function applyFarmLandTuning<T extends { key: string }>(land: T, cfg: FarmGameConfig): T & FarmLandTuning {
  const t = cfg.lands[land.key as FarmLandKey] || DEFAULT_FARM_GAME_CONFIG.lands[land.key as FarmLandKey] || DEFAULT_FARM_GAME_CONFIG.lands.yellow_land;
  return { ...land, ...t };
}
export interface FarmPlotLandSnapshot {
  growthSpeedMultiplier: number;
  needsWater: boolean;
  autoWeed: boolean;
  harvestMultiplier: number;
  weedBonusPct: number;
  dryGrowthRatePct: number;
}
export function parseFarmPlotLandSnapshot(raw: unknown): Partial<FarmPlotLandSnapshot> {
  try {
    const o = typeof raw === 'string' ? (raw ? JSON.parse(raw) : {}) : raw;
    if (!o || typeof o !== 'object') return {};
    const src = o as Record<string, unknown>;
    const out: Partial<FarmPlotLandSnapshot> = {};
    const g = Number(src.growthSpeedMultiplier);
    const h = Number(src.harvestMultiplier);
    const w = Number(src.weedBonusPct);
    const d = Number(src.dryGrowthRatePct);
    if (Number.isFinite(g) && g > 0) out.growthSpeedMultiplier = g;
    if (Number.isFinite(h) && h > 0) out.harvestMultiplier = h;
    if (Number.isFinite(w) && w >= 0) out.weedBonusPct = w;
    if (Number.isFinite(d) && d > 0) out.dryGrowthRatePct = d;
    if (typeof src.needsWater === 'boolean') out.needsWater = src.needsWater;
    if (typeof src.autoWeed === 'boolean') out.autoWeed = src.autoWeed;
    return out;
  } catch { return {}; }
}
export function makeFarmPlotLandSnapshot(land: FarmLandTuning, weedBonusPct: number, dryGrowthRatePct: number): string {
  return JSON.stringify({ growthSpeedMultiplier: land.growthSpeedMultiplier, needsWater: land.needsWater, autoWeed: land.autoWeed, harvestMultiplier: land.harvestMultiplier, weedBonusPct: Number(weedBonusPct) || 0, dryGrowthRatePct: Number(dryGrowthRatePct) || 50 });
}
export function applyPlotLandSnapshot<T extends { key: string }>(land: T, raw: unknown): T & Partial<FarmPlotLandSnapshot> {
  return { ...land, ...parseFarmPlotLandSnapshot(raw) };
}
