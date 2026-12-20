/** D1 数据访问层 */
import type { AuditEntry, EffStatus, Moderator, Punishment, PunishmentItem } from './types';
import type { Env } from './types';

/** 审核域数据库：未绑定 AUX_DB 的旧部署回退核心库；余额/道具始终使用 env.DB。 */
export function modDb(env: Env): D1Database {
  return env.AUX_DB || env.DB;
}

const SECONDS: Record<string, number> = { MINUTE: 60, HOUR: 3600, DAY: 86400 };

/** 当前 UTC 时间（与 D1 datetime('now') 同格式） */
export function utcNow(): string {
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

/**
 * 截断字符串，使 LIKE 模式 (%...%) 的 UTF-8 字节数不超过 48（D1 限制 LIKE 模式 ≤50 字节）。
 * 中文按 3 字节计，避免长搜索词导致查询报错。
 */
function clampForLike(q: string): string {
  let out = '';
  let bytes = 0;
  for (const ch of q) {
    const cp = ch.codePointAt(0) ?? 0;
    const b = cp > 0xffff ? 4 : cp > 0x7ff ? 3 : cp > 0x7f ? 2 : 1;
    if (bytes + b > 48) break;
    out += ch;
    bytes += b;
  }
  return out;
}

/** 计算记录到期时间：取所有处罚项时长的最大值；存在 PERMANENT 或全部无时长 → 永不到期 */
export function calcExpiresAt(createdAt: string, items: PunishmentItem[]): string | null {
  if (items.some((i) => i.unit === 'PERMANENT')) return null;
  let maxSec = 0;
  for (const i of items) {
    if (i.unit && i.duration) {
      maxSec = Math.max(maxSec, i.duration * (SECONDS[i.unit] ?? 0));
    }
  }
  if (!maxSec) return null;
  const d = new Date(createdAt.replace(' ', 'T') + 'Z');
  d.setSeconds(d.getSeconds() + maxSec);
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

/**
 * 展示状态：
 * - ACTIVE 生效中
 * - 到期后 → AUTO_ENDED（自动结束，无需管理员确认；适用于所有限时处罚）
 * - ENDED / REVOKED 为库中已持久化状态
 */
export function effStatus(p: { status: string; expires_at: string | null }): EffStatus {
  if (p.status !== 'ACTIVE') return p.status as EffStatus;
  if (p.expires_at && p.expires_at <= utcNow()) return 'AUTO_ENDED';
  return 'ACTIVE';
}

// ---------- 管理员 ----------

export async function getModerator(db: D1Database, discordId: string): Promise<Moderator | null> {
  return db
    .prepare('SELECT * FROM moderators WHERE discord_id = ?')
    .bind(discordId)
    .first<Moderator>();
}

export async function countModerators(db: D1Database): Promise<number> {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM moderators').first<{ n: number }>();
  return row?.n ?? 0;
}

export async function listModerators(db: D1Database): Promise<Moderator[]> {
  return db
    .prepare('SELECT * FROM moderators ORDER BY created_at ASC')
    .all<Moderator>()
    .then((r) => r.results ?? []);
}

export async function addModerator(
  db: D1Database,
  m: { discord_id: string; username: string; role: string }
): Promise<void> {
  await db
    .prepare('INSERT INTO moderators (discord_id, username, role) VALUES (?, ?, ?)')
    .bind(m.discord_id, m.username, m.role)
    .run();
}

export async function removeModerator(db: D1Database, discordId: string): Promise<void> {
  await db.prepare('DELETE FROM moderators WHERE discord_id = ?').bind(discordId).run();
}

// ---------- 用户档案 ----------

export async function upsertUser(
  db: D1Database,
  u: { discord_id: string; username: string; global_name?: string | null; avatar_hash?: string | null }
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO users (discord_id, username, global_name, avatar_hash)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(discord_id) DO UPDATE SET
         username = excluded.username,
         global_name = COALESCE(excluded.global_name, users.global_name),
         avatar_hash = COALESCE(excluded.avatar_hash, users.avatar_hash),
         last_seen_at = datetime('now')`
    )
    .bind(u.discord_id, u.username, u.global_name ?? null, u.avatar_hash ?? null)
    .run();
}

// ---------- 处罚项 ----------

/** 给一组处罚记录批量附加处罚项（一次查询） */
async function attachItems(db: D1Database, punishments: Punishment[]): Promise<void> {
  if (punishments.length === 0) return;
  const byPunishment = new Map<number, PunishmentItem[]>();
  const ids = punishments.map((p) => p.id);
  // 分块查询，避免 SQLite 参数上限
  for (let i = 0; i < ids.length; i += 90) {
    const chunk = ids.slice(i, i + 90);
    const placeholders = chunk.map(() => '?').join(',');
    const rows = await db
      .prepare(`SELECT * FROM punishment_items WHERE punishment_id IN (${placeholders}) ORDER BY id ASC`)
      .bind(...chunk)
      .all<PunishmentItem>();
    for (const r of rows.results ?? []) {
      const list = byPunishment.get(r.punishment_id!) ?? [];
      list.push(r);
      byPunishment.set(r.punishment_id!, list);
    }
  }
  for (const p of punishments) {
    p.items = byPunishment.get(p.id) ?? [];
  }
}

async function getItems(db: D1Database, punishmentId: number): Promise<PunishmentItem[]> {
  return db
    .prepare('SELECT * FROM punishment_items WHERE punishment_id = ? ORDER BY id ASC')
    .bind(punishmentId)
    .all<PunishmentItem>()
    .then((r) => r.results ?? []);
}

// ---------- 处罚记录 ----------

export interface NewPunishment {
  user_id: string;
  user_name: string;
  reason: string;
  moderator_id: string;
  moderator_name: string;
  evidence_url?: string | null;
  items: PunishmentItem[];
}

export async function insertPunishment(db: D1Database, p: NewPunishment, coreDb?: D1Database): Promise<Punishment> {
  const createdAt = utcNow();
  const expiresAt = calcExpiresAt(createdAt, p.items);
  const res = await db
    .prepare(
      `INSERT INTO punishments (user_id, user_name, reason, moderator_id, moderator_name, created_at, expires_at, evidence_url)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(p.user_id, p.user_name, p.reason, p.moderator_id, p.moderator_name, createdAt, expiresAt, p.evidence_url ?? null)
    .run();
  const id = Number(res.meta.last_row_id);
  if (p.items.length > 0) {
    try {
      await db.batch(
        p.items.map((item) =>
          db
            .prepare(
              'INSERT INTO punishment_items (punishment_id, type, label, duration, unit, role_id, grant_role_id, restore_roles, added_role) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
            )
            .bind(id, item.type, item.label ?? null, item.duration, item.unit, item.role_id ?? null, item.grant_role_id ?? null, item.restore_roles ?? null, item.added_role ?? null)
        )
      );
    } catch (e) {
      // 明细写入失败：回滚父记录，避免留下无明细的 ACTIVE 记录
      await db.prepare('DELETE FROM punishments WHERE id = ?').bind(id).run().catch(() => {});
      throw e;
    }
  }
  const created = await getPunishment(db, id, coreDb);
  return created!;
}

/**
 * 审核库（AUX_DB）与核心库（DB）分离时，users 表只在核心库。
 * 审核库查询不得 JOIN users；由调用方传入 coreDb 批量补充头像，未传时头像保持空值。
 */
export async function attachPunishmentAvatars(coreDb: D1Database, punishments: Punishment[]): Promise<void> {
  if (punishments.length === 0) return;
  const ids = [...new Set(punishments.map((p) => String(p.user_id || '')).filter(Boolean))];
  const avatars = new Map<string, string | null>();
  for (let i = 0; i < ids.length; i += 80) {
    const chunk = ids.slice(i, i + 80);
    const rows = await coreDb
      .prepare(`SELECT discord_id, avatar_hash FROM users WHERE discord_id IN (${chunk.map(() => '?').join(',')})`)
      .bind(...chunk)
      .all<{ discord_id: string; avatar_hash: string | null }>();
    for (const row of rows.results ?? []) avatars.set(String(row.discord_id), row.avatar_hash ?? null);
  }
  for (const p of punishments) p.avatar_hash = avatars.get(String(p.user_id)) ?? null;
}

export async function getPunishment(db: D1Database, id: number, coreDb?: D1Database): Promise<Punishment | null> {
  const p = await db
    .prepare(
      'SELECT p.* FROM punishments p WHERE p.id = ?'
    )
    .bind(id)
    .first<Punishment>();
  if (!p) return null;
  p.items = await getItems(db, id);
  p.eff_status = effStatus(p);
  if (coreDb) await attachPunishmentAvatars(coreDb, [p]);
  return p;
}

export interface PunishmentFilter {
  type?: string;
  status?: string; // ACTIVE / EXPIRED / AUTO_ENDED / ENDED / REVOKED
  q?: string;
  moderatorId?: string;
  /** 公示栏用：排除「已自动结束的过期警告」 */
  excludeAutoWarn?: boolean;
  page: number;
  pageSize: number;
}

/**
 * 列表查询。
 * 排序优先级：生效中(0) → 已到期待确认(1) → 已结束(2) → 已撤销(3)，每档内按时间倒序
 */
export async function listPunishments(
  db: D1Database,
  f: PunishmentFilter,
  coreDb?: D1Database
): Promise<{ items: Punishment[]; total: number }> {
  const where: string[] = [];
  const args: unknown[] = [];
  // 判定「全部处罚项均为 WARN」（警告类，到期可自动结束）
  const allWarnSql = `(EXISTS (SELECT 1 FROM punishment_items iw WHERE iw.punishment_id = p.id AND iw.type = 'WARN') AND NOT EXISTS (SELECT 1 FROM punishment_items io WHERE io.punishment_id = p.id AND io.type <> 'WARN'))`;
  if (f.type) {
    where.push('EXISTS (SELECT 1 FROM punishment_items i WHERE i.punishment_id = p.id AND i.type = ?)');
    args.push(f.type);
  }
  if (f.status) {
    if (f.status === 'AUTO_ENDED' || f.status === 'EXPIRED') {
      where.push(`p.status = 'ACTIVE' AND p.expires_at IS NOT NULL AND p.expires_at <= datetime('now')`);
    } else if (f.status === 'ACTIVE') {
      where.push(`p.status = 'ACTIVE' AND (p.expires_at IS NULL OR p.expires_at > datetime('now'))`);
    } else {
      where.push('p.status = ?');
      args.push(f.status);
    }
  }
  if (f.excludeAutoWarn) {
    // 公示栏：隐藏「已自动结束的过期警告」
    where.push(`NOT (p.status = 'ACTIVE' AND p.expires_at IS NOT NULL AND p.expires_at <= datetime('now') AND ${allWarnSql})`);
  }
  if (f.moderatorId) {
    where.push('p.moderator_id = ?');
    args.push(f.moderatorId);
  }
  if (f.q) {
    const lq = `%${clampForLike(f.q)}%`;
    where.push('(p.user_name LIKE ? OR p.user_id LIKE ?)');
    args.push(lq, lq);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const offset = (f.page - 1) * f.pageSize;

  const [list, total] = await Promise.all([
    db
      .prepare(
        `SELECT p.*
         FROM punishments p
         ${whereSql}
         ORDER BY
           CASE
             WHEN p.status = 'ACTIVE' AND (p.expires_at IS NULL OR p.expires_at > datetime('now')) THEN 0
             WHEN p.status = 'ENDED' THEN 2
             WHEN p.status = 'ACTIVE' AND p.expires_at IS NOT NULL AND p.expires_at <= datetime('now') THEN 2
             ELSE 3
           END ASC,
           p.created_at DESC, p.id DESC
         LIMIT ? OFFSET ?`
      )
      .bind(...args, f.pageSize, offset)
      .all<Punishment>(),
    db.prepare(`SELECT COUNT(*) AS n FROM punishments p ${whereSql}`).bind(...args).first<{ n: number }>(),
  ]);
  const items = list.results ?? [];
  await attachItems(db, items);
  for (const p of items) p.eff_status = effStatus(p);
  if (coreDb) await attachPunishmentAvatars(coreDb, items);
  return { items, total: total?.n ?? 0 };
}

/** 确认处罚结束（任意管理员）：ACTIVE（含已到期）→ ENDED */
export async function endPunishment(
  db: D1Database,
  id: number,
  by: { moderator_id: string; moderator_name: string },
  coreDb?: D1Database
): Promise<Punishment | null> {
  const p = await getPunishment(db, id, coreDb);
  if (!p || p.status !== 'ACTIVE') return null;
  const res = await db
    .prepare(
      `UPDATE punishments SET status = 'ENDED', ended_by = ?, ended_by_name = ?, ended_at = datetime('now')
       WHERE id = ? AND status = 'ACTIVE'`
    )
    .bind(by.moderator_id, by.moderator_name, id)
    .run();
  if ((res.meta.changes ?? 0) === 0) return null;
  return getPunishment(db, id, coreDb);
}

export async function revokePunishment(
  db: D1Database,
  id: number,
  by: { moderator_id: string; moderator_name: string; reason: string },
  coreDb?: D1Database
): Promise<Punishment | null> {
  const p = await getPunishment(db, id, coreDb);
  if (!p || p.status !== 'ACTIVE') return null;
  const res = await db
    .prepare(
      `UPDATE punishments SET status = 'REVOKED', revoked_by = ?, revoked_by_name = ?, revoked_at = datetime('now'), revoked_reason = ?
       WHERE id = ? AND status = 'ACTIVE'`
    )
    .bind(by.moderator_id, by.moderator_name, by.reason, id)
    .run();
  if ((res.meta.changes ?? 0) === 0) return null;
  return getPunishment(db, id, coreDb);
}

export async function deletePunishment(db: D1Database, id: number): Promise<boolean> {
  // 级联清理：申诉投票、申诉、明细
  await db.prepare('DELETE FROM appeal_votes WHERE appeal_id IN (SELECT id FROM appeals WHERE punishment_id = ?)').bind(id).run();
  await db.prepare('DELETE FROM appeals WHERE punishment_id = ?').bind(id).run();
  await db.prepare('DELETE FROM punishment_items WHERE punishment_id = ?').bind(id).run();
  const res = await db.prepare('DELETE FROM punishments WHERE id = ?').bind(id).run();
  return res.meta.changes > 0;
}

// ---------- 用户搜索与档案 ----------

export interface UserSummary {
  discord_id: string;
  user_name: string;
  avatar_hash: string | null;
  punishment_count: number;
  active_count: number;
  last_seen_at: string | null;
}

/** 搜索：出现过处罚记录的用户（按用户名/ID 模糊匹配） */
export async function searchUsers(db: D1Database, q: string, page: number, pageSize: number) {
  const like = `%${clampForLike(q)}%`;
  const offset = (page - 1) * pageSize;
  const [list, total] = await Promise.all([
    db
      .prepare(
        `SELECT p.user_id AS discord_id,
                (SELECT p2.user_name FROM punishments p2 WHERE p2.user_id = p.user_id ORDER BY p2.created_at DESC, p2.id DESC LIMIT 1) AS user_name,
                MAX(p.created_at) AS last_seen_at,
                COUNT(*) AS punishment_count,
                SUM(CASE WHEN p.status='ACTIVE' AND (p.expires_at IS NULL OR p.expires_at > datetime('now')) THEN 1 ELSE 0 END) AS active_count,
                u.avatar_hash
         FROM punishments p
         LEFT JOIN users u ON u.discord_id = p.user_id
         WHERE p.user_name LIKE ? OR p.user_id LIKE ?
         GROUP BY p.user_id, u.avatar_hash
         ORDER BY last_seen_at DESC
         LIMIT ? OFFSET ?`
      )
      .bind(like, like, pageSize, offset)
      .all<UserSummary>(),
    db
      .prepare(
        `SELECT COUNT(DISTINCT p.user_id) AS n
         FROM punishments p
         WHERE p.user_name LIKE ? OR p.user_id LIKE ?`
      )
      .bind(like, like)
      .first<{ n: number }>(),
  ]);
  return { items: list.results ?? [], total: total?.n ?? 0 };
}

/** 综合档案：用户信息 + 全部处罚 */
export async function getUserProfile(db: D1Database, discordId: string) {
  const user = await db
    .prepare('SELECT * FROM users WHERE discord_id = ?')
    .bind(discordId)
    .first();
  const punishments = (
    await db
      .prepare(
        `SELECT p.*, u.avatar_hash
         FROM punishments p
         LEFT JOIN users u ON u.discord_id = p.user_id
         WHERE p.user_id = ?
         ORDER BY
           CASE
             WHEN p.status = 'ACTIVE' AND (p.expires_at IS NULL OR p.expires_at > datetime('now')) THEN 0
             WHEN p.status = 'ACTIVE' AND p.expires_at IS NOT NULL AND p.expires_at <= datetime('now') THEN 1
             WHEN p.status = 'ENDED' THEN 2
             ELSE 3
           END ASC,
           p.created_at DESC, p.id DESC
         LIMIT 500`
      )
      .bind(discordId)
      .all<Punishment>()
  ).results ?? [];
  await attachItems(db, punishments);
  for (const p of punishments) p.eff_status = effStatus(p);
  const base = await db
    .prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN p.status='ACTIVE' AND (p.expires_at IS NULL OR p.expires_at > datetime('now')) THEN 1 ELSE 0 END) AS active
       FROM punishments p WHERE p.user_id = ?`
    )
    .bind(discordId)
    .first<{ total: number; active: number }>();
  const typeRows = await db
    .prepare(
      `SELECT i.type AS type, COUNT(*) AS n
       FROM punishment_items i
       JOIN punishments p ON p.id = i.punishment_id
       WHERE p.user_id = ?
       GROUP BY i.type`
    )
    .bind(discordId)
    .all<{ type: string; n: number }>();
  const byType: Record<string, number> = { KICK: 0, WARN: 0, MUTE: 0, UNROLE: 0, CUSTOM: 0 };
  for (const r of typeRows.results ?? []) byType[r.type] = r.n;
  const stats = {
    total: base?.total ?? 0,
    active: base?.active ?? 0,
    kick: byType.KICK,
    warn: byType.WARN,
    mute: byType.MUTE,
    unrole: byType.UNROLE,
    custom: byType.CUSTOM,
  };
  return { user, punishments, stats };
}

// ---------- 审计日志 ----------

export async function addAudit(
  db: D1Database,
  e: { actor_id: string; actor_name: string; action: string; detail: string }
): Promise<void> {
  await db
    .prepare('INSERT INTO audit_log (actor_id, actor_name, action, detail) VALUES (?, ?, ?, ?)')
    .bind(e.actor_id, e.actor_name, e.action, e.detail)
    .run();
}

export async function listAudit(
  db: D1Database,
  page: number,
  pageSize: number
): Promise<{ items: AuditEntry[]; total: number }> {
  const offset = (page - 1) * pageSize;
  const [list, total] = await Promise.all([
    db
      .prepare('SELECT * FROM audit_log ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?')
      .bind(pageSize, offset)
      .all<AuditEntry>(),
    db.prepare('SELECT COUNT(*) AS n FROM audit_log').first<{ n: number }>(),
  ]);
  return { items: list.results ?? [], total: total?.n ?? 0 };
}

// ---------- Bot 身份组配置 ----------

export interface BotConfig {
  /** 「管理」身份组 ID：拥有者可执行 /处罚 */
  admin_role_id: string;
  /** 「版主」身份组 ID：拥有者可执行 /处罚 */
  mod_role_id: string;
  /** 「要移除的身份组」ID（第 1 个）：拔除身份组处罚默认移除 */
  unrole_role_id: string;
  /** 「要移除的身份组」ID（第 2 个）：拔除身份组处罚默认移除 */
  unrole_role_id2: string;
  /** 「违例者」身份组 ID：拔除身份组处罚自动添加 */
  violator_role_id: string;
  /** 申诉频道 ID：仅在此频道可发起 /申诉 */
  appeal_channel_id: string;
  /** 申诉资格身份组 ID：处罚(警告/拔除身份组)时自动授予，申诉后/处罚失效时移除 */
  appeal_role_id: string;
  /** 留档频道 ID：处罚公示消息统一发送到此频道（不填则发到指令所在频道） */
  archive_channel_id: string;
  /** 答疑区版主身份组 ID：可用 /处罚，但仅限 禁言 / 拔除身份组 / 警告 */
  qa_role_id: string;
  /** 「关闭股市」身份组 ID：/关闭股市 成功后直发（配合 Discord 整合里限制该身份组不能用指令） */
  stock_close_role_id: string;
  /** 建仓/结算限速带：时段（分钟，1-1440） */
  stock_trade_rate_window: string;
  /** 建仓/结算限速带：时段内最多次数（0 = 关闭限速） */
  stock_trade_rate_limit: string;
  /** 屎盆子道具的「指定头衔」身份组 ID（生效期间不可脱下，10 分钟自动移除） */
  bad_title_role_id: string;
  /** 牛奶碗道具的「指定头衔」身份组 ID（同屎盆子机制，另一套头衔） */
  milk_title_role_id: string;
}

const BOT_CONFIG_KEYS: (keyof BotConfig)[] = ['admin_role_id', 'mod_role_id', 'unrole_role_id', 'unrole_role_id2', 'violator_role_id', 'appeal_channel_id', 'appeal_role_id', 'archive_channel_id', 'qa_role_id', 'stock_close_role_id', 'stock_trade_rate_window', 'stock_trade_rate_limit', 'bad_title_role_id', 'milk_title_role_id'];

export async function getBotConfig(db: D1Database): Promise<BotConfig> {
  const rows = await db.prepare('SELECT key, value FROM bot_config').all<{ key: string; value: string }>();
  const map: Record<string, string> = {};
  for (const r of rows.results ?? []) map[r.key] = r.value;
  return {
    admin_role_id: map.admin_role_id ?? '',
    mod_role_id: map.mod_role_id ?? '',
    unrole_role_id: map.unrole_role_id ?? '',
    unrole_role_id2: map.unrole_role_id2 ?? '',
    violator_role_id: map.violator_role_id ?? '',
    appeal_channel_id: map.appeal_channel_id ?? '',
    appeal_role_id: map.appeal_role_id ?? '',
    archive_channel_id: map.archive_channel_id ?? '',
    qa_role_id: map.qa_role_id ?? '',
    stock_close_role_id: map.stock_close_role_id ?? '',
    stock_trade_rate_window: map.stock_trade_rate_window || '10',
    stock_trade_rate_limit: map.stock_trade_rate_limit || '6',
    bad_title_role_id: map.bad_title_role_id ?? '',
    milk_title_role_id: map.milk_title_role_id ?? '',
  };
}

export async function setBotConfig(db: D1Database, cfg: Partial<BotConfig>): Promise<void> {
  const stmts = BOT_CONFIG_KEYS.filter((k) => cfg[k] !== undefined).map((k) =>
    db
      .prepare(
        `INSERT INTO bot_config (key, value, updated_at) VALUES (?, ?, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
      )
      .bind(k, cfg[k] ?? '')
  );
  if (stmts.length > 0) await db.batch(stmts);
}

// ---------- 拔除身份组恢复 ----------

export interface DueRestore {
  item_id: number;
  punishment_id: number;
  user_id: string;
  restore_roles: string | null;
  added_role: string | null;
}

/** 待恢复：已到期（ACTIVE），或已结束/已撤销，且尚未恢复的 UNROLE 明细 */
export async function listDueUnroleRestores(db: D1Database): Promise<DueRestore[]> {
  const rows = await db
    .prepare(
      `SELECT i.id AS item_id, i.punishment_id, p.user_id, i.restore_roles, i.added_role
       FROM punishment_items i
       JOIN punishments p ON p.id = i.punishment_id
       WHERE i.type = 'UNROLE' AND i.restored_at IS NULL
         AND ( p.status IN ('ENDED', 'REVOKED')
               OR (p.status = 'ACTIVE' AND p.expires_at IS NOT NULL AND p.expires_at <= datetime('now')) )`
    )
    .all<DueRestore>();
  return rows.results ?? [];
}

export async function markItemRestored(db: D1Database, itemId: number): Promise<void> {
  await db.prepare("UPDATE punishment_items SET restored_at = datetime('now') WHERE id = ?").bind(itemId).run();
}

/** 记录拔除身份组实际移除/添加结果，供后续恢复 */
export async function recordUnroleRestorePlan(
  db: D1Database,
  punishmentId: number,
  removedRoles: string[],
  addedRole: string | null
): Promise<void> {
  await db
    .prepare("UPDATE punishment_items SET restore_roles = ?, added_role = ? WHERE punishment_id = ? AND type = 'UNROLE'")
    .bind(removedRoles.join(',') || null, addedRole || null, punishmentId)
    .run();
}

// ---------- 处罚申诉 ----------

export interface Appeal {
  id: number;
  punishment_id: number;
  guild_id: string | null;
  channel_id: string;
  message_id: string | null;
  appellant_id: string;
  appellant_name: string;
  reason: string;
  evidence_url: string | null;
  evidence_urls: string | null;
  status: string;
  result: string | null;
  votes_release: number;
  votes_aggravate: number;
  created_at: string;
  closes_at: string;
  closed_at: string | null;
}

export interface AppealablePunishment {
  id: number;
  user_id: string;
  user_name: string;
  reason: string;
  created_at: string;
  types: string;
}

/** 某用户可申诉的处罚（ACTIVE 且含 警告/拔除身份组 项） */
export async function listAppealablePunishments(db: D1Database, userId: string): Promise<AppealablePunishment[]> {
  const rows = await db
    .prepare(
      `SELECT p.id, p.user_id, p.user_name, p.reason, p.created_at, GROUP_CONCAT(i.type) AS types
       FROM punishments p
       JOIN punishment_items i ON i.punishment_id = p.id
       WHERE p.user_id = ? AND p.status = 'ACTIVE'
         AND (p.expires_at IS NULL OR p.expires_at > datetime('now'))
       GROUP BY p.id
       HAVING SUM(CASE WHEN i.type IN ('WARN','UNROLE') THEN 1 ELSE 0 END) > 0
       ORDER BY p.created_at DESC
       LIMIT 25`
    )
    .bind(userId)
    .all<AppealablePunishment>();
  return rows.results ?? [];
}

/** 本月是否已申诉过（每月仅一次） */
export async function hasAppealedThisMonth(db: D1Database, appellantId: string): Promise<boolean> {
  const row = await db
    .prepare("SELECT COUNT(*) AS n FROM appeals WHERE appellant_id = ? AND created_at >= datetime('now','start of month')")
    .bind(appellantId)
    .first<{ n: number }>();
  return (row?.n ?? 0) > 0;
}

export async function getOpenAppealForPunishment(db: D1Database, punishmentId: number): Promise<Appeal | null> {
  return db.prepare("SELECT * FROM appeals WHERE punishment_id = ? AND status = 'OPEN' LIMIT 1").bind(punishmentId).first<Appeal>();
}

export async function insertAppeal(
  db: D1Database,
  a: { punishment_id: number; guild_id: string | null; channel_id: string; appellant_id: string; appellant_name: string; reason: string; evidence_url: string | null; evidence_urls?: string[] }
): Promise<number> {
  // 原子插入：同处罚不得有进行中申诉，且同一申诉人本月仅一次（并发安全）
  const res = await db
    .prepare(
      `INSERT INTO appeals (punishment_id, guild_id, channel_id, appellant_id, appellant_name, reason, evidence_url, evidence_urls, closes_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, datetime('now','+1 day')
       WHERE NOT EXISTS (SELECT 1 FROM appeals WHERE punishment_id = ? AND status IN ('OPEN','PROCESSING'))
         AND NOT EXISTS (SELECT 1 FROM appeals WHERE appellant_id = ? AND created_at >= datetime('now','start of month'))`
    )
    .bind(
      a.punishment_id,
      a.guild_id,
      a.channel_id,
      a.appellant_id,
      a.appellant_name,
      a.reason,
      a.evidence_url,
      a.evidence_urls && a.evidence_urls.length ? JSON.stringify(a.evidence_urls) : null,
      a.punishment_id,
      a.appellant_id
    )
    .run();
  if ((res.meta.changes ?? 0) === 0) return 0;
  return Number(res.meta.last_row_id);
}

export async function setAppealMessage(db: D1Database, id: number, messageId: string): Promise<void> {
  await db.prepare('UPDATE appeals SET message_id = ? WHERE id = ?').bind(messageId, id).run();
}

export async function getAppeal(db: D1Database, id: number): Promise<Appeal | null> {
  return db.prepare('SELECT * FROM appeals WHERE id = ?').bind(id).first<Appeal>();
}

export async function listDueAppeals(db: D1Database): Promise<Appeal[]> {
  const rows = await db.prepare("SELECT * FROM appeals WHERE status = 'OPEN' AND closes_at <= datetime('now')").all<Appeal>();
  return rows.results ?? [];
}

/** 记录一票；返回 true 表示成功（false=已投过） */
export async function addAppealVote(db: D1Database, appealId: number, voterId: string, choice: string): Promise<boolean> {
  const res = await db
    .prepare('INSERT OR IGNORE INTO appeal_votes (appeal_id, voter_id, choice) VALUES (?, ?, ?)')
    .bind(appealId, voterId, choice)
    .run();
  return (res.meta.changes ?? 0) > 0;
}

export async function tallyAppealVotes(db: D1Database, appealId: number): Promise<{ release: number; aggravate: number }> {
  const rows = await db
    .prepare('SELECT choice, COUNT(*) AS n FROM appeal_votes WHERE appeal_id = ? GROUP BY choice')
    .bind(appealId)
    .all<{ choice: string; n: number }>();
  let release = 0;
  let aggravate = 0;
  for (const r of rows.results ?? []) {
    if (r.choice === 'RELEASE') release = r.n;
    else if (r.choice === 'AGGRAVATE') aggravate = r.n;
  }
  return { release, aggravate };
}

export async function closeAppealRow(db: D1Database, id: number, result: string, release: number, aggravate: number): Promise<void> {
  await db
    .prepare("UPDATE appeals SET status = 'CLOSED', result = ?, votes_release = ?, votes_aggravate = ?, closed_at = datetime('now') WHERE id = ?")
    .bind(result, release, aggravate, id)
    .run();
}

/** 原子认领一条到期申诉，避免多个 Cron 重复结算；返回 true 表示本次认领成功 */
export async function claimAppeal(db: D1Database, id: number): Promise<boolean> {
  const res = await db
    .prepare("UPDATE appeals SET status = 'PROCESSING' WHERE id = ? AND status = 'OPEN'")
    .bind(id)
    .run();
  return (res.meta.changes ?? 0) > 0;
}

export async function deleteAppeal(db: D1Database, id: number): Promise<void> {
  await db.prepare('DELETE FROM appeal_votes WHERE appeal_id = ?').bind(id).run();
  await db.prepare('DELETE FROM appeals WHERE id = ?').bind(id).run();
}

/** 结算异常时把已认领(PROCESSING)的申诉退回 OPEN，便于下次重试 */
export async function reopenAppeal(db: D1Database, id: number): Promise<void> {
  await db.prepare("UPDATE appeals SET status = 'OPEN' WHERE id = ? AND status = 'PROCESSING'").bind(id).run();
}

/** 罪加一等：原处罚到期时间 +1 天 */
export async function extendPunishmentOneDay(db: D1Database, id: number): Promise<void> {
  await db.prepare("UPDATE punishments SET expires_at = datetime(expires_at, '+1 day') WHERE id = ? AND expires_at IS NOT NULL").bind(id).run();
}

// ---------- 申诉资格（身份组对账）----------

/** 当前应持有「申诉资格」的用户：有生效中的警告/拔除身份组，且本月未申诉过 */
export async function listAppealEligibleUsers(db: D1Database): Promise<string[]> {
  const rows = await db
    .prepare(
      `SELECT DISTINCT p.user_id AS user_id
       FROM punishments p
       JOIN punishment_items i ON i.punishment_id = p.id
       WHERE p.status = 'ACTIVE'
         AND i.type IN ('WARN','UNROLE')
         AND (p.expires_at IS NULL OR p.expires_at > datetime('now'))
         AND NOT EXISTS (SELECT 1 FROM appeals a WHERE a.appellant_id = p.user_id AND a.created_at >= datetime('now','start of month'))`
    )
    .all<{ user_id: string }>();
  return (rows.results ?? []).map((r) => r.user_id);
}

export async function listAppealGrants(db: D1Database): Promise<string[]> {
  const rows = await db.prepare('SELECT user_id FROM appeal_role_grants').all<{ user_id: string }>();
  return (rows.results ?? []).map((r) => r.user_id);
}

export async function addAppealGrant(db: D1Database, userId: string): Promise<void> {
  await db.prepare("INSERT OR IGNORE INTO appeal_role_grants (user_id) VALUES (?)").bind(userId).run();
}

export async function removeAppealGrant(db: D1Database, userId: string): Promise<void> {
  await db.prepare('DELETE FROM appeal_role_grants WHERE user_id = ?').bind(userId).run();
}

/** 跨库搜索：处罚聚合来自审核辅助库，头像来自核心用户缓存。 */
export async function searchUsersWithAux(coreDb: D1Database, auxiliaryDb: D1Database, q: string, page: number, pageSize: number) {
  const like = `%${clampForLike(q)}%`;
  const offset = (page - 1) * pageSize;
  const [list, total] = await Promise.all([
    auxiliaryDb.prepare(
      `SELECT p.user_id AS discord_id,
              (SELECT p2.user_name FROM punishments p2 WHERE p2.user_id = p.user_id ORDER BY p2.created_at DESC, p2.id DESC LIMIT 1) AS user_name,
              MAX(p.created_at) AS last_seen_at,
              COUNT(*) AS punishment_count,
              SUM(CASE WHEN p.status='ACTIVE' AND (p.expires_at IS NULL OR p.expires_at > datetime('now')) THEN 1 ELSE 0 END) AS active_count
       FROM punishments p WHERE p.user_name LIKE ? OR p.user_id LIKE ?
       GROUP BY p.user_id ORDER BY last_seen_at DESC LIMIT ? OFFSET ?`,
    ).bind(like, like, pageSize, offset).all<UserSummary>(),
    auxiliaryDb.prepare('SELECT COUNT(DISTINCT p.user_id) AS n FROM punishments p WHERE p.user_name LIKE ? OR p.user_id LIKE ?').bind(like, like).first<{ n: number }>(),
  ]);
  const items = list.results ?? [];
  if (items.length) {
    const ids = items.map((row) => String(row.discord_id));
    const users = await coreDb.prepare(`SELECT discord_id, avatar_hash FROM users WHERE discord_id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all<{ discord_id: string; avatar_hash: string | null }>();
    const avatars = new Map((users.results ?? []).map((row) => [String(row.discord_id), row.avatar_hash ?? null]));
    for (const row of items) row.avatar_hash = avatars.get(String(row.discord_id)) ?? null;
  }
  return { items, total: total?.n ?? 0 };
}

/** 跨库综合档案：核心用户资料 + 审核辅助库处罚明细/统计，在 Worker 合并。 */
export async function getUserProfileWithAux(coreDb: D1Database, auxiliaryDb: D1Database, discordId: string) {
  const user = await coreDb.prepare('SELECT * FROM users WHERE discord_id = ?').bind(discordId).first<{ avatar_hash?: string | null }>();
  const punishments = (await auxiliaryDb.prepare(
    `SELECT p.* FROM punishments p WHERE p.user_id = ? ORDER BY
       CASE WHEN p.status='ACTIVE' AND (p.expires_at IS NULL OR p.expires_at > datetime('now')) THEN 0
            WHEN p.status='ACTIVE' AND p.expires_at IS NOT NULL AND p.expires_at <= datetime('now') THEN 1
            WHEN p.status='ENDED' THEN 2 ELSE 3 END ASC, p.created_at DESC, p.id DESC LIMIT 500`,
  ).bind(discordId).all<Punishment>()).results ?? [];
  await attachItems(auxiliaryDb, punishments);
  for (const p of punishments) {
    p.eff_status = effStatus(p);
    (p as Punishment & { avatar_hash?: string | null }).avatar_hash = user?.avatar_hash ?? null;
  }
  const base = await auxiliaryDb.prepare("SELECT COUNT(*) AS total, SUM(CASE WHEN p.status='ACTIVE' AND (p.expires_at IS NULL OR p.expires_at > datetime('now')) THEN 1 ELSE 0 END) AS active FROM punishments p WHERE p.user_id = ?").bind(discordId).first<{ total: number; active: number }>();
  const typeRows = await auxiliaryDb.prepare('SELECT i.type AS type, COUNT(*) AS n FROM punishment_items i JOIN punishments p ON p.id = i.punishment_id WHERE p.user_id = ? GROUP BY i.type').bind(discordId).all<{ type: string; n: number }>();
  const byType: Record<string, number> = { KICK: 0, WARN: 0, MUTE: 0, UNROLE: 0, CUSTOM: 0 };
  for (const row of typeRows.results ?? []) byType[row.type] = row.n;
  return { user, punishments, stats: { total: base?.total ?? 0, active: base?.active ?? 0, kick: byType.KICK, warn: byType.WARN, mute: byType.MUTE, unrole: byType.UNROLE, custom: byType.CUSTOM } };
}
