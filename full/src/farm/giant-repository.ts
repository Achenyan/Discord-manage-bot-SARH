import { Env } from '../types';

export const FARM_GIANT_DEFAULT_PROBABILITY = 5;
/** 普通/金巨大化采收倍率：触发格最终预估产量 ×4 */
export const FARM_GIANT_MULTIPLIER = 4;

/** 所有相邻 2×2 四格组合（4 列 × 4 行共 9 组：前6组为原12格的规则，后3组用于土地扩展后的第四行/第四列） */
export const FARM_GIANT_BLOCKS: Array<{ key: string; slots: number[] }> = (() => {
  const out: Array<{ key: string; slots: number[] }> = [];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      const slots = [r * 4 + c, r * 4 + c + 1, (r + 1) * 4 + c, (r + 1) * 4 + c + 1];
      out.push({ key: slots.join(','), slots });
    }
  }
  return out;
})();

export interface FarmGiant {
  id: number;
  guild_id: string;
  user_id: string;
  crop_id: number;
  trigger_slot: number;
  base_amount: number;
  block_key: string;
  /** 1=金巨大化作物（不可被偷，采收额外掉落对应雕像）；0=普通巨大化 */
  is_gold: number;
  /** 1=极巨化九宫格作物（不可被偷，采收中心最终产量×9并掉落极巨化雕像） */
  is_gigantamax?: number;
  /** 形成时快照的采收倍率；空=旧记录按类型默认值 */
  reward_multiplier?: number;
  /** 道具化果实：变异产物道具 ID 与形成/主动变异瞬间的整组采收数量快照 */
  mutation_prop_id?: number;
  mutation_quantity?: number;
  created_at?: string;
}

export async function getFarmGiantById(db: D1Database, guildId: string, userId: string, giantId: number): Promise<FarmGiant | null> {
  if (!(Number(giantId) > 0)) return null;
  return db.prepare('SELECT id, guild_id, user_id, crop_id, trigger_slot, base_amount, block_key, is_gold, is_gigantamax, reward_multiplier, COALESCE(mutation_prop_id, 0) AS mutation_prop_id, COALESCE(mutation_quantity, 0) AS mutation_quantity, created_at FROM farm_giants WHERE id = ? AND guild_id = ? AND user_id = ?').bind(giantId, guildId, userId).first<FarmGiant>().catch(() => null);
}

export async function listFarmGiants(db: D1Database, guildId: string, userId: string): Promise<FarmGiant[]> {
  const res = await db.prepare('SELECT id, guild_id, user_id, crop_id, trigger_slot, base_amount, block_key, is_gold, is_gigantamax, reward_multiplier, COALESCE(mutation_prop_id, 0) AS mutation_prop_id, COALESCE(mutation_quantity, 0) AS mutation_quantity, created_at FROM farm_giants WHERE guild_id = ? AND user_id = ?').bind(guildId, userId).all<FarmGiant>();
  return res.results ?? [];
}

export async function getFarmGiantProbability(db: D1Database, guildId: string): Promise<number> {
  try {
    const row = await db.prepare('SELECT probability_pct FROM farm_giant_config WHERE guild_id = ?').bind(guildId).first<{ probability_pct: number }>();
    const n = Number(row?.probability_pct);
    if (Number.isFinite(n)) return Math.max(0, Math.min(100, n));
  } catch {
    // 表尚未迁移 / 读取失败时使用默认值
  }
  return FARM_GIANT_DEFAULT_PROBABILITY;
}

export async function saveFarmGiantProbability(env: Env, guildId: string, raw: unknown): Promise<{ ok: boolean; error?: string; probability_pct?: number }> {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || n > 100) return { ok: false, error: '巨大化概率须为 0-100 的数字（%，0=关闭）' };
  const pct = Math.round(n * 100) / 100;
  await env.DB
    .prepare("INSERT INTO farm_giant_config (guild_id, probability_pct, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(guild_id) DO UPDATE SET probability_pct = excluded.probability_pct, updated_at = datetime('now')")
    .bind(guildId, pct)
    .run();
  return { ok: true, probability_pct: pct };
}
