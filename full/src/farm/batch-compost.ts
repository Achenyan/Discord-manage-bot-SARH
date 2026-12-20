import { FARM_OFFLINE_BLOCK_MESSAGE } from '../farm-offline';
import { Env } from '../types';
import { FarmCrop, listFarmCrops } from './crops';
import { FARM_LANDS, farmD1Changes, getFarmLand } from './foundation';
import { listFarmGiants } from './giant-repository';
import { FarmPlotBuff, getFarmCompostMultiplierText, getFarmGrowthForPlot, hasFarmCompostBuff } from './growth';
import { listFarmPlotBuffs, listFarmPlots } from './plot-repository';
import { FarmActionResult } from './plots';
import { hasFarmToolKind } from './tool-ownership';
import { type FarmBatchContext, getBatchOwner, batchOwnerOffline, getBatchWeather, settleBatchGiants, normalizeSelectedSlots } from './batch-context';

export interface FarmDiamondCompostPreview {
  ok: boolean;
  message: string;
  /** ok=true 时可用：当前符合一键沤肥条件的地块与沤肥档位 */
  eligibleCount?: number;
  slots?: number[];
  plotInstances?: Record<number, { id: number; version: number }>;
  bonusPct?: number;
  multiplierText?: string;
  /** 可一键沤肥的巨大化组：整组清除且不收获，组内每格获得双倍于金档的基础沤肥增益 */
  giantGroups?: Array<{ giantId: number; blockKey: string; slots: number[]; bonusPct: number; multiplierText: string }>;
}

/**
 * 钻石锄头一键沤肥预览：只结算天气/干涸/巨大化，返回当前可一键沤肥的花期/结果期、未受损、尚未沤肥地块。
 * 普通地块按单格计入；只有普通巨大化（四株、非金化、非极巨化）整组计入，组内任一格有生效中的沤肥增益则整组不可用。
 * 金巨大化与极巨化禁止沤肥（单株与一键均不可），不会进入可沤肥预览。
 * 倍率按当前后台配置的金锄头档位读取（is_golden=1）。
 */
export async function getFarmDiamondHoeCompostPreview(env: Env, guildId: string, userId: string, context: FarmBatchContext = {}): Promise<FarmDiamondCompostPreview> {
  const [hasTool, owner] = await Promise.all([
    hasFarmToolKind(env, guildId, userId, 'DIAMOND_HOE').catch(() => false),
    getBatchOwner(env, guildId, userId, context),
  ]);
  if (batchOwnerOffline(owner)) return { ok: false, message: FARM_OFFLINE_BLOCK_MESSAGE };
  if (!hasTool) return { ok: false, message: '还没有钻石锄头，无法一键沤肥。可在 /供销社 查看农具。' };
  if (!owner?.land) return { ok: false, message: '请先使用 /我的农场 认领土地' };
  const land = getFarmLand(owner.land) || FARM_LANDS[0];
  const { now, tuning: cfg } = await getBatchWeather(env, guildId, context);
  const [plots, crops, buffs] = await Promise.all([
    listFarmPlots(env.DB, guildId, userId),
    listFarmCrops(env.DB, guildId),
    listFarmPlotBuffs(env.DB, guildId, userId),
  ]);
  await settleBatchGiants(env, guildId, userId, land, now, context, crops, plots, buffs);
  const giants = plots.some(plot => Number(plot.giant_id) > 0) ? await listFarmGiants(env.DB, guildId, userId) : [];
  const cropMap = new Map<number, FarmCrop>();
  for (const c of crops) cropMap.set(Number(c.id), c);
  const buffMap = new Map<number, FarmPlotBuff>();
  for (const b of buffs) if (hasFarmCompostBuff(b)) buffMap.set(Number(b.slot), b);
  const slots: number[] = [];
  for (const p of plots) {
    if (Number(p.giant_id) > 0 || Number(p.weather_destroyed) === 1 || Number(p.dry_withered) === 1) continue;
    if (String(p.stolen_by || '').trim()) continue;
    const crop = cropMap.get(Number(p.crop_id));
    if (!crop) continue;
    if (hasFarmCompostBuff(buffMap.get(Number(p.slot)))) continue;
    const g = getFarmGrowthForPlot(crop, p, now, land);
    if (g.stage === 'flowering' || g.stage === 'fruiting') slots.push(Number(p.slot));
  }
  const bonusPct = Math.max(0, Math.trunc(Number(cfg.goldCompostBonusPct) || 0));
  const doubleBonusPct = Math.min(1000000, bonusPct * 2);
  const giantGroups: Array<{ giantId: number; blockKey: string; slots: number[]; bonusPct: number; multiplierText: string }> = [];
  for (const giant of giants) {
    const giantId = Number(giant.id) || 0;
    if (!(giantId > 0)) continue;
    if (Number(giant.is_gold) === 1 || Number(giant.is_gigantamax) === 1) continue;
    const expectedCount = 4;
    const group = plots.filter((p) => Number(p.giant_id) === giantId).sort((a, b) => Number(a.slot) - Number(b.slot));
    if (group.length !== expectedCount) continue;
    if (!cropMap.get(Number(giant.crop_id))) continue;
    if (group.some((p) => Number(p.crop_id) !== Number(giant.crop_id) || Number(p.weather_destroyed) === 1 || Number(p.dry_withered) === 1 || String(p.stolen_by || '').trim())) continue;
    if (group.some((p) => hasFarmCompostBuff(buffMap.get(Number(p.slot))))) continue;
    const groupSlots = group.map((p) => Number(p.slot));
    slots.push(...groupSlots);
    giantGroups.push({ giantId, blockKey: String(giant.block_key || ''), slots: groupSlots, bonusPct: doubleBonusPct, multiplierText: getFarmCompostMultiplierText(doubleBonusPct) });
  }
  slots.sort((a, b) => a - b);
  const giantSlotCount = giantGroups.reduce((sum, g) => sum + g.slots.length, 0);
  return {
    ok: true,
    message: giantSlotCount > 0
      ? `当前可一键沤肥 ${slots.length} 块地（含巨大化 ${giantSlotCount} 格，巨大化整组清除且不收获、沤肥增益翻倍）`
      : `当前可一键沤肥 ${slots.length} 块地`,
    eligibleCount: slots.length,
    slots,
    plotInstances: Object.fromEntries(plots.map(p => [p.slot, { id: p.id, version: Number(p.state_version) || 0 }])),
    bonusPct,
    multiplierText: getFarmCompostMultiplierText(bonusPct),
    giantGroups,
  };
}


/**
 * 钻石锄头：一键把所有符合单株沤肥条件的自有作物翻地沤肥，生成与金锄头一致的沤肥增益（is_golden=1）。
 * 持有即用、不消耗；离线禁用。调用方负责前端二次确认（Discord 确认按钮 / 网页确认弹窗）。
 */
export async function compostAllEligibleFarmPlots(env: Env, guildId: string, userId: string, selectedSlots?: number[], context: FarmBatchContext = {}): Promise<FarmActionResult & { composted?: number }> {
  const preview = await getFarmDiamondHoeCompostPreview(env, guildId, userId, context);
  if (!preview.ok) return { ok: false, message: preview.message };
  const selected = normalizeSelectedSlots(selectedSlots);
  if (selected && !selected.size) return { ok: false, message: '请先选择要沤肥的地块', composted: 0 };
  const giantGroups = preview.giantGroups || [];
  const giantSlotSet = new Set<number>();
  for (const g of giantGroups) for (const s of g.slots) giantSlotSet.add(s);
  const normalSlots = (preview.slots || []).filter((s) => !giantSlotSet.has(s) && (!selected || selected.has(s)));
  const chosenGroups = giantGroups.filter((g) => !selected || g.slots.some((s) => selected.has(s)));
  if (!normalSlots.length && !chosenGroups.length) {
    return { ok: false, message: selected ? '所选地块中没有可一键沤肥的作物（需要花期或结果期、未受损且该地块尚未沤肥）。' : '没有可一键沤肥的作物：需要处于花期或结果期、未受损且该地块尚未沤肥。', composted: 0 };
  }
  const bonusPct = Math.max(0, Math.trunc(Number(preview.bonusPct) || 0));
  const stmts: D1PreparedStatement[] = [];
  const tracks: Array<{ kind: 'normal'; slot: number; index: number } | { kind: 'giant'; slots: number[]; index: number }> = [];
  for (const slot of normalSlots) {
    const instance = preview.plotInstances?.[slot];
    if (!instance) continue;
    const index = stmts.length;
    stmts.push(
      env.DB.prepare("DELETE FROM farm_plots WHERE guild_id = ? AND user_id = ? AND slot = ? AND id = ? AND state_version = ? AND COALESCE(giant_id, 0) = 0 AND weather_destroyed = 0 AND dry_withered = 0 AND TRIM(COALESCE(stolen_by, '')) = '' AND NOT EXISTS (SELECT 1 FROM farm_plot_buffs b WHERE b.guild_id = ? AND b.user_id = ? AND b.slot = ? AND b.compost = 1)").bind(guildId, userId, slot, instance.id, instance.version, guildId, userId, slot),
      env.DB.prepare(
        "INSERT INTO farm_plot_buffs (guild_id, user_id, slot, compost, compost_bonus_pct, is_golden, updated_at) SELECT ?, ?, ?, 1, ?, 1, datetime('now') WHERE changes() = 1 ON CONFLICT(guild_id, user_id, slot) DO UPDATE SET compost = 1, compost_bonus_pct = excluded.compost_bonus_pct, is_golden = 1, updated_at = datetime('now')"
      ).bind(guildId, userId, slot, bonusPct),
    );
    tracks.push({ kind: 'normal', slot, index });
  }
  for (const g of chosenGroups) {
    const expectedCount = g.slots.length;
    const index = stmts.length;
    stmts.push(env.DB
      .prepare(`DELETE FROM farm_plots WHERE guild_id = ? AND user_id = ? AND giant_id = ? AND COALESCE(giant_id, 0) > 0 AND weather_destroyed = 0 AND dry_withered = 0 AND TRIM(COALESCE(stolen_by, '')) = ''
        AND EXISTS (SELECT 1 FROM farm_giants WHERE id = ? AND guild_id = ? AND user_id = ?)
        AND NOT EXISTS (SELECT 1 FROM farm_plot_buffs b WHERE b.guild_id = ? AND b.user_id = ? AND b.compost = 1 AND b.slot IN (${g.slots.map(() => '?').join(',')}))`)
      .bind(guildId, userId, g.giantId, g.giantId, guildId, userId, guildId, userId, ...g.slots));
    const valueRows = g.slots.map(() => 'SELECT ? AS guild_id, ? AS user_id, ? AS slot, ? AS pct, ? AS gold').join(' UNION ALL ');
    const buffBinds: Array<number | string> = [];
    for (const s of g.slots) buffBinds.push(guildId, userId, s, g.bonusPct, 1);
    stmts.push(env.DB
      .prepare(`INSERT INTO farm_plot_buffs (guild_id, user_id, slot, compost, compost_bonus_pct, is_golden, updated_at)
        SELECT v.guild_id, v.user_id, v.slot, 1, v.pct, v.gold, datetime('now')
        FROM (${valueRows}) AS v WHERE changes() = ?
        ON CONFLICT(guild_id, user_id, slot) DO UPDATE SET compost = 1, compost_bonus_pct = excluded.compost_bonus_pct, is_golden = excluded.is_golden, updated_at = datetime('now')`)
      .bind(...buffBinds, expectedCount));
    stmts.push(env.DB
      .prepare('DELETE FROM farm_giants WHERE id = ? AND guild_id = ? AND user_id = ? AND changes() = ?')
      .bind(g.giantId, guildId, userId, expectedCount));
    stmts.push(env.DB
      .prepare('DELETE FROM farm_giant_rolls WHERE guild_id = ? AND user_id = ? AND block_key = ? AND NOT EXISTS (SELECT 1 FROM farm_plots WHERE guild_id = ? AND user_id = ? AND giant_id = ?)')
      .bind(guildId, userId, g.blockKey, guildId, userId, g.giantId));
    tracks.push({ kind: 'giant', slots: g.slots, index });
  }
  let results: D1Result[];
  try {
    results = await env.DB.batch(stmts);
  } catch (e) {
    console.error('[farm] diamond hoe batch compost error', e);
    return { ok: false, message: '一键沤肥失败，请稍后重试', composted: 0 };
  }
  let composted = 0;
  let doneNormals = 0;
  let doneGiantGroups = 0;
  for (const track of tracks) {
    if (track.kind === 'normal') {
      if (farmD1Changes(results[track.index]) > 0) { composted += 1; doneNormals += 1; }
    } else if (farmD1Changes(results[track.index]) >= track.slots.length) {
      composted += track.slots.length;
      doneGiantGroups += 1;
    }
  }
  if (composted <= 0) return { ok: false, message: '没有可一键沤肥的作物：目标地块状态已变化或都不符合条件。', composted: 0 };
  const giantNote = doneGiantGroups > 0 ? `其中 ${doneGiantGroups} 组巨大化整组清除且不收获，对应 ${tracks.filter((t) => t.kind === 'giant').reduce((sum, t) => sum + (t.kind === 'giant' ? t.slots.length : 0), 0)} 格获得双倍沤肥增益；` : '';
  return {
    ok: true,
    composted,
    message: `一键沤肥完成：已将 ${composted} 格作物翻地沤肥${giantNote}普通地块下一棵作物产量${preview.multiplierText || getFarmCompostMultiplierText(bonusPct)}（与金锄头一致），钻石锄头不消耗。`,
  };
}
