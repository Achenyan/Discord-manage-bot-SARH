import { harvestCredit } from './harvest-settlement';
import { giantFruitReward } from './giant-reward';
import { getPropById } from '../props';
import { getGoldenExhibitByCropName } from '../farm-exhibit';
import { FARM_GIGANTAMAX_MULTIPLIER, getGigantamaxDefByCropName } from '../farm-gigantamax';
import { Env } from '../types';
import { FarmCrop } from './crops';
import { FarmLandDef, farmD1Changes } from './foundation';
import { FarmPlot } from './growth';
import { buildFarmStealTicketGrantStatement, type FarmStealTicketState } from './steal-tickets';
import { FARM_GIANT_MULTIPLIER, getFarmGiantById } from './giant-repository';
import { buildFarmSeedRetentionInsert, rollFarmLandChance } from './land-tech';

/** 采收巨大化作物：清空同组四格，发放触发格最终产量 ×4（只发一份）；极巨化为中心最终预估 ×9 */
export async function harvestFarmGiantPlot(
  env: Env,
  guildId: string,
  userId: string,
  slot: number,
  land: FarmLandDef,
  plot: FarmPlot,
  crop: FarmCrop
): Promise<{ ok: boolean; amount: number; crop: FarmCrop | null; error?: string; giant?: boolean; clearedSlots?: number[]; gold?: boolean; goldStatue?: { key: string; name: string; quantity: number } | null; gigantamax?: boolean; gigantamaxStatue?: { key: string; name: string; quantity: number } | null; prop?: { id: number; name: string; quantity: number } | null; stealTicket?: FarmStealTicketState; seedRetained?: boolean }> {
  const giant = await getFarmGiantById(env.DB, guildId, userId, Number(plot.giant_id));
  if (!giant) return { ok: false, amount: 0, crop, error: '巨大化记录不存在，请返回农场刷新' };
  const gigantamax = Number(giant.is_gigantamax) === 1;
  const gold = !gigantamax && Number(giant.is_gold) === 1;
  const slotsRes = await env.DB
    .prepare('SELECT id, guild_id, user_id, slot, crop_id, giant_id, weather_destroyed, dry_withered, stolen_by, COALESCE(state_version, 0) AS state_version FROM farm_plots WHERE guild_id = ? AND user_id = ? AND giant_id = ? ORDER BY slot ASC')
    .bind(guildId, userId, plot.giant_id)
    .all<FarmPlot>();
  const group = slotsRes.results ?? [];
  const expectedCount = gigantamax ? 9 : 4;
  if (!group.length) return { ok: false, amount: 0, crop, error: '这株巨大化作物已经被采收过了' };
  if (group.length !== expectedCount || group.some((p) => Number(p.crop_id) !== Number(crop.id) || Number(p.weather_destroyed) === 1 || Number(p.dry_withered) === 1 || String(p.stolen_by || '').trim())) {
    return { ok: false, amount: 0, crop, error: '这株巨大化作物的状态已经变化，请刷新后重试' };
  }
  const slots = group.map((r) => Number(r.slot));
  const multiplier = Number(giant.reward_multiplier) > 0 ? Number(giant.reward_multiplier) : (gigantamax ? FARM_GIGANTAMAX_MULTIPLIER : FARM_GIANT_MULTIPLIER);
  const amount = giantFruitReward(Number(giant.base_amount), multiplier, plot.tech_tree_yield_pct);
  const mutationPropId = Number(giant.mutation_prop_id) || 0;
  const mutationQuantity = Math.max(0, Math.trunc(Number(giant.mutation_quantity) || 0));
  const mutated = mutationPropId > 0 && mutationQuantity > 0;
  const giantId = Number(plot.giant_id);
  const ids = group.map((p) => Number(p.id));
  const matchClause = group.map(() => '(q.id = ? AND COALESCE(q.state_version, 0) = ? AND q.crop_id = ? AND COALESCE(q.giant_id, 0) = ? AND q.weather_destroyed = 0 AND q.dry_withered = 0 AND TRIM(COALESCE(q.stolen_by, \'\')) = \'\')').join(' OR ');
  const matchBinds: Array<number | string> = [];
  for (const p of group) matchBinds.push(Number(p.id), Math.max(0, Math.trunc(Number(p.state_version) || 0)), Number(p.crop_id), giantId);
  const stmts: D1PreparedStatement[] = [
    env.DB.prepare(`DELETE FROM farm_plots WHERE guild_id = ? AND user_id = ? AND giant_id = ? AND id IN (${ids.map(() => '?').join(',')})
      AND EXISTS (SELECT 1 FROM farm_giants WHERE id = ? AND guild_id = ? AND user_id = ? AND mutation_prop_id = ? AND mutation_quantity = ?)
      AND (SELECT COUNT(*) FROM farm_plots q WHERE q.guild_id = ? AND q.user_id = ? AND q.giant_id = ? AND (${matchClause})) = ?
      RETURNING id`).bind(guildId, userId, giantId, ...ids, giantId, guildId, userId, mutationPropId, mutationQuantity, guildId, userId, giantId, ...matchBinds, group.length),
  ];
  // 省事改造Ⅱ：整组巨大化/极巨化完整收获只判一次50%；变异巨大化不计。
  const seedRetained = !mutated && rollFarmLandChance(Number(plot.tech_land_seed_retention_pct) || 0);
  if (seedRetained) stmts.push(buildFarmSeedRetentionInsert(env.DB, guildId, userId, Number(crop.id)));
  stmts.push(harvestCredit(env.DB, guildId, userId, { cropId: crop.id, amount, propId: mutationPropId, propQuantity: mutationQuantity }, group.length));
  const goldDef = gold ? getGoldenExhibitByCropName(crop.name) : undefined;
  const gmaxDef = gigantamax ? getGigantamaxDefByCropName(crop.name) : undefined;
  if (goldDef) {
    stmts.push(env.DB.prepare("INSERT INTO farm_golden_statues (guild_id, user_id, statue_key, quantity, updated_at) SELECT ?, ?, ?, 1, datetime('now') WHERE changes() = 1 ON CONFLICT(guild_id, user_id, statue_key) DO UPDATE SET quantity = MAX(0, farm_golden_statues.quantity + excluded.quantity), updated_at = datetime('now')").bind(guildId, userId, goldDef.key));
  }
  if (gmaxDef) {
    stmts.push(env.DB.prepare("INSERT INTO farm_gigantamax_statues (guild_id, user_id, statue_key, quantity, updated_at) SELECT ?, ?, ?, 1, datetime('now') WHERE changes() = 1 ON CONFLICT(guild_id, user_id, statue_key) DO UPDATE SET quantity = MAX(0, farm_gigantamax_statues.quantity + excluded.quantity), updated_at = datetime('now')").bind(guildId, userId, gmaxDef.key));
  }
  stmts.push(env.DB.prepare('DELETE FROM farm_giants WHERE id = ? AND guild_id = ? AND user_id = ? AND changes() = 1').bind(giantId, guildId, userId));
  // DELETE farm_giants 成功后的 changes()=1 紧接累计偷菜券：按清掉的格数（普通/金巨大化4、极巨化9）计。
  const ticketGrantIndex = stmts.length;
  stmts.push(buildFarmStealTicketGrantStatement(env.DB, guildId, userId, group.length));
  stmts.push(env.DB.prepare(`DELETE FROM farm_plot_buffs WHERE guild_id = ? AND user_id = ? AND slot IN (${slots.map(() => '?').join(',')}) AND changes() = 1`).bind(guildId, userId, ...slots));
  let results: D1Result[];
  try {
    results = await env.DB.batch(stmts);
  } catch (e) {
    console.error('[farm] giant harvest atomic batch error', e);
    return { ok: false, amount: 0, crop, error: '巨大化作物采收结算失败，请稍后重试' };
  }
  if (farmD1Changes(results[0]) < group.length) return { ok: false, amount: 0, crop, error: '这株巨大化作物已经被采收或状态已变化，请刷新后重试' };
  const ticketRow = (results[ticketGrantIndex]?.results ?? [])[0] as { tickets?: number; harvest_progress?: number } | undefined;
  const stealTicket = ticketRow ? { tickets: Number(ticketRow.tickets) || 0, harvestProgress: Number(ticketRow.harvest_progress) || 0 } : undefined;
  let goldStatue: { key: string; name: string; quantity: number } | null = null;
  if (goldDef) {
    const row = await env.DB.prepare('SELECT quantity FROM farm_golden_statues WHERE guild_id = ? AND user_id = ? AND statue_key = ?').bind(guildId, userId, goldDef.key).first<{ quantity: number }>();
    goldStatue = { key: goldDef.key, name: goldDef.statueName, quantity: Number(row?.quantity || 0) };
  }
  let gigantamaxStatue: { key: string; name: string; quantity: number } | null = null;
  if (gmaxDef) {
    const row = await env.DB.prepare('SELECT quantity FROM farm_gigantamax_statues WHERE guild_id = ? AND user_id = ? AND statue_key = ?').bind(guildId, userId, gmaxDef.key).first<{ quantity: number }>();
    gigantamaxStatue = { key: gmaxDef.key, name: gmaxDef.statueName, quantity: Number(row?.quantity || 0) };
  }
  let prop: { id: number; name: string; quantity: number } | null = null;
  if (mutated) {
    const propMeta = await getPropById(env.DB, guildId, mutationPropId).catch(() => null);
    prop = { id: mutationPropId, name: propMeta?.name || '变异道具', quantity: mutationQuantity };
  }
  return { ok: true, amount, crop, giant: true, clearedSlots: slots, gold, goldStatue, gigantamax, gigantamaxStatue, prop, ...(stealTicket ? { stealTicket } : {}), ...(seedRetained ? { seedRetained: true } : {}) };
}
