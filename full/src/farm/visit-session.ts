/** FS农场拜访 · 拜访会话与上下文。 */
import { getFarmGameConfig } from '../farm-config';
import { Env } from '../types';
import { FarmCrop } from './crops';
import { FARM_LANDS, FarmLandDef, getFarmLand, getFarmPlayer } from './foundation';
import { processFarmGiantCandidates } from './giants';
import { FARM_STAGE_LABEL, FarmPlot, getFarmGrowthForPlot } from './growth';
import { FARM_VISIT_HELP_INTERACTIONS, FARM_VISIT_STEAL_INTERACTIONS, FARM_VISIT_SUPER_STEAL_INTERACTIONS, FARM_VISIT_SUPER_STEAL_TICKET_COST, FarmVisit, VisitContext, getFarmVisit, parseSqlUtcMs } from './visit-core';
import { getEffectiveFarmVisitCooldownMinutes } from './visit-effective-config';
import { getFarmTechTreeEffectTotals } from './tech-effects';
import { getFarmRevengeAvailability, revengeCreditWindow } from './revenge-credits';
export { getFarmRevengeAvailability } from './revenge-credits';
import { getFarmStealTicketState } from './steal-tickets';
import { ensureFarmWeather } from './weather';
/**
 * 发起一次普通拜访：检查目标与全局冷却。
 * - 默认（不传用券参数）只有 6 次照料额度，0 次偷菜额度；
 * - useStealTicket=true 时原子扣 1 张偷菜券，创建 6 次照料 + 3 次偷菜额度的拜访；
 * - useSuperSteal=true 时要求持有 10 张偷菜券并原子扣 10 张，创建 0 次照料 + 16 次偷菜额度的超级偷窃拜访。
 */
export async function startFarmVisit(env: Env, guildId: string, visitorId: string, ownerId: string, opts: { useStealTicket?: boolean; useSuperSteal?: boolean } = {}): Promise<{ ok: boolean; message?: string; visit?: FarmVisit }> {
  if (!visitorId || !ownerId) return { ok: false, message: '无法获取拜访对象' };
  if (visitorId === ownerId) return { ok: false, message: '不能拜访自己的土地' };
  const host = await getFarmPlayer(env.DB, guildId, ownerId).catch(() => null);
  if (!host) return { ok: false, message: '对方还没有认领土地，无法拜访' };
  const useStealTicket = opts.useStealTicket === true;
  const useSuperSteal = opts.useSuperSteal === true;
  if (useStealTicket && useSuperSteal) return { ok: false, message: '普通偷菜券拜访和超级偷窃不能同时选择' };
  if ((useStealTicket || useSuperSteal) && Number(host.offline_mode) === 1) return { ok: false, message: useSuperSteal ? '对方已开启离线模式，暂时无法进行超级偷窃' : '对方已开启离线模式，暂时无法使用偷菜券拜访' };
  if (useStealTicket) {
    const ticketState = await getFarmStealTicketState(env.DB, guildId, visitorId);
    if (ticketState.tickets <= 0) return { ok: false, message: `偷菜券不足（当前 ${ticketState.tickets}/10 张）；可先进行只有照料额度的普通拜访，或收获作物攒偷菜券` };
  }
  if (useSuperSteal) {
    const ticketState = await getFarmStealTicketState(env.DB, guildId, visitorId);
    if (ticketState.tickets < FARM_VISIT_SUPER_STEAL_TICKET_COST) {
      return { ok: false, message: `超级偷窃需要持有 ${FARM_VISIT_SUPER_STEAL_TICKET_COST} 张偷菜券（当前 ${ticketState.tickets}/10 张）` };
    }
  }
  // 测试服（TEST_MODE）有效冷却恒为 0；正式服读取后台基础冷却。
  // 小偷科技只降低“普通用1张偷菜券 / 超级偷窃”拜访的冷却，普通无券照料拜访仍用原冷却；同项效果进阶覆盖入门（均取最高值）。
  const [baseCooldownMinutes, gameCfg, techTotals] = await Promise.all([
    getEffectiveFarmVisitCooldownMinutes(env, guildId),
    getFarmGameConfig(env.DB, guildId),
    getFarmTechTreeEffectTotals(env.DB, guildId, visitorId).catch(() => null),
  ]);
  const thiefEffects = techTotals?.byCrop?.thief;
  const cooldownReductionMinutes = Math.max(0, Number(thiefEffects?.theftCooldownReductionMinutes) || 0);
  const stealQuotaBonus = Math.max(0, Math.trunc(Number(thiefEffects?.stealQuotaBonus) || 0));
  const theftYieldBonusPct = Math.max(0, Number(thiefEffects?.theftYieldBonusPct) || 0);
  const theftPenaltyBonusPct = Math.max(0, Number(thiefEffects?.theftPenaltyBonusPct) || 0);
  const ticketVisit = useStealTicket || useSuperSteal;
  // 本次拜访首次成功互动后产生的全局冷却：由本次拜访类型决定并存入该拜访快照。
  const visitCooldownReductionMinutes = ticketVisit ? cooldownReductionMinutes : 0;
  const cooldownMinutes = Math.max(0, baseCooldownMinutes - visitCooldownReductionMinutes);
  const effectivePenaltyPct = Math.min(100, Math.max(1, Number(gameCfg.theftPenaltyPct) + theftPenaltyBonusPct));
  if (baseCooldownMinutes > 0) {
    const last = await env.DB
      .prepare('SELECT activity_started_at, COALESCE(cooldown_reduction_minutes, 0) AS cooldown_reduction_minutes FROM farm_visits WHERE guild_id = ? AND visitor_id = ? AND COALESCE(is_revenge, 0) = 0 AND activity_started_at IS NOT NULL ORDER BY datetime(activity_started_at) DESC, id DESC LIMIT 1')
      .bind(guildId, visitorId)
      .first<{ activity_started_at: string; cooldown_reduction_minutes?: number | null }>();
    if (last) {
      const started = parseSqlUtcMs(last.activity_started_at);
      const elapsed = Date.now() - started;
      // 已产生的全局冷却看“上次成功互动的那次拜访”锁定的减时；之后新发起任何非复仇拜访都按该剩余冷却判断。
      // 当前基础冷却配置立即生效（配置改动会重算已有冷却），但不会改变上次拜访锁定的科技减时。
      const lastReduction = Math.max(0, Math.trunc(Number(last.cooldown_reduction_minutes) || 0));
      const enforcedCooldownMinutes = Math.max(0, baseCooldownMinutes - lastReduction);
      const cooldownMs = enforcedCooldownMinutes * 60000;
      if (enforcedCooldownMinutes > 0 && elapsed >= 0 && elapsed < cooldownMs) {
        const leftMin = Math.max(1, Math.ceil((cooldownMs - elapsed) / 60000));
        return { ok: false, message: `拜访冷却中：还需等待约 ${leftMin} 分钟（每位访客全局冷却）` };
      }
    }
  }
  const helpMax = useSuperSteal ? 0 : FARM_VISIT_HELP_INTERACTIONS;
  const stealMax = useSuperSteal ? FARM_VISIT_SUPER_STEAL_INTERACTIONS + stealQuotaBonus : useStealTicket ? FARM_VISIT_STEAL_INTERACTIONS + stealQuotaBonus : 0;
  const maxInteractions = helpMax + stealMax;
  if (useSuperSteal) {
    // 10张偷菜券消耗与超级偷窃拜访创建放同一 D1 batch：券不足/插入失败整批回滚。
    const ticketResults = await env.DB.batch([
      env.DB.prepare(`UPDATE farm_steal_ticket_state SET tickets = tickets - ${FARM_VISIT_SUPER_STEAL_TICKET_COST}, updated_at = datetime('now')
        WHERE guild_id = ? AND user_id = ? AND tickets >= ${FARM_VISIT_SUPER_STEAL_TICKET_COST} RETURNING tickets`)
        .bind(guildId, visitorId),
      env.DB.prepare("INSERT INTO farm_visits (guild_id, visitor_id, owner_id, remaining, help_remaining, steal_remaining, is_revenge, created_at, updated_at, max_interactions, cooldown_minutes, theft_penalty_pct, giant_steal_base_multiplier, message_max_chars, max_steal, theft_yield_bonus_pct, cooldown_reduction_minutes, used_steal_ticket, used_super_steal) SELECT ?, ?, ?, ?, ?, ?, 0, datetime('now'), datetime('now'), ?, ?, ?, ?, ?, ?, ?, ?, 1, 1 WHERE changes() = 1 RETURNING id")
        .bind(guildId, visitorId, ownerId, maxInteractions, helpMax, stealMax, maxInteractions, cooldownMinutes, effectivePenaltyPct, gameCfg.giantStealBaseMultiplier, gameCfg.visitMessageMaxChars, stealMax, theftYieldBonusPct, visitCooldownReductionMinutes),
    ]);
    const left = (ticketResults[0]?.results ?? [])[0] as { tickets?: number } | undefined;
    const insertedId = Number(((ticketResults[1]?.results ?? [])[0] as { id?: number } | undefined)?.id || 0);
    if (!left || !insertedId) return { ok: false, message: '偷菜券不足（超级偷窃需要10张）或拜访发起失败，未扣除偷菜券，请稍后重试' };
    const visit = await getFarmVisit(env.DB, insertedId);
    if (!visit) return { ok: false, message: '拜访发起失败，请稍后重试' };
    return { ok: true, visit, message: `已消耗 ${FARM_VISIT_SUPER_STEAL_TICKET_COST} 张偷菜券开启超级偷窃（剩余 ${Math.max(0, Number(left.tickets) || 0)} 张）：本次可照料 0 次、偷菜 ${stealMax} 次（偷取巨大化消耗 3 次偷菜额度）` };
  }
  if (useStealTicket) {
    // 扣券与创建拜访同一个 D1 batch：偷菜券不足 / 插入失败整批回滚；成功才真的扣 1 张。
    const ticketResults = await env.DB.batch([
      env.DB.prepare("UPDATE farm_steal_ticket_state SET tickets = tickets - 1, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND tickets > 0 RETURNING tickets")
        .bind(guildId, visitorId),
      env.DB.prepare("INSERT INTO farm_visits (guild_id, visitor_id, owner_id, remaining, help_remaining, steal_remaining, is_revenge, created_at, updated_at, max_interactions, cooldown_minutes, theft_penalty_pct, giant_steal_base_multiplier, message_max_chars, max_steal, theft_yield_bonus_pct, cooldown_reduction_minutes, used_steal_ticket) SELECT ?, ?, ?, ?, ?, ?, 0, datetime('now'), datetime('now'), ?, ?, ?, ?, ?, ?, ?, ?, 1 WHERE changes() = 1 RETURNING id")
        .bind(guildId, visitorId, ownerId, maxInteractions, helpMax, stealMax, maxInteractions, cooldownMinutes, effectivePenaltyPct, gameCfg.giantStealBaseMultiplier, gameCfg.visitMessageMaxChars, stealMax, theftYieldBonusPct, visitCooldownReductionMinutes),
    ]);
    const left = (ticketResults[0]?.results ?? [])[0] as { tickets?: number } | undefined;
    const insertedId = Number(((ticketResults[1]?.results ?? [])[0] as { id?: number } | undefined)?.id || 0);
    if (!left || !insertedId) return { ok: false, message: '偷菜券不足或拜访发起失败，未扣除偷菜券，请稍后重试' };
    const visit = await getFarmVisit(env.DB, insertedId);
    if (!visit) return { ok: false, message: '拜访发起失败，请稍后重试' };
    return { ok: true, visit, message: `已使用 1 张偷菜券（剩余 ${Math.max(0, Number(left.tickets) || 0)} 张）：本次可照料 ${helpMax} 次、偷菜 ${stealMax} 次` };
  }
  const inserted = await env.DB
    .prepare("INSERT INTO farm_visits (guild_id, visitor_id, owner_id, remaining, help_remaining, steal_remaining, is_revenge, created_at, updated_at, max_interactions, cooldown_minutes, theft_penalty_pct, giant_steal_base_multiplier, message_max_chars, used_steal_ticket) VALUES (?, ?, ?, ?, ?, ?, 0, datetime('now'), datetime('now'), ?, ?, ?, ?, ?, 0) RETURNING id")
    .bind(guildId, visitorId, ownerId, maxInteractions, helpMax, 0, maxInteractions, cooldownMinutes, effectivePenaltyPct, gameCfg.giantStealBaseMultiplier, gameCfg.visitMessageMaxChars)
    .first<{ id: number }>();
  if (!inserted || !Number(inserted.id)) return { ok: false, message: '拜访发起失败，请稍后重试' };
  const visit = await getFarmVisit(env.DB, Number(inserted.id));
  if (!visit) return { ok: false, message: '拜访发起失败，请稍后重试' };
  return { ok: true, visit };
}

/**
 * 发起一次复仇拜访：只能针对最近 30 天内确实施过偷菜的对象；0 次照料额度、3 次偷菜额度，
 * 不检查也不产生普通拜访冷却（复仇记录不参与冷却查询）。
 */
export async function startRevengeFarmVisit(
  env: Env,
  guildId: string,
  visitorId: string,
  ownerId: string,
  range?: { startAt?: number; endAt?: number },
  requestId?: string,
): Promise<{ ok: boolean; message?: string; visit?: FarmVisit }> {
  if (!visitorId || !ownerId) return { ok: false, message: '无法获取复仇对象' };
  if (visitorId === ownerId) return { ok: false, message: '不能对自己发起复仇' };
  const host = await getFarmPlayer(env.DB, guildId, ownerId).catch(() => null);
  if (!host) return { ok: false, message: '对方还没有认领土地，无法复仇' };
  const window = revengeCreditWindow(range);
  if (!window) return { ok: false, message: '复仇记录时间范围无效' };
  const requestKey = requestId?.trim() || crypto.randomUUID();
  if (!/^[\w:-]{1,128}$/.test(requestKey)) return { ok: false, message: '复仇请求编号无效' };
  const claimKey = `revenge:v2:${guildId}:${visitorId}:${ownerId}:${requestKey}`;
  const [gameCfg, techTotals] = await Promise.all([
    getFarmGameConfig(env.DB, guildId),
    getFarmTechTreeEffectTotals(env.DB, guildId, visitorId).catch(() => null),
  ]);
  const thiefEffects = techTotals?.byCrop?.thief;
  const stealQuotaBonus = Math.max(0, Math.trunc(Number(thiefEffects?.stealQuotaBonus) || 0));
  const theftYieldBonusPct = Math.max(0, Number(thiefEffects?.theftYieldBonusPct) || 0);
  const theftPenaltyBonusPct = Math.max(0, Number(thiefEffects?.theftPenaltyBonusPct) || 0);
  const effectivePenaltyPct = Math.min(100, Math.max(1, Number(gameCfg.theftPenaltyPct) + theftPenaltyBonusPct));
  const stealMax = FARM_VISIT_STEAL_INTERACTIONS + stealQuotaBonus;
  let inserted: { id: number } | undefined;
  try {
    const results = await env.DB.batch([
      env.DB.prepare(`UPDATE farm_revenge_credits SET consumed_at = datetime('now'), claim_key = ?
        WHERE id = (SELECT id FROM farm_revenge_credits
          WHERE guild_id = ? AND owner_id = ? AND thief_id = ? AND consumed_at IS NULL
            AND source_at BETWEEN ? AND ? ORDER BY source_at, id LIMIT 1)
        AND EXISTS (SELECT 1 FROM farm_players WHERE guild_id = ? AND user_id = ? AND offline_mode = 0)
        AND NOT EXISTS (SELECT 1 FROM farm_revenge_credits WHERE claim_key = ?)`)
        .bind(claimKey, guildId, visitorId, ownerId, window.startAt, window.endAt, guildId, ownerId, claimKey),
      env.DB.prepare(`INSERT INTO farm_visits (guild_id, visitor_id, owner_id, remaining, help_remaining, steal_remaining,
        is_revenge, revenge_visitor_id, max_interactions, cooldown_minutes, theft_penalty_pct, giant_steal_base_multiplier, message_max_chars, max_steal, theft_yield_bonus_pct)
        SELECT ?, ?, ?, ?, 0, ?, 1, ?, ?, 0, ?, ?, ?, ?, ? WHERE changes() = 1`)
        .bind(guildId, visitorId, ownerId, stealMax, stealMax, ownerId, stealMax,
          effectivePenaltyPct, gameCfg.giantStealBaseMultiplier, gameCfg.visitMessageMaxChars, stealMax, theftYieldBonusPct),
      env.DB.prepare("UPDATE farm_revenge_credits SET consumed_by_visit_id = last_insert_rowid() WHERE claim_key = ? AND changes() = 1")
        .bind(claimKey),
      env.DB.prepare("SELECT consumed_by_visit_id AS id FROM farm_revenge_credits WHERE claim_key = ? AND consumed_by_visit_id IS NOT NULL")
        .bind(claimKey),
    ]);
    inserted = results[3]?.results?.[0] as { id: number } | undefined;
  } catch (e) {
    console.error('[farmvisit] atomic revenge error', e);
    throw e;
  }
  if (!inserted?.id) {
    const status = await getFarmRevengeAvailability(env.DB, guildId, visitorId, ownerId, range);
    return { ok: false, message: status.targetOffline
      ? '对方已开启离线模式，暂时无法复仇'
      : '复仇机会已用完或已过期（复仇机会有效期为30天）' };
  }
  const visit = await getFarmVisit(env.DB, Number(inserted.id));
  if (!visit) return { ok: false, message: '复仇拜访发起失败，请稍后重试' };
  return { ok: true, visit };
}

export async function loadVisitContext(env: Env, guildId: string, visitId: number): Promise<VisitContext | null> {
  const visit = await getFarmVisit(env.DB, visitId);
  if (!visit || String(visit.guild_id) !== String(guildId)) return null;
  const host = await getFarmPlayer(env.DB, guildId, visit.owner_id);
  const land = getFarmLand(host?.land || '') || FARM_LANDS[0];
  return { visit, land };
}

export async function refreshVisitHost(env: Env, guildId: string, ctx: VisitContext, now = Date.now()): Promise<void> {
  await ensureFarmWeather(env, guildId);
  await processFarmGiantCandidates(env, guildId, ctx.visit.owner_id, ctx.land, now);
}

export function visitPlotButtonLabel(slot: number, plot: FarmPlot | undefined, crop: FarmCrop | undefined, land: FarmLandDef, now: number, goldGiantIds: Set<number> = new Set(), gigantamaxIds: Set<number> = new Set()): string {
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
