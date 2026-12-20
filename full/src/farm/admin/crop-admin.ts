/** FS农场后台配置 · 作物配置增删改查。 */
import { json, jsonError, requireOwner } from '../../auth';
import { addAudit } from '../../db';
import { FARM_CROP_ATTRIBUTES, deleteFarmCrop, getFarmCrop, listFarmCrops, parseFarmCropAttributes, saveFarmCrop } from '../../farm';
import { Env } from '../../types';
import { farmGuildId } from './common';
/** GET /api/farm/crops —— 作物配置列表 */
export async function handleFarmCropList(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = farmGuildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  return json({ ok: true, items: await listFarmCrops(env.DB, gid) });
}

/** POST /api/farm/crops —— 新建 / 保存作物配置 */
export async function handleFarmCropSave(request: Request, env: Env): Promise<Response> {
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
  const name = String(b.name ?? '').trim();
  const emoji = String(b.emoji ?? '').trim();
  const emoji_seedling = String(b.emoji_seedling ?? '').trim();
  const emoji_growing = String(b.emoji_growing ?? '').trim();
  const emoji_flowering = String(b.emoji_flowering ?? '').trim();
  const emoji_fruiting = String(b.emoji_fruiting ?? '').trim();
  const effect = String(b.effect ?? '').trim();
  const effectType = String(b.effect_type ?? '').trim().toUpperCase();
  const attributes = parseFarmCropAttributes(b.attributes);
  const numOr0 = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.min(1000000, Math.trunc(n)) : 0; };
  const grow_seedling_minutes = numOr0(b.grow_seedling_minutes);
  const grow_growing_minutes = numOr0(b.grow_growing_minutes);
  const grow_flowering_minutes = numOr0(b.grow_flowering_minutes);
  const harvest_amount = b.harvest_amount === undefined || b.harvest_amount === null || b.harvest_amount === '' ? 1 : numOr0(b.harvest_amount);
  const id = b.id === undefined || b.id === null || b.id === '' ? null : Number(b.id);
  if (!name || name.length > 60) return jsonError(400, '作物名称必填且不超过 60 字');
  if (emoji.length > 100) return jsonError(400, '种子表情文本过长');
  for (const [k, v] of [['幼苗表情', emoji_seedling], ['生长期表情', emoji_growing], ['花期表情', emoji_flowering], ['结果期表情', emoji_fruiting]] as const) {
    if (v.length > 100) return jsonError(400, `${k}文本过长`);
  }
  if (effect.length > 300) return jsonError(400, '效果说明不超过 300 字');
  if (effectType.length > 60) return jsonError(400, '效果类型不超过 60 字');
  if (id !== null && (!Number.isInteger(id) || id <= 0)) return jsonError(400, '作物 ID 无效');
  if (id !== null) {
    const cur = await getFarmCrop(env.DB, gid, id);
    if (!cur) return jsonError(404, '作物不存在');
  }
  const savedId = await saveFarmCrop(env.DB, gid, {
    id,
    name,
    emoji,
    emoji_seedling,
    emoji_growing,
    emoji_flowering,
    emoji_fruiting,
    effect,
    effect_type: effectType,
    attributes,
    grow_seedling_minutes,
    grow_growing_minutes,
    grow_flowering_minutes,
    harvest_amount,
    long_term: Number(b.long_term) === 1 ? 1 : 0,
    enabled: b.enabled === 0 ? 0 : 1,
  });
  await addAudit(env.DB, {
    actor_id: g.moderator.discord_id,
    actor_name: g.moderator.username,
    action: 'FARM_CROP_SAVE',
    detail: `${id ? '修改' : '新增'}作物 #${savedId}「${name}」种子表情=${emoji || '空'} 属性=${attributes.length ? attributes.map((k) => FARM_CROP_ATTRIBUTES.find((a) => a.key === k)?.name || k).join('/') : '无'} 长期作物=${Number(b.long_term) === 1 ? '是' : '否'} 状态=${b.enabled === 0 ? '停用' : '启用'}`,
  });
  return json({ ok: true, id: savedId, items: await listFarmCrops(env.DB, gid) });
}

/** DELETE /api/farm/crops/:id —— 删除作物配置 */
export async function handleFarmCropDelete(request: Request, env: Env, id: number): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = farmGuildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  if (!Number.isInteger(id) || id <= 0) return jsonError(400, '作物 ID 无效');
  const crop = await getFarmCrop(env.DB, gid, id);
  if (!crop) return jsonError(404, '作物不存在');
  await deleteFarmCrop(env.DB, gid, id);
  await addAudit(env.DB, {
    actor_id: g.moderator.discord_id,
    actor_name: g.moderator.username,
    action: 'FARM_CROP_DELETE',
    detail: `删除作物 #${id}「${crop.name}」`,
  });
  return json({ ok: true, items: await listFarmCrops(env.DB, gid) });
}
