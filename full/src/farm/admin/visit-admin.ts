/** FS农场后台配置 · 拜访冷却配置。 */
import { isTestMode, json, jsonError, requireOwner } from '../../auth';
import { addAudit } from '../../db';
import { saveFarmVisitConfig } from '../../farm-visit';
import { getEffectiveFarmVisitCooldownMinutes } from '../visit-effective-config';
import { Env } from '../../types';
import { farmGuildId } from './common';
/** GET /api/farm/visit —— 拜访土地全局冷却配置 */
export async function handleFarmVisitGet(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = farmGuildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  const cooldownMinutes = await getEffectiveFarmVisitCooldownMinutes(env, gid);
  return json({ ok: true, cooldown_minutes: cooldownMinutes, ...(isTestMode(env) ? { test_mode: true, note: '测试服固定不启用拜访冷却，正式服恢复后台原配置' } : {}) });
}

/** POST /api/farm/visit —— 保存拜访冷却分钟数（0=关闭，默认60） */
export async function handleFarmVisitSave(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = farmGuildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  // 测试服固定关闭拜访冷却：不写入/不覆盖原冷却配置，确保正式服回归后台原数值
  if (isTestMode(env)) return json({ ok: true, cooldown_minutes: 0, test_mode: true, note: '测试服固定不启用拜访冷却，未改动后台冷却配置' });
  let b: Record<string, unknown>;
  try {
    b = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonError(400, '请求体格式错误');
  }
  const r = await saveFarmVisitConfig(env, gid, b.cooldown_minutes);
  if (!r.ok) return jsonError(400, r.error || '保存失败');
  await addAudit(env.DB, {
    actor_id: g.moderator.discord_id,
    actor_name: g.moderator.username,
    action: 'FARM_VISIT_CONFIG_SAVE',
    detail: `保存 FS农场拜访土地冷却：${r.cooldown_minutes} 分钟（0=关闭，访客全局冷却）`,
  });
  return json({ ok: true, cooldown_minutes: r.cooldown_minutes });
}
