import { farmRead } from './request-context';
import { getFarmCropRegistryByName } from './crop-registry';
import { FARM_TECH_TREE_LAND_KEY, FARM_TECH_TREE_TREE_KEYS, type FarmTechTreeCropView, type FarmTechTreeCropEffects, type FarmTechTreeEffectTotals } from './tech-model';
import { getFarmTechTreeViews } from './tech-layout';

function emptyCropEffects(): FarmTechTreeCropEffects {
  return {
    yieldPct: 0, growthPct: 0, seedPricePct: null,
    fertilizerYieldPct: 0, fertilizerGrowthMinutes: 0, fertilizerPricePct: null,
    theftCooldownReductionMinutes: 0, stealQuotaBonus: 0, theftYieldBonusPct: 0, theftPenaltyBonusPct: 0,
    noWaterChancePct: 0, seedRetentionChancePct: 0, mineReuseChancePct: 0, radioErrorReductionPct: 0,
    autoWeedChancePct: 0, landHarvestBonusPct: 0, flowerbedCount: 0, extraLandSlots: 0,
    ornamentalSeedUnlockNames: [],
  };
}

/** 把已解锁节点的效果汇总成 产量/生长速度/种子价格 三个数字；按节点所在作物树归属。 */
export function summarizeFarmTechTreeEffects(views: FarmTechTreeCropView[], unlockedNodeIds: Iterable<string>): FarmTechTreeEffectTotals {
  const unique = Array.from(new Set(Array.from(unlockedNodeIds).map(String)));
  const unlocked = new Set(unique);
  const byCrop: Record<string, FarmTechTreeCropEffects> = {};
  for (const key of FARM_TECH_TREE_TREE_KEYS) byCrop[key] = emptyCropEffects();
  for (const view of views) {
    const total = byCrop[view.cropKey] || (byCrop[view.cropKey] = emptyCropEffects());
    for (const node of view.nodes || []) {
      if (!unlocked.has(view.cropKey + ':' + node.id)) continue;
      for (const effect of node.effects || []) {
        const name = String(effect?.name || '');
        if ((name.includes('种子价格') || name.includes('肥料价格')) &&
          (typeof effect.value !== 'number' || !Number.isFinite(effect.value) || effect.value < 0 || effect.value > 100)) {
          throw new Error('科技树价格配置无效，请检查后重试');
        }
        const rawValue = Number(effect?.value) || 0;
        const value = Math.max(0, rawValue);
        if (view.cropKey === FARM_TECH_TREE_LAND_KEY) {
          // 土地改造树：按节点配置名称归入各玩法字段；同类覆盖值取最高，阶数由前置解锁自然保证。
          const pct = Math.min(100, Math.abs(rawValue));
          const seedUnlockMatch = name.match(/解锁\s*(.+?)\s*种子/);
          if (seedUnlockMatch && value > 0) {
            const unlockName = seedUnlockMatch[1].trim();
            if (unlockName && !total.ornamentalSeedUnlockNames.includes(unlockName)) total.ornamentalSeedUnlockNames.push(unlockName);
          } else if (name.includes('无需浇水')) total.noWaterChancePct = Math.max(total.noWaterChancePct, pct);
          else if (name.includes('种子留存')) total.seedRetentionChancePct = Math.max(total.seedRetentionChancePct, pct);
          else if (name.includes('土豆地雷') && (name.includes('重复利用') || name.includes('不消耗'))) total.mineReuseChancePct = Math.max(total.mineReuseChancePct, pct);
          else if (name.includes('收音机') && name.includes('出错率')) total.radioErrorReductionPct = Math.max(total.radioErrorReductionPct, pct);
          else if (name.includes('自动除草')) total.autoWeedChancePct = Math.max(total.autoWeedChancePct, pct);
          else if (name.includes('土地收获倍率')) total.landHarvestBonusPct = Math.max(total.landHarvestBonusPct, Math.max(0, value));
          else if (name === '花坛') total.flowerbedCount = Math.max(total.flowerbedCount, Math.min(1, Math.max(0, Math.trunc(value))));
          else if (name.includes('可用土地')) total.extraLandSlots = Math.max(total.extraLandSlots, Math.min(4, Math.max(0, Math.trunc(value))));
        } else if (view.cropKey === 'thief' && name.includes('偷窃冷却')) {
          total.theftCooldownReductionMinutes = Math.max(total.theftCooldownReductionMinutes, Math.max(0, -rawValue));
        } else if (view.cropKey === 'thief' && name.includes('偷菜额度')) {
          total.stealQuotaBonus = Math.max(total.stealQuotaBonus, value);
        } else if (view.cropKey === 'thief' && name.includes('偷窃最终')) {
          total.theftYieldBonusPct = Math.max(total.theftYieldBonusPct, value);
        } else if (view.cropKey === 'thief' && name.includes('偷窃') && name.includes('减产')) {
          total.theftPenaltyBonusPct = Math.max(total.theftPenaltyBonusPct, value);
        } else if (name.includes('种子价格')) {
          const pct = Math.min(100, value);
          total.seedPricePct = total.seedPricePct === null ? pct : Math.min(total.seedPricePct, pct);
        } else if (name.includes('肥料价格')) {
          const pct = Math.min(100, value);
          total.fertilizerPricePct = total.fertilizerPricePct === null ? pct : Math.min(total.fertilizerPricePct, pct);
        } else if (name.includes('肥料肥力')) {
          total.fertilizerYieldPct = Math.max(total.fertilizerYieldPct, value);
        } else if (name.includes('肥料加速')) {
          total.fertilizerGrowthMinutes = Math.max(total.fertilizerGrowthMinutes, value);
        } else if (name.includes('产量')) {
          total.yieldPct += value;
        } else if (name.includes('生长速度')) {
          total.growthPct += value;
        }
      }
    }
  }
  return { unlockedNodeIds: unique, byCrop };
}

export async function getFarmTechTreeUnlockedNodeIds(db: D1Database, guildId: string, userId: string): Promise<string[]> {
  const res = await db.prepare("SELECT crop_key || ':' || node_id AS node_id FROM farm_tech_tree_unlocks WHERE guild_id = ? AND user_id = ?").bind(guildId, userId).all<{ node_id: string }>();
  return res.results.map(r => r.node_id);
}

export async function getFarmTechTreeEffectTotals(db: D1Database, guildId: string, userId: string): Promise<FarmTechTreeEffectTotals> {
  return farmRead(db, 'effects:' + guildId + ':' + userId, async () => {
    const [views, unlockedNodeIds] = await Promise.all([
      getFarmTechTreeViews(db, guildId),
      getFarmTechTreeUnlockedNodeIds(db, guildId, userId),
    ]);
    return summarizeFarmTechTreeEffects(views, unlockedNodeIds);
  });
}

/** 给 listFarmPlots/getFarmPlot 出来的地块对象临时挂上科技树效果（不入库的只读字段）。 */
export async function attachFarmTechTreeEffectsToPlots(db: D1Database, guildId: string, userId: string, plots: any[]): Promise<void> {
  if (!Array.isArray(plots) || !plots.length) return;

  const totals = await getFarmTechTreeEffectTotals(db, guildId, userId);
  if (!totals.unlockedNodeIds.length) return;
  const cropRows = await farmRead(db, 'crops:' + guildId, () => db.prepare('SELECT id, name FROM farm_crops WHERE guild_id = ?').bind(guildId).all<{ id?: number; name?: string }>());
  const cropKeyById = new Map<number, string>();
  for (const row of cropRows.results ?? []) {
    const key = getFarmCropRegistryByName(row.name)?.key || '';
    if (key && row.id != null) cropKeyById.set(Number(row.id), key);
  }
  applyPlotEffects(plots, totals, cropKeyById);
}

function applyPlotEffects(plots: any[], totals: FarmTechTreeEffectTotals, cropKeyById: Map<number, string>) {
  const landEffects = totals.byCrop[FARM_TECH_TREE_LAND_KEY];
  for (const plot of plots) {
    const eff = totals.byCrop[cropKeyById.get(Number(plot.crop_id)) || ''];
    plot.tech_tree_growth_pct = eff ? eff.growthPct : 0;
    plot.tech_tree_yield_pct = eff ? eff.yieldPct : 0;
    plot.tech_land_harvest_bonus_pct = landEffects?.landHarvestBonusPct || 0;
    plot.tech_land_no_water_pct = landEffects?.noWaterChancePct || 0;
    plot.tech_land_auto_weed_pct = landEffects?.autoWeedChancePct || 0;
    plot.tech_land_seed_retention_pct = landEffects?.seedRetentionChancePct || 0;
  }
}

export async function attachWeatherEffects(db: D1Database, guildId: string, plots: any[], crops: { id: number; name: string }[], offline: Set<string>) {
  const groups = new Map<string, any[]>();
  for (const plot of plots) {
    const uid = String(plot.user_id);
    if (offline.has(uid)) continue;
    if (!groups.has(uid)) groups.set(uid, []);
    groups.get(uid)!.push(plot);
  }
  if (!groups.size) return;
  const [views, rows] = await Promise.all([
    getFarmTechTreeViews(db, guildId),
    db.prepare("SELECT user_id, crop_key || ':' || node_id AS key FROM farm_tech_tree_unlocks WHERE guild_id=?").bind(guildId).all<{ user_id: string; key: string }>(),
  ]);
  const keys = new Map(crops.map(c => [Number(c.id), getFarmCropRegistryByName(c.name)?.key || '']));
  const ids = new Map<string, string[]>();
  for (const row of rows.results) {
    if (!ids.has(row.user_id)) ids.set(row.user_id, []);
    ids.get(row.user_id)!.push(row.key);
  }
  for (const [uid, list] of groups) {
    if (ids.has(uid)) applyPlotEffects(list, summarizeFarmTechTreeEffects(views, ids.get(uid)!), keys);
  }
}
