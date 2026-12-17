/** FS农场 · 多人交互：/拜访土地 */
import type { Env } from './types';
import {
  FARM_LANDS,
  FARM_SOIL_COLOR,
  FARM_SLOT_COUNT,
  FARM_STAGE_LABEL,
  getFarmLand,
  getFarmPlayer,
  listFarmPlots,
  listFarmCrops,
  getFarmPlot,
  getFarmCrop,
  getFarmGrowthForPlot,
  getFarmPlotLandForCrop,
  getFarmStageEmoji,
  getFarmFruitEmoji,
  getFarmHarvestAmount,
  getFarmPlotBuff,
  parseFarmWaterTimes,
  parseFarmSunEvents,
  parseFarmFertBoostEvents,
  getFarmEffectiveWeedCount,
  ensureFarmWeather,
  getFarmWeatherDef,
  buildFarmWeatherDetailLine,
  processFarmGiantCandidates,
  waterFarmPlot,
  weedFarmPlot,
  useFarmFertilizer,
  listOwnedFertilizers,
  listOwnedFarmToolKinds,
  getFarmCompostBonusPct,
  hasFarmCompostBuff,
  normalizeFarmWeatherHarvestMultiplier,
  farmD1Changes,
  getFarmFertilizerGrowthMinutes,
  listFarmGiants,
  getFarmGiantById,
  addFarmToolInventory,
  listFarmPotatoMineTraps,
  getFarmPotatoMineTrapForSlot,
  type FarmCrop,
  type FarmPlot,
  type FarmLandDef,
  type FarmPotatoMineTrap,
} from './farm';
import { buildGoldenExhibitEmbed } from './farm-exhibit';
import { getFarmOfflineStatus, effectiveFarmNow, isFarmerOffline, FARM_OFFLINE_BLOCK_MESSAGE } from './farm-offline';
import { getBalance, debit } from './seniority';
import { getFarmGameConfig, parseFarmPlotLandSnapshot } from './farm-config';

export const FARM_VISIT_INTERACTIONS = 4;
export const FARM_VISIT_DEFAULT_COOLDOWN_MINUTES = 60;

export interface FarmVisit {
  id: number;
  guild_id: string;
  visitor_id: string;
  owner_id: string;
  remaining: number;
  created_at: string;
  updated_at: string;
  help_log?: string;
  steal_log?: string;
  activity_version?: number;
  notified_version?: number;
  /** 首次成功互动的开始时间（UTC SQL 时间）；NULL=只打开过、尚未做任何成功互动，不计入冷却 */
  activity_started_at?: string | null;
  /** 网页访客离开时留下的留言（仅成功帮忙或偷菜后可留一条，最多30个Unicode字符） */
  visitor_message?: string;
  /** 留言是否已随来访提醒展示给东道主 */
  message_notified?: number;
  /** 本次拜访中使用除草剂拆除东道主土豆地雷的日志（字符串数组 JSON） */
  mine_log?: string;
  max_interactions?: number | null;
  cooldown_minutes?: number | null;
  theft_penalty_pct?: number | null;
  giant_steal_base_multiplier?: number | null;
  message_max_chars?: number | null;
}

interface VisitContext {
  visit: FarmVisit;
  land: FarmLandDef;
}

function parseSqlUtcMs(s: string): number {
  const raw = String(s || '').trim();
  const t = Date.parse(raw.includes('T') ? raw : raw.replace(' ', 'T') + 'Z');
  return Number.isFinite(t) ? t : 0;
}

/** 读取拜访冷却配置（分钟；0=不启用，默认60） */
export async function getFarmVisitConfig(db: D1Database, guildId: string): Promise<{ cooldown_minutes: number }> {
  try {
    const row = await db.prepare('SELECT cooldown_minutes FROM farm_visit_config WHERE guild_id = ?').bind(guildId).first<{ cooldown_minutes: number }>();
    const n = Number(row?.cooldown_minutes);
    if (Number.isFinite(n)) return { cooldown_minutes: Math.max(0, Math.trunc(n)) };
  } catch {
    // 表未迁移时使用默认值
  }
  return { cooldown_minutes: FARM_VISIT_DEFAULT_COOLDOWN_MINUTES };
}

export async function saveFarmVisitConfig(env: Env, guildId: string, raw: unknown): Promise<{ ok: boolean; error?: string; cooldown_minutes?: number }> {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 525600) return { ok: false, error: '拜访冷却须为 0-525600 的整数分钟（0=不启用冷却）' };
  await env.DB
    .prepare("INSERT INTO farm_visit_config (guild_id, cooldown_minutes, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(guild_id) DO UPDATE SET cooldown_minutes = excluded.cooldown_minutes, updated_at = datetime('now')")
    .bind(guildId, n)
    .run();
  return { ok: true, cooldown_minutes: n };
}

export async function getFarmVisit(db: D1Database, visitId: number): Promise<FarmVisit | null> {
  if (!Number.isInteger(visitId) || visitId <= 0) return null;
  return db
    .prepare('SELECT id, guild_id, visitor_id, owner_id, remaining, created_at, updated_at, help_log, steal_log, mine_log, activity_version, notified_version, activity_started_at, visitor_message, message_notified, max_interactions, cooldown_minutes, theft_penalty_pct, giant_steal_base_multiplier, message_max_chars FROM farm_visits WHERE id = ?')
    .bind(visitId)
    .first<FarmVisit>()
    .catch(() => null);
}

function parseVisitLogArray(raw: unknown): any[] {
  let arr: unknown = raw;
  if (typeof raw === 'string') {
    try { arr = JSON.parse(raw || '[]'); } catch { arr = []; }
  }
  return Array.isArray(arr) ? arr : [];
}

export const FARM_VISIT_MESSAGE_MAX_CHARS = 30;

export function getFarmVisitMaxInteractions(visit: Pick<FarmVisit, 'max_interactions'> | null | undefined): number {
  const n = Number(visit?.max_interactions);
  return Number.isFinite(n) && n > 0 ? Math.max(1, Math.trunc(n)) : FARM_VISIT_INTERACTIONS;
}

export function getFarmVisitTheftPenaltyPct(visit: Pick<FarmVisit, 'theft_penalty_pct'> | null | undefined): number {
  const n = Number(visit?.theft_penalty_pct);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 50;
}

export function getFarmVisitGiantStealMultiplier(visit: Pick<FarmVisit, 'giant_steal_base_multiplier'> | null | undefined): number {
  const n = Number(visit?.giant_steal_base_multiplier);
  return Number.isFinite(n) && n > 0 ? n : 4;
}

export function getFarmVisitMessageMaxChars(visit: Pick<FarmVisit, 'message_max_chars'> | null | undefined): number {
  const n = Number(visit?.message_max_chars);
  return Number.isFinite(n) && n > 0 ? Math.max(1, Math.trunc(n)) : FARM_VISIT_MESSAGE_MAX_CHARS;
}

/** 校验并规范化留言：仅折叠控制/连续空白，最多30个Unicode字符；空内容表示不留言直接离开 */
export function normalizeFarmVisitMessage(raw: unknown, maxChars: number = FARM_VISIT_MESSAGE_MAX_CHARS): { ok: boolean; text?: string; error?: string } {
  if (raw === null || raw === undefined) return { ok: true, text: '' };
  if (typeof raw !== 'string') return { ok: false, error: '留言格式不正确' };
  const text = raw.replace(/[\u0000-\u001F\u007F-\u009F\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (Array.from(text).length > maxChars) return { ok: false, error: `留言最多 ${maxChars} 个字` };
  return { ok: true, text };
}

/** 仅本次拜访成功帮忙过或成功偷过菜的访客才可留言 */
export function canVisitorLeaveFarmMessage(visit: Pick<FarmVisit, 'help_log' | 'steal_log'>): boolean {
  const helps = parseVisitLogArray(visit.help_log).filter((x) => typeof x === 'string' && x);
  const steals = parseVisitLogArray(visit.steal_log).filter((x) => x && typeof x === 'object');
  return helps.length > 0 || steals.length > 0;
}

/** 展示用户留言时仅中和可能触发 Discord @everyone/@here/用户/频道提及的片段（零宽分隔，视觉不变）；其余标点原样保留 */
function escapeVisitorMessageForDiscord(text: string): string {
  return text
    .replace(/<([@#])/g, '<\u200b$1')
    .replace(/@(everyone|here)/gi, '@\u200b$1');
}

/** 网页访客点击离开时保存一条留言；空内容不保存，已留言/无成功互动拒绝 */
export async function leaveFarmVisitMessage(env: Env, guildId: string, visitId: number, visitorId: string, raw: unknown): Promise<{ ok: boolean; saved?: boolean; text?: string; message?: string; error?: string }> {
  const visit = await getFarmVisit(env.DB, visitId);
  if (!visit || String(visit.guild_id) !== String(guildId)) return { ok: false, error: '拜访记录不存在' };
  if (String(visit.visitor_id) !== String(visitorId)) return { ok: false, error: '只有本次拜访的访客可以留言' };
  if (!canVisitorLeaveFarmMessage(visit)) return { ok: false, error: '只有本次拜访成功帮忙或偷菜后才能留言' };
  if (String(visit.visitor_message || '') !== '') return { ok: false, error: '本次拜访已经留过言了，不能重复或修改' };
  const norm = normalizeFarmVisitMessage(raw, getFarmVisitMessageMaxChars(visit));
  if (!norm.ok) return { ok: false, error: norm.error };
  const text = String(norm.text || '');
  if (!text) return { ok: true, saved: false, text: '', message: '未填写留言' };
  const updated = await env.DB
    .prepare("UPDATE farm_visits SET visitor_message = ?, message_notified = 0, updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND visitor_id = ? AND COALESCE(visitor_message, '') = '' RETURNING id")
    .bind(text, visitId, guildId, visitorId)
    .first<{ id: number }>()
    .catch(() => null);
  if (!updated) return { ok: false, error: '本次拜访已经留过言了，不能重复或修改' };
  return { ok: true, saved: true, text, message: '留言已留下' };
}

async function recordVisitHelp(env: Env, visitId: number, text: string): Promise<void> {
  try {
    const row = await env.DB.prepare('SELECT help_log FROM farm_visits WHERE id = ?').bind(visitId).first<{ help_log: string }>();
    const log = parseVisitLogArray(row?.help_log).filter((x) => typeof x === 'string');
    log.push(text);
    await env.DB
      .prepare("UPDATE farm_visits SET help_log = ?, activity_version = activity_version + 1, activity_started_at = COALESCE(activity_started_at, datetime('now')), updated_at = datetime('now') WHERE id = ?")
      .bind(JSON.stringify(log.slice(-40)), visitId)
      .run();
  } catch (e) {
    console.error('[farmvisit] record help error', e);
  }
}

async function recordVisitSteal(env: Env, visitId: number, entry: { slot: number; crop: string; reduced: boolean; reducedPct?: number; after: number; giant?: boolean; slots?: number[]; taken?: number }): Promise<void> {
  try {
    const row = await env.DB.prepare('SELECT steal_log FROM farm_visits WHERE id = ?').bind(visitId).first<{ steal_log: string }>();
    const log = parseVisitLogArray(row?.steal_log);
    log.push(entry);
    await env.DB
      .prepare("UPDATE farm_visits SET steal_log = ?, activity_version = activity_version + 1, activity_started_at = COALESCE(activity_started_at, datetime('now')), updated_at = datetime('now') WHERE id = ?")
      .bind(JSON.stringify(log.slice(-40)), visitId)
      .run();
  } catch (e) {
    console.error('[farmvisit] record steal error', e);
  }
}

async function recordVisitMineClear(env: Env, visitId: number, text: string): Promise<void> {
  try {
    const row = await env.DB.prepare('SELECT mine_log FROM farm_visits WHERE id = ?').bind(visitId).first<{ mine_log?: string }>();
    const log = parseVisitLogArray(row?.mine_log).filter((x) => typeof x === 'string' && x);
    log.push(text);
    await env.DB
      .prepare("UPDATE farm_visits SET mine_log = ?, activity_version = activity_version + 1, activity_started_at = COALESCE(activity_started_at, datetime('now')), updated_at = datetime('now') WHERE id = ?")
      .bind(JSON.stringify(log.slice(-40)), visitId)
      .run();
  } catch (e) {
    console.error('[farmvisit] record mine clear error', e);
  }
}

/** 是否持有可用于普通偷菜的独轮手推车或金独轮车（持有即可无限使用，不消耗） */
export async function hasWheelbarrow(env: Env, guildId: string, userId: string): Promise<boolean> {
  const kinds = await listOwnedFarmToolKinds(env, guildId, userId).catch(() => new Set<string>());
  return kinds.has('WHEELBARROW') || kinds.has('GOLDEN_WHEELBARROW');
}

export async function hasGoldenWheelbarrow(env: Env, guildId: string, userId: string): Promise<boolean> {
  const kinds = await listOwnedFarmToolKinds(env, guildId, userId).catch(() => new Set<string>());
  return kinds.has('GOLDEN_WHEELBARROW');
}

/**
 * 读取并标记东道主的未读拜访摘要。
 * 每次拜访有 activity_version；东道主查看后把 notified_version 同步为 activity_version。
 * 新拜访（活动版本0）→“什么都没做”；之后有新帮忙/偷菜会递增版本，东道主下次查看再次提醒变化后的完整摘要。
 */
export async function consumeFarmVisitNotices(env: Env, guildId: string, ownerId: string): Promise<string> {
  try {
    const rowsRes = await env.DB
      .prepare("SELECT id, visitor_id, help_log, steal_log, mine_log, activity_version, notified_version, visitor_message, message_notified FROM farm_visits WHERE guild_id = ? AND owner_id = ? AND (notified_version <> activity_version OR (COALESCE(visitor_message, '') <> '' AND COALESCE(message_notified, 0) = 0)) ORDER BY id ASC LIMIT 200")
      .bind(guildId, ownerId)
      .all<{ id: number; visitor_id: string; help_log: string; steal_log: string; mine_log?: string; activity_version: number; notified_version: number; visitor_message?: string; message_notified?: number }>();
    const rows = rowsRes.results ?? [];
    if (!rows.length) return '';
    const LIMIT = 1800;
    const RESERVE_FOR_HINT = 70;
    let output = '';
    let stopped = false;
    for (const r of rows) {
      const mention = `<@${r.visitor_id}>`;
      const observedVersion = Math.trunc(Number(r.activity_version) || 0);
      const observedNotifiedRaw = Number(r.notified_version);
      const observedNotified = Number.isFinite(observedNotifiedRaw) ? Math.trunc(observedNotifiedRaw) : -1;
      const activityUnread = observedNotified !== observedVersion;
      const rawMessage = String(r.visitor_message || '');
      const messagePending = rawMessage !== '' && Number(r.message_notified || 0) !== 1;
      type NoticeItem = { lines: string[]; nextVersion?: number; message?: boolean };
      const items: NoticeItem[] = [];
      if (activityUnread) {
        const helps = parseVisitLogArray(r.help_log).filter((x) => typeof x === 'string' && x);
        const steals = parseVisitLogArray(r.steal_log).filter((x) => x && typeof x === 'object');
        const mineClears = parseVisitLogArray(r.mine_log).filter((x) => typeof x === 'string' && x);
        const logicalLines: string[][] = [];
        if (!helps.length && !steals.length && !mineClears.length) {
          logicalLines.push([`${mention}来过你的土地，什么都没做`]);
        } else {
          for (const help of helps) logicalLines.push([`${mention}来过你的土地，帮你${help}`]);
          for (const s of steals) {
            const slot = Number(s.slot);
            const cropName = String(s.crop || '作物');
            const taken = Number(s.taken);
            const takenText = Number.isFinite(taken) && taken > 0 ? `，拿走了${cropName} ×${Math.trunc(taken)}` : '';
            if (s.giant) {
              const giantSlots = Array.isArray(s.slots)
                ? s.slots.map((v: unknown) => Number(v)).filter((v: number) => Number.isInteger(v) && v >= 0 && v < FARM_SLOT_COUNT)
                : [];
              const slotText = giantSlots.length ? giantSlots.map((v: number) => `${v + 1}号地`).join('、') : '巨大化';
              logicalLines.push([`${mention}来过你的土地，用金独轮车偷走了${slotText}的巨大化${cropName}${takenText}，巨大化已变为四株花期的${cropName}`]);
              continue;
            }
            logicalLines.push([`${mention}来过你的土地，偷走了你的${Number.isFinite(slot) ? slot + 1 : ''}号地${cropName}${takenText}${s.reduced ? `，${cropName}植物减产${Number(s.reducedPct) > 0 ? Number(s.reducedPct) : 50}%` : ''}`]);
          }
          for (const entry of mineClears) logicalLines.push([`${mention}${entry}`]);
        }
        const baseVersion = observedVersion - logicalLines.length;
        const alreadyConsumed = Math.max(0, Math.min(logicalLines.length, observedNotified - baseVersion));
        for (let i = alreadyConsumed; i < logicalLines.length; i++) {
          items.push({ lines: logicalLines[i], nextVersion: Math.min(observedVersion, baseVersion + i + 1) });
        }
      }
      if (messagePending) {
        items.push({
          lines: [`${mention}访问了你的土地`, `${mention}给你留言：${escapeVisitorMessageForDiscord(rawMessage)}`],
          message: true,
        });
      }
      let newNotifiedVersion: number | null = null;
      let messageShown = false;
      let rowTruncated = false;
      for (const item of items) {
        const addition = item.lines.join('\n');
        const projected = output.length + (output ? 1 : 0) + addition.length;
        if (projected > LIMIT - RESERVE_FOR_HINT) {
          rowTruncated = true;
          stopped = true;
          break;
        }
        output += (output ? '\n' : '') + addition;
        if (item.message) messageShown = true;
        else if (item.nextVersion !== undefined) newNotifiedVersion = item.nextVersion;
      }
      if (newNotifiedVersion !== null && activityUnread) {
        // CAS：只有本次实际完整展示的活动项才推进 notified_version，且不覆盖读取之后并发新增的 activity_version。
        await env.DB
          .prepare('UPDATE farm_visits SET notified_version = ? WHERE id = ? AND guild_id = ? AND owner_id = ? AND activity_version = ? AND notified_version = ?')
          .bind(newNotifiedVersion, r.id, guildId, ownerId, observedVersion, observedNotified)
          .run()
          .catch(() => null);
      }
      if (messageShown) {
        await env.DB
          .prepare('UPDATE farm_visits SET message_notified = 1 WHERE id = ? AND guild_id = ? AND owner_id = ? AND visitor_message = ? AND COALESCE(message_notified, 0) = 0')
          .bind(r.id, guildId, ownerId, rawMessage)
          .run()
          .catch(() => null);
      }
      if (rowTruncated || stopped) break;
    }
    const more = await env.DB
      .prepare("SELECT COUNT(*) AS n FROM farm_visits WHERE guild_id = ? AND owner_id = ? AND (notified_version <> activity_version OR (COALESCE(visitor_message, '') <> '' AND COALESCE(message_notified, 0) = 0))")
      .bind(guildId, ownerId)
      .first<{ n: number }>()
      .catch(() => null);
    const moreCount = Math.max(0, Number(more?.n || 0));
    if (moreCount > 0) {
      const hint = `（还有 ${moreCount} 条未读拜访通知，请再次打开农场查看）`;
      return (output ? `${output}\n${hint}` : hint).slice(0, LIMIT);
    }
    return output.slice(0, LIMIT);
  } catch (e) {
    console.error('[farmvisit] notices error', e);
    return '';
  }
}

/** 发起一次拜访：检查目标与全局冷却，创建一次 4 次互动额度的拜访会话 */
export async function startFarmVisit(env: Env, guildId: string, visitorId: string, ownerId: string): Promise<{ ok: boolean; message?: string; visit?: FarmVisit }> {
  if (!visitorId || !ownerId) return { ok: false, message: '无法获取拜访对象' };
  if (visitorId === ownerId) return { ok: false, message: '不能拜访自己的土地' };
  const host = await getFarmPlayer(env.DB, guildId, ownerId).catch(() => null);
  if (!host) return { ok: false, message: '对方还没有认领土地，无法拜访' };
  const [cfg, gameCfg] = await Promise.all([getFarmVisitConfig(env.DB, guildId), getFarmGameConfig(env.DB, guildId)]);
  if (cfg.cooldown_minutes > 0) {
    const last = await env.DB
      .prepare('SELECT activity_started_at FROM farm_visits WHERE guild_id = ? AND visitor_id = ? AND activity_started_at IS NOT NULL ORDER BY datetime(activity_started_at) DESC, id DESC LIMIT 1')
      .bind(guildId, visitorId)
      .first<{ activity_started_at: string }>();
    if (last) {
      const started = parseSqlUtcMs(last.activity_started_at);
      const elapsed = Date.now() - started;
      const cooldownMs = cfg.cooldown_minutes * 60000;
      if (elapsed >= 0 && elapsed < cooldownMs) {
        const leftMin = Math.max(1, Math.ceil((cooldownMs - elapsed) / 60000));
        return { ok: false, message: `拜访冷却中：还需等待约 ${leftMin} 分钟（每位访客全局冷却）` };
      }
    }
  }
  const maxInteractions = Math.max(1, Math.trunc(Number(gameCfg.visitInteractions) || FARM_VISIT_INTERACTIONS));
  const inserted = await env.DB
    .prepare("INSERT INTO farm_visits (guild_id, visitor_id, owner_id, remaining, created_at, updated_at, max_interactions, cooldown_minutes, theft_penalty_pct, giant_steal_base_multiplier, message_max_chars) VALUES (?, ?, ?, ?, datetime('now'), datetime('now'), ?, ?, ?, ?, ?) RETURNING id")
    .bind(guildId, visitorId, ownerId, maxInteractions, maxInteractions, cfg.cooldown_minutes, gameCfg.theftPenaltyPct, gameCfg.giantStealBaseMultiplier, gameCfg.visitMessageMaxChars)
    .first<{ id: number }>();
  if (!inserted || !Number(inserted.id)) return { ok: false, message: '拜访发起失败，请稍后重试' };
  const visit = await getFarmVisit(env.DB, Number(inserted.id));
  if (!visit) return { ok: false, message: '拜访发起失败，请稍后重试' };
  return { ok: true, visit };
}

async function loadVisitContext(env: Env, guildId: string, visitId: number): Promise<VisitContext | null> {
  const visit = await getFarmVisit(env.DB, visitId);
  if (!visit || String(visit.guild_id) !== String(guildId)) return null;
  const host = await getFarmPlayer(env.DB, guildId, visit.owner_id);
  const land = getFarmLand(host?.land || '') || FARM_LANDS[0];
  return { visit, land };
}

async function refreshVisitHost(env: Env, guildId: string, ctx: VisitContext, now = Date.now()): Promise<void> {
  await ensureFarmWeather(env, guildId).catch(() => null);
  await processFarmGiantCandidates(env, guildId, ctx.visit.owner_id, ctx.land, now).catch(() => null);
}

function visitPlotButtonLabel(slot: number, plot: FarmPlot | undefined, crop: FarmCrop | undefined, land: FarmLandDef, now: number, goldGiantIds: Set<number> = new Set(), gigantamaxIds: Set<number> = new Set()): string {
  let text = `${slot + 1}号地 · 空`;
  if (plot) {
    if (!crop) text = `${slot + 1}号地 · 未知作物`;
    else if (Number(plot.giant_id) > 0) text = `${slot + 1}号地 · ${crop.name}(${gigantamaxIds.has(Number(plot.giant_id)) ? '极巨化' : goldGiantIds.has(Number(plot.giant_id)) ? '金巨大化' : '巨大化'})`;
    else if (String(plot.stolen_by || '').trim()) text = `${slot + 1}号地 · ${crop.name}（被偷光了）`;
    else if (Number(plot.weather_destroyed) === 1) text = `${slot + 1}号地 · ${crop.name} 被暴雨摧毁`;
    else if (Number(plot.dry_withered) === 1) text = `${slot + 1}号地 · ${crop.name} 因干涸枯死`;
    else {
      const g = getFarmGrowthForPlot(crop, plot, now, land);
      text = `${slot + 1}号地 · ${crop.name} ${FARM_STAGE_LABEL[g.stage]}`;
    }
  }
  return text.slice(0, 80);
}

/** 拜访土地总览 */
export async function buildFarmVisitView(env: Env, guildId: string, visitId: number): Promise<{ embeds: any[]; components: any[] } | null> {
  const ctx = await loadVisitContext(env, guildId, visitId);
  if (!ctx) return null;
  const offlineStatus = await getFarmOfflineStatus(env.DB, guildId, ctx.visit.owner_id);
  const now = effectiveFarmNow(offlineStatus, Date.now());
  const weatherInfo = await ensureFarmWeather(env, guildId).catch(() => null);
  const weatherDef = weatherInfo?.weather || getFarmWeatherDef('cloudy');
  const [crops, plots, visitorToolKinds] = await Promise.all([
    listFarmCrops(env.DB, guildId).catch(() => [] as FarmCrop[]),
    listFarmPlots(env.DB, guildId, ctx.visit.owner_id).catch(() => [] as FarmPlot[]),
    listOwnedFarmToolKinds(env, guildId, String(ctx.visit.visitor_id)).catch(() => new Set<string>()),
  ]);
  // processFarmGiantCandidates 内部同时结算干涸/枯死并检测巨大化
  await processFarmGiantCandidates(env, guildId, ctx.visit.owner_id, ctx.land, now, crops, plots).catch(() => null);
  const goldGiantIds = new Set<number>();
  const gigantamaxIds = new Set<number>();
  for (const g of await listFarmGiants(env.DB, guildId, ctx.visit.owner_id)) {
    if (Number(g.is_gold) === 1) goldGiantIds.add(Number(g.id));
    if (Number(g.is_gigantamax) === 1) gigantamaxIds.add(Number(g.id));
  }
  const cropMap = new Map<number, FarmCrop>();
  for (const c of crops) cropMap.set(Number(c.id), c);
  const plotMap = new Map<number, FarmPlot>();
  for (const p of plots) plotMap.set(Number(p.slot), p);
  const mineTraps = listFarmPotatoMineTraps(plots, crops);
  const mineTrapBySlot = new Map<number, FarmPotatoMineTrap>();
  for (const trap of mineTraps) for (const s of trap.blockSlots) mineTrapBySlot.set(Number(s), trap);

  const lines: string[] = [
    buildFarmWeatherDetailLine({ weather: weatherDef, nextWeather: weatherInfo?.nextWeather || getFarmWeatherDef('cloudy'), nextSwitchAt: Number(weatherInfo?.nextSwitchAt ?? now), rotationMinutes: Number(weatherInfo?.rotationMinutes ?? 60) }, visitorToolKinds.has('RADIO')),
    `东道主：<@${ctx.visit.owner_id}> · 土地：${ctx.land.name}（${ctx.land.effectText}）`,
    `本次拜访剩余互动次数：**${Math.max(0, Number(ctx.visit.remaining) || 0)}/${getFarmVisitMaxInteractions(ctx.visit)}**（浇水 / 除草 / 施肥 / 偷菜每次消耗 1 次）`,
  ];
  if (offlineStatus.active) lines.push('东道主当前开启了离线模式：作物暂停生长、天气对田地失效，只能查看，暂时无法进行任何访客互动或偷菜。');
  const slotTexts: string[] = [];
  for (let slot = 0; slot < FARM_SLOT_COUNT; slot++) {
    const p = plotMap.get(slot);
    let text = `${slot + 1}号地：`;
    const mineTrap = mineTrapBySlot.get(slot);
    if (mineTrap) text += `${mineTrap.cropName}(巨大化)`;
    else if (!p) text += '空';
    else {
      const c = cropMap.get(Number(p.crop_id));
      if (!c) text += '未知作物';
      else if (Number(p.giant_id) > 0) text += `${c.name}(${gigantamaxIds.has(Number(p.giant_id)) ? '极巨化' : goldGiantIds.has(Number(p.giant_id)) ? '金巨大化' : '巨大化'})`;
      else if (String(p.stolen_by || '').trim()) text += `${c.name}（被<@${String(p.stolen_by).trim()}>偷走了）`;
      else if (Number(p.weather_destroyed) === 1) text += `${c.name} 被暴雨摧毁`;
      else if (Number(p.dry_withered) === 1) text += `${c.name} 因干涸枯死`;
      else {
        const g = getFarmGrowthForPlot(c, p, now, ctx.land);
        const em = getFarmStageEmoji(c, g.stage);
        text += `${em ? em + ' ' : ''}${c.name} · ${FARM_STAGE_LABEL[g.stage]}${g.dry ? ' · 干涸' : ''}`;
      }
    }
    slotTexts.push(text);
  }
  for (let i = 0; i < slotTexts.length; i += 2) lines.push(slotTexts[i + 1] ? `${slotTexts[i]} ${slotTexts[i + 1]}` : slotTexts[i]);

  const components: any[] = [];
  for (let r = 0; r < 3; r++) {
    const row: any[] = [];
    for (let ci = 0; ci < 4; ci++) {
      const slot = r * 4 + ci;
      const p = plotMap.get(slot);
      const c = p ? cropMap.get(Number(p.crop_id)) : undefined;
      const mineTrap = mineTrapBySlot.get(slot);
      const label = mineTrap ? `${slot + 1}号地 · ${mineTrap.cropName}(巨大化)` : visitPlotButtonLabel(slot, p, c, ctx.land, now, goldGiantIds, gigantamaxIds);
      let style = mineTrap || (p && c && Number(p.weather_destroyed) !== 1 && Number(p.dry_withered) !== 1) ? 3 : 2;
      row.push({ type: 2, style, label, custom_id: `visitfarm_plot:${ctx.visit.id}:${slot}` });
    }
    components.push({ type: 1, components: row });
  }
  components.push({ type: 1, components: [
    { type: 2, style: 2, label: '刷新土地', custom_id: `visitfarm_view:${ctx.visit.id}` },
    { type: 2, style: 2, label: '离开', custom_id: `visitfarm_leave:${ctx.visit.id}` },
  ] });
  const origin = String(env.ORIGIN ?? 'https://fs.achenyan.xyz').replace(/\/$/, '');
  const embed = {
    title: '拜访土地',
    description: lines.join('\n').slice(0, 4000),
    color: FARM_SOIL_COLOR,
    image: { url: `${origin}/api/farm/image?u=${encodeURIComponent(ctx.visit.owner_id)}&v=${now}` },
    footer: { text: `每次拜访最多可互动 ${getFarmVisitMaxInteractions(ctx.visit)} 次 · 施肥会消耗你自己的 1 个肥料` },
  };
  const exhibit = await buildGoldenExhibitEmbed(env, guildId, ctx.visit.owner_id, ctx.land.key, '东道主的展品').catch(() => null);
  return { embeds: exhibit ? [exhibit, embed] : [embed], components };
}

/** 拜访时点击某一株作物：只显示可帮忙的操作（浇水/除草/施肥），不显示采收/翻地沤肥等东道主专属操作 */
export async function buildFarmVisitPlantView(env: Env, guildId: string, visitId: number, slot: number): Promise<{ embeds: any[]; components: any[] } | null> {
  const ctx = await loadVisitContext(env, guildId, visitId);
  if (!ctx) return null;
  if (await isFarmerOffline(env.DB, guildId, ctx.visit.owner_id)) {
    return { embeds: [{ title: `${slot + 1}号地 · 离线模式`, description: `东道主：<@${ctx.visit.owner_id}>\n东道主开启了离线模式，作物已暂停生长，只能查看，暂时无法进行任何访客互动。`, color: FARM_SOIL_COLOR }], components: [{ type: 1, components: [{ type: 2, style: 2, label: '返回土地', custom_id: `visitfarm_view:${ctx.visit.id}` }] }] };
  }
  const now = Date.now();
  await refreshVisitHost(env, guildId, ctx, now);
  const maxInteractions = getFarmVisitMaxInteractions(ctx.visit);
  const theftPenaltyPct = getFarmVisitTheftPenaltyPct(ctx.visit);
  const backBtn = { type: 2, style: 2, label: '返回土地', custom_id: `visitfarm_view:${ctx.visit.id}` };
  const [hostPlots, hostCrops] = await Promise.all([
    listFarmPlots(env.DB, guildId, ctx.visit.owner_id).catch(() => [] as FarmPlot[]),
    listFarmCrops(env.DB, guildId).catch(() => [] as FarmCrop[]),
  ]);
  const trap = getFarmPotatoMineTrapForSlot(hostPlots, hostCrops, slot);
  if (trap) {
    const remaining = Math.max(0, Number(ctx.visit.remaining) || 0);
    const lines: string[] = [
      `东道主：<@${ctx.visit.owner_id}>`,
      `本次拜访剩余互动次数：**${remaining}/${maxInteractions}**`,
      `当前状态：${trap.cropName}(巨大化) · 结果期`,
    ];
    const actionButtons: any[] = [];
    if (remaining <= 0) {
      lines.push(`本次拜访的 ${maxInteractions} 次互动已用完，无法偷取巨大化作物。`);
    } else {
      const visitorKinds = await listOwnedFarmToolKinds(env, guildId, ctx.visit.visitor_id).catch(() => new Set<string>());
      const hasWheel = visitorKinds.has('WHEELBARROW') || visitorKinds.has('GOLDEN_WHEELBARROW');
      if (hasWheel) {
        lines.push('这是一颗可采摘的巨大化果实：可以尝试偷取，偷取操作会消耗 1 次拜访互动。');
        actionButtons.push({ type: 2, style: 3, label: '偷取巨大化果实', custom_id: `visitfarm_steal:${ctx.visit.id}:${trap.repSlot}` });
      } else {
        lines.push('偷菜需要独轮手推车或金独轮车（可在 /供销社 农具类别购买，持有即可，不消耗）。');
      }
    }
    const components: any[] = [];
    if (actionButtons.length) components.push({ type: 1, components: actionButtons });
    components.push({ type: 1, components: [backBtn] });
    return {
      embeds: [{ title: `${slot + 1}号地 · ${trap.cropName}(巨大化)`, description: lines.join('\n').slice(0, 4000), color: FARM_SOIL_COLOR, footer: { text: '好好珍惜你的作物哦' } }],
      components,
    };
  }
  const plot = hostPlots.find((p) => Number(p.slot) === Number(slot));
  if (!plot) {
    return { embeds: [{ title: `${slot + 1}号地 · 空地`, description: `东道主：<@${ctx.visit.owner_id}>\n这块地现在是空的，还没有种植作物。\n本次拜访剩余互动次数：**${ctx.visit.remaining}/${maxInteractions}**`, color: FARM_SOIL_COLOR }], components: [{ type: 1, components: [backBtn] }] };
  }
  const crop = hostCrops.find((c) => Number(c.id) === Number(plot.crop_id)) || null;
  if (!crop) {
    return { embeds: [{ title: `${slot + 1}号地`, description: '这个作物的配置已被删除。', color: FARM_SOIL_COLOR }], components: [{ type: 1, components: [backBtn] }] };
  }
  const lines: string[] = [`东道主：<@${ctx.visit.owner_id}>`, `本次拜访剩余互动次数：**${Math.max(0, Number(ctx.visit.remaining) || 0)}/${maxInteractions}**`];
  const actionButtons: any[] = [];

  if (Number(plot.giant_id) > 0) {
    const giantInfo = await getFarmGiantById(env.DB, guildId, ctx.visit.owner_id, Number(plot.giant_id));
    if (Number(giantInfo?.is_gigantamax) === 1) {
      lines.push(`当前状态：${crop.name}(极巨化) · 结果期`);
      lines.push('极巨化作物受到保护：访客即使持有金独轮车也无法偷取，只能由东道主采收。');
    } else if (Number(giantInfo?.is_gold) === 1) {
      lines.push(`当前状态：${crop.name}(金巨大化) · 结果期`);
      lines.push('金巨大化作物受到保护：访客无法偷取，只能由东道主采收。');
    } else if ((Number(ctx.visit.remaining) || 0) <= 0) {
      lines.push(`本次拜访的 ${maxInteractions} 次互动已用完，无法偷取巨大化作物。`);
    } else if (await hasGoldenWheelbarrow(env, guildId, ctx.visit.visitor_id)) {
      lines.push('金独轮车偷取巨大化：偷取后巨大化消失，变为四株花期的对应小作物；四格清空为基础状态，不额外减产。本次偷取消耗 1 次互动。');
      actionButtons.push({ type: 2, style: 3, label: '用金独轮车偷巨大化', custom_id: `visitfarm_steal:${ctx.visit.id}:${slot}` });
    } else {
      lines.push('巨大化作物只能由东道主采收；访客持有金独轮车时可以偷取，偷后变为四株花期的对应小作物。');
    }
  } else if (String(plot.stolen_by || '').trim()) {
    lines.push(`当前状态：${crop.name}（被<@${String(plot.stolen_by).trim()}>偷走了）`);
    lines.push('这株作物已经被偷光，需要东道主点击地块清理后重新种植。');
  } else if (Number(plot.weather_destroyed) === 1) {
    lines.push(`当前状态：${crop.name} 被暴雨摧毁`);
    lines.push('被摧毁的植物无法互动，需要东道主清理后重新种植。');
  } else if (Number(plot.dry_withered) === 1) {
    lines.push(`当前状态：${crop.name} 因持续干涸枯死`);
    lines.push('已经枯死的植物无法互动，需要东道主清理后重新种植。');
  } else {
    const waterTimes = parseFarmWaterTimes(plot.water_times);
    const plotLand = getFarmPlotLandForCrop(plot, ctx.land);
    const g = getFarmGrowthForPlot(crop, plot, now, ctx.land);
    const weedMask = Math.max(0, Math.trunc(Number(plot.weed_mask) || 0));
    const weedCount = getFarmEffectiveWeedCount(plotLand, weedMask);
    const weedBonusPct = parseFarmPlotLandSnapshot(plot.land_snapshot).weedBonusPct ?? 10;
    const dryRatePct = parseFarmPlotLandSnapshot(plot.land_snapshot).dryGrowthRatePct ?? 50;
    const fertMask = Math.max(0, Math.trunc(Number(plot.fert_mask) || 0));
    const fertPct = Math.max(0, Math.trunc(Number(plot.fert_yield_pct) || 0));
    lines.push(`当前状态：${FARM_STAGE_LABEL[g.stage]}${g.dry ? ` · 干涸（生长速度 ${dryRatePct}%）` : ''}${weedCount ? ` · 除草加成 +${Math.round(weedCount * weedBonusPct * 100) / 100}%${plotLand.autoWeed ? '（红土地自动满额）' : ''}` : ''}${fertPct ? ` · 肥料加成 +${fertPct}%` : ''}`);
    if (g.stageIndex >= 3) {
      lines.push('结果期作物只能由东道主采收，访客不能浇水、除草或施肥。');
      if ((Number(ctx.visit.remaining) || 0) <= 0) {
        lines.push(`本次拜访的 ${maxInteractions} 次互动已用完，无法偷菜。`);
      } else {
        const toolKinds = await listOwnedFarmToolKinds(env, guildId, ctx.visit.visitor_id).catch(() => new Set<string>());
        const hasGoldWheel = toolKinds.has('GOLDEN_WHEELBARROW');
        const hasWheel = hasGoldWheel || toolKinds.has('WHEELBARROW');
        if (hasWheel) {
          lines.push(hasGoldWheel
            ? `偷菜 · 使用金独轮车偷走该普通作物（持有即可，不消耗；普通作物仍回退到花期并减产${theftPenaltyPct}%）。金独轮车还可偷取巨大化作物。`
            : `偷菜 · 使用独轮手推车偷走该作物（持有即可，不消耗；偷后植物回退到花期并减产${theftPenaltyPct}%）`);
          actionButtons.push({ type: 2, style: 3, label: hasGoldWheel ? '用金独轮车偷菜' : '用手推车偷菜', custom_id: `visitfarm_steal:${ctx.visit.id}:${slot}` });
        } else {
          lines.push('偷菜需要独轮手推车或金独轮车：持有 1 个即可，不消耗；可在 /供销社 农具类别购买。');
        }
      }
    } else if ((Number(ctx.visit.remaining) || 0) <= 0) {
      lines.push(`本次拜访的 ${maxInteractions} 次互动已用完，冷却结束后重新使用 /拜访土地 可再次拜访。`);
    } else {
      const bit = 1 << g.stageIndex;
      const canWater = plotLand.needsWater && waterTimes[g.stageIndex] == null;
      const canWeed = !plotLand.autoWeed && !(weedMask & bit);
      const ownedFerts = await listOwnedFertilizers(env, guildId, ctx.visit.visitor_id).catch(() => []);
      const canFert = !(fertMask & bit) && ownedFerts.length > 0;
      if (canWater) {
        lines.push('浇水 · 帮东道主解除当前阶段干涸');
        actionButtons.push({ type: 2, style: 2, label: '帮忙浇水', custom_id: `visitfarm_action:${ctx.visit.id}:${slot}:water` });
      }
      if (canWeed) {
        lines.push(`除草 · 帮东道主的最终产量 +${weedBonusPct}%`);
        actionButtons.push({ type: 2, style: 2, label: '帮忙除草', custom_id: `visitfarm_action:${ctx.visit.id}:${slot}:weed` });
      }
      if (canFert) {
        lines.push('施肥 · 消耗你自己的 1 个肥料（每个生长阶段限一次任意肥料）');
        actionButtons.push({ type: 2, style: 2, label: '使用我的肥料', custom_id: `visitfarm_fert_menu:${ctx.visit.id}:${slot}` });
      } else if (!(fertMask & bit) && ownedFerts.length === 0) {
        lines.push('你的农具背包里没有可用肥料，无法帮忙施肥（可到 /供销社 购买）。');
      }
      if (!canWater && !canWeed && !canFert) lines.push('这株作物当前没有可帮忙的操作。');
    }
  }

  const components: any[] = [];
  if (actionButtons.length) components.push({ type: 1, components: actionButtons });
  components.push({ type: 1, components: [backBtn] });
  const embed = { title: `${slot + 1}号地 · ${crop.name}`, description: lines.join('\n').slice(0, 4000), color: FARM_SOIL_COLOR };
  return { embeds: [embed], components };
}

/** 访客选择自己的肥料给东道主作物施肥 */
export async function buildFarmVisitFertilizerMenu(env: Env, guildId: string, visitId: number, slot: number): Promise<{ embeds: any[]; components: any[] } | null> {
  const ctx = await loadVisitContext(env, guildId, visitId);
  if (!ctx) return null;
  const now = Date.now();
  await refreshVisitHost(env, guildId, ctx, now);
  const plot = await getFarmPlot(env.DB, guildId, ctx.visit.owner_id, slot);
  const crop = plot ? await getFarmCrop(env.DB, guildId, plot.crop_id) : null;
  const backBtn = { type: 2, style: 2, label: '返回植物', custom_id: `visitfarm_plot:${ctx.visit.id}:${slot}` };
  if (!plot || !crop) {
    return { embeds: [{ title: '使用肥料', description: '这块地现在没有可施肥的作物。', color: FARM_SOIL_COLOR }], components: [{ type: 1, components: [backBtn] }] };
  }
  const lines: string[] = [`东道主：<@${ctx.visit.owner_id}> · ${slot + 1}号地 · ${crop.name}`, `本次拜访剩余互动次数：**${Math.max(0, Number(ctx.visit.remaining) || 0)}/${getFarmVisitMaxInteractions(ctx.visit)}**`, '选择要用在东道主作物上的肥料（会消耗你自己的 1 个）：'];
  const components: any[] = [];
  if ((Number(ctx.visit.remaining) || 0) <= 0) {
    lines.push(`本次拜访的 ${getFarmVisitMaxInteractions(ctx.visit)} 次互动已用完，无法继续施肥。`);
  } else {
    const owned = await listOwnedFertilizers(env, guildId, ctx.visit.visitor_id).catch(() => []);
    if (!owned.length) lines.push('你的农具背包里没有可用肥料，可到 /供销社 购买。');
    else {
      if (ctx.land.fertilizerGrowthMultiplier !== 1) lines.push(`东道主的${ctx.land.name}：肥料加速生长效果为${ctx.land.fertilizerGrowthMultiplier === 0.25 ? '1/4' : ` ${ctx.land.fertilizerGrowthMultiplier} 倍`}，产量提升不变。`);
      for (let i = 0; i < owned.length && i < 20; i++) {
        const it = owned[i];
        const parts: string[] = [];
        const effectiveGrowthMinutes = getFarmFertilizerGrowthMinutes(ctx.land, it.growth_minutes);
        if (effectiveGrowthMinutes > 0) parts.push(`生长增快 ${effectiveGrowthMinutes} 分钟`);
        if (it.yield_pct > 0) parts.push(`产量提升 ${it.yield_pct}%`);
        lines.push(`· ${it.emoji ? it.emoji + ' ' : ''}${it.name}（持有 ×${it.quantity}）：${parts.join(' · ') || '未配置效果'}`);
      }
      const list = owned.slice(0, 20);
      for (let i = 0; i < list.length; i += 4) {
        components.push({ type: 1, components: list.slice(i, i + 4).map((it) => {
          const btn: any = { type: 2, style: 2, label: `施肥：${it.name}`.slice(0, 80), custom_id: `visitfarm_fert:${ctx.visit.id}:${slot}:${it.item_id}` };
          const m = /^<(a?):([^:]+):(\d+)>$/.exec(String(it.emoji || '').trim());
          if (m) btn.emoji = { animated: m[1] === 'a', name: m[2], id: m[3] };
          return btn;
        }) });
      }
    }
  }
  components.push({ type: 1, components: [backBtn] });
  return { embeds: [{ title: `帮 ${crop.name} 施肥`, description: lines.join('\n').slice(0, 4000), color: FARM_SOIL_COLOR }], components };
}

async function reserveVisitInteraction(env: Env, visitId: number, visitorId: string, guildId: string): Promise<number | null> {
  const row = await env.DB
    .prepare("UPDATE farm_visits SET remaining = remaining - 1, updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND visitor_id = ? AND remaining > 0 RETURNING remaining")
    .bind(visitId, guildId, visitorId)
    .first<{ remaining: number }>()
    .catch(() => null);
  return row ? Number(row.remaining) : null;
}

async function refundVisitInteraction(env: Env, visitId: number): Promise<void> {
  await env.DB
    .prepare("UPDATE farm_visits SET remaining = MIN(COALESCE((SELECT COALESCE(max_interactions, ?) FROM farm_visits WHERE id = ?), ?), remaining + 1), updated_at = datetime('now') WHERE id = ?")
    .bind(FARM_VISIT_INTERACTIONS, visitId, FARM_VISIT_INTERACTIONS, visitId)
    .run()
    .catch(() => null);
}

/** 访客帮忙浇水/除草；成功后扣 1 次拜访互动额度，失败退还 */
export async function performFarmVisitAction(env: Env, guildId: string, visitId: number, visitorId: string, slot: number, action: 'water' | 'weed'): Promise<{ ok: boolean; message: string }> {
  const ctx = await loadVisitContext(env, guildId, visitId);
  if (!ctx) return { ok: false, message: '拜访记录不存在，请重新使用 /拜访土地' };
  if (String(ctx.visit.visitor_id) !== String(visitorId)) return { ok: false, message: '只有发起本次拜访的人可以互动' };
  if (await isFarmerOffline(env.DB, guildId, ctx.visit.owner_id)) return { ok: false, message: FARM_OFFLINE_BLOCK_MESSAGE };
  const maxInteractions = getFarmVisitMaxInteractions(ctx.visit);
  if (!(Number(ctx.visit.remaining) > 0)) return { ok: false, message: `本次拜访的 ${maxInteractions} 次互动已用完，请等待冷却结束后重新拜访` };
  await refreshVisitHost(env, guildId, ctx);
  const ownerId = ctx.visit.owner_id;
  const plot = await getFarmPlot(env.DB, guildId, ownerId, slot);
  if (!plot) return { ok: false, message: '这块地没有作物' };
  if (Number(plot.giant_id) > 0) return { ok: false, message: '巨大化作物已合并为同一株并进入结果期，只能采收' };
  if (Number(plot.weather_destroyed) === 1) return { ok: false, message: '植物已被暴雨摧毁，请点击地块清理后重新种植' };
  if (Number(plot.dry_withered) === 1) return { ok: false, message: '植物因干涸枯死，请点击地块清理后重新种植' };
  const crop = await getFarmCrop(env.DB, guildId, plot.crop_id);
  if (!crop) return { ok: false, message: '这个作物的配置已被删除' };
  const now = Date.now();
  const plotLand = getFarmPlotLandForCrop(plot, ctx.land);
  const g = getFarmGrowthForPlot(crop, plot, now, ctx.land);
  if (g.stageIndex >= 3) return { ok: false, message: action === 'water' ? '结果期不能再浇水了' : '结果期不能再除草了' };
  const verb = action === 'water' ? '浇水' : '除草';
  let hostStatement: D1PreparedStatement;
  let actionMessage = '';
  if (action === 'water') {
    if (!plotLand.needsWater) return { ok: false, message: '这块地的作物快照无需浇水' };
    const parsed = parseFarmWaterTimes(plot.water_times);
    const waterTimes: Array<number | null> = [parsed[0] ?? null, parsed[1] ?? null, parsed[2] ?? null, parsed[3] ?? null];
    if (waterTimes[g.stageIndex] != null) return { ok: false, message: '这个阶段已经浇过水了' };
    waterTimes[g.stageIndex] = now;
    actionMessage = '已浇水，干涸状态解除';
    hostStatement = env.DB
      .prepare("UPDATE farm_plots SET water_times = ?, state_version = COALESCE(state_version, 0) + 1, updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND user_id = ? AND COALESCE(state_version, 0) = ? AND COALESCE(giant_id, 0) = 0 AND weather_destroyed = 0 AND dry_withered = 0 AND EXISTS (SELECT 1 FROM farm_visits WHERE id = ? AND guild_id = ? AND visitor_id = ? AND remaining > 0)")
      .bind(JSON.stringify(waterTimes), plot.id, guildId, ownerId, Math.max(0, Math.trunc(Number(plot.state_version) || 0)), visitId, guildId, visitorId);
  } else {
    if (plotLand.autoWeed) return { ok: false, message: '这块地的作物快照无需手动除草' };
    const mask = Math.max(0, Math.trunc(Number(plot.weed_mask) || 0));
    const bit = 1 << g.stageIndex;
    if (mask & bit) return { ok: false, message: '这个阶段已经除过草了' };
    const weedBonusPct = parseFarmPlotLandSnapshot(plot.land_snapshot).weedBonusPct ?? 10;
    actionMessage = `已除草，最终产量 +${weedBonusPct}%`;
    hostStatement = env.DB
      .prepare("UPDATE farm_plots SET weed_mask = weed_mask | ?, state_version = COALESCE(state_version, 0) + 1, updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND user_id = ? AND COALESCE(state_version, 0) = ? AND COALESCE(giant_id, 0) = 0 AND weather_destroyed = 0 AND dry_withered = 0 AND (weed_mask & ?) = 0 AND EXISTS (SELECT 1 FROM farm_visits WHERE id = ? AND guild_id = ? AND visitor_id = ? AND remaining > 0)")
      .bind(bit, plot.id, guildId, ownerId, Math.max(0, Math.trunc(Number(plot.state_version) || 0)), bit, visitId, guildId, visitorId);
  }
  const helpText = `给${slot + 1}号地的${crop.name}${verb}`;
  const visitStatement = env.DB
    .prepare("UPDATE farm_visits SET remaining = remaining - 1, activity_version = activity_version + 1, help_log = json_insert(COALESCE(help_log, '[]'), '$[#]', ?), activity_started_at = COALESCE(activity_started_at, datetime('now')), updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND visitor_id = ? AND remaining > 0 AND changes() = 1 RETURNING remaining")
    .bind(helpText, visitId, guildId, visitorId);
  let results: D1Result[];
  try {
    results = await env.DB.batch([hostStatement, visitStatement]);
  } catch (e) {
    console.error('[farmvisit] atomic care action error', e);
    return { ok: false, message: `${verb}失败，本次未扣除拜访次数，请稍后重试` };
  }
  const remainingRow = (results[1]?.results ?? [])[0] as { remaining?: number } | undefined;
  if (farmD1Changes(results[0]) < 1 || !remainingRow) {
    return { ok: false, message: '这株作物的状态已经变化，本次未扣除拜访次数，请刷新后重试' };
  }
  const remaining = Math.max(0, Number(remainingRow.remaining) || 0);
  return { ok: true, message: `已帮 <@${ctx.visit.owner_id}> 完成${verb}：${actionMessage}。本次拜访剩余互动次数：${remaining}/${maxInteractions}` };
}

/** 访客用自己的肥料给东道主作物施肥；成功后扣 1 次拜访互动额度，失败退还 */
export async function performFarmVisitFertilize(env: Env, guildId: string, visitId: number, visitorId: string, slot: number, itemId: number): Promise<{ ok: boolean; message: string }> {
  const ctx = await loadVisitContext(env, guildId, visitId);
  if (!ctx) return { ok: false, message: '拜访记录不存在，请重新使用 /拜访土地' };
  if (String(ctx.visit.visitor_id) !== String(visitorId)) return { ok: false, message: '只有发起本次拜访的人可以互动' };
  if (await isFarmerOffline(env.DB, guildId, ctx.visit.owner_id)) return { ok: false, message: FARM_OFFLINE_BLOCK_MESSAGE };
  const maxInteractions = getFarmVisitMaxInteractions(ctx.visit);
  if (!(Number(ctx.visit.remaining) > 0)) return { ok: false, message: `本次拜访的 ${maxInteractions} 次互动已用完，请等待冷却结束后重新拜访` };
  await refreshVisitHost(env, guildId, ctx);
  const remaining = await reserveVisitInteraction(env, visitId, visitorId, guildId);
  if (remaining == null) return { ok: false, message: `本次拜访的 ${maxInteractions} 次互动已用完，请等待冷却结束后重新拜访` };
  const res = await useFarmFertilizer(env, guildId, ctx.visit.owner_id, slot, itemId, visitorId);
  if (!res.ok) {
    await refundVisitInteraction(env, visitId);
    return { ok: false, message: res.message };
  }
  try {
    const pAfter = await getFarmPlot(env.DB, guildId, ctx.visit.owner_id, slot);
    const cAfter = pAfter ? await getFarmCrop(env.DB, guildId, pAfter.crop_id) : null;
    await recordVisitHelp(env, visitId, `给${slot + 1}号地的${cAfter?.name || '作物'}施肥`);
  } catch { /* 日志失败不影响互动结果 */ }
  return { ok: true, message: `已帮 <@${ctx.visit.owner_id}> 的作物使用你的肥料：${res.message}。本次拜访剩余互动次数：${remaining}/${maxInteractions}` };
}

/**
 * 访客使用独轮手推车 / 金独轮车偷菜（持有即可，不消耗）：
 * - 普通结果期作物：WHEELBARROW 或 GOLDEN_WHEELBARROW 均可偷；最终产量 ×0.5（东道主减产50%）；
 *   访客获得“偷前预计产量 − 偷后东道主保留预计产量”（至少1，直接进农场仓库）；
 *   偷完东道主预计最终产量 ≤1 时标记被偷光，否则回退到花期重新生长。
 * - 巨大化作物：仅 GOLDEN_WHEELBARROW 可偷；不额外减产，四格全部清空为干净的花期小作物，并删除巨大化记录；
 *   访客获得四颗对应作物的基础产量（4 × harvest_amount，直接进农场仓库）。
 * - 每次成功偷取消耗本次拜访 1 次互动；失败不扣。
 */
/**
 * 触发被伪装的土豆地雷：移除该颗地雷、按偷菜者余额扣除最多100资历（不足则扣到0），
 * 并立即把本次拜访剩余次数清零、把冷却起点设为现在。东道主真实作物不做任何修改。
 */
async function triggerFarmPotatoMine(
  env: Env,
  guildId: string,
  visitId: number,
  visitorId: string,
  ownerId: string,
  trap: FarmPotatoMineTrap,
  visitorOwnedKinds?: Set<string>,
): Promise<{ ok: boolean; message: string; mineTriggered?: boolean; mineFee?: number; herbicideTriggered?: boolean; herbicideUsed?: number }> {
  // 除草剂免疫：偷菜踩到地雷时若背包持有除草剂，自动消耗 1 个，免疫资历伤害与强制冷却；
  // 拆除对应这颗土豆地雷（伪装随之解除），但仍消耗本次偷菜 1 次互动并记入东道主来访消息。
  if (visitorOwnedKinds?.has('HERBICIDE_SPRAY')) {
    const remaining = await reserveVisitInteraction(env, visitId, visitorId, guildId);
    if (remaining == null) return { ok: false, message: '本次拜访的 4 次互动已用完，请等待冷却结束后重新拜访' };
    const used = await env.DB
      .prepare(
        `UPDATE farm_tool_inventory
            SET quantity = quantity - 1, updated_at = datetime('now')
          WHERE guild_id = ? AND user_id = ? AND quantity > 0
            AND item_id IN (SELECT id FROM seniority_shop_items WHERE guild_id = ? AND shop_key = 'farm' AND item_type = 'FARM_TOOL' AND UPPER(TRIM(tool_kind)) = 'HERBICIDE_SPRAY')
          RETURNING item_id, quantity`
      )
      .bind(guildId, visitorId, guildId)
      .first<{ item_id: number; quantity: number }>()
      .catch(() => null);
    if (used) {
      const removed = await env.DB
        .prepare("UPDATE farm_plots SET potato_mine = 0, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND slot = ? AND COALESCE(potato_mine, 0) = 1 RETURNING id")
        .bind(guildId, ownerId, trap.mineSlot)
        .first<{ id: number }>()
        .catch(() => null);
      if (!removed) {
        await addFarmToolInventory(env.DB, guildId, visitorId, Number(used.item_id), 1).catch(() => null);
        await refundVisitInteraction(env, visitId);
        return { ok: false, message: '这颗巨大化果实已经不在原地，请刷新土地后重试' };
      }
      await recordVisitMineClear(env, visitId, '使用除草剂拆除了你的土豆地雷');
      return {
        ok: true,
        herbicideTriggered: true,
        herbicideUsed: 1,
        message: `除草剂生效：消耗 1 个除草剂拆除了土豆地雷，伪装已解除，本次未损失资历。本次拜访剩余互动次数：${remaining}/${FARM_VISIT_INTERACTIONS}`,
      };
    }
    await refundVisitInteraction(env, visitId);
  }
  const removed = await env.DB
    .prepare("UPDATE farm_plots SET potato_mine = 0, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND slot = ? AND COALESCE(potato_mine, 0) = 1 RETURNING id")
    .bind(guildId, ownerId, trap.mineSlot)
    .first<{ id: number }>()
    .catch(() => null);
  if (!removed) return { ok: false, message: '这颗巨大化果实已经不在原地，请刷新土地后重试' };
  const balance = Math.max(0, Number(await getBalance(env.DB, guildId, visitorId).catch(() => 0)) || 0);
  let fee = Math.min(100, balance);
  let actual = 0;
  if (fee > 0) {
    const paid = await debit(env.DB, guildId, visitorId, fee, '踩到土豆地雷的医药费', 'FARM_POTATO_MINE', String(ownerId)).catch(() => ({ ok: false, balance: 0 }));
    if (paid.ok) actual = fee;
    else {
      // 并发扣款导致余额变化时按当前余额重试一次，仍不足100则扣到0。
      const latest = Math.max(0, Number(await getBalance(env.DB, guildId, visitorId).catch(() => 0)) || 0);
      fee = Math.min(100, latest);
      if (fee > 0) {
        const retry = await debit(env.DB, guildId, visitorId, fee, '踩到土豆地雷的医药费', 'FARM_POTATO_MINE', String(ownerId)).catch(() => ({ ok: false, balance: 0 }));
        if (retry.ok) actual = fee;
      }
    }
  }
  await env.DB
    .prepare("UPDATE farm_visits SET remaining = 0, activity_started_at = datetime('now'), updated_at = datetime('now') WHERE id = ? AND visitor_id = ?")
    .bind(visitId, visitorId)
    .run()
    .catch(() => null);
  return {
    ok: true,
    mineTriggered: true,
    mineFee: actual,
    message: `你被伪装的土豆地雷骗了！医药费-${actual}`,
  };
}

export async function performFarmVisitSteal(env: Env, guildId: string, visitId: number, visitorId: string, slot: number): Promise<{ ok: boolean; message: string; full?: boolean; stolen?: number; mineTriggered?: boolean; mineFee?: number; herbicideTriggered?: boolean; herbicideUsed?: number }> {
  const ctx = await loadVisitContext(env, guildId, visitId);
  if (!ctx) return { ok: false, message: '拜访记录不存在，请重新使用 /拜访土地' };
  if (String(ctx.visit.visitor_id) !== String(visitorId)) return { ok: false, message: '只有发起本次拜访的人可以互动' };
  if (await isFarmerOffline(env.DB, guildId, ctx.visit.owner_id)) return { ok: false, message: FARM_OFFLINE_BLOCK_MESSAGE };
  const maxInteractions = getFarmVisitMaxInteractions(ctx.visit);
  if (!(Number(ctx.visit.remaining) > 0)) return { ok: false, message: `本次拜访的 ${maxInteractions} 次互动已用完，请等待冷却结束后重新拜访` };
  const ownedKinds = await listOwnedFarmToolKinds(env, guildId, visitorId).catch(() => new Set<string>());
  const hasGoldWheelbarrow = ownedKinds.has('GOLDEN_WHEELBARROW');
  if (!hasGoldWheelbarrow && !ownedKinds.has('WHEELBARROW')) {
    return { ok: false, message: '你没有独轮手推车或金独轮车，无法偷菜（可在 /供销社 农具类别购买，持有即可，不消耗）' };
  }
  await refreshVisitHost(env, guildId, ctx);
  const ownerId = ctx.visit.owner_id;
  const [hostPlots, hostCrops] = await Promise.all([
    listFarmPlots(env.DB, guildId, ownerId),
    listFarmCrops(env.DB, guildId),
  ]);
  const mineTrap = getFarmPotatoMineTrapForSlot(hostPlots, hostCrops, slot);
  if (mineTrap) return await triggerFarmPotatoMine(env, guildId, visitId, visitorId, ownerId, mineTrap, ownedKinds);
  const plot = hostPlots.find((p) => Number(p.slot) === Number(slot));
  if (!plot) return { ok: false, message: '这块地没有作物' };

  // 金独轮车偷巨大化：拆回四株干净的花期小作物，不额外减产；访客获得四颗作物的基础产量之和
  if (Number(plot.giant_id) > 0) {
    if (!hasGoldWheelbarrow) return { ok: false, message: '巨大化作物需要金独轮车才能偷取' };
    const giantCrop = await getFarmCrop(env.DB, guildId, plot.crop_id);
    if (!giantCrop) return { ok: false, message: '这个作物的配置已被删除' };
    const giantStealMultiplier = getFarmVisitGiantStealMultiplier(ctx.visit);
    const giantReward = Math.max(0, Math.trunc(Math.max(0, Number(giantCrop.harvest_amount) || 0) * giantStealMultiplier));
    const giant = await env.DB
      .prepare('SELECT id, block_key, is_gold, is_gigantamax FROM farm_giants WHERE id = ? AND guild_id = ? AND user_id = ?')
      .bind(plot.giant_id, guildId, ownerId)
      .first<{ id: number; block_key: string; is_gold: number; is_gigantamax?: number }>()
      .catch(() => null);
    if (!giant) return { ok: false, message: '巨大化记录不存在，请刷新土地后重试' };
    if (Number(giant.is_gigantamax) === 1) return { ok: false, message: '这株极巨化作物受到保护，即使是金独轮车也无法偷取；只能由东道主采收。' };
    if (Number(giant.is_gold) === 1) return { ok: false, message: '这株金巨大化作物受到保护，无法被偷取；只能由东道主采收。' };
    const groupRes = await env.DB
      .prepare('SELECT id, slot, crop_id, giant_id, weather_destroyed, dry_withered, stolen_by, COALESCE(state_version, 0) AS state_version FROM farm_plots WHERE guild_id = ? AND user_id = ? AND giant_id = ? ORDER BY slot ASC')
      .bind(guildId, ownerId, plot.giant_id)
      .all<FarmPlot>();
    const giantGroup = groupRes.results ?? [];
    const giantSlots = giantGroup.map((r) => Number(r.slot));
    if (giantSlots.length !== 4 || giantGroup.some((p) => Number(p.crop_id) !== Number(giantCrop.id) || Number(p.weather_destroyed) === 1 || Number(p.dry_withered) === 1 || String(p.stolen_by || '').trim())) {
      return { ok: false, message: '这株巨大化作物的状态已经变化，请刷新土地后重试' };
    }
    const now = Date.now();
    const giantId = Number(plot.giant_id);
    const giantIds = giantGroup.map((p) => Number(p.id));
    const slotPlaceholders = giantSlots.map(() => '?').join(',');
    const matchClause = giantGroup.map(() => '(q.id = ? AND COALESCE(q.state_version, 0) = ? AND q.crop_id = ? AND q.weather_destroyed = 0 AND q.dry_withered = 0 AND TRIM(COALESCE(q.stolen_by, \'\')) = \'\')').join(' OR ');
    const matchBinds: Array<number | string> = [];
    for (const p of giantGroup) matchBinds.push(Number(p.id), Math.max(0, Math.trunc(Number(p.state_version) || 0)), Number(p.crop_id));
    const stealEntry = { slot, crop: giantCrop.name, reduced: false, after: 0, giant: true, slots: giantSlots, taken: giantReward };
    try {
      const guardedUpdate = env.DB
        .prepare(
          `UPDATE farm_plots
              SET giant_id = 0,
                  weed_mask = 0,
                  water_times = '[]',
                  weather_sun_events = '[]',
                  weather_harvest_mult = 1,
                  weather_storm_hit = 0,
                  weather_destroyed = 0,
                  force_fruiting = 0,
                  fert_mask = 0,
                  fert_yield_pct = 0,
                  fert_boost_events = '[]',
                  dry_mask = 0,
                  dry_withered = 0,
                  flowering_reset_at = ?,
                  stolen_by = '',
                  state_version = COALESCE(state_version, 0) + 1,
                  updated_at = datetime('now')
            WHERE guild_id = ? AND user_id = ? AND giant_id = ? AND id IN (${giantIds.map(() => '?').join(',')})
              AND EXISTS (SELECT 1 FROM farm_giants WHERE id = ? AND guild_id = ? AND user_id = ? AND COALESCE(is_gold, 0) = 0 AND COALESCE(is_gigantamax, 0) = 0)
              AND EXISTS (SELECT 1 FROM farm_visits WHERE id = ? AND guild_id = ? AND visitor_id = ? AND remaining > 0)
              AND (SELECT COUNT(*) FROM farm_plots q WHERE q.guild_id = ? AND q.user_id = ? AND q.giant_id = ? AND (${matchClause})) = 4
            RETURNING slot`
        )
        .bind(now, guildId, ownerId, giantId, ...giantIds, giantId, guildId, ownerId, visitId, guildId, visitorId, guildId, ownerId, giantId, ...matchBinds);
      const visitUpdate = env.DB
        .prepare("UPDATE farm_visits SET remaining = remaining - 1, activity_version = activity_version + 1, steal_log = json_insert(COALESCE(steal_log, '[]'), '$[#]', ?), activity_started_at = COALESCE(activity_started_at, datetime('now')), updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND visitor_id = ? AND remaining > 0 AND changes() = 4 RETURNING remaining")
        .bind(JSON.stringify(stealEntry), visitId, guildId, visitorId);
      const clearBuffs = env.DB
        .prepare(
          `DELETE FROM farm_plot_buffs
            WHERE guild_id = ? AND user_id = ? AND slot IN (${slotPlaceholders})
              AND NOT EXISTS (SELECT 1 FROM farm_plots WHERE guild_id = ? AND user_id = ? AND giant_id = ?)`
        )
        .bind(guildId, ownerId, ...giantSlots, guildId, ownerId, giantId);
      const deleteGiant = env.DB
        .prepare(
          `DELETE FROM farm_giants
            WHERE id = ? AND guild_id = ? AND user_id = ?
              AND NOT EXISTS (SELECT 1 FROM farm_plots WHERE guild_id = ? AND user_id = ? AND giant_id = ?)`
        )
        .bind(giantId, guildId, ownerId, guildId, ownerId, giantId);
      const resetRolls = env.DB
        .prepare(
          `DELETE FROM farm_giant_rolls
            WHERE guild_id = ? AND user_id = ? AND block_key = ?
              AND NOT EXISTS (SELECT 1 FROM farm_plots WHERE guild_id = ? AND user_id = ? AND giant_id = ?)`
        )
        .bind(guildId, ownerId, String(giant.block_key || ''), guildId, ownerId, giantId);
      const addReward = env.DB
        .prepare(
          `INSERT INTO farm_inventory (guild_id, user_id, crop_id, quantity, updated_at)
           SELECT ?, ?, ?, ?, datetime('now') WHERE changes() = 1
           ON CONFLICT(guild_id, user_id, crop_id) DO UPDATE SET
             quantity = farm_inventory.quantity + excluded.quantity,
             updated_at = datetime('now')`
        )
        .bind(guildId, visitorId, giantCrop.id, giantReward);
      const batchResults = await env.DB.batch([guardedUpdate, visitUpdate, ...(giantReward > 0 ? [addReward] : []), clearBuffs, deleteGiant, resetRolls]);
      const remainingRow = (batchResults[1]?.results ?? [])[0] as { remaining?: number } | undefined;
      if (farmD1Changes(batchResults[0]) < 4 || !remainingRow) {
        return { ok: false, message: '这株巨大化作物的状态已经变化，偷取失败，本次未扣除拜访次数' };
      }
      const remaining = Math.max(0, Number(remainingRow.remaining) || 0);
      const slotText = giantSlots.map((s) => `${s + 1}号地`).join('、');
      return {
        ok: true,
        stolen: giantReward,
        message: `偷取成功：用金独轮车偷走了 <@${ownerId}> 的${slotText}巨大化${giantCrop.name}，获得 ${giantCrop.name} ×${giantReward}（已放入你的农场仓库）；四格已变为四株花期的${giantCrop.name}（清空为基础状态，不额外减产）。本次拜访剩余互动次数：${remaining}/${maxInteractions}`,
      };
    } catch (e) {
      console.error('[farmvisit] golden wheelbarrow giant steal error', e);
      return { ok: false, message: '偷取巨大化作物失败，请稍后重试' };
    }
  }

  if (String(plot.stolen_by || '').trim()) return { ok: false, message: '这株作物已经被偷光了' };
  if (Number(plot.weather_destroyed) === 1) return { ok: false, message: '植物已被暴雨摧毁，无法偷取' };
  if (Number(plot.dry_withered) === 1) return { ok: false, message: '植物因干涸枯死，无法偷取' };
  const crop = await getFarmCrop(env.DB, guildId, plot.crop_id);
  if (!crop) return { ok: false, message: '这个作物的配置已被删除' };
  const now = Date.now();
  const g = getFarmGrowthForPlot(crop, plot, now, ctx.land);
  if (g.stageIndex < 3) return { ok: false, message: '只能偷取结果期的植物' };

  const penaltyPct = getFarmVisitTheftPenaltyPct(ctx.visit);
  const plotLand = getFarmPlotLandForCrop(plot, ctx.land);
  const mult = normalizeFarmWeatherHarvestMultiplier(plot.weather_harvest_mult);
  const newMult = Math.round(mult * (1 - penaltyPct / 100) * 1000000) / 1000000;
  const buff = await getFarmPlotBuff(env.DB, guildId, ownerId, slot);
  const hasCompost = hasFarmCompostBuff(buff);
  const compostPct = getFarmCompostBonusPct(buff);
  const harvestCtxBase = {
    weedCount: getFarmEffectiveWeedCount(plotLand, plot.weed_mask),
    weedBonusPct: parseFarmPlotLandSnapshot(plot.land_snapshot).weedBonusPct ?? 10,
    compost: hasCompost,
    compostBonusPct: hasCompost ? compostPct : undefined,
    fertilizerPct: Number(plot.fert_yield_pct) || 0,
  };
  const beforeAmount = getFarmHarvestAmount(crop, plotLand, { ...harvestCtxBase, weatherMultiplier: mult });
  const afterAmount = getFarmHarvestAmount(crop, plotLand, { ...harvestCtxBase, weatherMultiplier: newMult });
  const full = afterAmount <= 1;
  // 访客所得：普通偷菜拿走东道主损失的那部分预计产量；整株偷光则拿走偷前预计产量
  const stolenAmount = Math.max(1, full ? beforeAmount : beforeAmount - afterAmount);
  const version = Math.max(0, Math.trunc(Number(plot.state_version) || 0));
  const stealEntry = { slot, crop: crop.name, reduced: !full, reducedPct: penaltyPct, after: afterAmount, taken: stolenAmount };
  const hostUpdate = full
    ? env.DB
        .prepare("UPDATE farm_plots SET weather_harvest_mult = ?, weather_destroyed = 1, stolen_by = ?, state_version = COALESCE(state_version, 0) + 1, updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND user_id = ? AND crop_id = ? AND COALESCE(giant_id, 0) = 0 AND COALESCE(state_version, 0) = ? AND weather_destroyed = 0 AND dry_withered = 0 AND TRIM(COALESCE(stolen_by, '')) = '' AND EXISTS (SELECT 1 FROM farm_visits WHERE id = ? AND guild_id = ? AND visitor_id = ? AND remaining > 0)")
        .bind(newMult, visitorId, plot.id, guildId, ownerId, crop.id, version, visitId, guildId, visitorId)
    : env.DB
        .prepare("UPDATE farm_plots SET weather_harvest_mult = ?, flowering_reset_at = ?, force_fruiting = 0, stolen_by = '', state_version = COALESCE(state_version, 0) + 1, updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND user_id = ? AND crop_id = ? AND COALESCE(giant_id, 0) = 0 AND COALESCE(state_version, 0) = ? AND weather_destroyed = 0 AND dry_withered = 0 AND TRIM(COALESCE(stolen_by, '')) = '' AND EXISTS (SELECT 1 FROM farm_visits WHERE id = ? AND guild_id = ? AND visitor_id = ? AND remaining > 0)")
        .bind(newMult, now, plot.id, guildId, ownerId, crop.id, version, visitId, guildId, visitorId);
  const visitUpdate = env.DB
    .prepare("UPDATE farm_visits SET remaining = remaining - 1, activity_version = activity_version + 1, steal_log = json_insert(COALESCE(steal_log, '[]'), '$[#]', ?), activity_started_at = COALESCE(activity_started_at, datetime('now')), updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND visitor_id = ? AND remaining > 0 AND changes() = 1 RETURNING remaining")
    .bind(JSON.stringify(stealEntry), visitId, guildId, visitorId);
  const addReward = env.DB
    .prepare(
      `INSERT INTO farm_inventory (guild_id, user_id, crop_id, quantity, updated_at)
       SELECT ?, ?, ?, ?, datetime('now') WHERE changes() = 1
       ON CONFLICT(guild_id, user_id, crop_id) DO UPDATE SET
         quantity = farm_inventory.quantity + excluded.quantity,
         updated_at = datetime('now')`
    )
    .bind(guildId, visitorId, crop.id, stolenAmount);
  let results: D1Result[];
  try {
    results = await env.DB.batch([hostUpdate, visitUpdate, addReward]);
  } catch (e) {
    console.error('[farmvisit] steal update error', e);
    return { ok: false, message: '偷菜失败，本次未扣除拜访次数，请稍后重试' };
  }
  const remainingRow = (results[1]?.results ?? [])[0] as { remaining?: number } | undefined;
  if (farmD1Changes(results[0]) < 1 || !remainingRow) {
    return { ok: false, message: '这株作物状态已经变化，偷菜失败，本次未扣除拜访次数' };
  }
  const remaining = Math.max(0, Number(remainingRow.remaining) || 0);
  if (full) {
    return { ok: true, full: true, stolen: stolenAmount, message: `偷菜成功：从 <@${ownerId}> 的${slot + 1}号地偷走了${crop.name} ×${stolenAmount}（已放入你的农场仓库）；东道主这株作物已被偷光，土地标注“被<@${visitorId}>偷走了”。本次拜访剩余互动次数：${remaining}/${maxInteractions}` };
  }
  return { ok: true, full: false, stolen: stolenAmount, message: `偷菜成功：从 <@${ownerId}> 的${slot + 1}号地偷走了${crop.name} ×${stolenAmount}（已放入你的农场仓库）；植物回退到花期并减产${penaltyPct}%（偷后东道主预计收成 ${afterAmount}）。本次拜访剩余互动次数：${remaining}/${maxInteractions}` };
}
