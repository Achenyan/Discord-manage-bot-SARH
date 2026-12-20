/** FS农场拜访 · 最近 30 天拜访历史（历史留言、历史偷菜者合并）与复仇资格校验。 */
import { parseSqlUtcMs } from './visit-core';

export const FARM_VISIT_HISTORY_DAYS = 30;
export const FARM_VISIT_STEAL_MERGE_WINDOW_MS = 29 * 60 * 1000;

export interface FarmVisitHistoryMessage {
  visitId: number;
  visitorId: string;
  text: string;
  at: number;
}

export interface FarmVisitHistoryStealItem {
  at: number;
  slot: number;
  crop: string;
  taken: number;
  reduced: boolean;
  giant: boolean;
}

export interface FarmVisitHistoryStealGroup {
  visitorId: string;
  /** 合并窗口内第一条偷菜记录的时间（毫秒时间戳） */
  startAt: number;
  /** 合并窗口内最后一条偷菜记录的时间（毫秒时间戳） */
  endAt: number;
  /** 合并记录条数（每次成功偷取记为一条） */
  count: number;
  totalTaken: number;
  items: FarmVisitHistoryStealItem[];
}

export interface FarmVisitHistory {
  from: number;
  to: number;
  messages: FarmVisitHistoryMessage[];
  steals: FarmVisitHistoryStealGroup[];
}

interface VisitHistoryRow {
  id: number;
  visitor_id: string;
  visitor_message?: string | null;
  steal_log?: string | null;
  updated_at: string;
}

function parseLog(raw: unknown): any[] {
  let arr: any = raw;
  if (typeof raw === 'string') {
    try { arr = JSON.parse(raw || '[]'); } catch { arr = []; }
  }
  if (!Array.isArray(arr)) return [];
  // 兼容 v108 原子写入期间被 JSON.stringify 后由 json_insert 存成“JSON 字符串”的旧日志；
  // 新日志用 json(?) 写为对象，历史遗留字符串在此就地解码，不改库即可恢复展示。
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

function rowTimestamp(row: Pick<VisitHistoryRow, 'updated_at'>): number {
  return parseSqlUtcMs(row.updated_at);
}

function entryTimestamp(entry: any, row: VisitHistoryRow): number {
  const at = Number(entry?.at);
  if (Number.isFinite(at) && at > 0) return at;
  // 旧日志没有写入时间戳，只能回退到拜访记录最后更新时间
  return rowTimestamp(row);
}

async function loadHistoryRows(db: D1Database, guildId: string, ownerId: string, from: number): Promise<VisitHistoryRow[]> {
  const sinceSql = new Date(from).toISOString().replace('T', ' ').slice(0, 19);
  const rows: VisitHistoryRow[] = [];
  let cursor: VisitHistoryRow | undefined;
  for (;;) {
    const boundary = cursor ? 'AND (updated_at, id) < (?, ?)' : '';
    const result: D1Result<VisitHistoryRow> = await db.prepare(
      `SELECT id, visitor_id, visitor_message, steal_log, updated_at FROM farm_visits
        WHERE guild_id = ? AND owner_id = ? AND visitor_id <> owner_id AND updated_at >= datetime(?)
          AND (visitor_message <> '' OR steal_log <> '[]') ${boundary}
        ORDER BY updated_at DESC, id DESC LIMIT 150`)
      .bind(guildId, ownerId, sinceSql, ...(cursor ? [cursor.updated_at, cursor.id] : [])).all<VisitHistoryRow>();
    rows.push(...result.results);
    if (result.results.length < 150) return rows;
    cursor = result.results.at(-1);
  }
}

/** 读取东道主最近 30 天的拜访历史；留言与偷菜都按时间倒序，同一访客 29 分钟窗口内的偷菜合并为一条。 */
export async function buildFarmVisitHistory(db: D1Database, guildId: string, ownerId: string, now = Date.now()): Promise<FarmVisitHistory> {
  const from = now - FARM_VISIT_HISTORY_DAYS * 24 * 60 * 60 * 1000;
  const rows = await loadHistoryRows(db, guildId, ownerId, from);
  const messages: FarmVisitHistoryMessage[] = [];
  const stealsByVisitor = new Map<string, FarmVisitHistoryStealItem[]>();
  for (const row of rows) {
    const visitorId = String(row.visitor_id || '');
    if (!visitorId) continue;
    const text = String(row.visitor_message || '').trim();
    if (text) {
      const at = rowTimestamp(row);
      if (at >= from && at <= now + 60000) messages.push({ visitId: Number(row.id), visitorId, text, at });
    }
    for (const entry of parseLog(row.steal_log)) {
      if (!entry || typeof entry !== 'object') continue;
      const at = entryTimestamp(entry, row);
      if (!(at >= from) || at > now + 60000) continue;
      const item: FarmVisitHistoryStealItem = {
        at,
        slot: Number.isInteger(Number(entry.slot)) ? Number(entry.slot) : (Array.isArray(entry.slots) && entry.slots.length ? Number(entry.slots[0]) : -1),
        crop: String(entry.crop || '作物'),
        taken: Math.max(0, Math.trunc(Number(entry.taken) || 0)),
        reduced: !!entry.reduced,
        giant: !!entry.giant,
      };
      const list = stealsByVisitor.get(visitorId) || [];
      list.push(item);
      stealsByVisitor.set(visitorId, list);
    }
  }
  messages.sort((a, b) => b.at - a.at || b.visitId - a.visitId);
  const steals: FarmVisitHistoryStealGroup[] = [];
  for (const [visitorId, items] of stealsByVisitor.entries()) {
    items.sort((a, b) => a.at - b.at);
    let group: FarmVisitHistoryStealGroup | null = null;
    for (const item of items) {
      if (!group || item.at - group.startAt >= FARM_VISIT_STEAL_MERGE_WINDOW_MS) {
        group = { visitorId, startAt: item.at, endAt: item.at, count: 0, totalTaken: 0, items: [] };
        steals.push(group);
      }
      group.endAt = Math.max(group.endAt, item.at);
      group.count += 1;
      group.totalTaken += item.taken;
      group.items.push(item);
    }
  }
  steals.sort((a, b) => b.endAt - a.endAt || b.startAt - a.startAt);
  return { from, to: now, messages, steals };
}

/**
 * 校验 ownerId 最近 30 天内确实被 thiefId 偷过；若给出合并记录的窗口 [startAt, endAt]，
 * 还要求该窗口内存在至少一条偷菜日志。用于复仇拜访发起前的服务端校验。
 */
export async function verifyRecentFarmTheft(
  db: D1Database,
  guildId: string,
  ownerId: string,
  thiefId: string,
  range?: { startAt?: number; endAt?: number },
  now = Date.now(),
): Promise<boolean> {
  if (!guildId || !ownerId || !thiefId || ownerId === thiefId) return false;
  const from = now - FARM_VISIT_HISTORY_DAYS * 24 * 60 * 60 * 1000;
  const sinceSql = new Date(from).toISOString().replace('T', ' ').slice(0, 19);
  const rows = (await loadHistoryRows(db, guildId, ownerId, from)).filter(row => row.visitor_id === thiefId);
  const startAt = Number(range?.startAt);
  const endAt = Number(range?.endAt);
  const hasRange = Number.isFinite(startAt) && Number.isFinite(endAt) && startAt > 0 && endAt >= startAt;
  for (const row of rows) {
    for (const entry of parseLog(row.steal_log)) {
      if (!entry || typeof entry !== 'object') continue;
      const at = entryTimestamp(entry, row);
      if (!(at >= from) || at > now + 60000) continue;
      if (hasRange && (at < startAt - 1 || at > endAt + 1)) continue;
      return true;
    }
  }
  return false;
}
