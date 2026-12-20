/** 极巨化配方的共同资格判定，供界面、施肥和合并路径使用。 */
import { FARM_GIGANTAMAX_BLOCKS, FARM_GIGANTAMAX_FERTILIZER_SEQUENCE, getFarmGigantamaxRecipeProgress, getGigantamaxDefByCropName } from '../farm-gigantamax';
import type { FarmCrop } from './crops';
import type { FarmLandDef } from './foundation';
import { FarmPlot, getFarmGrowthForPlot, parseFarmFertBoostEvents } from './growth';
import { parseSqlUtcMs } from './visit-core';

/** 配方事件必须晚于当前九格中最后种下的那一株；否则是上一批作物遗留的旧进度。 */
export function getGigantamaxRecipeCutoff(rows: Array<Pick<FarmPlot, 'planted_at'>>): number {
  let latest = 0;
  for (const row of rows) latest = Math.max(latest, parseSqlUtcMs(String(row.planted_at || '')));
  return latest;
}

export interface GigantamaxRecipeBinding {
  /** 九宫格固定槽位顺序的地块实例 ID；缺株为 0。 */
  plotIds: number[];
  /** 与 plotIds 同序的作物 ID；缺株为 0。 */
  cropIds: number[];
}

/** 写入配方肥料事件时，记录当时九宫格的实例 ID 与作物组合（缺株也保留占位，后续补齐不会误匹配）。 */
export function getGigantamaxRecipeBinding(slot: number, plots: ReadonlyMap<number, FarmPlot>): GigantamaxRecipeBinding | null {
  const block = FARM_GIGANTAMAX_BLOCKS.find(b => b.centerSlot === slot);
  if (!block) return null;
  const rows = block.slots.map(s => plots.get(s));
  return {
    plotIds: rows.map(p => p ? Number(p.id) || 0 : 0),
    cropIds: rows.map(p => p ? Number(p.crop_id) || 0 : 0),
  };
}

export function getGigantamaxRecipeState(
  slot: number, plots: ReadonlyMap<number, FarmPlot>, crop: FarmCrop,
  hasGoldenBuff: (slot: number) => boolean, land: FarmLandDef, now: number,
  prior?: { crop_id: number; plot_ids: string } | null,
) {
  const block = FARM_GIGANTAMAX_BLOCKS.find(b => b.centerSlot === slot);
  if (!block || !getGigantamaxDefByCropName(crop.name)) return null;
  const center = plots.get(slot);
  if (!center || Number(center.mutation_prop_id) > 0) return null;
  const group = block.slots.map(s => plots.get(s));
  const healthy = group.every(p => p && Number(p.crop_id) === Number(crop.id)
    && !Number(p.giant_id) && !Number(p.weather_destroyed) && !Number(p.dry_withered)
    && !Number(p.mutation_prop_id) && !String(p.stolen_by || '').trim());
  const rows = healthy ? group as FarmPlot[] : [];
  const binding = healthy ? getGigantamaxRecipeBinding(slot, plots) : null;
  // 九格缺株、换种、变异、巨大化、受损或被偷光后，旧配方立即退出；不是等下一次指定肥料才解锁。
  const recipe = healthy
    ? getFarmGigantamaxRecipeProgress(parseFarmFertBoostEvents(center.fert_boost_events), getGigantamaxRecipeCutoff(rows), binding)
    : { started: false, progress: 0, nextId: FARM_GIGANTAMAX_FERTILIZER_SEQUENCE[0], broken: false };
  const signature = rows.map(p => p.id).join(',');
  const judged = Number(prior?.crop_id) === Number(crop.id) && prior?.plot_ids === signature;
  const ready = healthy && !judged && rows.every(p => hasGoldenBuff(p.slot) && getFarmGrowthForPlot(crop, p, now, land).stageIndex >= 3);
  return { ...recipe, healthy, block, rows, ready, judged };
}

export function checkGigantamaxFertilizer(
  state: ReturnType<typeof getGigantamaxRecipeState>, itemId: number,
): { override: boolean; error?: string } {
  if (!state || !state.healthy || state.broken) return { override: false };
  if (state.progress === 3) return { override: false, error: '极巨化配方三步已完成，本批不可继续施肥' };
  if (state.started && itemId !== state.nextId) {
    const name = state.progress === 1 ? '高级肥料' : '金坷垃';
    return { override: false, error: `极巨化配方已开始（${state.progress}/3步），下一步只能使用${name}，本次未扣肥料` };
  }
  if (state.progress === 2 && !state.ready) return {
    override: false, error: '极巨化配方第三环尚未开放：需要九格同种、未变异、全部结果且九格都为金档沤肥',
  };
  return { override: state.ready && itemId === state.nextId };
}

/** 写入配方肥料时，九格仍须与生成计划时的实例和版本相同。 */
export function buildGigantamaxFertilizerGuard(
  state: ReturnType<typeof getGigantamaxRecipeState>, guildId: string, userId: string,
): { sql: string; args: Array<number | string> } {
  if (!state?.ready) return { sql: '', args: [] };
  const instances = JSON.stringify(state.rows.map(p => [Number(p.id), Number(p.state_version) || 0]));
  return {
    sql: ` AND (SELECT COUNT(*) FROM json_each(?) j
      JOIN farm_plots p ON p.id=json_extract(j.value,'$[0]') AND p.state_version=json_extract(j.value,'$[1]')
      JOIN farm_plot_buffs b ON b.guild_id=p.guild_id AND b.user_id=p.user_id AND b.slot=p.slot
      WHERE p.guild_id=? AND p.user_id=? AND b.compost=1 AND b.is_golden=1 AND COALESCE(b.compost_bonus_pct, 0) >= 200)=9`,
    args: [instances,guildId,userId],
  };
}
