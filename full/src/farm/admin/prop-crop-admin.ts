/** FS农场后台配置 · 道具化果实（可变道具作物白名单、变异产物、概率与必变异条件）。 */
import { json, jsonError, requireOwner } from '../../auth';
import { addAudit } from '../../db';
import { listProps } from '../../props';
import { Env } from '../../types';
import { listFarmCrops } from '../crops';
import {
  FARM_PROP_TOOL_TRIGGER_OPTIONS,
  FARM_PROP_WEATHER_TRIGGER_OPTIONS,
  deleteFarmPropCropConfig,
  listFarmPropCropConfigs,
  saveFarmPropCropConfig,
} from '../prop-mutations';
import { farmGuildId } from './common';

/** GET /api/farm/prop-crops —— 道具化果实配置（白名单 + 可选作物 + 现有道具 + 可用必变异条件） */
export async function handleFarmPropCropGet(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = farmGuildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  const [items, crops, props] = await Promise.all([
    listFarmPropCropConfigs(env.DB, gid).catch(() => []),
    listFarmCrops(env.DB, gid).catch(() => []),
    listProps(env.DB, gid).catch(() => []),
  ]);
  return json({
    ok: true,
    items,
    crops: crops.map((c) => ({ id: Number(c.id), name: String(c.name || ''), enabled: Number(c.enabled) === 1 })),
    props: props.map((p) => ({ id: Number(p.id), name: String(p.name || ''), enabled: Number(p.enabled) === 1 })),
    weather_triggers: FARM_PROP_WEATHER_TRIGGER_OPTIONS,
    tool_triggers: FARM_PROP_TOOL_TRIGGER_OPTIONS,
  });
}

/** POST /api/farm/prop-crops —— 新增/更新一个白名单作物配置 */
export async function handleFarmPropCropSave(request: Request, env: Env): Promise<Response> {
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
  const r = await saveFarmPropCropConfig(env, gid, {
    cropId: b.crop_id,
    propId: b.prop_id,
    mutationPct: b.mutation_pct,
    triggerType: b.trigger_type,
    triggerValue: b.trigger_value,
  });
  if (!r.ok || !r.config) return jsonError(400, r.error || '保存失败');
  await addAudit(env.DB, {
    actor_id: g.moderator.discord_id,
    actor_name: g.moderator.username,
    action: 'FARM_PROP_CROP_SAVE',
    detail: `保存 FS农场道具化果实配置：作物#${r.config.crop_id}→道具#${r.config.prop_id}，基础概率${r.config.mutation_pct}%，条件=${r.config.trigger_type || '无'}${r.config.trigger_value ? `:${r.config.trigger_value}` : ''}`,
  });
  return json({ ok: true, config: r.config });
}

/** DELETE /api/farm/prop-crops/:cropId —— 从白名单移除该作物 */
export async function handleFarmPropCropDelete(request: Request, env: Env, cropId: number): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = farmGuildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  if (!Number.isInteger(cropId) || cropId <= 0) return jsonError(400, '作物不存在');
  await deleteFarmPropCropConfig(env.DB, gid, cropId);
  await addAudit(env.DB, {
    actor_id: g.moderator.discord_id,
    actor_name: g.moderator.username,
    action: 'FARM_PROP_CROP_DELETE',
    detail: `移除 FS农场道具化果实白名单作物#${cropId}`,
  });
  return json({ ok: true });
}
