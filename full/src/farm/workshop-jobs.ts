import { commitRequired, commitSettlement, requireChange } from '../settlement';
import { getFarmCropRegistryByName } from './crop-registry';
import { getFarmOrnamentalStem } from './ornamental';
import { listFarmCrops, parseFarmCropAttributes } from './crops';
import { FARM_WORKSHOP_UNKNOWN_FOOD_KEY, getFarmWorkshopProductDef, cropNameOfKey, normalizeFarmWorkshopInputs, resolveFarmWorkshopOutcome, isFarmWorkshopMaterialProductKey, restrictedFarmFoodInputKeyToIngredientKey } from './workshop-recipes';
import { num, ensureFarmWorkshopDefaults, getFarmWorkshopSettings, listFarmWorkshopStations, listFarmWorkshopRecipes, getFarmWorkshopWorkerCount } from './workshop-repository';
import { settleFarmWorkshopContinuousBrewing } from './workshop-continuous';
import { isFarmFoodInputKey, parseFarmFoodInputKey, FARM_RICE_BALL_FOOD_ITEM_ID } from './food';
import { getFarmEdibleFoodDefByName, rollFarmFoodQuality } from './food-effects';

async function cropIdMap(db: D1Database, guildId: string): Promise<Map<string, number>> {
  const crops = await listFarmCrops(db, guildId);
  const m = new Map<string, number>();
  for (const c of crops) {
    const key = getFarmCropRegistryByName(c.name)?.key || getFarmOrnamentalStem(c);
    if (key) m.set(key, Number(c.id));
  }
  return m;
}

async function cropAttributeMap(db: D1Database, guildId: string): Promise<Record<string, string[]>> {
  const crops = await listFarmCrops(db, guildId);
  const out: Record<string, string[]> = {};
  for (const crop of crops) {
    const key = getFarmCropRegistryByName(crop.name)?.key || getFarmOrnamentalStem(crop);
    if (key) out[key] = parseFarmCropAttributes(crop.attributes);
  }
  return out;
}

export async function startFarmWorkshopJob(
  db: D1Database, guildId: string, userId: string, stationKeyRaw: unknown, inputsRaw: unknown,
  opts: { now?: number; random?: number } = {},
): Promise<{ ok: boolean; message: string; jobId?: number }> {
  await ensureFarmWorkshopDefaults(db, guildId);
  const now = opts.now ?? Date.now();
  await settleFarmWorkshopContinuousBrewing(db, guildId, userId, now, opts.random !== undefined ? { rng: () => opts.random! } : {}).catch((e) => console.error('[farm-workshop] settle before start error', e));
  const stationKey = String(stationKeyRaw || '').trim();
  const station = (await listFarmWorkshopStations(db, guildId)).find((s) => s.stationKey === stationKey && s.enabled);
  if (!station) return { ok: false, message: '未知的工作站' };
  const unlocked = await db.prepare('SELECT 1 AS x FROM farm_workshop_unlocks WHERE guild_id = ? AND user_id = ? AND station_key = ?').bind(guildId, userId, stationKey).first();
  if (!unlocked) return { ok: false, message: '工作站尚未解锁' };
  const norm = normalizeFarmWorkshopInputs(inputsRaw);
  if (!norm.ok) return { ok: false, message: norm.error };
  const settings = await getFarmWorkshopSettings(db, guildId);
  const workerCount = await getFarmWorkshopWorkerCount(db, guildId, userId, settings.workerDefault);
  const activeRes = await db.prepare("SELECT COUNT(*) AS n FROM farm_workshop_jobs WHERE guild_id = ? AND user_id = ? AND status = 'running' AND finish_at > ?").bind(guildId, userId, now).first<{ n?: number }>();
  if (num(activeRes?.n) >= workerCount) return { ok: false, message: '没有空闲的雇工，请等待当前加工完成' };
  const idByKey = await cropIdMap(db, guildId);
  const cropAttributes = await cropAttributeMap(db, guildId);
  const invRes = await db.prepare('SELECT crop_id, quantity FROM farm_inventory WHERE guild_id = ? AND user_id = ?').bind(guildId, userId).all<{ crop_id?: number; quantity?: number }>();
  const have = new Map((invRes.results ?? []).map((r) => [Number(r.crop_id), Number(r.quantity) || 0]));
  const foodRes = await db.prepare('SELECT item_id, SUM(quantity) AS quantity FROM farm_food_inventory WHERE guild_id = ? AND user_id = ? GROUP BY item_id').bind(guildId, userId).all<{ item_id?: number; quantity?: number }>();
  const foodHave = new Map((foodRes.results ?? []).map((r) => [Number(r.item_id), Number(r.quantity) || 0]));
  const matRes = await db.prepare('SELECT product_key, quantity FROM farm_workshop_inventory WHERE guild_id = ? AND user_id = ?').bind(guildId, userId).all<{ product_key?: string; quantity?: number }>();
  const matHave = new Map((matRes.results ?? []).map((r) => [String(r.product_key || ''), Number(r.quantity) || 0]));
  for (const inp of norm.inputs) {
    if (isFarmWorkshopMaterialProductKey(inp.cropKey) || restrictedFarmFoodInputKeyToIngredientKey(inp.cropKey) === 'rice_ball') {
      const own = (matHave.get('rice_ball') || 0) + (foodHave.get(FARM_RICE_BALL_FOOD_ITEM_ID) || 0);
      if (own < inp.quantity) return { ok: false, message: `库存材料不足：稻叶白饭团还差 ${inp.quantity - own} 个` };
      continue;
    }
    if (isFarmFoodInputKey(inp.cropKey)) {
      const fid = parseFarmFoodInputKey(inp.cropKey) || 0;
      if ((foodHave.get(fid) || 0) < inp.quantity) return { ok: false, message: `食材不足：还差 ${inp.quantity - (foodHave.get(fid) || 0)} 个` };
      continue;
    }
    const cid = idByKey.get(inp.cropKey);
    if (cid == null) return { ok: false, message: `找不到作物配置：${cropNameOfKey(inp.cropKey)}` };
    if ((have.get(cid) || 0) < inp.quantity) return { ok: false, message: `作物果实不足：${cropNameOfKey(inp.cropKey)}果实还差 ${inp.quantity - (have.get(cid) || 0)} 个` };
  }
  const recipes = (await listFarmWorkshopRecipes(db, guildId)).filter((r) => r.enabled && r.stationKey === stationKey);
  const outcome = resolveFarmWorkshopOutcome(recipes, norm.inputs, opts.random ?? Math.random(), cropAttributes);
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
    const fid = parseFarmFoodInputKey(inp.cropKey);
    if (isFarmWorkshopMaterialProductKey(inp.cropKey) || restrictedFarmFoodInputKeyToIngredientKey(inp.cropKey) === 'rice_ball') {
      insertSql += ' AND (COALESCE((SELECT mw.quantity FROM farm_workshop_inventory mw WHERE mw.guild_id = ? AND mw.user_id = ? AND mw.product_key = ?), 0) + COALESCE((SELECT mf.quantity FROM farm_food_inventory mf WHERE mf.guild_id = ? AND mf.user_id = ? AND mf.item_id = ?), 0)) >= ?';
      binds.push(guildId, userId, 'rice_ball', guildId, userId, FARM_RICE_BALL_FOOD_ITEM_ID, inp.quantity);
    } else if (fid != null) {
      insertSql += ' AND COALESCE((SELECT ff.quantity FROM farm_food_inventory ff WHERE ff.guild_id = ? AND ff.user_id = ? AND ff.item_id = ?), 0) >= ?';
      binds.push(guildId, userId, fid, inp.quantity);
    } else {
      insertSql += ' AND COALESCE((SELECT fi.quantity FROM farm_inventory fi WHERE fi.guild_id = ? AND fi.user_id = ? AND fi.crop_id = ?), 0) >= ?';
      binds.push(guildId, userId, idByKey.get(inp.cropKey), inp.quantity);
    }
  }
  const stmts: D1PreparedStatement[] = [db.prepare(insertSql).bind(...binds)];
  for (const inp of norm.inputs) {
    const fid = parseFarmFoodInputKey(inp.cropKey);
    if (isFarmWorkshopMaterialProductKey(inp.cropKey) || restrictedFarmFoodInputKeyToIngredientKey(inp.cropKey) === 'rice_ball') {
      const useW = Math.min(inp.quantity, matHave.get('rice_ball') || 0);
      const useF = inp.quantity - useW;
      if (useW > 0) stmts.push(db.prepare('UPDATE farm_workshop_inventory SET quantity = quantity - ?, updated_at = datetime(\'now\') WHERE guild_id = ? AND user_id = ? AND product_key = ? AND quantity >= ?').bind(useW, guildId, userId, 'rice_ball', useW));
      if (useF > 0) stmts.push(db.prepare('UPDATE farm_food_inventory SET quantity = quantity - ?, updated_at = datetime(\'now\') WHERE guild_id = ? AND user_id = ? AND item_id = ? AND quantity >= ?').bind(useF, guildId, userId, FARM_RICE_BALL_FOOD_ITEM_ID, useF));
    } else if (fid != null) {
      stmts.push(db.prepare('UPDATE farm_food_inventory SET quantity = quantity - ?, updated_at = datetime(\'now\') WHERE guild_id = ? AND user_id = ? AND item_id = ? AND quantity >= ?')
        .bind(inp.quantity, guildId, userId, fid, inp.quantity));
    } else {
      stmts.push(db.prepare('UPDATE farm_inventory SET quantity = quantity - ?, updated_at = datetime(\'now\') WHERE guild_id = ? AND user_id = ? AND crop_id = ? AND quantity >= ?')
        .bind(inp.quantity, guildId, userId, idByKey.get(inp.cropKey), inp.quantity));
    }
  }
  const results = await commitRequired(db, stmts);
  if (!results) return { ok: false, message: '工作站、雇工或果实库存已变化，请刷新后重试' };
  const jobId = Number((results[0]?.meta as any)?.last_row_id || 0) || undefined;
  const durationText = durationMs < 60_000 ? `${Math.max(1, Math.round(durationMs / 1000))} 秒` : `${Math.round(durationMinutes * 100) / 100} 分钟`;
  return { ok: true, message: `已开始加工，${durationText}后可以领取`, jobId };
}

export async function claimFarmWorkshopJob(db: D1Database, guildId: string, userId: string, jobId: number, nowMs?: number): Promise<{ ok: boolean; message: string }> {
  const now = nowMs ?? Date.now();
  await settleFarmWorkshopContinuousBrewing(db, guildId, userId, now).catch((e) => console.error('[farm-workshop] settle before claim error', e));
  const job = await db.prepare('SELECT id, status, finish_at, recipe_id, result_product_key, result_quantity FROM farm_workshop_jobs WHERE id = ? AND guild_id = ? AND user_id = ?').bind(jobId, guildId, userId).first<any>();
  if (!job) return { ok: false, message: '加工任务不存在' };
  if (job.status !== 'running') return { ok: false, message: '该加工任务已经结束' };
  if (Number(job.finish_at) > now) return { ok: false, message: `还没到领取时间（剩余 ${Math.ceil((Number(job.finish_at) - now) / 1000)} 秒）` };
  const productDef = getFarmWorkshopProductDef(String(job.result_product_key || ''));
  const requiredEffect = productDef?.propEffectType || null;
  const requiredToolKind = productDef?.toolKind ? String(productDef.toolKind).trim().toUpperCase() : null;
  const requiredFoodName = productDef?.foodEffectType ? String(productDef.name || '').trim() : null;
  const prop = requiredEffect ? await db.prepare(`SELECT id FROM props WHERE guild_id = ?
    AND effect_type = ? AND enabled = 1 ORDER BY id LIMIT 1`).bind(guildId, requiredEffect).first<{ id: number }>() : null;
  if (requiredEffect && !prop) return { ok: false, message: '产物对应的道具尚未启用，任务已保留，请联系管理员后再领取' };
  const tool = requiredToolKind ? await db.prepare(`SELECT id FROM seniority_shop_items WHERE guild_id = ?
    AND shop_key = 'farm' AND item_type = 'FARM_TOOL' AND UPPER(TRIM(tool_kind)) = ? ORDER BY id LIMIT 1`)
    .bind(guildId, requiredToolKind).first<{ id: number }>() : null;
  if (requiredToolKind && !tool) return { ok: false, message: '产物对应的农具尚未配置，任务已保留，请联系管理员后再领取' };
  const foodItem = requiredFoodName ? await db.prepare(`SELECT id FROM seniority_shop_items WHERE guild_id = ?
    AND shop_key = 'farm' AND item_type = 'FARM_FOOD' AND name = ? ORDER BY id LIMIT 1`)
    .bind(guildId, requiredFoodName).first<{ id: number }>() : null;
  if (requiredFoodName && !foodItem) return { ok: false, message: '产物对应的食物尚未配置，任务已保留，请联系管理员后再领取' };
  const foodQuality = foodItem && getFarmEdibleFoodDefByName(productDef?.name || '') ? rollFarmFoodQuality() : null;
  const foodQualityKey = foodItem ? (foodQuality?.key || 'normal') : 'normal';
  const statements = [
    db.prepare(`UPDATE farm_workshop_jobs SET status = 'claimed', updated_at = datetime('now')
      WHERE id = ? AND guild_id = ? AND user_id = ? AND status = 'running' AND finish_at <= ?
      AND result_product_key = ? AND result_quantity > 0
      AND (? IS NULL OR EXISTS (SELECT 1 FROM props WHERE guild_id = ? AND id = ? AND enabled = 1 AND effect_type = ?))
      AND (? IS NULL OR EXISTS (SELECT 1 FROM seniority_shop_items WHERE guild_id = ? AND id = ? AND shop_key = 'farm' AND item_type = 'FARM_TOOL' AND UPPER(TRIM(tool_kind)) = ?))
      AND (? IS NULL OR EXISTS (SELECT 1 FROM seniority_shop_items WHERE guild_id = ? AND id = ? AND shop_key = 'farm' AND item_type = 'FARM_FOOD' AND name = ?))`)
      .bind(jobId, guildId, userId, now, job.result_product_key,
        prop?.id ?? null, guildId, prop?.id ?? null, requiredEffect || '',
        tool?.id ?? null, guildId, tool?.id ?? null, requiredToolKind || '',
        foodItem?.id ?? null, guildId, foodItem?.id ?? null, requiredFoodName || ''),
    prop ? db.prepare(`INSERT INTO prop_inventory (guild_id,user_id,prop_id,quantity,updated_at)
      SELECT guild_id,user_id,?,result_quantity,datetime('now') FROM farm_workshop_jobs WHERE id=?
      ON CONFLICT(guild_id,user_id,prop_id) DO UPDATE SET quantity=prop_inventory.quantity+excluded.quantity, updated_at=datetime('now')`)
      .bind(prop.id, jobId) :
    tool ? db.prepare(`INSERT INTO farm_tool_inventory (guild_id,user_id,item_id,quantity,updated_at)
      SELECT guild_id,user_id,?,result_quantity,datetime('now') FROM farm_workshop_jobs WHERE id=? AND status='claimed'
      ON CONFLICT(guild_id,user_id,item_id) DO UPDATE SET quantity=farm_tool_inventory.quantity+excluded.quantity, updated_at=datetime('now')`)
      .bind(tool.id, jobId) :
    foodItem ? db.prepare(`INSERT INTO farm_food_inventory (guild_id,user_id,item_id,quality,quantity,updated_at)
      SELECT guild_id,user_id,?,?,result_quantity,datetime('now') FROM farm_workshop_jobs WHERE id=? AND status='claimed'
      ON CONFLICT(guild_id,user_id,item_id,quality) DO UPDATE SET quantity=farm_food_inventory.quantity+excluded.quantity, updated_at=datetime('now')`)
      .bind(foodItem.id, foodQualityKey, jobId) :
    db.prepare(`INSERT INTO farm_workshop_inventory (guild_id, user_id, product_key, quantity, updated_at)
      SELECT guild_id, user_id, result_product_key, result_quantity, datetime('now') FROM farm_workshop_jobs
      WHERE id = ? AND status = 'claimed'
      ON CONFLICT(guild_id, user_id, product_key) DO UPDATE SET quantity = farm_workshop_inventory.quantity + excluded.quantity, updated_at = datetime('now')`).bind(jobId),
  ];
  if (job.recipe_id != null) statements.push(db.prepare(`INSERT OR IGNORE INTO farm_workshop_discoveries
    (guild_id,user_id,recipe_id,discovered_at) SELECT ?,?,?,datetime('now')`).bind(guildId, userId, job.recipe_id));
  const results = await commitSettlement(db, [statements[0], requireChange(db), statements[1], requireChange(db), ...statements.slice(2)]);
  if (!results) return { ok: false, message: '领取失败：该任务已被领取或还没到时间' };
  return { ok: true, message: `已领取${prop ? '至道具背包' : tool ? '至农具背包' : foodItem ? '至食物背包' : ''}：${productDef?.name || '产物'}${foodQuality ? `（${foodQuality.name}·${foodQuality.colorName}）` : ''} ×${Number(job.result_quantity) || 1}` };
}

export async function cancelFarmWorkshopJob(db: D1Database, guildId: string, userId: string, jobId: number, nowMs?: number): Promise<{ ok: boolean; message: string }> {
  const now = nowMs ?? Date.now();
  await settleFarmWorkshopContinuousBrewing(db, guildId, userId, now).catch((e) => console.error('[farm-workshop] settle before cancel error', e));
  const job = await db.prepare('SELECT id, status, finish_at FROM farm_workshop_jobs WHERE id = ? AND guild_id = ? AND user_id = ?').bind(jobId, guildId, userId).first<any>();
  if (!job) return { ok: false, message: '加工任务不存在' };
  if (job.status !== 'running') return { ok: false, message: '该加工任务已经结束' };
  if (Number(job.finish_at) <= now) return { ok: false, message: '加工已完成，不能取消，请领取产物' };
  const res = await db.prepare("UPDATE farm_workshop_jobs SET status = 'cancelled', updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND user_id = ? AND status = 'running' AND finish_at > ?").bind(jobId, guildId, userId, now).run();
  if (Number((res.meta as any)?.changes || 0) < 1) return { ok: false, message: '取消失败，请刷新后重试' };
  // 持续酿酒：取消只让该雇工空闲，立刻按其固定配方尝试续做下一份（若会话仍active且原料足够）。
  await settleFarmWorkshopContinuousBrewing(db, guildId, userId, now).catch((e) => console.error('[farm-workshop] settle after cancel error', e));
  return { ok: true, message: '已取消加工，本次投入的原料不退还，雇工已空闲' };
}

/**
 * 一键领取当前玩家全部已到时间的作坊成品：逐个复用单任务领取规则（产物去向/防重复/发现记录完全一致）。
 * 尽量领取全部可领任务；个别失败不回滚其他已成功任务，失败任务保留待领取并在结果中汇总原因。
 */
export async function claimAllReadyFarmWorkshopJobs(
  db: D1Database, guildId: string, userId: string, nowMs?: number,
): Promise<{ ok: boolean; claimed: number; failed: number; quantity: number; message: string }> {
  const now = nowMs ?? Date.now();
  const attempted = new Set<number>();
  let claimed = 0, failed = 0, quantity = 0;
  const groups = new Map<string, { name: string; destination: string; quantity: number }>();
  const failures = new Map<string, number>();
  // 最多5轮推进持续酿酒到期链，避免一次请求无限耗时；每轮只领取新出现的待领取任务。
  for (let round = 0; round < 5; round++) {
    for (let i = 0; i < 5; i++) {
      try {
        const settled = await settleFarmWorkshopContinuousBrewing(db, guildId, userId, now);
        if (!settled.hasMore) break;
      } catch (e) { console.error('[farm-workshop] settle before claim-all error', e); break; }
    }
    const ready = (await db.prepare("SELECT id FROM farm_workshop_jobs WHERE guild_id = ? AND user_id = ? AND status = 'running' AND finish_at <= ? ORDER BY id")
      .bind(guildId, userId, now).all<{ id?: number }>()).results ?? [];
    const fresh = ready.map((r) => Number(r.id)).filter((id) => id > 0 && !attempted.has(id));
    if (!fresh.length) break;
    let roundClaimed = 0;
    for (const id of fresh) {
      attempted.add(id);
      const before = await db.prepare('SELECT result_product_key, result_quantity FROM farm_workshop_jobs WHERE id = ? AND guild_id = ? AND user_id = ?').bind(id, guildId, userId).first<{ result_product_key?: string; result_quantity?: number }>();
      const res = await claimFarmWorkshopJob(db, guildId, userId, id, now);
      if (res.ok) {
        const qty = Math.max(1, Math.trunc(Number(before?.result_quantity) || 1));
        const key = String(before?.result_product_key || '');
        const def = getFarmWorkshopProductDef(key);
        const name = def?.name || key || '产物';
        if (!groups.has(key)) groups.set(key, { name, destination: def?.propEffectType ? '道具背包' : def?.toolKind ? '农具背包' : def?.foodEffectType ? '食物背包' : '作坊库存', quantity: 0 });
        groups.get(key)!.quantity += qty;
        claimed++; quantity += qty; roundClaimed++;
      } else {
        failed++;
        const reason = String(res.message || '领取失败').trim();
        failures.set(reason, (failures.get(reason) || 0) + 1);
      }
    }
    if (!roundClaimed && failed > 0) break;
  }
  if (!claimed && !failed) return { ok: false, claimed: 0, failed: 0, quantity: 0, message: '当前没有待领取的成品。' };
  const groupText = Array.from(groups.values()).map((g) => `${g.name}×${g.quantity}（${g.destination}）`).join('、');
  const failureText = Array.from(failures.entries()).map(([reason, n]) => `${reason}×${n}`).join('；');
  const message = claimed > 0
    ? `已一键领取 ${claimed} 个任务，共 ${quantity} 件成品：${groupText}。${failed > 0 ? `另有 ${failed} 个任务领取失败并保留待领取：${failureText}` : ''}`
    : `一键领取失败（${failed} 个任务均未领取）：${failureText}`;
  return { ok: claimed > 0, claimed, failed, quantity, message };
}
