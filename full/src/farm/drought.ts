import { commitRequired } from '../settlement';
/** FS农场 · 干旱跨阶段减产。 */
import { Env } from '../types';
import { getFarmGameConfig } from '../farm-config';
import { FarmCrop, getFarmCrop } from './crops';
import { FarmLandDef } from './foundation';
import { FarmPlot, getFarmGrowthForPlot, normalizeFarmWeatherHarvestMultiplier } from './growth';
import type { FarmGameConfig } from '../farm-config';

function droughtPlan(plot:FarmPlot, crop:FarmCrop, land:FarmLandDef, nowMs:number) {
  if (!land.needsWater || Number(plot.weather_destroyed) || Number(plot.dry_withered) || Number(plot.giant_id)>0) return null;
  const g = getFarmGrowthForPlot(crop, plot, nowMs, land);
  const mask = Math.max(0, Math.trunc(Number(plot.dry_mask) || 0));
  const newStages = Array.from(new Set(g.dryBreaches || []))
    .filter((s) => Number.isInteger(s) && s >= 0 && s < 3 && !(mask & (1 << s)))
    .sort((a, b) => a - b);
  return newStages.length ? {plot,mask,newStages} : null;
}

/** 同一轮只读一次减产配置，无新增干涸阶段时不发查询。 */
export async function settleDrought(env:Env, plots:FarmPlot[], crops:Map<number,FarmCrop>, land:FarmLandDef, nowMs:number,
  getTuning:()=>Promise<FarmGameConfig>) {
  const plans = plots.flatMap(plot => {
    const crop = crops.get(Number(plot.crop_id));
    const plan = crop && droughtPlan(plot,crop,land,nowMs);
    return plan ? [plan] : [];
  });
  if (!plans.length) return false;
  const tuning = await getTuning();
  const penaltyPct = Number.isFinite(Number(tuning.dryBreachPenaltyPct))
    ? Math.max(0, Math.min(100, Number(tuning.dryBreachPenaltyPct)))
    : 20;
  const writes = plans.map(({plot,mask,newStages}) => {
    let mult = normalizeFarmWeatherHarvestMultiplier(plot.weather_harvest_mult);
    for (const s of newStages) {
      mask |= 1 << s;
      mult = Math.round(mult * (1 - penaltyPct / 100) * 1000000) / 1000000;
    }
  
    const version = Math.max(0, Math.trunc(Number(plot.state_version) || 0));
    const statement = env.DB
      .prepare("UPDATE farm_plots SET weather_harvest_mult = ?, dry_mask = ?, state_version = COALESCE(state_version, 0) + 1, updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND user_id = ? AND COALESCE(state_version, 0) = ? AND dry_withered = 0 AND weather_destroyed = 0")
      .bind(mult, mask, plot.id, plot.guild_id, plot.user_id, version);
    return {statement,plot,mask,mult,version};
  });
  const rows = await commitRequired(env.DB, writes.map(w => w.statement));
  if (!rows) throw new Error('干旱结算期间地块已变化，请刷新');
  for (const { plot, mask, mult, version } of writes) {
    plot.weather_harvest_mult = mult;
    plot.dry_mask = mask;
    plot.state_version = version + 1;
  }
  return true;
}

/**
 * 处理干涸的跨阶段惩罚（懒触发，类似天气）：
 * - 某个生长阶段一直处于干涸状态直至进入下一阶段（没有浇水解除）→ 该阶段记一次干涸跨阶段，最终产量 ×0.8（-20%）
 * - 干涸扣产只累计减少最终产量，不再导致植物枯死（即使按当前状态预估最终收成 ≤1）
 * - 干涸跨阶段可多次发生并累计（幼苗 / 生长 / 花期最多各一次）
 * - 红土地不具备干涸状态，不会触发
 * 返回值可能是被更新的同一个 plot。
 */
export async function processFarmDroughtForPlot(env: Env, plot: FarmPlot, land: FarmLandDef, cropArg?: FarmCrop | null, nowMs: number = Date.now()): Promise<FarmPlot> {
  if (!plot) return plot;
  if (Number(plot.weather_destroyed) === 1 || Number(plot.dry_withered) === 1) return plot;
  if (Number(plot.giant_id) > 0) return plot;
  if (!land.needsWater) return plot;
  let crop = cropArg;
  if (crop === undefined) crop = await getFarmCrop(env.DB, plot.guild_id, plot.crop_id);
  if (!crop) return plot;
  await settleDrought(env,[plot],new Map([[Number(crop.id),crop]]),land,nowMs,()=>getFarmGameConfig(env.DB,plot.guild_id));
  return plot;
}
