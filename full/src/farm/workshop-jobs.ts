import { commitRequired, commitSettlement, requireChange } from '../settlement';
import { getFarmCropRegistryByName } from './crop-registry';
import { listFarmCrops } from './crops';
import { FARM_WORKSHOP_UNKNOWN_FOOD_KEY, getFarmWorkshopProductDef, cropNameOfKey, normalizeFarmWorkshopInputs, resolveFarmWorkshopOutcome } from './workshop-recipes';
import { num, ensureFarmWorkshopDefaults, getFarmWorkshopSettings, listFarmWorkshopStations, listFarmWorkshopRecipes, getFarmWorkshopWorkerCount } from './workshop-repository';

async function cropIdMap(db: D1Database, guildId: string): Promise<Map<string, number>> {
  const crops = await listFarmCrops(db, guildId);
  const m = new Map<string, number>();
  for (const c of crops) {
    const key = getFarmCropRegistryByName(c.name)?.key || '';
    if (key) m.set(key, Number(c.id));
  }
  return m;
}

export async function startFarmWorkshopJob(
  db: D1Database, guildId: string, userId: string, stationKeyRaw: unknown, inputsRaw: unknown,
  opts: { now?: number; random?: number } = {},
): Promise<{ ok: boolean; message: string; jobId?: number }> {
  await ensureFarmWorkshopDefaults(db, guildId);
  const stationKey = String(stationKeyRaw || '').trim();
  const station = (await listFarmWorkshopStations(db, guildId)).find((s) => s.stationKey === stationKey && s.enabled);
  if (!station) return { ok: false, message: '未知的工作站' };
  const unlocked = await db.prepare('SELECT 1 AS x FROM farm_workshop_unlocks WHERE guild_id = ? AND user_id = ? AND station_key = ?').bind(guildId, userId, stationKey).first();
  if (!unlocked) return { ok: false, message: '工作站尚未解锁' };
  const norm = normalizeFarmWorkshopInputs(inputsRaw);
  if (!norm.ok) return { ok: false, message: norm.error };
  const now = opts.now ?? Date.now();
  const settings = await getFarmWorkshopSettings(db, guildId);
  const workerCount = await getFarmWorkshopWorkerCount(db, guildId, userId, settings.workerDefault);
  const activeRes = await db.prepare("SELECT COUNT(*) AS n FROM farm_workshop_jobs WHERE guild_id = ? AND user_id = ? AND status = 'running' AND finish_at > ?").bind(guildId, userId, now).first<{ n?: number }>();
  if (num(activeRes?.n) >= workerCount) return { ok: false, message: '没有空闲的雇工，请等待当前加工完成' };
  const idByKey = await cropIdMap(db, guildId);
  const invRes = await db.prepare('SELECT crop_id, quantity FROM farm_inventory WHERE guild_id = ? AND user_id = ?').bind(guildId, userId).all<{ crop_id?: number; quantity?: number }>();
  const have = new Map((invRes.results ?? []).map((r) => [Number(r.crop_id), Number(r.quantity) || 0]));
  for (const inp of norm.inputs) {
    const cid = idByKey.get(inp.cropKey);
    if (cid == null) return { ok: false, message: `找不到作物配置：${cropNameOfKey(inp.cropKey)}` };
    if ((have.get(cid) || 0) < inp.quantity) return { ok: false, message: `作物果实不足：${cropNameOfKey(inp.cropKey)}果实还差 ${inp.quantity - (have.get(cid) || 0)} 个` };
  }
  const recipes = (await listFarmWorkshopRecipes(db, guildId)).filter((r) => r.enabled && r.stationKey === stationKey);
  const outcome = resolveFarmWorkshopOutcome(recipes, norm.inputs, opts.random ?? Math.random());
  const candidate = outcome.candidateRecipeId != null ? recipes.find((r) => r.id === outcome.candidateRecipeId) : null;
  const durationMinutes = candidate ? candidate.durationMinutes : settings.unknownFoodDurationMinutes;
  const durationMs = Math.max(1, Math.round(durationMinutes * 60_000));
  const finishAt = now + durationMs;
  const inputsJson = JSON.stringify(norm.inputs);
  let insertSql = `INSERT INTO farm_workshop_jobs
    (guild_id, user_id, station_key, recipe_id, result_product_key, result_quantity, inputs_json, duration_minutes, started_at, finish_at, status, created_at, updated_at)
    SELECT ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, 'running', datetime('now'), datetime('now')
    WHERE (SELECT COUNT(*) FROM farm_workshop_jobs WHERE guild_id = ? AND user_id = ? AND status = 'running' AND finish_at > ?) <
      COALESCE((SELECT worker_count FROM farm_workshop_players WHERE guild_id=? AND user_id=?),
               (SELECT worker_default FROM farm_workshop_settings WHERE guild_id=?))
    AND EXISTS (SELECT 1 FROM farm_workshop_workstations WHERE guild_id=? AND station_key=? AND enabled=1)`;
  const binds: any[] = [guildId, userId, stationKey, outcome.recipeId, outcome.productKey, inputsJson, durationMinutes, now, finishAt, guildId, userId, now, guildId, userId, guildId, guildId, stationKey];
  for (const inp of norm.inputs) {
    insertSql += ' AND COALESCE((SELECT fi.quantity FROM farm_inventory fi WHERE fi.guild_id = ? AND fi.user_id = ? AND fi.crop_id = ?), 0) >= ?';
    binds.push(guildId, userId, idByKey.get(inp.cropKey), inp.quantity);
  }
  const stmts: D1PreparedStatement[] = [db.prepare(insertSql).bind(...binds)];
  for (const inp of norm.inputs) {
    stmts.push(db.prepare('UPDATE farm_inventory SET quantity = quantity - ?, updated_at = datetime(\'now\') WHERE guild_id = ? AND user_id = ? AND crop_id = ? AND quantity >= ?')
      .bind(inp.quantity, guildId, userId, idByKey.get(inp.cropKey), inp.quantity));
  }
  const results = await commitRequired(db, stmts);
  if (!results) return { ok: false, message: '工作站、雇工或果实库存已变化，请刷新后重试' };
  const jobId = Number((results[0]?.meta as any)?.last_row_id || 0) || undefined;
  const durationText = durationMs < 60_000 ? `${Math.max(1, Math.round(durationMs / 1000))} 秒` : `${Math.round(durationMinutes * 100) / 100} 分钟`;
  return { ok: true, message: `已开始加工，${durationText}后可以领取`, jobId };
}

export async function claimFarmWorkshopJob(db: D1Database, guildId: string, userId: string, jobId: number, nowMs?: number): Promise<{ ok: boolean; message: string }> {
  const now = nowMs ?? Date.now();
  const job = await db.prepare('SELECT id, status, finish_at, recipe_id, result_product_key, result_quantity FROM farm_workshop_jobs WHERE id = ? AND guild_id = ? AND user_id = ?').bind(jobId, guildId, userId).first<any>();
  if (!job) return { ok: false, message: '加工任务不存在' };
  if (job.status !== 'running') return { ok: false, message: '该加工任务已经结束' };
  if (Number(job.finish_at) > now) return { ok: false, message: `还没到领取时间（剩余 ${Math.ceil((Number(job.finish_at) - now) / 1000)} 秒）` };
  const requiredEffect = getFarmWorkshopProductDef(String(job.result_product_key || ''))?.propEffectType || null;
  const prop = requiredEffect ? await db.prepare(`SELECT id FROM props WHERE guild_id = ?
    AND effect_type = ? AND enabled = 1 ORDER BY id LIMIT 1`).bind(guildId, requiredEffect).first<{ id: number }>() : null;
  if (requiredEffect && !prop) return { ok: false, message: '产物对应的道具尚未启用，任务已保留，请联系管理员后再领取' };
  const statements = [
    db.prepare(`UPDATE farm_workshop_jobs SET status = 'claimed', updated_at = datetime('now')
      WHERE id = ? AND guild_id = ? AND user_id = ? AND status = 'running' AND finish_at <= ?
      AND result_product_key = ? AND result_quantity > 0
      AND (? IS NULL OR EXISTS (SELECT 1 FROM props WHERE guild_id = ? AND id = ? AND enabled = 1 AND effect_type = ?))`)
      .bind(jobId, guildId, userId, now, job.result_product_key, prop?.id ?? null, guildId, prop?.id ?? null, requiredEffect || ''),
    prop ? db.prepare(`INSERT INTO prop_inventory (guild_id,user_id,prop_id,quantity,updated_at)
      SELECT guild_id,user_id,?,result_quantity,datetime('now') FROM farm_workshop_jobs WHERE id=?
      ON CONFLICT(guild_id,user_id,prop_id) DO UPDATE SET quantity=prop_inventory.quantity+excluded.quantity, updated_at=datetime('now')`)
      .bind(prop.id, jobId) :
      db.prepare(`INSERT INTO farm_workshop_inventory (guild_id, user_id, product_key, quantity, updated_at)
      SELECT guild_id, user_id, result_product_key, result_quantity, datetime('now') FROM farm_workshop_jobs
      WHERE id = ? AND status = 'claimed'
      ON CONFLICT(guild_id, user_id, product_key) DO UPDATE SET quantity = farm_workshop_inventory.quantity + excluded.quantity, updated_at = datetime('now')`).bind(jobId),
  ];
  if (job.recipe_id != null) statements.push(db.prepare(`INSERT OR IGNORE INTO farm_workshop_discoveries
    (guild_id,user_id,recipe_id,discovered_at) SELECT ?,?,?,datetime('now')`).bind(guildId, userId, job.recipe_id));
  const results = await commitSettlement(db, [statements[0], requireChange(db), statements[1], requireChange(db), ...statements.slice(2)]);
  if (!results) return { ok: false, message: '领取失败：该任务已被领取或还没到时间' };
  const def = getFarmWorkshopProductDef(String(job.result_product_key || ''));
  return { ok: true, message: `已领取${prop ? '至道具背包' : ''}：${def?.name || '产物'} ×${Number(job.result_quantity) || 1}` };
}

export async function cancelFarmWorkshopJob(db: D1Database, guildId: string, userId: string, jobId: number, nowMs?: number): Promise<{ ok: boolean; message: string }> {
  const now = nowMs ?? Date.now();
  const job = await db.prepare('SELECT id, status, finish_at FROM farm_workshop_jobs WHERE id = ? AND guild_id = ? AND user_id = ?').bind(jobId, guildId, userId).first<any>();
  if (!job) return { ok: false, message: '加工任务不存在' };
  if (job.status !== 'running') return { ok: false, message: '该加工任务已经结束' };
  if (Number(job.finish_at) <= now) return { ok: false, message: '加工已完成，不能取消，请领取产物' };
  const res = await db.prepare("UPDATE farm_workshop_jobs SET status = 'cancelled', updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND user_id = ? AND status = 'running' AND finish_at > ?").bind(jobId, guildId, userId, now).run();
  if (Number((res.meta as any)?.changes || 0) < 1) return { ok: false, message: '取消失败，请刷新后重试' };
  return { ok: true, message: '已取消加工，本次投入的原料不退还，雇工已空闲' };
}
