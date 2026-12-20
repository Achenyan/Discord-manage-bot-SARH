/** predicate 只能传内部 SQL 常量，业务参数一律用 bind。
 * 守卫成功时写 0 行，会重置 changes()。其后的语句不能再依赖上一次写入的行数。
 */
export function rejectIf(db: D1Database, predicate: string) {
  return db.prepare(`INSERT INTO settlement_guard (conflict) SELECT 1 WHERE ${predicate}`);
}

export function requireChange(db: D1Database) {
  return rejectIf(db, 'changes() <> 1');
}

function isSettlementConflict(error: unknown): boolean {
  const seen = new Set<unknown>();
  while (error && !seen.has(error)) {
    seen.add(error);
    const message = error instanceof Error ? error.message : String(error);
    if (/\bCHECK constraint failed:\s*fs_settlement_conflict_v1\b/i.test(message)) return true;
    error = typeof error === 'object' ? (error as { cause?: unknown }).cause : undefined;
  }
  return false;
}

export async function commitSettlement(db: D1Database, statements: D1PreparedStatement[]) {
  try {
    return await db.batch(statements);
  } catch (error) {
    if (isSettlementConflict(error)) return null;
    throw error;
  }
}

/** 每条业务语句必须恰好改动一行。仅在整批提交后返回业务结果。 */
export async function commitRequired(db: D1Database, writes: D1PreparedStatement[]) {
  if (!writes.length) return [];
  const rows = await commitSettlement(db, writes.flatMap(write => [write, requireChange(db)]));
  return rows?.filter((_, index) => index % 2 === 0) ?? null;
}

export function accountDelta(db: D1Database, guildId: string, userId: string, delta: number,
  reason: string, refType?: string | null, refId?: string | null, earned = 0) {
  if (!Number.isFinite(delta) || !Number.isFinite(earned)) throw new Error('资历变动金额无效');
  return [
    db.prepare('INSERT OR IGNORE INTO seniority_accounts (guild_id,user_id,balance,total_earned) VALUES (?,?,0,0)').bind(guildId, userId),
    db.prepare(`UPDATE seniority_accounts SET balance=balance+?, total_earned=total_earned+?, updated_at=datetime('now')
      WHERE guild_id=? AND user_id=? AND (? >= 0 OR balance >= -?)`).bind(delta, earned, guildId, userId, delta, delta),
    requireChange(db),
    db.prepare(`INSERT INTO seniority_ledger (guild_id,user_id,delta,balance_after,reason,ref_type,ref_id)
      SELECT guild_id,user_id,?,balance,?,?,? FROM seniority_accounts WHERE guild_id=? AND user_id=?`)
      .bind(delta, reason, refType ?? null, refId ?? null, guildId, userId),
    requireChange(db),
  ];
}

export function balanceStatement(db: D1Database, guildId: string, userId: string) {
  return db.prepare('SELECT balance FROM seniority_accounts WHERE guild_id=? AND user_id=?').bind(guildId, userId);
}

export function finalBalance(rows: D1Result[]) {
  return Number((rows.at(-1)?.results[0] as { balance?: number })?.balance ?? 0);
}
