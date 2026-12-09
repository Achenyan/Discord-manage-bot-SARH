/** 资历系统后台接口：全局配置、抽奖奖品、商店商品、账户/流水、发放失败待办
 *  - 配置与增删改：仅 owner
 *  - 查看账户/流水/待办、手动补发：任意管理员
 */
import { getSession, json, jsonError } from '../auth';
import { addAudit } from '../db';
import { getMemberRoles } from '../discord';
import {
  getSeniorityConfig,
  setSeniorityConfig,
  listPrizes,
  listShopItems,
  listAccounts,
  getLedger,
  listGrants,
  listPending,
  retryPending,
  testGrantToUser,
} from '../seniority';
import type { Env } from '../types';

const ID_RE = /^\d{6,25}$/;

async function requireOwner(request: Request, env: Env) {
  const s = await getSession(request, env);
  if (!s.ok) return { ok: false as const, res: jsonError(s.reason === 'unauthorized' ? 403 : 401, s.reason === 'unauthorized' ? '无管理权限' : '未登录') };
  if (s.moderator.role !== 'owner') return { ok: false as const, res: jsonError(403, '仅 owner 可修改资历配置') };
  return { ok: true as const, mod: s.moderator };
}
async function requireAdmin(request: Request, env: Env) {
  const s = await getSession(request, env);
  if (!s.ok) return { ok: false as const, res: jsonError(s.reason === 'unauthorized' ? 403 : 401, s.reason === 'unauthorized' ? '无管理权限' : '未登录') };
  return { ok: true as const, mod: s.moderator };
}

function guildId(env: Env): string {
  return env.GUILD_ID ?? '';
}

function numOrNull(v: unknown): number | null {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = parseInt(String(v), 10);
  return Number.isFinite(n) ? n : null;
}

/** GET /api/seniority/config —— 读取配置 + 奖品 + 商品 + 登记人数 */
export async function handleGetConfig(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return g.res;
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  const [config, prizes, items, modRow] = await Promise.all([
    getSeniorityConfig(env.DB, gid),
    listPrizes(env.DB, gid),
    listShopItems(env.DB, gid),
    env.DB.prepare('SELECT COUNT(*) AS n FROM moderators').first<{ n: number }>(),
  ]);
  return json({ config, prizes, items, test_recipient_count: modRow?.n ?? 0 });
}

/** PUT /api/seniority/config */
export async function handleSaveConfig(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return g.res;
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  let b: Record<string, unknown>;
  try {
    b = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonError(400, '请求体格式错误');
  }
  const permRole = String(b.permission_role_id ?? '').trim();
  if (permRole && !ID_RE.test(permRole)) return jsonError(400, '使用身份组 ID 格式不正确（应为数字 ID）');
  const announce = String(b.announce_channel_id ?? '').trim();
  if (announce && !ID_RE.test(announce)) return jsonError(400, '公告频道 ID 格式不正确（应为数字 ID）');
  const checkinAmount = numOrNull(b.checkin_amount);
  if (checkinAmount === null || checkinAmount < 0) return jsonError(400, '签到资历必须为非负整数');
  const lotteryCost = numOrNull(b.lottery_cost);
  if (lotteryCost === null || lotteryCost < 0) return jsonError(400, '抽奖消耗必须为非负整数');
  const timezone = String(b.timezone ?? 'Asia/Shanghai').trim() || 'Asia/Shanghai';
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: timezone });
  } catch {
    return jsonError(400, '时区无效（示例：Asia/Shanghai）');
  }
  const current = await getSeniorityConfig(env.DB, gid);
  let newTestMode = current.test_mode;
  if (b.test_mode !== undefined) {
    const v = b.test_mode;
    newTestMode = v === true || v === 1 || v === '1' || v === 'true' ? 1 : 0;
  }

  // 签到奖励配置（未传字段则保留原值，避免旧客户端误清）
  const pickInt = (raw: unknown, fallback: number): number | null => {
    if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
    const n = Number(raw);
    return Number.isInteger(n) && n >= 0 && n <= 100000000 ? n : null;
  };
  const firstReward = pickInt(b.first_checkin_reward, current.first_checkin_reward);
  if (firstReward === null) return jsonError(400, '首次签到奖励必须为非负整数');
  const activityReward = pickInt(b.activity_checkin_reward, current.activity_checkin_reward);
  if (activityReward === null) return jsonError(400, '活动签到奖励必须为非负整数');
  const activityName = (b.activity_name === undefined ? current.activity_name : String(b.activity_name ?? '')).trim();
  const activityBlessing = (b.activity_blessing === undefined ? current.activity_blessing : String(b.activity_blessing ?? '')).trim();
  if (activityName.length > 40) return jsonError(400, '活动名称不超过 40 字');
  if (activityBlessing.length > 200) return jsonError(400, '活动祝福文案不超过 200 字');
  const pickTime = (raw: unknown, fallback: number | null): number | null | 'INVALID' => {
    if (raw === undefined) return fallback;
    if (raw === null || String(raw).trim() === '') return null;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 'INVALID';
  };
  const actStart = pickTime(b.activity_start, current.activity_start);
  if (actStart === 'INVALID') return jsonError(400, '活动开始时间无效');
  const actEnd = pickTime(b.activity_end, current.activity_end);
  if (actEnd === 'INVALID') return jsonError(400, '活动结束时间无效');
  if (actStart != null && actEnd != null && actStart >= actEnd) return jsonError(400, '活动结束时间必须晚于开始时间');
  if (activityReward > 0) {
    if (!activityName) return jsonError(400, '活动奖励大于 0 时，活动名称必填');
    if (!activityBlessing) return jsonError(400, '活动奖励大于 0 时，活动祝福文案必填');
    if (actStart == null || actEnd == null) return jsonError(400, '活动奖励大于 0 时，活动开始/结束时间必填');
  }

  await setSeniorityConfig(env.DB, {
    guild_id: gid,
    permission_role_id: permRole,
    checkin_amount: checkinAmount,
    timezone,
    lottery_cost: lotteryCost,
    announce_channel_id: announce,
    test_mode: newTestMode,
    first_checkin_reward: firstReward,
    activity_checkin_reward: activityReward,
    activity_name: activityName,
    activity_blessing: activityBlessing,
    activity_start: actStart,
    activity_end: actEnd,
  });
  if (newTestMode !== current.test_mode) {
    await addAudit(env.DB, {
      actor_id: g.mod.discord_id,
      actor_name: g.mod.username,
      action: 'SENIORITY_TEST_MODE_UPDATE',
      detail: `${g.mod.username}（${g.mod.discord_id}）${newTestMode === 1 ? '开启' : '关闭'}资历测试模式`,
    });
  }
  const rewardChanged =
    firstReward !== current.first_checkin_reward ||
    activityReward !== current.activity_checkin_reward ||
    activityName !== current.activity_name ||
    activityBlessing !== current.activity_blessing ||
    actStart !== current.activity_start ||
    actEnd !== current.activity_end;
  if (rewardChanged) {
    await addAudit(env.DB, {
      actor_id: g.mod.discord_id,
      actor_name: g.mod.username,
      action: 'SENIORITY_CHECKIN_REWARD_UPDATE',
      detail: `更新签到奖励：首次=${firstReward}、活动=${activityReward}、活动名=${activityName || '空'}、开始=${actStart ?? '空'}、结束=${actEnd ?? '空'}（操作者 ${g.mod.username}）`,
    });
  }
  return json({ ok: true, test_mode: newTestMode });
}

/** POST /api/seniority/prizes —— 新建或更新（带 id 即更新） */
export async function handleSavePrize(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return g.res;
  const gid = guildId(env);
  let b: Record<string, unknown>;
  try {
    b = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonError(400, '请求体格式错误');
  }
  const id = numOrNull(b.id);
  const name = String(b.name ?? '').trim();
  const roleRaw = String(b.role_id ?? '').trim();
  const roleId: string | null = roleRaw === '' ? null : roleRaw; // 留空 = 未中奖（不发放身份组）
  const weight = numOrNull(b.weight);
  const duration = numOrNull(b.duration_minutes);
  const announce = b.announce ? 1 : 0;
  const enabled = b.enabled === undefined ? 1 : b.enabled ? 1 : 0;
  if (!name || name.length > 40) return jsonError(400, '奖品名称必填且不超过 40 字');
  if (roleId && !ID_RE.test(roleId)) return jsonError(400, '奖励身份组 ID 格式不正确（留空表示未中奖）');
  if (weight === null || weight < 0) return jsonError(400, '权重必须为非负整数');
  if (duration !== null && duration <= 0) return jsonError(400, '时长必须为正整数（分钟）或留空表示永久');

  if (id) {
    await env.DB.prepare('UPDATE seniority_lottery_prizes SET name=?, role_id=?, weight=?, duration_minutes=?, announce=?, enabled=? WHERE id=? AND guild_id=?')
      .bind(name, roleId, weight, duration, announce, enabled, id, gid)
      .run();
  } else {
    await env.DB.prepare('INSERT INTO seniority_lottery_prizes (guild_id, name, role_id, weight, duration_minutes, announce, enabled) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(gid, name, roleId, weight, duration, announce, enabled)
      .run();
  }
  return json({ ok: true });
}

/** DELETE /api/seniority/prizes/:id */
export async function handleDeletePrize(request: Request, env: Env, id: number): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return g.res;
  await env.DB.prepare('DELETE FROM seniority_lottery_prizes WHERE id=? AND guild_id=?').bind(id, guildId(env)).run();
  return json({ ok: true });
}

/** POST /api/seniority/items —— 新建或更新商店商品 */
export async function handleSaveItem(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return g.res;
  const gid = guildId(env);
  let b: Record<string, unknown>;
  try {
    b = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonError(400, '请求体格式错误');
  }
  const id = numOrNull(b.id);
  const name = String(b.name ?? '').trim();
  const price = numOrNull(b.price);
  const roleId = String(b.role_id ?? '').trim();
  const duration = numOrNull(b.duration_minutes);
  const perUserLimit = numOrNull(b.per_user_limit);
  const stock = numOrNull(b.stock);
  const announce = b.announce ? 1 : 0;
  const enabled = b.enabled === undefined ? 1 : b.enabled ? 1 : 0;
  if (!name || name.length > 40) return jsonError(400, '商品名称必填且不超过 40 字');
  if (price === null || price < 0) return jsonError(400, '价格必须为非负整数');
  if (!ID_RE.test(roleId)) return jsonError(400, '奖励身份组 ID 格式不正确');
  if (duration !== null && duration <= 0) return jsonError(400, '时长必须为正整数（分钟）或留空表示永久');
  if (perUserLimit !== null && perUserLimit < 0) return jsonError(400, '每人限购必须为非负整数或留空');
  if (stock !== null && stock < 0) return jsonError(400, '库存必须为非负整数或留空');

  if (id) {
    await env.DB.prepare('UPDATE seniority_shop_items SET name=?, price=?, role_id=?, duration_minutes=?, per_user_limit=?, stock=?, announce=?, enabled=? WHERE id=? AND guild_id=?')
      .bind(name, price, roleId, duration, perUserLimit, stock, announce, enabled, id, gid)
      .run();
  } else {
    await env.DB.prepare('INSERT INTO seniority_shop_items (guild_id, name, price, role_id, duration_minutes, per_user_limit, stock, announce, enabled) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(gid, name, price, roleId, duration, perUserLimit, stock, announce, enabled)
      .run();
  }
  return json({ ok: true });
}

/** DELETE /api/seniority/items/:id */
export async function handleDeleteItem(request: Request, env: Env, id: number): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return g.res;
  await env.DB.prepare('DELETE FROM seniority_shop_items WHERE id=? AND guild_id=?').bind(id, guildId(env)).run();
  return json({ ok: true });
}

/** GET /api/seniority/accounts?page= */
export async function handleAccounts(request: Request, env: Env): Promise<Response> {
  const g = await requireAdmin(request, env);
  if (!g.ok) return g.res;
  const url = new URL(request.url);
  const page = Math.max(1, parseInt(url.searchParams.get('page') ?? '1', 10) || 1);
  const pageSize = Math.min(100, Math.max(1, parseInt(url.searchParams.get('pageSize') ?? '20', 10) || 20));
  const { items, total } = await listAccounts(env.DB, guildId(env), pageSize, (page - 1) * pageSize);
  return json({ items, total, page, pageSize });
}

/** GET /api/seniority/ledger?user_id= */
export async function handleLedger(request: Request, env: Env): Promise<Response> {
  const g = await requireAdmin(request, env);
  if (!g.ok) return g.res;
  const url = new URL(request.url);
  const userId = (url.searchParams.get('user_id') ?? '').trim();
  if (!userId) return jsonError(400, '缺少 user_id');
  const gid = guildId(env);
  const [ledger, grants] = await Promise.all([getLedger(env.DB, gid, userId, 50), listGrants(env.DB, gid, userId)]);
  const balance = ledger.length ? (ledger[0] as Record<string, unknown>).balance_after : 0;
  return json({ ledger, grants, balance });
}

/** GET /api/seniority/pending?page= */
export async function handlePending(request: Request, env: Env): Promise<Response> {
  const g = await requireAdmin(request, env);
  if (!g.ok) return g.res;
  const url = new URL(request.url);
  const page = Math.max(1, parseInt(url.searchParams.get('page') ?? '1', 10) || 1);
  const pageSize = Math.min(100, Math.max(1, parseInt(url.searchParams.get('pageSize') ?? '20', 10) || 20));
  const { items, total } = await listPending(env.DB, guildId(env), pageSize, (page - 1) * pageSize);
  return json({ items, total });
}

/** POST /api/seniority/pending/:id/retry */
export async function handleRetryPending(request: Request, env: Env, id: number): Promise<Response> {
  const g = await requireAdmin(request, env);
  if (!g.ok) return g.res;
  const r = await retryPending(env, guildId(env), id);
  return r.ok ? json({ ok: true, message: r.message }) : jsonError(400, r.message);
}

/** POST /api/seniority/test-grant —— 测试模式：向指定用户发放资历（仅 owner） */
export async function handleTestGrant(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return g.res;
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  let b: Record<string, unknown>;
  try {
    b = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonError(400, '请求体格式错误');
  }
  // 发放数量：必须是大于 0 的整数，单次上限 100000
  const rawAmount = b.amount;
  if (typeof rawAmount !== 'number' || !Number.isInteger(rawAmount) || rawAmount <= 0) {
    return jsonError(400, '发放数量必须为大于 0 的整数');
  }
  if (rawAmount > 100000) return jsonError(400, '单次发放数量不能超过 100000');
  // 目标用户：必填、合法 Discord Snowflake 字符串（按字符串处理，不做 Number 转换）
  const rawTarget = b.targetUserId;
  if (typeof rawTarget !== 'string') return jsonError(400, '请选择要发放的用户');
  const targetUserId = rawTarget.trim();
  if (!/^\d{17,20}$/.test(targetUserId)) return jsonError(400, '请选择要发放的用户（Discord 用户 ID 格式不正确）');
  // 测试模式必须开启
  const cfg = await getSeniorityConfig(env.DB, gid);
  if (cfg.test_mode !== 1) return jsonError(400, '请先开启资历测试模式');
  // 若已配置 Bot：确认目标在当前服务器内
  if (env.BOT_TOKEN && env.GUILD_ID) {
    const roles = await getMemberRoles(env.BOT_TOKEN, env.GUILD_ID, targetUserId);
    if (roles === null) return jsonError(400, '目标用户不在当前服务器或无法确认');
  }
  try {
    const r = await testGrantToUser(env, gid, targetUserId, rawAmount, { discord_id: g.mod.discord_id, username: g.mod.username });
    return json({ ok: true, ...r });
  } catch (e) {
    return jsonError(400, e instanceof Error ? e.message : String(e));
  }
}
