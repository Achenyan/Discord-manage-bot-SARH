/** 道具「南瓜壳」护盾：同一目标仅1层，永久保留到抵挡一次其他可用道具效果；重复使用只刷新不叠加。 */

export async function hasPumpkinShellShield(db: D1Database, guildId: string, userId: string): Promise<boolean> {
  const row = await db.prepare('SELECT 1 AS active FROM pumpkin_shell_shields WHERE guild_id = ? AND user_id = ?').bind(guildId, userId).first<{ active?: number }>();
  return Number(row?.active) === 1;
}

/** 对目标使用1个南瓜壳：原子扣攻击者1个道具并把目标护盾置为1层（已有则只刷新时间，不叠加）。 */
export async function applyPumpkinShellShield(db: D1Database, guildId: string, attackerId: string, propId: number, targetId: string): Promise<boolean> {
  const results = await db.batch([
    db.prepare(`UPDATE prop_inventory SET quantity = quantity - 1, updated_at = datetime('now')
      WHERE guild_id = ? AND user_id = ? AND prop_id = ? AND quantity > 0 RETURNING quantity`).bind(guildId, attackerId, propId),
    db.prepare(`INSERT INTO pumpkin_shell_shields (guild_id, user_id, updated_at)
      SELECT ?, ?, datetime('now') WHERE changes() = 1
      ON CONFLICT(guild_id, user_id) DO UPDATE SET updated_at = datetime('now')`).bind(guildId, targetId),
  ]);
  return Array.isArray(results[0]?.results) && results[0].results.length > 0;
}

/** 外部 Discord 效果（头衔/禁言）已预先扣除攻击者道具：只原子消耗目标护盾，返回是否成功抵挡。 */
export async function consumePumpkinShellShieldForExternal(db: D1Database, guildId: string, targetId: string): Promise<boolean> {
  const row = await db.prepare('DELETE FROM pumpkin_shell_shields WHERE guild_id = ? AND user_id = ? RETURNING user_id').bind(guildId, targetId).first<{ user_id?: string }>();
  return !!row?.user_id;
}

/** 次数/随机/文字类效果：同一批次中扣攻击者1个道具并消耗目标南瓜壳；只有护盾存在且道具足够才返回true。 */
export async function consumePumpkinShellShieldWithProp(db: D1Database, guildId: string, attackerId: string, propId: number, targetId: string): Promise<boolean> {
  const results = await db.batch([
    db.prepare(`UPDATE prop_inventory SET quantity = quantity - 1, updated_at = datetime('now')
      WHERE guild_id = ? AND user_id = ? AND prop_id = ? AND quantity > 0
        AND EXISTS (SELECT 1 FROM pumpkin_shell_shields WHERE guild_id = ? AND user_id = ?)
      RETURNING quantity`).bind(guildId, attackerId, propId, guildId, targetId),
    db.prepare(`DELETE FROM pumpkin_shell_shields WHERE guild_id = ? AND user_id = ? AND changes() = 1 RETURNING user_id`).bind(guildId, targetId),
  ]);
  return Array.isArray(results[1]?.results) && results[1].results.length > 0;
}
