/** 处罚记录 API：新增 / 列表 / 结束 / 撤销 / 删除（管理员） */
import { getSession, json, jsonError } from '../auth';
import { addAudit, deletePunishment, endPunishment, getBotConfig, getPunishment, insertPunishment, listPunishments, modDb, recordUnroleRestorePlan, revokePunishment, upsertUser } from '../db';
import { durationText, itemsText, typeLabel } from '../labels';
import { PUNISHMENT_TYPES } from '../types';
import type { Env, Moderator, Punishment, PunishmentItem } from '../types';
import { addMemberRole, removeMemberRole, getMemberRoles, clearMemberTimeout, unbanMember } from '../discord';
import { notifyPunishmentCreated, notifyPunishmentEnded, notifyPunishmentRevoked } from '../webhook';

async function body<T>(request: Request): Promise<T> {
  return request.json() as Promise<T>;
}

/** 校验处罚项，返回规范化后的 items 或错误信息 */
function validateItems(raw: unknown): { items?: PunishmentItem[]; error?: string } {
  if (!Array.isArray(raw) || raw.length === 0) {
    return { error: '请至少选择一种处罚类型' };
  }
  const items: PunishmentItem[] = [];
  for (const it of raw as Record<string, unknown>[]) {
    const type = String(it.type ?? '').toUpperCase();
    if (!PUNISHMENT_TYPES.includes(type as never)) {
      return { error: `处罚类型无效：${type || '空'}` };
    }
    // 自定义类型必须填写名称
    let label: string | null = null;
    if (type === 'CUSTOM') {
      label = String(it.label ?? '').trim();
      if (!label || label.length > 30) {
        return { error: '自定义处罚类型请填写名称（30 字以内）' };
      }
      if (/[<>]/.test(label)) {
        return { error: '自定义处罚类型名称不能包含 < 或 >' };
      }
    }
    let duration: number | null = null;
    let unit: PunishmentItem['unit'] = null;
    const rawUnit = String(it.unit ?? '').toUpperCase();
    if (rawUnit === 'PERMANENT') {
      unit = 'PERMANENT';
    } else if (rawUnit === 'MINUTE' || rawUnit === 'HOUR' || rawUnit === 'DAY') {
      unit = rawUnit;
      duration = Number(it.duration);
      if (!Number.isInteger(duration) || duration <= 0) {
        return { error: '时长必须为正整数（分钟/小时/天）' };
      }
    } else if (rawUnit) {
      return { error: `时长单位无效：${it.unit}` };
    }
    // 禁言/拔除身份组必须有明确时长；踢出/警告/自定义时长可选
    if ((type === 'MUTE' || type === 'UNROLE') && !unit) {
      return { error: `${typeLabel(type)}必须填写时长（或选择"永久"）` };
    }
    // 拔除身份组：可选指定「要移除的角色 / 要添加的违例者角色」（留空则用环境默认值）
    let roleId: string | null = null;
    let grantRoleId: string | null = null;
    if (type === 'UNROLE') {
      const rid = String(it.role_id ?? '').trim();
      const grid = String(it.grant_role_id ?? '').trim();
      if (rid && !/^\d{6,25}$/.test(rid)) return { error: '要拔除的身份组 ID 格式不正确' };
      if (grid && !/^\d{6,25}$/.test(grid)) return { error: '违例者身份组 ID 格式不正确' };
      roleId = rid || null;
      grantRoleId = grid || null;
    }
    items.push({ type: type as PunishmentItem['type'], label, duration, unit, role_id: roleId, grant_role_id: grantRoleId });
  }
  return { items };
}

/**
 * 拔除身份组处罚生效后：调用 Discord Bot 自动移除指定身份组，并添加「违例者特供」身份组。
 * 全部为尽力而为（best-effort），失败不影响处罚记录写入，并写入审计日志。
 */
async function applyUnroleActions(env: Env, p: Punishment, mod: Moderator): Promise<void> {
  const unroleItems = p.items.filter((i) => i.type === 'UNROLE');
  if (unroleItems.length === 0) return;

  if (!env.BOT_TOKEN || !env.GUILD_ID) {
    await addAudit(env.DB, {
      actor_id: mod.discord_id,
      actor_name: mod.username,
      action: 'UNROLE_ROLE_SKIP',
      detail: `记录#${p.id} 涉及拔除身份组，但未配置 BOT_TOKEN/GUILD_ID，已跳过自动身份组操作`,
    });
    return;
  }
  if (!/^\d{6,25}$/.test(p.user_id)) {
    await addAudit(env.DB, {
      actor_id: mod.discord_id,
      actor_name: mod.username,
      action: 'UNROLE_ROLE_SKIP',
      detail: `记录#${p.id} 用户标识 ${p.user_id} 非 Discord 数字 ID，无法自动操作身份组`,
    });
    return;
  }
  const botToken = env.BOT_TOKEN;
  const guildId = env.GUILD_ID;
  const cfg = await getBotConfig(env.DB);
  const notes: string[] = [];
  const removedRoles: string[] = [];
  let addedRole: string | null = null;
  // 执行前快照：只处理本次真正需要变更的身份组，避免到期恢复时误加/误删
  const before = await getMemberRoles(botToken, guildId, p.user_id);
  for (const item of unroleItems) {
    const itemRoles = item.role_id
      ? [item.role_id]
      : [cfg.unrole_role_id, cfg.unrole_role_id2].filter(Boolean);
    const rolesToRemove = itemRoles.length ? itemRoles : env.UNROLE_ROLE_ID ? [env.UNROLE_ROLE_ID] : [];
    for (const rid of rolesToRemove) {
      if (before && !before.has(rid)) { notes.push(`角色 ${rid} 本就不存在，跳过`); continue; }
      const r = await removeMemberRole(botToken, guildId, p.user_id, rid);
      if (r.ok) { removedRoles.push(rid); notes.push(`移除角色 ${rid} 成功`); }
      else notes.push(`移除角色 ${rid} 失败(${r.status})`);
    }
    const grantRole = item.grant_role_id || cfg.violator_role_id || env.VIOLATOR_ROLE_ID;
    if (grantRole) {
      if (before && before.has(grantRole)) { notes.push('违例者角色已存在，跳过'); }
      else {
        const r = await addMemberRole(botToken, guildId, p.user_id, grantRole);
        if (r.ok) { addedRole = grantRole; notes.push(`添加违例者角色 ${grantRole} 成功`); }
        else notes.push(`添加违例者角色 ${grantRole} 失败(${r.status})`);
      }
    }
  }
  // 记录实际移除/添加结果，供到期/结束/撤销后自动恢复
  await recordUnroleRestorePlan(modDb(env), p.id, removedRoles, addedRole);
  await addAudit(env.DB, {
    actor_id: mod.discord_id,
    actor_name: mod.username,
    action: 'UNROLE_ROLE_APPLY',
    detail:
      notes.length > 0
        ? `记录#${p.id} 用户 ${p.user_name}（${p.user_id}）身份组操作：${notes.join('；')}`
        : `记录#${p.id} 未指定任何角色 ID，已跳过自动身份组操作`,
  });
}

/** 结束/撤销处罚时，尽力反向解除 Discord 侧的真实处罚（禁言/封禁）；拔除身份组由定时任务恢复 */
async function reverseDiscordActions(env: Env, p: Punishment, mod: Moderator): Promise<void> {
  if (!env.BOT_TOKEN || !env.GUILD_ID) return;
  if (!/^\d{6,25}$/.test(p.user_id)) return;
  const notes: string[] = [];
  for (const item of p.items) {
    if (item.type === 'MUTE') {
      const r = await clearMemberTimeout(env.BOT_TOKEN, env.GUILD_ID, p.user_id);
      notes.push('解除禁言' + (r.ok || r.status === 404 ? '成功' : `失败(${r.status})`));
    } else if (item.type === 'CUSTOM' && item.label === '封禁') {
      const r = await unbanMember(env.BOT_TOKEN, env.GUILD_ID, p.user_id);
      notes.push('解除封禁' + (r.ok || r.status === 404 ? '成功' : `失败(${r.status})`));
    }
  }
  if (notes.length > 0) {
    await addAudit(env.DB, {
      actor_id: mod.discord_id,
      actor_name: mod.username,
      action: 'PUNISHMENT_REVERSE',
      detail: `记录#${p.id} 用户 ${p.user_name}（${p.user_id}）反向操作：${notes.join('；')}`,
    });
  }
}

/** GET /api/punishments?type=&status=&q=&moderatorId=&page=&pageSize= */
export async function handleList(request: Request, env: Env): Promise<Response> {
  const s = await getSession(request, env);
  if (!s.ok) return jsonError(s.reason === 'unauthorized' ? 403 : 401, s.reason === 'unauthorized' ? '无管理权限' : '未登录');

  const url = new URL(request.url);
  const { items, total } = await listPunishments(
    modDb(env),
    {
      type: url.searchParams.get('type') ?? undefined,
      status: url.searchParams.get('status') ?? undefined,
      q: url.searchParams.get('q')?.trim() || undefined,
      moderatorId: url.searchParams.get('moderatorId') ?? undefined,
      page: Math.max(1, parseInt(url.searchParams.get('page') ?? '1', 10) || 1),
      pageSize: Math.min(100, Math.max(1, parseInt(url.searchParams.get('pageSize') ?? '20', 10) || 20)),
    },
    env.DB,
  );
  return json({ items, total });
}

/** POST /api/punishments { user_id, user_name, reason, items: [{type, duration, unit}] } */
export async function handleCreate(request: Request, env: Env): Promise<Response> {
  const s = await getSession(request, env);
  if (!s.ok) return jsonError(s.reason === 'unauthorized' ? 403 : 401, s.reason === 'unauthorized' ? '无管理权限' : '未登录');
  const mod = s.moderator;

  let b: { user_id?: string; user_name?: string; reason?: string; items?: unknown };
  try {
    b = await body(request);
  } catch {
    return jsonError(400, '请求体格式错误');
  }

  const userId = b.user_id?.trim() ?? '';
  const userName = b.user_name?.trim() ?? '';
  const reason = b.reason?.trim() ?? '';

  // 标识符校验：Discord 数字 ID 或文字形式 ID（用户名）均可
  if (!/^[\w.-]{3,40}$/.test(userId)) return jsonError(400, '用户标识格式不正确：请输入 Discord 数字 ID 或用户名（3-40 位字母/数字/_ - .）');
  if (!userName) return jsonError(400, '请填写用户名');
  if (!reason) return jsonError(400, '请填写处罚原因');
  const v = validateItems(b.items);
  if (v.error) return jsonError(400, v.error);

  const p = await insertPunishment(
    modDb(env),
    {
      user_id: userId,
      user_name: userName,
      reason,
      moderator_id: mod.discord_id,
      moderator_name: mod.username,
      items: v.items!,
    },
    env.DB,
  );
  await upsertUser(env.DB, { discord_id: userId, username: userName });
  await addAudit(env.DB, {
    actor_id: mod.discord_id,
    actor_name: mod.username,
    action: 'PUNISHMENT_CREATE',
    detail: `新增处罚记录：#${p.id} 用户 ${userName}（${userId}）处罚：${itemsText(p.items)} 原因：${reason}`,
  });
  // 注意：网页端「新增处罚」只做记录登记，不在 Discord 执行；实际处罚请使用 /处罚 指令。
  // 通知管理频道（失败不影响主流程）
  notifyPunishmentCreated(env, p).catch(() => {});
  return json({ item: p }, 201);
}

/** POST /api/punishments/:id/end — 确认处罚已结束（任意管理员） */
export async function handleEnd(request: Request, env: Env, id: number): Promise<Response> {
  const s = await getSession(request, env);
  if (!s.ok) return jsonError(s.reason === 'unauthorized' ? 403 : 401, s.reason === 'unauthorized' ? '无管理权限' : '未登录');
  const mod = s.moderator;

  const p = await endPunishment(
    modDb(env),
    id,
    {
      moderator_id: mod.discord_id,
      moderator_name: mod.username,
    },
    env.DB,
  );
  if (!p) return jsonError(404, '记录不存在或已结束/已撤销');

  await addAudit(env.DB, {
    actor_id: mod.discord_id,
    actor_name: mod.username,
    action: 'PUNISHMENT_END',
    detail: `确认处罚结束：#${p.id} 用户 ${p.user_name}（${p.user_id}）处罚：${itemsText(p.items)}`,
  });
  await reverseDiscordActions(env, p, mod);
  notifyPunishmentEnded(env, p).catch(() => {});
  return json({ item: p });
}

/** POST /api/punishments/:id/revoke { reason } */
export async function handleRevoke(request: Request, env: Env, id: number): Promise<Response> {
  const s = await getSession(request, env);
  if (!s.ok) return jsonError(s.reason === 'unauthorized' ? 403 : 401, s.reason === 'unauthorized' ? '无管理权限' : '未登录');
  const mod = s.moderator;

  let reason = '';
  try {
    const b = (await body<{ reason?: string }>(request));
    reason = b.reason?.trim() ?? '';
  } catch {
    return jsonError(400, '请求体格式错误');
  }
  if (!reason) return jsonError(400, '请填写撤销理由');

  const p = await revokePunishment(
    modDb(env),
    id,
    {
      moderator_id: mod.discord_id,
      moderator_name: mod.username,
      reason,
    },
    env.DB,
  );
  if (!p) return jsonError(404, '记录不存在或已撤销');

  await addAudit(env.DB, {
    actor_id: mod.discord_id,
    actor_name: mod.username,
    action: 'PUNISHMENT_REVOKE',
    detail: `撤销处罚记录：#${p.id} 用户 ${p.user_name}（${p.user_id}）理由：${reason}`,
  });
  await reverseDiscordActions(env, p, mod);
  notifyPunishmentRevoked(env, p).catch(() => {});
  return json({ item: p });
}

/** DELETE /api/punishments/:id （仅 owner，物理删除用于误录修复） */
export async function handleDelete(request: Request, env: Env, id: number): Promise<Response> {
  const s = await getSession(request, env);
  if (!s.ok) return jsonError(s.reason === 'unauthorized' ? 403 : 401, s.reason === 'unauthorized' ? '无管理权限' : '未登录');
  if (s.moderator.role !== 'owner') return jsonError(403, '仅 owner 可删除记录');
  const mod = s.moderator;

  const p = await getPunishment(modDb(env), id, env.DB);
  if (!p) return jsonError(404, '记录不存在');
  const pendingRestore = (p.items || []).some((i) => i.type === 'UNROLE' && !i.restored_at);
  if (p.status === 'ACTIVE' || pendingRestore) {
    return jsonError(409, '该处罚仍生效或身份组尚未恢复，无法删除（请先结束/撤销并等待恢复）');
  }

  await deletePunishment(modDb(env), id);
  await addAudit(env.DB, {
    actor_id: mod.discord_id,
    actor_name: mod.username,
    action: 'PUNISHMENT_DELETE',
    detail: `删除处罚记录：#${p.id} 用户 ${p.user_name}（${p.user_id}）处罚：${itemsText(p.items)}`,
  });
  return json({ ok: true });
}
