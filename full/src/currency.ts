/** 新货币：鸡屎（单位「斤」）
 *
 * 与「资历」独立：资历用于股票/商店，鸡屎单独记账，目前只做存储与展示。
 * 数值允许小数（0.5 斤这种），展示时去掉多余的 0。
 */
import type { Env } from './types';

/** 读取某人的鸡屎数量（斤） */
export async function getChickenShit(env: Env, guildId: string, userId: string): Promise<number> {
  const row = await env.DB.prepare('SELECT amount FROM chicken_shit WHERE guild_id = ? AND user_id = ?').bind(guildId, userId).first<{ amount: number }>();
  const v = Number(row?.amount ?? 0);
  return Number.isFinite(v) ? v : 0;
}

/** 批量改数量（可为负），返回改后数量；不会低于 0。会写一条鸡屎流水 */
export async function addChickenShit(env: Env, guildId: string, userId: string, delta: number, reason = '鸡屎变动'): Promise<number> {
  if (!Number.isFinite(delta) || delta === 0) return getChickenShit(env, guildId, userId);
  const res = await env.DB
    .prepare(
      `INSERT INTO chicken_shit (guild_id, user_id, amount, updated_at) VALUES (?, ?, MAX(0, ?), datetime('now'))
       ON CONFLICT(guild_id, user_id) DO UPDATE SET amount = MAX(0, amount + ?), updated_at = datetime('now')
       RETURNING amount`
    )
    .bind(guildId, userId, delta, delta)
    .first<{ amount: number }>();
  const v = Number(res?.amount);
  const after = Number.isFinite(v) ? v : await getChickenShit(env, guildId, userId);
  try {
    await env.DB.prepare('INSERT INTO chicken_shit_ledger (guild_id, user_id, delta, balance_after, reason) VALUES (?, ?, ?, ?, ?)')
      .bind(guildId, userId, delta, after, String(reason).slice(0, 60))
      .run();
  } catch (e) {
    console.error('[chicken-shit] ledger error', e);
  }
  return after;
}

export interface ChickenShitLedgerRow {
  delta: number;
  balance_after: number;
  reason: string;
}

/** 最近 N 条鸡屎流水（新的在前） */
export async function listChickenShitLedger(env: Env, guildId: string, userId: string, limit = 5, minAbsDelta = 0): Promise<ChickenShitLedgerRow[]> {
  const rows = await env.DB
    .prepare('SELECT delta, balance_after, reason FROM chicken_shit_ledger WHERE guild_id = ? AND user_id = ? AND ABS(delta) >= ? ORDER BY id DESC LIMIT ?')
    .bind(guildId, userId, minAbsDelta, Math.max(1, Math.min(20, limit)))
    .all<ChickenShitLedgerRow>();
  return (rows.results ?? []).map((r) => ({ delta: Number(r.delta), balance_after: Number(r.balance_after), reason: String(r.reason || '') }));
}

/** 展示用：整数不带小数点，小数最多两位 */
export function formatJin(value: number): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return '0';
  if (Number.isInteger(n)) return String(n);
  return String(Math.round(n * 100) / 100);
}
