/** Bot 身份组配置 API（仅 owner） */
import { getSession, json, jsonError } from '../auth';
import { addAudit, getBotConfig, setBotConfig } from '../db';
import type { Env } from '../types';

const ROLE_ID_RE = /^\d{6,25}$/;
const LABELS: Record<string, string> = {
  admin_role_id: '管理身份组',
  mod_role_id: '版主身份组',
  unrole_role_id: '要移除的身份组1',
  unrole_role_id2: '要移除的身份组2',
  violator_role_id: '违例者身份组',
  appeal_channel_id: '申诉频道',
  appeal_role_id: '申诉资格身份组',
  archive_channel_id: '留档频道',
};

/** GET /api/settings —— owner 读取配置 */
export async function handleGetSettings(request: Request, env: Env): Promise<Response> {
  const s = await getSession(request, env);
  if (!s.ok) return jsonError(s.reason === 'unauthorized' ? 403 : 401, s.reason === 'unauthorized' ? '无管理权限' : '未登录');
  if (s.moderator.role !== 'owner') return jsonError(403, '仅 owner 可查看配置');
  return json(await getBotConfig(env.DB));
}

/** PUT /api/settings —— owner 保存配置 */
export async function handleSaveSettings(request: Request, env: Env): Promise<Response> {
  const s = await getSession(request, env);
  if (!s.ok) return jsonError(s.reason === 'unauthorized' ? 403 : 401, s.reason === 'unauthorized' ? '无管理权限' : '未登录');
  if (s.moderator.role !== 'owner') return jsonError(403, '仅 owner 可修改配置');
  const mod = s.moderator;

  let b: Record<string, unknown>;
  try {
    b = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonError(400, '请求体格式错误');
  }

  const cfg: { admin_role_id?: string; mod_role_id?: string; unrole_role_id?: string; unrole_role_id2?: string; violator_role_id?: string; appeal_channel_id?: string; appeal_role_id?: string; archive_channel_id?: string } = {};
  for (const key of Object.keys(LABELS)) {
    const v = String(b[key] ?? '').trim();
    if (v && !ROLE_ID_RE.test(v)) return jsonError(400, `${LABELS[key]} ID 格式不正确（应为数字 ID）`);
    cfg[key as keyof typeof cfg] = v;
  }

  await setBotConfig(env.DB, cfg);
  await addAudit(env.DB, {
    actor_id: mod.discord_id,
    actor_name: mod.username,
    action: 'SETTINGS_UPDATE',
    detail: `更新 Bot 身份组配置：管理=${cfg.admin_role_id || '空'} 版主=${cfg.mod_role_id || '空'} 移除身份组1=${cfg.unrole_role_id || '空'} 移除身份组2=${cfg.unrole_role_id2 || '空'} 违例者=${cfg.violator_role_id || '空'} 申诉频道=${cfg.appeal_channel_id || '空'} 申诉资格身份组=${cfg.appeal_role_id || '空'} 留档频道=${cfg.archive_channel_id || '空'}`,
  });
  return json({ ok: true, ...cfg });
}
