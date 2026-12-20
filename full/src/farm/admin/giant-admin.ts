/** FS农场后台配置 · 巨大化概率配置。 */
import { json, jsonError, requireOwner } from '../../auth';
import { addAudit } from '../../db';
import { getFarmGiantProbability, saveFarmGiantProbability } from '../../farm';
import { Env } from '../../types';
import { farmGuildId } from './common';
/** GET /api/farm/giant —— 巨大化作物触发概率配置 */
export async function handleFarmGiantGet(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = farmGuildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  const probability_pct = await getFarmGiantProbability(env.DB, gid);
  return json({ ok: true, probability_pct });
}

/** POST /api/farm/giant —— 保存巨大化作物触发概率（0-100，默认 5；0=关闭） */
export async function handleFarmGiantSave(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = farmGuildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  let b: Record<string, unknown>;
  try {
    b = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonError(400, '请求体格式错误');
  }
  const r = await saveFarmGiantProbability(env, gid, b.probability_pct);
  if (!r.ok) return jsonError(400, r.error || '保存失败');
  await addAudit(env.DB, {
    actor_id: g.moderator.discord_id,
    actor_name: g.moderator.username,
    action: 'FARM_GIANT_SAVE',
    detail: `保存 FS农场巨大化概率：${r.probability_pct}%`,
  });
  return json({ ok: true, probability_pct: r.probability_pct });
}
