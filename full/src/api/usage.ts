/** 用量自检接口（仅 owner） */
import { requireOwner, json, jsonError } from '../auth';
import type { Env } from '../types';
import { listUsage, USAGE_QUOTA } from '../usage';

/** GET /api/public/usage —— 服务器生命值（所有人可见，只返回百分比） */
export async function handlePublicUsage(env: Env): Promise<Response> {
  const gid = env.GUILD_ID || '';
  const day = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
  let rowsRead = 0;
  let rowsWritten = 0;
  try {
    const row = await (env.METRICS_DB || env.DB)
      .prepare('SELECT rows_read, rows_written FROM usage_daily WHERE guild_id = ? AND day = ?')
      .bind(gid, day)
      .first<{ rows_read: number; rows_written: number }>();
    rowsRead = Number(row?.rows_read ?? 0);
    rowsWritten = Number(row?.rows_written ?? 0);
  } catch {
    /* 读不到就当 0，不阻塞页面 */
  }
  const used = Math.max(
    rowsRead / Math.max(1, USAGE_QUOTA.rowsReadPerDay),
    rowsWritten / Math.max(1, USAGE_QUOTA.rowsWrittenPerDay)
  );
  const health = Math.max(0, Math.min(1, 1 - used));
  return json({ ok: true, health: Math.round(health * 10000) / 10000, day });
}

/** GET /api/usage —— 今日 + 最近 7 天 D1 用量 */
export async function handleGetUsage(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = env.GUILD_ID || '';
  const days = await listUsage(env.METRICS_DB || env.DB, gid, 7);
  return json({
    ok: true,
    quota: {
      rows_read_per_day: USAGE_QUOTA.rowsReadPerDay,
      rows_written_per_day: USAGE_QUOTA.rowsWrittenPerDay,
      rows_read_per_month: USAGE_QUOTA.rowsReadPerMonth,
      rows_written_per_month: USAGE_QUOTA.rowsWrittenPerMonth,
    },
    days,
  });
}
