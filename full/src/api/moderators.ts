/** 管理员白名单 API（owner 管理） */
import { getSession, json, jsonError } from '../auth';
import { addAudit, addModerator, getModerator, listModerators, removeModerator } from '../db';
import { MODERATOR_ROLES } from '../types';
import type { Env } from '../types';

/** GET /api/moderators — 管理员可见 */
export async function handleList(request: Request, env: Env): Promise<Response> {
  const s = await getSession(request, env);
  if (!s.ok) return jsonError(s.reason === 'unauthorized' ? 403 : 401, s.reason === 'unauthorized' ? '无管理权限' : '未登录');
  return json({ items: await listModerators(env.DB) });
}

/** POST /api/moderators { discord_id, username?, role } — 仅 owner */
export async function handleAdd(request: Request, env: Env): Promise<Response> {
  const s = await getSession(request, env);
  if (!s.ok) return jsonError(s.reason === 'unauthorized' ? 403 : 401, s.reason === 'unauthorized' ? '无管理权限' : '未登录');
  if (s.moderator.role !== 'owner') return jsonError(403, '仅 owner 可管理白名单');
  const mod = s.moderator;

  let b: { discord_id?: string; username?: string; role?: string };
  try {
    b = await request.json();
  } catch {
    return jsonError(400, '请求体格式错误');
  }
  const discordId = b.discord_id?.trim() ?? '';
  const username = (b.username?.trim() || discordId).slice(0, 40);
  const role = b.role?.toLowerCase() ?? 'admin';

  if (!/^\d{6,25}$/.test(discordId)) return jsonError(400, 'Discord ID 格式不正确');
  // 用户名做基础清洗（去除控制字符），长度已截断，前端渲染使用 data-* 避免注入
  if (/[\u0000-\u001f]/.test(username)) return jsonError(400, '用户名包含非法字符');
  if (!MODERATOR_ROLES.includes(role as never)) return jsonError(400, '角色无效（owner/admin）');
  if (role === 'owner') return jsonError(400, '不能直接添加 owner，owner 只能由系统引导产生');
  const existing = await getModerator(env.DB, discordId);
  if (existing) return jsonError(409, '该用户已是管理员');

  await addModerator(env.DB, { discord_id: discordId, username, role });
  await addAudit(env.DB, {
    actor_id: mod.discord_id,
    actor_name: mod.username,
    action: 'MODERATOR_ADD',
    detail: `添加管理员 ${username}（${discordId}）角色：${roleLabel(role)}`,
  });
  return json({ ok: true }, 201);
}

/** DELETE /api/moderators/:discordId — 仅 owner，不能删除自己，不能删除 owner */
export async function handleRemove(request: Request, env: Env, discordId: string): Promise<Response> {
  const s = await getSession(request, env);
  if (!s.ok) return jsonError(s.reason === 'unauthorized' ? 403 : 401, s.reason === 'unauthorized' ? '无管理权限' : '未登录');
  if (s.moderator.role !== 'owner') return jsonError(403, '仅 owner 可管理白名单');
  const mod = s.moderator;

  if (discordId === mod.discord_id) return jsonError(400, '不能移除自己');
  const target = await getModerator(env.DB, discordId);
  if (!target) return jsonError(404, '该用户不是管理员');
  if (target.role === 'owner') return jsonError(400, '不能移除 owner');

  await removeModerator(env.DB, discordId);
  await addAudit(env.DB, {
    actor_id: mod.discord_id,
    actor_name: mod.username,
    action: 'MODERATOR_REMOVE',
    detail: `移除管理员 ${target.username}（${discordId}）`,
  });
  return json({ ok: true });
}

function roleLabel(role: string): string {
  const map: Record<string, string> = { owner: '所有者', admin: '管理员' };
  return map[role] ?? role;
}
