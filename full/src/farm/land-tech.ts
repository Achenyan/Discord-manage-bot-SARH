/** FS农场 · 土地改造科技树效果、动态槽位与花坛固定红土地属性。 */
import { getFarmTechTreeEffectTotals } from './tech-effects';
import { FARM_TECH_TREE_LAND_KEY } from './tech-model';
import type { FarmLandDef } from './foundation';

export const FARM_MAIN_SLOT_COUNT = 12;
export const FARM_MAIN_SLOT_COUNT_EXPANDED = 16;
export const FARM_FLOWERBED_SLOT_BASE = 100;
export const FARM_FLOWERBED_SLOT_COUNT = 4;
export const FARM_FLOWERBED_LAND_KEY = 'flowerbed';

export interface FarmLandTechEffects {
  noWaterChancePct: number;
  seedRetentionChancePct: number;
  mineReuseChancePct: number;
  radioErrorReductionPct: number;
  autoWeedChancePct: number;
  landHarvestBonusPct: number;
  flowerbedCount: number;
  extraLandSlots: number;
}

export const EMPTY_FARM_LAND_TECH_EFFECTS: FarmLandTechEffects = {
  noWaterChancePct: 0, seedRetentionChancePct: 0, mineReuseChancePct: 0, radioErrorReductionPct: 0,
  autoWeedChancePct: 0, landHarvestBonusPct: 0, flowerbedCount: 0, extraLandSlots: 0,
};

/** 独立概率判定（传入百分比0-100）；random 可注入便于测试。 */
export function rollFarmLandChance(chancePct: number, random: () => number = Math.random): boolean {
  const pct = Math.max(0, Math.min(100, Number(chancePct) || 0));
  if (pct <= 0) return false;
  if (pct >= 100) return true;
  return random() * 100 < pct;
}

/** 种子留存（省事改造Ⅱ）：仅在紧邻的完整收获 DELETE 实际 changes()=1 时原子给对应作物种子×1。 */
export function buildFarmSeedRetentionInsert(db: D1Database, guildId: string, userId: string, cropId: number): D1PreparedStatement {
  return db.prepare(`INSERT INTO farm_seeds (guild_id,user_id,crop_id,quantity,updated_at)
    SELECT ?,?,?,1,datetime('now') WHERE changes()=1
    ON CONFLICT(guild_id,user_id,crop_id) DO UPDATE SET quantity=quantity+1,updated_at=datetime('now')
    RETURNING quantity`).bind(guildId, userId, cropId);
}

export function landTechEffectsFromTotals(totals: { byCrop?: Record<string, Partial<FarmLandTechEffects>> } | null | undefined): FarmLandTechEffects {
  const raw = totals?.byCrop?.[FARM_TECH_TREE_LAND_KEY];
  if (!raw) return { ...EMPTY_FARM_LAND_TECH_EFFECTS };
  return {
    noWaterChancePct: Math.max(0, Math.min(100, Number(raw.noWaterChancePct) || 0)),
    seedRetentionChancePct: Math.max(0, Math.min(100, Number(raw.seedRetentionChancePct) || 0)),
    mineReuseChancePct: Math.max(0, Math.min(100, Number(raw.mineReuseChancePct) || 0)),
    radioErrorReductionPct: Math.max(0, Math.min(100, Number(raw.radioErrorReductionPct) || 0)),
    autoWeedChancePct: Math.max(0, Math.min(100, Number(raw.autoWeedChancePct) || 0)),
    landHarvestBonusPct: Math.max(0, Number(raw.landHarvestBonusPct) || 0),
    flowerbedCount: Math.min(1, Math.max(0, Math.trunc(Number(raw.flowerbedCount) || 0))),
    extraLandSlots: Math.min(4, Math.max(0, Math.trunc(Number(raw.extraLandSlots) || 0))),
  };
}

export async function getFarmLandTechEffects(db: D1Database, guildId: string, userId: string): Promise<FarmLandTechEffects> {
  try {
    return landTechEffectsFromTotals(await getFarmTechTreeEffectTotals(db, guildId, userId));
  } catch {
    return { ...EMPTY_FARM_LAND_TECH_EFFECTS };
  }
}

export function isFlowerbedSlot(slot: unknown): boolean {
  const n = Number(slot);
  return Number.isInteger(n) && n >= FARM_FLOWERBED_SLOT_BASE && n < FARM_FLOWERBED_SLOT_BASE + FARM_FLOWERBED_SLOT_COUNT;
}

export function farmMainSlotCount(effects: Pick<FarmLandTechEffects, 'extraLandSlots'> | null | undefined): number {
  return FARM_MAIN_SLOT_COUNT + Math.min(4, Math.max(0, Math.trunc(Number(effects?.extraLandSlots) || 0)));
}

export function farmFlowerbedSlotCount(effects: Pick<FarmLandTechEffects, 'flowerbedCount'> | null | undefined): number {
  return Number(effects?.flowerbedCount) > 0 ? FARM_FLOWERBED_SLOT_COUNT : 0;
}

/** 当前玩家全部可用槽位：主土地 0..11（或0..15）与花坛 100..103。 */
export function farmAllowedSlots(effects: FarmLandTechEffects | null | undefined): number[] {
  const out: number[] = [];
  for (let s = 0; s < farmMainSlotCount(effects); s++) out.push(s);
  if (farmFlowerbedSlotCount(effects) > 0) for (let i = 0; i < FARM_FLOWERBED_SLOT_COUNT; i++) out.push(FARM_FLOWERBED_SLOT_BASE + i);
  return out;
}

export function isFarmSlotAllowed(slot: unknown, effects: FarmLandTechEffects | null | undefined): boolean {
  const n = Number(slot);
  if (!Number.isInteger(n)) return false;
  if (n >= 0 && n < farmMainSlotCount(effects)) return true;
  return isFlowerbedSlot(n) && farmFlowerbedSlotCount(effects) > 0;
}

/** 花坛固定红土地属性：免水免草，生长/收获倍率均为1；不可巨大化。 */
export const FARM_FLOWERBED_LAND: FarmLandDef = {
  key: FARM_FLOWERBED_LAND_KEY as FarmLandDef['key'],
  name: '花坛',
  image: '/farm/map/flowerbed.png',
  effectText: '固定红土地属性：无需浇水、无需除草（自动满额除草加成）；生长与收获倍率均为1；不可参与巨大化/极巨化',
  growthSpeedMultiplier: 1,
  needsWater: false,
  autoWeed: true,
  harvestMultiplier: 1,
  shopDiscountPct: 0,
  dailyFreeNormalFertilizer: 0,
  dailyFreeAdvancedFertilizer: 0,
  dailyFreeStanleyFertilizer: 0,
  fertilizerGrowthMultiplier: 1,
};
