/** 农场作坊「一键酿酒」：500资历永久解锁；按已发现配方自动派满空闲雇工或自定义少量/混合方案，整单原子创建。 */
import { getBalance } from '../seniority';
import { commitRequired } from '../settlement';
import {
  FARM_WORKSHOP_DEFAULT_STATION_KEY, farmWorkshopIngredientSlotKey, resolveFarmWorkshopOutcome,
  type FarmWorkshopRecipe,
} from './workshop-recipes';
import {
  ensureFarmWorkshopDefaults, getFarmWorkshopSettings, listFarmWorkshopRecipes,
  listFarmWorkshopStations, getFarmWorkshopWorkerCount, num,
} from './workshop-repository';
import { settleFarmWorkshopContinuousBrewing, FARM_WORKSHOP_CONTINUOUS_DURATION_MULTIPLIER } from './workshop-continuous';
import { consumeWorkshopIngredients, loadWorkshopIngredientState, workshopIngredientDeductStatements } from './workshop-ingredients';

export const FARM_WORKSHOP_BATCH_BREW_FEATURE_KEY = 'batch_brew';
export const FARM_WORKSHOP_BATCH_BREW_UNLOCK_COST = 500;

export interface FarmWorkshopBatchBrewStatus {
  featureKey: string;
  name: string;
  unlockCostSeniority: number;
  unlocked: boolean;
  stationUnlocked: boolean;
  canUnlock: boolean;
}

export interface FarmWorkshopBatchPlanItem { recipeId: number; count: number; }
export interface FarmWorkshopBatchStartResult {
  ok: boolean;
  message: string;
  jobIds?: number[];
  count?: number;
}

export async function getFarmWorkshopBatchBrewStatus(db: D1Database, guildId: string, userId: string, stationKey: string = FARM_WORKSHOP_DEFAULT_STATION_KEY): Promise<FarmWorkshopBatchBrewStatus> {
  const [feature, station, balance] = await Promise.all([
    db.prepare('SELECT 1 AS x FROM farm_workshop_feature_unlocks WHERE guild_id = ? AND user_id = ? AND feature_key = ?')
      .bind(guildId, userId, FARM_WORKSHOP_BATCH_BREW_FEATURE_KEY).first(),
    db.prepare(`SELECT 1 AS x FROM farm_workshop_unlocks u JOIN farm_workshop_workstations w
      ON w.guild_id = u.guild_id AND w.station_key = u.station_key
      WHERE u.guild_id = ? AND u.user_id = ? AND u.station_key = ? AND w.enabled = 1`)
      .bind(guildId, userId, stationKey).first(),
    getBalance(db, guildId, userId).catch(() => 0),
  ]);
  const unlocked = !!feature;
  const stationUnlocked = !!station;
  return {
    featureKey: FARM_WORKSHOP_BATCH_BREW_FEATURE_KEY,
    name: stationKey === 'big_pot' ? '一键烹饪' : '一键酿酒',
    unlockCostSeniority: FARM_WORKSHOP_BATCH_BREW_UNLOCK_COST,
    unlocked,
    stationUnlocked,
    canUnlock: !unlocked && stationUnlocked && Number(balance) >= FARM_WORKSHOP_BATCH_BREW_UNLOCK_COST,
  };
}

/** 每个玩家一次性永久解锁500资历；必须先解锁酿酒桶。扣资历、写流水、插解锁标记同一原子批次。 */
export async function unlockFarmWorkshopBatchBrew(db: D1Database, guildId: string, userId: string, stationKey: string = FARM_WORKSHOP_DEFAULT_STATION_KEY): Promise<{ ok: boolean; message: string; balance?: number }> {
  await ensureFarmWorkshopDefaults(db, guildId);
  const status = await getFarmWorkshopBatchBrewStatus(db, guildId, userId, stationKey);
  const featureLabel = stationKey === 'big_pot' ? '一键烹饪' : '一键酿酒';
  const stationLabel = stationKey === 'big_pot' ? '大锅' : '酿酒桶';
  if (status.unlocked) return { ok: false, message: `${featureLabel}已经解锁，无需重复购买` };
  if (!status.stationUnlocked) return { ok: false, message: `请先解锁${stationLabel}工作站，再解锁${featureLabel}` };
  const cost = FARM_WORKSHOP_BATCH_BREW_UNLOCK_COST;
  const balance = Number(await getBalance(db, guildId, userId).catch(() => 0)) || 0;
  if (balance < cost) return { ok: false, message: `资历不足：解锁${featureLabel}需要 ${cost} 资历` };
  try {
    const results = await commitRequired(db, [
      db.prepare(`INSERT INTO farm_workshop_feature_unlocks (guild_id, user_id, feature_key, unlocked_at)
        SELECT ?, ?, ?, datetime('now')
        WHERE NOT EXISTS (SELECT 1 FROM farm_workshop_feature_unlocks WHERE guild_id = ? AND user_id = ? AND feature_key = ?)
          AND EXISTS (SELECT 1 FROM farm_workshop_unlocks WHERE guild_id = ? AND user_id = ? AND station_key = ?)
          AND COALESCE((SELECT balance FROM seniority_accounts WHERE guild_id = ? AND user_id = ?), 0) >= ?`)
        .bind(guildId, userId, FARM_WORKSHOP_BATCH_BREW_FEATURE_KEY,
          guildId, userId, FARM_WORKSHOP_BATCH_BREW_FEATURE_KEY,
          guildId, userId, stationKey,
          guildId, userId, cost),
      db.prepare(`UPDATE seniority_accounts SET balance = balance - ?, updated_at = datetime('now')
        WHERE guild_id = ? AND user_id = ? AND balance >= ?`).bind(cost, guildId, userId, cost),
      db.prepare(`INSERT INTO seniority_ledger (guild_id, user_id, delta, balance_after, reason, ref_type, ref_id)
        SELECT ?, ?, ?, balance, '解锁农场作坊功能：${featureLabel}', 'FARM_WORKSHOP_FEATURE_UNLOCK', ?
        FROM seniority_accounts WHERE guild_id = ? AND user_id = ?`)
        .bind(guildId, userId, -cost, FARM_WORKSHOP_BATCH_BREW_FEATURE_KEY, guildId, userId),
    ]);
    if (!results) return { ok: false, message: `解锁失败：资历、${stationLabel}状态或解锁记录已变化，请刷新后重试` };
    return { ok: true, message: `已永久解锁${featureLabel}（消耗 ${cost} 资历），现在可一次派出雇工或自定义搭配方案`, balance: Math.max(0, balance - cost) };
  } catch (e) {
    console.error('[farm-workshop] batch brew unlock error', e);
    return { ok: false, message: '解锁失败，请稍后重试' };
  }
}

function normalizeBatchSelection(raw: unknown): { ok: true; mode: 'single'; recipeId: number; continuous: boolean } | { ok: true; mode: 'custom'; items: FarmWorkshopBatchPlanItem[]; continuous: boolean } | { ok: false; error: string } {
  const obj = raw && typeof raw === 'object' ? raw as any : {};
  const mode = String(obj.mode || '').trim();
  const continuous = obj.continuous === true;
  if (mode === 'single') {
    const recipeId = Number(obj.recipeId);
    if (!Number.isSafeInteger(recipeId) || recipeId <= 0) return { ok: false, error: '请选择一个已发现配方' };
    return { ok: true, mode: 'single', recipeId, continuous };
  }
  if (mode === 'custom') {
    if (!Array.isArray(obj.items)) return { ok: false, error: '自定义方案格式无效' };
    const totals = new Map<number, number>();
    for (const row of obj.items) {
      const recipeId = Number(row?.recipeId);
      const count = Number(row?.count);
      if (!Number.isSafeInteger(recipeId) || recipeId <= 0 || !Number.isSafeInteger(count) || count < 0) return { ok: false, error: '自定义方案的配方或次数无效' };
      if (count === 0) continue;
      totals.set(recipeId, (totals.get(recipeId) || 0) + count);
    }
    const items = Array.from(totals.entries()).map(([recipeId, count]) => ({ recipeId, count }));
    if (!items.length) return { ok: false, error: '自定义方案至少要安排 1 次加工' };
    return { ok: true, mode: 'custom', items, continuous };
  }
  return { ok: false, error: '请选择单一配方模式或自定义方案模式' };
}

/**
 * 一键酿酒：单一配方自动按当前空闲雇工数全部派满；自定义方案可混合多个已发现配方且最多使用当前空闲人数。
 * 全部任务、全部原料扣减在同一 D1 batch；任一任务占不到雇工或任一原料不足则全部回滚，不产生部分派出。
 */
export async function startFarmWorkshopBatchBrew(
  db: D1Database, guildId: string, userId: string, selectionRaw: unknown,
  opts: { now?: number; rng?: () => number; stationKey?: string } = {},
): Promise<FarmWorkshopBatchStartResult> {
  await ensureFarmWorkshopDefaults(db, guildId);
  const now = opts.now ?? Date.now();
  await settleFarmWorkshopContinuousBrewing(db, guildId, userId, now, opts.rng ? { rng: opts.rng } : {}).catch((e) => console.error('[farm-workshop] settle before batch start error', e));
  const stationKey = String(opts.stationKey || (selectionRaw as any)?.stationKey || FARM_WORKSHOP_DEFAULT_STATION_KEY);
  const isCooking = stationKey === 'big_pot';
  const featureLabel = isCooking ? '一键烹饪' : '一键酿酒';
  const continuousLabel = isCooking ? '持续烹饪' : '持续酿酒';
  const station = (await listFarmWorkshopStations(db, guildId)).find((s) => s.stationKey === stationKey && s.enabled);
  if (!station) return { ok: false, message: '工作站不可用' };
  const feature = await db.prepare('SELECT 1 AS x FROM farm_workshop_feature_unlocks WHERE guild_id = ? AND user_id = ? AND feature_key = ?')
    .bind(guildId, userId, FARM_WORKSHOP_BATCH_BREW_FEATURE_KEY).first();
  if (!feature) return { ok: false, message: `${featureLabel}尚未解锁，需要先花 500 资历永久解锁` };
  const stationUnlocked = await db.prepare('SELECT 1 AS x FROM farm_workshop_unlocks WHERE guild_id = ? AND user_id = ? AND station_key = ?')
    .bind(guildId, userId, stationKey).first();
  if (!stationUnlocked) return { ok: false, message: `${station.name}工作站尚未解锁` };
  const selection = normalizeBatchSelection(selectionRaw);
  if (!selection.ok) return { ok: false, message: selection.error };
  if (selection.continuous) {
    const active = await db.prepare("SELECT id FROM farm_workshop_continuous_sessions WHERE guild_id = ? AND user_id = ? AND status = 'active'").bind(guildId, userId).first();
    if (active) return { ok: false, message: `已有正在运行的${continuousLabel}会话，请先停止它再开启新的${continuousLabel}` };
  }

  const rng = opts.rng ?? Math.random;
  const settings = await getFarmWorkshopSettings(db, guildId);
  const workerCount = await getFarmWorkshopWorkerCount(db, guildId, userId, settings.workerDefault);
  const active = await db.prepare("SELECT COUNT(*) AS n FROM farm_workshop_jobs WHERE guild_id = ? AND user_id = ? AND status = 'running' AND finish_at > ?")
    .bind(guildId, userId, now).first<{ n?: number }>();
  const idle = Math.max(0, workerCount - num(active?.n));
  if (idle <= 0) return { ok: false, message: `当前没有空闲雇工，无法${featureLabel}` };

  const recipes = (await listFarmWorkshopRecipes(db, guildId)).filter((r) => r.enabled && r.stationKey === stationKey);
  const discRes = await db.prepare('SELECT recipe_id FROM farm_workshop_discoveries WHERE guild_id = ? AND user_id = ?').bind(guildId, userId).all<any>();
  const discoveredIds = new Set((discRes.results ?? []).map((r: any) => Number(r.recipe_id)));
  const available = recipes.filter((r) => discoveredIds.has(r.id));
  if (!available.length) return { ok: false, message: `还没有已发现的配方，不能使用${featureLabel}` };

  let plan: FarmWorkshopBatchPlanItem[];
  if (selection.mode === 'single') {
    const recipe = available.find((r) => r.id === selection.recipeId);
    if (!recipe) return { ok: false, message: '只能选择已经发现的配方' };
    plan = [{ recipeId: recipe.id, count: idle }];
  } else {
    const total = selection.items.reduce((sum, item) => sum + item.count, 0);
    if (total > idle) return { ok: false, message: `当前只有 ${idle} 名空闲雇工，自定义方案最多安排 ${idle} 次加工` };
    for (const item of selection.items) {
      if (!available.some((r) => r.id === item.recipeId)) return { ok: false, message: '自定义方案只能选择已经发现的配方' };
    }
    plan = selection.items;
  }

  const recipeById = new Map(available.map((r) => [r.id, r]));
  const tasks: FarmWorkshopRecipe[] = [];
  let summary = '';
  for (const item of plan) {
    const recipe = recipeById.get(item.recipeId)!;
    for (let i = 0; i < item.count; i++) tasks.push(recipe);
    if (summary) summary += ' + ';
    summary += `${recipe.name}×${item.count}`;
  }
  if (!tasks.length) return { ok: false, message: '自定义方案至少要安排 1 次加工' };

  // 汇总整套方案原料，先做只读检查给玩家清晰缺口；真正原子性由后面的批量扣减守卫保证。
  const required = new Map<string, number>();
  for (const recipe of tasks) {
    for (const ing of recipe.ingredients) {
      const key = farmWorkshopIngredientSlotKey(ing);
      required.set(key, (required.get(key) || 0) + ing.quantity);
    }
  }
  const ingredientState = await loadWorkshopIngredientState(db, guildId, userId);
  const cropAttributes = ingredientState.cropAttributes;
  for (const [cropKey, quantity] of Array.from(required.entries())) {
    const checked = consumeWorkshopIngredients(ingredientState, [{ cropKey, quantity }]);
    if (!checked.ok) return { ok: false, message: `原料不足，整单未派出：${checked.message}` };
  }

  if (selection.continuous) {
    const writes: D1PreparedStatement[] = [];
    // 1) 会话：同一玩家同时只能有一个active会话。
    writes.push(db.prepare(`INSERT INTO farm_workshop_continuous_sessions (guild_id, user_id, station_key, status, created_at, updated_at)
      SELECT ?, ?, ?, 'active', datetime('now'), datetime('now')
      WHERE NOT EXISTS (SELECT 1 FROM farm_workshop_continuous_sessions WHERE guild_id = ? AND user_id = ? AND status = 'active')
        AND EXISTS (SELECT 1 FROM farm_workshop_feature_unlocks WHERE guild_id = ? AND user_id = ? AND feature_key = ?)
        AND EXISTS (SELECT 1 FROM farm_workshop_unlocks WHERE guild_id = ? AND user_id = ? AND station_key = ?)`)
      .bind(guildId, userId, stationKey, guildId, userId, guildId, userId, FARM_WORKSHOP_BATCH_BREW_FEATURE_KEY, guildId, userId, stationKey));
    // 2) 每名被分配的空闲雇工一条固定配方链。
    for (let i = 0; i < tasks.length; i++) {
      writes.push(db.prepare(`INSERT INTO farm_workshop_continuous_chains (session_id, guild_id, user_id, slot_no, recipe_id, status, created_at, updated_at)
        SELECT s.id, ?, ?, ?, ?, 'active', datetime('now'), datetime('now') FROM farm_workshop_continuous_sessions s
        WHERE s.guild_id = ? AND s.user_id = ? AND s.status = 'active'`).bind(guildId, userId, i + 1, tasks[i].id, guildId, userId));
    }
    // 3) 首批任务本身也按×3耗时，并归属各自持续链。
    const insertSql = `INSERT INTO farm_workshop_jobs
      (guild_id, user_id, station_key, recipe_id, result_product_key, result_quantity, inputs_json, duration_minutes, started_at, finish_at, status, created_at, updated_at, continuous_chain_id)
      SELECT ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, 'running', datetime('now'), datetime('now'),
        (SELECT c.id FROM farm_workshop_continuous_chains c JOIN farm_workshop_continuous_sessions s ON s.id = c.session_id
          WHERE c.guild_id = ? AND c.user_id = ? AND s.status = 'active' AND c.slot_no = ?)
      WHERE (SELECT COUNT(*) FROM farm_workshop_jobs WHERE guild_id = ? AND user_id = ? AND status = 'running' AND finish_at > ?) <
        COALESCE((SELECT worker_count FROM farm_workshop_players WHERE guild_id = ? AND user_id = ?), (SELECT worker_default FROM farm_workshop_settings WHERE guild_id = ?))
      AND EXISTS (SELECT 1 FROM farm_workshop_continuous_sessions WHERE guild_id = ? AND user_id = ? AND status = 'active')`;
    for (let i = 0; i < tasks.length; i++) {
      const recipe = tasks[i];
      const outcome = resolveFarmWorkshopOutcome([recipe], recipe.ingredients, rng(), cropAttributes);
      const normalMs = Math.max(1, Math.round(recipe.durationMinutes * 60_000));
      const durationMs = normalMs * FARM_WORKSHOP_CONTINUOUS_DURATION_MULTIPLIER;
      writes.push(db.prepare(insertSql).bind(
        guildId, userId, stationKey, recipe.id, outcome.productKey, JSON.stringify(recipe.ingredients), durationMs / 60_000, now, now + durationMs,
        guildId, userId, i + 1,
        guildId, userId, now, guildId, userId, guildId, guildId, userId,
      ));
    }
    for (let i = 0; i < tasks.length; i++) {
      writes.push(db.prepare(`UPDATE farm_workshop_continuous_chains
        SET current_job_id = (SELECT MAX(j.id) FROM farm_workshop_jobs j WHERE j.continuous_chain_id = farm_workshop_continuous_chains.id), updated_at = datetime('now')
        WHERE guild_id = ? AND user_id = ? AND slot_no = ?
          AND session_id = (SELECT id FROM farm_workshop_continuous_sessions WHERE guild_id = ? AND user_id = ? AND status = 'active')`)
        .bind(guildId, userId, i + 1, guildId, userId));
    }
    for (const stmt of workshopIngredientDeductStatements(db, guildId, userId, ingredientState)) writes.push(stmt);
    try {
      const results = await commitRequired(db, writes);
      if (!results) return { ok: false, message: `开启${continuousLabel}失败：雇工、功能状态、会话或原料库存已变化，整单未执行` };
      const jobIds = results.slice(1 + tasks.length, 1 + 2 * tasks.length).map((r) => Number((r?.meta as any)?.last_row_id || 0)).filter((id) => id > 0);
      return { ok: true, message: `已开启${continuousLabel}并派出 ${tasks.length} 名雇工：${summary}。每个雇工固定循环自己的配方，首批及后续每任务均为原耗时×${FARM_WORKSHOP_CONTINUOUS_DURATION_MULTIPLIER}；每次新任务开始时才检查并扣原料，不足时该雇工链停止；停止后当前任务做完不再续做。`, jobIds, count: tasks.length };
    } catch (e) {
      console.error('[farm-workshop] continuous brew start error', e);
    return { ok: false, message: `开启${continuousLabel}失败，整单未执行，请稍后重试` };
    }
  }

  const writes: D1PreparedStatement[] = [];
  for (const recipe of tasks) {
    const outcome = resolveFarmWorkshopOutcome([recipe], recipe.ingredients, rng(), cropAttributes);
    const durationMs = Math.max(1, Math.round(recipe.durationMinutes * 60_000));
    const finishAt = now + durationMs;
    const inputsJson = JSON.stringify(recipe.ingredients);
    const insertSql = `INSERT INTO farm_workshop_jobs
      (guild_id, user_id, station_key, recipe_id, result_product_key, result_quantity, inputs_json, duration_minutes, started_at, finish_at, status, created_at, updated_at)
      SELECT ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, 'running', datetime('now'), datetime('now')
      WHERE (SELECT COUNT(*) FROM farm_workshop_jobs WHERE guild_id = ? AND user_id = ? AND status = 'running' AND finish_at > ?) <
        COALESCE((SELECT worker_count FROM farm_workshop_players WHERE guild_id = ? AND user_id = ?), (SELECT worker_default FROM farm_workshop_settings WHERE guild_id = ?))
      AND EXISTS (SELECT 1 FROM farm_workshop_workstations WHERE guild_id = ? AND station_key = ? AND enabled = 1)
      AND EXISTS (SELECT 1 FROM farm_workshop_unlocks WHERE guild_id = ? AND user_id = ? AND station_key = ?)
      AND EXISTS (SELECT 1 FROM farm_workshop_feature_unlocks WHERE guild_id = ? AND user_id = ? AND feature_key = ?)`;
    writes.push(db.prepare(insertSql).bind(
      guildId, userId, stationKey, outcome.recipeId, outcome.productKey, inputsJson, recipe.durationMinutes, now, finishAt,
      guildId, userId, now, guildId, userId, guildId, guildId, stationKey, guildId, userId, stationKey, guildId, userId, FARM_WORKSHOP_BATCH_BREW_FEATURE_KEY,
    ));
  }
  for (const stmt of workshopIngredientDeductStatements(db, guildId, userId, ingredientState)) writes.push(stmt);
  try {
    const results = await commitRequired(db, writes);
    if (!results) return { ok: false, message: '派出失败：雇工、功能状态或原料库存已变化，整单未执行，请刷新后重试' };
    const jobIds = results.slice(0, tasks.length).map((r) => Number((r?.meta as any)?.last_row_id || 0)).filter((id) => id > 0);
    return { ok: true, message: `${featureLabel}已派出 ${tasks.length} 名雇工：${summary}。各任务按各自配方独立耗时，可分别领取或取消。`, jobIds, count: tasks.length };
  } catch (e) {
    console.error('[farm-workshop] batch brew start error', e);
    return { ok: false, message: `${featureLabel}失败，整单未执行，请稍后重试` };
  }
}
