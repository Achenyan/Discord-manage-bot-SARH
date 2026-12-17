/** 道具系统：道具定义 + 用户持有数量（道具不会过期） */

export interface PropItem {
  id: number;
  guild_id: string;
  name: string;
  /** 面板里显示在名称前的表情（Unicode 或 <:名字:ID> / <a:名字:ID> 自定义表情） */
  emoji: string;
  /** 效果说明（自由文本） */
  effect: string;
  /** 效果类型：空 = 仅展示；GPTIFY = 使目标下 5 次说话像 GPT */
  effect_type: string;
  enabled: number;
  created_at?: string;
}

export interface UserPropRow extends PropItem {
  quantity: number;
}

export async function listProps(db: D1Database, guildId: string): Promise<PropItem[]> {
  const rows = await db.prepare('SELECT id, guild_id, name, emoji, effect, effect_type, enabled, created_at FROM props WHERE guild_id = ? ORDER BY id ASC').bind(guildId).all<PropItem>();
  return rows.results ?? [];
}

export async function saveProp(
  db: D1Database,
  guildId: string,
  input: { id?: number | null; name: string; emoji?: string; effect?: string; effect_type?: string; enabled?: number }
): Promise<number> {
  const name = String(input.name || '').trim();
  const emoji = String(input.emoji ?? '').trim();
  const effect = String(input.effect ?? '').trim();
  const effectType = String(input.effect_type ?? '').trim().toUpperCase();
  const enabled = input.enabled === 0 ? 0 : 1;
  const id = Number(input.id || 0);
  if (id > 0) {
    await db
      .prepare('UPDATE props SET name = ?, emoji = ?, effect = ?, effect_type = ?, enabled = ? WHERE id = ? AND guild_id = ?')
      .bind(name, emoji, effect, effectType, enabled, id, guildId)
      .run();
    return id;
  }
  const res = await db
    .prepare('INSERT INTO props (guild_id, name, emoji, effect, effect_type, enabled) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(guildId, name, emoji, effect, effectType, enabled)
    .run();
  return Number((res.meta as { last_row_id?: number }).last_row_id ?? 0);
}

export async function deleteProp(db: D1Database, guildId: string, id: number): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM props WHERE guild_id = ? AND id = ?').bind(guildId, id),
    db.prepare('DELETE FROM prop_inventory WHERE guild_id = ? AND prop_id = ?').bind(guildId, id),
  ]);
}

/** 某用户持有的道具（数量 > 0），按道具 ID 升序 */
export async function listUserProps(db: D1Database, guildId: string, userId: string): Promise<UserPropRow[]> {
  const rows = await db
    .prepare(
      'SELECT p.id, p.guild_id, p.name, p.emoji, p.effect, p.effect_type, p.enabled, p.created_at, i.quantity FROM prop_inventory i ' +
        'JOIN props p ON p.id = i.prop_id AND p.guild_id = i.guild_id ' +
        'WHERE i.guild_id = ? AND i.user_id = ? AND i.quantity > 0 ORDER BY p.id ASC'
    )
    .bind(guildId, userId)
    .all<UserPropRow>();
  return (rows.results ?? []).map((r) => ({ ...r, quantity: Number(r.quantity || 0) }));
}

/** 增减某用户某道具的数量（可为负，最低 0），返回改后数量 */
export async function addUserProp(db: D1Database, guildId: string, userId: string, propId: number, delta: number): Promise<number> {
  const d = Math.trunc(Number(delta) || 0);
  const row = await db
    .prepare(
      "INSERT INTO prop_inventory (guild_id, user_id, prop_id, quantity, updated_at) VALUES (?, ?, ?, MAX(0, ?), datetime('now')) " +
        "ON CONFLICT(guild_id, user_id, prop_id) DO UPDATE SET quantity = MAX(0, quantity + ?), updated_at = datetime('now') RETURNING quantity"
    )
    .bind(guildId, userId, propId, d, d)
    .first<{ quantity: number }>();
  return Number(row?.quantity ?? 0);
}

export async function getPropById(db: D1Database, guildId: string, id: number): Promise<PropItem | null> {
  return db.prepare('SELECT id, guild_id, name, emoji, effect, effect_type, enabled FROM props WHERE guild_id = ? AND id = ?').bind(guildId, id).first<PropItem>();
}

/** 原子扣 1 个道具；成功返回 true，没货返回 false */
export async function consumeOneProp(db: D1Database, guildId: string, userId: string, propId: number): Promise<boolean> {
  const r = await db
    .prepare("UPDATE prop_inventory SET quantity = quantity - 1, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND prop_id = ? AND quantity > 0")
    .bind(guildId, userId, propId)
    .run();
  return ((r.meta as { changes?: number }).changes ?? 0) > 0;
}

/** GPT 翻译器：一次使用让目标接下来 10 条消息被改写 */
export const GPTIFY_USES_PER_USE = 5;

/** 某用户当前还剩多少次「说话像 GPT」 */
export async function getGptifyRemaining(db: D1Database, guildId: string, userId: string): Promise<number> {
  const row = await db.prepare('SELECT remaining FROM gptify_targets WHERE guild_id = ? AND user_id = ?').bind(guildId, userId).first<{ remaining: number }>();
  return Number(row?.remaining ?? 0);
}

/** 给某用户叠加「说话像 GPT」的次数，返回叠加后的剩余次数 */
export async function addGptifyUses(db: D1Database, guildId: string, userId: string, add: number): Promise<number> {
  const n = Math.trunc(Number(add) || 0);
  const row = await db
    .prepare("INSERT INTO gptify_targets (guild_id, user_id, remaining, updated_at) VALUES (?, ?, MAX(0, ?), datetime('now')) ON CONFLICT(guild_id, user_id) DO UPDATE SET remaining = MAX(0, remaining + ?), updated_at = datetime('now') RETURNING remaining")
    .bind(guildId, userId, n, n)
    .first<{ remaining: number }>();
  return Number(row?.remaining ?? 0);
}

/** 消耗 1 次「说话像 GPT」（成功改写一条消息后调用） */
export async function consumeGptifyUse(db: D1Database, guildId: string, userId: string): Promise<void> {
  await db.prepare("UPDATE gptify_targets SET remaining = MAX(0, remaining - 1), updated_at = datetime('now') WHERE guild_id = ? AND user_id = ?").bind(guildId, userId).run().catch(() => null);
}

/** Claude翻译器：一次使用让目标接下来的 5 条命中检测的发言被替换为封号文案 */
export const CLAUDE_USES_PER_USE = 5;

export async function getClaudeRemaining(db: D1Database, guildId: string, userId: string): Promise<number> {
  const row = await db.prepare('SELECT remaining FROM claude_targets WHERE guild_id = ? AND user_id = ?').bind(guildId, userId).first<{ remaining: number }>();
  return Number(row?.remaining ?? 0);
}

/** 给某用户叠加 Claude翻译器 次数，返回叠加后的剩余次数 */
export async function addClaudeUses(db: D1Database, guildId: string, userId: string, add: number): Promise<number> {
  const n = Math.trunc(Number(add) || 0);
  const row = await db
    .prepare("INSERT INTO claude_targets (guild_id, user_id, remaining, updated_at) VALUES (?, ?, MAX(0, ?), datetime('now')) ON CONFLICT(guild_id, user_id) DO UPDATE SET remaining = MAX(0, remaining + ?), updated_at = datetime('now') RETURNING remaining")
    .bind(guildId, userId, n, n)
    .first<{ remaining: number }>();
  return Number(row?.remaining ?? 0);
}

/** 消耗 1 次 Claude翻译器（替换成功后调用） */
export async function consumeClaudeUse(db: D1Database, guildId: string, userId: string): Promise<void> {
  await db.prepare("UPDATE claude_targets SET remaining = MAX(0, remaining - 1), updated_at = datetime('now') WHERE guild_id = ? AND user_id = ?").bind(guildId, userId).run().catch(() => null);
}

/** 后施法覆盖前者：清掉目标身上的 Claude翻译器 剩余次数 */
export async function clearClaudeUses(db: D1Database, guildId: string, userId: string): Promise<void> {
  await db.prepare("UPDATE claude_targets SET remaining = 0, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ?").bind(guildId, userId).run().catch(() => null);
}

/** 后施法覆盖前者：清掉目标身上的 GPT翻译器 剩余次数 */
export async function clearGptifyUses(db: D1Database, guildId: string, userId: string): Promise<void> {
  await db.prepare("UPDATE gptify_targets SET remaining = 0, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ?").bind(guildId, userId).run().catch(() => null);
}

/** Deepseek翻译器（鱼八股改写）：一次使用让目标接下来的 5 条发言被改写成鱼八股腔 */
export const DEEPSEEK_USES_PER_USE = 5;

export async function getDeepseekRemaining(db: D1Database, guildId: string, userId: string): Promise<number> {
  const row = await db.prepare('SELECT remaining FROM deepseek_targets WHERE guild_id = ? AND user_id = ?').bind(guildId, userId).first<{ remaining: number }>();
  return Number(row?.remaining ?? 0);
}

/** 给某用户叠加 Deepseek翻译器 次数，返回叠加后的剩余次数 */
export async function addDeepseekUses(db: D1Database, guildId: string, userId: string, add: number): Promise<number> {
  const n = Math.trunc(Number(add) || 0);
  const row = await db
    .prepare("INSERT INTO deepseek_targets (guild_id, user_id, remaining, updated_at) VALUES (?, ?, MAX(0, ?), datetime('now')) ON CONFLICT(guild_id, user_id) DO UPDATE SET remaining = MAX(0, remaining + ?), updated_at = datetime('now') RETURNING remaining")
    .bind(guildId, userId, n, n)
    .first<{ remaining: number }>();
  return Number(row?.remaining ?? 0);
}

/** 消耗 1 次 Deepseek翻译器（改写成功后调用） */
export async function consumeDeepseekUse(db: D1Database, guildId: string, userId: string): Promise<void> {
  await db.prepare("UPDATE deepseek_targets SET remaining = MAX(0, remaining - 1), updated_at = datetime('now') WHERE guild_id = ? AND user_id = ?").bind(guildId, userId).run().catch(() => null);
}

/** 后施法覆盖前者：清掉目标身上的 Deepseek翻译器 剩余次数 */
export async function clearDeepseekUses(db: D1Database, guildId: string, userId: string): Promise<void> {
  await db.prepare("UPDATE deepseek_targets SET remaining = 0, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ?").bind(guildId, userId).run().catch(() => null);
}

/** 豆包翻译器（豆包腔改写）：一次使用让目标接下来的 5 条发言被改写成豆包腔 */
export const DOUBAO_USES_PER_USE = 5;

export async function getDoubaoRemaining(db: D1Database, guildId: string, userId: string): Promise<number> {
  const row = await db.prepare('SELECT remaining FROM doubao_targets WHERE guild_id = ? AND user_id = ?').bind(guildId, userId).first<{ remaining: number }>();
  return Number(row?.remaining ?? 0);
}

/** 给某用户叠加 豆包翻译器 次数，返回叠加后的剩余次数 */
export async function addDoubaoUses(db: D1Database, guildId: string, userId: string, add: number): Promise<number> {
  const n = Math.trunc(Number(add) || 0);
  const row = await db
    .prepare("INSERT INTO doubao_targets (guild_id, user_id, remaining, updated_at) VALUES (?, ?, MAX(0, ?), datetime('now')) ON CONFLICT(guild_id, user_id) DO UPDATE SET remaining = MAX(0, remaining + ?), updated_at = datetime('now') RETURNING remaining")
    .bind(guildId, userId, n, n)
    .first<{ remaining: number }>();
  return Number(row?.remaining ?? 0);
}

/** 消耗 1 次 豆包翻译器（改写成功后调用） */
export async function consumeDoubaoUse(db: D1Database, guildId: string, userId: string): Promise<void> {
  await db.prepare("UPDATE doubao_targets SET remaining = MAX(0, remaining - 1), updated_at = datetime('now') WHERE guild_id = ? AND user_id = ?").bind(guildId, userId).run().catch(() => null);
}

/** 后施法覆盖前者：清掉目标身上的 豆包翻译器 剩余次数 */
export async function clearDoubaoUses(db: D1Database, guildId: string, userId: string): Promise<void> {
  await db.prepare("UPDATE doubao_targets SET remaining = 0, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ?").bind(guildId, userId).run().catch(() => null);
}

/** 猫娘翻译器：一次使用让目标接下来的 5 条发言变成猫娘腔 */
export const CATGIRL_USES_PER_USE = 5;

export async function getCatgirlRemaining(db: D1Database, guildId: string, userId: string): Promise<number> {
  const row = await db.prepare('SELECT remaining FROM catgirl_targets WHERE guild_id = ? AND user_id = ?').bind(guildId, userId).first<{ remaining: number }>();
  return Number(row?.remaining ?? 0);
}

/** 给某用户叠加 猫娘翻译器 次数，返回叠加后的剩余次数 */
export async function addCatgirlUses(db: D1Database, guildId: string, userId: string, add: number): Promise<number> {
  const n = Math.trunc(Number(add) || 0);
  const row = await db
    .prepare("INSERT INTO catgirl_targets (guild_id, user_id, remaining, updated_at) VALUES (?, ?, MAX(0, ?), datetime('now')) ON CONFLICT(guild_id, user_id) DO UPDATE SET remaining = MAX(0, remaining + ?), updated_at = datetime('now') RETURNING remaining")
    .bind(guildId, userId, n, n)
    .first<{ remaining: number }>();
  return Number(row?.remaining ?? 0);
}

/** 消耗 1 次 猫娘翻译器（改写成功后调用） */
export async function consumeCatgirlUse(db: D1Database, guildId: string, userId: string): Promise<void> {
  await db.prepare("UPDATE catgirl_targets SET remaining = MAX(0, remaining - 1), updated_at = datetime('now') WHERE guild_id = ? AND user_id = ?").bind(guildId, userId).run().catch(() => null);
}

/** 后施法覆盖前者：清掉目标身上的 猫娘翻译器 剩余次数 */
export async function clearCatgirlUses(db: D1Database, guildId: string, userId: string): Promise<void> {
  await db.prepare("UPDATE catgirl_targets SET remaining = 0, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ?").bind(guildId, userId).run().catch(() => null);
}

/** 幻影坦克：一次使用让目标接下来的 5 条发言被伪装成“伪装对象”的名字+头像发布 */
export const PHANTOM_USES_PER_USE = 5;

export interface PhantomTargetRow {
  guild_id: string;
  user_id: string;
  remaining: number;
  disguise_user_id: string;
  disguise_name: string;
  disguise_avatar: string;
  updated_at: string;
}

export async function getPhantomTarget(db: D1Database, guildId: string, userId: string): Promise<PhantomTargetRow | null> {
  return db.prepare('SELECT guild_id, user_id, remaining, disguise_user_id, disguise_name, disguise_avatar, updated_at FROM phantom_targets WHERE guild_id = ? AND user_id = ?').bind(guildId, userId).first<PhantomTargetRow>();
}

/** 给某用户叠加 幻影坦克 次数（同时更新伪装对象的名字/头像），返回叠加后的剩余次数 */
export async function addPhantomUses(db: D1Database, guildId: string, userId: string, add: number, disguiseId: string, disguiseName: string, disguiseAvatar: string): Promise<number> {
  const n = Math.trunc(Number(add) || 0);
  const row = await db
    .prepare("INSERT INTO phantom_targets (guild_id, user_id, remaining, disguise_user_id, disguise_name, disguise_avatar, updated_at) VALUES (?, ?, MAX(0, ?), ?, ?, ?, datetime('now')) ON CONFLICT(guild_id, user_id) DO UPDATE SET remaining = MAX(0, remaining + ?), disguise_user_id = excluded.disguise_user_id, disguise_name = excluded.disguise_name, disguise_avatar = excluded.disguise_avatar, updated_at = datetime('now') RETURNING remaining")
    .bind(guildId, userId, n, disguiseId, disguiseName, disguiseAvatar, n)
    .first<{ remaining: number }>();
  return Number(row?.remaining ?? 0);
}

/** 消耗 1 次 幻影坦克（伪装消息发送成功并删除原消息后调用） */
export async function consumePhantomUse(db: D1Database, guildId: string, userId: string): Promise<void> {
  await db.prepare("UPDATE phantom_targets SET remaining = MAX(0, remaining - 1), updated_at = datetime('now') WHERE guild_id = ? AND user_id = ?").bind(guildId, userId).run().catch(() => null);
}

/** 后施法覆盖前者：清掉目标身上的 幻影坦克 剩余次数 */
export async function clearPhantomUses(db: D1Database, guildId: string, userId: string): Promise<void> {
  await db.prepare("UPDATE phantom_targets SET remaining = 0, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ?").bind(guildId, userId).run().catch(() => null);
}
