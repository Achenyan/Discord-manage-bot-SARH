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
  reorderShopItems,
  listActivities,
  settleActivity,
  getModeratorPerms,
  setModeratorPerms,
  listModeratorPerms,
  normalizePerms,
  SENIORITY_PERMS,
  type SeniorityPerm,
} from '../seniority';
import { listTasks, saveTask, deleteTask, listHeatPushes, confirmHeatPush, rejectHeatPush } from '../tasks';
import type { Env } from '../types';
import { listProps, getPropById } from '../props';
import { listPropEffectTypes } from '../prop-effect-types';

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

/** 资历板块逐人权限：owner 恒可；管理员需被勾选对应权限 */
export async function requireSeniorityPerm(request: Request, env: Env, perm: SeniorityPerm) {
  const s = await getSession(request, env);
  if (!s.ok) return { ok: false as const, res: jsonError(s.reason === 'unauthorized' ? 403 : 401, s.reason === 'unauthorized' ? '无管理权限' : '未登录') };
  if (s.moderator.role === 'owner') return { ok: true as const, mod: s.moderator, canEdit: true, perms: [...SENIORITY_PERMS] as string[] };
  const gid = guildId(env);
  const perms = gid ? await getModeratorPerms(env.DB, gid, s.moderator.discord_id) : [];
  if (!perms.includes(perm)) return { ok: false as const, res: jsonError(403, '无该资历操作权限') };
  return { ok: true as const, mod: s.moderator, canEdit: perm !== 'view', perms };
}

/** 兼容旧调用：查看权限 */
async function requireSeniorityRead(request: Request, env: Env) {
  return requireSeniorityPerm(request, env, 'view');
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
  const g = await requireSeniorityRead(request, env);
  if (!g.ok) return g.res;
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  const [config, prizes, jishiPrizes, items, modRow, props] = await Promise.all([
    getSeniorityConfig(env.DB, gid),
    listPrizes(env.DB, gid),
    listPrizes(env.DB, gid, false, 'JISHI'),
    listShopItems(env.DB, gid),
    env.DB.prepare('SELECT COUNT(*) AS n FROM moderators').first<{ n: number }>(),
    listProps(env.DB, gid),
  ]);
  return json({ config, prizes, jishi_prizes: jishiPrizes, items, props, effect_types: listPropEffectTypes(), test_recipient_count: modRow?.n ?? 0 });
}

/** PUT /api/seniority/config */
export async function handleSaveConfig(request: Request, env: Env): Promise<Response> {
  const g = await requireSeniorityPerm(request, env, 'config');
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
  // 公示公告（允许空串与多行；去首尾空白；≤1500 字）
  const notice = (b.notice_announcement === undefined ? current.notice_announcement : String(b.notice_announcement ?? '')).trim();
  if (notice.length > 1500) return jsonError(400, '公示公告不超过 1500 字');
  // 荣誉柜特权：特权身份组 + 可自由穿脱的指定身份组
  const privRole = (b.wardrobe_priv_role_id === undefined ? current.wardrobe_priv_role_id : String(b.wardrobe_priv_role_id ?? '')).trim();
  if (privRole && !ID_RE.test(privRole)) return jsonError(400, '特权身份组 ID 格式不正确（应为数字 ID）');
  const freeRaw = (b.wardrobe_free_role_ids === undefined ? current.wardrobe_free_role_ids : String(b.wardrobe_free_role_ids ?? ''));
  const freeIds = freeRaw.split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);
  for (const id of freeIds) if (!ID_RE.test(id)) return jsonError(400, '指定身份组 ID 格式不正确（应为数字 ID）');
  if (freeIds.length > 100) return jsonError(400, '指定身份组最多 100 个');
  const freeStr = freeIds.join(',');
  const access = (b.seniority_access === undefined ? current.seniority_access || 'OWNER' : String(b.seniority_access || 'OWNER')).toUpperCase();
  if (access !== 'OWNER' && access !== 'ADMIN') return jsonError(400, '可访问权限只能是 OWNER 或 ADMIN');
  // 红包系统
  const rpEnabled = b.red_packet_enabled === undefined ? current.red_packet_enabled : b.red_packet_enabled ? 1 : 0;
  const rpDaily = b.red_packet_daily_limit === undefined ? current.red_packet_daily_limit : numOrNull(b.red_packet_daily_limit) ?? 0;
  if (!Number.isInteger(rpDaily) || rpDaily < 0 || rpDaily > 99) return jsonError(400, '每天最多发红包数须为 0-99 的整数（0=不限）');
  const rpMaxCount = b.red_packet_max_count === undefined ? current.red_packet_max_count : numOrNull(b.red_packet_max_count) ?? 99;
  if (!Number.isInteger(rpMaxCount) || rpMaxCount < 1 || rpMaxCount > 99) return jsonError(400, '红包个数上限须为 1-99 的整数');
  const rpMaxAmount = b.red_packet_max_amount === undefined ? current.red_packet_max_amount : numOrNull(b.red_packet_max_amount) ?? 1000;
  if (!Number.isInteger(rpMaxAmount) || rpMaxAmount < 1 || rpMaxAmount > 1000) return jsonError(400, '红包金额上限须为 1-1000 的整数');
  const rpRemarks = (b.red_packet_default_remarks === undefined ? current.red_packet_default_remarks : String(b.red_packet_default_remarks ?? '')).trim();
  const rpRemarkList = rpRemarks.split('|').map((s) => s.trim()).filter(Boolean);
  if (rpRemarks.length > 60) return jsonError(400, '默认备注不超过 60 字');
  if (rpRemarkList.length > 3) return jsonError(400, '默认备注最多 3 条（用 | 分隔）');
  const luckyRole = (b.red_packet_lucky_role_id === undefined ? current.red_packet_lucky_role_id : String(b.red_packet_lucky_role_id ?? '')).trim();
  if (luckyRole && !ID_RE.test(luckyRole)) return jsonError(400, '手气王身份组 ID 格式不正确');
  const luckyMinutes = b.red_packet_lucky_duration_minutes === undefined ? current.red_packet_lucky_duration_minutes : numOrNull(b.red_packet_lucky_duration_minutes) ?? 0;
  if (!Number.isInteger(luckyMinutes) || luckyMinutes < 0 || luckyMinutes > 525600) return jsonError(400, '手气王时长须为 0-525600 的整数（分钟）');
  // 红包鸡屎位：身份组 + 时长（身份组留空 = 不能塞鸡屎）
  const jishiRole = (b.rp_jishi_role_id === undefined ? current.rp_jishi_role_id : String(b.rp_jishi_role_id ?? '')).trim();
  if (jishiRole && !ID_RE.test(jishiRole)) return jsonError(400, '红包鸡屎身份组 ID 格式不正确');
  const jishiMinutes = b.rp_jishi_duration_minutes === undefined ? current.rp_jishi_duration_minutes : numOrNull(b.rp_jishi_duration_minutes) ?? 0;
  if (!Number.isInteger(jishiMinutes) || jishiMinutes < 0 || jishiMinutes > 525600) return jsonError(400, '红包鸡屎身份组时长须为 0-525600 的整数（分钟）');
  // 红包鸡屎位奖励斤数（默认 0.5；0 = 只给身份组不给鸡屎）
  const jishiReward = b.rp_jishi_reward === undefined ? current.rp_jishi_reward : numOrNull(b.rp_jishi_reward) ?? 0.5;
  if (!Number.isFinite(jishiReward) || jishiReward < 0 || jishiReward > 100) return jsonError(400, '红包鸡屎奖励须为 0-100 斤');
  const rpFeeThreshold = b.red_packet_fee_threshold === undefined ? current.red_packet_fee_threshold : numOrNull(b.red_packet_fee_threshold) ?? 0;
  if (!Number.isInteger(rpFeeThreshold) || rpFeeThreshold < 0 || rpFeeThreshold > 1000) return jsonError(400, '红包手续费起征金额须为 0-1000 的整数');
  const rpFeePercent = b.red_packet_fee_percent === undefined ? current.red_packet_fee_percent : numOrNull(b.red_packet_fee_percent) ?? 0;
  if (!Number.isInteger(rpFeePercent) || rpFeePercent < 0 || rpFeePercent > 100) return jsonError(400, '红包手续费比例须为 0-100 的整数（%）');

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
    notice_announcement: notice,
    wardrobe_priv_role_id: privRole,
    wardrobe_free_role_ids: freeStr,
    seniority_access: access,
    red_packet_enabled: rpEnabled,
    red_packet_daily_limit: rpDaily,
    red_packet_max_count: rpMaxCount,
    red_packet_max_amount: rpMaxAmount,
    red_packet_default_remarks: rpRemarks,
    red_packet_lucky_role_id: luckyRole,
    red_packet_lucky_duration_minutes: luckyMinutes,
    rp_jishi_role_id: jishiRole,
    rp_jishi_duration_minutes: jishiMinutes,
    rp_jishi_reward: Math.round(jishiReward * 100) / 100,
    red_packet_fee_threshold: rpFeeThreshold,
    red_packet_fee_percent: rpFeePercent,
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
  if (notice !== current.notice_announcement) {
    await addAudit(env.DB, {
      actor_id: g.mod.discord_id,
      actor_name: g.mod.username,
      action: 'SENIORITY_NOTICE_UPDATE',
      detail: `公示公告已更新（长度 ${notice.length}；操作者 ${g.mod.username}）`,
    });
  }
  return json({ ok: true, test_mode: newTestMode });
}

/** POST /api/seniority/prizes —— 新建或更新（带 id 即更新） */
export async function handleSavePrize(request: Request, env: Env): Promise<Response> {
  const g = await requireSeniorityPerm(request, env, 'prize');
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
  const pool = String(b.pool ?? 'ZILI').toUpperCase() === 'JISHI' ? 'JISHI' : 'ZILI';
  // 抽中该奖品额外给多少斤鸡屎（0 = 不给）
  const jishiAmount = b.jishi_amount === undefined || b.jishi_amount === null || String(b.jishi_amount).trim() === '' ? 0 : Number(b.jishi_amount);
  if (!Number.isFinite(jishiAmount) || jishiAmount < 0 || jishiAmount > 1000) return jsonError(400, '鸡屎数量须为 0-1000 斤');

  // 奖品类别：ROLE=奖励身份组（默认）/ PROP=道具
  const prizeType: 'ROLE' | 'PROP' = b.prize_type === 'PROP' ? 'PROP' : 'ROLE';
  let propId = 0;
  let propQuantity = 1;
  if (prizeType === 'PROP') {
    const pid = numOrNull(b.prop_id);
    const qty = numOrNull(b.prop_quantity) ?? 1;
    if (!pid || pid <= 0) return jsonError(400, '道具奖品必须选择道具');
    if (!Number.isInteger(qty) || qty < 1 || qty > 1000000) return jsonError(400, '道具数量须为 1-1000000 的整数');
    const prop = await getPropById(env.DB, gid, pid);
    if (!prop) return jsonError(400, '所选道具不存在');
    propId = pid;
    propQuantity = qty;
  }
  const roleIdForSave: string | null = prizeType === 'PROP' ? null : roleId;
  const durationForSave = prizeType === 'PROP' ? null : duration;

  if (id) {
    await env.DB.prepare('UPDATE seniority_lottery_prizes SET name=?, role_id=?, weight=?, duration_minutes=?, announce=?, enabled=?, jishi_amount=?, pool=?, prize_type=?, prop_id=?, prop_quantity=? WHERE id=? AND guild_id=?')
      .bind(name, roleIdForSave, weight, durationForSave, announce, enabled, Math.round(jishiAmount * 100) / 100, pool, prizeType, propId, propQuantity, id, gid)
      .run();
  } else {
    await env.DB.prepare('INSERT INTO seniority_lottery_prizes (guild_id, name, role_id, weight, duration_minutes, announce, enabled, jishi_amount, pool, prize_type, prop_id, prop_quantity) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(gid, name, roleIdForSave, weight, durationForSave, announce, enabled, Math.round(jishiAmount * 100) / 100, pool, prizeType, propId, propQuantity)
      .run();
  }
  return json({ ok: true });
}

/** DELETE /api/seniority/prizes/:id */
export async function handleDeletePrize(request: Request, env: Env, id: number): Promise<Response> {
  const g = await requireSeniorityPerm(request, env, 'prize');
  if (!g.ok) return g.res;
  await env.DB.prepare('DELETE FROM seniority_lottery_prizes WHERE id=? AND guild_id=?').bind(id, guildId(env)).run();
  return json({ ok: true });
}

/** PUT /api/seniority/prizes/weights —— 高级模式：批量保存权重 */
export async function handleSavePrizeWeights(request: Request, env: Env): Promise<Response> {
  const g = await requireSeniorityPerm(request, env, 'prize');
  if (!g.ok) return g.res;
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  let b: Record<string, unknown>;
  try {
    b = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonError(400, '请求体格式错误');
  }
  const pool = String(b.pool ?? 'ZILI').toUpperCase() === 'JISHI' ? 'JISHI' : 'ZILI';
  const list = Array.isArray(b.weights) ? b.weights : null;
  if (!list || !list.length) return jsonError(400, 'weights 不能为空');
  if (list.length > 100) return jsonError(400, '一次最多保存 100 个奖品');
  const stmts: D1PreparedStatement[] = [];
  const seen = new Set<number>();
  for (const raw of list) {
    const item = (raw || {}) as Record<string, unknown>;
    const id = numOrNull(item.id);
    const weight = numOrNull(item.weight);
    if (id === null || id <= 0) return jsonError(400, '奖品 ID 无效');
    if (seen.has(id)) return jsonError(400, '奖品 ID 重复');
    seen.add(id);
    if (weight === null || weight < 0 || weight > 1000000) return jsonError(400, '权重必须为 0-1000000 的整数');
    stmts.push(env.DB.prepare('UPDATE seniority_lottery_prizes SET weight = ? WHERE id = ? AND guild_id = ?').bind(weight, id, gid));
  }
  await env.DB.batch(stmts);
  await addAudit(env.DB, {
    actor_id: g.mod.discord_id,
    actor_name: g.mod.username,
    action: 'LOTTERY_WEIGHT_BATCH',
    detail: `批量调整 ${stmts.length} 个抽奖奖品权重`,
  });
  const prizes = await listPrizes(env.DB, gid, false, pool);
  return json({ ok: true, prizes });
}

/** POST /api/seniority/items —— 新建或更新商店商品 */
export async function handleSaveItem(request: Request, env: Env): Promise<Response> {
  const g = await requireSeniorityPerm(request, env, 'shop');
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
  const itemType = b.item_type === 'INCOME_CARD' ? 'INCOME_CARD' : b.item_type === 'PROP' ? 'PROP' : 'ROLE';
  let roleId = String(b.role_id ?? '').trim();
  const duration = numOrNull(b.duration_minutes);
  const perUserLimit = numOrNull(b.per_user_limit);
  const stock = numOrNull(b.stock);
  const dailyIncome = numOrNull(b.daily_income) ?? 0;
  const settleText = String(b.settle_text ?? '').trim();
  const cardDays = numOrNull(b.card_days) ?? 0;
  const restockTo = numOrNull(b.restock_to) ?? 0;
  const limitResetHours = numOrNull(b.limit_reset_hours) ?? 0;
  const announce = b.announce ? 1 : 0;
  const enabled = b.enabled === undefined ? 1 : b.enabled ? 1 : 0;
  // 商品名称放宽字数上限：允许带自定义表情标签（<:名字:ID> / <a:名字:ID>，一个标签本身就占 20+ 字符）
  if (!name || name.length > 200) return jsonError(400, '商品名称必填（最多 200 字符，可含 <:名字:ID> 自定义表情）');
  if (price === null || price < 0) return jsonError(400, '资历价格必须为非负整数（只收鸡屎就填 0）');
  if (itemType === 'ROLE') {
    if (!ID_RE.test(roleId)) return jsonError(400, '奖励身份组 ID 格式不正确');
  } else {
    roleId = ''; // 延迟收益卡 / 道具商品不发放身份组（列 NOT NULL，存空串）
  }
  // 道具商品：必须选择一个已存在的道具 + 正整数数量
  let propId = 0;
  let propQuantity = 1;
  if (itemType === 'PROP') {
    const pid = numOrNull(b.prop_id);
    const qty = numOrNull(b.prop_quantity) ?? 1;
    if (!pid || pid <= 0) return jsonError(400, '道具商品必须选择道具');
    if (!Number.isInteger(qty) || qty < 1 || qty > 1000000) return jsonError(400, '道具数量须为 1-1000000 的整数');
    const prop = await getPropById(env.DB, gid, pid);
    if (!prop) return jsonError(400, '所选道具不存在');
    propId = pid;
    propQuantity = qty;
  }
  if (duration !== null && duration <= 0) return jsonError(400, '时长必须为正整数（分钟）或留空表示永久');
  // 该商品的鸡屎价格（斤，0 = 不收鸡屎）
  const jishiPrice = b.jishi_price === undefined || b.jishi_price === null || String(b.jishi_price).trim() === '' ? 0 : Number(b.jishi_price);
  if (!Number.isFinite(jishiPrice) || jishiPrice < 0 || jishiPrice > 100000) return jsonError(400, '鸡屎价格须为 0-100000 斤');
  if (price <= 0 && jishiPrice <= 0) return jsonError(400, '资历价格与鸡屎价格不能都为 0（否则等于免费）');
  if (perUserLimit !== null && perUserLimit < 0) return jsonError(400, '每人限购必须为非负整数或留空');
  if (stock !== null && stock < 0) return jsonError(400, '库存必须为非负整数或留空');
  if (!Number.isInteger(dailyIncome) || dailyIncome < 0) return jsonError(400, '每日收益必须为非负整数');
  if (!Number.isInteger(cardDays) || cardDays < 0) return jsonError(400, '有效期天数必须为非负整数（0=长期）');
  if (settleText.length > 300) return jsonError(400, '结算文案不超过 300 字');
  if (!Number.isInteger(restockTo) || restockTo < 0) return jsonError(400, '补货值必须为非负整数（0=未设置）');
  if (!Number.isInteger(limitResetHours) || limitResetHours < 0 || limitResetHours > 8760) return jsonError(400, '限购刷新时间须为 0-8760 的整数（小时，0=终身）');

  const durationForSave = itemType === "ROLE" ? duration : null;
  if (id) {
    await env.DB.prepare("UPDATE seniority_shop_items SET name=?, price=?, jishi_price=?, role_id=?, duration_minutes=?, per_user_limit=?, stock=?, announce=?, enabled=?, item_type=?, daily_income=?, settle_text=?, card_days=?, restock_to=?, limit_reset_hours=?, prop_id=?, prop_quantity=? WHERE id=? AND guild_id=? AND shop_key='seniority'")
      .bind(name, price, Math.round(jishiPrice * 100) / 100, roleId, durationForSave, perUserLimit, stock, announce, enabled, itemType, dailyIncome, settleText, cardDays, restockTo, limitResetHours, propId, propQuantity, id, gid)
      .run();
  } else {
    await env.DB.prepare('INSERT INTO seniority_shop_items (guild_id, name, price, jishi_price, role_id, duration_minutes, per_user_limit, stock, announce, enabled, sort_order, item_type, daily_income, settle_text, card_days, restock_to, limit_reset_hours, prop_id, prop_quantity) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM seniority_shop_items WHERE guild_id = ?), ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(gid, name, price, Math.round(jishiPrice * 100) / 100, roleId, durationForSave, perUserLimit, stock, announce, enabled, gid, itemType, dailyIncome, settleText, cardDays, restockTo, limitResetHours, propId, propQuantity)
      .run();
  }
  return json({ ok: true });
}

/** DELETE /api/seniority/items/:id */
export async function handleDeleteItem(request: Request, env: Env, id: number): Promise<Response> {
  const g = await requireSeniorityPerm(request, env, 'shop');
  if (!g.ok) return g.res;
  await env.DB.prepare("DELETE FROM seniority_shop_items WHERE id=? AND guild_id=? AND shop_key='seniority'").bind(id, guildId(env)).run();
  return json({ ok: true });
}

/** POST /api/seniority/items/:id/restock —— 把商品库存补到「补货值」 */
export async function handleRestockItem(request: Request, env: Env, id: number): Promise<Response> {
  const g = await requireSeniorityPerm(request, env, 'shop');
  if (!g.ok) return g.res;
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  const item = await env.DB
    .prepare("SELECT id, name, restock_to FROM seniority_shop_items WHERE id = ? AND guild_id = ? AND shop_key='seniority'")
    .bind(id, gid)
    .first<{ id: number; name: string; restock_to: number }>();
  if (!item) return jsonError(404, '商品不存在');
  if (!item.restock_to || item.restock_to <= 0) return jsonError(400, '该商品未设置补货值，请先编辑商品填写「补货值」');
  await env.DB.prepare("UPDATE seniority_shop_items SET stock = ? WHERE id = ? AND guild_id = ? AND shop_key='seniority'").bind(item.restock_to, id, gid).run();
  await addAudit(env.DB, {
    actor_id: g.mod.discord_id,
    actor_name: g.mod.username,
    action: 'SHOP_ITEM_RESTOCK',
    detail: `补货商品「${item.name}」（#${id}）至库存 ${item.restock_to}`,
  });
  return json({ ok: true, id, name: item.name, stock: item.restock_to });
}

/** PUT /api/seniority/shop/reorder —— 保存商品拖拽排序（仅 owner，完整有序 ID 集合） */
export async function handleReorderShop(request: Request, env: Env): Promise<Response> {
  const g = await requireSeniorityPerm(request, env, 'shop');
  if (!g.ok) return g.res;
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  let b: Record<string, unknown>;
  try {
    b = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonError(400, '请求体格式错误');
  }
  const raw = b.item_ids ?? b.itemIds;
  if (!Array.isArray(raw) || raw.length === 0) return jsonError(400, 'item_ids 必须为非空数组');
  const ids = raw.map((x) => Number(x));
  if (ids.some((n) => !Number.isInteger(n))) return jsonError(400, '商品 ID 必须为整数');
  const r = await reorderShopItems(env.DB, gid, ids);
  if (!r.ok) return jsonError(400, r.error || '排序保存失败');
  await addAudit(env.DB, {
    actor_id: g.mod.discord_id,
    actor_name: g.mod.username,
    action: 'SHOP_ITEM_REORDER',
    detail: `重排商店商品顺序：${ids.join(',')}（操作者 ${g.mod.username}，服务器 ${gid}）`,
  });
  const items = await listShopItems(env.DB, gid);
  return json({ ok: true, items });
}

/** GET /api/seniority/accounts?page= */
export async function handleAccounts(request: Request, env: Env): Promise<Response> {
  const g = await requireSeniorityRead(request, env);
  if (!g.ok) return g.res;
  const url = new URL(request.url);
  const page = Math.max(1, parseInt(url.searchParams.get('page') ?? '1', 10) || 1);
  const pageSize = Math.min(100, Math.max(1, parseInt(url.searchParams.get('pageSize') ?? '20', 10) || 20));
  const { items, total } = await listAccounts(env.DB, guildId(env), pageSize, (page - 1) * pageSize);
  return json({ items, total, page, pageSize });
}

/** GET /api/seniority/ledger?user_id= */
export async function handleLedger(request: Request, env: Env): Promise<Response> {
  const g = await requireSeniorityRead(request, env);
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
  const g = await requireSeniorityRead(request, env);
  if (!g.ok) return g.res;
  const url = new URL(request.url);
  const page = Math.max(1, parseInt(url.searchParams.get('page') ?? '1', 10) || 1);
  const pageSize = Math.min(100, Math.max(1, parseInt(url.searchParams.get('pageSize') ?? '20', 10) || 20));
  const { items, total } = await listPending(env.DB, guildId(env), pageSize, (page - 1) * pageSize);
  return json({ items, total });
}

/** POST /api/seniority/pending/:id/retry */
export async function handleRetryPending(request: Request, env: Env, id: number): Promise<Response> {
  const g = await requireSeniorityPerm(request, env, 'pending');
  if (!g.ok) return g.res;
  const r = await retryPending(env, guildId(env), id);
  return r.ok ? json({ ok: true, message: r.message }) : jsonError(400, r.message);
}

/** POST /api/seniority/test-grant —— 测试模式：向指定用户发放资历（仅 owner） */
export async function handleTestGrant(request: Request, env: Env): Promise<Response> {
  const g = await requireSeniorityPerm(request, env, 'test');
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
  if (!/^(?:\d{17,20}|acy-owner|acy_[0-9a-f]{24})$/i.test(targetUserId)) return jsonError(400, '请选择要发放的用户（Discord 用户 ID 或 acy 测试账号 ID 格式不正确）');
  // 测试模式必须开启
  const cfg = await getSeniorityConfig(env.DB, gid);
  if (cfg.test_mode !== 1) return jsonError(400, '请先开启资历测试模式');
  // 若已配置 Bot：确认目标在当前服务器内
  if (env.BOT_TOKEN && env.GUILD_ID) {
    const roles = await getMemberRoles(env.BOT_TOKEN, env.GUILD_ID, targetUserId);
    if (roles === null) return jsonError(400, '目标用户不在当前服务器或无法确认');
  }
  const currencyRaw = String(b.currency ?? 'ZILI').trim().toUpperCase();
  const currency = currencyRaw === 'JISHI' ? 'JISHI' : 'ZILI';
  try {
    const r = await testGrantToUser(env, gid, targetUserId, rawAmount, { discord_id: g.mod.discord_id, username: g.mod.username }, currency);
    return json({ ok: true, ...r });
  } catch (e) {
    return jsonError(400, e instanceof Error ? e.message : String(e));
  }
}

/** GET /api/seniority/activities —— 活动列表 */
export async function handleListActivities(request: Request, env: Env): Promise<Response> {
  const g = await requireSeniorityRead(request, env);
  if (!g.ok) return g.res;
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  return json({ items: await listActivities(env.DB, gid) });
}

/** POST /api/seniority/activities —— 新建或更新活动（带 id 即更新） */
export async function handleSaveActivity(request: Request, env: Env): Promise<Response> {
  const g = await requireSeniorityPerm(request, env, 'activity');
  if (!g.ok) return g.res;
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  let b: Record<string, unknown>;
  try {
    b = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonError(400, '请求体格式错误');
  }
  const id = numOrNull(b.id);
  const title = String(b.title ?? '').trim();
  const targetRole = String(b.target_role_id ?? '').trim();
  const rewardRole = String(b.reward_role_id ?? '').trim();
  const rewardMinutes = numOrNull(b.reward_duration_minutes);
  const startAt = numOrNull(b.start_at);
  const endAt = numOrNull(b.end_at);
  if (title.length > 40) return jsonError(400, '活动标题不超过 40 字');
  if (!ID_RE.test(targetRole)) return jsonError(400, '目标身份组 ID 格式不正确');
  if (!ID_RE.test(rewardRole)) return jsonError(400, '奖励身份组 ID 格式不正确');
  if (rewardMinutes !== null && rewardMinutes <= 0) return jsonError(400, '奖励时长必须为正整数（分钟）或留空表示永久');
  if (startAt == null || endAt == null || startAt <= 0 || endAt <= 0) return jsonError(400, '活动开始/结束时间无效');
  if (startAt >= endAt) return jsonError(400, '结束时间必须晚于开始时间');

  if (id) {
    await env.DB.prepare('UPDATE seniority_activities SET title=?, target_role_id=?, reward_role_id=?, reward_duration_minutes=?, start_at=?, end_at=? WHERE id=? AND guild_id=?')
      .bind(title, targetRole, rewardRole, rewardMinutes, startAt, endAt, id, gid)
      .run();
  } else {
    await env.DB.prepare("INSERT INTO seniority_activities (guild_id, mode, title, target_role_id, reward_role_id, reward_duration_minutes, start_at, end_at) VALUES (?, 'BLACKEST', ?, ?, ?, ?, ?, ?)")
      .bind(gid, title, targetRole, rewardRole, rewardMinutes, startAt, endAt)
      .run();
  }
  return json({ ok: true });
}

/** DELETE /api/seniority/activities/:id */
export async function handleDeleteActivity(request: Request, env: Env, id: number): Promise<Response> {
  const g = await requireSeniorityPerm(request, env, 'activity');
  if (!g.ok) return g.res;
  const gid = guildId(env);
  await env.DB.prepare('DELETE FROM seniority_activity_entries WHERE activity_id = ?').bind(id).run();
  await env.DB.prepare('DELETE FROM seniority_activities WHERE id=? AND guild_id=?').bind(id, gid).run();
  return json({ ok: true });
}

/** POST /api/seniority/activities/:id/settle —— 手动结算 */
export async function handleSettleActivityApi(request: Request, env: Env, id: number): Promise<Response> {
  const g = await requireSeniorityPerm(request, env, 'activity');
  if (!g.ok) return g.res;
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  const r = await settleActivity(env, gid, id);
  return r.ok ? json({ ok: true, message: r.message }) : jsonError(400, r.message);
}

/** GET /api/seniority/tasks */
export async function handleListTasks(request: Request, env: Env): Promise<Response> {
  const g = await requireSeniorityRead(request, env);
  if (!g.ok) return g.res;
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  return json({ items: await listTasks(env.DB, gid) });
}

/** POST /api/seniority/tasks —— 新建或更新（带 id 即更新） */
export async function handleSaveTask(request: Request, env: Env): Promise<Response> {
  const g = await requireSeniorityPerm(request, env, 'task');
  if (!g.ok) return g.res;
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  let b: Record<string, unknown>;
  try {
    b = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonError(400, '请求体格式错误');
  }
  const id = numOrNull(b.id);
  const title = String(b.title ?? '').trim();
  const topN = numOrNull(b.top_n);
  const reward = numOrNull(b.reward);
  const enabled = b.enabled === undefined ? 1 : b.enabled ? 1 : 0;
  if (title.length > 40) return jsonError(400, '任务名称不超过 40 字');
  if (topN === null || !Number.isInteger(topN) || topN < 1 || topN > 20) return jsonError(400, '前 N 名须为 1-20 的整数');
  if (reward === null || !Number.isInteger(reward) || reward < 1 || reward > 100000) return jsonError(400, '奖励资历须为 1-100000 的整数');
  await saveTask(env.DB, gid, { id, title, top_n: topN, reward, enabled });
  return json({ ok: true });
}

/** DELETE /api/seniority/tasks/:id */
export async function handleDeleteTask(request: Request, env: Env, id: number): Promise<Response> {
  const g = await requireSeniorityPerm(request, env, 'task');
  if (!g.ok) return g.res;
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  await deleteTask(env.DB, gid, id);
  return json({ ok: true });
}

/** GET /api/seniority/heat-pushes?status=PENDING */
export async function handleListHeatPushes(request: Request, env: Env, status: string): Promise<Response> {
  const g = await requireSeniorityRead(request, env);
  if (!g.ok) return g.res;
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  const allow = ['PENDING', 'CONFIRMED', 'REJECTED', 'AUTO'];
  const st = allow.includes(status) ? status : 'PENDING';
  return json({ items: await listHeatPushes(env.DB, gid, st) });
}

/** POST /api/seniority/heat-pushes/:id/confirm */
export async function handleConfirmHeatPush(request: Request, env: Env, id: number): Promise<Response> {
  const g = await requireSeniorityPerm(request, env, 'push');
  if (!g.ok) return g.res;
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  const actor = g.mod.discord_id || g.mod.username || '';
  const r = await confirmHeatPush(env.DB, gid, id, actor);
  return r.ok ? json({ ok: true, message: r.message, awarded: r.awarded ?? 0 }) : jsonError(400, r.message);
}

/** GET /api/seniority/access —— 当前登录者在资历板块的权限 */
export async function handleSeniorityAccess(request: Request, env: Env): Promise<Response> {
  const s = await getSession(request, env);
  if (!s.ok) return jsonError(s.reason === 'unauthorized' ? 403 : 401, s.reason === 'unauthorized' ? '无管理权限' : '未登录');
  const gid = guildId(env);
  const isOwner = s.moderator.role === 'owner';
  const perms = isOwner ? ([...SENIORITY_PERMS] as string[]) : gid ? await getModeratorPerms(env.DB, gid, s.moderator.discord_id) : [];
  return json({
    ok: true,
    role: s.moderator.role,
    perms,
    can_view: isOwner || perms.includes('view'),
    can_edit: isOwner,
    can_test: isOwner || perms.includes('test'),
    can_shop: isOwner || perms.includes('shop'),
  });
}

/** GET /api/seniority/perms —— 所有者查看各管理员的资历权限 */
export async function handleListSeniorityPerms(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return g.res;
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  const [rows, mods] = await Promise.all([
    listModeratorPerms(env.DB, gid),
    env.DB.prepare('SELECT discord_id, username, role FROM moderators ORDER BY role DESC, username').all<{ discord_id: string; username: string; role: string }>(),
  ]);
  const map = new Map(rows.map((r) => [r.discord_id, r.perms.split(',').filter(Boolean)]));
  const items = (mods.results ?? [])
    .filter((m) => m.role !== 'owner')
    .map((m) => ({ discord_id: m.discord_id, username: m.username, role: m.role, perms: map.get(m.discord_id) ?? [] }));
  return json({ items, perms_available: [...SENIORITY_PERMS] });
}

/** POST /api/seniority/perms —— 所有者保存某个管理员的资历权限 */
export async function handleSaveSeniorityPerms(request: Request, env: Env): Promise<Response> {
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
  const discordId = String(b.discord_id ?? '').trim();
  if (!ID_RE.test(discordId)) return jsonError(400, '管理员 ID 格式不正确');
  const target = await env.DB.prepare('SELECT role FROM moderators WHERE discord_id = ?').bind(discordId).first<{ role: string }>();
  if (!target) return jsonError(400, '该管理员不存在');
  if (target.role === 'owner') return jsonError(400, '所有者不需要单独授权');
  const perms = normalizePerms(b.perms);
  await setModeratorPerms(env.DB, gid, discordId, perms);
  await addAudit(env.DB, {
    actor_id: g.mod.discord_id,
    actor_name: g.mod.username,
    action: 'SENIORITY_PERMS_UPDATE',
    detail: `设置管理员 ${discordId} 的资历权限：${perms.length ? perms.join(',') : '无'}`,
  });
  return json({ ok: true, perms });
}

/** POST /api/seniority/heat-pushes/:id/reject */
export async function handleRejectHeatPush(request: Request, env: Env, id: number): Promise<Response> {
  const g = await requireSeniorityPerm(request, env, 'push');
  if (!g.ok) return g.res;
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  const actor = g.mod.discord_id || g.mod.username || '';
  const r = await rejectHeatPush(env.DB, gid, id, actor);
  return r.ok ? json({ ok: true, message: r.message }) : jsonError(400, r.message);
}
