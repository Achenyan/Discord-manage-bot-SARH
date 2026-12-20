/** FS农场后台配置 · 农场作坊（工作站解锁价/配方/概率/耗时/玩家雇工数）。 */
import { json, jsonError, requireOwner } from '../../auth';
import { addAudit } from '../../db';
import { getFarmWorkshopAdminState, saveFarmWorkshopAdminConfig, setFarmWorkshopPlayerWorkers } from '../workshop-admin';
import { Env } from '../../types';
import { farmGuildId } from './common';

export async function handleFarmWorkshopAdminGet(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = farmGuildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  return json({ ok: true, ...(await getFarmWorkshopAdminState(env.DB, gid)) });
}

export async function handleFarmWorkshopAdminSave(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = farmGuildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  let b: any;
  try { b = await request.json(); } catch { return jsonError(400, '请求体格式错误'); }
  const r = await saveFarmWorkshopAdminConfig(env.DB, gid, b);
  if (!r.ok) return jsonError(400, r.error || '保存失败');
  await addAudit(env.DB, { actor_id: g.moderator.discord_id, actor_name: g.moderator.username, action: 'FARM_WORKSHOP_SAVE', detail: '保存 FS农场作坊配置（工作站/配方/概率/耗时）' }).catch(() => null);
  return json({ ok: true });
}

export async function handleFarmWorkshopAdminPlayer(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = farmGuildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  let b: any;
  try { b = await request.json(); } catch { return jsonError(400, '请求体格式错误'); }
  const r = await setFarmWorkshopPlayerWorkers(env.DB, gid, b.userId, b.workerCount);
  if (!r.ok) return jsonError(400, r.error || '保存失败');
  await addAudit(env.DB, { actor_id: g.moderator.discord_id, actor_name: g.moderator.username, action: 'FARM_WORKSHOP_WORKER_SAVE', detail: `设置农场作坊玩家雇工数量：${b.userId} → ${b.workerCount}` }).catch(() => null);
  return json({ ok: true });
}
