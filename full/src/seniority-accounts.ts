import { accountDelta, balanceStatement, commitSettlement, finalBalance } from './settlement';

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

/** 获得资历（同时累加 total_earned） */
export async function earn(db: D1Database, guildId: string, userId: string, amount: number, reason: string, refType?: string | null, refId?: string | null): Promise<number> {
  return finalBalance(await db.batch([...accountDelta(db, guildId, userId, amount, reason, refType, refId, amount), balanceStatement(db, guildId, userId)]));
}

/** 退款（只加回余额，不计入累计获得） */
export async function refund(db: D1Database, guildId: string, userId: string, amount: number, reason: string, refType?: string | null, refId?: string | null): Promise<number> {
  return finalBalance(await db.batch([...accountDelta(db, guildId, userId, amount, reason, refType, refId), balanceStatement(db, guildId, userId)]));
}

/** 扣费：条件更新，余额不足则返回 ok=false（并发安全） */
export async function debit(db: D1Database, guildId: string, userId: string, amount: number, reason: string, refType?: string | null, refId?: string | null): Promise<{ ok: boolean; balance: number }> {
  if (!Number.isFinite(amount) || amount < 0) throw new Error('扣费金额无效');
  const rows = await commitSettlement(db, [...accountDelta(db, guildId, userId, -amount, reason, refType, refId), balanceStatement(db, guildId, userId)]);
  return rows ? { ok: true, balance: finalBalance(rows) } : { ok: false, balance: await getBalance(db, guildId, userId) };
}

export const debitBatched = debit;
export const refundBatched = refund;
