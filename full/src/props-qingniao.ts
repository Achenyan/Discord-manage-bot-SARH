/** 青鸟啤酒：目标下一次成功发起使用任意可用道具时，整次使用只抽1个随机次数/文字效果并对全部原目标生效。 */
import { grantExclusiveCountEffect, GPTIFY_USES_PER_USE, CLAUDE_USES_PER_USE, DEEPSEEK_USES_PER_USE, DOUBAO_USES_PER_USE, CATGIRL_USES_PER_USE, KOUQIU_USES_PER_USE, TEXT_REVERSE_USES_PER_USE, HUOXINGWEN_USES_PER_USE, TAISA_TRANSLATOR_USES_PER_USE } from './props';
import { ROTTEN_TOMATO_EFFECT_TYPES, type RottenTomatoEffectType } from './prop-effect-types';

export function qingniaoRandomUses(type: RottenTomatoEffectType): number {
  switch (type) {
    case 'GPTIFY': return GPTIFY_USES_PER_USE;
    case 'CLAUDE': return CLAUDE_USES_PER_USE;
    case 'DEEPSEEK': return DEEPSEEK_USES_PER_USE;
    case 'DOUBAO': return DOUBAO_USES_PER_USE;
    case 'CATGIRL': return CATGIRL_USES_PER_USE;
    case 'KOUQIU': return KOUQIU_USES_PER_USE;
    case 'TEXT_REVERSE': return TEXT_REVERSE_USES_PER_USE;
    case 'HUOXINGWEN': return HUOXINGWEN_USES_PER_USE;
    case 'TAISA_TRANSLATOR': return TAISA_TRANSLATOR_USES_PER_USE;
  }
}

/** 9种现有次数/文字效果等概率；每次整次道具使用只掷一次。 */
export function rollQingniaoRandomEffectType(rng: () => number = Math.random): RottenTomatoEffectType {
  const raw = Number(rng());
  const roll = Number.isFinite(raw) ? Math.min(0.999999, Math.max(0, raw)) : 0;
  return ROTTEN_TOMATO_EFFECT_TYPES[Math.floor(roll * ROTTEN_TOMATO_EFFECT_TYPES.length)];
}

export async function hasQingniaoNextProp(db: D1Database, guildId: string, userId: string): Promise<boolean> {
  const row = await db.prepare('SELECT remaining FROM qingniao_next_prop_targets WHERE guild_id = ? AND user_id = ? AND remaining > 0').bind(guildId, userId).first<{ remaining?: number }>();
  return Number(row?.remaining) > 0;
}

/** 对目标施加青鸟啤酒：原子扣攻击者1个并把目标重置为“下一次使用随机化”1层（不叠加）。 */
export async function applyQingniaoBeer(db: D1Database, guildId: string, attackerId: string, propId: number, targetId: string): Promise<boolean> {
  const results = await db.batch([
    db.prepare(`UPDATE prop_inventory SET quantity = quantity - 1, updated_at = datetime('now')
      WHERE guild_id = ? AND user_id = ? AND prop_id = ? AND quantity > 0 RETURNING quantity`).bind(guildId, attackerId, propId),
    db.prepare(`INSERT INTO qingniao_next_prop_targets (guild_id, user_id, remaining, updated_at)
      SELECT ?, ?, 1, datetime('now') WHERE changes() = 1
      ON CONFLICT(guild_id, user_id) DO UPDATE SET remaining = 1, updated_at = datetime('now')`).bind(guildId, targetId),
  ]);
  return Array.isArray(results[0]?.results) && results[0].results.length > 0;
}

/** 目标成功发起使用道具：同一批次扣原道具 count 个并消耗青鸟状态1次；只有青鸟状态存在且道具足够才成功。 */
export async function consumeQingniaoForPropUse(db: D1Database, guildId: string, userId: string, propId: number, count: number): Promise<boolean> {
  const n = Math.max(1, Math.trunc(Number(count) || 1));
  const results = await db.batch([
    db.prepare(`UPDATE prop_inventory SET quantity = quantity - ?, updated_at = datetime('now')
      WHERE guild_id = ? AND user_id = ? AND prop_id = ? AND quantity >= ?
        AND EXISTS (SELECT 1 FROM qingniao_next_prop_targets WHERE guild_id = ? AND user_id = ? AND remaining > 0)
      RETURNING quantity`).bind(n, guildId, userId, propId, n, guildId, userId),
    db.prepare(`DELETE FROM qingniao_next_prop_targets WHERE guild_id = ? AND user_id = ? AND changes() = 1 RETURNING user_id`).bind(guildId, userId),
  ]);
  return Array.isArray(results[1]?.results) && results[1].results.length > 0;
}

/** 给青鸟影响下的原目标施加同一个随机次数/文字效果；不再消耗原道具（原道具已由 consumeQingniaoForPropUse 扣除）。 */
export async function grantQingniaoRandomEffect(db: D1Database, guildId: string, targetId: string, type: RottenTomatoEffectType): Promise<number> {
  const uses = qingniaoRandomUses(type);
  return grantExclusiveCountEffect(db, guildId, targetId, type, uses, undefined, undefined, type === 'KOUQIU' || type === 'TEXT_REVERSE');
}
