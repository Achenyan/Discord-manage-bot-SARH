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
import { getChickenShit, addChickenShit, formatJin } from './currency';
import { addUserProp, getPropById } from './props';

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
  /** /公示 公告文案（奖池/商店活动通知） */
  notice_announcement: string;
  /** 荣誉柜特权身份组 ID（拥有者可在荣誉柜自由穿脱指定身份组） */
  wardrobe_priv_role_id: string;
  /** 特权可自由穿脱的身份组 ID（逗号分隔） */
  wardrobe_free_role_ids: string;
  /** 资历板块可访问权限：OWNER=仅所有者，ADMIN=所有者与管理员（只读） */
  seniority_access: string;
  /** 红包系统：是否启用 */
  red_packet_enabled: number;
  /** 每人每天最多发几个红包（0=不限） */
  red_packet_daily_limit: number;
  /** 单个红包个数上限（≤99） */
  red_packet_max_count: number;
  /** 单个红包金额上限（≤1000） */
  red_packet_max_amount: number;
  /** 默认备注候选（用 | 分隔） */
  red_packet_default_remarks: string;
  /** 手气王身份组 ID（空=不启用） */
  red_packet_lucky_role_id: string;
  /** 手气王身份组时长（分钟，0=不启用） */
  red_packet_lucky_duration_minutes: number;
  /** 红包鸡屎位身份组 ID（空=不能塞鸡屎） */
  rp_jishi_role_id: string;
  /** 红包鸡屎位身份组时长（分钟，0=不启用） */
  rp_jishi_duration_minutes: number;
  /** 红包鸡屎位领到的人获得多少斤鸡屎（默认 0.5） */
  rp_jishi_reward: number;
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
    notice_announcement: (row?.notice_announcement as string) ?? '',
    wardrobe_priv_role_id: (row?.wardrobe_priv_role_id as string) ?? '',
    wardrobe_free_role_ids: (row?.wardrobe_free_role_ids as string) ?? '',
    seniority_access: (row?.seniority_access as string) ?? 'OWNER',
    red_packet_enabled: Number(row?.red_packet_enabled ?? 1),
    red_packet_daily_limit: Number(row?.red_packet_daily_limit ?? 3),
    red_packet_max_count: Number(row?.red_packet_max_count ?? 99),
    red_packet_max_amount: Number(row?.red_packet_max_amount ?? 1000),
    red_packet_default_remarks: (row?.red_packet_default_remarks as string) ?? '来取我资历|是兄弟就来领我',
    red_packet_lucky_role_id: (row?.red_packet_lucky_role_id as string) ?? '',
    red_packet_lucky_duration_minutes: Number(row?.red_packet_lucky_duration_minutes ?? 0),
    rp_jishi_role_id: String(row?.rp_jishi_role_id ?? ''),
    rp_jishi_duration_minutes: Number(row?.rp_jishi_duration_minutes ?? 0),
    rp_jishi_reward: Number(row?.rp_jishi_reward ?? 0.5),
  };
}

export async function setSeniorityConfig(db: D1Database, c: SeniorityConfig): Promise<void> {
  await db
    .prepare(
      `INSERT INTO seniority_config (guild_id, permission_role_id, checkin_amount, timezone, lottery_cost, announce_channel_id, test_mode, first_checkin_reward, activity_checkin_reward, activity_name, activity_blessing, activity_start, activity_end, notice_announcement, wardrobe_priv_role_id, wardrobe_free_role_ids, seniority_access, red_packet_enabled, red_packet_daily_limit, red_packet_max_count, red_packet_max_amount, red_packet_default_remarks, red_packet_lucky_role_id, red_packet_lucky_duration_minutes, rp_jishi_role_id, rp_jishi_duration_minutes, rp_jishi_reward, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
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
         notice_announcement = excluded.notice_announcement,
         wardrobe_priv_role_id = excluded.wardrobe_priv_role_id,
         wardrobe_free_role_ids = excluded.wardrobe_free_role_ids,
         seniority_access = excluded.seniority_access,
         red_packet_enabled = excluded.red_packet_enabled,
         red_packet_daily_limit = excluded.red_packet_daily_limit,
         red_packet_max_count = excluded.red_packet_max_count,
         red_packet_max_amount = excluded.red_packet_max_amount,
         red_packet_default_remarks = excluded.red_packet_default_remarks,
         red_packet_lucky_role_id = excluded.red_packet_lucky_role_id,
         red_packet_lucky_duration_minutes = excluded.red_packet_lucky_duration_minutes,
         rp_jishi_role_id = excluded.rp_jishi_role_id,
         rp_jishi_duration_minutes = excluded.rp_jishi_duration_minutes,
         rp_jishi_reward = excluded.rp_jishi_reward,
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
      c.activity_end,
      c.notice_announcement || '',
      c.wardrobe_priv_role_id || '',
      c.wardrobe_free_role_ids || '',
      c.seniority_access || 'OWNER',
      c.red_packet_enabled ? 1 : 0,
      Math.max(0, Math.floor(c.red_packet_daily_limit || 0)),
      Math.max(1, Math.min(99, Math.floor(c.red_packet_max_count || 99))),
      Math.max(1, Math.min(1000, Math.floor(c.red_packet_max_amount || 1000))),
      c.red_packet_default_remarks || '',
      c.red_packet_lucky_role_id || '',
      Math.max(0, Math.floor(c.red_packet_lucky_duration_minutes || 0)),
      c.rp_jishi_role_id || '',
      Math.max(0, Math.floor(c.rp_jishi_duration_minutes || 0)),
      Math.max(0, Number(c.rp_jishi_reward || 0))
    )
    .run();
}

// ---------------- /公示 文案组装 ----------------
/** 把公告里的 @[身份组ID] 转成 <@&ID>，返回替换后文本与去重后的角色 ID 列表 */
export function replaceNoticeRolePlaceholders(text: string): { text: string; roleIds: string[] } {
  const ids: string[] = [];
  // 同时支持 @[身份组ID] 与 @身份组ID（ID 15~25 位纯数字，避免误伤普通文本）
  const out = text.replace(/@\[?\s*(\d{15,25})\s*\]?/g, (_m, id: string) => {
    if (!ids.includes(id)) ids.push(id);
    return `<@&${id}>`;
  });
  return { text: out, roleIds: ids };
}

/** 组装 /公示 内容：奖池/商店活动通知 + 卡池概率（按启用奖品权重），遵守 Discord 2000 字上限。 */
export async function buildNoticeContent(env: Env, guildId: string): Promise<{ content: string; roleIds: string[] }> {
  const cfg = await getSeniorityConfig(env.DB, guildId);
  const prizes = await listPrizes(env.DB, guildId, true); // 仅启用（含 role_id 为空的“未中奖”项）
  const header1 = '**奖池/商店活动通知**\n';
  const header2 = '**卡池内容/概率**\n';
  const rawAnn = cfg.notice_announcement && cfg.notice_announcement.trim() ? cfg.notice_announcement : '暂无通知';
  const replaced = replaceNoticeRolePlaceholders(rawAnn);
  const ann = replaced.text;
  const roleIds = replaced.roleIds;

  const total = prizes.reduce((a, p) => a + Math.max(0, p.weight), 0);
  let cardLines: string[];
  if (!prizes.length || total <= 0) {
    cardLines = ['暂无卡池奖励'];
  } else {
    cardLines = prizes.map((p) => `${p.name} 概率：${((Math.max(0, p.weight) / total) * 100).toFixed(2)}%`);
  }
  const cardBlock = header2 + cardLines.join('\n');

  const full = header1 + ann + '\n\n' + cardBlock;
  if (full.length <= 2000) return { content: full, roleIds };

  // 1) 优先截断公告区，保留完整卡池区
  const roomForAnn = 2000 - ('\n\n' + cardBlock).length - header1.length;
  if (roomForAnn > 0) {
    const truncated = header1 + ann.slice(0, roomForAnn) + '\n\n' + cardBlock;
    if (truncated.length <= 2000) return { content: truncated, roleIds };
  }

  // 2) 卡池区也超长：按行截断卡池，末尾补提示
  const lines = cardLines.slice();
  const note = '内容过长，已截断';
  while (lines.length > 0) {
    const cb = header2 + lines.join('\n') + '\n' + note;
    const room = 2000 - cb.length - 2 - header1.length;
    if (room >= 0) {
      return { content: header1 + ann.slice(0, room) + '\n\n' + cb, roleIds };
    }
    lines.pop();
  }
  return { content: (header1 + '暂无通知\n\n' + header2 + note).slice(0, 2000), roleIds };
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

/** 扣费（批量版）：ensure + 条件扣款 + 读余额 合并为一次往返，成功后补一条流水。
 *  语义与 debit 完全一致，仅少两次网络往返。 */
export async function debitBatched(db: D1Database, guildId: string, userId: string, amount: number, reason: string, refType?: string | null, refId?: string | null): Promise<{ ok: boolean; balance: number }> {
  const [insRes, updRes, selRes] = await db.batch([
    db.prepare('INSERT OR IGNORE INTO seniority_accounts (guild_id, user_id, balance, total_earned) VALUES (?, ?, 0, 0)').bind(guildId, userId),
    db.prepare("UPDATE seniority_accounts SET balance = balance - ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND balance >= ?").bind(amount, guildId, userId, amount),
    db.prepare('SELECT balance FROM seniority_accounts WHERE guild_id = ? AND user_id = ?').bind(guildId, userId),
  ]);
  void insRes;
  const bal = Number(((selRes.results ?? [])[0] as { balance: number } | undefined)?.balance ?? 0);
  if ((updRes.meta?.changes ?? 0) === 0) return { ok: false, balance: bal };
  await addLedger(db, guildId, userId, -amount, bal, reason, refType ?? null, refId ?? null);
  return { ok: true, balance: bal };
}

/** 加余额（批量版）：ensure + 加款 + 读余额 合并为一次往返，成功后补一条流水。 */
export async function refundBatched(db: D1Database, guildId: string, userId: string, amount: number, reason: string, refType?: string | null, refId?: string | null): Promise<number> {
  const [, , selRes] = await db.batch([
    db.prepare('INSERT OR IGNORE INTO seniority_accounts (guild_id, user_id, balance, total_earned) VALUES (?, ?, 0, 0)').bind(guildId, userId),
    db.prepare("UPDATE seniority_accounts SET balance = balance + ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ?").bind(amount, guildId, userId),
    db.prepare('SELECT balance FROM seniority_accounts WHERE guild_id = ? AND user_id = ?').bind(guildId, userId),
  ]);
  const bal = Number(((selRes.results ?? [])[0] as { balance: number } | undefined)?.balance ?? 0);
  await addLedger(db, guildId, userId, amount, bal, reason, refType ?? null, refId ?? null);
  return bal;
}

// ---------------- 业务日期（按配置时区） ----------------
export function businessDate(tz: string, at: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at);
    const map: Record<string, string> = {};
    for (const p of parts) map[p.type] = p.value;
    return `${map.year}-${map.month}-${map.day}`;
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

// ---------------- 签到 ----------------
/** 分钟 → 小时中文显示（数据库仍以分钟存储） */
function fmtDurationHours(mins: number | null): string {
  if (mins == null) return '永久';
  const h = mins / 60;
  const s = Number.isInteger(h) ? String(h) : h.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  return `${s} 小时`;
}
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
  // 延迟收益卡结算（按自然日累计，签到时一起结算）
  const settle = await settleIncomeCards(env, guildId, userId, date);
  const total = baseReward + firstReward + activityReward + settle.total;
  const bal = await earn(env.DB, guildId, userId, total, '每日签到', 'CHECKIN', date);

  const lines = [`签到成功，获得 ${baseReward} 资历。`];
  if (firstReward > 0) lines.push(`首次签到奖励+${firstReward}`);
  if (activityReward > 0) lines.push(`${cfg.activity_blessing}活动签到奖励+${activityReward}`);
  for (const l of settle.lines) lines.push(l);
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
  /** 抽中时额外给多少斤鸡屎（0 = 不给） */
  jishi_amount: number;
  /** 奖池：ZILI=资历奖池（默认），JISHI=鸡屎奖池 */
  pool: string;
  /** 奖品类别：ROLE=奖励身份组（默认）/ PROP=道具 */
  prize_type: string;
  /** 道具奖品：道具 ID（0=未配置） */
  prop_id: number;
  /** 道具奖品：发放数量 */
  prop_quantity: number;
}

export type PrizePool = 'ZILI' | 'JISHI';

export async function listPrizes(db: D1Database, guildId: string, onlyEnabled = false, pool: PrizePool = 'ZILI'): Promise<LotteryPrize[]> {
  const sql = onlyEnabled
    ? 'SELECT * FROM seniority_lottery_prizes WHERE guild_id = ? AND pool = ? AND enabled = 1 ORDER BY id ASC'
    : 'SELECT * FROM seniority_lottery_prizes WHERE guild_id = ? AND pool = ? ORDER BY id ASC';
  return db.prepare(sql).bind(guildId, pool).all<LotteryPrize>().then((r) => r.results ?? []);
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
  /** 本次中到的身份组（去重），用于在回复里附“去荣誉柜更换” */
  wonRoles?: { roleId: string; name: string }[];
}

/** 单次抽取的选奖规则（与原有单次逻辑一致：权重随机；永久且已拥有→重抽；空身份组照常参与） */
function pickPrizeForDraw(prizes: LotteryPrize[], permanentOwned: Set<string>): LotteryPrize | null {
  const excluded = new Set<number>();
  for (let attempt = 0; attempt < prizes.length + 5; attempt++) {
    const pool = prizes.filter((p) => !excluded.has(p.id));
    if (!pool.length) break;
    const cand = pickWeighted(pool);
    if (!cand) break;
    // 该角色已经永久拥有：再抽到同角色（无论奖品是永久还是限时）都没有意义，
    // 永久会白扣一次成本、限时还会把永久记录降级成限时，所以直接重抽。
    if (cand.role_id && permanentOwned.has(cand.role_id)) {
      excluded.add(cand.id);
      continue;
    }
    return cand;
  }
  return null;
}

/** 已「永久拥有」的角色：荣誉柜永久条目 + 有效永久台账 + 成员身上没有限时台账的角色 */
async function loadPermanentOwnedRoles(env: Env, guildId: string, userId: string): Promise<Set<string>> {
  const [permRows, timedRows, member] = await Promise.all([
    env.DB
      .prepare(
        "SELECT role_id FROM seniority_wardrobe WHERE guild_id = ? AND user_id = ? AND status IN ('OWNED','EQUIPPED') AND expires_at IS NULL" +
          " UNION SELECT role_id FROM seniority_grants WHERE guild_id = ? AND user_id = ? AND status = 'ACTIVE' AND expires_at IS NULL",
      )
      .bind(guildId, userId, guildId, userId)
      .all<{ role_id: string }>(),
    env.DB
      .prepare(
        "SELECT role_id FROM seniority_wardrobe WHERE guild_id = ? AND user_id = ? AND status IN ('OWNED','EQUIPPED') AND expires_at IS NOT NULL" +
          " UNION SELECT role_id FROM seniority_grants WHERE guild_id = ? AND user_id = ? AND status = 'ACTIVE' AND expires_at IS NOT NULL",
      )
      .bind(guildId, userId, guildId, userId)
      .all<{ role_id: string }>(),
    env.BOT_TOKEN ? getMemberRoles(env.BOT_TOKEN, guildId, userId) : Promise.resolve(null),
  ]);
  const permanent = new Set<string>();
  for (const row of permRows.results ?? []) permanent.add(row.role_id);
  const timed = new Set<string>();
  for (const row of timedRows.results ?? []) timed.add(row.role_id);
  // 成员身上带着、又没有任何限时台账的角色，视为历史直接发放的永久角色
  for (const roleId of Array.from(member ?? [])) if (!timed.has(roleId)) permanent.add(roleId);
  return permanent;
}

/**
 * 多次抽奖：按 lottery_cost×count 一次性原子扣费（一条总流水），逐次独立抽取。
 * 复用现有身份组发放/叠加/到期/失败待办逻辑；空身份组计一次“未中奖”（照常消耗）；
 * 发放失败的那一次退回其单独成本并记入待办。
 */
export async function doLotteryBatch(env: Env, guildId: string, userId: string, count: number, pool: PrizePool = 'ZILI'): Promise<LotteryBatchResult> {
  const cfg = await getSeniorityConfig(env.DB, guildId);
  const isJishiPool = pool === 'JISHI';
  if (!env.BOT_TOKEN) return { ok: false, message: 'Bot 未配置，暂无法抽奖', balance: isJishiPool ? await getChickenShit(env, guildId, userId) : await getBalance(env.DB, guildId, userId), announces: [] };
  const prizes = await listPrizes(env.DB, guildId, true, pool);
  if (!prizes.length) return { ok: false, message: isJishiPool ? '管理员尚未配置任何鸡屎奖池奖品' : '管理员尚未配置任何抽奖奖品', balance: isJishiPool ? await getChickenShit(env, guildId, userId) : await getBalance(env.DB, guildId, userId), announces: [] };
  const owned = await loadPermanentOwnedRoles(env, guildId, userId);
  // 奖池内所有启用的身份组奖品（不把“未中奖”和道具奖品算作身份组）都已永久拥有时，
  // 直接提示并保留用户货币；无论奖池是否还有“未中奖”项都不再抽取、不扣费。
  const rolePrizes = prizes.filter((p) => String(p.prize_type || 'ROLE') !== 'PROP' && !!String(p.role_id || '').trim());
  if (rolePrizes.length > 0 && rolePrizes.every((p) => owned.has(String(p.role_id)))) {
    const balance = isJishiPool ? await getChickenShit(env, guildId, userId) : await getBalance(env.DB, guildId, userId);
    return { ok: false, message: '您已拥有奖池内全部身份组，请收好您的资历，等待下一期奖池开启', balance, announces: [] };
  }
  // 鸡屎奖池：每一抽固定消耗 1 斤鸡屎；资历奖池：按后台配置的每次抽奖消耗
  const cost = isJishiPool ? 1 : cfg.lottery_cost;
  const totalCost = cost * count;
  const before = isJishiPool ? await getChickenShit(env, guildId, userId) : await getBalance(env.DB, guildId, userId);
  if (before < totalCost) {
    return {
      ok: false,
      message: isJishiPool
        ? `鸡屎不足：抽奖 ${count} 次需 ${formatJin(totalCost)} 斤鸡屎，你当前只有 ${formatJin(before)} 斤。`
        : `资历不足：抽奖 ${count} 次需 ${totalCost} 资历，你当前只有 ${before}。`,
      balance: before,
      announces: [],
    };
  }

  if (isJishiPool) {
    await addChickenShit(env, guildId, userId, -totalCost, `鸡屎抽奖 ${count} 次`);
  } else {
    const d = await debit(env.DB, guildId, userId, totalCost, `抽奖 ${count} 次`, 'LOTTERY', null);
    if (!d.ok) return { ok: false, message: `资历不足：抽奖 ${count} 次需 ${totalCost} 资历，你当前只有 ${d.balance}。`, balance: d.balance, announces: [] };
  }

  const winCounts = new Map<string, number>();
  const announceCounts = new Map<string, number>();
  const wonRoles: { roleId: string; name: string }[] = [];
  const propGains = new Map<number, number>();
  let miss = 0; // 空身份组=未中奖（消耗成本）
  let fail = 0; // 入柜失败（已退款）
  let noPrizeRefund = 0; // 全部永久奖品均已拥有（该次退款）

  // 循环里只做内存计算，最后一次性写库：100 连抽原来要几百次 D1 往返，把后台都拖卡
  const nowMs = Date.now();
  const [wardrobeRows, activityRows] = await Promise.all([
    env.DB
      .prepare("SELECT id, role_id, item_name, duration_minutes, expires_at FROM seniority_wardrobe WHERE guild_id = ? AND user_id = ? AND status IN ('OWNED','EQUIPPED')")
      .bind(guildId, userId)
      .all<{ id: number; role_id: string; item_name: string; duration_minutes: number | null; expires_at: string | null }>(),
    env.DB
      .prepare("SELECT id, target_role_id FROM seniority_activities WHERE guild_id = ? AND status = 'ACTIVE' AND start_at <= ? AND end_at > ?")
      .bind(guildId, nowMs, nowMs)
      .all<{ id: number; target_role_id: string | null }>(),
  ]);

  interface WardrobeState {
    id: number;
    isNew: boolean;
    permanent: boolean;
    expires: string | null;
    minutes: number | null;
    name: string;
    touched: boolean;
  }
  const wardrobe = new Map<string, WardrobeState>();
  for (const r of wardrobeRows.results ?? []) {
    const roleId = String(r.role_id || '');
    if (!roleId) continue;
    wardrobe.set(roleId, {
      id: Number(r.id),
      isNew: false,
      permanent: r.expires_at == null && r.duration_minutes == null,
      expires: r.expires_at ?? null,
      minutes: r.duration_minutes ?? null,
      name: String(r.item_name || ''),
      touched: false,
    });
  }
  const actByRole = new Map<string, number>();
  for (const a of activityRows.results ?? []) {
    if (a.target_role_id) actByRole.set(String(a.target_role_id), Number(a.id));
  }
  const actMinutes = new Map<number, number>();
  let refundAccum = 0;
  let jishiGain = 0;

  for (let i = 0; i < count; i++) {
    const chosen = pickPrizeForDraw(prizes, owned);
    if (!chosen) {
      refundAccum += cost;
      noPrizeRefund++;
      continue;
    }
    if (chosen.prize_type === 'PROP') {
      // 道具奖品：不发身份组，累计数量后与荣誉柜同一个 D1 batch 写进用户背包
      const pid = Number(chosen.prop_id || 0);
      const qty = Math.max(0, Math.trunc(Number(chosen.prop_quantity || 0)));
      if (pid <= 0 || qty <= 0) {
        miss++;
        continue;
      }
      propGains.set(pid, (propGains.get(pid) || 0) + qty);
      winCounts.set(chosen.name, (winCounts.get(chosen.name) || 0) + 1);
      if (chosen.announce) announceCounts.set(chosen.name, (announceCounts.get(chosen.name) || 0) + 1);
      const propPrizeJishi = Number(chosen.jishi_amount || 0);
      if (propPrizeJishi > 0) jishiGain += propPrizeJishi;
      continue;
    }
    if (!chosen.role_id) {
      miss++; // 空身份组：未中奖，照常消耗
      continue;
    }
    const roleId = String(chosen.role_id);
    let st = wardrobe.get(roleId);
    if (!st) {
      st = { id: 0, isNew: true, permanent: false, expires: null, minutes: null, name: chosen.name, touched: false };
      wardrobe.set(roleId, st);
    }
    if (chosen.duration_minutes == null) {
      // 永久奖品：已有永久条目则不动，限时条目升级为永久
      if (!st.permanent) {
        st.permanent = true;
        st.expires = null;
        st.minutes = null;
        st.touched = true;
      }
      // 同一次批量抽奖内立即标记为已永久拥有：后续抽次跳过该角色的全部奖品（含限时/永久），
      // 避免重复中奖占次数或把刚抽到的永久角色再抽一次。
      owned.add(roleId);
    } else if (!st.permanent) {
      const minutes = Math.max(0, chosen.duration_minutes);
      st.expires = addMinutesUtc(st.expires, minutes);
      st.minutes = (st.minutes ?? 0) + minutes;
      st.touched = true;
    }
    winCounts.set(chosen.name, (winCounts.get(chosen.name) || 0) + 1);
    if (chosen.announce) announceCounts.set(chosen.name, (announceCounts.get(chosen.name) || 0) + 1);
    if (!wonRoles.some((w) => w.roleId === roleId)) wonRoles.push({ roleId, name: chosen.name });
    // 限时活动：累加抽到目标身份组的时长（最后统一 upsert）
    const actId = actByRole.get(roleId);
    if (actId && chosen.duration_minutes != null && chosen.duration_minutes > 0) {
      actMinutes.set(actId, (actMinutes.get(actId) ?? 0) + Math.max(0, chosen.duration_minutes));
    }
    // 奖品自带鸡屎：抽中就给，最后一次性入账
    const prizeJishi = Number(chosen.jishi_amount || 0);
    if (prizeJishi > 0) jishiGain += prizeJishi;
  }

  // 落库：每个身份组最多一条语句，活动记录一条，全部放进 batch
  const stmts: D1PreparedStatement[] = [];
  for (const [roleId, st] of wardrobe) {
    if (!st.touched) continue;
    if (st.isNew) {
      stmts.push(
        env.DB.prepare("INSERT INTO seniority_wardrobe (guild_id, user_id, role_id, item_name, source, duration_minutes, expires_at, status) VALUES (?, ?, ?, ?, 'LOTTERY', ?, ?, 'OWNED')").bind(
          guildId,
          userId,
          roleId,
          st.name,
          st.permanent ? null : st.minutes,
          st.permanent ? null : st.expires
        )
      );
    } else {
      stmts.push(
        env.DB.prepare("UPDATE seniority_wardrobe SET duration_minutes = ?, expires_at = ?, item_name = ?, updated_at = datetime('now') WHERE id = ?").bind(
          st.permanent ? null : st.minutes,
          st.permanent ? null : st.expires,
          st.name,
          st.id
        )
      );
    }
  }
  for (const [propId, qty] of propGains) {
    stmts.push(
      env.DB.prepare(
        "INSERT INTO prop_inventory (guild_id, user_id, prop_id, quantity, updated_at) VALUES (?, ?, ?, ?, datetime('now')) ON CONFLICT(guild_id, user_id, prop_id) DO UPDATE SET quantity = quantity + excluded.quantity, updated_at = datetime('now')"
      ).bind(guildId, userId, propId, qty)
    );
  }
  if (jishiGain > 0) {
    // 走 addChickenShit 以写入鸡屎流水（抽奖一次只加一笔）
    await addChickenShit(env, guildId, userId, jishiGain, '抽奖奖励').catch((e) => console.error('[lottery] jishi gain error', e));
  }
  for (const [activityId, minutes] of actMinutes) {
    stmts.push(
      env.DB.prepare(
        "INSERT INTO seniority_activity_entries (guild_id, activity_id, user_id, total_minutes) VALUES (?, ?, ?, ?) ON CONFLICT(activity_id, user_id) DO UPDATE SET total_minutes = total_minutes + excluded.total_minutes, updated_at = datetime('now')"
      ).bind(guildId, activityId, userId, minutes)
    );
  }
  try {
    for (let i = 0; i < stmts.length; i += 20) {
      await env.DB.batch(stmts.slice(i, i + 20));
    }
  } catch (e) {
    console.error('[lottery] batch write error', e);
    if (isJishiPool) {
      await addChickenShit(env, guildId, userId, totalCost, '鸡屎抽奖失败，全额退还').catch(() => null);
    } else {
      await refund(env.DB, guildId, userId, totalCost, '抽奖写入失败，全额退款', 'LOTTERY', null).catch(() => null);
    }
    return { ok: false, message: '奖励发放失败，已全额退款，请重试', balance: isJishiPool ? await getChickenShit(env, guildId, userId) : await getBalance(env.DB, guildId, userId), announces: [] };
  }
  if (refundAccum > 0) {
    if (isJishiPool) {
      await addChickenShit(env, guildId, userId, refundAccum, '鸡屎抽奖退款（已拥有全部永久奖品）');
    } else {
      await refund(env.DB, guildId, userId, refundAccum, '抽奖退款（已拥有全部永久奖品）', 'LOTTERY', null);
    }
  }

  const bal = isJishiPool ? await getChickenShit(env, guildId, userId) : await getBalance(env.DB, guildId, userId);
  const parts: string[] = [
    isJishiPool
      ? `鸡屎抽奖 ${count} 次，消耗 ${formatJin(totalCost)} 斤鸡屎，抽奖后鸡屎余额：${formatJin(bal)} 斤`
      : `抽奖 ${count} 次，消耗 ${totalCost} 资历，抽奖后余额：${bal}`,
  ];
  if (winCounts.size) parts.push('中奖：' + [...winCounts.entries()].map(([n, c]) => `${n} ×${c}`).join('、'));
  if (miss > 0) parts.push(`未中奖 ×${miss}`);
  if (fail > 0) parts.push(`发放失败 ${fail} 次（已自动退款并记入待办）`);
  if (noPrizeRefund > 0) parts.push(`已拥有全部永久奖品 ${noPrizeRefund} 次（已退款）`);
  if (propGains.size) parts.push('道具已放入背包，可用 /我的道具 查看');
  if (jishiGain > 0) parts.push(`鸡屎：+${formatJin(jishiGain)} 斤`);
  const message = parts.join('\n');
  const announces = [...announceCounts.entries()].map(([n, c]) => `恭喜 <@${userId}> 抽中奖品「${n}」${c > 1 ? ` ×${c}` : ''}！`);
  return { ok: true, message: message.slice(0, 1900), balance: bal, announces, wonRoles };
}

// ---------------- 商店 ----------------
export interface ShopItem {
  id: number;
  guild_id: string;
  /** 所属商店：seniority=原资历商店（默认）/ farm=农场商店 */
  shop_key: string;
  /** 农场商店·种子：对应的作物 ID（长大后变成的作物） */
  seed_crop_id?: number;
  /** 农场商店·种子：可编辑的种子符号表情 */
  seed_emoji?: string;
  /** 农场商店·农具：种类（FERTILIZER=肥料）、符号表情、生长增快分钟、产量提升百分比 */
  tool_kind?: string;
  tool_emoji?: string;
  tool_growth_minutes?: number;
  tool_yield_pct?: number;
  /** 农场商店·粮食回收：奖励资历数量（>0 表示奖励资历；0=奖励身份组） */
  reward_seniority?: number;
  name: string;
  price: number;
  role_id: string;
  duration_minutes: number | null;
  per_user_limit: number | null;
  stock: number | null;
  announce: number;
  enabled: number;
  sort_order: number;
  /** 鸡屎价格（斤，0 = 不收鸡屎）；鸡屎足够时优先扣鸡屎 */
  jishi_price: number;
  /** 商品类型：ROLE=奖励身份组 / INCOME_CARD=延迟收益卡 / PROP=道具 */
  item_type: string;
  /** 道具商品：道具 ID（0=未配置） */
  prop_id: number;
  /** 道具商品：每次购买发放数量 */
  prop_quantity: number;
  /** 延迟收益卡：每日收益（资历/自然日） */
  daily_income: number;
  /** 延迟收益卡：签到结算文案模板（支持 {item}/{days}/{income}/{total}，[zili]=本次结算金额含补结） */
  settle_text: string;
  /** 延迟收益卡：有效期天数（0=长期） */
  card_days: number;
  /** 补货目标值（补货按钮把库存补到该值；0=未设置） */
  restock_to: number;
  /** 限购刷新时间（小时；0=终身限购） */
  limit_reset_hours: number;
}

export interface IncomeCard {
  id: number;
  guild_id: string;
  user_id: string;
  item_id: number;
  item_name: string;
  daily_income: number;
  settle_text: string;
  start_date: string;
  end_date: string | null;
  last_settled_date: string;
  status: string;
}

function addDays(dateStr: string, n: number): string {
  const t = Date.parse(dateStr + 'T00:00:00Z') + n * 86400000;
  return new Date(t).toISOString().slice(0, 10);
}
function dayDiff(from: string, to: string): number {
  const a = Date.parse(from + 'T00:00:00Z');
  const b = Date.parse(to + 'T00:00:00Z');
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86400000);
}

/** 新增一张延迟收益卡（购买时调用）；收益从次日起按自然日累计，签到时结算 */
export async function addIncomeCard(env: Env, guildId: string, userId: string, item: ShopItem, today: string): Promise<void> {
  const endDate = item.card_days > 0 ? addDays(today, item.card_days) : null;
  await env.DB
    .prepare("INSERT INTO seniority_income_cards (guild_id, user_id, item_id, item_name, daily_income, settle_text, start_date, end_date, last_settled_date, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE')")
    .bind(guildId, userId, item.id, item.name, Math.max(0, item.daily_income), item.settle_text || '', today, endDate, today)
    .run();
}

/** 结算某用户全部生效收益卡到 today，返回总收益与结算文案行 */
export async function settleIncomeCards(env: Env, guildId: string, userId: string, today: string): Promise<{ total: number; lines: string[] }> {
  const rows = await env.DB
    .prepare("SELECT * FROM seniority_income_cards WHERE guild_id = ? AND user_id = ? AND status = 'ACTIVE'")
    .bind(guildId, userId)
    .all<IncomeCard>();
  const cards = rows.results ?? [];
  let total = 0;
  const lines: string[] = [];
  const updates: D1PreparedStatement[] = [];
  for (const c of cards) {
    const capDate = c.end_date && c.end_date < today ? c.end_date : today;
    const days = dayDiff(c.last_settled_date, capDate);
    if (days <= 0) continue;
    const amount = Math.max(0, c.daily_income) * days;
    total += amount;
    const tpl = (c.settle_text || '').trim() || '「{item}」延迟收益：{days} 天 × {income} = +{total}';
    lines.push(
      tpl
        .replace(/\{item\}/g, c.item_name)
        .replace(/\{days\}/g, String(days))
        .replace(/\{income\}/g, String(c.daily_income))
        .replace(/\{total\}/g, String(amount))
        .replace(/\[zili\]/gi, String(amount))
    );
    const ended = !!(c.end_date && capDate >= c.end_date);
    updates.push(env.DB.prepare('UPDATE seniority_income_cards SET last_settled_date = ?, status = ? WHERE id = ?').bind(capDate, ended ? 'ENDED' : 'ACTIVE', c.id));
  }
  if (updates.length) await env.DB.batch(updates);
  return { total, lines };
}

export async function listShopItems(db: D1Database, guildId: string, onlyEnabled = false, shopKey: 'seniority' | 'farm' = 'seniority'): Promise<ShopItem[]> {
  // 统一按 sort_order 升序、id 兜底；管理端与 Bot 复用同一排序口径
  // shop_key：seniority=原资历商店 / farm=农场商店（共用商品表，按板块互相过滤）
  const sql = onlyEnabled
    ? "SELECT * FROM seniority_shop_items WHERE guild_id = ? AND shop_key = ? AND enabled = 1 ORDER BY sort_order ASC, id ASC"
    : "SELECT * FROM seniority_shop_items WHERE guild_id = ? AND shop_key = ? ORDER BY sort_order ASC, id ASC";
  return db.prepare(sql).bind(guildId, shopKey).all<ShopItem>().then((r) => r.results ?? []);
}

/**
 * 批量保存排序：要求提交的是该服务器“完整、无重复、无缺失、无额外”的商品 ID 有序数组。
 * 校验通过后按数组位置写入 1..N（每条带 guild_id 条件，防跨服务器误更新）。
 */
export async function reorderShopItems(db: D1Database, guildId: string, itemIds: number[], shopKey: 'seniority' | 'farm' = 'seniority'): Promise<{ ok: boolean; error?: string }> {
  const cur = await db.prepare('SELECT id FROM seniority_shop_items WHERE guild_id = ? AND shop_key = ?').bind(guildId, shopKey).all<{ id: number }>();
  const current = new Set((cur.results ?? []).map((r) => r.id));
  if (!Array.isArray(itemIds) || itemIds.length !== current.size) return { ok: false, error: '商品集合不完整（可能有新增/删除），请刷新后重试' };
  const seen = new Set<number>();
  for (const id of itemIds) {
    if (!Number.isInteger(id) || !current.has(id) || seen.has(id)) return { ok: false, error: '商品 ID 无效、重复或不属于当前服务器' };
    seen.add(id);
  }
  if (itemIds.length) {
    await db.batch(itemIds.map((id, idx) => db.prepare('UPDATE seniority_shop_items SET sort_order = ? WHERE guild_id = ? AND shop_key = ? AND id = ?').bind(idx + 1, guildId, shopKey, id)));
  }
  return { ok: true };
}

async function countRedemptions(db: D1Database, guildId: string, userId: string, itemId: number, resetHours = 0): Promise<number> {
  if (resetHours > 0) {
    // 整点小时块计时：每笔购买归入所在整点小时，从购买块起保留 N 个整点小时块。
    // 当前小时块 >= 购买小时块 + N 时，该笔记录不再计入限购。
    const hours = Math.max(1, Math.floor(resetHours));
    const row = await db
      .prepare("SELECT COUNT(*) AS n FROM seniority_redemptions WHERE guild_id = ? AND user_id = ? AND item_id = ? AND status = 'DONE' AND CAST(strftime('%s', created_at) AS INTEGER) / 3600 >= CAST(strftime('%s', 'now') AS INTEGER) / 3600 - ?")
      .bind(guildId, userId, itemId, hours - 1)
      .first<{ n: number }>();
    return Number(row?.n ?? 0);
  }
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
  /** 若为身份组商品，返回入柜的身份组 ID（用于提示去荣誉柜穿戴） */
  wardrobeRole?: string | null;
}

export async function doPurchase(env: Env, guildId: string, userId: string, itemId: number, shopKey: 'seniority' | 'farm' = 'seniority'): Promise<PurchaseResult> {
  const item = await env.DB.prepare('SELECT * FROM seniority_shop_items WHERE guild_id = ? AND id = ?').bind(guildId, itemId).first<ShopItem>();
  if (!item || !item.enabled || String(item.shop_key || 'seniority') !== shopKey) return { ok: false, message: '商品不存在或已下架', balance: await getBalance(env.DB, guildId, userId) };
  if (!env.BOT_TOKEN) return { ok: false, message: 'Bot 未配置，暂无法购买', balance: await getBalance(env.DB, guildId, userId) };

  if (item.per_user_limit != null) {
    const cnt = await countRedemptions(env.DB, guildId, userId, itemId, Number(item.limit_reset_hours || 0));
    if (cnt >= item.per_user_limit) {
      const resetText = item.limit_reset_hours && item.limit_reset_hours > 0 ? `（每 ${item.limit_reset_hours} 小时刷新）` : '（终身）';
      return { ok: false, message: `你已达该商品每人限购上限（${item.per_user_limit}）${resetText}`, balance: await getBalance(env.DB, guildId, userId) };
    }
  }
  const before = await getBalance(env.DB, guildId, userId);
  // 鸡屎优先：配了鸡屎价格且鸡屎够，就直接扣鸡屎；否则走资历
  // 农场商店不支持鸡屎支付，强制 jishiPrice=0、只走资历
  const jishiPrice = shopKey === 'farm' ? 0 : Math.max(0, Number(item.jishi_price || 0));
  const jishiHave = jishiPrice > 0 ? await getChickenShit(env, guildId, userId) : 0;
  const payWithJishi = jishiPrice > 0 && jishiHave >= jishiPrice;
  const cashPrice = Math.max(0, Number(item.price || 0));
  const canPayCash = cashPrice > 0 && before >= cashPrice;
  if (!payWithJishi && !canPayCash) {
    if (cashPrice <= 0 && jishiPrice > 0) {
      return { ok: false, message: `鸡屎不足：该商品需 ${formatJin(jishiPrice)} 斤鸡屎，你当前 ${formatJin(jishiHave)} 斤。`, balance: before };
    }
    const hint = jishiPrice > 0 ? `（或用 ${formatJin(jishiPrice)} 斤鸡屎，你当前 ${formatJin(jishiHave)} 斤）` : '';
    return { ok: false, message: `资历不足：该商品需 ${cashPrice} 资历，你当前只有 ${before}${hint}。`, balance: before };
  }

  let paidJishi = 0;
  if (payWithJishi) {
    const left = await addChickenShit(env, guildId, userId, -jishiPrice);
    if (left < 0) return { ok: false, message: `鸡屎不足：该商品需 ${formatJin(jishiPrice)} 斤鸡屎`, balance: before };
    paidJishi = jishiPrice;
  } else {
    const d = await debit(env.DB, guildId, userId, cashPrice, `购买「${item.name}」`, 'SHOP', String(itemId));
    if (!d.ok) return { ok: false, message: `资历不足：该商品需 ${cashPrice} 资历，你当前只有 ${d.balance}。`, balance: d.balance };
  }
  // 任何失败都要按原支付方式退回
  const refundPaid = async (reason: string): Promise<void> => {
    if (paidJishi > 0) {
      await addChickenShit(env, guildId, userId, paidJishi).catch(() => null);
      return;
    }
    await refund(env.DB, guildId, userId, cashPrice, reason, 'SHOP', String(itemId));
  };
  const payText = paidJishi > 0 ? `${formatJin(paidJishi)} 斤鸡屎` : `${cashPrice} 资历`;

  // 库存扣减（仅限量商品；原子，防止超卖）
  let stockTaken = false;
  if (item.stock != null) {
    const s = await env.DB.prepare("UPDATE seniority_shop_items SET stock = stock - 1 WHERE id = ? AND guild_id = ? AND (stock IS NULL OR stock >= 1)").bind(itemId, guildId).run();
    if ((s.meta.changes ?? 0) === 0) {
      await refundPaid('购买退款（库存不足）');
      const bal = await getBalance(env.DB, guildId, userId);
      return { ok: false, message: `库存不足，已退还 ${payText}。当前资历：${bal}`, balance: bal };
    }
    stockTaken = true;
  }

  const red = await env.DB.prepare("INSERT INTO seniority_redemptions (guild_id, user_id, item_id, cost, status) VALUES (?, ?, ?, ?, 'PROCESSING')").bind(guildId, userId, itemId, paidJishi > 0 ? 0 : cashPrice).run();
  const redId = Number(red.meta.last_row_id);

  // 延迟收益卡：不发放身份组，生成收益卡台账；收益在签到结算
  if (item.item_type === 'INCOME_CARD') {
    const cfg = await getSeniorityConfig(env.DB, guildId);
    const today = businessDate(cfg.timezone);
    try {
      await addIncomeCard(env, guildId, userId, item, today);
    } catch (e) {
      console.error('[shop] addIncomeCard error:', e);
      await env.DB.prepare("UPDATE seniority_redemptions SET status = 'FAILED' WHERE id = ?").bind(redId).run();
      if (stockTaken) await env.DB.prepare('UPDATE seniority_shop_items SET stock = stock + 1 WHERE id = ? AND guild_id = ? AND stock IS NOT NULL').bind(itemId, guildId).run();
      await refundPaid(`购买退款（生成收益卡失败：${item.name}）`);
      const bal = await getBalance(env.DB, guildId, userId);
      return { ok: false, message: `购买「${item.name}」失败，已退还 ${payText}。当前资历：${bal}`, balance: bal };
    }
    await env.DB.prepare("UPDATE seniority_redemptions SET status = 'DONE' WHERE id = ?").bind(redId).run();
    const bal = await getBalance(env.DB, guildId, userId);
    const daysText = item.card_days > 0 ? `有效期 ${item.card_days} 天` : '长期有效';
    const announce = `恭喜 <@${userId}> 购买了「${item.name}」延迟收益卡！（每日 ${item.daily_income} 资历，${daysText}）`;
    return { ok: true, message: `${announce}（已扣 ${payText}）剩余资历：${bal}`, balance: bal, announce: item.announce ? announce : null };
  }

  // 道具商品：不发放身份组，直接把道具数量加到用户背包（/我的道具 查看）
  if (item.item_type === 'PROP') {
    const propId = Number(item.prop_id || 0);
    const qty = Math.max(0, Math.trunc(Number(item.prop_quantity || 0)));
    const prop = propId > 0 && qty > 0 ? await getPropById(env.DB, guildId, propId).catch(() => null) : null;
    let addOk = false;
    if (prop) {
      try {
        await addUserProp(env.DB, guildId, userId, propId, qty);
        addOk = true;
      } catch (e) {
        console.error('[shop] addUserProp error:', e);
      }
    }
    if (!addOk) {
      await env.DB.prepare("UPDATE seniority_redemptions SET status = 'FAILED' WHERE id = ?").bind(redId).run();
      if (stockTaken) await env.DB.prepare('UPDATE seniority_shop_items SET stock = stock + 1 WHERE id = ? AND guild_id = ? AND stock IS NOT NULL').bind(itemId, guildId).run();
      await refundPaid(`购买退款（发放道具失败：${item.name}）`);
      const bal = await getBalance(env.DB, guildId, userId);
      return { ok: false, message: `购买「${item.name}」失败，已退还 ${payText}。当前资历：${bal}`, balance: bal };
    }
    await env.DB.prepare("UPDATE seniority_redemptions SET status = 'DONE' WHERE id = ?").bind(redId).run();
    const bal = await getBalance(env.DB, guildId, userId);
    const propName = String((prop as { name?: string })?.name || item.name);
    const announce = `恭喜 <@${userId}> 购买了「${item.name}」！获得道具「${propName}」×${qty}（/我的道具 查看）。`;
    return { ok: true, message: `${announce}（已扣 ${payText}）剩余资历：${bal}`, balance: bal, announce: item.announce ? announce : null };
  }

  let wOk = false;
  let wExt = false;
  try {
    const w = await addOrExtendWardrobe(env, guildId, userId, item.role_id, item.name, 'SHOP', item.duration_minutes);
    wExt = w.extended;
    wOk = true;
  } catch (e) {
    console.error('[wardrobe] add error', e);
  }
  if (!wOk) {
    await env.DB.prepare("UPDATE seniority_redemptions SET status = 'FAILED' WHERE id = ?").bind(redId).run();
    if (stockTaken) await env.DB.prepare('UPDATE seniority_shop_items SET stock = stock + 1 WHERE id = ? AND guild_id = ? AND stock IS NOT NULL').bind(itemId, guildId).run();
    await refundPaid(`购买退款（放入荣誉柜失败：${item.name}）`);
    const bal = await getBalance(env.DB, guildId, userId);
    return { ok: false, message: `购买「${item.name}」时放入荣誉柜失败，已自动退还 ${payText}。当前资历：${bal}`, balance: bal };
  }

  await env.DB.prepare("UPDATE seniority_redemptions SET status = 'DONE' WHERE id = ?").bind(redId).run();
  const bal = await getBalance(env.DB, guildId, userId);
  const durText = `${fmtDurationHours(item.duration_minutes)}${wExt ? '（已叠加时长）' : ''}`;
  const announce = `恭喜 <@${userId}> 购买了「${item.name}」！奖励身份组：${durText}（已放入荣誉柜）。`;
  return { ok: true, message: `${announce} 用 /荣誉柜 穿戴。（已扣 ${payText}）剩余资历：${bal}`, balance: bal, announce: item.announce ? announce : null, wardrobeRole: item.role_id };
}

// ---------------- 后台查询 ----------------
export async function listAccounts(db: D1Database, guildId: string, limit: number, offset: number) {
  const [list, total] = await Promise.all([
    db
      .prepare(
        `SELECT a.*, u.username AS user_name, u.global_name AS user_global_name
           FROM seniority_accounts a
           LEFT JOIN users u ON u.discord_id = a.user_id
          WHERE a.guild_id = ?
          ORDER BY a.balance DESC, a.updated_at DESC
          LIMIT ? OFFSET ?`
      )
      .bind(guildId, limit, offset)
      .all(),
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
  currency?: 'ZILI' | 'JISHI';
  chickenShitAfter?: number;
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
  actor: { discord_id: string; username: string },
  currency: 'ZILI' | 'JISHI' = 'ZILI'
): Promise<TestGrantResult> {
  const cfg = await getSeniorityConfig(env.DB, guildId);
  if (cfg.test_mode !== 1) throw new Error('请先开启资历测试模式');
  const batchId = crypto.randomUUID();
  if (currency === 'JISHI') {
    const after = await addChickenShit(env, guildId, targetUserId, amount, '测试模式发放');
    await env.DB.prepare('INSERT INTO audit_log (actor_id, actor_name, action, detail) VALUES (?, ?, ?, ?)').bind(actor.discord_id, actor.username, 'SENIORITY_TEST_GRANT', `测试模式发放鸡屎：操作者 ${actor.username}（${actor.discord_id}），目标 ${targetUserId}，数量 ${amount} 斤，批次 ${batchId}`).run();
    return { targetUserId, amount, balanceAfter: after, batchId, currency: 'JISHI', chickenShitAfter: after };
  }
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

// ---------------- 限时活动（比比谁更黑） ----------------
export interface SeniorityActivity {
  id: number;
  guild_id: string;
  mode: string;
  title: string;
  target_role_id: string;
  reward_role_id: string;
  reward_duration_minutes: number | null;
  start_at: number;
  end_at: number;
  status: string;
  winner_user_id: string | null;
  winner_minutes: number | null;
  settled_at: string | null;
  created_at: string;
}

export async function listActivities(db: D1Database, guildId: string): Promise<SeniorityActivity[]> {
  return db.prepare('SELECT * FROM seniority_activities WHERE guild_id = ? ORDER BY id DESC').bind(guildId).all<SeniorityActivity>().then((r) => r.results ?? []);
}

/** 抽奖获得目标身份组时，累计该用户在本期活动中的时长（分钟）；永久/无时长不计 */
export async function recordActivityGrant(env: Env, guildId: string, userId: string, roleId: string | null, durationMinutes: number | null): Promise<void> {
  if (!roleId) return;
  const minutes = durationMinutes == null ? 0 : Math.max(0, durationMinutes);
  if (minutes <= 0) return;
  const now = Date.now();
  const act = await env.DB
    .prepare("SELECT id FROM seniority_activities WHERE guild_id = ? AND status = 'ACTIVE' AND target_role_id = ? AND start_at <= ? AND end_at > ? ORDER BY id DESC LIMIT 1")
    .bind(guildId, roleId, now, now)
    .first<{ id: number }>();
  if (!act) return;
  await env.DB
    .prepare("INSERT INTO seniority_activity_entries (guild_id, activity_id, user_id, total_minutes) VALUES (?, ?, ?, ?) ON CONFLICT(activity_id, user_id) DO UPDATE SET total_minutes = total_minutes + excluded.total_minutes, updated_at = datetime('now')")
    .bind(guildId, act.id, userId, minutes)
    .run();
}

/** 结算一期活动：累计时长最多者获得奖励身份组（时长由活动配置决定） */
export async function settleActivity(env: Env, guildId: string, activityId: number): Promise<{ ok: boolean; message: string }> {
  const a = await env.DB.prepare('SELECT * FROM seniority_activities WHERE guild_id = ? AND id = ?').bind(guildId, activityId).first<SeniorityActivity>();
  if (!a) return { ok: false, message: '活动不存在' };
  if (a.status !== 'ACTIVE') return { ok: false, message: '该活动已结束' };
  const top = await env.DB
    .prepare('SELECT user_id, total_minutes FROM seniority_activity_entries WHERE activity_id = ? ORDER BY total_minutes DESC, updated_at ASC LIMIT 1')
    .bind(activityId)
    .first<{ user_id: string; total_minutes: number }>();
  let winner: string | null = null;
  let wmin: number | null = null;
  let msg = '';
  if (top && top.total_minutes > 0) {
    winner = top.user_id;
    wmin = top.total_minutes;
  }
  if (winner && a.reward_role_id) {
    let ok = false;
    try {
      await addOrExtendWardrobe(env, guildId, winner, a.reward_role_id, a.title || '活动奖励', 'ACTIVITY', a.reward_duration_minutes);
      ok = true;
    } catch (e) {
      console.error('[wardrobe] activity add error', e);
    }
    if (!ok) {
      await addPending(env.DB, guildId, winner, a.reward_role_id, 'ACTIVITY', `活动「${a.title}」奖励放入荣誉柜失败`);
      msg = '已结算，但奖励放入荣誉柜失败，已记入待办';
    } else {
      msg = '已结算并放入荣誉柜（获奖者可用 /荣誉柜 穿戴）';
    }
  } else if (!winner) {
    msg = '已结算：无人参与';
  } else {
    msg = '已结算';
  }
  await env.DB
    .prepare("UPDATE seniority_activities SET status = 'SETTLED', winner_user_id = ?, winner_minutes = ?, settled_at = datetime('now') WHERE id = ? AND guild_id = ?")
    .bind(winner, wmin, activityId, guildId)
    .run();
  return { ok: true, message: msg };
}

/** Cron：结算所有已到结束时间的活动 */
export async function processDueActivities(env: Env): Promise<{ processed: number }> {
  if (!env.GUILD_ID) return { processed: 0 };
  const now = Date.now();
  const rows = await env.DB.prepare("SELECT id, guild_id FROM seniority_activities WHERE status = 'ACTIVE' AND end_at <= ?").bind(now).all<{ id: number; guild_id: string }>();
  let n = 0;
  for (const r of rows.results ?? []) {
    try {
      const res = await settleActivity(env, r.guild_id, r.id);
      if (res.ok) n++;
    } catch (e) {
      console.error('[activity] settle error', e);
    }
  }
  if (n > 0) console.log(`[activity] settled ${n}`);
  return { processed: n };
}

export async function getActivityEntries(db: D1Database, activityId: number): Promise<Array<{ user_id: string; total_minutes: number }>> {
  return db
    .prepare('SELECT user_id, total_minutes FROM seniority_activity_entries WHERE activity_id = ? ORDER BY total_minutes DESC LIMIT 50')
    .bind(activityId)
    .all<{ user_id: string; total_minutes: number }>()
    .then((r) => r.results ?? []);
}

// ---------------- 荣誉柜（获得身份组先入柜，手动穿戴，同时只穿一个） ----------------
export interface WardrobeItem {
  id: number;
  guild_id: string;
  user_id: string;
  role_id: string;
  item_name: string;
  source: string;
  duration_minutes: number | null;
  expires_at: string | null;
  status: string;
  created_at: string;
  updated_at: string;
}

/** 入柜或叠加同名时长（不立即上身）；返回条目 id 与是否叠加 */
export async function addOrExtendWardrobe(env: Env, guildId: string, userId: string, roleId: string, itemName: string, source: string, durationMinutes: number | null): Promise<{ itemId: number; extended: boolean; expiresAt: string | null }> {
  if (!roleId) throw new Error('缺少身份组');
  const existing = await env.DB
    .prepare("SELECT * FROM seniority_wardrobe WHERE guild_id = ? AND user_id = ? AND role_id = ? AND status IN ('OWNED','EQUIPPED') ORDER BY id DESC LIMIT 1")
    .bind(guildId, userId, roleId)
    .first<WardrobeItem>();
  if (durationMinutes == null) {
    // 永久：已有则升级为永久，否则新建
    if (existing) {
      await env.DB.prepare("UPDATE seniority_wardrobe SET duration_minutes = NULL, expires_at = NULL, item_name = ?, updated_at = datetime('now') WHERE id = ?").bind(itemName, existing.id).run();
      return { itemId: existing.id, extended: true, expiresAt: null };
    }
    const res = await env.DB.prepare("INSERT INTO seniority_wardrobe (guild_id, user_id, role_id, item_name, source, duration_minutes, expires_at, status) VALUES (?, ?, ?, ?, ?, NULL, NULL, 'OWNED')").bind(guildId, userId, roleId, itemName, source).run();
    return { itemId: Number(res.meta.last_row_id), extended: false, expiresAt: null };
  }
  const minutes = Math.max(0, durationMinutes);
  if (existing) {
    // 已经是永久条目：限时奖励不再叠加，也不能把 expires_at 从 NULL 改成时间（那会降级成限时）
    if (existing.expires_at == null) {
      return { itemId: existing.id, extended: false, expiresAt: null };
    }
    const newExp = addMinutesUtc(existing.expires_at, minutes);
    await env.DB.prepare("UPDATE seniority_wardrobe SET expires_at = ?, duration_minutes = COALESCE(duration_minutes, 0) + ?, item_name = ?, updated_at = datetime('now') WHERE id = ?").bind(newExp, minutes, itemName, existing.id).run();
    return { itemId: existing.id, extended: true, expiresAt: newExp };
  }
  const exp = addMinutesUtc(null, minutes);
  const res = await env.DB.prepare("INSERT INTO seniority_wardrobe (guild_id, user_id, role_id, item_name, source, duration_minutes, expires_at, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'OWNED')").bind(guildId, userId, roleId, itemName, source, minutes, exp).run();
  return { itemId: Number(res.meta.last_row_id), extended: false, expiresAt: exp };
}

export async function listWardrobe(db: D1Database, guildId: string, userId: string): Promise<WardrobeItem[]> {
  return db.prepare("SELECT * FROM seniority_wardrobe WHERE guild_id = ? AND user_id = ? AND status IN ('OWNED','EQUIPPED') ORDER BY (status = 'EQUIPPED') DESC, id ASC").bind(guildId, userId).all<WardrobeItem>().then((r) => r.results ?? []);
}

export async function getEquippedItem(db: D1Database, guildId: string, userId: string): Promise<WardrobeItem | null> {
  return db.prepare("SELECT * FROM seniority_wardrobe WHERE guild_id = ? AND user_id = ? AND status = 'EQUIPPED' LIMIT 1").bind(guildId, userId).first<WardrobeItem>();
}

/** 以 Discord 实际成员身份组为准，同步荣誉柜的“穿戴中/未穿戴”状态（兼容历史直接发放的角色） */
export async function syncWardrobeFromMember(env: Env, guildId: string, userId: string): Promise<void> {
  if (!env.BOT_TOKEN) return;
  const member = await getMemberRoles(env.BOT_TOKEN, guildId, userId);
  if (!member) return;
  const items = await env.DB
    .prepare("SELECT id, role_id, status FROM seniority_wardrobe WHERE guild_id = ? AND user_id = ? AND status IN ('OWNED','EQUIPPED')")
    .bind(guildId, userId)
    .all<{ id: number; role_id: string; status: string }>();
  const stmts: D1PreparedStatement[] = [];
  for (const it of items.results ?? []) {
    // 屎盆子 / 牛奶碗生效期间，不能因为成员被临时扣上这个身份组就把柜里同角色的条目同步成“穿戴中”
    const want = member.has(it.role_id) && !(it.status === 'OWNED' && (await isForcedTitleActive(env.DB, guildId, userId, it.role_id))) ? 'EQUIPPED' : 'OWNED';
    if (it.status !== want) stmts.push(env.DB.prepare("UPDATE seniority_wardrobe SET status = ?, updated_at = datetime('now') WHERE id = ?").bind(want, it.id));
  }
  if (stmts.length) await env.DB.batch(stmts);
}

/** 穿戴指定条目：先脱掉身上/穿戴中的其它荣誉柜身份组，再带上新的；同时只穿一个 */
export async function equipWardrobeItem(env: Env, guildId: string, userId: string, itemId: number): Promise<{ ok: boolean; message: string }> {
  const item = await env.DB.prepare('SELECT * FROM seniority_wardrobe WHERE id = ? AND guild_id = ? AND user_id = ?').bind(itemId, guildId, userId).first<WardrobeItem>();
  if (!item) return { ok: false, message: '该身份组不在你的荣誉柜里' };
  if (item.status === 'EQUIPPED') return { ok: true, message: '该身份组已在穿戴中' };
  if (item.status !== 'OWNED') return { ok: false, message: '该身份组已失效' };
  if (!env.BOT_TOKEN) return { ok: false, message: 'Bot 未配置，暂无法穿戴' };
  // 兼容历史：把除目标外、仍在身上的荣誉柜身份组全部脱掉，保证只留一个
  const member = await getMemberRoles(env.BOT_TOKEN, guildId, userId);
  const others = await env.DB
    .prepare("SELECT id, role_id, duration_minutes, expires_at FROM seniority_wardrobe WHERE guild_id = ? AND user_id = ? AND status IN ('OWNED','EQUIPPED') AND id <> ?")
    .bind(guildId, userId, item.id)
    .all<{ id: number; role_id: string; duration_minutes: number | null; expires_at: string | null }>();
  for (const o of others.results ?? []) {
    // 永久条目不动：换穿限时身份组不能把永久的身份组脱下来（否则等于被覆盖）
    if (o.duration_minutes == null && o.expires_at == null) continue;
    // 屎盆子头衔生效中：不能被换穿别的身份组顶掉
    if (await isForcedTitleActive(env.DB, guildId, userId, o.role_id)) continue;
    if (member && member.has(o.role_id)) {
      await removeMemberRole(env.BOT_TOKEN, guildId, userId, o.role_id);
    }
    await env.DB.prepare("UPDATE seniority_wardrobe SET status = 'OWNED', updated_at = datetime('now') WHERE id = ?").bind(o.id).run();
  }
  const r = await addMemberRole(env.BOT_TOKEN, guildId, userId, item.role_id);
  if (!r.ok && r.status !== 404) return { ok: false, message: `穿戴失败（${r.status}），请检查 Bot 权限与角色层级` };
  await env.DB.prepare("UPDATE seniority_wardrobe SET status = 'EQUIPPED', updated_at = datetime('now') WHERE id = ?").bind(item.id).run();
  return { ok: true, message: `已穿戴「${item.item_name || item.role_id}」` };
}

export async function unequipWardrobe(env: Env, guildId: string, userId: string): Promise<{ ok: boolean; message: string }> {
  const cur = await getEquippedItem(env.DB, guildId, userId);
  if (!cur) return { ok: false, message: '当前没有穿戴中的身份组' };
  // 屎盆子头衔生效中：不能脱下
  if (await isForcedTitleActive(env.DB, guildId, userId, cur.role_id)) {
    return { ok: false, message: '这个头衔在「屎盆子」效果生效中，暂时脱不下来' };
  }
  if (env.BOT_TOKEN) await removeMemberRole(env.BOT_TOKEN, guildId, userId, cur.role_id);
  await env.DB.prepare("UPDATE seniority_wardrobe SET status = 'OWNED', updated_at = datetime('now') WHERE id = ?").bind(cur.id).run();
  return { ok: true, message: '已卸下当前身份组' };
}

// ---------------- 屎盆子：强制头衔（生效期间不可脱下） ----------------

/** 屎盆子一次使用的强制时长（分钟） */
export const BADTITLE_MINUTES = 10;

/** 给某成员叠加「强制头衔」到期时间（同头衔生效中再使用 → 时长叠加），返回到期时间（UTC 字符串） */
export async function addForcedTitle(env: Env, guildId: string, userId: string, roleId: string, minutes: number = BADTITLE_MINUTES): Promise<{ expiresAt: string }> {
  const cur = await env.DB
    .prepare("SELECT role_id, expires_at, pre_equipped FROM forced_titles WHERE guild_id = ? AND user_id = ? AND expires_at > datetime('now')")
    .bind(guildId, userId)
    .first<{ role_id: string; expires_at: string; pre_equipped: number }>();
  // 换了一种强制头衔（屎盆子 / 牛奶碗互相覆盖）：先把旧的头衔身份组摘掉
  if (cur && cur.role_id !== roleId && env.BOT_TOKEN) {
    try {
      await removeMemberRole(env.BOT_TOKEN, guildId, userId, cur.role_id);
    } catch (e) {
      console.error('[forced-title] remove overridden title error', e);
    }
    // 旧强制头衔不是目标原本就在穿戴的 → 把被同步误标成“穿戴中”的荣誉柜条目恢复为未穿戴
    if (!Number(cur.pre_equipped || 0)) {
      await env.DB.prepare("UPDATE seniority_wardrobe SET status = 'OWNED', updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND role_id = ? AND status = 'EQUIPPED'").bind(guildId, userId, cur.role_id).run().catch(() => null);
    }
  }
  // 记录扣头衔之前该角色是否本来就在荣誉柜里穿戴中：到期时只有这种情况才保留身份组
  let preEquipped = 0;
  if (cur && cur.role_id === roleId) {
    preEquipped = Number(cur.pre_equipped || 0);
  } else {
    const eq = await env.DB
      .prepare("SELECT 1 AS x FROM seniority_wardrobe WHERE guild_id = ? AND user_id = ? AND role_id = ? AND status = 'EQUIPPED' AND (expires_at IS NULL OR expires_at > datetime('now')) LIMIT 1")
      .bind(guildId, userId, roleId)
      .first<{ x: number }>();
    preEquipped = eq ? 1 : 0;
  }
  const expiresAt = cur && cur.role_id === roleId ? addMinutesUtc(cur.expires_at, minutes) : addMinutesUtc(null, minutes);
  await env.DB
    .prepare(
      "INSERT INTO forced_titles (guild_id, user_id, role_id, expires_at, pre_equipped, updated_at) VALUES (?, ?, ?, ?, ?, datetime('now')) " +
        "ON CONFLICT(guild_id, user_id) DO UPDATE SET role_id = excluded.role_id, expires_at = excluded.expires_at, pre_equipped = excluded.pre_equipped, updated_at = datetime('now')"
    )
    .bind(guildId, userId, roleId, expiresAt, preEquipped)
    .run();
  return { expiresAt };
}

/** 该身份组当前是否处于「屎盆子」生效中（生效期间荣誉柜的脱下 / 换穿 / 到期清理都不能摘掉它） */
export async function isForcedTitleActive(db: D1Database, guildId: string, userId: string, roleId: string): Promise<boolean> {
  const row = await db
    .prepare("SELECT 1 AS x FROM forced_titles WHERE guild_id = ? AND user_id = ? AND role_id = ? AND expires_at > datetime('now') LIMIT 1")
    .bind(guildId, userId, roleId)
    .first<{ x: number }>();
  return !!row;
}

/** Cron：屎盆子 / 牛奶碗头衔到期 → 自动移除该身份组（原本就在穿戴、或有有效授予记录的保留） */
export async function processDueForcedTitles(env: Env): Promise<{ processed: number }> {
  if (!env.GUILD_ID) return { processed: 0 };
  const rows = await env.DB
    .prepare("SELECT user_id, role_id, pre_equipped FROM forced_titles WHERE guild_id = ? AND expires_at <= datetime('now')")
    .bind(env.GUILD_ID)
    .all<{ user_id: string; role_id: string; pre_equipped: number }>();
  let n = 0;
  for (const r of rows.results ?? []) {
    // 有效授予记录：该身份组是成员本来就有的（不是屎盆子/牛奶碗临时扣上的）→ 保留
    const g = await env.DB
      .prepare("SELECT 1 AS x FROM seniority_grants WHERE guild_id = ? AND user_id = ? AND role_id = ? AND status = 'ACTIVE' AND (expires_at IS NULL OR expires_at > datetime('now')) LIMIT 1")
      .bind(env.GUILD_ID, r.user_id, r.role_id)
      .first<{ x: number }>();
    let keep = !!g;
    if (!keep && Number(r.pre_equipped || 0) === 1) {
      // 扣头衔之前本来就在荣誉柜里穿戴这个身份组：保持穿戴
      const w = await env.DB
        .prepare("SELECT 1 AS x FROM seniority_wardrobe WHERE guild_id = ? AND user_id = ? AND role_id = ? AND status = 'EQUIPPED' AND (expires_at IS NULL OR expires_at > datetime('now')) LIMIT 1")
        .bind(env.GUILD_ID, r.user_id, r.role_id)
        .first<{ x: number }>();
      keep = !!w;
    }
    if (!keep) {
      let removedOk = false;
      if (env.BOT_TOKEN) {
        try {
          const rr = await removeMemberRole(env.BOT_TOKEN, env.GUILD_ID, r.user_id, r.role_id);
          removedOk = rr.ok || rr.status === 404;
          if (!removedOk) console.error('[forced-title] remove rejected', rr.status, r.user_id, r.role_id);
        } catch (e) {
          console.error('[forced-title] remove expired title error', e);
        }
      }
      // 荣誉柜同角色条目若是被“同步”误标成穿戴中，恢复为未穿戴（道具本身还在荣誉柜里）
      await env.DB.prepare("UPDATE seniority_wardrobe SET status = 'OWNED', updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND role_id = ? AND status = 'EQUIPPED'").bind(env.GUILD_ID, r.user_id, r.role_id).run().catch(() => null);
      if (!removedOk) {
        // 移除失败（网络 / 限流 / 权限 / 角色层级等）：标记为必须移除并保留记录，下个定时任务继续重试
        await env.DB.prepare("UPDATE forced_titles SET pre_equipped = 0, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ?").bind(env.GUILD_ID, r.user_id).run().catch(() => null);
        continue;
      }
    }
    await env.DB.prepare('DELETE FROM forced_titles WHERE guild_id = ? AND user_id = ?').bind(env.GUILD_ID, r.user_id).run();
    n++;
  }
  if (n > 0) console.log(`[forced-title] expired ${n}`);
  // 一次性清理：修复之前因荣誉柜同角色条目（未实际穿戴/仅被同步成穿戴中）而保留身份组的历史遗留
  await cleanupForcedTitleLeftovers(env).catch((e) => console.error('[forced-title] cleanup error', e));
  return { processed: n };
}

/** 一次性清理历史遗留：强制头衔到期后因荣誉柜同角色条目（未实际穿戴）被保留的身份组；标记写入 bot_config 后不再重复跑 */
async function cleanupForcedTitleLeftovers(env: Env): Promise<void> {
  if (!env.GUILD_ID || !env.BOT_TOKEN) return;
  const done = await env.DB.prepare("SELECT value FROM bot_config WHERE key = 'forced_title_cleanup_v1'").first<{ value: string }>();
  if (done?.value === 'done') return;
  const cfg = await env.DB.prepare("SELECT key, value FROM bot_config WHERE key IN ('bad_title_role_id', 'milk_title_role_id')").all<{ key: string; value: string }>();
  const roleIds = (cfg.results ?? []).map((r) => String(r.value || '').trim()).filter((v) => /^\d{6,25}$/.test(v));
  if (!roleIds.length) return;
  let removed = 0;
  for (const roleId of roleIds) {
    // 候选：荣誉柜里有该角色未穿戴 / 穿戴中条目的人 + 今天功能上线后被更新过的条目（可能被同步误标或刚过期）
    const rows = await env.DB
      .prepare("SELECT DISTINCT user_id FROM seniority_wardrobe WHERE guild_id = ? AND role_id = ? AND (status IN ('OWNED','EQUIPPED') OR updated_at >= '2026-12-15 11:55:00')")
      .bind(env.GUILD_ID, roleId)
      .all<{ user_id: string }>();
    for (const row of rows.results ?? []) {
      const uid = String(row.user_id);
      // 强制头衔仍在生效的成员：交给正常到期流程
      if (await isForcedTitleActive(env.DB, env.GUILD_ID, uid, roleId)) continue;
      // 有效授予记录属于本人：不动
      const g = await env.DB
        .prepare("SELECT 1 AS x FROM seniority_grants WHERE guild_id = ? AND user_id = ? AND role_id = ? AND status = 'ACTIVE' AND (expires_at IS NULL OR expires_at > datetime('now')) LIMIT 1")
        .bind(env.GUILD_ID, uid, roleId)
        .first<{ x: number }>();
      if (g) continue;
      // 该条目在今天功能上线前已是正常穿戴中：尊重原穿戴，不动
      const pre = await env.DB
        .prepare("SELECT 1 AS x FROM seniority_wardrobe WHERE guild_id = ? AND user_id = ? AND role_id = ? AND status = 'EQUIPPED' AND updated_at < '2026-12-15 11:55:00' AND (expires_at IS NULL OR expires_at > datetime('now')) LIMIT 1")
        .bind(env.GUILD_ID, uid, roleId)
        .first<{ x: number }>();
      if (pre) continue;
      const roles = await getMemberRoles(env.BOT_TOKEN, env.GUILD_ID, uid).catch(() => null);
      if (!roles || !roles.has(roleId)) continue;
      const rr = await removeMemberRole(env.BOT_TOKEN, env.GUILD_ID, uid, roleId);
      if (rr.ok || rr.status === 404) removed++;
      await env.DB.prepare("UPDATE seniority_wardrobe SET status = 'OWNED', updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND role_id = ? AND status = 'EQUIPPED'").bind(env.GUILD_ID, uid, roleId).run().catch(() => null);
    }
  }
  await env.DB.prepare("INSERT INTO bot_config (key, value, updated_at) VALUES ('forced_title_cleanup_v1', 'done', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = 'done', updated_at = datetime('now')").run();
  console.log('[forced-title] cleanup leftovers done, removed =', removed);
}

/** 该用户是否还以「永久」形式拥有这个身份组（永久柜内条目 / 永久授予记录） */
async function hasPermanentRoleSource(
  db: D1Database,
  guildId: string,
  userId: string,
  roleId: string,
  excludeWardrobeId?: number
): Promise<boolean> {
  const w = await db
    .prepare(
      "SELECT 1 AS x FROM seniority_wardrobe WHERE guild_id = ? AND user_id = ? AND role_id = ? AND status IN ('OWNED','EQUIPPED') AND duration_minutes IS NULL AND expires_at IS NULL AND id <> ? LIMIT 1"
    )
    .bind(guildId, userId, roleId, excludeWardrobeId ?? -1)
    .first<{ x: number }>();
  if (w) return true;
  const g = await db
    .prepare(
      "SELECT 1 AS x FROM seniority_grants WHERE guild_id = ? AND user_id = ? AND role_id = ? AND status = 'ACTIVE' AND expires_at IS NULL LIMIT 1"
    )
    .bind(guildId, userId, roleId)
    .first<{ x: number }>();
  return !!g;
}
/** Cron：过期条目移除；若正在穿戴则从 Discord 移除该身份组 */
export async function processDueWardrobe(env: Env): Promise<{ processed: number }> {
  if (!env.GUILD_ID) return { processed: 0 };
  const rows = await env.DB.prepare("SELECT * FROM seniority_wardrobe WHERE guild_id = ? AND status IN ('OWNED','EQUIPPED') AND expires_at IS NOT NULL AND expires_at <= datetime('now')").bind(env.GUILD_ID).all<WardrobeItem>();
  let n = 0;
  for (const w of rows.results ?? []) {
    // 同一身份组若还有其他永久来源（永久柜内条目 / 永久授予记录），只失效本条，不摘角色
    const keep = await hasPermanentRoleSource(env.DB, env.GUILD_ID, w.user_id, w.role_id, w.id);
    if (w.status === 'EQUIPPED' && env.BOT_TOKEN && !keep) {
      // 屎盆子头衔生效中：荣誉柜到期清理也不能摘掉它（等强制头衔到期后由 processDueForcedTitles 处理）
      if (!(await isForcedTitleActive(env.DB, env.GUILD_ID, w.user_id, w.role_id))) {
        try { await removeMemberRole(env.BOT_TOKEN, env.GUILD_ID, w.user_id, w.role_id); } catch (e) { console.error('[wardrobe] remove expired role error', e); }
      }
    }
    await env.DB.prepare("UPDATE seniority_wardrobe SET status = 'EXPIRED', updated_at = datetime('now') WHERE id = ?").bind(w.id).run();
    n++;
  }
  if (n > 0) console.log(`[wardrobe] expired ${n}`);
  return { processed: n };
}

// ---------------- 资历板块逐人权限（未列出 = 无权限） ----------------
export const SENIORITY_PERMS = ['view', 'test', 'shop', 'prize', 'activity', 'task', 'push', 'config', 'pending'] as const;
export type SeniorityPerm = (typeof SENIORITY_PERMS)[number];

export function normalizePerms(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const out: string[] = [];
  for (const item of input) {
    const key = String(item || '').trim();
    if ((SENIORITY_PERMS as readonly string[]).includes(key) && !out.includes(key)) out.push(key);
  }
  return out;
}

export async function getModeratorPerms(db: D1Database, guildId: string, discordId: string): Promise<string[]> {
  const row = await db
    .prepare('SELECT perms FROM seniority_moderator_perms WHERE guild_id = ? AND discord_id = ?')
    .bind(guildId, discordId)
    .first<{ perms: string }>();
  return (row?.perms ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .filter((p) => (SENIORITY_PERMS as readonly string[]).includes(p));
}

export async function setModeratorPerms(db: D1Database, guildId: string, discordId: string, perms: string[]): Promise<void> {
  await db
    .prepare("INSERT INTO seniority_moderator_perms (guild_id, discord_id, perms, updated_at) VALUES (?, ?, ?, datetime('now')) ON CONFLICT(guild_id, discord_id) DO UPDATE SET perms = excluded.perms, updated_at = datetime('now')")
    .bind(guildId, discordId, normalizePerms(perms).join(','))
    .run();
}

export async function listModeratorPerms(db: D1Database, guildId: string): Promise<Array<{ discord_id: string; perms: string }>> {
  return db
    .prepare('SELECT discord_id, perms FROM seniority_moderator_perms WHERE guild_id = ?')
    .bind(guildId)
    .all<{ discord_id: string; perms: string }>()
    .then((r) => r.results ?? []);
}

// ---------------- 红包（拼手气） ----------------

/** 红包鸡屎位身份组时长（分钟），没配返回 null 表示永久 */
async function jishiMinutesOf(env: Env, guildId: string): Promise<number | null> {
  const cfg = await getSeniorityConfig(env.DB, guildId);
  const m = Number(cfg.rp_jishi_duration_minutes || 0);
  return m > 0 ? m : null;
}

export interface RedPacket {
  id: number;
  guild_id: string;
  sender_id: string;
  sender_name: string;
  remark: string;
  total_count: number;
  total_amount: number;
  remaining_count: number;
  remaining_amount: number;
  status: string;
  day: string;
  message_id: string | null;
  channel_id: string | null;
  created_at: string;
  /** 是否塞了 1 斤鸡屎（中奖者拿鸡屎 + 限时身份组，不得资历） */
  has_jishi: number;
  /** 鸡屎被谁抽走（空=还没抽到） */
  jishi_taken_by: string | null;
}

function rand01(): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] / 4294967296;
}

/** 默认备注：从配置的两个候选里随机取一个 */
export function pickDefaultRemark(raw: string): string {
  const list = (raw || '').split('|').map((s) => s.trim()).filter(Boolean);
  if (!list.length) return '来取我资历';
  return list[Math.floor(rand01() * list.length) % list.length];
}

export async function getRedPacket(db: D1Database, guildId: string, id: number): Promise<RedPacket | null> {
  return db.prepare('SELECT * FROM seniority_red_packets WHERE id = ? AND guild_id = ?').bind(id, guildId).first<RedPacket>();
}

export async function createRedPacket(
  env: Env,
  guildId: string,
  senderId: string,
  senderName: string,
  count: number,
  amount: number,
  remark: string,
  day: string,
  cfg: SeniorityConfig,
  unlimitedDaily = false,
  withJishi = false
): Promise<{ ok: boolean; message: string; id?: number }> {
  if (cfg.red_packet_enabled !== 1) return { ok: false, message: '红包系统未启用' };
  // 所有者（服务器 owner）不受个数上限与每日上限限制，最多 999 个
  const maxCount = unlimitedDaily ? 999 : Math.max(1, Math.min(99, cfg.red_packet_max_count || 99));
  const maxAmount = Math.max(1, Math.min(1000, cfg.red_packet_max_amount || 1000));
  if (!Number.isInteger(count) || count < 1 || count > maxCount) {
    return { ok: false, message: unlimitedDaily ? `红包个数最多 ${maxCount} 个` : `红包个数须为 1-${maxCount} 的整数` };
  }
  if (!Number.isInteger(amount) || amount < 1 || amount > maxAmount) return { ok: false, message: `红包金额须为 1-${maxAmount} 的整数` };
  if (amount < count) return { ok: false, message: '金额不能小于个数（每人至少领 1 资历）' };
  // 塞鸡屎：必须配好身份组与时长，且发红包的人要有 1 斤鸡屎
  if (withJishi) {
    if (!cfg.rp_jishi_role_id || !(cfg.rp_jishi_duration_minutes > 0)) {
      return { ok: false, message: '后台还没配置红包鸡屎身份组或时长，暂时不能塞鸡屎' };
    }
    const shit = await getChickenShit(env, guildId, senderId);
    if (shit < 1) return { ok: false, message: `鸡屎不足：塞鸡屎需要 1 斤，你当前 ${formatJin(shit)} 斤` };
  }
  const daily = cfg.red_packet_daily_limit || 0;
  if (daily > 0 && !unlimitedDaily) {
    const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM seniority_red_packets WHERE guild_id = ? AND sender_id = ? AND day = ?').bind(guildId, senderId, day).first<{ n: number }>();
    if (Number(row?.n ?? 0) >= daily) return { ok: false, message: `今天最多发 ${daily} 个红包` };
  }
  const d = await debit(env.DB, guildId, senderId, amount, `发红包（${count} 个）`, 'REDPACKET', null);
  if (!d.ok) return { ok: false, message: `资历不足，发这个红包需要 ${amount} 资历` };
  if (withJishi) {
    const left = await addChickenShit(env, guildId, senderId, -1, '发红包塞鸡屎');
    if (left < 0) return { ok: false, message: '鸡屎不足，未能扣掉 1 斤' };
  }
  const res = await env.DB
    .prepare("INSERT INTO seniority_red_packets (guild_id, sender_id, sender_name, remark, total_count, total_amount, remaining_count, remaining_amount, status, day, has_jishi) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?)")
    .bind(guildId, senderId, senderName, remark, count, amount, count, amount, day, withJishi ? 1 : 0)
    .run();
  return { ok: true, message: 'ok', id: Number((res.meta as { last_row_id?: number }).last_row_id ?? 0) };
}

export async function grabRedPacket(env: Env, guildId: string, userId: string, packetId: number): Promise<{ ok: boolean; message: string; amount?: number; remaining?: number; jishi?: boolean; roleId?: string; jishiTotal?: number }> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const p = await getRedPacket(env.DB, guildId, packetId);
    if (!p) return { ok: false, message: '红包不存在' };
    if (p.status !== 'OPEN' || p.remaining_count <= 0) return { ok: false, message: '手慢了，红包已抢完' };
    if (p.sender_id === userId) return { ok: false, message: '不能抢自己发的红包' };
    const cnt = Number(p.remaining_count);
    const rem = Number(p.remaining_amount);
    // 必须给剩下的人各留 1 个：本次最多拿 rem-(cnt-1)
    const maxTake = rem - (cnt - 1);
    if (maxTake < 1) return { ok: false, message: '手慢了，红包已抢完' };
    // 塞了鸡屎的红包：每个剩余名额有 1/剩余人数 的概率抽到鸡屎位（整体均匀分布，且一定有人拿到）。
    // 抽中的人不得资历，改拿 1 斤鸡屎 + 限时身份组。
    const isJishi = Number(p.has_jishi ?? 0) === 1 && !p.jishi_taken_by && rand01() < 1 / cnt;
    // 二倍均值法（微信拼手气同款）：人均 = 剩余 / 剩余人数，本次上限 = 人均 × 2（且不超过 maxTake）。
    // 最后一个人直接拿走全部余额，保证 sum(领取) === total_amount。
    let take: number;
    if (isJishi) {
      take = 0;
    } else if (cnt <= 1) {
      take = rem;
    } else {
      const avg = rem / cnt;
      const cap = Math.max(1, Math.min(Math.floor(avg * 2), maxTake));
      take = Math.max(1, Math.min(1 + Math.floor(rand01() * cap), cap, maxTake));
    }
    const ins = await env.DB
      .prepare('INSERT OR IGNORE INTO seniority_red_packet_claims (packet_id, user_id, amount) VALUES (?, ?, ?)')
      .bind(packetId, userId, take)
      .run();
    if (((ins.meta as { changes?: number }).changes ?? 0) === 0) return { ok: false, message: '你已经抢过这个红包了' };
    // 并发守卫必须钉在读到的「快照」上：remaining_count / remaining_amount 任何一个被别人的请求改过，
    // 本次就作废重来。只校验「还够分」是不够的——10 个人同时点，每人各自按旧快照分一份，
    // 张数会被扣光但金额还剩一堆（线上出现过 200 元 2 个红包，两人领走 176、余额 24 蒸发）。
    const upd = isJishi
      ? await env.DB
          .prepare(
            'UPDATE seniority_red_packets SET remaining_count = remaining_count - 1, jishi_taken_by = ?' +
              ' WHERE id = ? AND remaining_count = ? AND remaining_amount = ? AND remaining_count >= 1 AND jishi_taken_by IS NULL AND remaining_amount >= remaining_count - 1'
          )
          .bind(userId, packetId, cnt, rem)
          .run()
      : await env.DB
          .prepare(
            'UPDATE seniority_red_packets SET remaining_count = remaining_count - 1, remaining_amount = remaining_amount - ?' +
              ' WHERE id = ? AND remaining_count = ? AND remaining_amount = ? AND remaining_count >= 1 AND remaining_amount - ? >= remaining_count - 1'
          )
          .bind(take, packetId, cnt, rem, take)
          .run();
    if (((upd.meta as { changes?: number }).changes ?? 0) === 0) {
      await env.DB.prepare('DELETE FROM seniority_red_packet_claims WHERE packet_id = ? AND user_id = ?').bind(packetId, userId).run();
      continue; // 快照过期，重读后按新余额重新分
    }
    if (isJishi) {
      // 鸡屎位：这 1 斤在发红包时就已扣掉并销毁；中奖者按后台配置拿奖励鸡屎（默认 0.5 斤）+ 限时身份组
      const jishiCfg = await getSeniorityConfig(env.DB, guildId);
      const reward = Math.max(0, Number(jishiCfg.rp_jishi_reward || 0));
      let jishiTotal = 0;
      if (reward > 0) {
        try {
          jishiTotal = await addChickenShit(env, guildId, userId, reward, '红包鸡屎奖励');
        } catch (e) {
          console.error('[redpacket] jishi reward failed', e);
        }
      }
      const roleId = String(jishiCfg.rp_jishi_role_id || '');
      let roleOk = false;
      if (roleId) {
        try {
          const r = await applyRoleGrant(env, guildId, userId, roleId, await jishiMinutesOf(env, guildId), 'REDPACKET_JISHI');
          roleOk = r.ok;
        } catch (e) {
          console.error('[redpacket] jishi role failed', e);
        }
      }
      await env.DB.prepare("UPDATE seniority_red_packet_claims SET amount = 0 WHERE packet_id = ? AND user_id = ?").bind(packetId, userId).run();
      const afterJ = await env.DB
        .prepare('SELECT remaining_count, remaining_amount FROM seniority_red_packets WHERE id = ?')
        .bind(packetId)
        .first<{ remaining_count: number; remaining_amount: number }>();
      const leftCntJ = Number(afterJ?.remaining_count ?? 0);
      const leftAmtJ = Number(afterJ?.remaining_amount ?? 0);
      if (leftCntJ <= 0) {
        // 收尾：鸡屎位不需要发资历，剩余金额退回发红包的人
        if (leftAmtJ > 0) {
          const give = await env.DB
            .prepare('UPDATE seniority_red_packets SET remaining_amount = remaining_amount - ? WHERE id = ? AND remaining_amount >= ?')
            .bind(leftAmtJ, packetId, leftAmtJ)
            .run();
          if (((give.meta as { changes?: number }).changes ?? 0) === 1) {
            await refund(env.DB, guildId, p.sender_id, leftAmtJ, `红包鸡屎位剩余退款：${p.remark}`.slice(0, 60), 'REDPACKET', String(packetId)).catch(() => null);
          }
        }
        await env.DB.prepare("UPDATE seniority_red_packets SET status = 'DONE' WHERE id = ?").bind(packetId).run();
      }
      return { ok: true, message: 'jishi', amount: 0, remaining: Math.max(0, leftCntJ), jishi: true, roleId: roleOk ? roleId : undefined, jishiTotal };
    }
    try {
      await earn(env.DB, guildId, userId, take, `抢红包：${p.remark}`.slice(0, 60), 'REDPACKET', String(packetId));
    } catch (e) {
      // 入账失败就把红包恢复原样，避免「钱扣了但没到账」
      await env.DB
        .prepare('UPDATE seniority_red_packets SET remaining_count = remaining_count + 1, remaining_amount = remaining_amount + ? WHERE id = ?')
        .bind(take, packetId)
        .run();
      await env.DB.prepare('DELETE FROM seniority_red_packet_claims WHERE packet_id = ? AND user_id = ?').bind(packetId, userId).run();
      console.error('[redpacket] earn failed', e);
      return { ok: false, message: '领取失败，请再点一次' };
    }
    // 收尾：张数领完后若还有零头（历史数据或极端并发），补给本次领取者，绝不让金额蒸发
    const after = await env.DB
      .prepare('SELECT remaining_count, remaining_amount FROM seniority_red_packets WHERE id = ?')
      .bind(packetId)
      .first<{ remaining_count: number; remaining_amount: number }>();
    const leftCnt = Number(after?.remaining_count ?? 0);
    let bonus = 0;
    const leftAmt = Number(after?.remaining_amount ?? 0);
    if (leftCnt <= 0 && leftAmt > 0) {
      const give = await env.DB
        .prepare('UPDATE seniority_red_packets SET remaining_amount = remaining_amount - ? WHERE id = ? AND remaining_amount >= ?')
        .bind(leftAmt, packetId, leftAmt)
        .run();
      if (((give.meta as { changes?: number }).changes ?? 0) === 1) {
        await env.DB.prepare('UPDATE seniority_red_packet_claims SET amount = amount + ? WHERE packet_id = ? AND user_id = ?').bind(leftAmt, packetId, userId).run();
        await earn(env.DB, guildId, userId, leftAmt, `抢红包零头：${p.remark}`.slice(0, 60), 'REDPACKET', String(packetId)).catch(() => null);
        bonus = leftAmt;
      }
    }
    if (leftCnt <= 0) await env.DB.prepare("UPDATE seniority_red_packets SET status = 'DONE' WHERE id = ?").bind(packetId).run();
    return { ok: true, message: 'ok', amount: take + bonus, remaining: Math.max(0, leftCnt) };
  }
  return { ok: false, message: '太多人同时抢了，再点一次' };
}

export async function listRedPacketClaims(db: D1Database, packetId: number): Promise<Array<{ user_id: string; amount: number }>> {
  return db
    .prepare('SELECT user_id, amount FROM seniority_red_packet_claims WHERE packet_id = ? ORDER BY amount DESC, id ASC')
    .bind(packetId)
    .all<{ user_id: string; amount: number }>()
    .then((r) => r.results ?? []);
}

export async function setRedPacketMessage(db: D1Database, packetId: number, messageId: string, channelId: string): Promise<void> {
  await db.prepare('UPDATE seniority_red_packets SET message_id = ?, channel_id = ? WHERE id = ?').bind(messageId, channelId, packetId).run();
}

const DISCORD_API = 'https://discord.com/api/v10';

/** Cron：超过 12 小时仍未抢完的红包，退还剩余资历（不发手气王） */
export async function processDueRedPackets(env: Env): Promise<{ processed: number }> {
  if (!env.GUILD_ID) return { processed: 0 };
  const rows = await env.DB
    .prepare("SELECT * FROM seniority_red_packets WHERE guild_id = ? AND status = 'OPEN' AND remaining_count > 0 AND created_at <= datetime('now', '-12 hours')")
    .bind(env.GUILD_ID)
    .all<RedPacket>();
  let n = 0;
  for (const p of rows.results ?? []) {
    const upd = await env.DB.prepare("UPDATE seniority_red_packets SET status = 'REFUNDED' WHERE id = ? AND status = 'OPEN'").bind(p.id).run();
    if (((upd.meta as { changes?: number }).changes ?? 0) === 0) continue;
    await refund(env.DB, p.guild_id, p.sender_id, p.remaining_amount, `红包超时退款：${p.remark}`.slice(0, 60), 'REDPACKET', String(p.id));
    n++;
    if (!env.BOT_TOKEN || !p.channel_id || !p.message_id) continue;
    try {
      await fetch(`${DISCORD_API}/channels/${p.channel_id}/messages/${p.message_id}`, {
        method: 'PATCH',
        headers: { Authorization: `Bot ${env.BOT_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          embeds: [{ description: `### <@${p.sender_id}> 发送了拼手气红包\n**${p.remark}**\n\n已超时，剩余资历已退回发红包的人`.slice(0, 4000), color: 0xed4245 }],
          components: [
            {
              type: 1,
              components: [
                { type: 2, style: 2, label: '已超时', custom_id: 'rp_done', disabled: true },
                { type: 2, style: 2, label: '查看领取详情', custom_id: `rp_detail:${p.id}` },
              ],
            },
          ],
        }),
      });
    } catch (e) {
      console.error('[redpacket] expire patch error', e);
    }
  }
  if (n > 0) console.log(`[redpacket] refunded ${n}`);
  return { processed: n };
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
      // 该用户身上若还有同角色的永久台账（或永久衣柜条目），到期只清这一行，不能把角色拔掉
      const perm = await env.DB
        .prepare(
          "SELECT 1 AS ok FROM seniority_grants WHERE guild_id = ? AND user_id = ? AND role_id = ? AND status = 'ACTIVE' AND expires_at IS NULL" +
            " UNION SELECT 1 FROM seniority_wardrobe WHERE guild_id = ? AND user_id = ? AND role_id = ? AND status IN ('OWNED','EQUIPPED') AND expires_at IS NULL LIMIT 1",
        )
        .bind(env.GUILD_ID, g.user_id, g.role_id, env.GUILD_ID, g.user_id, g.role_id)
        .first<{ ok: number }>();
      if (perm) {
        await env.DB.prepare("UPDATE seniority_grants SET status = 'EXPIRED' WHERE id = ?").bind(g.id).run();
        processed++;
        continue;
      }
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
