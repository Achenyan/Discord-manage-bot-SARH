import { farmRead } from './request-context';
import { FARM_WORKSHOP_DEFAULT_STATION_KEY, normalizeFarmWorkshopInputs, type FarmWorkshopOutput, type FarmWorkshopSettings, type FarmWorkshopStation, type FarmWorkshopRecipe, type FarmWorkshopIngredient } from './workshop-recipes';

const DEFAULT_STATION: FarmWorkshopStation = {
  stationKey: FARM_WORKSHOP_DEFAULT_STATION_KEY,
  name: '酿酒桶',
  description: '把作物果实放进原料栏位，等 10 分钟就能酿出东西。',
  icon: '/FSfarm/assets/brewing/brewing_barrel_pixel_512.png',
  unlockCostSeniority: 100,
  sortOrder: 1,
  enabled: true,
};

const DEFAULT_RECIPE = {
  recipeKey: 'grape_wine',
  stationKey: FARM_WORKSHOP_DEFAULT_STATION_KEY,
  name: '葡萄酿酒',
  durationMinutes: 10,
  ingredients: [{ cropKey: 'grape', quantity: 10 }] as FarmWorkshopIngredient[],
  outputs: [
    { productKey: 'wine_bottle_foot_soak', weight: 70 },
    { productKey: 'wine_bottle_lafite_1944_82', weight: 20 },
    { productKey: 'wine_bottle_manshanhong', weight: 10 },
  ] as FarmWorkshopOutput[],
};

export function safeJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try { return JSON.parse(raw) as T; } catch { return fallback; }
}

export function num(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export async function ensureFarmWorkshopDefaults(db: D1Database, guildId: string): Promise<void> {
  return farmRead(db, 'workshop-defaults:' + guildId, () => ensureDefaults(db, guildId));
}

async function ensureDefaults(db: D1Database, guildId: string) {
  const defaults = await db.prepare(`SELECT
    EXISTS(SELECT 1 FROM farm_workshop_settings WHERE guild_id = ?) AS settings,
    EXISTS(SELECT 1 FROM farm_workshop_workstations WHERE guild_id = ?) AS stations,
    EXISTS(SELECT 1 FROM farm_workshop_recipes WHERE guild_id = ?) AS recipes`)
    .bind(guildId, guildId, guildId).first<{ settings: number; stations: number; recipes: number }>();
  if (!defaults?.settings) {
    await db.prepare('INSERT OR IGNORE INTO farm_workshop_settings (guild_id, worker_hire_cost_seniority, worker_max, worker_default, unknown_food_duration_minutes, updated_at) VALUES (?, 500, 5, 1, 10, datetime(\'now\'))').bind(guildId).run();
  }
  if (!defaults?.stations) {
    await db.prepare(`INSERT OR IGNORE INTO farm_workshop_workstations
      (guild_id, station_key, name, description, icon, unlock_cost_seniority, sort_order, enabled, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, datetime('now'))`)
      .bind(guildId, DEFAULT_STATION.stationKey, DEFAULT_STATION.name, DEFAULT_STATION.description, DEFAULT_STATION.icon, DEFAULT_STATION.unlockCostSeniority, DEFAULT_STATION.sortOrder).run();
  }
  if (!defaults?.recipes) {
    await db.prepare(`INSERT OR IGNORE INTO farm_workshop_recipes
      (guild_id, recipe_key, station_key, name, duration_minutes, ingredients_json, outputs_json, enabled, sort_order, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, datetime('now'))`)
      .bind(guildId, DEFAULT_RECIPE.recipeKey, DEFAULT_RECIPE.stationKey, DEFAULT_RECIPE.name, DEFAULT_RECIPE.durationMinutes, JSON.stringify(DEFAULT_RECIPE.ingredients), JSON.stringify(DEFAULT_RECIPE.outputs)).run();
  }
}

export async function getFarmWorkshopSettings(db: D1Database, guildId: string): Promise<FarmWorkshopSettings> {
  const row = await db.prepare('SELECT worker_hire_cost_seniority, worker_max, worker_default, unknown_food_duration_minutes FROM farm_workshop_settings WHERE guild_id = ?').bind(guildId).first<any>();
  return {
    workerHireCost: num(row?.worker_hire_cost_seniority, 500),
    workerMax: Math.max(1, Math.trunc(num(row?.worker_max, 5))),
    workerDefault: Math.max(0, Math.trunc(num(row?.worker_default, 1))),
    unknownFoodDurationMinutes: Math.max(1 / 60, num(row?.unknown_food_duration_minutes, 10)),
  };
}

export async function listFarmWorkshopStations(db: D1Database, guildId: string): Promise<FarmWorkshopStation[]> {
  const res = await db.prepare('SELECT station_key, name, description, icon, working_icon, unlock_cost_seniority, sort_order, enabled FROM farm_workshop_workstations WHERE guild_id = ? ORDER BY sort_order ASC, station_key ASC').bind(guildId).all<any>();
  return (res.results ?? []).map((r: any) => ({
    stationKey: String(r.station_key || ''),
    name: String(r.name || ''),
    description: String(r.description || ''),
    icon: String(r.icon || ''),
    workingIcon: String(r.working_icon || ''),
    unlockCostSeniority: Math.max(0, Math.trunc(num(r.unlock_cost_seniority))),
    sortOrder: Math.trunc(num(r.sort_order)),
    enabled: num(r.enabled) === 1,
  }));
}

export async function listFarmWorkshopRecipes(db: D1Database, guildId: string): Promise<FarmWorkshopRecipe[]> {
  const res = await db.prepare('SELECT id, recipe_key, station_key, name, duration_minutes, ingredients_json, outputs_json, enabled, sort_order FROM farm_workshop_recipes WHERE guild_id = ? ORDER BY sort_order ASC, id ASC').bind(guildId).all<any>();
  return (res.results ?? []).map((r: any) => {
    const normalized = normalizeFarmWorkshopInputs(safeJson(r.ingredients_json, []), { allowAttributeSlots: true });
    if (!normalized.ok) throw new Error('配方原料配置异常：' + r.recipe_key);
    const ingredients = normalized.inputs;
    const outputs = safeJson<any[]>(r.outputs_json, []).map((x) => ({ productKey: String(x?.productKey || ''), weight: Math.max(0, num(x?.weight)) })).filter((x) => x.productKey && x.weight > 0);
    return {
      id: Math.trunc(num(r.id)),
      recipeKey: String(r.recipe_key || ''),
      stationKey: String(r.station_key || ''),
      name: String(r.name || ''),
      durationMinutes: Math.max(1 / 60, num(r.duration_minutes, 10)),
      ingredients,
      outputs,
      enabled: num(r.enabled) === 1,
      sortOrder: Math.trunc(num(r.sort_order)),
    };
  });
}

export async function getFarmWorkshopWorkerCount(db: D1Database, guildId: string, userId: string, workerDefault?: number): Promise<number> {
  const row = await db.prepare('SELECT worker_count FROM farm_workshop_players WHERE guild_id = ? AND user_id = ?').bind(guildId, userId).first<{ worker_count?: number }>();
  return row?.worker_count != null ? Math.max(0, Math.trunc(num(row.worker_count))) : (workerDefault ?? (await getFarmWorkshopSettings(db, guildId)).workerDefault);
}
