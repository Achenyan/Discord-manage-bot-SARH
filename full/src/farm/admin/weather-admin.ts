/** FS农场后台配置 · 天气轮换与权重配置。 */
import { json, jsonError, requireOwner } from '../../auth';
import { addAudit } from '../../db';
import { FARM_WEATHERS, getFarmWeatherAdminInfo, saveFarmWeatherConfig } from '../../farm';
import { Env } from '../../types';
import { farmGuildId } from './common';
/** GET /api/farm/weather —— 天气配置 + 当前天气 + 下次切换时间（到点会先应用切换） */
export async function handleFarmWeatherGet(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = farmGuildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  const info = await getFarmWeatherAdminInfo(env, gid);
  return json(info);
}

/** POST /api/farm/weather —— 保存天气轮换时间（分钟）与五种天气权重 */
export async function handleFarmWeatherSave(request: Request, env: Env): Promise<Response> {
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
  const rawWeights = (b.weights && typeof b.weights === 'object' ? b.weights : {}) as Record<string, unknown>;
  const weights: Record<string, number> = {};
  for (const w of FARM_WEATHERS) weights[w.key] = Number(rawWeights[w.key]);
  const r = await saveFarmWeatherConfig(env, gid, { rotation_minutes: Number(b.rotation_minutes), weights });
  if (!r.ok) return jsonError(400, r.error || '保存失败');
  await addAudit(env.DB, {
    actor_id: g.moderator.discord_id,
    actor_name: g.moderator.username,
    action: 'FARM_WEATHER_SAVE',
    detail: `保存 FS农场天气配置：轮换 ${Math.trunc(Number(b.rotation_minutes))} 分钟，权重=${FARM_WEATHERS.map((w) => `${w.name}:${weights[w.key]}`).join('、')}`,
  });
  const info = await getFarmWeatherAdminInfo(env, gid);
  return json(info);
}
