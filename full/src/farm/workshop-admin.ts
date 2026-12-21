import { commitRequired } from '../settlement';
import { FARM_CROP_REGISTRY } from './crop-registry';
import { FARM_CROP_ATTRIBUTES } from './crops';
import { FARM_WORKSHOP_PRODUCT_DEFS, FARM_WORKSHOP_MATERIAL_PRODUCT_KEYS, FARM_WORKSHOP_UNKNOWN_FOOD_KEY, getFarmWorkshopProductDef, recipeProbabilityRows, normalizeFarmWorkshopInputs, makeFarmWorkshopAttributeSlotKey } from './workshop-recipes';
import { ensureFarmWorkshopDefaults, getFarmWorkshopSettings, listFarmWorkshopStations, listFarmWorkshopRecipes } from './workshop-repository';
import { FARM_ORNAMENTAL_COST_KEYS, getFarmOrnamentalCropNameByStem } from './ornamental';

export async function getFarmWorkshopAdminState(db: D1Database, guildId: string): Promise<any> {
  await ensureFarmWorkshopDefaults(db, guildId);
  const [settings, stations, recipes, foodRows] = await Promise.all([
    getFarmWorkshopSettings(db, guildId), listFarmWorkshopStations(db, guildId), listFarmWorkshopRecipes(db, guildId),
    db.prepare("SELECT id, name FROM seniority_shop_items WHERE guild_id = ? AND shop_key = 'farm' AND item_type = 'FARM_FOOD' ORDER BY id ASC").bind(guildId).all<{ id?: number; name?: string }>().catch(() => ({ results: [] as Array<{ id?: number; name?: string }> })),
  ]);
  const playerRows = await db.prepare(`SELECT p.user_id AS user_id, COALESCE(w.worker_count, ?) AS worker_count
    FROM farm_players p LEFT JOIN farm_workshop_players w ON w.guild_id = p.guild_id AND w.user_id = p.user_id
    WHERE p.guild_id = ? ORDER BY p.user_id ASC LIMIT 200`).bind(settings.workerDefault, guildId).all<any>();
  return {
    settings,
    workstations: stations,
    recipes: recipes.map((r) => ({ ...r, outputs: recipeProbabilityRows(r).map((o) => { const pd = getFarmWorkshopProductDef(o.productKey); return { ...o, productName: pd?.name || o.productKey, icon: pd?.icon || '' }; }) })),
    products: FARM_WORKSHOP_PRODUCT_DEFS,
    cropKeys: (() => {
      const map = new Map<string, { key: string; name: string }>();
      for (const c of FARM_CROP_REGISTRY) map.set(c.key, { key: c.key, name: c.name });
      for (const a of FARM_CROP_ATTRIBUTES) map.set(makeFarmWorkshopAttributeSlotKey(a.key), { key: makeFarmWorkshopAttributeSlotKey(a.key), name: `属性槽：${a.name}` });
      for (const key of FARM_ORNAMENTAL_COST_KEYS) map.set(key, { key, name: getFarmOrnamentalCropNameByStem(key) || key });
      for (const key of FARM_WORKSHOP_MATERIAL_PRODUCT_KEYS) map.set(key, { key, name: getFarmWorkshopProductDef(key)?.name || key });
      for (const row of foodRows.results ?? []) {
        const id = Number(row.id); if (!(id > 0)) continue;
        const key = `food:${id}`;
        map.set(key, { key, name: `${String(row.name || '食材')}（食材背包）` });
      }
      return Array.from(map.values());
    })(),
    players: (playerRows.results ?? []).map((p: any) => ({ userId: String(p.user_id || ''), workerCount: Number(p.worker_count) || 0 })),
  };
}

export async function saveFarmWorkshopAdminConfig(db: D1Database, guildId: string, body: any): Promise<{ ok: boolean; error?: string }> {
  const changes: D1PreparedStatement[] = [];
  if (body?.settings && typeof body.settings === 'object') {
    const s = body.settings;
    const cost = Number(s.workerHireCost ?? 500);
    const max = Number(s.workerMax ?? 5);
    const def = Number(s.workerDefault ?? 1);
    const unk = Number(s.unknownFoodDurationMinutes ?? 10);
    if (!Number.isSafeInteger(cost) || cost < 0) return { ok: false, error: '雇工价格必须是非负整数' };
    if (!Number.isSafeInteger(max) || max < 1 || max > 100) return { ok: false, error: '雇工上限需在 1–100 之间' };
    if (!Number.isSafeInteger(def) || def < 0 || def > max) return { ok: false, error: '初始雇工数量需在 0–上限之间' };
    if (!Number.isFinite(unk) || unk <= 0) return { ok: false, error: '未知产物耗时必须是正数（分钟，可用小数）' };
    changes.push(db.prepare('UPDATE farm_workshop_settings SET worker_hire_cost_seniority = ?, worker_max = ?, worker_default = ?, unknown_food_duration_minutes = ?, updated_at = datetime(\'now\') WHERE guild_id = ?')
      .bind(cost, max, def, unk, guildId));
  }
  if (Array.isArray(body?.workstations)) {
    for (const w of body.workstations) {
      const key = String(w?.stationKey || '').trim();
      if (!key) return { ok: false, error: '缺少工作站标识' };
      const cost = Number(w.unlockCostSeniority);
      if (!Number.isSafeInteger(cost) || cost < 0) return { ok: false, error: `工作站 ${key} 的解锁价必须是非负整数` };
      changes.push(db.prepare('UPDATE farm_workshop_workstations SET name = ?, description = ?, icon = ?, unlock_cost_seniority = ?, sort_order = ?, enabled = ?, updated_at = datetime(\'now\') WHERE guild_id = ? AND station_key = ?')
        .bind(String(w.name || '').trim() || key, String(w.description || ''), String(w.icon || ''), cost, Math.trunc(Number(w.sortOrder) || 0), w.enabled === false ? 0 : 1, guildId, key));
    }
  }
  if (Array.isArray(body?.recipes)) {
    for (const rec of body.recipes) {
      const id = Number(rec?.id);
      if (!Number.isSafeInteger(id) || id <= 0) return { ok: false, error: '配方编号无效' };
      const durationMinutes = Number(rec.durationMinutes);
      if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) return { ok: false, error: '加工耗时必须是正数（分钟，可用小数）' };
      const ingredients = Array.isArray(rec.ingredients) ? rec.ingredients : [];
      const normalized = normalizeFarmWorkshopInputs(ingredients, { allowAttributeSlots: true });
      if (!normalized.ok) return normalized;
      const outputs = Array.isArray(rec.outputs) ? rec.outputs : [];
      if (!outputs.length) return { ok: false, error: '配方至少需要一个产物' };
      for (const out of outputs) {
        const pk = String(out?.productKey || '');
        const w = Number(out?.weight);
        if (pk === FARM_WORKSHOP_UNKNOWN_FOOD_KEY || !FARM_WORKSHOP_PRODUCT_DEFS.some((p) => p.key === pk)) return { ok: false, error: `无效的产物：${pk || '空'}` };
        if (!Number.isFinite(w) || w <= 0) return { ok: false, error: '产物权重必须是正数' };
      }
      changes.push(db.prepare('UPDATE farm_workshop_recipes SET name = ?, duration_minutes = ?, ingredients_json = ?, outputs_json = ?, enabled = ?, sort_order = ?, updated_at = datetime(\'now\') WHERE id = ? AND guild_id = ?')
        .bind(String(rec.name || '').trim() || '未命名配方', durationMinutes, JSON.stringify(normalized.inputs), JSON.stringify(outputs.map((o: any) => ({ productKey: String(o.productKey), weight: Number(o.weight) }))), rec.enabled === false ? 0 : 1, Math.trunc(Number(rec.sortOrder) || 0), id, guildId));
    }
  }
  await ensureFarmWorkshopDefaults(db, guildId);
  if (changes.length) {
    const committed = await commitRequired(db, changes);
    if (!committed) return { ok: false, error: '工作站或配方已变化，请刷新后重试' };
  }
  return { ok: true };
}

export async function setFarmWorkshopPlayerWorkers(db: D1Database, guildId: string, userIdRaw: unknown, workerCountRaw: unknown): Promise<{ ok: boolean; error?: string }> {
  const userId = String(userIdRaw || '').trim();
  const count = Number(workerCountRaw);
  if (!userId) return { ok: false, error: '请填写玩家 user_id' };
  if (!Number.isSafeInteger(count) || count < 0) return { ok: false, error: '雇工数量必须是非负整数' };
  const settings = await getFarmWorkshopSettings(db, guildId);
  if (count > settings.workerMax) return { ok: false, error: `雇工数量不能超过上限 ${settings.workerMax}` };
  await db.prepare(`INSERT INTO farm_workshop_players (guild_id, user_id, worker_count, updated_at) VALUES (?, ?, ?, datetime('now'))
    ON CONFLICT(guild_id, user_id) DO UPDATE SET worker_count = excluded.worker_count, updated_at = datetime('now')`).bind(guildId, userId, count).run();
  return { ok: true };
}
