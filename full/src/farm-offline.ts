import { commitRequired } from './settlement';
import { parseFarmFertBoostEvents } from './farm/growth';
import { farmOfflineRewardRuleText } from './farm-offline-text';
/** FS农场 · 离线模式：冻结成长/天气，按开启时的配置快照周期结算基础产量 */
import type { Env } from './types';
import { getFarmGameConfig } from './farm-config';

export const FARM_OFFLINE_PERIOD_MS = 2 * 60 * 60 * 1000;
/** 网页端关闭时至少离线30分钟才弹窗提示 */
export const FARM_OFFLINE_WEB_POPUP_MIN_MS = 30 * 60 * 1000;
export const FARM_OFFLINE_BLOCK_MESSAGE = '离线模式中：作物已暂停生长，只能查看，暂时无法进行田地播种、照料、采收、换地或访客互动；请先关闭离线模式。';

export interface FarmOfflineStatus {
  active: boolean;
  startedAt: number | null;
}

export interface FarmOfflineReward {
  cropId: number;
  name: string;
  quantity: number;
}

export interface FarmOfflineToggleResult {
  ok: boolean;
  active: boolean;
  message: string;
  startedAt?: number | null;
  durationMs?: number;
  periods?: number;
  rewards?: FarmOfflineReward[];
  rewardText?: string;
  showPopup?: boolean;
  /** 开启离线模式时返回的完整收益规则，供 Discord 等调用方按需追加展示。 */
  rewardRuleText?: string;
}

export async function getFarmOfflineStatus(db: D1Database, guildId: string, userId: string, prefetchedPlayer?: { offline_mode?: number; offline_started_at?: number | null } | null): Promise<FarmOfflineStatus> {
  const row = prefetchedPlayer !== undefined
    ? prefetchedPlayer
    : await db.prepare('SELECT offline_mode, offline_started_at FROM farm_players WHERE guild_id = ? AND user_id = ?').bind(guildId, userId).first<{ offline_mode?: number; offline_started_at?: number | null }>();
  const active = Number(row?.offline_mode) === 1 && Number(row?.offline_started_at) > 0;
  return { active, startedAt: active ? Number(row?.offline_started_at) : null };
}

export async function isFarmerOffline(db: D1Database, guildId: string, userId: string): Promise<boolean> {
  return (await getFarmOfflineStatus(db, guildId, userId)).active;
}

/** 离线期间读取作物成长用的有效时间：冻结在开启时刻 */
export function effectiveFarmNow(status: FarmOfflineStatus, realNowMs: number = Date.now()): number {
  return status.active && status.startedAt ? status.startedAt : realNowMs;
}

export function formatFarmOfflineDuration(durationMs: number): { hours: number; minutes: number } {
  const totalMinutes = Math.floor(Math.max(0, Number(durationMs) || 0) / 60000);
  return { hours: Math.floor(totalMinutes / 60), minutes: totalMinutes % 60 };
}

export function formatFarmOfflineReward(rewards: FarmOfflineReward[]): string {
  const parts = rewards.filter((r) => r.quantity > 0).map((r) => `${r.name}×${r.quantity}`);
  return parts.length ? parts.join('、') : '无';
}

/**
 * 计算本次离线收益。只看普通地块（COALESCE(giant_id,0)=0）：巨大化/极巨化（普通、金、极巨化）
 * 不计入产量；每格按作物的种子基础 harvest_amount 计，再按 floor(基础总量 × 周期数 × yieldPct ÷ 100)
 * 累计向下取整。已被摧毁/枯死/偷光的残留地块不产出。
 */
export async function calculateFarmOfflineRewards(env: Env, guildId: string, userId: string, periods: number, yieldPct: number = 50): Promise<FarmOfflineReward[]> {
  const n = Math.max(0, Math.floor(Number(periods) || 0));
  if (n <= 0) return [];
  const rawYield = Number(yieldPct);
  const pct = Number.isFinite(rawYield) && rawYield >= 0 ? Math.min(100000, rawYield) : 50;
  const res = await env.DB
    .prepare("SELECT p.crop_id AS crop_id, c.name AS name, c.harvest_amount AS harvest_amount, COUNT(*) AS plot_count FROM farm_plots p JOIN farm_crops c ON c.id = p.crop_id AND c.guild_id = p.guild_id WHERE p.guild_id = ? AND p.user_id = ? AND COALESCE(p.weather_destroyed, 0) = 0 AND COALESCE(p.dry_withered, 0) = 0 AND COALESCE(p.stolen_by, '') = '' AND COALESCE(p.giant_id, 0) = 0 GROUP BY p.crop_id, c.name, c.harvest_amount ORDER BY p.crop_id ASC")
    .bind(guildId, userId)
    .all<{ crop_id: number; name: string; harvest_amount: number; plot_count: number }>();
  const out: FarmOfflineReward[] = [];
  for (const r of res.results ?? []) {
    const base = Math.max(0, Math.trunc(Number(r.harvest_amount) || 0)) * Math.max(0, Math.trunc(Number(r.plot_count) || 0));
    const quantity = Math.floor((base * n * pct) / 100);
    if (quantity > 0) out.push({ cropId: Number(r.crop_id), name: String(r.name || `作物#${r.crop_id}`), quantity });
  }
  return out;
}

function parseNumberArray(raw: unknown): Array<number | null> {
  try {
    const a = typeof raw === 'string' ? JSON.parse(raw || '[]') : raw;
    if (!Array.isArray(a)) return [];
    return a.map((v) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v)));
  } catch { return []; }
}

function sqlUtcFromMs(ms: number): string {
  return new Date(ms).toISOString().replace('T', ' ').replace(/Z$/, '');
}

function shiftArray(raw: unknown, deltaMs: number): string {
  const arr = parseNumberArray(raw).map((v) => (v == null ? null : v + deltaMs));
  return JSON.stringify(arr);
}

function shiftEvents(raw: unknown, deltaMs: number): string {
  return JSON.stringify(parseFarmFertBoostEvents(raw).map((e) => ({ ...e, at: e.at + deltaMs })));
}

/** 开关离线模式：开启时记录配置快照；关闭时基础数据读取失败直接抛错，只有奖励查询、地块查询、时间线恢复全部成功才在同一 batch 中关闭并发收益 */
export async function toggleFarmOffline(env: Env, guildId: string, userId: string, nowMs: number = Date.now()): Promise<FarmOfflineToggleResult> {
  const status = await getFarmOfflineStatus(env.DB, guildId, userId);
  const player = await env.DB.prepare('SELECT user_id, offline_period_ms, offline_yield_pct, offline_popup_min_ms FROM farm_players WHERE guild_id = ? AND user_id = ?').bind(guildId, userId).first<{ user_id: string; offline_period_ms?: number | null; offline_yield_pct?: number | null; offline_popup_min_ms?: number | null }>();
  if (!player) return { ok: false, active: false, message: '请先认领土地，再使用离线模式。' };
  if (!status.active) {
    const now = Math.trunc(nowMs);
    const cfg = await getFarmGameConfig(env.DB, guildId);
    const periodMs = Math.max(1, Math.trunc(cfg.offlinePeriodMinutes)) * 60000;
    const popupMs = Math.max(0, Math.trunc(cfg.offlinePopupMinMinutes)) * 60000;
    const upd = await env.DB.prepare("UPDATE farm_players SET offline_mode = 1, offline_started_at = ?, offline_period_ms = ?, offline_yield_pct = ?, offline_popup_min_ms = ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND COALESCE(offline_mode, 0) = 0 RETURNING offline_started_at").bind(now, periodMs, cfg.offlineYieldPct, popupMs, guildId, userId).first<{ offline_started_at: number }>();
    if (!upd) return { ok: false, active: false, message: '离线模式状态已变化，请重试。' };
    const periodText = cfg.offlinePeriodMinutes % 60 === 0 ? `${cfg.offlinePeriodMinutes / 60}小时` : `${cfg.offlinePeriodMinutes}分钟`;
    return {
      ok: true,
      active: true,
      startedAt: Number(upd.offline_started_at),
      rewardRuleText: farmOfflineRewardRuleText(cfg),
      message: `离线模式已开启：作物暂停生长，天气变动对田地失效；每满${periodText}按有效在土作物的种子基础产量累计${cfg.offlineYieldPct}%离线收益（巨大化、极巨化不计入），关闭时一次性发放。`,
    };
  }

  const startedAt = Number(status.startedAt) || 0;
  const endAt = Math.max(startedAt, Math.trunc(nowMs));
  const durationMs = Math.max(0, endAt - startedAt);
  const rawPeriod = Number(player.offline_period_ms);
  const periodMs = Number.isFinite(rawPeriod) && rawPeriod > 0 ? Math.trunc(rawPeriod) : FARM_OFFLINE_PERIOD_MS;
  const rawYield = Number(player.offline_yield_pct);
  const yieldPct = Number.isFinite(rawYield) && rawYield >= 0 ? rawYield : 50;
  const rawPopup = Number(player.offline_popup_min_ms);
  const popupMs = player.offline_popup_min_ms != null && Number.isFinite(rawPopup) && rawPopup >= 0 ? Math.trunc(rawPopup) : FARM_OFFLINE_WEB_POPUP_MIN_MS;
  const periods = Math.floor(durationMs / periodMs);
  // 奖励与地块查询均不允许 catch 成空结果；读取失败会向上抛出，关闭 batch 不会执行。
  const rewards = await calculateFarmOfflineRewards(env, guildId, userId, periods, yieldPct);
  const rewardText = formatFarmOfflineReward(rewards);
  const plots = await env.DB.prepare('SELECT id, state_version, slot, planted_at, water_times, weather_sun_events, fert_boost_events, flowering_reset_at FROM farm_plots WHERE guild_id = ? AND user_id = ? ORDER BY slot ASC').bind(guildId, userId).all<any>();
  const stmts: D1PreparedStatement[] = [
    env.DB.prepare("UPDATE farm_players SET offline_mode = 0, offline_started_at = NULL, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND offline_mode = 1 AND offline_started_at = ? AND (SELECT COUNT(*) FROM farm_plots WHERE guild_id = ? AND user_id = ?) = ? RETURNING user_id").bind(guildId, userId, startedAt, guildId, userId, plots.results.length),
  ];
  // 后续所有写入仅在刚才的条件关闭确实命中时执行；整批为同一事务。
  for (const p of plots.results ?? []) {
    const plantedMs = Date.parse(String(p.planted_at || '').replace(' ', 'T') + (String(p.planted_at || '').includes('Z') ? '' : 'Z'));
    const newPlanted = Number.isFinite(plantedMs) ? sqlUtcFromMs(plantedMs + durationMs) : String(p.planted_at || '');
    const resetAt = Number(p.flowering_reset_at) > 0 ? Number(p.flowering_reset_at) + durationMs : Number(p.flowering_reset_at) || 0;
    stmts.push(env.DB.prepare("UPDATE farm_plots SET planted_at = ?, water_times = ?, weather_sun_events = ?, fert_boost_events = ?, flowering_reset_at = ?, state_version = COALESCE(state_version, 0) + 1, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND slot = ? AND id = ? AND COALESCE(state_version,0) = ?")
      .bind(newPlanted, shiftArray(p.water_times, durationMs), shiftArray(p.weather_sun_events, durationMs), shiftEvents(p.fert_boost_events, durationMs), resetAt, guildId, userId, Number(p.slot), Number(p.id), Number(p.state_version)||0));
  }
  for (const r of rewards) {
    if (!(r.quantity > 0)) continue;
    stmts.push(env.DB.prepare("INSERT INTO farm_inventory (guild_id, user_id, crop_id, quantity, updated_at) SELECT ?, ?, ?, ?, datetime('now') WHERE 1 ON CONFLICT(guild_id, user_id, crop_id) DO UPDATE SET quantity = farm_inventory.quantity + excluded.quantity, updated_at = datetime('now')")
      .bind(guildId, userId, r.cropId, r.quantity));
  }
  stmts.push(env.DB.prepare("INSERT INTO farm_offline_sessions (guild_id, user_id, started_at, ended_at, duration_ms, periods, reward_json) SELECT ?, ?, ?, ?, ?, ?, ?")
    .bind(guildId, userId, startedAt, endAt, durationMs, periods, JSON.stringify(rewards)));
  let results: D1Result[];
  try {
    const committed = await commitRequired(env.DB, stmts);
    if (!committed) return {ok:false,active:await isFarmerOffline(env.DB,guildId,userId),message:'离线模式或地块已变化，请刷新后重试'};
    results = committed;
  } catch (e) {
    console.error('[farm offline] close batch error', e);
    return { ok: false, active: true, message: '关闭离线模式失败，状态未改变，请稍后重试。' };
  }
  const changed = (results[0]?.results ?? []) as Array<{ user_id?: string }>;
  if (!changed.length) return { ok: false, active: true, message: '离线模式状态已变化，请重试。' };
  const { hours, minutes } = formatFarmOfflineDuration(durationMs);
  return {
    ok: true,
    active: false,
    startedAt: null,
    durationMs,
    periods,
    rewards,
    rewardText,
    showPopup: durationMs >= popupMs,
    message: `离线模式关闭；你离线了${hours}小时${minutes}分钟，离线模式收益：${rewardText}`,
  };
}
