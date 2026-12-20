/** 复仇券时间窗和剩余次数。 */
export interface RevengeCreditRange {
  startAt?: number;
  endAt?: number;
}

export function revengeCreditWindow(range?: RevengeCreditRange, now = Date.now()) {
  const oldest = now - 30 * 86400000;
  const newest = now + 60000;
  if (!range) return { startAt: oldest, endAt: newest };
  const startAt = Number(range.startAt);
  const endAt = Number(range.endAt);
  if (!Number.isSafeInteger(startAt) || !Number.isSafeInteger(endAt) || startAt <= 0 || endAt < startAt) return null;
  return { startAt: Math.max(oldest, startAt - 1), endAt: Math.min(newest, endAt + 1) };
}

export async function getFarmRevengeAvailability(
  db: D1Database, guildId: string, ownerId: string, thiefId: string, range?: RevengeCreditRange,
): Promise<{ availableRevengeCredits: number; targetOffline: boolean }> {
  const window = revengeCreditWindow(range);
  if (!window) return { availableRevengeCredits: 0, targetOffline: false };
  const row = await db.prepare(`SELECT
    (SELECT COUNT(*) FROM farm_revenge_credits WHERE guild_id = ? AND owner_id = ? AND thief_id = ?
      AND consumed_at IS NULL AND source_at BETWEEN ? AND ?) AS credits,
    EXISTS (SELECT 1 FROM farm_players WHERE guild_id = ? AND user_id = ? AND offline_mode = 1) AS offline`)
    .bind(guildId, ownerId, thiefId, window.startAt, window.endAt, guildId, thiefId)
    .first<{ credits: number; offline: number }>();
  return { availableRevengeCredits: Number(row?.credits ?? 0), targetOffline: Number(row?.offline) === 1 };
}
