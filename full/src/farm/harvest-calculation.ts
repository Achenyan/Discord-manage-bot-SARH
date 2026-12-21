import { parseFarmPlotLandSnapshot } from '../farm-config';
import type { FarmLandDef } from './foundation';
import type { FarmCrop } from './crops';
import {
  normalizeFarmWeatherHarvestMultiplier, type FarmPlot, type FarmPlotBuff, getFarmPlotLandForCrop, getFarmEffectiveWeedCount,
  getFarmHarvestAmount, getFarmCompostBonusPct, hasFarmCompostBuff
} from './growth';
import { applyFarmFoodYieldMultiplier } from './food-effects';

/** 普通采收与变异取快照使用相同参数。巨大化成形只保存基础值。 */
export function plotHarvest(crop: FarmCrop, land: FarmLandDef, plot: FarmPlot, buff?: FarmPlotBuff | null,
  options: { weather?: number; giantBase?: boolean; extraFertilizer?: number; compostPct?: number } = {}) {
  const plotLand = getFarmPlotLandForCrop(plot, land);
  const landBonusPct = Math.max(0, Number(plot.tech_land_harvest_bonus_pct) || 0);
  const effectiveLand = landBonusPct > 0
    ? { ...plotLand, harvestMultiplier: Number(plotLand.harvestMultiplier) + landBonusPct / 100 }
    : plotLand;
  const compost = options.compostPct !== undefined || hasFarmCompostBuff(buff);
  const amount = getFarmHarvestAmount(crop, effectiveLand, {
    weedCount: getFarmEffectiveWeedCount(plotLand, plot.weed_mask, plot),
    weedBonusPct: parseFarmPlotLandSnapshot(plot.land_snapshot).weedBonusPct ?? 10,
    compost,
    compostBonusPct: compost ? options.compostPct ?? getFarmCompostBonusPct(buff) : undefined,
    weatherMultiplier: options.weather ?? normalizeFarmWeatherHarvestMultiplier(plot.weather_harvest_mult),
    fertilizerPct: (Number(plot.fert_yield_pct) || 0) + (options.extraFertilizer || 0),
    techYieldPct: options.giantBase ? 0 : Number(plot.tech_tree_yield_pct) || 0,
  });
  return applyFarmFoodYieldMultiplier(amount, plot.food_yield_mult);
}
