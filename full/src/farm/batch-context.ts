import { type FarmGameConfig, getFarmGameConfig } from '../farm-config';
import { Env } from '../types';
import { FarmCrop } from './crops';
import { type FarmLandDef, type FarmPlayer, getFarmPlayer } from './foundation';
import { processFarmGiantCandidates } from './giants';
import { FARM_SLOT_COUNT, FarmPlot, FarmPlotBuff } from './growth';
import { ensureFarmWeather, type FarmWeatherInfo } from './weather';
import { FARM_MAIN_SLOT_COUNT_EXPANDED, isFlowerbedSlot } from './land-tech';

/** 由同一次批量请求的入口与结果视图共用。提交后的库存和地块仍从数据库读取。 */
export interface FarmBatchContext {
  owner?: FarmPlayer | null;
  now?: number;
  tuning?: FarmGameConfig;
  weatherInfo?: FarmWeatherInfo;
  giantSettled?: boolean;
}

export function getBatchOwner(env: Env, guildId: string, userId: string, context?: FarmBatchContext) {
  return context?.owner !== undefined
    ? Promise.resolve(context.owner)
    : getFarmPlayer(env.DB, guildId, userId);
}

export function batchOwnerOffline(owner: FarmPlayer | null): boolean {
  return Number(owner?.offline_mode) === 1 && Number(owner?.offline_started_at) > 0;
}

/** 天气可能写入地块，因此先完成天气，再加载给动作和巨大化共用的地块快照。 */
export async function getBatchWeather(env: Env, guildId: string, context: FarmBatchContext) {
  const now = context.now ??= Date.now();
  const tuning = context.tuning ??= await getFarmGameConfig(env.DB, guildId);
  context.weatherInfo ??= await ensureFarmWeather(env, guildId, now, tuning);
  return { now, tuning };
}

export async function settleBatchGiants(
  env: Env, guildId: string, userId: string, land: FarmLandDef,
  now: number, context: FarmBatchContext, crops?: FarmCrop[], plots?: FarmPlot[], buffs?: FarmPlotBuff[],
) {
  await processFarmGiantCandidates(env, guildId, userId, land, now, crops, plots, false, buffs, context.tuning);
  context.giantSettled = true;
}

/** 网页选格模式传入的选中槽位；undefined 表示未指定（Discord 旧调用按全部可生效地块处理）。 */
export function normalizeSelectedSlots(selectedSlots?: number[]): Set<number> | null {
  if (selectedSlots === undefined) return null;
  const set = new Set<number>();
  for (const raw of Array.isArray(selectedSlots) ? selectedSlots : []) {
    const n = Math.trunc(Number(raw));
    if (Number.isInteger(n) && ((n >= 0 && n < FARM_MAIN_SLOT_COUNT_EXPANDED) || isFlowerbedSlot(n))) set.add(n);
  }
  return set;
}
