/** FS农场后台配置 · 生产制品增值税（独立日 / 周累计税梯度）。 */
import { json, jsonError, requireOwner } from '../../auth';
import { addAudit } from '../../db';
import { taxConfigJson, taxTiersText, validateTaxConfigInput } from '../../accumulated-tax';
import { getProductionVatConfig, saveProductionVatConfig } from '../../production-vat';
import { Env } from '../../types';
import { farmGuildId } from './common';

export async function handleFarmVatGet(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = farmGuildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  const cfg = await getProductionVatConfig(env.DB, gid);
  return json({ ok: true, tax: cfg, json: taxConfigJson(cfg) });
}

export async function handleFarmVatSave(request: Request, env: Env): Promise<Response> {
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
  const before = await getProductionVatConfig(env.DB, gid);
  const after = await saveProductionVatConfig(env.DB, gid, parsed.config);
  const beforeText = `日：${taxTiersText(before.day)}；周：${taxTiersText(before.week)}`;
  const afterText = `日：${taxTiersText(after.day)}；周：${taxTiersText(after.week)}`;
  const changed = beforeText !== afterText;
  if (changed) {
    await addAudit(env.DB, {
      actor_id: g.moderator.discord_id,
      actor_name: g.moderator.username,
      action: 'FARM_VAT_UPDATE',
      detail: `生产制品增值税梯度 ${beforeText} → ${afterText}`,
    });
  }
  return json({ ok: true, tax: after, changed, json: taxConfigJson(after) });
}
