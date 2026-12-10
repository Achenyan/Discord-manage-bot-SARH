/** 资历任务：当前仅「日榜前 N 名 → 帖子作者得资历」 */
import { earn } from './seniority';

export interface TaskRule {
  id: number;
  guild_id: string;
  kind: string;
  title: string;
  top_n: number;
  reward: number;
  enabled: number;
  created_at: string;
}

export interface LeaderboardEntry {
  thread_id: string;
  title?: string;
  heat?: number;
  rank: number;
  owner_id?: string;
}

export async function listTasks(db: D1Database, guildId: string): Promise<TaskRule[]> {
  return db
    .prepare('SELECT * FROM seniority_tasks WHERE guild_id = ? ORDER BY id DESC')
    .bind(guildId)
    .all<TaskRule>()
    .then((r) => r.results ?? []);
}

export interface SaveTaskInput {
  id?: number | null;
  title: string;
  top_n: number;
  reward: number;
  enabled: number;
}

export async function saveTask(db: D1Database, guildId: string, input: SaveTaskInput): Promise<void> {
  if (input.id) {
    await db
      .prepare('UPDATE seniority_tasks SET title = ?, top_n = ?, reward = ?, enabled = ? WHERE id = ? AND guild_id = ?')
      .bind(input.title, input.top_n, input.reward, input.enabled, input.id, guildId)
      .run();
    return;
  }
  await db
    .prepare("INSERT INTO seniority_tasks (guild_id, kind, title, top_n, reward, enabled) VALUES (?, 'DAILY_TOP', ?, ?, ?, ?)")
    .bind(guildId, input.title, input.top_n, input.reward, input.enabled)
    .run();
}

export async function deleteTask(db: D1Database, guildId: string, id: number): Promise<void> {
  await db.prepare('DELETE FROM seniority_tasks WHERE id = ? AND guild_id = ?').bind(id, guildId).run();
}

export interface AwardResult {
  awarded: number;
  users: string[];
  skipped: number;
}

/**
 * 处理一次日榜推送：对每个启用任务的「前 top_n 名」帖子作者发资历。
 * 幂等：seniority_task_awards 的 (task_id, user_id, day) 唯一，重复推送不会重复发。
 */
export async function processDailyTop(db: D1Database, guildId: string, day: string, entries: LeaderboardEntry[]): Promise<AwardResult> {
  const tasks = await listTasks(db, guildId);
  const enabled = tasks.filter((t) => t.enabled === 1 && t.kind === 'DAILY_TOP');
  let awarded = 0;
  let skipped = 0;
  const users: string[] = [];
  if (!enabled.length || !entries.length) {
    await db
      .prepare("INSERT INTO seniority_task_batches (guild_id, day, period, count) VALUES (?, ?, 'day', ?)")
      .bind(guildId, day, entries.length)
      .run();
    return { awarded, users, skipped };
  }

  for (const task of enabled) {
    for (const entry of entries) {
      const owner = (entry.owner_id || '').trim();
      if (!owner) continue;
      if (!Number.isFinite(entry.rank) || entry.rank < 1 || entry.rank > task.top_n) continue;
      const ins = await db
        .prepare('INSERT OR IGNORE INTO seniority_task_awards (guild_id, task_id, user_id, day, rank, thread_id, reward) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(guildId, task.id, owner, day, entry.rank, String(entry.thread_id || ''), task.reward)
        .run();
      const changes = (ins.meta as { changes?: number } | undefined)?.changes ?? 0;
      if (changes === 0) {
        skipped++;
        continue;
      }
      await earn(db, guildId, owner, task.reward, `任务奖励：${task.title || `日榜前 ${task.top_n}`}`, 'TASK', day);
      awarded++;
      if (!users.includes(owner)) users.push(owner);
    }
  }

  await db
    .prepare("INSERT INTO seniority_task_batches (guild_id, day, period, count) VALUES (?, ?, 'day', ?)")
    .bind(guildId, day, entries.length)
    .run();
  return { awarded, users, skipped };
}

// ---------------- 热度推送记录（手动推送需人工确认） ----------------
export interface HeatPushRow {
  id: number;
  guild_id: string;
  day: string;
  period: string;
  manual: number;
  requested_by: string;
  entries: string;
  status: string;
  awarded: number;
  decided_by: string;
  decided_at: string | null;
  created_at: string;
}

export async function createHeatPush(db: D1Database, guildId: string, day: string, manual: boolean, requestedBy: string, entries: LeaderboardEntry[]): Promise<number> {
  const res = await db
    .prepare("INSERT INTO seniority_heat_pushes (guild_id, day, period, manual, requested_by, entries, status) VALUES (?, ?, 'day', ?, ?, ?, ?)")
    .bind(guildId, day, manual ? 1 : 0, requestedBy || '', JSON.stringify(entries), manual ? 'PENDING' : 'AUTO')
    .run();
  return Number((res.meta as { last_row_id?: number } | undefined)?.last_row_id ?? 0);
}

export async function listHeatPushes(db: D1Database, guildId: string, status: string, limit = 20): Promise<HeatPushRow[]> {
  return db
    .prepare('SELECT * FROM seniority_heat_pushes WHERE guild_id = ? AND status = ? ORDER BY id DESC LIMIT ?')
    .bind(guildId, status, limit)
    .all<HeatPushRow>()
    .then((r) => r.results ?? []);
}

export async function confirmHeatPush(db: D1Database, guildId: string, id: number, decidedBy: string): Promise<{ ok: boolean; message: string; awarded?: number }> {
  const row = await db.prepare('SELECT * FROM seniority_heat_pushes WHERE id = ? AND guild_id = ?').bind(id, guildId).first<HeatPushRow>();
  if (!row) return { ok: false, message: '推送记录不存在' };
  if (row.status !== 'PENDING') return { ok: false, message: '该推送已处理过' };
  let entries: LeaderboardEntry[] = [];
  try {
    entries = JSON.parse(row.entries) as LeaderboardEntry[];
  } catch {
    return { ok: false, message: '推送内容已损坏，无法结算' };
  }
  if (!Array.isArray(entries) || !entries.length) return { ok: false, message: '推送内容为空' };
  const result = await processDailyTop(db, guildId, row.day, entries);
  await db
    .prepare("UPDATE seniority_heat_pushes SET status = 'CONFIRMED', awarded = ?, decided_by = ?, decided_at = datetime('now') WHERE id = ?")
    .bind(result.awarded, decidedBy || '', id)
    .run();
  return { ok: true, message: `已确认并结算：${result.awarded} 人获得资历`, awarded: result.awarded };
}

export async function rejectHeatPush(db: D1Database, guildId: string, id: number, decidedBy: string): Promise<{ ok: boolean; message: string }> {
  const row = await db.prepare('SELECT * FROM seniority_heat_pushes WHERE id = ? AND guild_id = ?').bind(id, guildId).first<HeatPushRow>();
  if (!row) return { ok: false, message: '推送记录不存在' };
  if (row.status !== 'PENDING') return { ok: false, message: '该推送已处理过' };
  await db
    .prepare("UPDATE seniority_heat_pushes SET status = 'REJECTED', decided_by = ?, decided_at = datetime('now') WHERE id = ?")
    .bind(decidedBy || '', id)
    .run();
  return { ok: true, message: '已否决，本次不发放奖励' };
}
