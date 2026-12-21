/** 一键酿酒·持续酿酒：每个雇工固定循环自己被分配的配方，每任务耗时×3；离线懒结算/定时补算，每任务开始时才扣原料。 */
import { commitRequired } from '../settlement';
import { FARM_WORKSHOP_DEFAULT_STATION_KEY, resolveFarmWorkshopOutcome, type FarmWorkshopRecipe } from './workshop-recipes';
import { ensureFarmWorkshopDefaults, getFarmWorkshopSettings, listFarmWorkshopRecipes, getFarmWorkshopWorkerCount, num } from './workshop-repository';
import { consumeWorkshopIngredients, loadWorkshopIngredientState, workshopIngredientDeductStatements } from './workshop-ingredients';

export const FARM_WORKSHOP_CONTINUOUS_DURATION_MULTIPLIER = 3;
const MAX_CONTINUOUS_TASKS_PER_SETTLE = 100;

type ChainState = {
  id: number;
  recipeId: number;
  currentJobId: number | null;
  nextStart: number | null;
  generated: number;
};
type GeneratedTask = {
  chainId: number;
  recipe: FarmWorkshopRecipe;
  productKey: string;
  startedAt: number;
  finishAt: number;
  durationMinutes: number;
};

/**
 * 把某玩家当前活跃持续酿酒会话推进到 now：
 * 每个链当前任务 finish_at <= now 时，以该 finish_at 为下一个任务 started_at（离线也按时间补算），耗时×3；
 * 每个新任务真正开始前才检查/扣该配方原料，不足则该链永久 exhausted（之后补货不自动复活）；
 * 每批最多生成100个任务，更多到期循环留待下次/定时继续。全部写入一个原子 batch，失败全部回滚。
 */
export async function settleFarmWorkshopContinuousBrewing(
  db: D1Database, guildId: string, userId: string, now: number = Date.now(),
  opts: { rng?: () => number; maxTasks?: number } = {},
): Promise<{ processed: number; exhausted: number; hasMore: boolean }> {
  const rng = opts.rng ?? Math.random;
  const maxTasks = Math.max(1, Math.min(MAX_CONTINUOUS_TASKS_PER_SETTLE, Math.trunc(opts.maxTasks ?? MAX_CONTINUOUS_TASKS_PER_SETTLE)));
  const sessions = (await db.prepare("SELECT id, station_key FROM farm_workshop_continuous_sessions WHERE guild_id = ? AND user_id = ? AND status = 'active' ORDER BY id")
    .bind(guildId, userId).all<{ id: number; station_key: string }>()).results ?? [];
  let processed = 0, exhaustedTotal = 0;
  let hasMore = false;
  for (const session of sessions) {
    const result = await settleOneSession(db, guildId, userId, Number(session.id), String(session.station_key || FARM_WORKSHOP_DEFAULT_STATION_KEY), now, rng, maxTasks);
    processed += result.processed;
    exhaustedTotal += result.exhausted;
    if (result.hasMore) hasMore = true;
  }
  return { processed, exhausted: exhaustedTotal, hasMore };
}

async function settleOneSession(
  db: D1Database, guildId: string, userId: string, sessionId: number, stationKey: string,
  now: number, rng: () => number, maxTasks: number,
): Promise<{ processed: number; exhausted: number; hasMore: boolean }> {
  const chainRows = (await db.prepare("SELECT id, recipe_id, current_job_id FROM farm_workshop_continuous_chains WHERE session_id = ? AND status = 'active' ORDER BY id")
    .bind(sessionId).all<{ id: number; recipe_id: number; current_job_id: number | null }>()).results ?? [];
  if (!chainRows.length) {
    await db.prepare("UPDATE farm_workshop_continuous_sessions SET status = 'exhausted', stopped_at = COALESCE(stopped_at, datetime('now')), updated_at = datetime('now') WHERE id = ? AND status = 'active'").bind(sessionId).run();
    return { processed: 0, exhausted: 0, hasMore: false };
  }
  const recipes = await listFarmWorkshopRecipes(db, guildId);
  const recipeById = new Map(recipes.filter((r) => r.enabled && r.stationKey === stationKey).map((r) => [r.id, r]));
  const ingredientState = await loadWorkshopIngredientState(db, guildId, userId);
  const cropAttributes = ingredientState.cropAttributes;
  const chains: ChainState[] = [];
  for (const row of chainRows) {
    let nextStart: number | null = null;
    if (row.current_job_id == null) nextStart = now;
    else {
      const job = await db.prepare('SELECT status, finish_at FROM farm_workshop_jobs WHERE id = ?').bind(Number(row.current_job_id)).first<{ status?: string; finish_at?: number }>();
      if (!job || job.status === 'cancelled' || job.status === 'claimed') nextStart = now;
      else if (job.status === 'running' && Number(job.finish_at) <= now) nextStart = Number(job.finish_at);
    }
    chains.push({ id: Number(row.id), recipeId: Number(row.recipe_id), currentJobId: row.current_job_id == null ? null : Number(row.current_job_id), nextStart, generated: 0 });
  }
  const tasks: GeneratedTask[] = [];
  const exhaustedIds = new Set<number>();
  while (tasks.length < maxTasks) {
    let picked: ChainState | null = null;
    for (const c of chains) {
      if (exhaustedIds.has(c.id) || c.nextStart == null || c.nextStart > now) continue;
      if (!picked || c.nextStart < picked.nextStart! || (c.nextStart === picked.nextStart && c.id < picked.id)) picked = c;
    }
    if (!picked) break;
    const recipe = recipeById.get(picked.recipeId);
    if (!recipe || !recipe.ingredients.length) { exhaustedIds.add(picked.id); picked.nextStart = null; continue; }
    const consumed = consumeWorkshopIngredients(ingredientState, recipe.ingredients);
    if (!consumed.ok) { exhaustedIds.add(picked.id); picked.nextStart = null; continue; }
    const outcome = resolveFarmWorkshopOutcome([recipe], recipe.ingredients, rng(), cropAttributes);
    const normalMs = Math.max(1, Math.round(recipe.durationMinutes * 60_000));
    const durationMs = normalMs * 3;
    const startedAt = picked.nextStart!;
    const finishAt = startedAt + durationMs;
    tasks.push({ chainId: picked.id, recipe, productKey: outcome.productKey, startedAt, finishAt, durationMinutes: durationMs / 60_000 });
    picked.generated++;
    picked.nextStart = finishAt <= now ? finishAt : null;
  }
  let hasMore = false;
  for (const c of chains) {
    if (!exhaustedIds.has(c.id) && c.nextStart != null && c.nextStart <= now) hasMore = true;
  }
  if (!tasks.length && !exhaustedIds.size) return { processed: 0, exhausted: 0, hasMore };

  const writes: D1PreparedStatement[] = [];
  const insertSql = `INSERT INTO farm_workshop_jobs
    (guild_id, user_id, station_key, recipe_id, result_product_key, result_quantity, inputs_json, duration_minutes, started_at, finish_at, status, created_at, updated_at, continuous_chain_id)
    SELECT ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, 'running', datetime('now'), datetime('now'), ?
    WHERE (SELECT COUNT(*) FROM farm_workshop_jobs WHERE guild_id = ? AND user_id = ? AND status = 'running' AND finish_at > ?) <
      COALESCE((SELECT worker_count FROM farm_workshop_players WHERE guild_id = ? AND user_id = ?), (SELECT worker_default FROM farm_workshop_settings WHERE guild_id = ?))
    AND EXISTS (SELECT 1 FROM farm_workshop_continuous_sessions WHERE id = ? AND status = 'active')
    AND EXISTS (SELECT 1 FROM farm_workshop_continuous_chains WHERE id = ? AND status = 'active')
    AND EXISTS (SELECT 1 FROM farm_workshop_workstations WHERE guild_id = ? AND station_key = ? AND enabled = 1)`;
  for (const task of tasks) {
    writes.push(db.prepare(insertSql).bind(
      guildId, userId, stationKey, task.recipe.id, task.productKey, JSON.stringify(task.recipe.ingredients), task.durationMinutes, task.startedAt, task.finishAt, task.chainId,
      guildId, userId, task.startedAt, guildId, userId, guildId, sessionId, task.chainId, guildId, stationKey,
    ));
  }
  for (const id of Array.from(exhaustedIds)) {
    writes.push(db.prepare("UPDATE farm_workshop_continuous_chains SET status = 'exhausted', updated_at = datetime('now') WHERE id = ? AND status = 'active'").bind(id));
  }
  const generatedChains = new Set(tasks.map((t) => t.chainId));
  for (const c of chains) {
    if (!generatedChains.has(c.id) || exhaustedIds.has(c.id)) continue;
    writes.push(db.prepare(`UPDATE farm_workshop_continuous_chains
      SET current_job_id = COALESCE((SELECT MAX(j.id) FROM farm_workshop_jobs j WHERE j.continuous_chain_id = farm_workshop_continuous_chains.id), current_job_id), updated_at = datetime('now')
      WHERE id = ? AND status = 'active'`).bind(c.id));
  }
  for (const stmt of workshopIngredientDeductStatements(db, guildId, userId, ingredientState)) writes.push(stmt);
  try {
    const results = await commitRequired(db, writes);
    if (!results) {
      console.warn('[farm-workshop] continuous settle conflict/rollback', { sessionId, tasks: tasks.length });
      return { processed: 0, exhausted: 0, hasMore };
    }
  } catch (e) {
    console.error('[farm-workshop] continuous settle error', e);
    return { processed: 0, exhausted: 0, hasMore };
  }
  const activeLeft = chains.length - exhaustedIds.size;
  if (activeLeft <= 0) {
    await db.prepare("UPDATE farm_workshop_continuous_sessions SET status = 'exhausted', stopped_at = COALESCE(stopped_at, datetime('now')), updated_at = datetime('now') WHERE id = ? AND status = 'active'").bind(sessionId).run();
  }
  return { processed: tasks.length, exhausted: exhaustedIds.size, hasMore };
}

/** 全局停止当前玩家的持续酿酒：不再续做，已开始任务仍按3倍耗时完成；每任务开始才扣料，所以无预留原料需退款。 */
export async function stopFarmWorkshopContinuousBrewing(db: D1Database, guildId: string, userId: string): Promise<{ ok: boolean; message: string }> {
  await ensureFarmWorkshopDefaults(db, guildId);
  const row = await db.prepare("UPDATE farm_workshop_continuous_sessions SET status = 'stopped', stopped_at = datetime('now'), updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND status = 'active' RETURNING id")
    .bind(guildId, userId).first<{ id?: number }>();
  if (!row?.id) return { ok: false, message: '当前没有正在运行的持续酿酒会话' };
  await db.prepare("UPDATE farm_workshop_continuous_chains SET status = 'stopped', updated_at = datetime('now') WHERE session_id = ? AND status = 'active'").bind(Number(row.id)).run();
  return { ok: true, message: '已停止持续酿酒：当前已经开始的持续任务仍按3倍耗时正常完成、可照常领取或取消；不会再自动续做，未开始的任务不扣原料。' };
}

/** 定时任务入口：补算所有活跃持续酿酒会话（正式cron每5分钟；acy无cron仍会在打开/操作作坊时懒结算）。 */
export async function processDueFarmWorkshopContinuous(env: { DB: D1Database }, now: number = Date.now()): Promise<number> {
  const rows = (await env.DB.prepare("SELECT DISTINCT guild_id, user_id FROM farm_workshop_continuous_sessions WHERE status = 'active'").all<{ guild_id?: string; user_id?: string }>()).results ?? [];
  let acted = 0;
  for (const r of rows) {
    if (!r.guild_id || !r.user_id) continue;
    try {
      const res = await settleFarmWorkshopContinuousBrewing(env.DB, String(r.guild_id), String(r.user_id), now);
      acted += res.processed;
    } catch (e) {
      console.error('[farm-workshop] scheduled continuous settle error', r.guild_id, r.user_id, e);
    }
  }
  return acted;
}
