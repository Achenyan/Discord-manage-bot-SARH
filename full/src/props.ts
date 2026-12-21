/** 道具系统：道具定义 + 用户持有数量（道具不会过期） */
import { requireChange } from './settlement';
import {
COUNT_PROP_EFFECT_TABLES,
COUNT_PROP_EFFECT_TYPES,
ROTTEN_TOMATO_EFFECT_TYPES,
ROTTEN_TOMATO_EFFECT_LABELS,
type RottenTomatoEffectType,
} from './prop-effect-types';

export { ROTTEN_TOMATO_EFFECT_TYPES, ROTTEN_TOMATO_EFFECT_LABELS } from './prop-effect-types';
export type { RottenTomatoEffectType } from './prop-effect-types';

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

/** 各效果一次使用默认叠加的次数。 */
export const GPTIFY_USES_PER_USE = 5;
export const CLAUDE_USES_PER_USE = 5;
export const DEEPSEEK_USES_PER_USE = 5;
export const DOUBAO_USES_PER_USE = 5;
export const CATGIRL_USES_PER_USE = 5;
export const KOUQIU_USES_PER_USE = 1;
export const WINE_TRUNCATE_USES_PER_USE = 5;
export const TEXT_REVERSE_USES_PER_USE = 5;
export const HUOXINGWEN_USES_PER_USE = 5;
export const WUSU_STUTTER_USES_PER_USE = 5;
export const TAISA_TRANSLATOR_USES_PER_USE = 5;
export const PHANTOM_USES_PER_USE = 5;

interface CountEffectOps {
  get(db: D1Database, guildId: string, userId: string): Promise<number>;
  add(db: D1Database, guildId: string, userId: string, add: number): Promise<number>;
  consume(db: D1Database, guildId: string, userId: string): Promise<void>;
  clear(db: D1Database, guildId: string, userId: string): Promise<void>;
}

/** 普通次数效果统一工厂：表名只来自固定映射，不再为每种效果手写四份相同 SQL。错误直接抛出，不静默吞写失败。 */
function createCountEffectOps(table: string): CountEffectOps {
  return {
    async get(db, guildId, userId) {
      const row = await db.prepare(`SELECT remaining FROM ${table} WHERE guild_id = ? AND user_id = ?`).bind(guildId, userId).first<{ remaining: number }>();
      return Math.max(0, Number(row?.remaining ?? 0));
    },
    async add(db, guildId, userId, add) {
      const n = Math.trunc(Number(add) || 0);
      const row = await db
        .prepare(`INSERT INTO ${table} (guild_id, user_id, remaining, updated_at) VALUES (?, ?, MAX(0, ?), datetime('now')) ON CONFLICT(guild_id, user_id) DO UPDATE SET remaining = MAX(0, remaining + ?), updated_at = datetime('now') RETURNING remaining`)
        .bind(guildId, userId, n, n)
        .first<{ remaining: number }>();
      return Math.max(0, Number(row?.remaining ?? 0));
    },
    async consume(db, guildId, userId) {
      await db.prepare(`UPDATE ${table} SET remaining = MAX(0, remaining - 1), updated_at = datetime('now') WHERE guild_id = ? AND user_id = ?`).bind(guildId, userId).run();
    },
    async clear(db, guildId, userId) {
      await db.prepare(`UPDATE ${table} SET remaining = 0, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ?`).bind(guildId, userId).run();
    },
  };
}

const gptOps = createCountEffectOps(COUNT_PROP_EFFECT_TABLES.GPTIFY);
const claudeOps = createCountEffectOps(COUNT_PROP_EFFECT_TABLES.CLAUDE);
const deepseekOps = createCountEffectOps(COUNT_PROP_EFFECT_TABLES.DEEPSEEK);
const doubaoOps = createCountEffectOps(COUNT_PROP_EFFECT_TABLES.DOUBAO);
const catgirlOps = createCountEffectOps(COUNT_PROP_EFFECT_TABLES.CATGIRL);
const kouqiuOps = createCountEffectOps(COUNT_PROP_EFFECT_TABLES.KOUQIU);
const wineTruncateOps = createCountEffectOps(COUNT_PROP_EFFECT_TABLES.WINE_TRUNCATE);
const textReverseOps = createCountEffectOps(COUNT_PROP_EFFECT_TABLES.TEXT_REVERSE);
const huoxingwenOps = createCountEffectOps(COUNT_PROP_EFFECT_TABLES.HUOXINGWEN);
const wusuStutterOps = createCountEffectOps(COUNT_PROP_EFFECT_TABLES.WUSU_STUTTER);
const taisaTranslatorOps = createCountEffectOps(COUNT_PROP_EFFECT_TABLES.TAISA_TRANSLATOR);
const phantomOps = createCountEffectOps(COUNT_PROP_EFFECT_TABLES.PHANTOM);

export const getGptifyRemaining = gptOps.get;
export const addGptifyUses = gptOps.add;
export const consumeGptifyUse = gptOps.consume;
export const clearGptifyUses = gptOps.clear;

export const getClaudeRemaining = claudeOps.get;
export const addClaudeUses = claudeOps.add;
export const consumeClaudeUse = claudeOps.consume;
export const clearClaudeUses = claudeOps.clear;

export const getDeepseekRemaining = deepseekOps.get;
export const addDeepseekUses = deepseekOps.add;
export const consumeDeepseekUse = deepseekOps.consume;
export const clearDeepseekUses = deepseekOps.clear;

export const getDoubaoRemaining = doubaoOps.get;
export const addDoubaoUses = doubaoOps.add;
export const consumeDoubaoUse = doubaoOps.consume;
export const clearDoubaoUses = doubaoOps.clear;

export const getCatgirlRemaining = catgirlOps.get;
export const addCatgirlUses = catgirlOps.add;
export const consumeCatgirlUse = catgirlOps.consume;
export const clearCatgirlUses = catgirlOps.clear;

export const getKouqiuRemaining = kouqiuOps.get;
export const addKouqiuUses = kouqiuOps.add;
export const consumeKouqiuUse = kouqiuOps.consume;
export const clearKouqiuUses = kouqiuOps.clear;

export const getWineTruncateRemaining = wineTruncateOps.get;
export const addWineTruncateUses = wineTruncateOps.add;
export const consumeWineTruncateUse = wineTruncateOps.consume;
export const clearWineTruncateUses = wineTruncateOps.clear;

export const getTextReverseRemaining = textReverseOps.get;
export const addTextReverseUses = textReverseOps.add;
export const consumeTextReverseUse = textReverseOps.consume;
export const clearTextReverseUses = textReverseOps.clear;

export const getHuoxingwenRemaining = huoxingwenOps.get;
export const addHuoxingwenUses = huoxingwenOps.add;
export const consumeHuoxingwenUse = huoxingwenOps.consume;
export const clearHuoxingwenUses = huoxingwenOps.clear;

export const getWusuStutterRemaining = wusuStutterOps.get;
export const addWusuStutterUses = wusuStutterOps.add;
export const consumeWusuStutterUse = wusuStutterOps.consume;
export const clearWusuStutterUses = wusuStutterOps.clear;

export const getTaisaTranslatorRemaining = taisaTranslatorOps.get;
export const addTaisaTranslatorUses = taisaTranslatorOps.add;
export const consumeTaisaTranslatorUse = taisaTranslatorOps.consume;
export const clearTaisaTranslatorUses = taisaTranslatorOps.clear;

export const consumePhantomUse = phantomOps.consume;
export const clearPhantomUses = phantomOps.clear;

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

/** 幻影坦克除次数外还要保存伪装对象资料，因此保留单独的叠加函数。 */
export async function addPhantomUses(db: D1Database, guildId: string, userId: string, add: number, disguiseId: string, disguiseName: string, disguiseAvatar: string): Promise<number> {
  const n = Math.trunc(Number(add) || 0);
  const row = await db
    .prepare("INSERT INTO phantom_targets (guild_id, user_id, remaining, disguise_user_id, disguise_name, disguise_avatar, updated_at) VALUES (?, ?, MAX(0, ?), ?, ?, ?, datetime('now')) ON CONFLICT(guild_id, user_id) DO UPDATE SET remaining = MAX(0, remaining + ?), disguise_user_id = excluded.disguise_user_id, disguise_name = excluded.disguise_name, disguise_avatar = excluded.disguise_avatar, updated_at = datetime('now') RETURNING remaining")
    .bind(guildId, userId, n, disguiseId, disguiseName, disguiseAvatar, n)
    .first<{ remaining: number }>();
  return Math.max(0, Number(row?.remaining ?? 0));
}

/** 清空目标身上所有次数型道具效果（烂番茄生效前在同一个 batch 里清空，确保随机到的效果唯一生效）。 */
export async function clearAllCountPropEffects(db: D1Database, guildId: string, userId: string): Promise<void> {
  await db.batch(
    Object.values(COUNT_PROP_EFFECT_TABLES).map((table) =>
      db.prepare(`UPDATE ${table} SET remaining = 0, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ?`).bind(guildId, userId),
    ),
  );
}

/**
 * 清除目标身上由“烂番茄”赋予的效果，并删除溯源记录。
 * 使用单次 D1 batch 原子完成：只清溯源指向的那一种次数效果，不误清其他效果；数据库错误不再被吞掉。
 */
export async function clearRottenTomatoEffect(db: D1Database, guildId: string, userId: string): Promise<void> {
  const statements = COUNT_PROP_EFFECT_TYPES.map((effectType) => {
    const table = COUNT_PROP_EFFECT_TABLES[effectType];
    return db
      .prepare(`UPDATE ${table} SET remaining = 0, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND EXISTS (SELECT 1 FROM rotten_tomato_targets WHERE guild_id = ? AND user_id = ? AND effect_type = ?)`)
      .bind(guildId, userId, guildId, userId, effectType);
  });
  statements.push(db.prepare('DELETE FROM rotten_tomato_targets WHERE guild_id = ? AND user_id = ?').bind(guildId, userId));
  await db.batch(statements);
}

interface PropSource { owner:string; propId:number }
function consumeSource(db:D1Database, guildId:string, source:PropSource) {
  return [
    db.prepare(`UPDATE prop_inventory SET quantity=quantity-1,updated_at=datetime('now')
      WHERE guild_id=? AND user_id=? AND prop_id=? AND quantity>=1`).bind(guildId,source.owner,source.propId),
    requireChange(db),
  ];
}

export async function grantExclusiveCountEffect(db:D1Database,guildId:string,userId:string,
  type:typeof COUNT_PROP_EFFECT_TYPES[number], uses:number, source?:PropSource, disguise?:[string,string,string], resetToUses = false) {
  const table = COUNT_PROP_EFFECT_TABLES[type];
  const fields = disguise ? ',disguise_user_id,disguise_name,disguise_avatar' : '';
  const values = disguise ? ',?,?,?' : '';
  const update = disguise ? ',disguise_user_id=excluded.disguise_user_id,disguise_name=excluded.disguise_name,disguise_avatar=excluded.disguise_avatar' : '';
  const statements = source ? consumeSource(db,guildId,source) : [];
  for (const other of COUNT_PROP_EFFECT_TYPES) {
    if (other!==type) statements.push(db.prepare(`UPDATE ${COUNT_PROP_EFFECT_TABLES[other]} SET remaining=0,updated_at=datetime('now')
      WHERE guild_id=? AND user_id=? AND remaining>0`).bind(guildId,userId));
  }
  const conflictUpdate = resetToUses
    ? `remaining=excluded.remaining, updated_at=datetime('now')${update}`
    : `remaining=excluded.remaining+CASE WHEN EXISTS
        (SELECT 1 FROM rotten_tomato_targets WHERE guild_id=? AND user_id=? AND effect_type=?) THEN 0 ELSE remaining END,
        updated_at=datetime('now')${update}`;
  const upsertBinds = resetToUses
    ? [guildId,userId,uses,...(disguise ?? [])]
    : [guildId,userId,uses,...(disguise ?? []),guildId,userId,type];
  statements.push(
    db.prepare(`INSERT INTO ${table} (guild_id,user_id,remaining,updated_at${fields}) VALUES (?,?,?,datetime('now')${values})
      ON CONFLICT(guild_id,user_id) DO UPDATE SET ${conflictUpdate}`).bind(...upsertBinds),
    db.prepare('DELETE FROM rotten_tomato_targets WHERE guild_id=? AND user_id=?').bind(guildId,userId),
    db.prepare(`SELECT remaining FROM ${table} WHERE guild_id=? AND user_id=?`).bind(guildId,userId),
  );
  const rows = await db.batch(statements);
  return Number((rows.at(-1)?.results[0] as {remaining:number}).remaining);
}

/**
 * 随机次数道具（烂番茄 1 次 / 不可描述的食物 2 次）：
 * 在同一个 D1 batch 中清空目标原有次数效果、赋予随机效果 N 次并更新溯源。
 * 单次原子写入保证目标不会同时出现两个效果；并发使用时后完成的 batch 完整覆盖前一次。
 */
export async function grantRandomCountPropEffect(
  db: D1Database,
  guildId: string,
  userId: string,
  uses: number = 1,
  rng: () => number = Math.random,
  source?: PropSource,
): Promise<{ effectType: RottenTomatoEffectType; label: string; remaining: number }> {
  const raw = Number(rng());
  const roll = Number.isFinite(raw) ? Math.min(0.999999, Math.max(0, raw)) : 0;
  const effectType = ROTTEN_TOMATO_EFFECT_TYPES[Math.floor(roll * ROTTEN_TOMATO_EFFECT_TYPES.length)];

  const remaining = Math.max(1, Math.trunc(Number(uses) || 1));
  const statements = COUNT_PROP_EFFECT_TYPES.map((type) =>
    db
      .prepare(`INSERT INTO ${COUNT_PROP_EFFECT_TABLES[type]} (guild_id, user_id, remaining, updated_at) VALUES (?, ?, ?, datetime('now')) ON CONFLICT(guild_id, user_id) DO UPDATE SET remaining = excluded.remaining, updated_at = datetime('now')`)
      .bind(guildId, userId, type === effectType ? remaining : 0),
  );
  statements.push(
    db
      .prepare("INSERT INTO rotten_tomato_targets (guild_id, user_id, effect_type, updated_at) VALUES (?, ?, ?, datetime('now')) ON CONFLICT(guild_id, user_id) DO UPDATE SET effect_type = excluded.effect_type, updated_at = datetime('now')")
      .bind(guildId, userId, effectType),
  );
  await db.batch([...(source ? consumeSource(db,guildId,source) : []), ...statements]);
  return { effectType, label: ROTTEN_TOMATO_EFFECT_LABELS[effectType], remaining };
}

export async function grantRottenTomatoRandomEffect(
  db: D1Database,
  guildId: string,
  userId: string,
  rng: () => number = Math.random,
): Promise<{ effectType: RottenTomatoEffectType; label: string; remaining: number }> {
  return grantRandomCountPropEffect(db, guildId, userId, 1, rng);
}

/** 冰西瓜：读取该目标独立的冰西瓜禁言到期时间（毫秒时间戳，0=无记录/已结束）。读取失败直接抛出。 */
export async function getIceWatermelonExpiry(db: D1Database, guildId: string, userId: string): Promise<number> {
  const row = await db
    .prepare('SELECT expires_at FROM ice_watermelon_targets WHERE guild_id = ? AND user_id = ?')
    .bind(guildId, userId)
    .first<{ expires_at?: number }>();
  return Math.max(0, Math.trunc(Number(row?.expires_at) || 0));
}

export async function setIceWatermelonExpiry(db: D1Database, guildId: string, userId: string, expiresAt: number): Promise<void> {
  await db
    .prepare("INSERT INTO ice_watermelon_targets (guild_id, user_id, expires_at, updated_at) VALUES (?, ?, ?, datetime('now')) ON CONFLICT(guild_id, user_id) DO UPDATE SET expires_at = excluded.expires_at, updated_at = datetime('now')")
    .bind(guildId, userId, Math.max(0, Math.trunc(Number(expiresAt) || 0)))
    .run();
}

/**
 * 原子累计一次冰西瓜禁言：expires_at = MIN(now+60s, MAX(now, old)+5s)。
 * 单条 upsert 由 SQLite 串行执行，并发使用不会丢失叠加；返回累计后的到期时间。
 */
export async function addIceWatermelonUse(db: D1Database, guildId: string, userId: string, nowMs: number = Date.now()): Promise<number> {
  const now = Math.trunc(Number(nowMs) || 0);
  const row = await db
    .prepare(
      "INSERT INTO ice_watermelon_targets (guild_id, user_id, expires_at, updated_at) VALUES (?, ?, ?, datetime('now')) " +
        "ON CONFLICT(guild_id, user_id) DO UPDATE SET expires_at = MIN(?, MAX(?, ice_watermelon_targets.expires_at) + 5000), updated_at = datetime('now') RETURNING expires_at",
    )
    .bind(guildId, userId, now + 5000, now + 60000, now)
    .first<{ expires_at?: number }>();
  return Math.max(0, Math.trunc(Number(row?.expires_at) || 0));
}
