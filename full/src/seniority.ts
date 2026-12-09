/** 资历系统核心：账户、签到、抽奖、商店、身份组发放（叠加时长 / 永久 / 到期移除 / 失败退款待办）
 *
 * 设计要点：
 *  - 全部数值（签到额度、抽奖消耗、奖品、商品）由后台配置，不在此写死；
 *  - 扣费使用「条件更新」并检查影响行数，避免并发把余额扣成负数；
 *  - 签到靠 (guild,user,日期) 唯一键天然幂等；
 *  - 身份组发放失败：自动退款 + 记入待办，绝不静默吞掉用户资历；
 *  - 抽奖用 crypto.getRandomValues 做安全加权随机，绝不用 Math.random。
 */
import { addMemberRole, getMemberRoles, removeMemberRole } from './discord';
import { addAudit } from './db';
import type { Env } from './types';

// ---------------- 配置 ----------------
export interface SeniorityConfig {
  guild_id: string;
  permission_role_id: string;
  checkin_amount: number;
  timezone: string;
  lottery_cost: number;
  announce_channel_id: string;
  /** 测试模式：0 关闭 / 1 开启（开启后允许 owner 批量发放测试资历） */
  test_mode: number;
  /** 首次签到奖励（仅每人历史第一次成功签到），默认 0 */
  first_checkin_reward: number;
  /** 活动签到奖励（活动窗口内每次签到），默认 0 */
  activity_checkin_reward: number;
  /** 活动名称（后台识别/展示用） */
  activity_name: string;
  /** 活动祝福文案（原样拼在“活动签到奖励+X”之前） */
  activity_blessing: string;
  /** 活动开始时间（UTC 毫秒时间戳），null=未设置 */
  activity_start: number | null;
  /** 活动结束时间（UTC 毫秒时间戳），null=未设置 */
  activity_end: number | null;
}

export async function getSeniorityConfig(db: D1Database, guildId: string): Promise<SeniorityConfig> {
  const row = await db.prepare('SELECT * FROM seniority_config WHERE guild_id = ?').bind(guildId).first<Record<string, unknown>>();
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const numOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return {
    guild_id: guildId,
    permission_role_id: (row?.permission_role_id as string) ?? '',
    checkin_amount: num(row?.checkin_amount, 1),
    timezone: (row?.timezone as string) || 'Asia/Shanghai',
    lottery_cost: num(row?.lottery_cost, 2),
    announce_channel_id: (row?.announce_channel_id as string) ?? '',
    test_mode: Number(row?.test_mode) === 1 ? 1 : 0,
    first_checkin_reward: num(row?.first_checkin_reward, 0),
    activity_checkin_reward: num(row?.activity_checkin_reward, 0),
    activity_name: (row?.activity_name as string) ?? '',
    activity_blessing: (row?.activity_blessing as string) ?? '',
    activity_start: numOrNull(row?.activity_start),
    activity_end: numOrNull(row?.activity_end),
  };
}

export async function setSeniorityConfig(db: D1Database, c: SeniorityConfig): Promise<void> {
  await db
    .prepare(
      `INSERT INTO seniority_config (guild_id, permission_role_id, checkin_amount, timezone, lottery_cost, announce_channel_id, test_mode, first_checkin_reward, activity_checkin_reward, activity_name, activity_blessing, activity_start, activity_end, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(guild_id) DO UPDATE SET
         permission_role_id = excluded.permission_role_id,
         checkin_amount = excluded.checkin_amount,
         timezone = excluded.timezone,
         lottery_cost = excluded.lottery_cost,
         announce_channel_id = excluded.announce_channel_id,
         test_mode = excluded.test_mode,
         first_checkin_reward = excluded.first_checkin_reward,
         activity_checkin_reward = excluded.activity_checkin_reward,
         activity_name = excluded.activity_name,
         activity_blessing = excluded.activity_blessing,
         activity_start = excluded.activity_start,
         activity_end = excluded.activity_end,
         updated_at = datetime('now')`
    )
    .bind(
      c.guild_id,
      c.permission_role_id || null,
      c.checkin_amount,
      c.timezone,
      c.lottery_cost,
      c.announce_channel_id || null,
      c.test_mode ? 1 : 0,
      Math.max(0, Math.floor(c.first_checkin_reward || 0)),
      Math.max(0, Math.floor(c.activity_checkin_reward || 0)),
      c.activity_name || '',
      c.activity_blessing || '',
      c.activity_start,
      c.activity_end
    )
    .run();
}

// ---------------- 账户与流水 ----------------
export async function ensureAccount(db: D1Database, guildId: string, userId: string): Promise<void> {
  await db
    .prepare("INSERT OR IGNORE INTO seniority_accounts (guild_id, user_id, balance, total_earned) VALUES (?, ?, 0, 0)")
    .bind(guildId, userId)
    .run();
}

export async function getBalance(db: D1Database, guildId: string, userId: string): Promise<number> {
  const r = await db.prepare('SELECT balance FROM seniority_accounts WHERE guild_id = ? AND user_id = ?').bind(guildId, userId).first<{ balance: number }>();
  return r?.balance ?? 0;
}

async function addLedger(db: D1Database, guildId: string, userId: string, delta: number, balanceAfter: number, reason: string, refType: string | null, refId: string | null): Promise<void> {
  await db
    .prepare('INSERT INTO seniority_ledger (guild_id, user_id, delta, balance_after, reason, ref_type, ref_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(guildId, userId, delta, balanceAfter, reason, refType, refId)
    .run();
}

/** 获得资历（同时累加 total_earned） */
export async function earn(db: D1Database, guildId: string, userId: string, amount: number, reason: string, refType?: string | null, refId?: string | null): Promise<number> {
  await ensureAccount(db, guildId, userId);
  await db
    .prepare("UPDATE seniority_accounts SET balance = balance + ?, total_earned = total_earned + ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ?")
    .bind(amount, amount, guildId, userId)
    .run();
  const bal = await getBalance(db, guildId, userId);
  await addLedger(db, guildId, userId, amount, bal, reason, refType ?? null, refId ?? null);
  return bal;
}

/** 退款（只加回余额，不计入累计获得） */
export async function refund(db: D1Database, guildId: string, userId: string, amount: number, reason: string, refType?: string | null, refId?: string | null): Promise<number> {
  await ensureAccount(db, guildId, userId);
  await db
    .prepare("UPDATE seniority_accounts SET balance = balance + ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ?")
    .bind(amount, guildId, userId)
    .run();
  const bal = await getBalance(db, guildId, userId);
  await addLedger(db, guildId, userId, amount, bal, reason, refType ?? null, refId ?? null);
  return bal;
}

/** 扣费：条件更新，余额不足则返回 ok=false（并发安全） */
export async function debit(db: D1Database, guildId: string, userId: string, amount: number, reason: string, refType?: string | null, refId?: string | null): Promise<{ ok: boolean; balance: number }> {
  await ensureAccount(db, guildId, userId);
  const res = await db
    .prepare("UPDATE seniority_accounts SET balance = balance - ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND balance >= ?")
    .bind(amount, guildId, userId, amount)
    .run();
  if ((res.meta.changes ?? 0) === 0) return { ok: false, balance: await getBalance(db, guildId, userId) };
  const bal = await getBalance(db, guildId, userId);
  await addLedger(db, guildId, userId, -amount, bal, reason, refType ?? null, refId ?? null);
  return { ok: true, balance: bal };
}

// ---------------- 业务日期（按配置时区） ----------------
export function businessDate(tz: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    const map: Record<string, string> = {};
    for (const p of parts) map[p.type] = p.value;
    return `${map.year}-${map.month}-${map.day}`;
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

// ---------------- 签到 ----------------
export interface CheckinResult {
  ok: boolean;
  message: string;
  balance: number;
  baseReward?: number;
  firstReward?: number;
  activityReward?: number;
  activityName?: string;
}

export async function doCheckin(env: Env, guildId: string, userId: string): Promise<CheckinResult> {
  const cfg = await getSeniorityConfig(env.DB, guildId);
  await ensureAccount(env.DB, guildId, userId);
  const date = businessDate(cfg.timezone);
  const ins = await env.DB
    .prepare('INSERT OR IGNORE INTO seniority_checkin (guild_id, user_id, checkin_date, amount) VALUES (?, ?, ?, ?)')
    .bind(guildId, userId, date, cfg.checkin_amount)
    .run();
  if ((ins.meta.changes ?? 0) === 0) {
    const bal = await getBalance(env.DB, guildId, userId);
    return { ok: false, message: `你今天（${date}）已经签到过了，明天再来吧。当前资历：${bal}`, balance: bal };
  }

  // 首次签到资格：条件更新原子消费（并发/重放都不会重复领取），即使首次奖励为 0 也消费资格
  const claim = await env.DB
    .prepare("UPDATE seniority_accounts SET first_checkin_claimed = 1, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND first_checkin_claimed = 0")
    .bind(guildId, userId)
    .run();
  const isFirst = (claim.meta.changes ?? 0) > 0;

  const baseReward = Math.max(0, cfg.checkin_amount);
  const firstReward = isFirst ? Math.max(0, cfg.first_checkin_reward) : 0;
  let activityReward = 0;
  const now = Date.now();
  if (cfg.activity_checkin_reward > 0 && cfg.activity_start != null && cfg.activity_end != null && now >= cfg.activity_start && now < cfg.activity_end) {
    activityReward = Math.max(0, cfg.activity_checkin_reward);
  }
  const total = baseReward + firstReward + activityReward;
  const bal = await earn(env.DB, guildId, userId, total, '每日签到', 'CHECKIN', date);

  const lines = [`签到成功，获得 ${baseReward} 资历。`];
  if (firstReward > 0) lines.push(`首次签到奖励+${firstReward}`);
  if (activityReward > 0) lines.push(`${cfg.activity_blessing}活动签到奖励+${activityReward}`);
  lines.push(`当前资历：${bal}`);
  return { ok: true, message: lines.join('\n'), balance: bal, baseReward, firstReward, activityReward, activityName: cfg.activity_name };
}

// ---------------- 安全随机 ----------------
function secureRandomInt(maxExclusive: number): number {
  if (maxExclusive <= 0) return 0;
  const range = maxExclusive >>> 0;
  const limit = Math.floor(0x100000000 / range) * range;
  const buf = new Uint32Array(1);
  let x = 0;
  do {
    crypto.getRandomValues(buf);
    x = buf[0];
  } while (x >= limit);
  return x % range;
}

// ---------------- 奖品 ----------------
export interface LotteryPrize {
  id: number;
  guild_id: string;
  name: string;
  /** 奖励身份组 ID；为 null 表示“未中奖”（不发放身份组） */
  role_id: string | null;
  weight: number;
  duration_minutes: number | null;
  announce: number;
  enabled: number;
}

export async function listPrizes(db: D1Database, guildId: string, onlyEnabled = false): Promise<LotteryPrize[]> {
  const sql = onlyEnabled
    ? 'SELECT * FROM seniority_lottery_prizes WHERE guild_id = ? AND enabled = 1 ORDER BY id ASC'
    : 'SELECT * FROM seniority_lottery_prizes WHERE guild_id = ? ORDER BY id ASC';
  return db.prepare(sql).bind(guildId).all<LotteryPrize>().then((r) => r.results ?? []);
}

function pickWeighted(list: LotteryPrize[]): LotteryPrize | null {
  if (!list.length) return null;
  const total = list.reduce((a, p) => a + Math.max(0, p.weight), 0);
  if (total <= 0) return list[secureRandomInt(list.length)];
  let r = secureRandomInt(total);
  for (const p of list) {
    r -= Math.max(0, p.weight);
    if (r < 0) return p;
  }
  return list[list.length - 1];
}

// ---------------- 身份组发放（叠加 / 永久 / 台账） ----------------
interface GrantOutcome {
  ok: boolean;
  status: number;
  extended: boolean;
  expiresAt: string | null;
}

function addMinutesUtc(baseIso: string | null, minutes: number): string {
  const base = baseIso ? new Date(baseIso.replace(' ', 'T') + 'Z') : new Date();
  const ms = base.getTime() + minutes * 60000;
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
}

async function getExtendableGrant(db: D1Database, guildId: string, userId: string, roleId: string) {
  return db
    .prepare("SELECT * FROM seniority_grants WHERE guild_id = ? AND user_id = ? AND role_id = ? AND status = 'ACTIVE' AND expires_at IS NOT NULL ORDER BY expires_at DESC LIMIT 1")
    .bind(guildId, userId, roleId)
    .first<{ id: number; expires_at: string }>();
}

/** 授予身份组并维护台账：限时→同名叠加时长；永久→落地永久并清除旧限时计时 */
export async function applyRoleGrant(env: Env, guildId: string, userId: string, roleId: string, durationMinutes: number | null, source: string): Promise<GrantOutcome> {
  if (!env.BOT_TOKEN) return { ok: false, status: 0, extended: false, expiresAt: null };
  const r = await addMemberRole(env.BOT_TOKEN, guildId, userId, roleId);
  if (!r.ok) return { ok: false, status: r.status, extended: false, expiresAt: null };

  if (durationMinutes == null) {
    // 永久：先关闭该角色的旧限时台账，再落永久台账
    await env.DB.prepare("UPDATE seniority_grants SET status = 'EXPIRED' WHERE guild_id = ? AND user_id = ? AND role_id = ? AND status = 'ACTIVE' AND expires_at IS NOT NULL").bind(guildId, userId, roleId).run();
    const existing = await env.DB.prepare("SELECT id FROM seniority_grants WHERE guild_id = ? AND user_id = ? AND role_id = ? AND status = 'ACTIVE' AND expires_at IS NULL LIMIT 1").bind(guildId, userId, roleId).first<{ id: number }>();
    if (!existing) {
      await env.DB.prepare("INSERT INTO seniority_grants (guild_id, user_id, role_id, source, duration_minutes, expires_at, status) VALUES (?, ?, ?, ?, NULL, NULL, 'ACTIVE')").bind(guildId, userId, roleId, source).run();
    }
    return { ok: true, status: r.status, extended: false, expiresAt: null };
  }

  const ext = await getExtendableGrant(env.DB, guildId, userId, roleId);
  if (ext) {
    const newExp = addMinutesUtc(ext.expires_at, durationMinutes);
    await env.DB.prepare('UPDATE seniority_grants SET expires_at = ?, duration_minutes = COALESCE(duration_minutes, 0) + ? WHERE id = ?').bind(newExp, durationMinutes, ext.id).run();
    return { ok: true, status: r.status, extended: true, expiresAt: newExp };
  }
  const exp = addMinutesUtc(null, durationMinutes);
  await env.DB.prepare("INSERT INTO seniority_grants (guild_id, user_id, role_id, source, duration_minutes, expires_at, status) VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE')").bind(guildId, userId, roleId, source, durationMinutes, exp).run();
  return { ok: true, status: r.status, extended: false, expiresAt: exp };
}

// ---------------- 发放失败待办 ----------------
async function addPending(db: D1Database, guildId: string, userId: string, roleId: string, source: string, detail: string): Promise<void> {
  await db
    .prepare("INSERT INTO seniority_pending_grants (guild_id, user_id, role_id, source, detail, status) VALUES (?, ?, ?, ?, ?, 'PENDING')")
    .bind(guildId, userId, roleId, source, detail)
    .run();
}

export async function listPending(db: D1Database, guildId: string, limit: number, offset: number) {
  const [list, total] = await Promise.all([
    db.prepare("SELECT * FROM seniority_pending_grants WHERE guild_id = ? AND status = 'PENDING' ORDER BY id DESC LIMIT ? OFFSET ?").bind(guildId, limit, offset).all(),
    db.prepare("SELECT COUNT(*) AS n FROM seniority_pending_grants WHERE guild_id = ? AND status = 'PENDING'").bind(guildId).first<{ n: number }>(),
  ]);
  return { items: list.results ?? [], total: total?.n ?? 0 };
}

export async function retryPending(env: Env, guildId: string, id: number): Promise<{ ok: boolean; message: string }> {
  const row = await env.DB.prepare("SELECT * FROM seniority_pending_grants WHERE guild_id = ? AND id = ?").bind(guildId, id).first<{ user_id: string; role_id: string }>();
  if (!row) return { ok: false, message: '待办不存在' };
  if (!env.BOT_TOKEN) return { ok: false, message: 'Bot 未配置，无法补发' };
  const r = await addMemberRole(env.BOT_TOKEN, guildId, row.user_id, row.role_id);
  if (r.ok || r.status === 404) {
    await env.DB.prepare("UPDATE seniority_pending_grants SET status = 'RESOLVED', resolved_at = datetime('now') WHERE id = ?").bind(id).run();
    return { ok: true, message: r.ok ? '已补发成功' : '成员/身份组已不存在，视为已处理' };
  }
  return { ok: false, message: `补发失败（${r.status}），请检查 Bot 权限与角色层级` };
}

// ---------------- 抽奖 ----------------
export interface LotteryBatchResult {
  ok: boolean;
  message: string;
  balance: number;
  /** 需要公开公告的文案（每条对应一个勾选了公告的中奖奖品） */
  announces: string[];
}

/** 单次抽取的选奖规则（与原有单次逻辑一致：权重随机；永久且已拥有→重抽；空身份组照常参与） */
function pickPrizeForDraw(prizes: LotteryPrize[], owned: Set<string> | null): LotteryPrize | null {
  const excluded = new Set<number>();
  for (let attempt = 0; attempt < prizes.length + 5; attempt++) {
    const pool = prizes.filter((p) => !excluded.has(p.id));
    if (!pool.length) break;
    const cand = pickWeighted(pool);
    if (!cand) break;
    if (cand.role_id && cand.duration_minutes == null && owned && owned.has(cand.role_id)) {
      excluded.add(cand.id); // 永久且已拥有 → 重抽
      continue;
    }
    return cand;
  }
  return null;
}

/**
 * 多次抽奖：按 lottery_cost×count 一次性原子扣费（一条总流水），逐次独立抽取。
 * 复用现有身份组发放/叠加/到期/失败待办逻辑；空身份组计一次“未中奖”（照常消耗）；
 * 发放失败的那一次退回其单独成本并记入待办。
 */
export async function doLotteryBatch(env: Env, guildId: string, userId: string, count: number): Promise<LotteryBatchResult> {
  const cfg = await getSeniorityConfig(env.DB, guildId);
  if (!env.BOT_TOKEN) return { ok: false, message: 'Bot 未配置，暂无法抽奖', balance: await getBalance(env.DB, guildId, userId), announces: [] };
  const prizes = await listPrizes(env.DB, guildId, true);
  if (!prizes.length) return { ok: false, message: '管理员尚未配置任何抽奖奖品', balance: await getBalance(env.DB, guildId, userId), announces: [] };
  const cost = cfg.lottery_cost;
  const totalCost = cost * count;
  const before = await getBalance(env.DB, guildId, userId);
  if (before < totalCost) return { ok: false, message: `资历不足：抽奖 ${count} 次需 ${totalCost} 资历，你当前只有 ${before}。`, balance: before, announces: [] };

  const d = await debit(env.DB, guildId, userId, totalCost, `抽奖 ${count} 次`, 'LOTTERY', null);
  if (!d.ok) return { ok: false, message: `资历不足：抽奖 ${count} 次需 ${totalCost} 资历，你当前只有 ${d.balance}。`, balance: d.balance, announces: [] };

  const owned = await getMemberRoles(env.BOT_TOKEN, guildId, userId);
  const winCounts = new Map<string, number>();
  const announceCounts = new Map<string, number>();
  let miss = 0; // 空身份组=未中奖（消耗成本）
  let fail = 0; // 发奖失败（已退款 + 待办）
  let noPrizeRefund = 0; // 全部永久奖品均已拥有（该次退款）

  for (let i = 0; i < count; i++) {
    const chosen = pickPrizeForDraw(prizes, owned);
    if (!chosen) {
      await refund(env.DB, guildId, userId, cost, '抽奖退款（已拥有全部永久奖品）', 'LOTTERY', null);
      noPrizeRefund++;
      continue;
    }
    if (!chosen.role_id) {
      miss++; // 空身份组：未中奖，照常消耗
      continue;
    }
    const g = await applyRoleGrant(env, guildId, userId, chosen.role_id, chosen.duration_minutes, 'LOTTERY').catch(() => ({ ok: false, status: 0, extended: false, expiresAt: null }));
    if (!g.ok) {
      await refund(env.DB, guildId, userId, cost, '抽奖退款（发放失败）', 'LOTTERY', String(chosen.id));
      await addPending(env.DB, guildId, userId, chosen.role_id, 'LOTTERY', `抽奖奖品「${chosen.name}」发放失败 status=${g.status}`);
      fail++;
      continue;
    }
    winCounts.set(chosen.name, (winCounts.get(chosen.name) || 0) + 1);
    if (chosen.announce) announceCounts.set(chosen.name, (announceCounts.get(chosen.name) || 0) + 1);
  }

  const bal = await getBalance(env.DB, guildId, userId);
  const parts: string[] = [`抽奖 ${count} 次，消耗 ${totalCost} 资历，抽奖后余额：${bal}`];
  if (winCounts.size) parts.push('中奖：' + [...winCounts.entries()].map(([n, c]) => `${n} ×${c}`).join('、'));
  if (miss > 0) parts.push(`未中奖 ×${miss}`);
  if (fail > 0) parts.push(`发放失败 ${fail} 次（已自动退款并记入待办）`);
  if (noPrizeRefund > 0) parts.push(`已拥有全部永久奖品 ${noPrizeRefund} 次（已退款）`);
  const message = parts.join('\n');
  const announces = [...announceCounts.entries()].map(([n, c]) => `恭喜 <@${userId}> 抽中奖品「${n}」${c > 1 ? ` ×${c}` : ''}！`);
  return { ok: true, message: message.slice(0, 1900), balance: bal, announces };
}

// ---------------- 商店 ----------------
export interface ShopItem {
  id: number;
  guild_id: string;
  name: string;
  price: number;
  role_id: string;
  duration_minutes: number | null;
  per_user_limit: number | null;
  stock: number | null;
  announce: number;
  enabled: number;
}

export async function listShopItems(db: D1Database, guildId: string, onlyEnabled = false): Promise<ShopItem[]> {
  const sql = onlyEnabled
    ? 'SELECT * FROM seniority_shop_items WHERE guild_id = ? AND enabled = 1 ORDER BY id ASC'
    : 'SELECT * FROM seniority_shop_items WHERE guild_id = ? ORDER BY id ASC';
  return db.prepare(sql).bind(guildId).all<ShopItem>().then((r) => r.results ?? []);
}

async function countRedemptions(db: D1Database, guildId: string, userId: string, itemId: number): Promise<number> {
  const r = await db
    .prepare("SELECT COUNT(*) AS n FROM seniority_redemptions WHERE guild_id = ? AND user_id = ? AND item_id = ? AND status = 'DONE'")
    .bind(guildId, userId, itemId)
    .first<{ n: number }>();
  return r?.n ?? 0;
}

export interface PurchaseResult {
  ok: boolean;
  message: string;
  balance: number;
  announce?: string | null;
}

export async function doPurchase(env: Env, guildId: string, userId: string, itemId: number): Promise<PurchaseResult> {
  const item = await env.DB.prepare('SELECT * FROM seniority_shop_items WHERE guild_id = ? AND id = ?').bind(guildId, itemId).first<ShopItem>();
  if (!item || !item.enabled) return { ok: false, message: '商品不存在或已下架', balance: await getBalance(env.DB, guildId, userId) };
  if (!env.BOT_TOKEN) return { ok: false, message: 'Bot 未配置，暂无法购买', balance: await getBalance(env.DB, guildId, userId) };

  if (item.per_user_limit != null) {
    const cnt = await countRedemptions(env.DB, guildId, userId, itemId);
    if (cnt >= item.per_user_limit) return { ok: false, message: `你已达该商品每人限购上限（${item.per_user_limit}）`, balance: await getBalance(env.DB, guildId, userId) };
  }
  const before = await getBalance(env.DB, guildId, userId);
  if (before < item.price) return { ok: false, message: `资历不足：该商品需 ${item.price} 资历，你当前只有 ${before}。`, balance: before };

  const d = await debit(env.DB, guildId, userId, item.price, `购买「${item.name}」`, 'SHOP', String(itemId));
  if (!d.ok) return { ok: false, message: `资历不足：该商品需 ${item.price} 资历，你当前只有 ${d.balance}。`, balance: d.balance };

  // 库存扣减（仅限量商品；原子，防止超卖）
  let stockTaken = false;
  if (item.stock != null) {
    const s = await env.DB.prepare("UPDATE seniority_shop_items SET stock = stock - 1 WHERE id = ? AND guild_id = ? AND (stock IS NULL OR stock >= 1)").bind(itemId, guildId).run();
    if ((s.meta.changes ?? 0) === 0) {
      const bal = await refund(env.DB, guildId, userId, item.price, '购买退款（库存不足）', 'SHOP', String(itemId));
      return { ok: false, message: `库存不足，已退还 ${item.price} 资历。当前资历：${bal}`, balance: bal };
    }
    stockTaken = true;
  }

  const red = await env.DB.prepare("INSERT INTO seniority_redemptions (guild_id, user_id, item_id, cost, status) VALUES (?, ?, ?, ?, 'PROCESSING')").bind(guildId, userId, itemId, item.price).run();
  const redId = Number(red.meta.last_row_id);

  const g = await applyRoleGrant(env, guildId, userId, item.role_id, item.duration_minutes, 'SHOP').catch(() => ({ ok: false, status: 0, extended: false, expiresAt: null }));
  if (!g.ok) {
    await env.DB.prepare("UPDATE seniority_redemptions SET status = 'FAILED' WHERE id = ?").bind(redId).run();
    if (stockTaken) await env.DB.prepare('UPDATE seniority_shop_items SET stock = stock + 1 WHERE id = ? AND guild_id = ? AND stock IS NOT NULL').bind(itemId, guildId).run();
    await refund(env.DB, guildId, userId, item.price, `购买退款（发放失败：${item.name}）`, 'SHOP', String(itemId));
    await addPending(env.DB, guildId, userId, item.role_id, 'SHOP', `商品「${item.name}」发放失败 status=${g.status}`);
    const bal = await getBalance(env.DB, guildId, userId);
    return { ok: false, message: `购买「${item.name}」时身份组发放失败，已自动退还 ${item.price} 资历并记入待办，请联系管理员。当前资历：${bal}`, balance: bal };
  }

  await env.DB.prepare("UPDATE seniority_redemptions SET status = 'DONE' WHERE id = ?").bind(redId).run();
  const bal = await getBalance(env.DB, guildId, userId);
  const durText = item.duration_minutes == null ? '永久' : `${item.duration_minutes} 分钟${g.extended ? '（已叠加时长）' : ''}`;
  const announce = `恭喜 <@${userId}> 购买了「${item.name}」！奖励身份组：${durText}。`;
  return { ok: true, message: `${announce} 剩余资历：${bal}`, balance: bal, announce: item.announce ? announce : null };
}

// ---------------- 后台查询 ----------------
export async function listAccounts(db: D1Database, guildId: string, limit: number, offset: number) {
  const [list, total] = await Promise.all([
    db.prepare('SELECT * FROM seniority_accounts WHERE guild_id = ? ORDER BY balance DESC, updated_at DESC LIMIT ? OFFSET ?').bind(guildId, limit, offset).all(),
    db.prepare('SELECT COUNT(*) AS n FROM seniority_accounts WHERE guild_id = ?').bind(guildId).first<{ n: number }>(),
  ]);
  return { items: list.results ?? [], total: total?.n ?? 0 };
}

export async function getLedger(db: D1Database, guildId: string, userId: string, limit = 50) {
  return db
    .prepare('SELECT * FROM seniority_ledger WHERE guild_id = ? AND user_id = ? ORDER BY id DESC LIMIT ?')
    .bind(guildId, userId, limit)
    .all()
    .then((r) => r.results ?? []);
}

export async function listGrants(db: D1Database, guildId: string, userId: string, limit = 100) {
  return db
    .prepare("SELECT * FROM seniority_grants WHERE guild_id = ? AND user_id = ? AND status = 'ACTIVE' ORDER BY (expires_at IS NULL) DESC, expires_at ASC LIMIT ?")
    .bind(guildId, userId, limit)
    .all()
    .then((r) => r.results ?? []);
}

// ---------------- 测试模式：向指定用户发放 ----------------
export interface TestGrantResult {
  targetUserId: string;
  amount: number;
  balanceAfter: number;
  batchId: string;
}

/**
 * 仅当资历配置 test_mode=1 时可用。向**单个指定用户**发放（targetUserId 由后端严格校验，
 * 不接受空、数组、逗号多值、all/everyone 等）。账户创建、余额/累计更新、单条流水与审计日志
 * 放入同一个 batch 事务，避免只加余额没有流水；所有余额更新均带明确目标用户条件。
 */
export async function testGrantToUser(
  env: Env,
  guildId: string,
  targetUserId: string,
  amount: number,
  actor: { discord_id: string; username: string }
): Promise<TestGrantResult> {
  const cfg = await getSeniorityConfig(env.DB, guildId);
  if (cfg.test_mode !== 1) throw new Error('请先开启资历测试模式');
  const batchId = crypto.randomUUID();
  const stmts: D1PreparedStatement[] = [
    // 账户不存在则先以零余额创建
    env.DB.prepare('INSERT OR IGNORE INTO seniority_accounts (guild_id, user_id, balance, total_earned) VALUES (?, ?, 0, 0)').bind(guildId, targetUserId),
    // 余额与累计获得同时增加（明确目标用户条件）
    env.DB.prepare("UPDATE seniority_accounts SET balance = balance + ?, total_earned = total_earned + ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ?").bind(amount, amount, guildId, targetUserId),
    // 流水：balance_after 取更新后的真实余额
    env.DB.prepare("INSERT INTO seniority_ledger (guild_id, user_id, delta, balance_after, reason, ref_type, ref_id) SELECT ?, ?, ?, balance, '测试模式发放', 'TEST_GRANT', ? FROM seniority_accounts WHERE guild_id = ? AND user_id = ?").bind(guildId, targetUserId, amount, batchId, guildId, targetUserId),
    // 审计日志
    env.DB.prepare('INSERT INTO audit_log (actor_id, actor_name, action, detail) VALUES (?, ?, ?, ?)').bind(actor.discord_id, actor.username, 'SENIORITY_TEST_GRANT', `向指定用户发放：操作者 ${actor.username}（${actor.discord_id}），目标 ${targetUserId}，数量 ${amount}，批次 ${batchId}`),
  ];
  await env.DB.batch(stmts);
  const balanceAfter = await getBalance(env.DB, guildId, targetUserId);
  return { targetUserId, amount, balanceAfter, batchId };
}

// ---------------- 定时：到期移除身份组 ----------------
export async function processDueSeniorityGrants(env: Env): Promise<{ processed: number }> {
  if (!env.BOT_TOKEN || !env.GUILD_ID) return { processed: 0 };
  const rows = await env.DB
    .prepare("SELECT * FROM seniority_grants WHERE guild_id = ? AND status = 'ACTIVE' AND expires_at IS NOT NULL AND expires_at <= datetime('now')")
    .bind(env.GUILD_ID)
    .all<{ id: number; user_id: string; role_id: string }>();
  let processed = 0;
  for (const g of rows.results ?? []) {
    try {
      const r = await removeMemberRole(env.BOT_TOKEN, env.GUILD_ID, g.user_id, g.role_id);
      // 404：成员/角色已不存在，视为已移除
      if (r.ok || r.status === 404) {
        await env.DB.prepare("UPDATE seniority_grants SET status = 'EXPIRED' WHERE id = ?").bind(g.id).run();
        processed++;
      } else {
        console.error('[seniority] 到期移除身份组失败，下次重试', g.id, r.status);
      }
    } catch (e) {
      console.error('[seniority] 到期移除异常', g.id, e);
    }
  }
  if (processed > 0) console.log(`[seniority] 到期移除身份组 ${processed} 个`);
  return { processed };
}

// ---------------- 指令权限 ----------------
export async function hasSeniorityPermission(env: Env, interaction: any, cfg: SeniorityConfig): Promise<boolean> {
  const member = interaction.member;
  if (!member) return false;
  try {
    if ((BigInt(member.permissions ?? '0') & 0x8n) !== 0n) return true; // 管理员
  } catch {
    /* ignore */
  }
  if (!cfg.permission_role_id) return false;
  return (member.roles || []).includes(cfg.permission_role_id);
}
