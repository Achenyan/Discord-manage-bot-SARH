import { balanceStatement, commitSettlement, finalBalance, rejectIf, requireChange } from './settlement';

export const realizedTotalsSql =
  "SELECT COALESCE(SUM(CASE WHEN date(created_at, '+8 hours') = date('now', '+8 hours') THEN profit ELSE 0 END), 0) AS day," +
  " COALESCE(SUM(CASE WHEN date(created_at, '+8 hours', 'weekday 0', '-6 days') = date('now', '+8 hours', 'weekday 0', '-6 days') THEN profit ELSE 0 END), 0) AS week" +
  ' FROM stock_realized WHERE guild_id = ? AND user_id = ?';

export const tradeConflict = { ok: false as const, message: '余额、轮次、额度、持仓或优惠已变化，请刷新后重试' };

/** 同一笔交易的额度、持仓、卡次、资历和税费同时提交。 */
export async function commitTrade(db: D1Database, guildId: string, userId: string, symbol: string,
  quantity: number, quota: { seq: number; limit: number }, cards: (number | null)[], operations: D1PreparedStatement[]) {
  const statements = [
    rejectIf(db, '? <> (SELECT COALESCE(MAX(seq),0) FROM stock_points WHERE guild_id=? AND symbol=?)')
      .bind(quota.seq, guildId, symbol),
  ];
  if (quota.limit > 0) statements.push(
    db.prepare(`INSERT INTO stock_trade_quota (guild_id,user_id,symbol,seq,used) VALUES (?,?,?,?,?)
      ON CONFLICT(guild_id,user_id,symbol,seq) DO UPDATE SET used=used+excluded.used,updated_at=datetime('now')
      WHERE used+excluded.used<=?`).bind(guildId, userId, symbol, quota.seq, quantity, quota.limit),
    requireChange(db),
  );
  for (const id of new Set(cards)) {
    if (id == null) continue;
    statements.push(db.prepare(`UPDATE stock_vip_cards SET uses_left=uses_left-1,
      status=CASE WHEN uses_left=1 THEN 'USED' ELSE status END
      WHERE guild_id=? AND user_id=? AND id=? AND status='ACTIVE'
      AND (expires_at IS NULL OR expires_at>datetime('now')) AND (uses_left IS NULL OR uses_left>0)`)
      .bind(guildId, userId, id), requireChange(db));
  }
  const rows = await commitSettlement(db, [...statements, ...operations, balanceStatement(db, guildId, userId)]);
  if (!rows) return null;
  return { balance: finalBalance(rows), position: rows.at(-2)?.results[0] as { quantity: number } | undefined };
}
