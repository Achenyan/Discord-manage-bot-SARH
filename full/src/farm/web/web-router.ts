/** FS农场网页 API · /FSfarm/api 路由与响应。 */
import { consumeVisitNoticesSafe, humanizeMentions } from './web-notices';
import { getAnySession, getSession, handleTestPlayerLogin, isTestMode, requireOwner } from '../../auth';
import { getFarmGameConfig } from '../../farm-config';
import { setGoldenExhibit } from '../../farm-exhibit';
import { toggleFarmOffline } from '../../farm-offline';
import { changeFarmLand } from '../../farm-reland';
import { purchaseFarmShopItem } from '../../farmshop';
import { purchaseFarmShopBulk } from '../../farmshop-bulk';
import { FSFARM_DISPLAY, buildFsFarmDisplay } from '../../fsfarm-display';
import { buildFarmerFriendChapters } from '../../farmer-friend';
import { Env } from '../../types';
import { FARM_LANDS, claimFarmLand, getEffectiveFarmLand, getFarmPlayer } from '../foundation';
import { ensureDailyRedFertilizerGrant, farmDailyFertilizerGrantMessage } from '../supplies';
import { performFarmVisitAction, performFarmVisitFertilize, performFarmVisitSteal } from '../visit-actions';
import { eatFarmFood } from '../food-effects';
import { acceptFarmMarketBarter, buyFarmMarketListing, cancelFarmMarketListing, createFarmMarketListing, getFarmMarketState, saveFarmMarketSlogan } from '../market';
import { getFarmLandTechEffects, isFarmSlotAllowed } from '../land-tech';
import { FARM_VISIT_SUPER_STEAL_TICKET_COST, getFarmVisit, leaveFarmVisitMessage } from '../visit-core';
import { getEffectiveFarmVisitCooldownMinutes } from '../visit-effective-config';
import { buildFarmVisitHistory } from '../visit-history';
import { getFarmRevengeAvailability, startFarmVisit, startRevengeFarmVisit } from '../visit-session';
import { FARM_STEAL_TICKET_MAX, FARM_STEAL_TICKET_UNITS_PER_TICKET, getFarmStealTicketState } from '../steal-tickets';
import { buildFarmTechTreePayload, saveFarmTechTreeCrop, unlockFarmTechTreeNode } from '../tech-tree';
import { cancelFarmWorkshopJob, claimAllReadyFarmWorkshopJobs, claimFarmWorkshopJob, getFarmWorkshopState, hireFarmWorkshopWorker, startFarmWorkshopJob, unlockFarmWorkshopStation } from '../workshop';
import { startFarmWorkshopBatchBrew, stopFarmWorkshopContinuousBrewing, unlockFarmWorkshopBatchBrew } from '../workshop';
import { handleFarmAction } from './web-actions';
import { handleAdminConfig, handleAdminWeather } from './web-admin';
import { buildBootstrap, buildVisitPayload } from './web-bootstrap';
import { buildWebFarmView } from './web-farm';
import { errResp, getDisplayNames, gidOf, jsonResp, okResp } from './web-model';
import { DEFAULT_FARM_USER_PREFERENCES, FarmUserPreferences, getFarmUserPreferences, saveFarmUserPreferences, clearFarmGigantamaxProgress } from '../user-preferences';
/** 处理 /FSfarm/api/* 请求 */
export async function handleFsFarmApi(request: Request, env: Env, url: URL): Promise<Response> {
  const path = url.pathname.replace(/^\/FSfarm\/api\/?/, '');
  const method = request.method || 'GET';
  // 公开显示清单：无需登录、不读数据库、不含任何会话/玩家/余额数据
  if (path === 'ui' && method === 'GET') {
    const gid = gidOf(env);
    // 仅缓存可由队列重建的展示字典 30 秒；余额、库存、地块、天气状态从不进入此缓存。
    const edgeCache = typeof caches !== 'undefined' ? caches.default : null;
    const cacheKey = new Request(`${new URL(request.url).origin}/__cache/fsfarm-ui-v12?gid=${encodeURIComponent(gid)}&mode=${isTestMode(env) ? 'test' : 'normal'}`, { method: 'GET' });
    const cachedDisplay = edgeCache ? await edgeCache.match(cacheKey).catch(() => null) : null;
    if (cachedDisplay) return cachedDisplay;
    const testMode = isTestMode(env);
    const [visitCooldownMinutes, tuning] = await Promise.all([getEffectiveFarmVisitCooldownMinutes(env, gid).catch(() => 60), getFarmGameConfig(env.DB, gid)]);
    const display = buildFsFarmDisplay({ visitCooldownMinutes, tuning, testMode });
    if (testMode) {
      display.auth.gateTitle = '创建或进入测试农场';
      display.auth.gateSubtitle = '输入用户名即可开始测试。首次创建赠送 100000 资历；再次输入同一用户名可继续原测试账户。';
      display.auth.gateHint = '账号身份保存在此浏览器的签名 Cookie 中，不使用 Discord 登录。';
      display.auth.gateLogin = '进入测试农场';
    }
    const response = okResp({ display, testMode: isTestMode(env) });
    if (edgeCache) {
      // 必须用 clone 的流写缓存；直接消费 response.body 会把要返回给客户端的响应体锁死/耗尽。
      const clone = response.clone();
      const cacheable = new Response(clone.body, { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=30' } });
      await edgeCache.put(cacheKey, cacheable).catch(() => null);
    }
    return response;
  }
  if (path === 'player/test-login' && method === 'POST') return await handleTestPlayerLogin(request, env);
  if (path === 'farmer-friend' && method === 'GET') {
    try {
      return okResp(await buildFarmerFriendChapters(env, gidOf(env)));
    } catch (error) {
      console.error('[fsfarm] farmer friend load error', error);
      return errResp('农民之友加载失败，请稍后重试', 500);
    }
  }
  const session = await getAnySession(request, env);
  if (!session) return errResp('未登录', 401);
  const gid = gidOf(env);
  const uid = session.uid;
  let body: Record<string, unknown> = {};
  if (method === 'POST') {
    try { body = (await request.json()) as Record<string, unknown>; } catch { return errResp('请求体格式错误'); }
  }
  try {
    if (path === 'bootstrap' && method === 'GET') {
      const data = await buildBootstrap(env, gid, session);
      // buildBootstrap 内部不能拿 request 计算管理员身份，这里补上 owner 标记
      const mod = await getSession(request, env).catch(() => null);
      data.isOwner = !!(mod && mod.ok && mod.moderator.role === 'owner');
      // 非所有者不读取、不下发全服运行参数，设置页只展示个人偏好
      if (!data.isOwner) delete data.config;
      return okResp(data);
    }
    if (path === 'tech-tree' && method === 'GET') {
      const mod = await getSession(request, env).catch(() => null);
      const canEdit = !!(mod && mod.ok && mod.moderator.role === 'owner');
    return okResp({ ...await buildFarmTechTreePayload(env.DB, gid, canEdit, uid) });
    }
    if (path === 'tech-tree/save' && method === 'POST') {
      // 科技树编辑模式只允许站点 owner：写接口强制校验管理员会话，普通成员无法改布局。
      const owner = await requireOwner(request, env);
      if (!owner.ok) return errResp(owner.error, owner.status);
      const cropKey = String(body.cropKey || '');
      const saved = await saveFarmTechTreeCrop(env.DB, gid, cropKey, body.nodes, uid, body.revision);
      if (!saved.ok) return errResp(saved.error, saved.stale ? 409 : 400);
      return okResp(saved);
    }
    if (path === 'tech-tree/unlock' && method === 'POST') {
      const unlocked = await unlockFarmTechTreeNode(env.DB, gid, uid, body.cropKey, body.nodeId, body.revision);
      if (!unlocked.ok) return errResp(unlocked.error, unlocked.stale ? 409 : 400);
      return okResp({ message: '节点已解锁', cropKey: unlocked.cropKey, nodeId: unlocked.nodeId, unlockedNodeIds: unlocked.unlockedNodeIds, effectTotals: unlocked.effectTotals });
    }
    if (path === 'workshop' && method === 'GET') {
      return okResp(await getFarmWorkshopState(env.DB, gid, uid));
    }
    if (path === 'workshop/unlock' && method === 'POST') {
      const r = await unlockFarmWorkshopStation(env.DB, gid, uid, body.stationKey);
      if (!r.ok) return errResp(r.message, 400);
      return okResp({ message: r.message, state: await getFarmWorkshopState(env.DB, gid, uid) });
    }
    if (path === 'workshop/batch/unlock' && method === 'POST') {
      const r = await unlockFarmWorkshopBatchBrew(env.DB, gid, uid, String(body.stationKey || '') || undefined);
      if (!r.ok) return errResp(r.message, 400);
      return okResp({ ...r, state: await getFarmWorkshopState(env.DB, gid, uid) });
    }
    if (path === 'workshop/batch/start' && method === 'POST') {
      const r = await startFarmWorkshopBatchBrew(env.DB, gid, uid, body);
      if (!r.ok) return errResp(r.message, 400);
      return okResp({ ...r, state: await getFarmWorkshopState(env.DB, gid, uid) });
    }
    if (path === 'workshop/batch/continuous/stop' && method === 'POST') {
      const r = await stopFarmWorkshopContinuousBrewing(env.DB, gid, uid);
      if (!r.ok) return errResp(r.message, 400);
      return okResp({ ...r, state: await getFarmWorkshopState(env.DB, gid, uid) });
    }
    if (path === 'workshop/hire' && method === 'POST') {
      const r = await hireFarmWorkshopWorker(env.DB, gid, uid);
      if (!r.ok) return errResp(r.message, 400);
      return okResp({ message: r.message, workerCount: r.workerCount, balance: r.balance, state: await getFarmWorkshopState(env.DB, gid, uid) });
    }
    if (path === 'workshop/start' && method === 'POST') {
      const r = await startFarmWorkshopJob(env.DB, gid, uid, body.stationKey, body.inputs);
      if (!r.ok) return errResp(r.message, 400);
      return okResp({ message: r.message, jobId: r.jobId, state: await getFarmWorkshopState(env.DB, gid, uid) });
    }
    if (path === 'workshop/claim' && method === 'POST') {
      const jobId = Number(body.jobId);
      if (!Number.isSafeInteger(jobId) || jobId <= 0) return errResp('无效的加工任务', 400);
      const r = await claimFarmWorkshopJob(env.DB, gid, uid, jobId);
      if (!r.ok) return errResp(r.message, 400);
      return okResp({ message: r.message, state: await getFarmWorkshopState(env.DB, gid, uid) });
    }
    if (path === 'workshop/claim-all' && method === 'POST') {
      const r = await claimAllReadyFarmWorkshopJobs(env.DB, gid, uid);
      if (!r.ok) return errResp(r.message, 400);
      return okResp({ ...r, state: await getFarmWorkshopState(env.DB, gid, uid) });
    }
    if (path === 'workshop/cancel' && method === 'POST') {
      const jobId = Number(body.jobId);
      if (!Number.isSafeInteger(jobId) || jobId <= 0) return errResp('无效的加工任务', 400);
      const r = await cancelFarmWorkshopJob(env.DB, gid, uid, jobId);
      if (!r.ok) return errResp(r.message, 400);
      return okResp({ message: r.message, state: await getFarmWorkshopState(env.DB, gid, uid) });
    }
    if (path === 'preferences' && method === 'GET') {
      const preferences = await getFarmUserPreferences(env.DB, gid, uid).catch(() => ({ ...DEFAULT_FARM_USER_PREFERENCES }));
      return okResp({ preferences });
    }
    if (path === 'preferences' && method === 'POST') {
      const patch: Partial<FarmUserPreferences> = {};
      if (typeof body.boxPlantSelect === 'boolean') patch.boxPlantSelect = body.boxPlantSelect;
      if (typeof body.boxHarvestSelect === 'boolean') patch.boxHarvestSelect = body.boxHarvestSelect;
      if (typeof body.boxClearSelect === 'boolean') patch.boxClearSelect = body.boxClearSelect;
      if (typeof body.boxCompostSelect === 'boolean') patch.boxCompostSelect = body.boxCompostSelect;
      if (typeof body.boxFertilizeSelect === 'boolean') patch.boxFertilizeSelect = body.boxFertilizeSelect;
      if (typeof body.darkMode === 'boolean') patch.darkMode = body.darkMode;
      if (typeof body.gigantamaxEnabled === 'boolean') patch.gigantamaxEnabled = body.gigantamaxEnabled;
      if (Object.keys(patch).length === 0) return errResp('没有可保存的设置项');
      const preferences = await saveFarmUserPreferences(env.DB, gid, uid, patch);
      if (preferences.gigantamaxEnabled === false) await clearFarmGigantamaxProgress(env.DB, gid, uid).catch((e) => console.error('[fsfarm] clear gigantamax progress error', e));
      return okResp({ message: '个人设置已保存', preferences });
    }
    if (path === 'farm' && method === 'GET') {
      // 仅当前登录用户打开自己的农场时触发红土地每日肥料发放；拜访东道主不走这里
      const sessionName = String(session.name || '').trim();
      const namePromise = sessionName
        ? Promise.resolve(sessionName)
        : getDisplayNames(env, gid, [uid]).catch(() => new Map<string, string>()).then((m) => m.get(uid) || session.name || `成员${uid.slice(-4)}`);
      const noticesPromise = consumeVisitNoticesSafe(env, gid, uid).catch(() => '');
      const farmPlayer = await getFarmPlayer(env.DB, gid, uid).catch(() => null);
      const dailyGrantInfo = await ensureDailyRedFertilizerGrant(env, gid, uid, Date.now(), farmPlayer).catch(() => null);
      const dailyGrant = farmDailyFertilizerGrantMessage(dailyGrantInfo);
      const name = await namePromise;
      const [view, notices] = await Promise.all([
        buildWebFarmView(env, gid, uid, name, { farmPlayer }),
        noticesPromise,
      ]);
      return okResp({ ...view, notices, dailyGrant });
    }
    if (path === 'farm/action' && method === 'POST') return await handleFarmAction(env, gid, uid, body, session.name || '');
    if (path === 'food/eat' && method === 'POST') {
      const r = await eatFarmFood(env, gid, uid, body.itemId, body.quality);
      if (!r.ok) return errResp(r.message, 400);
      const farm = await buildWebFarmView(env, gid, uid, session.name || `成员${uid.slice(-4)}`);
      return okResp({ message: r.message, effect: r.effect, farm });
    }
    if (path === 'market' && method === 'GET') {
      return okResp(await getFarmMarketState(env, gid, uid, {
        tab: url.searchParams.get('tab') || 'seniority',
        kind: url.searchParams.get('kind') || '',
        q: url.searchParams.get('q') || '',
      }));
    }
    if (path === 'market/create' && method === 'POST') {
      const r = await createFarmMarketListing(env, gid, uid, body);
      return r.ok ? okResp({ message: r.message, listingId: r.listingId }) : errResp(r.message, 400);
    }
    if (path === 'market/buy' && method === 'POST') {
      const r = await buyFarmMarketListing(env, gid, uid, body.listingId, body.quantity);
      return r.ok ? okResp(r) : errResp(r.message, 400);
    }
    if (path === 'market/barter' && method === 'POST') {
      const r = await acceptFarmMarketBarter(env, gid, uid, body.listingId);
      return r.ok ? okResp(r) : errResp(r.message, 400);
    }
    if (path === 'market/cancel' && method === 'POST') {
      const r = await cancelFarmMarketListing(env.DB, gid, uid, body.listingId);
      return r.ok ? okResp(r) : errResp(r.message, 400);
    }
    if (path === 'market/slogan' && method === 'POST') {
      const r = await saveFarmMarketSlogan(env, gid, uid, body.slogan);
      return r.ok ? okResp(r) : errResp(r.message, 400);
    }
    if (path === 'player/claim' && method === 'POST') {
      const existing = await getFarmPlayer(env.DB, gid, uid).catch(() => null);
      if (existing?.land) return errResp('你已经认领过土地了');
      const landKey = String(body.landKey || '');
      if (!FARM_LANDS.some((l) => l.key === landKey)) return errResp('未知土地类型');
      const ok = await claimFarmLand(env.DB, gid, uid, landKey);
      if (!ok) return errResp('认领失败，可能已经认领过土地');
      const land = await getEffectiveFarmLand(env.DB, gid, landKey) || FARM_LANDS[0];
      return okResp({ message: `已认领${land.name}，开始种地吧`, farm: await buildWebFarmView(env, gid, uid, session.name || `成员${uid.slice(-4)}`) });
    }
    if ((path === 'shop/buy' || path === 'shop/recycle') && method === 'POST') {
      const itemId = Number(body.itemId);
      if (!Number.isFinite(itemId)) return errResp('未知商品');
      const r = body.quantity !== undefined && body.quantity !== null
        ? await purchaseFarmShopBulk(env, gid, uid, itemId, body.quantity)
        : await purchaseFarmShopItem(env, gid, uid, itemId);
      return r.ok ? okResp({ message: r.message }) : errResp(r.message);
    }
    if (path === 'visit/start' && method === 'POST') {
      const ownerId = String(body.ownerId || '');
      if (!ownerId) return errResp('请选择拜访对象');
      const useStealTicket = body.useStealTicket === true;
      const useSuperSteal = body.useSuperSteal === true;
      const r = await startFarmVisit(env, gid, uid, ownerId, { useStealTicket, useSuperSteal });
      if (!r.ok || !r.visit) return errResp(r.message || '无法发起拜访');
      const ownerName = (await getDisplayNames(env, gid, [ownerId])).get(ownerId) || `成员${ownerId.slice(-4)}`;
      const ticketState = await getFarmStealTicketState(env.DB, gid, uid).catch(() => ({ tickets: 0, harvestProgress: 0 }));
      return okResp({
        visitId: r.visit.id,
        usedStealTicket: useStealTicket || useSuperSteal,
        usedSuperSteal: useSuperSteal,
        stealTickets: { tickets: ticketState.tickets, max: FARM_STEAL_TICKET_MAX, harvestProgress: ticketState.harvestProgress, progressMax: FARM_STEAL_TICKET_UNITS_PER_TICKET },
        message: useSuperSteal
          ? `已消耗 ${FARM_VISIT_SUPER_STEAL_TICKET_COST} 张偷菜券开启超级偷窃，进入 ${ownerName} 的土地：本次可照料 0 次、偷菜 ${Number(r.visit.steal_remaining) || 0} 次（偷取巨大化消耗 3 次偷菜额度）`
          : useStealTicket
            ? `已使用 1 张偷菜券，进入 ${ownerName} 的土地：本次可照料 ${Number(r.visit.help_remaining) || 0} 次、偷菜 ${Number(r.visit.steal_remaining) || 0} 次（偷取巨大化消耗 3 次偷菜额度）`
            : `已进入 ${ownerName} 的土地：本次未使用偷菜券，只有 6 次照料额度，没有偷菜次数`,
      });
    }
    if (path === 'visit/history' && method === 'GET') {
      const limitParam = url.searchParams.get('limit');
      const rawLimit = limitParam === null || limitParam.trim() === '' ? NaN : Number(limitParam);
      const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(50, Math.trunc(rawLimit))) : 10;
      const rawCursor = String(url.searchParams.get('cursor') || '').trim();
      type HistoryCursor = { m?: { at: number; id: number }; s?: { endAt: number; startAt: number; visitorId: string } };
      let cursor: HistoryCursor | null = null;
      if (rawCursor) {
        try {
          const parsed = JSON.parse(rawCursor) as HistoryCursor;
          if (parsed && typeof parsed === 'object') cursor = parsed;
        } catch { cursor = null; }
      }
      const history = await buildFarmVisitHistory(env.DB, gid, uid);
      // 分组口径沿用共享后端：先按访客+29分钟窗口完成分组，再以“最后一条消息/最后一个分组”的键集游标翻页，
      // 绝不在网页层重新合并或拆组；新增的较新记录不会让旧页位移或漏组。
      const remainingMessages = history.messages.filter((m) => !cursor?.m
        || m.at < cursor.m.at
        || (m.at === cursor.m.at && m.visitId < cursor.m.id));
      const groupsDesc = [...history.steals].sort((a, b) => b.endAt - a.endAt || b.startAt - a.startAt || b.visitorId.localeCompare(a.visitorId));
      const remainingSteals = groupsDesc.filter((s) => !cursor?.s
        || s.endAt < cursor.s.endAt
        || (s.endAt === cursor.s.endAt && (s.startAt < cursor.s.startAt || (s.startAt === cursor.s.startAt && s.visitorId < cursor.s.visitorId))));
      const pageMessages = remainingMessages.slice(0, limit);
      const pageSteals = remainingSteals.slice(0, limit);
      const lastMessage = pageMessages[pageMessages.length - 1];
      const lastSteal = pageSteals[pageSteals.length - 1];
      const nextCursorObj = {
        ...(remainingMessages.length > pageMessages.length && lastMessage ? { m: { at: lastMessage.at, id: lastMessage.visitId } } : {}),
        ...(remainingSteals.length > pageSteals.length && lastSteal ? { s: { endAt: lastSteal.endAt, startAt: lastSteal.startAt, visitorId: lastSteal.visitorId } } : {}),
      };
      const hasMore = !!(nextCursorObj.m || nextCursorObj.s);
      const nextCursor = hasMore ? JSON.stringify(nextCursorObj) : null;
      const ids = Array.from(new Set([
        ...pageMessages.map((m) => m.visitorId),
        ...pageSteals.map((s) => s.visitorId),
      ]));
      const names = ids.length ? await getDisplayNames(env, gid, ids).catch(() => new Map<string, string>()) : new Map<string, string>();
      const nameOf = (id: string) => names.get(id) || `成员${id.slice(-4)}`;
      const steals = await Promise.all(pageSteals.map(async (s) => {
        const availability = await getFarmRevengeAvailability(env.DB, gid, uid, s.visitorId, { startAt: s.startAt, endAt: s.endAt });
        return {
          ...s,
          visitorName: nameOf(s.visitorId),
          availableRevengeCredits: Math.max(0, Math.trunc(Number(availability.availableRevengeCredits) || 0)),
          targetOffline: availability.targetOffline === true,
        };
      }));
      return okResp({
        from: history.from,
        to: history.to,
        messages: pageMessages.map((m) => ({ ...m, visitorName: nameOf(m.visitorId) })),
        steals,
        nextCursor,
        hasMore,
      });
    }
    if (path === 'visit/history/revenge' && method === 'POST') {
      const thiefId = String(body.visitorId || '').trim();
      if (!thiefId) return errResp('请选择要复仇的偷菜者');
      const startAt = Number(body.startAt);
      const endAt = Number(body.endAt);
      const range = Number.isFinite(startAt) && Number.isFinite(endAt) ? { startAt, endAt } : undefined;
      const requestId = String(body.requestId || '').trim();
      if (!requestId) return errResp('缺少复仇请求标识，请重试');
      const r = await startRevengeFarmVisit(env, gid, uid, thiefId, range, requestId);
      if (!r.ok || !r.visit) return errResp(r.message || '无法发起复仇拜访');
      const thiefName = (await getDisplayNames(env, gid, [thiefId])).get(thiefId) || `成员${thiefId.slice(-4)}`;
      return okResp({ visitId: r.visit.id, message: `已发起对 ${thiefName} 的复仇拜访：0 次照料额度、3 次偷菜额度，无冷却。` });
    }
    if (path === 'visit' && method === 'GET') {
      const visitId = Number(url.searchParams.get('visitId') || 0);
      const visit = await getFarmVisit(env.DB, visitId);
      if (!visit || visit.guild_id !== gid) return errResp('拜访记录不存在，请重新发起拜访');
      if (String(visit.visitor_id) !== String(uid)) return errResp('只有发起本次拜访的人可以查看');
      return okResp(await buildVisitPayload(env, gid, visit));
    }
    if (path === 'visit/action' && method === 'POST') {
      const visitId = Number(body.visitId);
      const slot = Number(body.slot);
      const action = String(body.action || '');
      const visitRow = await getFarmVisit(env.DB, visitId);
      if (!visitRow || visitRow.guild_id !== gid || String(visitRow.visitor_id) !== String(uid)) return errResp('未知地块');
      const hostLandTech = await getFarmLandTechEffects(env.DB, gid, String(visitRow.owner_id));
      if (!isFarmSlotAllowed(slot, hostLandTech)) return errResp('未知地块');
      let r: { ok: boolean; message: string; stolen?: number; mineTriggered?: boolean; mineFee?: number };
      if (action === 'water' || action === 'weed') r = await performFarmVisitAction(env, gid, visitId, uid, slot, action);
      else if (action === 'fertilize') {
        const itemId = Number(body.itemId);
        if (!Number.isFinite(itemId)) return errResp('未知肥料');
        r = await performFarmVisitFertilize(env, gid, visitId, uid, slot, itemId);
      } else if (action === 'steal') r = await performFarmVisitSteal(env, gid, visitId, uid, slot);
      else return errResp('未知互动');
      if (!r.ok) return errResp(r.message || '互动失败');
      if (r.mineTriggered) return okResp({ message: r.message, mineTriggered: true, mineFee: r.mineFee ?? 0 });
      const visit = await getFarmVisit(env.DB, visitId);
      if (!visit) return errResp('拜访记录不存在，请重新发起拜访');
      const message = await humanizeMentions(env, gid, r.message);
      const ticketState = await getFarmStealTicketState(env.DB, gid, uid).catch(() => ({ tickets: 0, harvestProgress: 0 }));
      return okResp({
        message,
        ...(r.stolen !== undefined ? { stolen: r.stolen } : {}),
        ...(await buildVisitPayload(env, gid, visit)),
    stealTickets: { tickets: ticketState.tickets, max: FARM_STEAL_TICKET_MAX, harvestProgress: ticketState.harvestProgress, progressMax: FARM_STEAL_TICKET_UNITS_PER_TICKET },
      });
    }
    if (path === 'visit/message' && method === 'POST') {
      const visitId = Number(body.visitId);
      if (!Number.isInteger(visitId) || visitId <= 0) return errResp('拜访记录不存在');
      const r = await leaveFarmVisitMessage(env, gid, visitId, uid, body.message);
      if (!r.ok) return errResp(r.error || '留言保存失败，请稍后重试');
      return okResp({ saved: !!r.saved, text: r.text || '', message: r.message || '' });
    }
    if (path === 'land/change' && method === 'POST') {
      const landKey = String(body.landKey || '');
      const r = await changeFarmLand(env, gid, uid, landKey);
      if (!r.ok) {
        const status = r.code === 'conflict' ? 409 : 400;
        return jsonResp({ ok: false, error: r.message, code: r.code, balance: r.balance }, status);
      }
      return okResp({ message: r.message, balance: r.balance, landKey: r.land?.key || landKey });
    }
    if (path === 'exhibit' && method === 'POST') {
      const r = await setGoldenExhibit(env, gid, uid, body.key);
      if (!r.ok) return errResp(r.message);
      const farm = await buildWebFarmView(env, gid, uid, session.name || `成员${uid.slice(-4)}`, { exhibitTitle: FSFARM_DISPLAY.farm.exhibit.title });
      return okResp({ message: r.message, exhibitKey: r.key || '', farm });
    }
    if (path === 'offline/toggle' && method === 'POST') {
      const r = await toggleFarmOffline(env, gid, uid);
      if (!r.ok) return errResp(r.message);
      return okResp({ active: r.active, offlineStartedAt: r.active ? r.startedAt ?? null : null, message: r.message, durationMs: r.durationMs ?? 0, periods: r.periods ?? 0, rewards: r.rewards ?? [], rewardText: r.rewardText ?? '', showPopup: !!r.showPopup });
    }
    if (path === 'admin/config' && method === 'POST') {
      const owner = await requireOwner(request, env);
      if (!owner.ok) return errResp(owner.error, owner.status);
      return await handleAdminConfig(env, gid, body);
    }
    if (path === 'admin/weather' && method === 'POST') {
      const owner = await requireOwner(request, env);
      if (!owner.ok) return errResp(owner.error, owner.status);
      return await handleAdminWeather(env, gid, body);
    }
    return errResp('接口不存在', 404);
  } catch (e) {
    console.error('[fsfarm] api error', e);
    return errResp('服务器内部错误', 500);
  }
}
