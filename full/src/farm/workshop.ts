import { getBalance } from '../seniority';
import { FARM_WORKSHOP_DEFAULT_STATION_KEY, FARM_WORKSHOP_MAX_INPUT_ITEMS, FARM_WORKSHOP_UNKNOWN_FOOD_KEY, getFarmWorkshopProductDef, getFarmWorkshopProductTags, cropNameOfKey, recipeProbabilityRows, isFarmWorkshopMaterialProductKey } from './workshop-recipes';
import { safeJson, num, ensureFarmWorkshopDefaults, getFarmWorkshopSettings, listFarmWorkshopStations, listFarmWorkshopRecipes, getFarmWorkshopWorkerCount } from './workshop-repository';
import { FARM_WORKSHOP_BATCH_BREW_FEATURE_KEY, FARM_WORKSHOP_BATCH_BREW_UNLOCK_COST } from './workshop-batch';
import { settleFarmWorkshopContinuousBrewing } from './workshop-continuous';
import { listFarmFoodInventory, parseFarmFoodInputKey, FARM_RICE_BALL_FOOD_ITEM_ID } from './food';

async function settleFinishedFarmWorkshopJobs(db: D1Database, guildId: string, userId: string, now: number): Promise<void> {
  await db.prepare(`INSERT OR IGNORE INTO farm_workshop_discoveries (guild_id, user_id, recipe_id, discovered_at)
    SELECT j.guild_id, j.user_id, j.recipe_id, datetime('now') FROM farm_workshop_jobs j
    WHERE j.guild_id = ? AND j.user_id = ? AND j.status = 'running' AND j.finish_at <= ? AND j.recipe_id IS NOT NULL`)
    .bind(guildId, userId, now).run();
}

export async function getFarmWorkshopState(db: D1Database, guildId: string, userId: string, nowMs?: number): Promise<any> {
  await ensureFarmWorkshopDefaults(db, guildId);
  const now = nowMs ?? Date.now();
  for (let round = 0; round < 5; round++) {
    try {
      const settled = await settleFarmWorkshopContinuousBrewing(db, guildId, userId, now);
      if (!settled.hasMore) break;
    } catch (e) { console.error('[farm-workshop] settle in state error', e); break; }
  }
  await settleFinishedFarmWorkshopJobs(db, guildId, userId, now);
  const settings = await getFarmWorkshopSettings(db, guildId);
  const [stations, recipes, unlockRes, discRes, invRes, jobRes, balance, workerCount, featureRes] = await Promise.all([
    listFarmWorkshopStations(db, guildId),
    listFarmWorkshopRecipes(db, guildId),
    db.prepare('SELECT station_key FROM farm_workshop_unlocks WHERE guild_id = ? AND user_id = ?').bind(guildId, userId).all<any>(),
    db.prepare('SELECT recipe_id FROM farm_workshop_discoveries WHERE guild_id = ? AND user_id = ?').bind(guildId, userId).all<any>(),
    db.prepare('SELECT product_key, quantity FROM farm_workshop_inventory WHERE guild_id = ? AND user_id = ? AND quantity > 0 ORDER BY product_key ASC').bind(guildId, userId).all<any>(),
    db.prepare("SELECT id, station_key, recipe_id, result_product_key, result_quantity, inputs_json, duration_minutes, started_at, finish_at, status FROM farm_workshop_jobs WHERE guild_id = ? AND user_id = ? AND status = 'running' ORDER BY id ASC").bind(guildId, userId).all<any>(),
    getBalance(db, guildId, userId).catch(() => 0),
    getFarmWorkshopWorkerCount(db, guildId, userId, settings.workerDefault),
    db.prepare('SELECT feature_key FROM farm_workshop_feature_unlocks WHERE guild_id = ? AND user_id = ?').bind(guildId, userId).all<any>(),
  ]);
  const unlocked = new Set((unlockRes.results ?? []).map((r: any) => String(r.station_key || '')));
  const discovered = new Set((discRes.results ?? []).map((r: any) => Number(r.recipe_id)));
  const features = new Set((featureRes.results ?? []).map((r: any) => String(r.feature_key || '')));
  const foodInventory = await listFarmFoodInventory(db, guildId, userId);
  const foodNameById = new Map(foodInventory.map((f) => [f.itemId, f.name]));
  const allFoodNamesRes = await db.prepare("SELECT id, name FROM seniority_shop_items WHERE guild_id = ? AND item_type = 'FARM_FOOD'").bind(guildId).all<{ id?: number; name?: string }>().catch(() => ({ results: [] as Array<{ id?: number; name?: string }> }));
  for (const row of allFoodNamesRes.results ?? []) if (row.id != null) foodNameById.set(Number(row.id), String(row.name || '食材'));
  const jobsRaw = (jobRes.results ?? []) as any[];
  const jobs = jobsRaw.map((j) => {
    const finish = Number(j.finish_at) || 0;
    const ready = finish <= now;
    const inputs = safeJson<any[]>(j.inputs_json, []).map((x) => {
      const cropKey = String(x.cropKey || '');
      const foodId = parseFarmFoodInputKey(cropKey);
      return { cropKey, cropName: foodId != null ? (foodNameById.get(foodId) || '食材') : cropNameOfKey(cropKey), quantity: Math.max(0, Math.trunc(num(x.quantity))) };
    });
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
  const materialMap = new Map<string, any>();
  for (const x of inv) materialMap.set(String(x.productKey), { ...x, usableAsInput: isFarmWorkshopMaterialProductKey(x.productKey) });
  for (const f of foodInventory) {
    const key = f.itemId === FARM_RICE_BALL_FOOD_ITEM_ID ? 'rice_ball' : `food:${f.itemId}`;
    const prev = materialMap.get(key);
    if (prev) prev.quantity = Number(prev.quantity) + Number(f.quantity);
    else materialMap.set(key, { productKey: key, name: f.name, icon: '', description: '', tags: [], quantity: f.quantity, usableAsInput: true });
    if (prev) prev.usableAsInput = true;
  }
  const materialInventory = Array.from(materialMap.values());
  const stationsView = stations.filter((s) => s.enabled).map((s) => ({
    stationKey: s.stationKey, name: s.name, description: s.description, icon: s.icon, workingIcon: s.workingIcon || '',
    unlockCostSeniority: s.unlockCostSeniority, sortOrder: s.sortOrder,
    unlocked: unlocked.has(s.stationKey),
    discoveredRecipes: recipes.filter((r) => r.enabled && r.stationKey === s.stationKey && discovered.has(r.id)).map((r) => ({
      id: r.id, recipeKey: r.recipeKey, name: r.name, durationMinutes: r.durationMinutes,
      durationSeconds: Math.max(1, Math.round(r.durationMinutes * 60)),
      ingredients: r.ingredients.map((i) => ({ ...i, cropName: cropNameOfKey(i.cropKey) })),
      outputs: recipeProbabilityRows(r).map((o) => { const pd = getFarmWorkshopProductDef(o.productKey); return { ...o, productName: pd?.name || o.productKey, icon: pd?.icon || '' }; }),
    })),
  }));
  const batchStationUnlocked = unlocked.has(FARM_WORKSHOP_DEFAULT_STATION_KEY) && stations.some((s) => s.enabled && s.stationKey === FARM_WORKSHOP_DEFAULT_STATION_KEY);
  const batchCookStationUnlocked = unlocked.has('big_pot') && stations.some((s) => s.enabled && s.stationKey === 'big_pot');
  const batchUnlocked = features.has(FARM_WORKSHOP_BATCH_BREW_FEATURE_KEY);
  const activeContinuous = await db.prepare("SELECT id, station_key, created_at FROM farm_workshop_continuous_sessions WHERE guild_id = ? AND user_id = ? AND status = 'active' ORDER BY id DESC LIMIT 1")
    .bind(guildId, userId).first<any>();
  const continuousRows = activeContinuous ? ((await db.prepare(`SELECT c.id, c.recipe_id, c.status, c.current_job_id, j.status AS job_status, j.finish_at
      FROM farm_workshop_continuous_chains c LEFT JOIN farm_workshop_jobs j ON j.id = c.current_job_id
      WHERE c.session_id = ? ORDER BY c.id`).bind(Number(activeContinuous.id)).all<any>()).results ?? []) : [];
  const recipeNameById = new Map(recipes.map((r) => [r.id, r.name]));
  return {
    now,
    seniority: Number(balance) || 0,
    workers: { count: workerCount, max: settings.workerMax, hireCost: settings.workerHireCost, busy: busyCount, free: Math.max(0, workerCount - busyCount), canHire: workerCount < settings.workerMax && (Number(balance) || 0) >= settings.workerHireCost },
    stations: stationsView,
    jobs,
    inventory: inv,
    foodInventory,
    materialInventory,
    unknownFood: { name: '不可描述的食物', icon: getFarmWorkshopProductDef(FARM_WORKSHOP_UNKNOWN_FOOD_KEY)?.icon || '' },
    maxInputItems: FARM_WORKSHOP_MAX_INPUT_ITEMS,
    unknownFoodDurationMinutes: settings.unknownFoodDurationMinutes,
    batchBrew: {
      featureKey: FARM_WORKSHOP_BATCH_BREW_FEATURE_KEY,
      name: '一键酿酒',
      unlockCostSeniority: FARM_WORKSHOP_BATCH_BREW_UNLOCK_COST,
      unlocked: batchUnlocked,
      stationUnlocked: batchStationUnlocked,
      canUnlock: !batchUnlocked && batchStationUnlocked && (Number(balance) || 0) >= FARM_WORKSHOP_BATCH_BREW_UNLOCK_COST,
    },
    batchCook: {
      featureKey: FARM_WORKSHOP_BATCH_BREW_FEATURE_KEY,
      name: '一键烹饪',
      unlockCostSeniority: FARM_WORKSHOP_BATCH_BREW_UNLOCK_COST,
      unlocked: batchUnlocked,
      stationUnlocked: batchCookStationUnlocked,
      canUnlock: !batchUnlocked && batchCookStationUnlocked && (Number(balance) || 0) >= FARM_WORKSHOP_BATCH_BREW_UNLOCK_COST,
    },
    continuous: {
      active: !!activeContinuous,
      stationKey: activeContinuous ? String(activeContinuous.station_key || '') : '',
      sessionId: activeContinuous ? Number(activeContinuous.id) : null,
      createdAt: activeContinuous ? String(activeContinuous.created_at || '') : '',
      chains: continuousRows.map((c: any) => ({
        id: Number(c.id), recipeId: Number(c.recipe_id), recipeName: recipeNameById.get(Number(c.recipe_id)) || `配方#${c.recipe_id}`,
        status: String(c.status || ''), currentJobId: c.current_job_id == null ? null : Number(c.current_job_id),
        finishAt: Number(c.finish_at) || 0, remainingMs: c.finish_at ? Math.max(0, Number(c.finish_at) - now) : 0,
      })),
    },
  };
}

/** 用资历雇佣 1 名雇工：条件更新雇工数 + 条件扣余额 + 写流水，同一 batch。 */

export { FARM_WORKSHOP_DEFAULT_STATION_KEY, FARM_WORKSHOP_UNKNOWN_FOOD_KEY, FARM_WORKSHOP_MAX_INPUT_ITEMS, type FarmWorkshopProductDef, FARM_WORKSHOP_PRODUCT_DEFS, getFarmWorkshopProductDef, type FarmWorkshopSettings, type FarmWorkshopStation, type FarmWorkshopIngredient, type FarmWorkshopOutput, type FarmWorkshopRecipe, cropNameOfKey, recipeProbabilityRows, type FarmWorkshopInputCheck, normalizeFarmWorkshopInputs, type FarmWorkshopOutcome, resolveFarmWorkshopOutcome } from './workshop-recipes';
export { ensureFarmWorkshopDefaults, getFarmWorkshopSettings, listFarmWorkshopStations, listFarmWorkshopRecipes, getFarmWorkshopWorkerCount } from './workshop-repository';
export { hireFarmWorkshopWorker, unlockFarmWorkshopStation } from './workshop-workers';
export { startFarmWorkshopJob, claimFarmWorkshopJob, cancelFarmWorkshopJob, claimAllReadyFarmWorkshopJobs } from './workshop-jobs';
export {
  FARM_WORKSHOP_BATCH_BREW_FEATURE_KEY, FARM_WORKSHOP_BATCH_BREW_UNLOCK_COST,
  getFarmWorkshopBatchBrewStatus, unlockFarmWorkshopBatchBrew, startFarmWorkshopBatchBrew,
  type FarmWorkshopBatchBrewStatus, type FarmWorkshopBatchPlanItem, type FarmWorkshopBatchStartResult,
} from './workshop-batch';
export {
  FARM_WORKSHOP_CONTINUOUS_DURATION_MULTIPLIER, settleFarmWorkshopContinuousBrewing,
  stopFarmWorkshopContinuousBrewing, processDueFarmWorkshopContinuous,
} from './workshop-continuous';
export { getFarmWorkshopAdminState, saveFarmWorkshopAdminConfig, setFarmWorkshopPlayerWorkers } from './workshop-admin';
