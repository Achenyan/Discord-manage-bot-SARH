/** 道具系统后台接口：道具定义增删改 + 给用户发放道具 */
import { getSession, json, jsonError } from '../auth';
import { addAudit } from '../db';
import { getModeratorPerms } from '../seniority';
import { listProps, saveProp, deleteProp, addUserProp, getPropById } from '../props';
import { isUsablePropEffectType, listPropEffectTypes } from '../prop-effect-types';
import type { Env } from '../types';

async function requirePropPerm(request: Request, env: Env, perm: string) {
  const s = await getSession(request, env);
  if (!s.ok) return { ok: false as const, res: jsonError(s.reason === 'unauthorized' ? 403 : 401, s.reason === 'unauthorized' ? '无管理权限' : '未登录') };
  const gid = String(env.GUILD_ID || '').trim();
  if (s.moderator.role === 'owner') return { ok: true as const, mod: s.moderator, gid };
  const perms = gid ? await getModeratorPerms(env.DB, gid, s.moderator.discord_id) : [];
  if (!perms.includes(perm)) return { ok: false as const, res: jsonError(403, '无该操作权限') };
  return { ok: true as const, mod: s.moderator, gid };
}

/** GET /api/props —— 道具定义列表 */
export async function handlePropList(request: Request, env: Env): Promise<Response> {
  const g = await requirePropPerm(request, env, 'shop');
  if (!g.ok) return g.res;
  if (!g.gid) return jsonError(400, '未配置 GUILD_ID');
  return json({ ok: true, items: await listProps(env.DB, g.gid), effect_types: listPropEffectTypes() });
}

/** POST /api/props —— 新建 / 保存道具定义 */
export async function handlePropSave(request: Request, env: Env): Promise<Response> {
  const g = await requirePropPerm(request, env, 'shop');
  if (!g.ok) return g.res;
  if (!g.gid) return jsonError(400, '未配置 GUILD_ID');
  let b: Record<string, unknown>;
  try {
    b = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonError(400, '请求体格式错误');
  }
  const name = String(b.name ?? '').trim();
  const emoji = String(b.emoji ?? '').trim();
  const effect = String(b.effect ?? '').trim();
  const effectTypeRaw = String(b.effect_type ?? '').trim().toUpperCase();
  const effectType = isUsablePropEffectType(effectTypeRaw) ? effectTypeRaw : '';
  const id = b.id === undefined || b.id === null || b.id === '' ? null : Number(b.id);
  if (!name || name.length > 100) return jsonError(400, '道具名称必填且不超过 100 字（可含 <:名字:ID> 自定义表情）');
  if (effectTypeRaw && !isUsablePropEffectType(effectTypeRaw)) return jsonError(400, '效果类型无效');
  if (emoji.length > 100) return jsonError(400, '表情文本过长');
  if (effect.length > 300) return jsonError(400, '效果说明不超过 300 字');
  if (id !== null && (!Number.isInteger(id) || id <= 0)) return jsonError(400, '道具 ID 无效');
  const savedId = await saveProp(env.DB, g.gid, { id, name, emoji, effect, effect_type: effectType, enabled: b.enabled === 0 ? 0 : 1 });
  await addAudit(env.DB, {
    actor_id: g.mod.discord_id,
    actor_name: g.mod.username,
    action: 'PROP_SAVE',
    detail: `${id ? '修改' : '新增'}道具 #${savedId}「${name}」表情=${emoji || '空'} 状态=${b.enabled === 0 ? '停用' : '启用'}`,
  });
  return json({ ok: true, id: savedId, items: await listProps(env.DB, g.gid), effect_types: listPropEffectTypes() });
}

/** DELETE /api/props/:id —— 删除道具定义（连同所有用户的持有记录） */
export async function handlePropDelete(request: Request, env: Env, id: number): Promise<Response> {
  const g = await requirePropPerm(request, env, 'shop');
  if (!g.ok) return g.res;
  if (!g.gid) return jsonError(400, '未配置 GUILD_ID');
  if (!Number.isInteger(id) || id <= 0) return jsonError(400, '道具 ID 无效');
  const prop = await getPropById(env.DB, g.gid, id);
  if (!prop) return jsonError(404, '道具不存在');
  await deleteProp(env.DB, g.gid, id);
  await addAudit(env.DB, {
    actor_id: g.mod.discord_id,
    actor_name: g.mod.username,
    action: 'PROP_DELETE',
    detail: `删除道具 #${id}「${prop.name}」（连同持有记录）`,
  });
  return json({ ok: true, items: await listProps(env.DB, g.gid), effect_types: listPropEffectTypes() });
}

/** POST /api/props/give —— 给某用户发放道具 */
export async function handlePropGive(request: Request, env: Env): Promise<Response> {
  const g = await requirePropPerm(request, env, 'shop');
  if (!g.ok) return g.res;
  if (!g.gid) return jsonError(400, '未配置 GUILD_ID');
  let b: Record<string, unknown>;
  try {
    b = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonError(400, '请求体格式错误');
  }
  const userId = String(b.user_id ?? '').trim();
  const propId = Number(b.prop_id ?? 0);
  const quantity = Number(b.quantity ?? 0);
  if (!/^\d{5,25}$/.test(userId)) return jsonError(400, '用户 ID 须为纯数字');
  if (!Number.isInteger(propId) || propId <= 0) return jsonError(400, '请选择道具');
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1000000) return jsonError(400, '数量须为 1-1000000 的整数');
  const prop = await getPropById(env.DB, g.gid, propId);
  if (!prop) return jsonError(404, '道具不存在');
  const left = await addUserProp(env.DB, g.gid, userId, propId, quantity);
  await addAudit(env.DB, {
    actor_id: g.mod.discord_id,
    actor_name: g.mod.username,
    action: 'PROP_GIVE',
    detail: `发放道具「${prop.name}」×${quantity} 给用户 ${userId}（现持有 ${left}）`,
  });
  return json({ ok: true, quantity: left });
}
