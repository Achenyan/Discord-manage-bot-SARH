/** FS农场拜访 · 拜访契约、消息与通知记录。 */
import { Env } from '../types';
import { FarmLandDef } from './foundation';
import { FARM_SLOT_COUNT } from './growth';
import { listOwnedFarmToolKinds } from './tool-ownership';
export const FARM_VISIT_INTERACTIONS = 4;
/** 新拜访：独立照料与偷菜额度；巨大化偷取消耗 3 次偷菜额度。 */
export const FARM_VISIT_HELP_INTERACTIONS = 6;
export const FARM_VISIT_STEAL_INTERACTIONS = 3;
/** 超级偷窃：持有/消耗 10 张偷菜券，本次获得 0 次照料 + 16 次偷菜额度。 */
export const FARM_VISIT_SUPER_STEAL_TICKET_COST = 10;
export const FARM_VISIT_SUPER_STEAL_INTERACTIONS = 16;
export const FARM_VISIT_GIANT_STEAL_COST = 3;
export const FARM_VISIT_DEFAULT_COOLDOWN_MINUTES = 60;

export interface FarmVisit {
  id: number;
  guild_id: string;
  visitor_id: string;
  owner_id: string;
  remaining: number;
  /** 帮忙照料额度（浇水/除草/施肥）；旧记录缺失时由 remaining 兼容回退 */
  help_remaining?: number | null;
  /** 偷菜额度（普通偷取耗1、巨大化偷取耗3） */
  steal_remaining?: number | null;
  /** 复仇拜访：不进入冷却、不提供照料额度 */
  is_revenge?: number;
  revenge_visitor_id?: string;
  /** 本次拜访是否使用偷菜券获得偷菜额度（普通1张得3次；超级偷窃消耗10张得16次，由 used_super_steal 区分） */
  used_steal_ticket?: number;
  /** 是否为消耗10张偷菜券开启的超级偷窃拜访（0=普通，1=超级偷窃：0照料+16偷菜） */
  used_super_steal?: number;
  /** 发起拜访时按小偷科技快照下来的最大偷菜额度（旧记录为 NULL，回退普通/超级默认值）。 */
  max_steal?: number | null;
  /** 发起拜访时按小偷科技快照下来的最终偷窃收益加成百分比（0–；旧记录默认0）。 */
  theft_yield_bonus_pct?: number | null;
  /** 本次拜访首次成功互动后将产生的全局冷却缩减分钟数（普通无券/复仇=0；用券/超级按当时小偷科技）。 */
  cooldown_reduction_minutes?: number | null;
  created_at: string;
  updated_at: string;
  help_log?: string;
  steal_log?: string;
  activity_version?: number;
  notified_version?: number;
  /** 首次成功互动的开始时间（UTC SQL 时间）；NULL=只打开过、尚未做任何成功互动，不计入冷却 */
  activity_started_at?: string | null;
  /** 网页访客离开时留下的留言（仅成功帮忙或偷菜后可留一条，最多30个Unicode字符） */
  visitor_message?: string;
  /** 留言是否已随来访提醒展示给东道主 */
  message_notified?: number;
  /** 本次拜访中使用除草剂拆除东道主土豆地雷的日志（字符串数组 JSON） */
  mine_log?: string;
  max_interactions?: number | null;
  cooldown_minutes?: number | null;
  theft_penalty_pct?: number | null;
  giant_steal_base_multiplier?: number | null;
  message_max_chars?: number | null;
}

export interface VisitContext {
  visit: FarmVisit;
  land: FarmLandDef;
}

export function parseSqlUtcMs(s: string): number {
  const raw = String(s || '').trim();
  const t = Date.parse(raw.includes('T') ? raw : raw.replace(' ', 'T') + 'Z');
  return Number.isFinite(t) ? t : 0;
}

/** 读取拜访冷却配置（分钟；0=不启用，默认60） */
export async function getFarmVisitConfig(db: D1Database, guildId: string): Promise<{ cooldown_minutes: number }> {
  try {
    const row = await db.prepare('SELECT cooldown_minutes FROM farm_visit_config WHERE guild_id = ?').bind(guildId).first<{ cooldown_minutes: number }>();
    const n = Number(row?.cooldown_minutes);
    if (Number.isFinite(n)) return { cooldown_minutes: Math.max(0, Math.trunc(n)) };
  } catch {
    // 表未迁移时使用默认值
  }
  return { cooldown_minutes: FARM_VISIT_DEFAULT_COOLDOWN_MINUTES };
}

export async function saveFarmVisitConfig(env: Env, guildId: string, raw: unknown): Promise<{ ok: boolean; error?: string; cooldown_minutes?: number }> {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 525600) return { ok: false, error: '拜访冷却须为 0-525600 的整数分钟（0=不启用冷却）' };
  await env.DB
    .prepare("INSERT INTO farm_visit_config (guild_id, cooldown_minutes, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(guild_id) DO UPDATE SET cooldown_minutes = excluded.cooldown_minutes, updated_at = datetime('now')")
    .bind(guildId, n)
    .run();
  return { ok: true, cooldown_minutes: n };
}

export async function getFarmVisit(db: D1Database, visitId: number): Promise<FarmVisit | null> {
  if (!Number.isInteger(visitId) || visitId <= 0) return null;
  return db
    .prepare('SELECT id, guild_id, visitor_id, owner_id, remaining, help_remaining, steal_remaining, is_revenge, revenge_visitor_id, used_steal_ticket, used_super_steal, max_steal, theft_yield_bonus_pct, cooldown_reduction_minutes, created_at, updated_at, help_log, steal_log, mine_log, activity_version, notified_version, activity_started_at, visitor_message, message_notified, max_interactions, cooldown_minutes, theft_penalty_pct, giant_steal_base_multiplier, message_max_chars FROM farm_visits WHERE id = ?')
    .bind(visitId)
    .first<FarmVisit>()
    .catch(() => null);
}

function parseVisitLogArray(raw: unknown, unwrapJsonObjects = false): any[] {
  let arr: unknown = raw;
  if (typeof raw === 'string') {
    try { arr = JSON.parse(raw || '[]'); } catch { arr = []; }
  }
  if (!Array.isArray(arr)) return [];
  if (!unwrapJsonObjects) return arr;
  // 兼容旧写入：json_insert(..., JSON.stringify(obj)) 会把对象存为 JSON 字符串；新写入使用 json(?)。
  return arr.map((entry) => {
    if (typeof entry !== 'string') return entry;
    const text = entry.trim();
    if (!text.startsWith('{')) return entry;
    try {
      const parsed = JSON.parse(text);
      return parsed && typeof parsed === 'object' ? parsed : entry;
    } catch {
      return entry;
    }
  });
}

export const FARM_VISIT_MESSAGE_MAX_CHARS = 30;

export function getFarmVisitMaxInteractions(visit: Pick<FarmVisit, 'max_interactions'> | null | undefined): number {
  const n = Number(visit?.max_interactions);
  return Number.isFinite(n) && n > 0 ? Math.max(1, Math.trunc(n)) : FARM_VISIT_INTERACTIONS;
}

/**
 * 拜访照料额度（浇水/除草/施肥）。旧记录没有独立列或为 NULL 时回退到旧的统一额度 remaining，
 * 保证迁移前创建的拜访记录仍可继续消耗。复仇拜访固定为 0。
 */
export function getFarmVisitHelpRemaining(visit: Pick<FarmVisit, 'help_remaining' | 'remaining' | 'is_revenge'> | null | undefined): number {
  if (!visit) return 0;
  if (Number(visit.is_revenge) === 1) return 0;
  const raw = visit.help_remaining;
  if (raw !== null && raw !== undefined && Number.isFinite(Number(raw))) return Math.max(0, Math.trunc(Number(raw)));
  return Math.max(0, Math.trunc(Number(visit.remaining) || 0));
}

/** 拜访偷菜额度：普通偷取耗 1，巨大化偷取耗 3；旧记录缺失时回退 remaining。 */
export function getFarmVisitStealRemaining(visit: Pick<FarmVisit, 'steal_remaining' | 'remaining'> | null | undefined): number {
  if (!visit) return 0;
  const raw = visit.steal_remaining;
  if (raw !== null && raw !== undefined && Number.isFinite(Number(raw))) return Math.max(0, Math.trunc(Number(raw)));
  return Math.max(0, Math.trunc(Number(visit.remaining) || 0));
}

export function isRevengeFarmVisit(visit: Pick<FarmVisit, 'is_revenge'> | null | undefined): boolean {
  return Number(visit?.is_revenge) === 1;
}

/** 本次拜访的额度上限：旧记录回退普通/复仇 6照料+3偷菜、超级偷窃 0照料+16偷菜；新记录使用发起时的 max_steal。 */
export function getFarmVisitQuotaMax(visit: Pick<FarmVisit, 'used_super_steal' | 'max_steal'> | null | undefined): { helpMax: number; stealMax: number } {
  const superSteal = Number(visit?.used_super_steal) === 1;
  const stored = visit?.max_steal;
  const hasStored = stored !== null && stored !== undefined && Number.isFinite(Number(stored));
  const stealMax = hasStored ? Math.max(0, Math.trunc(Number(stored))) : superSteal ? FARM_VISIT_SUPER_STEAL_INTERACTIONS : FARM_VISIT_STEAL_INTERACTIONS;
  return { helpMax: superSteal ? 0 : FARM_VISIT_HELP_INTERACTIONS, stealMax };
}

/** 发起拜访时按小偷科技快照下来的最终偷窃收益加成百分比。 */
export function getFarmVisitTheftYieldBonusPct(visit: Pick<FarmVisit, 'theft_yield_bonus_pct'> | null | undefined): number {
  const n = Number(visit?.theft_yield_bonus_pct);
  return Number.isFinite(n) ? Math.max(0, Math.min(10000, n)) : 0;
}

export function getFarmVisitTheftPenaltyPct(visit: Pick<FarmVisit, 'theft_penalty_pct'> | null | undefined): number {
  const n = Number(visit?.theft_penalty_pct);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 50;
}

export function getFarmVisitGiantStealMultiplier(visit: Pick<FarmVisit, 'giant_steal_base_multiplier'> | null | undefined): number {
  const n = Number(visit?.giant_steal_base_multiplier);
  return Number.isFinite(n) && n > 0 ? n : 4;
}

export function getFarmVisitMessageMaxChars(visit: Pick<FarmVisit, 'message_max_chars'> | null | undefined): number {
  const n = Number(visit?.message_max_chars);
  return Number.isFinite(n) && n > 0 ? Math.max(1, Math.trunc(n)) : FARM_VISIT_MESSAGE_MAX_CHARS;
}

/** 校验并规范化留言：仅折叠控制/连续空白，最多30个Unicode字符；空内容表示不留言直接离开 */
export function normalizeFarmVisitMessage(raw: unknown, maxChars: number = FARM_VISIT_MESSAGE_MAX_CHARS): { ok: boolean; text?: string; error?: string } {
  if (raw === null || raw === undefined) return { ok: true, text: '' };
  if (typeof raw !== 'string') return { ok: false, error: '留言格式不正确' };
  const text = raw.replace(/[\u0000-\u001F\u007F-\u009F\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (Array.from(text).length > maxChars) return { ok: false, error: `留言最多 ${maxChars} 个字` };
  return { ok: true, text };
}

/** 仅本次拜访成功帮忙过或成功偷过菜的访客才可留言 */
export function canVisitorLeaveFarmMessage(visit: Pick<FarmVisit, 'help_log' | 'steal_log'>): boolean {
  const helps = parseVisitLogArray(visit.help_log).filter(x => typeof x === 'string' ? !!x : !!x?.text);
  const steals = parseVisitLogArray(visit.steal_log, true).filter((x) => x && typeof x === 'object');
  return helps.length > 0 || steals.length > 0;
}

/** 展示用户留言时仅中和可能触发 Discord @everyone/@here/用户/频道提及的片段（零宽分隔，视觉不变）；其余标点原样保留 */
function escapeVisitorMessageForDiscord(text: string): string {
  return text
    .replace(/<([@#])/g, '<\u200b$1')
    .replace(/@(everyone|here)/gi, '@\u200b$1');
}

/** 网页访客点击离开时保存一条留言；空内容不保存，已留言/无成功互动拒绝 */
export async function leaveFarmVisitMessage(env: Env, guildId: string, visitId: number, visitorId: string, raw: unknown): Promise<{ ok: boolean; saved?: boolean; text?: string; message?: string; error?: string }> {
  const visit = await getFarmVisit(env.DB, visitId);
  if (!visit || String(visit.guild_id) !== String(guildId)) return { ok: false, error: '拜访记录不存在' };
  if (String(visit.visitor_id) !== String(visitorId)) return { ok: false, error: '只有本次拜访的访客可以留言' };
  if (!canVisitorLeaveFarmMessage(visit)) return { ok: false, error: '只有本次拜访成功帮忙或偷菜后才能留言' };
  if (String(visit.visitor_message || '') !== '') return { ok: false, error: '本次拜访已经留过言了，不能重复或修改' };
  const norm = normalizeFarmVisitMessage(raw, getFarmVisitMessageMaxChars(visit));
  if (!norm.ok) return { ok: false, error: norm.error };
  const text = String(norm.text || '');
  if (!text) return { ok: true, saved: false, text: '', message: '未填写留言' };
  const updated = await env.DB
    .prepare("UPDATE farm_visits SET visitor_message = ?, message_notified = 0, updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND visitor_id = ? AND COALESCE(visitor_message, '') = '' RETURNING id")
    .bind(text, visitId, guildId, visitorId)
    .first<{ id: number }>()
    .catch(() => null);
  if (!updated) return { ok: false, error: '本次拜访已经留过言了，不能重复或修改' };
  return { ok: true, saved: true, text, message: '留言已留下' };
}

export async function hasWheelbarrow(env: Env, guildId: string, userId: string): Promise<boolean> {
  const kinds = await listOwnedFarmToolKinds(env, guildId, userId).catch(() => new Set<string>());
  return kinds.has('WHEELBARROW') || kinds.has('GOLDEN_WHEELBARROW');
}

export async function hasGoldenWheelbarrow(env: Env, guildId: string, userId: string): Promise<boolean> {
  const kinds = await listOwnedFarmToolKinds(env, guildId, userId).catch(() => new Set<string>());
  return kinds.has('GOLDEN_WHEELBARROW');
}

/**
 * 读取并标记东道主的未读拜访摘要。
 * 每次拜访有 activity_version；东道主查看后把 notified_version 同步为 activity_version。
 * 新拜访（活动版本0）→“什么都没做”；之后有新帮忙/偷菜会递增版本，东道主下次查看再次提醒变化后的完整摘要。
 */
export async function consumeFarmVisitNotices(env: Env, guildId: string, ownerId: string): Promise<string> {
  try {
    const rowsRes = await env.DB
      .prepare("SELECT id, visitor_id, help_log, steal_log, mine_log, activity_version, notified_version, visitor_message, message_notified FROM farm_visits WHERE guild_id = ? AND owner_id = ? AND (notified_version <> activity_version OR (COALESCE(visitor_message, '') <> '' AND COALESCE(message_notified, 0) = 0)) ORDER BY id ASC LIMIT 200")
      .bind(guildId, ownerId)
      .all<{ id: number; visitor_id: string; help_log: string; steal_log: string; mine_log?: string; activity_version: number; notified_version: number; visitor_message?: string; message_notified?: number }>();
    const rows = rowsRes.results ?? [];
    if (!rows.length) return '';
    const LIMIT = 1800;
    const RESERVE_FOR_HINT = 70;
    let output = '';
    let stopped = false;
    for (const r of rows) {
      const mention = `<@${r.visitor_id}>`;
      const observedVersion = Math.trunc(Number(r.activity_version) || 0);
      const observedNotifiedRaw = Number(r.notified_version);
      const observedNotified = Number.isFinite(observedNotifiedRaw) ? Math.trunc(observedNotifiedRaw) : -1;
      const activityUnread = observedNotified !== observedVersion;
      const rawMessage = String(r.visitor_message || '');
      const messagePending = rawMessage !== '' && Number(r.message_notified || 0) !== 1;
      type NoticeItem = { lines: string[]; nextVersion?: number; message?: boolean };
      const items: NoticeItem[] = [];
      if (activityUnread) {
        const helps = parseVisitLogArray(r.help_log).filter(x => typeof x === 'string' ? !!x : !!x?.text);
        const steals = parseVisitLogArray(r.steal_log, true).filter((x) => x && typeof x === 'object');
        const mineClears = parseVisitLogArray(r.mine_log).filter(x => typeof x === 'string' ? !!x : !!x?.text);
        const events: Array<{ version: number; lines: string[] }> = [];
        const add = (line: string, entry?: { version?: number }) => events.push({ version: Number(entry?.version) || 0, lines: [line] });
        if (!helps.length && !steals.length && !mineClears.length) {
          add(`${mention}来过你的土地，什么都没做`);
        } else {
          for (const help of helps) add(`${mention}来过你的土地，帮你${typeof help === "string" ? help : help.text}`, help);
          for (const s of steals) {
            const slot = Number(s.slot);
            const cropName = String(s.crop || '作物');
            const taken = Number(s.taken);
            const takenText = Number.isFinite(taken) && taken > 0 ? `，拿走了${cropName} ×${Math.trunc(taken)}` : '';
            if (s.giant) {
              const giantSlots = Array.isArray(s.slots)
                ? s.slots.map((v: unknown) => Number(v)).filter((v: number) => Number.isInteger(v) && v >= 0 && v < FARM_SLOT_COUNT)
                : [];
              const slotText = giantSlots.length ? giantSlots.map((v: number) => `${v + 1}号地`).join('、') : '巨大化';
              add(`${mention}来过你的土地，用金独轮车偷走了${slotText}的巨大化${cropName}${takenText}，巨大化已变为四株花期的${cropName}`, s);
              continue;
            }
            add(`${mention}来过你的土地，偷走了你的${Number.isFinite(slot) ? slot + 1 : ''}号地${cropName}${takenText}${s.reduced ? `，${cropName}植物减产${Number(s.reducedPct) > 0 ? Number(s.reducedPct) : 50}%` : ''}`, s);
          }
          for (const entry of mineClears) add(`${mention}${typeof entry === "string" ? entry : entry.text}`, entry);
        }
        const legacy = events.filter(event => event.version === 0);
        const sequenced = events.filter(event => event.version > 0).sort((a,b) => a.version-b.version);
        const baseVersion = (sequenced[0]?.version ?? observedVersion + 1) - 1 - legacy.length;
        legacy.forEach((event,i) => event.version = baseVersion+i+1);
        for (const event of [...legacy,...sequenced]) {
        if (event.version > observedNotified) items.push({ lines:event.lines,nextVersion:event.version });
      }

      }
      if (messagePending) {
        items.push({
          lines: [`${mention}访问了你的土地`, `${mention}给你留言：${escapeVisitorMessageForDiscord(rawMessage)}`],
          message: true,
        });
      }
      const pending: typeof items = [];
      let projected = output.length;
      let rowTruncated = false;
      for (const item of items) {
        projected += (projected ? 1 : 0) + item.lines.join('\n').length;
        if (projected > LIMIT - RESERVE_FOR_HINT) {
          rowTruncated = true;
          stopped = true;
          break;
        }
        pending.push(item);
      }
      const lastVersion = pending.filter(item => !item.message).at(-1)?.nextVersion;
      const messageShown = pending.some(item => item.message);
      let activityClaimed = false;
      let messageClaimed = false;
      if (lastVersion !== undefined && activityUnread) {
        const result = await env.DB
          .prepare('UPDATE farm_visits SET notified_version = ? WHERE id = ? AND guild_id = ? AND owner_id = ? AND activity_version = ? AND notified_version = ?')
          .bind(lastVersion, r.id, guildId, ownerId, observedVersion, observedNotified)
          .run();
        activityClaimed = Number(result.meta.changes) === 1;
      }
      if (messageShown) {
        const result = await env.DB
          .prepare('UPDATE farm_visits SET message_notified = 1 WHERE id = ? AND guild_id = ? AND owner_id = ? AND visitor_message = ? AND COALESCE(message_notified, 0) = 0')
          .bind(r.id, guildId, ownerId, rawMessage)
          .run();
        messageClaimed = Number(result.meta.changes) === 1;
      }
      for (const item of pending) {
        if (item.message ? messageClaimed : activityClaimed) output += (output ? '\n' : '') + item.lines.join('\n');
      }
      if (rowTruncated || stopped) break;
    }
    const more = await env.DB
      .prepare("SELECT COUNT(*) AS n FROM farm_visits WHERE guild_id = ? AND owner_id = ? AND (notified_version <> activity_version OR (COALESCE(visitor_message, '') <> '' AND COALESCE(message_notified, 0) = 0))")
      .bind(guildId, ownerId)
      .first<{ n: number }>()
      .catch(() => null);
    const moreCount = Math.max(0, Number(more?.n || 0));
    if (moreCount > 0) {
      const hint = `（还有 ${moreCount} 条未读拜访通知，请再次打开农场查看）`;
      return (output ? `${output}\n${hint}` : hint).slice(0, LIMIT);
    }
    return output.slice(0, LIMIT);
  } catch (e) {
    console.error('[farmvisit] notices error', e);
    return '';
  }
}
