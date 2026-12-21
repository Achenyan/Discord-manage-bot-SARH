/** FS农场 · 生长、产量、除草、沤肥的纯规则。 */
import { applyPlotLandSnapshot, parseFarmPlotLandSnapshot } from '../farm-config';
import { FarmCrop } from './crops';
import { FarmLandDef, getFarmLand } from './foundation';
// ---------------- FS农场 · 种植 / 生长 / 采收 ----------------

export type FarmStage = 'seed' | 'seedling' | 'growing' | 'flowering' | 'fruiting' | 'wilted';
export const FARM_STAGES: FarmStage[] = ['seedling', 'growing', 'flowering', 'fruiting'];
export const FARM_ORNAMENTAL_STAGES: FarmStage[] = ['seed', 'seedling', 'growing', 'flowering', 'fruiting', 'wilted'];
export const FARM_STAGE_LABEL: Record<FarmStage, string> = { seed: '种子', seedling: '幼苗期', growing: '生长期', flowering: '花期', fruiting: '结果期', wilted: '枯萎期' };

/** 种植默认从幼苗期开始；按配置的分钟数依次推进：幼苗→生长期→花期→结果期。0 表示不推进（停在当前阶段） */
export interface FarmGrowth {
  stage: FarmStage;
  stageIndex: number;
  /** 下一阶段开始时的时间戳（毫秒）；没有下一阶段或未配置时为 null */
  nextAtMs: number | null;
  /** 距离下一阶段还剩多少毫秒 */
  remainMs: number;
  /** 当前阶段是否处于干涸（红土地 / 已浇水 / 结果期 → false） */
  dry: boolean;
  /** 已经结束、且结束前一直未解除干涸的阶段下标（用于每个阶段枯到下一阶段时扣产/枯死） */
  dryBreaches: number[];
  /** 进入当前阶段的估算时间戳（毫秒）；force_fruiting 等无法追踪起点的旧状态为 null */
  stageStartedAtMs?: number | null;
}

function parseSqlUtc(s: string): number {
  const t = String(s || '').trim().replace(' ', 'T');
  const ms = Date.parse(t.endsWith('Z') ? t : t + 'Z');
  return Number.isFinite(ms) ? ms : Date.now();
}

/** 读 farm_plots.water_times（JSON 数组，下标=阶段，值=浇水时间戳 ms） */
export function parseFarmWaterTimes(raw: unknown): Array<number | null> {
  let arr: unknown = raw;
  if (typeof raw === 'string') {
    try { arr = JSON.parse(raw || '[]'); } catch { arr = []; }
  }
  if (!Array.isArray(arr)) return [];
  return arr.slice(0, 4).map((v) => (v !== null && v !== undefined && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null));
}

/** 读 farm_plots.weather_sun_events（JSON 数组：每次晴天生效的时间戳 ms，永久生长加速 ×1.5 可累计） */
export function parseFarmSunEvents(raw: unknown): number[] {
  let arr: unknown = raw;
  if (typeof raw === 'string') {
    try { arr = JSON.parse(raw || '[]'); } catch { arr = []; }
  }
  if (!Array.isArray(arr)) return [];
  return arr.map((v) => Number(v)).filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
}

/** 每次晴天事件对应的生长加成百分比快照；旧事件缺省按迁移前 +50% 计算。 */
export function parseFarmSunBonusPcts(raw: unknown): number[] {
  let arr: unknown = raw;
  if (typeof raw === 'string') {
    try { arr = JSON.parse(raw || '[]'); } catch { arr = []; }
  }
  if (!Array.isArray(arr)) return [];
  return arr.map((v) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : 50;
  });
}
/** 已种植作物的土地：旧作物没有快照→迁移前默认土地；新作物→种下时的土地数值快照。 */
export function getFarmPlotLandForCrop<T extends FarmLandDef>(plot: Pick<FarmPlot, 'land_snapshot'> | null | undefined, land: T): T {
  const legacy = getFarmLand(String(land.key || '')) || land;
  return applyPlotLandSnapshot(legacy as T, plot?.land_snapshot || '');
}
/** 统一生成已种作物生长计算的地块与晴天加成快照选项。 */
export function getFarmPlotGrowthArgs(plot: FarmPlot, land: FarmLandDef): { land: FarmLandDef; speed: number; dryRatePct: number; opts: { waterTimes: Array<number | null>; needsWater: boolean; sunnyEvents: number[]; sunnyBonusPcts: number[]; dryGrowthRatePct: number; fertEvents: FarmFertBoostEvent[]; forceFruiting: boolean; floweringResetAt?: number } } {
  const effective = getFarmPlotLandForCrop(plot, land);
  const dryRatePct = parseFarmPlotLandSnapshot(plot.land_snapshot).dryGrowthRatePct ?? 50;
  const waterTimes = parseFarmWaterTimes(plot.water_times);
  // 省事改造Ⅰ：每个需水阶段（幼苗/生长/花期）进入时独立50%概率免浇水；确定性掷骰，
  // 以地块实例+种植时间+长期轮次+回花期时间作种子，跨查询稳定且长期每轮重置后重新掷骰。
  for (let stage = 0; stage < 3; stage++) {
    if (waterTimes[stage] == null && farmLandStageRoll(plot, stage, 'water') < Math.max(0, Number(plot.tech_land_no_water_pct) || 0)) {
      waterTimes[stage] = 1;
    }
  }
  return {
    land: effective,
    speed: effective.growthSpeedMultiplier,
    dryRatePct,
    opts: {
      waterTimes,
      needsWater: effective.needsWater,
      sunnyEvents: parseFarmSunEvents(plot.weather_sun_events),
      sunnyBonusPcts: parseFarmSunBonusPcts(plot.weather_sun_bonus_pcts),
      dryGrowthRatePct: dryRatePct,
      fertEvents: parseFarmFertBoostEvents(plot.fert_boost_events),
      forceFruiting: Number(plot.force_fruiting) === 1,
      floweringResetAt: Number(plot.flowering_reset_at) || undefined,
    },
  };
}

/** 已除草次数（bit0 幼苗期 / bit1 生长期 / bit2 花期，最多 3 次） */
export function countFarmWeedUses(mask: unknown): number {
  let m = Math.max(0, Math.trunc(Number(mask) || 0));
  let c = 0;
  while (m > 0) { c += m & 1; m >>>= 1; }
  return Math.min(3, c);
}

/** 实际用于产量计算的除草次数：红土地自动视为三阶段均完成（+30%），其他土地读取手动除草记录 */
export function getFarmEffectiveWeedCount(land: Pick<FarmLandDef, 'autoWeed'> | null | undefined, mask: unknown, plot?: Pick<FarmPlot, 'id' | 'planted_at' | 'long_term_harvest_count' | 'flowering_reset_at' | 'tech_land_auto_weed_pct'> | null): number {
  return land?.autoWeed ? 3 : countFarmWeedUses(getFarmPlotEffectiveWeedMask(plot, mask));
}

/** 土地改造·省事改造Ⅲ：进入每个新阶段时独立概率自动获得该阶段除草加成（不写入 weed_mask）。 */
export function getFarmPlotEffectiveWeedMask(plot: Pick<FarmPlot, 'id' | 'planted_at' | 'long_term_harvest_count' | 'flowering_reset_at' | 'tech_land_auto_weed_pct'> | null | undefined, rawMask: unknown): number {
  let mask = Math.max(0, Math.trunc(Number(rawMask) || 0));
  const pct = Math.max(0, Number(plot?.tech_land_auto_weed_pct) || 0);
  if (!plot || pct <= 0) return mask;
  for (let stage = 0; stage < 3; stage++) {
    if (!(mask & (1 << stage)) && farmLandStageRoll(plot, stage, 'weed') < pct) mask |= 1 << stage;
  }
  return mask;
}

function farmLandStageRoll(plot: Pick<FarmPlot, 'id' | 'planted_at' | 'long_term_harvest_count' | 'flowering_reset_at'>, stage: number, kind: 'water' | 'weed'): number {
  // 不包含 planted_at：离线模式会平移 planted_at 保持生长矩阵，若参与种子会导致离线前后免水/自动除草结果漂移。每次新种植是新的 farm_plots.id，长期每轮由计数/回花期时间区分。
  const seed = `${kind}:${Number(plot.id) || 0}:${Number(plot.long_term_harvest_count) || 0}:${Number(plot.flowering_reset_at) || 0}:${stage}`;
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return ((h >>> 0) / 4294967296) * 100;
}

/**
 * 计算当前生长阶段。
 * - 非红土地：每个阶段开始就干涸（刚种下也算进入幼苗期）；浇水后本阶段解除，下一阶段再次干涸。
 * - 干涸时生长速度降低 50%。
 * - 红土地（needsWater=false）：不会干涸，按正常速度推进。
 * - sunnyEvents：每次晴天切换给在场非结果期植物永久 +50% 生长速度（×1.5，可累计）；按生效时间戳分段计算。
 * - forceFruiting：被大粪雨直接催到结果期。
 */
export interface FarmFertBoostEvent {
  /** 使用肥料的时刻（毫秒时间戳） */
  at: number;
  /** 生长增快的分钟数（按基础生长分钟直接跳过，不受土地/天气/干涸速度影响） */
  minutes: number;
  /** 使用时的肥料商店物品 ID；历史记录可缺省。用于识别金坷垃催熟的金巨大化配方 */
  itemId?: number;
  /** 极巨化配方事件绑定：写入时九宫格按固定槽位顺序的地块实例 ID（缺株为 0）。历史事件无此字段。 */
  gmaxPlotIds?: number[];
  /** 极巨化配方事件绑定：与 gmaxPlotIds 同序的作物 ID（缺株为 0）。 */
  gmaxCropIds?: number[];
}

/** 解析 farm_plots.fert_boost_events（[{at,minutes}]） */
export function parseFarmFertBoostEvents(raw: unknown): FarmFertBoostEvent[] {
  let arr: unknown = raw;
  if (typeof raw === 'string') {
    try { arr = JSON.parse(raw || '[]'); } catch { arr = []; }
  }
  if (!Array.isArray(arr)) return [];
  const out: FarmFertBoostEvent[] = [];
  for (const e of arr) {
    if (!e || typeof e !== 'object') continue;
    const at = Number((e as { at?: unknown }).at);
    const minutes = Number((e as { minutes?: unknown }).minutes);
    if (Number.isFinite(at) && at > 0 && Number.isFinite(minutes) && minutes >= 0) {
      const rawItemId = Number((e as { itemId?: unknown }).itemId);
      const itemId = Number.isInteger(rawItemId) && rawItemId > 0 ? rawItemId : undefined;
      const rawPlotIds = (e as { gmaxPlotIds?: unknown }).gmaxPlotIds;
      const rawCropIds = (e as { gmaxCropIds?: unknown }).gmaxCropIds;
      let binding: Pick<FarmFertBoostEvent, 'gmaxPlotIds' | 'gmaxCropIds'> = {};
      if (Array.isArray(rawPlotIds) && Array.isArray(rawCropIds) && rawPlotIds.length === 9 && rawCropIds.length === 9) {
        const plotIds = rawPlotIds.map(Number);
        const cropIds = rawCropIds.map(Number);
        if (plotIds.every((n) => Number.isInteger(n) && n >= 0) && cropIds.every((n) => Number.isInteger(n) && n >= 0)) {
          binding = { gmaxPlotIds: plotIds, gmaxCropIds: cropIds };
        }
      }
      out.push({ at, minutes: Math.min(1000000, minutes), ...(itemId !== undefined ? { itemId } : {}), ...binding });
    }
  }
  out.sort((x, y) => x.at - y.at);
  return out;
}

/**
 * 计算当前生长阶段。
 * - 非红土地：每个阶段开始就干涸；浇水后本阶段解除，下一阶段再次干涸；干涸时生长速度降低 50%。
 * - 红土地（needsWater=false）：不会干涸，按正常速度推进。
 * - sunnyEvents：每次晴天切换给在场非结果期植物永久 +50% 生长速度（×1.5，可累计）。
 * - fertEvents：肥料在 at 时刻直接跳过 minutes 分钟基础生长量（可跨阶段）。
 * - forceFruiting：被大粪雨直接催到结果期。
 */
export function getFarmGrowth(
  crop: Pick<FarmCrop, 'grow_seedling_minutes' | 'grow_growing_minutes' | 'grow_flowering_minutes'>
    & Partial<Pick<FarmCrop, 'ornamental' | 'grow_seed_minutes' | 'grow_wither_minutes'>>,
  plantedAt: string,
  nowMs: number = Date.now(),
  speedMultiplier: number = 1,
  opts?: { waterTimes?: Array<number | null>; needsWater?: boolean; sunnyEvents?: number[]; sunnyBonusPcts?: number[]; sunnyBonusPct?: number; dryGrowthRatePct?: number; fertEvents?: FarmFertBoostEvent[]; forceFruiting?: boolean; floweringResetAt?: number }
): FarmGrowth {
  const factor = Number.isFinite(Number(speedMultiplier)) && Number(speedMultiplier) > 0 ? Number(speedMultiplier) : 1;
  const startMs = parseSqlUtc(plantedAt);
  const ornamental = Number(crop.ornamental) === 1;
  const stageNames = ornamental ? FARM_ORNAMENTAL_STAGES : FARM_STAGES;
  const terminal = ornamental ? 5 : 3;
  const mins = ornamental
    ? [Number(crop.grow_seed_minutes) || 0, Number(crop.grow_seedling_minutes) || 0, Number(crop.grow_growing_minutes) || 0, Number(crop.grow_flowering_minutes) || 0, Number(crop.grow_wither_minutes) || 0]
    : [Number(crop.grow_seedling_minutes) || 0, Number(crop.grow_growing_minutes) || 0, Number(crop.grow_flowering_minutes) || 0];
  const needsWater = !!opts?.needsWater;
  const waterTimes = Array.isArray(opts?.waterTimes) ? (opts!.waterTimes as Array<number | null>) : [];
  const sunnyFallbackPct = Number.isFinite(Number(opts?.sunnyBonusPct)) ? Math.max(0, Number(opts?.sunnyBonusPct)) : 50;
  const sunnyInput = Array.isArray(opts?.sunnyEvents) ? (opts!.sunnyEvents as number[]).map(Number) : [];
  const sunnyPairs = sunnyInput.map((at, idx) => {
    const own = Number(opts?.sunnyBonusPcts?.[idx]);
    return { at, pct: Number.isFinite(own) && own >= 0 ? own : sunnyFallbackPct };
  }).filter((e) => Number.isFinite(e.at) && e.at > 0).sort((a, b) => a.at - b.at);
  const sunnyEvents = sunnyPairs.map((e) => e.at);
  const sunnyRates = sunnyPairs.map((e) => 1 + e.pct / 100);
  const dryRate = Number.isFinite(Number(opts?.dryGrowthRatePct)) ? Math.max(0.01, Math.min(1, Number(opts?.dryGrowthRatePct) / 100)) : 0.5;
  const fertEvents = Array.isArray(opts?.fertEvents) ? (opts!.fertEvents as FarmFertBoostEvent[]).map((e) => ({ at: Number(e.at), minutes: Number(e.minutes), ...(e.itemId !== undefined ? { itemId: Number(e.itemId) } : {}) })).filter((e) => Number.isFinite(e.at) && e.at > 0 && Number.isFinite(e.minutes) && e.minutes > 0).sort((x, y) => x.at - y.at) : [];
  const dryBreaches: number[] = [];
  if (opts?.forceFruiting) return { stage: 'fruiting', stageIndex: ornamental ? 4 : 3, nextAtMs: null, remainMs: 0, dry: false, dryBreaches, stageStartedAtMs: null };
  let i = 0;
  let t = startMs;
  let stageStartMs: number | null = startMs;
  let done = 0;
  let sunnyMul = 1;
  let si = 0;
  let fi = 0;
  // 被偷菜后从指定时间重新开始花期（之前的生长/肥料时间跳过，晴天永久加成仍保留）
  const resetMs = Number(opts?.floweringResetAt) || 0;
  if (resetMs > startMs) {
    i = ornamental ? 3 : 2;
    t = resetMs;
    stageStartMs = resetMs;
    while (fi < fertEvents.length && fertEvents[fi].at <= t) fi++;
  }
  while (si < sunnyEvents.length && sunnyEvents[si] <= t) { sunnyMul *= sunnyRates[si] ?? 1; si++; }
  for (;;) {
    if (i >= terminal) return { stage: stageNames[terminal], stageIndex: terminal, nextAtMs: null, remainMs: 0, dry: false, dryBreaches, stageStartedAtMs: stageStartMs };
    const m = mins[i];
    if (!(m > 0)) {
      // 未配置 / 0 = 不推进：停在当前阶段
      return { stage: stageNames[i], stageIndex: i, nextAtMs: null, remainMs: 0, dry: needsWater && waterTimes[i] == null, dryBreaches, stageStartedAtMs: stageStartMs };
    }
    let work = m * 60000;
    // 在本时刻及之前到达的肥料：按基础生长分钟直接跳过进度（可跨越多个阶段）
    while (fi < fertEvents.length && fertEvents[fi].at <= t) {
      done += fertEvents[fi].minutes * 60000;
      fi++;
    }
    // 肥料造成的跨越：起始阶段仍按当时是否干涸结算；被一次肥料直接越过、从未实际停留的中间阶段不记干涸减产。
    let fertilizerCrossedStages = 0;
    while (done >= work && i < terminal) {
      // 施肥/溢出进度跨阶段时，若本阶段仍是干涸状态就记一次“干涸跨阶段”
      const wtRawSkip = waterTimes[i];
      const wtSkip = (wtRawSkip != null && Number.isFinite(Number(wtRawSkip))) ? Number(wtRawSkip) : null;
      const wetSkip = !needsWater || (wtSkip != null && wtSkip <= t);
      if (needsWater && !wetSkip && fertilizerCrossedStages === 0) dryBreaches.push(i);
      fertilizerCrossedStages++;
      done -= work;
      i++;
      stageStartMs = t;
      if (i >= terminal) return { stage: stageNames[terminal], stageIndex: terminal, nextAtMs: null, remainMs: 0, dry: false, dryBreaches, stageStartedAtMs: stageStartMs };
      const m2 = mins[i];
      if (!(m2 > 0)) {
        return { stage: stageNames[i], stageIndex: i, nextAtMs: null, remainMs: 0, dry: needsWater && waterTimes[i] == null, dryBreaches, stageStartedAtMs: stageStartMs };
      }
      work = m2 * 60000;
    }
    if (i >= terminal) return { stage: stageNames[terminal], stageIndex: terminal, nextAtMs: null, remainMs: 0, dry: false, dryBreaches, stageStartedAtMs: stageStartMs };
    const wtRaw = waterTimes[i];
    const wt = (wtRaw != null && Number.isFinite(Number(wtRaw))) ? Number(wtRaw) : null;
    const wet = !needsWater || (wt != null && wt <= t);
    const rate = factor * (wet ? 1 : dryRate) * sunnyMul;
    const tFull = t + (work - done) / rate;
    const nextSunny = si < sunnyEvents.length ? sunnyEvents[si] : Infinity;
    const nextFert = fi < fertEvents.length ? fertEvents[fi].at : Infinity;
    const nextWater = (!wet && wt != null && wt > t) ? wt : Infinity;
    const nextEvent = Math.min(nextSunny, nextFert, nextWater);
    if (tFull <= nextEvent) {
      if (nowMs >= tFull) {
        // 自然生长到下一阶段：本阶段没有浇水（仍干涸）→ 记一次干涸跨阶段
        if (needsWater && !wet) dryBreaches.push(i);
        t = tFull;
        stageStartMs = t;
        i++;
        done = 0;
        continue;
      }
      return { stage: stageNames[i], stageIndex: i, nextAtMs: tFull, remainMs: tFull - nowMs, dry: needsWater && waterTimes[i] == null, dryBreaches, stageStartedAtMs: stageStartMs };
    }
    // 到下一个事件时间：按当前速度累计自然生长量，随后循环顶部处理事件（晴天/施肥/浇水在下一轮重新算速率）
    done += (nextEvent - t) * rate;
    t = nextEvent;
    while (si < sunnyEvents.length && sunnyEvents[si] <= t) { sunnyMul *= sunnyRates[si] ?? 1; si++; }
  }
}

/** 已种作物统一走土地/晴天事件快照，避免后台调数值影响已种植进度。 */
export function getFarmGrowthForPlot(crop: FarmCrop, plot: FarmPlot, nowMs: number, land: FarmLandDef): FarmGrowth {
  const a = getFarmPlotGrowthArgs(plot, land);
  const techGrowthPct = Math.max(0, Number(plot.tech_tree_growth_pct) || 0);
  const speed = a.speed * (1 + techGrowthPct / 100);
  return getFarmGrowth(crop, plot.planted_at, nowMs, speed, a.opts);
}

export function getFarmStageEmoji(crop: FarmCrop, stage: FarmStage): string {
  switch (stage) {
    case 'seed': return crop.emoji || '';
    case 'seedling': return crop.emoji_seedling || '';
    case 'growing': return crop.emoji_growing || '';
    case 'flowering': return crop.emoji_flowering || '';
    case 'fruiting': return crop.emoji_fruiting || '';
    case 'wilted': return '';
  }
}

export interface FarmHarvestContext {
  /** 已除草次数（每次 +10%，相加，最多 3 次） */
  weedCount?: number;
  /** 本次是否享受翻地沤肥加成 */
  compost?: boolean;
  /** 翻地沤肥的产量加成百分比：普通 100（×2），金锄头翻地 200（×3）；不填时兼容旧调用按 100 处理 */
  compostBonusPct?: number;
  /** 天气对收成的累计倍率：暴雨 ×0.5（每株最多一次）、大粪雨 ×11；默认 1 */
  weatherMultiplier?: number;
  /** 肥料累计产量提升百分比（多次使用加法叠加，例如 10 表示 +10%） */
  fertilizerPct?: number;
  /** 单次除草最终产量加成百分比；未传=旧规则10% */
  weedBonusPct?: number;
  /** 科技树已解锁「产量提升」的合计百分比（与除草/肥料同一加算池） */
  techYieldPct?: number;
}

/** 天气/干涸共用的最终产量倍率：0 是合法倍率（100%减产），只有缺省/非法值才回退 1。 */
export function normalizeFarmWeatherHarvestMultiplier(raw: unknown): number {
  if (raw === null || raw === undefined || raw === '') return 1;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 1;
}

/** 是否有生效中的翻地沤肥状态；与加成百分比是否为 0 无关。 */
export function hasFarmCompostBuff(buff: Pick<FarmPlotBuff, 'compost'> | null | undefined): boolean {
  return !!buff && Number(buff.compost) === 1;
}

/**
 * 结果期采收数量 = 基础数量 × 土地倍率 × 除草倍率(1 + 0.1×除草次数) × 翻地沤肥倍率(1 + 加成%/100) × 天气倍率
 * 最终理论值统一向下取整；不足 1 时保底按 1 计。
 */
export function getFarmHarvestAmount(crop: FarmCrop, land?: Pick<FarmLandDef, 'harvestMultiplier'> | null, ctx?: FarmHarvestContext): number {
  const base = Math.max(0, Math.trunc(Number(crop.harvest_amount) || 0));
  if (base <= 0) return 0;
  const mul = Number(land?.harvestMultiplier);
  const factor = Number.isFinite(mul) && mul > 0 ? mul : 1;
  const weed = Math.max(0, Math.min(3, Math.trunc(Number(ctx?.weedCount) || 0)));
  // 腐烂花朵可把肥料加成压到负数：允许负数进加算池（下限 -100 防塌缩），最终产量仍保底 1。
  const fertPct = Math.max(-100, Number(ctx?.fertilizerPct) || 0);
  const weedPctRaw = Number(ctx?.weedBonusPct);
  const weedPct = Number.isFinite(weedPctRaw) && weedPctRaw >= 0 ? Math.min(100000, weedPctRaw) : 10;
  const techYieldPct = Math.max(0, Number(ctx?.techYieldPct) || 0);
  const bonusMul = 1 + (weedPct / 100) * weed + fertPct / 100 + techYieldPct / 100;
  let compostPct = 100;
  if (ctx?.compostBonusPct !== undefined && ctx?.compostBonusPct !== null) {
    const raw = Number(ctx.compostBonusPct);
    compostPct = Number.isFinite(raw) && raw >= 0 ? Math.min(1000000, raw) : 100;
  }
  const compostMul = ctx?.compost === true ? 1 + compostPct / 100 : 1;
  const weatherMul = normalizeFarmWeatherHarvestMultiplier(ctx?.weatherMultiplier);
  return Math.max(1, Math.floor(base * factor * bonusMul * compostMul * weatherMul));
}

export function formatFarmRemain(ms: number): string {
  const mins = Math.max(1, Math.ceil(ms / 60000));
  if (mins < 60) return `${mins} 分钟`;
  const h = Math.floor(mins / 60), m = mins % 60;
  return m ? `${h} 小时 ${m} 分钟` : `${h} 小时`;
}

export interface FarmPlot {
  id: number;
  guild_id: string;
  user_id: string;
  slot: number;
  crop_id: number;
  planted_at: string;
  updated_at: string;
  /** 除草记录：bit0 幼苗期 / bit1 生长期 / bit2 花期（每阶段最多一次，结果期不可用） */
  weed_mask: number;
  /** 浇水记录 JSON 数组：下标 = 阶段 0..2，值 = 浇水时间戳（毫秒），未浇为 null */
  water_times: string;
  /** 晴天累计：每次晴天切换给在场非结果期植物永久 +50% 生长速度，JSON 数组为生效时间戳（ms） */
  weather_sun_events: string;
  /** 天气对收成的倍率：暴雨 ×0.5（每株最多一次）、大粪雨 ×11；默认 1 */
  weather_harvest_mult: number;
  /** 暴雨减收是否已对该植物生效过（每株最多减一次 50%） */
  weather_storm_hit: number;
  /** 是否被暴雨摧毁：1=被摧毁（等玩家点击地块清理） */
  weather_destroyed: number;
  /** 大粪雨：直接成长到结果期 */
  force_fruiting: number;
  /** 肥料使用记录：bit0 幼苗期 / bit1 生长期 / bit2 花期（结果期不可用；每阶段仅可使用一次任意肥料） */
  fert_mask: number;
  /** 肥料累计产量提升百分比（可叠加，加法） */
  fert_yield_pct: number;
  /** 肥料生长加速事件 JSON：[{at: 时间戳ms, minutes: 分钟}] */
  fert_boost_events: string;
  /** 已处理的“干涸跨阶段”记录 bit0 幼苗 / bit1 生长 / bit2 花期（每次触发最终产量 ×0.8） */
  dry_mask: number;
  /** 是否因持续干涸枯死：1=枯死（等玩家点击地块清理，类似暴雨摧毁） */
  dry_withered: number;
  /** 巨大化作物组 ID（0=普通作物；>0 表示与另外三格合并为同一株巨大化作物，对应 farm_giants.id） */
  giant_id: number;
  /** 被偷菜后重新从花期开始生长的时间戳（ms）；0=正常按 planted_at 计算 */
  flowering_reset_at: number;
  /** 被偷光时记录偷菜访客的 Discord ID；空字符串=未被偷光 */
  stolen_by: string;
  /** 种下时所在地块的数值快照JSON；空=迁移前旧作物，按旧默认土地值计算 */
  land_snapshot?: string;
  /** 每次晴天生效时的生长加成百分比快照JSON数组；旧事件空数组按旧默认+50% */
  weather_sun_bonus_pcts?: string;
  /** 1=该地块已埋设土豆地雷（消耗品，埋雷时已从背包扣除） */
  potato_mine?: number;
  /** 地块状态版本：每次修改递增，所有基于旧快照的写入必须绑定 id + state_version。 */
  state_version?: number;
  /** 最近一次已应用的天气事件 ID（事件级幂等标记，不按每块地建状态表）。 */
  last_weather_event_id?: number;
  /** 道具化果实：变异产物道具 ID（0=未变异）；快照记录在 mutation_quantity */
  mutation_prop_id?: number;
  mutation_quantity?: number;
  /** 本次结果期是否已经判定过道具化变异（0=未判定，1=已判定；被偷回退花期后重置） */
  mutation_rolled?: number;
  /** 食物效果写入的最终产量倍率（种下/除草/施肥触发，多次触发相乘；默认 1）。 */
  food_yield_mult?: number;
  /** 长期作物已累计收获次数：首收前=0，每次主人收获/偷菜当次长期收获后+1；首收+5轮重收，共最多6次 */
  long_term_harvest_count?: number;
  /** 科技树已解锁「生长速度」合计%（listFarmPlots/getFarmPlot 临时附加，不入库） */
  tech_tree_growth_pct?: number;
  /** 科技树已解锁「产量提升」合计%（listFarmPlots/getFarmPlot 临时附加，不入库） */
  tech_tree_yield_pct?: number;
  /** 土地改造·肥力加强：土地自身收获倍率加成百分点（临时附加，不入库；同类只取最高阶） */
  tech_land_harvest_bonus_pct?: number;
  /** 土地改造·省事改造Ⅰ：每个需水阶段的免浇水概率%（临时附加） */
  tech_land_no_water_pct?: number;
  /** 土地改造·省事改造Ⅲ：每个阶段自动除草概率%（临时附加） */
  tech_land_auto_weed_pct?: number;
  /** 土地改造·省事改造Ⅱ：完整收获留存1颗种子概率%（临时附加） */
  tech_land_seed_retention_pct?: number;
}

export interface FarmPlotBuff {
  guild_id: string;
  user_id: string;
  slot: number;
  compost: number;
  /** 翻地沤肥的产量加成百分比：100=普通 ×2；200=金锄头生效时 ×3 */
  compost_bonus_pct: number;
  /** 本次沤肥是否由金锄头生成；空/0兼容按 compost_bonus_pct>=200 判断旧快照 */
  is_golden?: number;
  updated_at: string;
}

/** 读取生效中的翻地沤肥加成百分比；没有生效或数据缺失时兼容旧规则 */
export function getFarmCompostBonusPct(buff: Pick<FarmPlotBuff, 'compost' | 'compost_bonus_pct'> | null | undefined): number {
  if (!hasFarmCompostBuff(buff)) return 0;
  const raw = buff!.compost_bonus_pct;
  if (raw === null || raw === undefined) return 100;
  const pct = Number(raw);
  return Number.isFinite(pct) && pct >= 0 ? Math.min(1000000, Math.trunc(pct)) : 100;
}

export function getFarmCompostMultiplierText(compostBonusPct: number): string {
  const pct = Math.max(0, Math.min(1000000, Math.trunc(Number(compostBonusPct) || 0)));
  const mult = Math.round((1 + pct / 100) * 100) / 100;
  return `×${mult}（+${pct}%）`;
}
/** 沤肥快照是否由金锄头生成；优先读取保存时的 is_golden，缺省兼容旧 +200%。 */
export function isGoldenFarmCompost(buff: Pick<FarmPlotBuff, 'compost' | 'compost_bonus_pct' | 'is_golden'> | null | undefined): boolean {
  if (!buff || Number(buff.compost) !== 1) return false;
  // 金档资格必须同时满足：已标记金档，且实际沤肥加成至少 +200%（×3）。
  // 不能只信 is_golden：历史/异常快照可能残留 is_golden=1 但实际只有普通 ×2。
  if (getFarmCompostBonusPct(buff) < 200) return false;
  if (buff.is_golden !== undefined && buff.is_golden !== null) return Number(buff.is_golden) === 1;
  return true;
}

export const FARM_SLOT_COUNT = 12;

/** 土地图上的 12 个兴趣点（1024×720 像素坐标；4 列 × 3 行，与地图窝型槽中心一致；slot 顺序为行优先 0..11） */
export interface FarmSlotPoint {
  slot: number;
  x: number;
  y: number;
}
export const FARM_SLOT_POINTS: FarmSlotPoint[] = [
  { slot: 0, x: 176, y: 184 },
  { slot: 1, x: 400, y: 184 },
  { slot: 2, x: 624, y: 184 },
  { slot: 3, x: 848, y: 184 },
  { slot: 4, x: 176, y: 368 },
  { slot: 5, x: 400, y: 368 },
  { slot: 6, x: 624, y: 368 },
  { slot: 7, x: 848, y: 368 },
  { slot: 8, x: 176, y: 552 },
  { slot: 9, x: 400, y: 552 },
  { slot: 10, x: 624, y: 552 },
  { slot: 11, x: 848, y: 552 },
];
