/** FS农场 · 天气配置、轮换、事件与结算。 */
import { FarmGameConfig, getFarmGameConfig, parseFarmPlotLandSnapshot } from '../farm-config';
import { Env } from '../types';
import { FarmCrop, listFarmCrops } from './crops';
import { FARM_LANDS, FarmLandDef, farmD1Changes, getFarmLand } from './foundation';
import { FarmPlot, FarmPlotBuff, getFarmCompostBonusPct, getFarmEffectiveWeedCount, getFarmGrowthForPlot, getFarmHarvestAmount, getFarmPlotLandForCrop, normalizeFarmWeatherHarvestMultiplier, parseFarmSunBonusPcts, parseFarmSunEvents, parseFarmWaterTimes } from './growth';
import { attachWeatherEffects } from './tech-effects';
import { isFarmWeatherAffectableStage } from './ornamental';
import { applyFarmFoodYieldMultiplier } from './food-effects';
// ---------------- FS农场 · 天气系统 ----------------

export type FarmWeatherKey = 'sunny' | 'cloudy' | 'light_rain' | 'storm' | 'manure_rain';

export interface FarmWeatherDef {
  key: FarmWeatherKey;
  name: string;
  effectText: string;
}

export const FARM_WEATHERS: FarmWeatherDef[] = [
  { key: 'sunny', name: '晴天', effectText: '植物生长速度加50%' },
  { key: 'cloudy', name: '多云', effectText: '无效果' },
  { key: 'light_rain', name: '小雨', effectText: '植物无需浇水' },
  { key: 'storm', name: '暴雨', effectText: '植物收成减少50%' },
  { key: 'manure_rain', name: '大粪雨', effectText: '所有植物直接成长到结果期，同时收成提高1000%' },
];

export const FARM_WEATHER_DEFAULT_ROTATION_MINUTES = 60;
/** 收音机下一次天气预报出错的概率（0.1 = 10%）；出错时必定报成另一种天气。 */
export const FARM_RADIO_FORECAST_ERROR_RATE = 0.1;
export const FARM_WEATHER_DEFAULT_WEIGHTS: Record<FarmWeatherKey, number> = {
  sunny: 20,
  cloudy: 20,
  light_rain: 20,
  storm: 20,
  manure_rain: 20,
};

export function getFarmWeatherDef(key: unknown, tuning?: FarmGameConfig | null): FarmWeatherDef {
  const k = String(key ?? '').trim();
  const base = FARM_WEATHERS.find((w) => w.key === k) || FARM_WEATHERS[1];
  if (!tuning) return base;
  if (base.key === 'sunny') {
    const pct = Number(tuning.sunnyGrowthBonusPct);
    return { ...base, effectText: `植物生长速度${pct >= 0 ? '+' : ''}${pct}%` };
  }
  if (base.key === 'storm') {
    return { ...base, effectText: `植物收成减少${tuning.stormYieldPenaltyPct}%` };
  }
  if (base.key === 'manure_rain') {
    return { ...base, effectText: `所有植物直接成长到结果期，同时收成提高${tuning.manureRainYieldBonusPct}%` };
  }
  return base;
}

function normalizeFarmWeatherWeights(raw: unknown): Record<FarmWeatherKey, number> {
  let obj: any = raw;
  if (typeof raw === 'string') {
    try { obj = JSON.parse(raw || '{}'); } catch { obj = {}; }
  }
  const out: Record<FarmWeatherKey, number> = { ...FARM_WEATHER_DEFAULT_WEIGHTS };
  if (obj && typeof obj === 'object') {
    for (const w of FARM_WEATHERS) {
      const n = Number(obj[w.key]);
      if (Number.isFinite(n) && n >= 0) out[w.key] = Math.min(1000000, Math.floor(n));
    }
  }
  return out;
}

export interface FarmWeatherConfig {
  guild_id?: string;
  rotation_minutes: number;
  weights: Record<FarmWeatherKey, number>;
  updated_at?: string;
}

export interface FarmWeatherState {
  guild_id: string;
  current_weather: string;
  /** 预先生成的下一场天气（到点直接切换为它）；旧记录为空时自动补齐 */
  next_weather?: string;
  next_switch_at: number;
  last_switch_at: number | null;
  updated_at?: string;
}

function isKnownFarmWeatherKey(raw: unknown): raw is FarmWeatherKey {
  const k = String(raw ?? '').trim();
  return FARM_WEATHERS.some((w) => w.key === k);
}

/**
 * 收音机天气预报：90% 报出真实下一场天气；10% 出错，报成另一种天气。
 * rand 可注入以便测试；一次预报只调用它两次（是否出错、出错时选哪一种）。
 */
export function getFarmRadioForecast(actualNext: FarmWeatherDef, rand: () => number = Math.random, errorReductionPct: number = 0): FarmWeatherDef {
  const actual = isKnownFarmWeatherKey(actualNext?.key) ? actualNext : getFarmWeatherDef('cloudy');
  const roll = Math.max(0, Math.min(0.999999999, Number(rand()) || 0));
  const errorRate = Math.max(0, FARM_RADIO_FORECAST_ERROR_RATE - Math.max(0, Number(errorReductionPct) || 0) / 100);
  if (roll >= errorRate) return actual;
  const wrongPool = FARM_WEATHERS.filter((w) => w.key !== actual.key);
  const pickRoll = Math.max(0, Math.min(0.999999999, Number(rand()) || 0));
  return wrongPool[Math.min(wrongPool.length - 1, Math.floor(pickRoll * wrongPool.length))];
}

/** 天气详情统一文案：拥有收音机时在末尾括号内附加下一次天气。 */
export function buildFarmWeatherDetailLine(info: FarmWeatherInfo, hasRadio: boolean, rand: () => number = Math.random, errorReductionPct: number = 0): string {
  let line = `当前天气：${info.weather.name}（${info.weather.effectText}）`;
  if (hasRadio) {
    const actualNext = info.nextWeather && isKnownFarmWeatherKey(info.nextWeather.key) ? info.nextWeather : getFarmWeatherDef('cloudy');
    const forecast = getFarmRadioForecast(actualNext, rand, errorReductionPct);
    line += `（下次天气：${forecast.name}）`;
  }
  return line;
}

export async function getFarmWeatherConfig(db: D1Database, guildId: string): Promise<FarmWeatherConfig> {
  const row = await db
    .prepare('SELECT guild_id, rotation_minutes, weights, updated_at FROM farm_weather_config WHERE guild_id = ?')
    .bind(guildId)
    .first<{ guild_id: string; rotation_minutes: number; weights: string; updated_at?: string }>();
  if (!row) {
    return { rotation_minutes: FARM_WEATHER_DEFAULT_ROTATION_MINUTES, weights: { ...FARM_WEATHER_DEFAULT_WEIGHTS } };
  }
  return {
    guild_id: row.guild_id,
    rotation_minutes: Math.max(1, Math.trunc(Number(row.rotation_minutes) || FARM_WEATHER_DEFAULT_ROTATION_MINUTES)),
    weights: normalizeFarmWeatherWeights(row.weights),
    updated_at: row.updated_at,
  };
}

export async function saveFarmWeatherConfig(
  env: Env,
  guildId: string,
  input: { rotation_minutes: number; weights: Record<string, number> }
): Promise<{ ok: boolean; error?: string }> {
  const rotation = Math.trunc(Number(input.rotation_minutes));
  if (!Number.isFinite(rotation) || rotation < 1 || rotation > 43200) return { ok: false, error: '轮换时间须为 1-43200 的整数分钟' };
  const weights: Record<FarmWeatherKey, number> = { ...FARM_WEATHER_DEFAULT_WEIGHTS };
  let total = 0;
  for (const w of FARM_WEATHERS) {
    const n = Number((input.weights || {})[w.key]);
    if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0 || n > 1000000) return { ok: false, error: `「${w.name}」权重须为 0-1000000 的整数` };
    weights[w.key] = n;
    total += n;
  }
  if (total <= 0) return { ok: false, error: '至少一种天气的权重要大于 0' };
  const now = Date.now();
  const nextAt = now + rotation * 60000;
  const nextWeather = pickWeightedFarmWeather(weights);
  await env.DB
    .prepare("INSERT INTO farm_weather_config (guild_id, rotation_minutes, weights, updated_at) VALUES (?, ?, ?, datetime('now')) ON CONFLICT(guild_id) DO UPDATE SET rotation_minutes = excluded.rotation_minutes, weights = excluded.weights, updated_at = datetime('now')")
    .bind(guildId, rotation, JSON.stringify(weights))
    .run();
  // 保存后从现在重新计时；当前天气保留，下一次到点再切换
  await env.DB
    .prepare("INSERT INTO farm_weather_state (guild_id, current_weather, next_weather, next_switch_at, last_switch_at, updated_at) VALUES (?, 'cloudy', ?, ?, NULL, datetime('now')) ON CONFLICT(guild_id) DO UPDATE SET next_weather = excluded.next_weather, next_switch_at = excluded.next_switch_at, updated_at = datetime('now')")
    .bind(guildId, nextWeather, nextAt)
    .run();
  return { ok: true };
}

export function pickWeightedFarmWeather(weights: Record<FarmWeatherKey, number>, rand: number = Math.random()): FarmWeatherKey {
  let total = 0;
  const vals: number[] = [];
  for (const w of FARM_WEATHERS) {
    const v = Math.max(0, Number(weights[w.key]) || 0);
    vals.push(v);
    total += v;
  }
  if (!(total > 0)) return 'cloudy';
  let r = Math.max(0, Math.min(0.999999999, rand)) * total;
  for (let i = 0; i < FARM_WEATHERS.length; i++) {
    r -= vals[i];
    if (r < 0) return FARM_WEATHERS[i].key;
  }
  return FARM_WEATHERS[FARM_WEATHERS.length - 1].key;
}

/**
 * 天气切换时对全服在土里的植物生效一次（结果期 / 已被摧毁的植物无效）。
 * - 晴天：追加晴天提速事件（永久 ×1.5，可累计）
 * - 小雨：把当前阶段视为已浇水（解除当前阶段干涸）
 * - 暴雨：每株最多减收一次 50%；若当前预估收成 ≤1 则标记被暴雨摧毁
 * - 大粪雨：直接到结果期，且收成 ×11（提高1000%）
 * - 多云：无效果
 */
interface FarmWeatherEventRow {
  id: number;
  guild_id: string;
  event_key: string;
  weather: FarmWeatherKey;
  switch_at: number;
  status: string;
  affected_count?: number;
}

const FARM_WEATHER_EVENT_SELECT = 'SELECT id, guild_id, event_key, weather, switch_at, status, affected_count FROM farm_weather_events';

async function markFarmWeatherEventFailed(env: Env, eventId: number, error: unknown): Promise<void> {
  const message = String((error as { message?: string } | null)?.message || error || 'unknown weather apply error').slice(0, 300);
  await env.DB
    .prepare("UPDATE farm_weather_events SET status = 'FAILED', attempts = attempts + 1, last_error = ?, updated_at = datetime('now') WHERE id = ? AND status IN ('PENDING', 'FAILED')")
    .bind(message, eventId)
    .run()
    .catch(() => null);
}

/**
 * 应用一个天气事件：按事件 ID 对地块做幂等标记，全部地块更新与事件 DONE 标记放在同一个 D1 batch。
 * 任意地块版本冲突都会使完成标记不成立，事件保留 PENDING/FAILED 供下一次刷新/定时任务重试。
 */
async function processFarmWeatherEvent(env: Env, event: FarmWeatherEventRow, nowMs: number): Promise<{ ok: boolean; affected: number }> {
  try {
    const tuning = await getFarmGameConfig(env.DB, event.guild_id);
    const plotsRes = await env.DB.prepare('SELECT * FROM farm_plots WHERE guild_id = ?').bind(event.guild_id).all<FarmPlot>();
    const plots = plotsRes.results ?? [];

    const snapshotIds = plots.map((p) => Number(p.id));
    const [crops, playersRes, buffsRes] = await Promise.all([
      listFarmCrops(env.DB, event.guild_id),
      env.DB.prepare('SELECT user_id, land, offline_mode, offline_started_at FROM farm_players WHERE guild_id = ?').bind(event.guild_id).all<{ user_id: string; land: string; offline_mode?: number; offline_started_at?: number | null }>(),
      env.DB.prepare('SELECT user_id, slot, compost, compost_bonus_pct FROM farm_plot_buffs WHERE guild_id = ? AND compost = 1').bind(event.guild_id).all<FarmPlotBuff>(),
    ]);
    const cropMap = new Map<number, FarmCrop>();
    for (const c of crops) cropMap.set(Number(c.id), c);
    const landByUser = new Map<string, FarmLandDef>();
    const offlineUsers = new Set<string>();
    for (const p of playersRes.results ?? []) {
      const l = getFarmLand(String(p.land || ''));
      if (l) landByUser.set(String(p.user_id), l);
      if (Number(p.offline_mode) === 1 && Number(p.offline_started_at) > 0) offlineUsers.add(String(p.user_id));
    }
    await attachWeatherEffects(env.DB, event.guild_id, plots, crops, offlineUsers);
    const buffBySlot = new Map<string, number>();
    for (const b of buffsRes.results ?? []) {
      if (Number.isInteger(Number(b.slot))) buffBySlot.set(`${b.user_id}:${b.slot}`, getFarmCompostBonusPct(b));
    }

    const stmts: D1PreparedStatement[] = [];
    let affected = 0;
    for (const p of plots) {
      if (Number(p.last_weather_event_id || 0) >= Number(event.id)) continue;
      const sets: string[] = ['last_weather_event_id = ?', 'state_version = COALESCE(state_version, 0) + 1', "updated_at = datetime('now')"];
      const binds: Array<string | number | null> = [event.id];
      const skip = offlineUsers.has(String(p.user_id))
        || Number(p.giant_id) > 0
        || Number(p.weather_destroyed) === 1
        || Number(p.dry_withered) === 1;
      if (!skip) {
        const crop = cropMap.get(Number(p.crop_id));
        if (crop) {
          const land = landByUser.get(String(p.user_id)) || FARM_LANDS[0];
          const plotLand = getFarmPlotLandForCrop(p, land);
          const growth = getFarmGrowthForPlot(crop, p, nowMs, land);
          if (isFarmWeatherAffectableStage(crop, growth.stageIndex)) {
            const sunny = parseFarmSunEvents(p.weather_sun_events);
            const waterTimes = parseFarmWaterTimes(p.water_times);
            if (event.weather === 'sunny') {
              const oldBonuses = parseFarmSunBonusPcts(p.weather_sun_bonus_pcts);
              const bonuses = sunny.map((_, i) => oldBonuses[i] ?? 50);
              sunny.push(nowMs);
              bonuses.push(tuning.sunnyGrowthBonusPct);
              sets.push('weather_sun_events = ?', 'weather_sun_bonus_pcts = ?');
              binds.push(JSON.stringify(sunny), JSON.stringify(bonuses));
              affected++;
            } else if (event.weather === 'light_rain') {
              if (plotLand.needsWater) {
                const wt: Array<number | null> = [waterTimes[0] ?? null, waterTimes[1] ?? null, waterTimes[2] ?? null, waterTimes[3] ?? null];
                if (wt[growth.stageIndex] == null) {
                  wt[growth.stageIndex] = nowMs;
                  sets.push('water_times = ?');
                  binds.push(JSON.stringify(wt));
                  affected++;
                }
              }
            } else if (event.weather === 'storm') {
              if (Number(p.weather_storm_hit) !== 1) {
                const mult = normalizeFarmWeatherHarvestMultiplier(p.weather_harvest_mult);
                const buffKey = `${p.user_id}:${p.slot}`;
                const estimateRaw = getFarmHarvestAmount(crop, plotLand, {
                  weedCount: getFarmEffectiveWeedCount(plotLand, p.weed_mask, p),
                  weedBonusPct: parseFarmPlotLandSnapshot(p.land_snapshot).weedBonusPct ?? 10,
                  compost: buffBySlot.has(buffKey),
                  compostBonusPct: buffBySlot.has(buffKey) ? buffBySlot.get(buffKey) : undefined,
                  weatherMultiplier: mult,
                  fertilizerPct: Number(p.fert_yield_pct) || 0,
                  techYieldPct: Number(p.tech_tree_yield_pct) || 0,
                });
                const estimate = applyFarmFoodYieldMultiplier(estimateRaw, p.food_yield_mult);
                if (estimate <= 1) {
                  sets.push('weather_destroyed = 1');
                } else {
                  const newMult = Math.round(mult * (1 - tuning.stormYieldPenaltyPct / 100) * 1000000) / 1000000;
                  sets.push('weather_harvest_mult = ?', 'weather_storm_hit = 1');
                  binds.push(newMult);
                }
                affected++;
              }
            } else if (event.weather === 'manure_rain') {
              const mult = normalizeFarmWeatherHarvestMultiplier(p.weather_harvest_mult);
              const newMult = Math.round(mult * (1 + tuning.manureRainYieldBonusPct / 100) * 1000000) / 1000000;
              sets.push('force_fruiting = 1', 'weather_harvest_mult = ?');
              binds.push(newMult);
              affected++;
            }
          }
        }
      }
      const version = Math.max(0, Math.trunc(Number(p.state_version) || 0));
      stmts.push(env.DB
        .prepare(`UPDATE farm_plots SET ${sets.join(', ')} WHERE id = ? AND COALESCE(state_version, 0) = ? AND COALESCE(last_weather_event_id, 0) < ?`)
        .bind(...binds, p.id, version, event.id));
    }
    const plotIdsJson = JSON.stringify(snapshotIds);
    stmts.push(env.DB
      .prepare(`UPDATE farm_weather_events
        SET status = 'DONE', attempts = attempts + 1, affected_count = ?, plot_ids = ?, completed_at = datetime('now'), last_error = '', updated_at = datetime('now')
        WHERE id = ? AND status IN ('PENDING', 'FAILED')
          AND NOT EXISTS (
            SELECT 1 FROM json_each(?) j JOIN farm_plots p ON p.id = CAST(j.value AS INTEGER)
            WHERE COALESCE(p.last_weather_event_id, 0) < ?
          )`)
      .bind(affected, plotIdsJson, event.id, plotIdsJson, event.id));
    const results = await env.DB.batch(stmts);
    const done = farmD1Changes(results[results.length - 1]) > 0;
    if (!done) {
      await env.DB
        .prepare("UPDATE farm_weather_events SET status = 'FAILED', attempts = attempts + 1, last_error = 'plot state changed during weather event', updated_at = datetime('now') WHERE id = ? AND status IN ('PENDING', 'FAILED')")
        .bind(event.id)
        .run()
        .catch(() => null);
      return { ok: false, affected: 0 };
    }
    return { ok: true, affected };
  } catch (e) {
    console.error('[farm weather] event apply error', event.id, e);
    await markFarmWeatherEventFailed(env, event.id, e);
    return { ok: false, affected: 0 };
  }
}

async function processPendingFarmWeatherEvents(env: Env, guildId: string, nowMs: number): Promise<{ ok: boolean; affected: number }> {
  try {
    const rows = await env.DB
      .prepare(`${FARM_WEATHER_EVENT_SELECT} WHERE guild_id = ? AND status IN ('PENDING', 'FAILED') ORDER BY id ASC LIMIT 20`)
      .bind(guildId)
      .all<FarmWeatherEventRow>();
    let affected = 0;
    for (const event of rows.results ?? []) {
      const res = await processFarmWeatherEvent(env, event, nowMs);
      if (!res.ok) return { ok: false, affected };
      affected += res.affected;
    }
    return { ok: true, affected };
  } catch (e) {
    console.error('[farm weather] pending events read error', guildId, e);
    return { ok: false, affected: 0 };
  }
}

export async function applyFarmWeatherToGuild(env: Env, guildId: string, weather: FarmWeatherKey, nowMs: number = Date.now()): Promise<number> {
  if (weather === 'cloudy') return 0;
  const at = Math.trunc(nowMs);
  const eventKey = `manual:${at}:${weather}`;
  await env.DB
    .prepare("INSERT OR IGNORE INTO farm_weather_events (guild_id, event_key, weather, switch_at, status) VALUES (?, ?, ?, ?, 'PENDING')")
    .bind(guildId, eventKey, weather, at)
    .run();
  const event = await env.DB
    .prepare(`${FARM_WEATHER_EVENT_SELECT} WHERE guild_id = ? AND event_key = ?`)
    .bind(guildId, eventKey)
    .first<FarmWeatherEventRow>();
  if (!event) throw new Error('天气事件创建失败');
  if (event.status === 'DONE') return Number(event.affected_count || 0);
  const res = await processFarmWeatherEvent(env, event, nowMs);
  return res.ok ? res.affected : 0;
}

export interface FarmWeatherInfo {
  weather: FarmWeatherDef;
  /** 预先确定的真实下一场天气（用于收音机预报与到点切换） */
  nextWeather: FarmWeatherDef;
  nextSwitchAt: number;
  rotationMinutes: number;
  /** 本次已读取的天气权重，供同一请求复用，避免重复读取配置表。 */
  weights?: FarmWeatherConfig['weights'];
}

/** 读取/初始化天气状态；到点自动按权重切换一次并应用天气效果 */
export async function ensureFarmWeather(env: Env, guildId: string, nowMs: number = Date.now(), prefetchedTuning?: FarmGameConfig): Promise<FarmWeatherInfo> {
  const [cfg, gameTuning] = await Promise.all([
    getFarmWeatherConfig(env.DB, guildId),
    prefetchedTuning ? Promise.resolve(prefetchedTuning) : getFarmGameConfig(env.DB, guildId),
  ]);
  const pendingBefore = await processPendingFarmWeatherEvents(env, guildId, nowMs);
  let st = await env.DB
    .prepare('SELECT guild_id, current_weather, next_weather, next_switch_at, last_switch_at FROM farm_weather_state WHERE guild_id = ?')
    .bind(guildId)
    .first<FarmWeatherState>();
  if (!st) {
    const firstNext = nowMs + cfg.rotation_minutes * 60000;
    const firstNextWeather = pickWeightedFarmWeather(cfg.weights);
    await env.DB
      .prepare("INSERT OR IGNORE INTO farm_weather_state (guild_id, current_weather, next_weather, next_switch_at, last_switch_at, updated_at) VALUES (?, 'cloudy', ?, ?, NULL, datetime('now'))")
      .bind(guildId, firstNextWeather, firstNext)
      .run();
    st = await env.DB
      .prepare('SELECT guild_id, current_weather, next_weather, next_switch_at, last_switch_at FROM farm_weather_state WHERE guild_id = ?')
      .bind(guildId)
      .first<FarmWeatherState>();
  }
  // 兼容 v102 之前已经存在的天气状态：尚未预存下一场天气时补齐一次，之后该值即真实下一场天气。
  if (st && !isKnownFarmWeatherKey(st.next_weather)) {
    const filledNext = pickWeightedFarmWeather(cfg.weights);
    await env.DB
      .prepare("UPDATE farm_weather_state SET next_weather = ?, updated_at = datetime('now') WHERE guild_id = ? AND COALESCE(next_weather, '') = ''")
      .bind(filledNext, guildId)
      .run();
    const fresh = await env.DB
      .prepare('SELECT guild_id, current_weather, next_weather, next_switch_at, last_switch_at FROM farm_weather_state WHERE guild_id = ?')
      .bind(guildId)
      .first<FarmWeatherState>();
    if (fresh) st = fresh;
  }
  if (st && nowMs >= Number(st.next_switch_at) && pendingBefore.ok) {
    const newKey: FarmWeatherKey = isKnownFarmWeatherKey(st.next_weather) ? st.next_weather : pickWeightedFarmWeather(cfg.weights);
    const followingWeather = pickWeightedFarmWeather(cfg.weights);
    const nextAt = nowMs + cfg.rotation_minutes * 60000;
    const oldNext = Number(st.next_switch_at);
    const eventKey = `${oldNext}:${newKey}:${Math.trunc(nowMs)}`;
    let switched = false;
    try {
      const [stateUpd] = await env.DB.batch([
        env.DB
          .prepare("UPDATE farm_weather_state SET current_weather = ?, next_weather = ?, last_switch_at = ?, next_switch_at = ?, updated_at = datetime('now') WHERE guild_id = ? AND next_switch_at = ?")
          .bind(newKey, followingWeather, nowMs, nextAt, guildId, oldNext),
        env.DB
          .prepare("INSERT OR IGNORE INTO farm_weather_events (guild_id, event_key, weather, switch_at, status) SELECT ?, ?, ?, ?, 'PENDING' WHERE changes() = 1")
          .bind(guildId, eventKey, newKey, oldNext),
      ]);
      switched = farmD1Changes(stateUpd) > 0;
    } catch (e) {
      console.error('[farm weather] switch state + event batch error', e);
    }
    if (switched) {
      await processPendingFarmWeatherEvents(env, guildId, nowMs);
      const fresh = await env.DB
        .prepare('SELECT guild_id, current_weather, next_weather, next_switch_at, last_switch_at FROM farm_weather_state WHERE guild_id = ?')
        .bind(guildId)
        .first<FarmWeatherState>();
      if (fresh) st = fresh;
    } else {
      const fresh = await env.DB
        .prepare('SELECT guild_id, current_weather, next_weather, next_switch_at, last_switch_at FROM farm_weather_state WHERE guild_id = ?')
        .bind(guildId)
        .first<FarmWeatherState>();
      if (fresh) st = fresh;
    }
  }
  const nextWeather = getFarmWeatherDef(isKnownFarmWeatherKey(st?.next_weather) ? st?.next_weather : 'cloudy', gameTuning);
  return { weather: getFarmWeatherDef(st?.current_weather, gameTuning), nextWeather, nextSwitchAt: Number(st?.next_switch_at ?? nowMs), rotationMinutes: cfg.rotation_minutes, weights: cfg.weights };
}

/** 管理端读取：当前天气 + 下次轮换时间 + 配置 + 天气字典 */
export async function getFarmWeatherAdminInfo(env: Env, guildId: string): Promise<any> {
  // ensure 已读取权重和数值配置；管理响应直接复用，不再二次查询两张配置表。
  const gameTuning = await getFarmGameConfig(env.DB, guildId);
  const info = await ensureFarmWeather(env, guildId, Date.now(), gameTuning);
  return {
    ok: true,
    rotation_minutes: info.rotationMinutes,
    weights: info.weights || {},
    current_weather: info.weather.key,
    current_name: info.weather.name,
    current_effect: info.weather.effectText,
    next_weather: info.nextWeather.key,
    next_name: info.nextWeather.name,
    next_switch_at: info.nextSwitchAt,
    weathers: FARM_WEATHERS.map((w) => getFarmWeatherDef(w.key, gameTuning)),
  };
}

/** 定时任务：所有配置/有农场数据服务器的天气到点检查 */
export async function processDueFarmWeather(env: Env): Promise<void> {
  const gids = new Set<string>();
  if (env.GUILD_ID) gids.add(String(env.GUILD_ID));
  try {
    const r = await env.DB
      .prepare('SELECT guild_id FROM farm_weather_config UNION SELECT guild_id FROM farm_weather_state UNION SELECT guild_id FROM farm_players')
      .all<{ guild_id: string }>();
    for (const row of r.results ?? []) if (row.guild_id) gids.add(String(row.guild_id));
  } catch (e) {
    console.error('[farm weather] list guilds error', e);
  }
  for (const gid of gids) {
    try { await ensureFarmWeather(env, gid); } catch (e) { console.error('[farm weather] scheduled error', gid, e); }
  }
}
