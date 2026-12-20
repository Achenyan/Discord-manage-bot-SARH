import { getBalance } from '../seniority';
import { FARM_WORKSHOP_MAX_INPUT_ITEMS, FARM_WORKSHOP_UNKNOWN_FOOD_KEY, getFarmWorkshopProductDef, getFarmWorkshopProductTags, cropNameOfKey, recipeProbabilityRows } from './workshop-recipes';
import { safeJson, num, ensureFarmWorkshopDefaults, getFarmWorkshopSettings, listFarmWorkshopStations, listFarmWorkshopRecipes, getFarmWorkshopWorkerCount } from './workshop-repository';

async function settleFinishedFarmWorkshopJobs(db: D1Database, guildId: string, userId: string, now: number): Promise<void> {
  await db.prepare(`INSERT OR IGNORE INTO farm_workshop_discoveries (guild_id, user_id, recipe_id, discovered_at)
    SELECT j.guild_id, j.user_id, j.recipe_id, datetime('now') FROM farm_workshop_jobs j
    WHERE j.guild_id = ? AND j.user_id = ? AND j.status = 'running' AND j.finish_at <= ? AND j.recipe_id IS NOT NULL`)
    .bind(guildId, userId, now).run();
}

export async function getFarmWorkshopState(db: D1Database, guildId: string, userId: string, nowMs?: number): Promise<any> {
  await ensureFarmWorkshopDefaults(db, guildId);
  const now = nowMs ?? Date.now();
  await settleFinishedFarmWorkshopJobs(db, guildId, userId, now);
  const settings = await getFarmWorkshopSettings(db, guildId);
  const [stations, recipes, unlockRes, discRes, invRes, jobRes, balance, workerCount] = await Promise.all([
    listFarmWorkshopStations(db, guildId),
    listFarmWorkshopRecipes(db, guildId),
    db.prepare('SELECT station_key FROM farm_workshop_unlocks WHERE guild_id = ? AND user_id = ?').bind(guildId, userId).all<any>(),
    db.prepare('SELECT recipe_id FROM farm_workshop_discoveries WHERE guild_id = ? AND user_id = ?').bind(guildId, userId).all<any>(),
    db.prepare('SELECT product_key, quantity FROM farm_workshop_inventory WHERE guild_id = ? AND user_id = ? AND quantity > 0 ORDER BY product_key ASC').bind(guildId, userId).all<any>(),
    db.prepare("SELECT id, station_key, recipe_id, result_product_key, result_quantity, inputs_json, duration_minutes, started_at, finish_at, status FROM farm_workshop_jobs WHERE guild_id = ? AND user_id = ? AND status = 'running' ORDER BY id ASC").bind(guildId, userId).all<any>(),
    getBalance(db, guildId, userId).catch(() => 0),
    getFarmWorkshopWorkerCount(db, guildId, userId, settings.workerDefault),
  ]);
  const unlocked = new Set((unlockRes.results ?? []).map((r: any) => String(r.station_key || '')));
  const discovered = new Set((discRes.results ?? []).map((r: any) => Number(r.recipe_id)));
  const jobsRaw = (jobRes.results ?? []) as any[];
  const jobs = jobsRaw.map((j) => {
    const finish = Number(j.finish_at) || 0;
    const ready = finish <= now;
    const inputs = safeJson<any[]>(j.inputs_json, []).map((x) => ({ cropKey: String(x.cropKey || ''), cropName: cropNameOfKey(String(x.cropKey || '')), quantity: Math.max(0, Math.trunc(num(x.quantity))) }));
    const prod = getFarmWorkshopProductDef(String(j.result_product_key || ''));
    return {
      id: Number(j.id),
      stationKey: String(j.station_key || ''),
      status: ready ? 'ready' : 'running',
      durationMinutes: Number(j.duration_minutes) || 0,
      startedAt: Number(j.started_at) || 0,
      finishAt: finish,
      remainingSeconds: Math.max(0, Math.ceil((finish - now) / 1000)),
      inputs,
      result: ready ? { productKey: String(j.result_product_key || ''), name: prod?.name || String(j.result_product_key || ''), icon: prod?.icon || '', quantity: Number(j.result_quantity) || 1 } : null,
    };
  });
  const busyCount = jobs.filter((j) => j.status === 'running').length;
  const inv = (invRes.results ?? []).map((r: any) => {
    const pd = getFarmWorkshopProductDef(String(r.product_key || ''));
    return { productKey: String(r.product_key || ''), name: pd?.name || String(r.product_key || ''), icon: pd?.icon || '', description: pd?.description || '', tags: getFarmWorkshopProductTags(String(r.product_key || '')), quantity: Math.max(0, Math.trunc(num(r.quantity))) };
  });
  const stationsView = stations.filter((s) => s.enabled).map((s) => ({
    stationKey: s.stationKey, name: s.name, description: s.description, icon: s.icon,
    unlockCostSeniority: s.unlockCostSeniority, sortOrder: s.sortOrder,
    unlocked: unlocked.has(s.stationKey),
    discoveredRecipes: recipes.filter((r) => r.enabled && r.stationKey === s.stationKey && discovered.has(r.id)).map((r) => ({
      id: r.id, recipeKey: r.recipeKey, name: r.name, durationMinutes: r.durationMinutes,
      durationSeconds: Math.max(1, Math.round(r.durationMinutes * 60)),
      ingredients: r.ingredients.map((i) => ({ ...i, cropName: cropNameOfKey(i.cropKey) })),
      outputs: recipeProbabilityRows(r).map((o) => { const pd = getFarmWorkshopProductDef(o.productKey); return { ...o, productName: pd?.name || o.productKey, icon: pd?.icon || '' }; }),
    })),
  }));
  return {
    now,
    seniority: Number(balance) || 0,
    workers: { count: workerCount, max: settings.workerMax, hireCost: settings.workerHireCost, busy: busyCount, free: Math.max(0, workerCount - busyCount), canHire: workerCount < settings.workerMax && (Number(balance) || 0) >= settings.workerHireCost },
    stations: stationsView,
    jobs,
    inventory: inv,
    unknownFood: { name: '不可描述的食物', icon: getFarmWorkshopProductDef(FARM_WORKSHOP_UNKNOWN_FOOD_KEY)?.icon || '' },
    maxInputItems: FARM_WORKSHOP_MAX_INPUT_ITEMS,
    unknownFoodDurationMinutes: settings.unknownFoodDurationMinutes,
  };
}

/** 用资历雇佣 1 名雇工：条件更新雇工数 + 条件扣余额 + 写流水，同一 batch。 */

export { FARM_WORKSHOP_DEFAULT_STATION_KEY, FARM_WORKSHOP_UNKNOWN_FOOD_KEY, FARM_WORKSHOP_MAX_INPUT_ITEMS, type FarmWorkshopProductDef, FARM_WORKSHOP_PRODUCT_DEFS, getFarmWorkshopProductDef, type FarmWorkshopSettings, type FarmWorkshopStation, type FarmWorkshopIngredient, type FarmWorkshopOutput, type FarmWorkshopRecipe, cropNameOfKey, recipeProbabilityRows, type FarmWorkshopInputCheck, normalizeFarmWorkshopInputs, type FarmWorkshopOutcome, resolveFarmWorkshopOutcome } from './workshop-recipes';
export { ensureFarmWorkshopDefaults, getFarmWorkshopSettings, listFarmWorkshopStations, listFarmWorkshopRecipes, getFarmWorkshopWorkerCount } from './workshop-repository';
export { hireFarmWorkshopWorker, unlockFarmWorkshopStation } from './workshop-workers';
export { startFarmWorkshopJob, claimFarmWorkshopJob, cancelFarmWorkshopJob } from './workshop-jobs';
export { getFarmWorkshopAdminState, saveFarmWorkshopAdminConfig, setFarmWorkshopPlayerWorkers } from './workshop-admin';
