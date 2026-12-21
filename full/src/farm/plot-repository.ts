/** FS农场 · 地块、背包与沤肥标记的直接数据访问。 */
import { FarmPlot, FarmPlotBuff } from './growth';
import { attachFarmTechTreeEffectsToPlots } from './tech-effects';

export async function listFarmPlots(db: D1Database, guildId: string, userId: string): Promise<FarmPlot[]> {
  const r = await db.prepare('SELECT id, guild_id, user_id, slot, crop_id, planted_at, updated_at, weed_mask, water_times, weather_sun_events, weather_harvest_mult, weather_storm_hit, weather_destroyed, force_fruiting, fert_mask, fert_yield_pct, fert_boost_events, dry_mask, dry_withered, giant_id, flowering_reset_at, stolen_by, land_snapshot, weather_sun_bonus_pcts, potato_mine, last_weather_event_id, COALESCE(state_version, 0) AS state_version, COALESCE(mutation_prop_id, 0) AS mutation_prop_id, COALESCE(mutation_quantity, 0) AS mutation_quantity, COALESCE(mutation_rolled, 0) AS mutation_rolled, COALESCE(long_term_harvest_count, 0) AS long_term_harvest_count, COALESCE(food_yield_mult, 1) AS food_yield_mult FROM farm_plots WHERE guild_id = ? AND user_id = ? ORDER BY slot ASC').bind(guildId, userId).all<FarmPlot>();
  const rows = r.results ?? [];
  await attachFarmTechTreeEffectsToPlots(db, guildId, userId, rows);
  return rows;
}

export async function getFarmPlot(db: D1Database, guildId: string, userId: string, slot: number): Promise<FarmPlot | null> {
  const plot = await db.prepare('SELECT id, guild_id, user_id, slot, crop_id, planted_at, updated_at, weed_mask, water_times, weather_sun_events, weather_harvest_mult, weather_storm_hit, weather_destroyed, force_fruiting, fert_mask, fert_yield_pct, fert_boost_events, dry_mask, dry_withered, giant_id, flowering_reset_at, stolen_by, land_snapshot, weather_sun_bonus_pcts, potato_mine, last_weather_event_id, COALESCE(state_version, 0) AS state_version, COALESCE(mutation_prop_id, 0) AS mutation_prop_id, COALESCE(mutation_quantity, 0) AS mutation_quantity, COALESCE(mutation_rolled, 0) AS mutation_rolled, COALESCE(long_term_harvest_count, 0) AS long_term_harvest_count, COALESCE(food_yield_mult, 1) AS food_yield_mult FROM farm_plots WHERE guild_id = ? AND user_id = ? AND slot = ?').bind(guildId, userId, slot).first<FarmPlot>();
  if (plot) await attachFarmTechTreeEffectsToPlots(db, guildId, userId, [plot]);
  return plot;
}

/** 播种：占住一块空地（有主了返回 false） */
export async function plantFarmCrop(db: D1Database, guildId: string, userId: string, slot: number, cropId: number, landSnapshot: string = ''): Promise<boolean> {
  const res = await db
    .prepare("INSERT INTO farm_plots (guild_id, user_id, slot, crop_id, planted_at, updated_at, land_snapshot) VALUES (?, ?, ?, ?, datetime('now'), datetime('now'), ?) ON CONFLICT(guild_id, user_id, slot) DO NOTHING")
    .bind(guildId, userId, slot, cropId, landSnapshot)
    .run();
  return Number((res.meta as { changes?: number })?.changes ?? 0) > 0;
}

export async function deleteFarmPlot(db: D1Database, guildId: string, userId: string, slot: number): Promise<void> {
  await db.prepare('DELETE FROM farm_plots WHERE guild_id = ? AND user_id = ? AND slot = ?').bind(guildId, userId, slot).run();
}

export async function addFarmInventory(db: D1Database, guildId: string, userId: string, cropId: number, delta: number): Promise<number> {
  const d = Math.trunc(Number(delta) || 0);
  const row = await db
    .prepare("INSERT INTO farm_inventory (guild_id, user_id, crop_id, quantity, updated_at) VALUES (?, ?, ?, MAX(0, ?), datetime('now')) ON CONFLICT(guild_id, user_id, crop_id) DO UPDATE SET quantity = MAX(0, quantity + ?), updated_at = datetime('now') RETURNING quantity")
    .bind(guildId, userId, cropId, d, d)
    .first<{ quantity: number }>();
  return Number(row?.quantity ?? 0);
}

export async function listFarmInventory(db: D1Database, guildId: string, userId: string): Promise<Array<{ crop_id: number; quantity: number }>> {
  const r = await db.prepare('SELECT crop_id, quantity FROM farm_inventory WHERE guild_id = ? AND user_id = ? AND quantity > 0 ORDER BY crop_id ASC').bind(guildId, userId).all<{ crop_id: number; quantity: number }>();
  return r.results ?? [];
}

/** 某块地的 buff（目前只有翻地沤肥 compost=1） */
export async function getFarmPlotBuff(db: D1Database, guildId: string, userId: string, slot: number): Promise<FarmPlotBuff | null> {
  return db.prepare('SELECT guild_id, user_id, slot, compost, compost_bonus_pct, is_golden, updated_at FROM farm_plot_buffs WHERE guild_id = ? AND user_id = ? AND slot = ?').bind(guildId, userId, slot).first<FarmPlotBuff>();
}

export async function listFarmPlotBuffs(db: D1Database, guildId: string, userId: string): Promise<FarmPlotBuff[]> {
  const r = await db.prepare('SELECT guild_id, user_id, slot, compost, compost_bonus_pct, is_golden, updated_at FROM farm_plot_buffs WHERE guild_id = ? AND user_id = ? AND compost = 1').bind(guildId, userId).all<FarmPlotBuff>();
  return r.results ?? [];
}
