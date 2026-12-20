/** 资历抽奖 · 安全随机与奖品读取/加权（自 seniority.ts 拆出）。 */
// ---------------- 安全随机 ----------------
export function secureRandomInt(maxExclusive: number): number {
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

export function pickWeighted(list: LotteryPrize[]): LotteryPrize | null {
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
