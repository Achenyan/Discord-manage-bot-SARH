/** FS农场后台配置 · 农税（日 / 周累计税梯度）。 */
import { json, jsonError, requireOwner } from '../../auth';
import { addAudit } from '../../db';
import { taxConfigJson, taxTiersText, validateTaxConfigInput } from '../../accumulated-tax';
import { getFarmTaxConfig, saveFarmTaxConfig } from '../../farm-tax';
import { Env } from '../../types';
import { farmGuildId } from './common';

export async function handleFarmTaxGet(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = farmGuildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  const cfg = await getFarmTaxConfig(env.DB, gid);
  return json({ ok: true, tax: cfg, json: taxConfigJson(cfg) });
}

export async function handleFarmTaxSave(request: Request, env: Env): Promise<Response> {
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
  const parsed = validateTaxConfigInput(b);
  if (!parsed.ok) return jsonError(400, parsed.error);
  const before = await getFarmTaxConfig(env.DB, gid);
  const after = await saveFarmTaxConfig(env.DB, gid, parsed.config);
  const beforeText = `日：${taxTiersText(before.day)}；周：${taxTiersText(before.week)}`;
  const afterText = `日：${taxTiersText(after.day)}；周：${taxTiersText(after.week)}`;
  const changed = beforeText !== afterText;
  if (changed) {
    await addAudit(env.DB, {
      actor_id: g.moderator.discord_id,
      actor_name: g.moderator.username,
      action: 'FARM_TAX_UPDATE',
      detail: `农税梯度 ${beforeText} → ${afterText}`,
    });
  }
  return json({ ok: true, tax: after, changed, json: taxConfigJson(after) });
}
