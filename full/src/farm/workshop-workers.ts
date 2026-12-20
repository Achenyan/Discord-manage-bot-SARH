import { getBalance } from '../seniority';
import { ensureFarmWorkshopDefaults, getFarmWorkshopSettings, listFarmWorkshopStations, getFarmWorkshopWorkerCount } from './workshop-repository';

export async function hireFarmWorkshopWorker(db: D1Database, guildId: string, userId: string): Promise<{ ok: boolean; message: string; workerCount?: number; balance?: number }> {
  await ensureFarmWorkshopDefaults(db, guildId);
  const settings = await getFarmWorkshopSettings(db, guildId);
  const count = await getFarmWorkshopWorkerCount(db, guildId, userId, settings.workerDefault);
  if (count >= settings.workerMax) return { ok: false, message: `雇工已达上限（最多 ${settings.workerMax} 名）` };
  const balance = await getBalance(db, guildId, userId).catch(() => 0);
  if (balance < settings.workerHireCost) return { ok: false, message: `资历不足：雇佣 1 名雇工需要 ${settings.workerHireCost} 资历` };
  try {
    const results = await db.batch([
      db.prepare('INSERT OR IGNORE INTO farm_workshop_players (guild_id, user_id, worker_count, updated_at) VALUES (?, ?, ?, datetime(\'now\'))').bind(guildId, userId, count),
      db.prepare('UPDATE farm_workshop_players SET worker_count = worker_count + 1, updated_at = datetime(\'now\') WHERE guild_id = ? AND user_id = ? AND worker_count = ? AND worker_count < ? AND EXISTS (SELECT 1 FROM farm_workshop_settings WHERE guild_id=? AND worker_max=? AND worker_hire_cost_seniority=?) AND COALESCE((SELECT balance FROM seniority_accounts WHERE guild_id = ? AND user_id = ?),0) >= ?').bind(guildId, userId, count, settings.workerMax, guildId, settings.workerMax, settings.workerHireCost, guildId, userId, settings.workerHireCost),
      db.prepare('UPDATE seniority_accounts SET balance = balance - ?, updated_at = datetime(\'now\') WHERE guild_id = ? AND user_id = ? AND balance >= ? AND changes() = 1').bind(settings.workerHireCost, guildId, userId, settings.workerHireCost),
      db.prepare("INSERT INTO seniority_ledger (guild_id, user_id, delta, balance_after, reason, ref_type, ref_id) SELECT ?, ?, ?, balance, '农场作坊雇佣雇工', 'FARM_WORKSHOP_HIRE', NULL FROM seniority_accounts WHERE guild_id = ? AND user_id = ? AND changes() = 1").bind(guildId, userId, -settings.workerHireCost, guildId, userId),
    ]);
    const changed = Number((results[1]?.meta as any)?.changes || 0);
    if (changed < 1) return { ok: false, message: '雇佣失败：资历不足或雇工已达上限' };
    return { ok: true, message: `已雇佣 1 名雇工（共 ${count + 1} 名，最多 ${settings.workerMax} 名）`, workerCount: count + 1, balance: Math.max(0, balance - settings.workerHireCost) };
  } catch (e) {
    console.error('[farm-workshop] hire error', e);
    return { ok: false, message: '雇佣失败，请稍后重试' };
  }
}

export async function unlockFarmWorkshopStation(db: D1Database, guildId: string, userId: string, stationKeyRaw: unknown): Promise<{ ok: boolean; message: string }> {
  await ensureFarmWorkshopDefaults(db, guildId);
  const stationKey = String(stationKeyRaw || '').trim();
  const station = (await listFarmWorkshopStations(db, guildId)).find((s) => s.stationKey === stationKey && s.enabled);
  if (!station) return { ok: false, message: '未知的工作站' };
  const isUnlocked = await db.prepare('SELECT 1 AS x FROM farm_workshop_unlocks WHERE guild_id = ? AND user_id = ? AND station_key = ?').bind(guildId, userId, stationKey).first();
  if (isUnlocked) return { ok: false, message: '该工作站已经解锁' };
  const balance = await getBalance(db, guildId, userId).catch(() => 0);
  if (balance < station.unlockCostSeniority) return { ok: false, message: `资历不足：解锁${station.name}需要 ${station.unlockCostSeniority} 资历` };
  try {
    const results = await db.batch([
      db.prepare(`INSERT INTO farm_workshop_unlocks (guild_id, user_id, station_key, unlocked_at)
        SELECT ?, ?, ?, datetime('now')
        WHERE NOT EXISTS (SELECT 1 FROM farm_workshop_unlocks WHERE guild_id = ? AND user_id = ? AND station_key = ?)
          AND EXISTS (SELECT 1 FROM farm_workshop_workstations WHERE guild_id=? AND station_key=? AND enabled=1 AND unlock_cost_seniority=?)
      AND COALESCE((SELECT balance FROM seniority_accounts WHERE guild_id = ? AND user_id = ?), 0) >= ?`)
        .bind(guildId, userId, stationKey, guildId, userId, stationKey, guildId, stationKey, station.unlockCostSeniority, guildId, userId, station.unlockCostSeniority),
      db.prepare(`UPDATE seniority_accounts SET balance = balance - ?, updated_at = datetime('now')
        WHERE guild_id = ? AND user_id = ? AND balance >= ? AND changes() = 1`)
        .bind(station.unlockCostSeniority, guildId, userId, station.unlockCostSeniority),
      db.prepare(`INSERT INTO seniority_ledger (guild_id, user_id, delta, balance_after, reason, ref_type, ref_id)
        SELECT ?, ?, ?, balance, ?, 'FARM_WORKSHOP_UNLOCK', ? FROM seniority_accounts
        WHERE guild_id = ? AND user_id = ? AND changes() = 1`)
        .bind(guildId, userId, -station.unlockCostSeniority, `解锁农场作坊工作站：${station.name}`, stationKey, guildId, userId),
    ]);
    if (Number((results[0]?.meta as any)?.changes || 0) < 1) return { ok: false, message: '解锁失败：资历不足或已经解锁' };
    return { ok: true, message: `已解锁${station.name}，现在可以加工了` };
  } catch (e) {
    console.error('[farm-workshop] unlock error', e);
    return { ok: false, message: '解锁失败，请稍后重试' };
  }
}
