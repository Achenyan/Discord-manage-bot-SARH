/** Worker 入口：路由分发（/api/* → API 处理，其余 → 静态资源） */
import { handleCallback, handleLogin, handleLogout, handleMe, getSession, jsonError } from './auth';
import { handlePublicBans, handlePublicUser } from './api/public';
import { handleBotStatus } from './api/bot';
import { handleDiscordInteraction } from './interactions';
import { handleBotSetup } from './commands';
import { handleGetSettings, handleSaveSettings } from './api/settings';
import { processDueRestores } from './restore';
import { processDueAppeals } from './appeals';
import { syncAppealRoles } from './appealrole';
import { serveEvidence } from './evidence';
import { processDueSeniorityGrants, processDueActivities, processDueWardrobe, processDueRedPackets, processDueForcedTitles } from './seniority';
import { pruneInteractionClaims } from './idempotency';
import {
handleGetConfig as handleSeniorityConfig,
handleSaveConfig as handleSeniorityConfigSave,
handleSavePrize,
handleSavePrizeWeights,
handleDeletePrize,
handleSaveItem,
handleDeleteItem,
handleRestockItem as handleSeniorityRestockItem,
handleReorderShop as handleSeniorityReorderShop,
handleListActivities as handleSeniorityActivities,
handleSaveActivity as handleSeniorityActivitySave,
handleDeleteActivity as handleSeniorityActivityDelete,
handleSettleActivityApi as handleSeniorityActivitySettle,
handleListTasks as handleSeniorityTasks,
handleSaveTask as handleSeniorityTaskSave,
handleDeleteTask as handleSeniorityTaskDelete,
handleListHeatPushes as handleSeniorityHeatPushes,
handleConfirmHeatPush as handleSeniorityHeatPushConfirm,
handleRejectHeatPush as handleSeniorityHeatPushReject,
handleSeniorityAccess as handleSeniorityAccessInfo,
handleListSeniorityPerms as handleSeniorityPermList,
handleSaveSeniorityPerms as handleSeniorityPermSave,
handleAccounts as handleSeniorityAccounts,
handleLedger as handleSeniorityLedger,
handlePending as handleSeniorityPending,
handleRetryPending as handleSeniorityRetryPending,
handleTestGrant as handleSeniorityTestGrant,
} from './api/seniority';
import { handleCreate as handlePunishmentCreate, handleDelete as handlePunishmentDelete, handleEnd, handleList as handlePunishmentList, handleRevoke } from './api/punishments';
import { handleProfile, handleSearch } from './api/users';
import { handleAdd as handleModeratorAdd, handleList as handleModeratorList, handleRemove as handleModeratorRemove } from './api/moderators';
import { handleList as handleAuditList } from './api/audit';
import { handleHeatPush } from './api/integrations';
import { handleSectorMap } from './api/sectormap';
import { handleStockShopList, handleStockShopSave, handleStockShopDelete, handleStockShopReorder } from './api/stockshop';
import { handleStockGet, handlePublicNews, handleStockAdvance, handleReorderSectors, runStockBucketFallback, handleStockRollback, handleStockFee, handlePublicStock, handleStockShortConfig, handleStockBetConfig, handleStockBroadcastConfig, handleStockBroadcastNews, handleSectorPush, handleSaveSector, handleDeleteSector, handleStockPushLog, handleStockFsPerson, handleStockRoundLimit, handleStockExposure, handleStockTax } from './api/stock';
import type { Env } from './types';
import { handleGetUsage, handlePublicUsage } from './api/usage';
import { handleChartImage } from './api/chart';
import { handleMessageRewrite, handleRewriteTargets } from './api/rewrite';
import { handlePropList, handlePropSave, handlePropDelete, handlePropGive } from './api/props';
import { handleFarmCropList, handleFarmCropSave, handleFarmCropDelete, handleFarmWeatherGet, handleFarmWeatherSave, handleFarmGiantGet, handleFarmGiantSave, handleFarmVisitGet, handleFarmVisitSave, handleFarmTuningGet, handleFarmTuningSave, handleFarmPropCropGet, handleFarmPropCropSave, handleFarmPropCropDelete, handleFarmTaxGet, handleFarmTaxSave, handleFarmVatGet, handleFarmVatSave, handleFarmWorkshopAdminGet, handleFarmWorkshopAdminSave, handleFarmWorkshopAdminPlayer } from './api/farm';
import { processDueFarmWorkshopContinuous } from './farm/workshop-continuous';
import { processDueFarmWeather } from './farm';
import { handleFarmImage } from './farm-image';
import { handleFarmShopList, handleFarmShopSave, handleFarmShopDelete, handleFarmShopRestock, handleFarmShopReorder } from './api/farmshop';
import { handleFsFarmApi } from './fsfarm';
import { checkStockPushStall } from './stock';
import { ensureChartSnapshots } from './chart-snap';
import { meterEnv, newMeter, recordUsage } from './usage';
import { accessGateResponse } from './access-gate';

// 简易按 IP 限流（进程内，近似；跨 isolate 不共享）
const rlBuckets = new Map<string, { t: number; c: number }>();
function isRateLimited(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const e = rlBuckets.get(key);
  if (!e || now - e.t > windowMs) { rlBuckets.set(key, { t: now, c: 1 }); return false; }
  e.c += 1;
  return e.c > limit;
}


/** 实际路由处理（包了 D1 用量计量后调用） */
async function routeRequest(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // 健康检查
    if (url.pathname === '/api/health') {
      return new Response(JSON.stringify({ ok: true }), { headers: { 'Content-Type': 'application/json' } });
    }

    // 热度 bot 日榜推送（HMAC 签名，公开端点）
    if (url.pathname === '/api/integrations/heat' && request.method === 'POST') {
      return handleHeatPush(request, env);
    }
    // 热度 bot 板块信息量推送（HMAC 签名，公开端点）
    if (url.pathname === '/api/integrations/stock' && request.method === 'POST') {
      return handleSectorPush(request, env);
    }
    // 热度 bot 转发的成员消息改写（HMAC 签名）：Worker 转换 → webhook 重发 → 删除原消息
    if (url.pathname === '/api/integrations/rewrite' && request.method === 'POST') {
      return handleMessageRewrite(request, env);
    }
    if (url.pathname === '/api/integrations/rewrite/targets' && request.method === 'GET') {
      return handleRewriteTargets(request, env);
    }
    // 热度 bot 拉取板块清单（HMAC 签名，只读）
    if (url.pathname === '/api/integrations/sector-map' && request.method === 'GET') {
      return handleSectorMap(request, env);
    }
    if (url.pathname.startsWith('/api/')) {
      try {
        return await handleApi(request, env, url, ctx);
      } catch (e) {
        console.error('API error:', e);
        return jsonError(500, '服务器内部错误');
      }
    }

    // FS农场网页版（/FSfarm/）：静态前端 + 复用 D1 的 /FSfarm/api/*
    if (url.pathname === '/FSfarm') {
      return Response.redirect(new URL('/FSfarm/', request.url).toString(), 302);
    }
    if (url.pathname.startsWith('/FSfarm/api/')) {
      try {
        return await handleFsFarmApi(request, env, url);
      } catch (e) {
        console.error('FSfarm API error:', e);
        return jsonError(500, '服务器内部错误');
      }
    }
    if (url.pathname === '/FSfarm/') {
      // 保留原始目录 URL；改写为 index.html 会触发 Assets 的规范 URL 307，形成 /FSfarm/ 重定向循环。
      return env.ASSETS.fetch(request);
    }

    // 游客端股票页（/gupiao/ → static/gupiao/index.html）
    if (url.pathname === '/gupiao') {
      return Response.redirect(new URL('/gupiao/', request.url).toString(), 302);
    }
    if (url.pathname === '/gupiao/') {
      return env.ASSETS.fetch(request);
    }

    // 其余路径 → 静态资源
    return env.ASSETS.fetch(request);
}


/** 定时任务实体（包了用量计量后调用） */
async function runScheduled(env: Env, ctx: ExecutionContext): Promise<void> {
  const tasks: Promise<unknown>[] = [];

    tasks.push(processDueRestores(env).catch((e) => console.error('scheduled restore error:', e)));
    tasks.push(processDueAppeals(env).catch((e) => console.error('scheduled appeal error:', e)));
    tasks.push(syncAppealRoles(env).catch((e) => console.error('scheduled appeal-role sync error:', e)));
    tasks.push(processDueSeniorityGrants(env).catch((e) => console.error('scheduled seniority grant expiry error:', e)));
    tasks.push(processDueActivities(env).catch((e) => console.error('scheduled activity settle error:', e)));
    tasks.push(processDueWardrobe(env).catch((e) => console.error('scheduled wardrobe expiry error:', e)));
    tasks.push(processDueForcedTitles(env).catch((e) => console.error('scheduled forced-title expiry error:', e)));
    tasks.push(processDueRedPackets(env).catch((e) => console.error('scheduled red packet refund error:', e)));
    tasks.push(pruneInteractionClaims(env).catch((e) => console.error('scheduled claim prune error:', e)));
    tasks.push(checkStockPushStall(env).catch((e) => console.error('scheduled stock stall check error:', e)));
    tasks.push(ensureChartSnapshots(env).catch((e) => console.error('scheduled chart snapshot error:', e)));
    tasks.push(runStockBucketFallback(env).catch((e) => console.error('scheduled stock bucket fallback error:', e)));
    tasks.push(processDueFarmWeather(env).catch((e) => console.error('scheduled farm weather error:', e)));
    tasks.push(processDueFarmWorkshopContinuous(env).catch((e) => console.error('scheduled farm continuous brewing error:', e)));
  ctx.waitUntil(Promise.allSettled(tasks));
  await Promise.allSettled(tasks);
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    // 临时运维访问门：未配置或到期后为空操作；启用期间在计量和路由之前直接拒绝非白名单 IP。
    const gated = accessGateResponse(request, env);
    if (gated) return gated;
    // 用量自检：把本次请求的 D1 读写行数累计到当天（usage_daily）
    const meter = newMeter();
    const meteredEnv = meterEnv(env, meter);
    const res = await routeRequest(request, meteredEnv, ctx);
    if (meter.queries > 0) {
      const day = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
      ctx.waitUntil(recordUsage(env.METRICS_DB || env.DB, env.GUILD_ID || '', day, meter));
    }
    return res;
  },
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    // 定时任务同样计入用量
    const meter = newMeter();
    const meteredEnv = meterEnv(env, meter);
    const done = runScheduled(meteredEnv, ctx);
    ctx.waitUntil(done.then(() => {
      if (meter.queries > 0) {
        const day = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
      return recordUsage(env.METRICS_DB || env.DB, env.GUILD_ID || '', day, meter);
      }
      return undefined;
    }));
  },
} satisfies ExportedHandler<Env>;

async function handleApi(request: Request, env: Env, url: URL, ctx: ExecutionContext): Promise<Response> {
  const { pathname } = url;
  const method = request.method;

  // 公开接口限流（bot/status 会触发多次 Discord API 调用）
  if (method === 'GET' && (pathname === '/api/bot/status' || pathname.startsWith('/api/public/'))) {
    const ip = request.headers.get('CF-Connecting-IP') || request.headers.get('x-forwarded-for') || 'unknown';
    if (isRateLimited(`pub:${ip}`, 120, 60000)) return jsonError(429, '请求过于频繁，请稍后再试');
  }

  // ---- Discord 交互端点 ----
  if (pathname === '/api/discord/interactions' && method === 'POST') {
    return handleDiscordInteraction(request, env, ctx);
  }
  if (pathname === '/api/bot/setup' && (method === 'GET' || method === 'POST')) {
    const sess = await getSession(request, env);
    if (!sess.ok) return jsonError(sess.reason === 'unauthorized' ? 403 : 401, sess.reason === 'unauthorized' ? '无管理权限' : '未登录');
    if (sess.moderator.role !== 'owner') return jsonError(403, '仅 owner 可初始化 Bot');
    return handleBotSetup(env);
  }

  // ---- 公开 ----
  if (pathname === '/api/public/bans' && method === 'GET') {
    return handlePublicBans(request, env);
  }
  if (pathname === '/api/bot/status' && method === 'GET') {
    return handleBotStatus(request, env);
  }
  const publicUserMatch = pathname.match(/^\/api\/public\/users\/([^/]+)$/);
  if (publicUserMatch && method === 'GET') {
    return handlePublicUser(request, env, decodeURIComponent(publicUserMatch[1]));
  }
  const evMatch = pathname.match(/^\/api\/evidence\/(.+)$/);
  if (evMatch && method === 'GET') {
    return serveEvidence(env, decodeURIComponent(evMatch[1]));
  }

  // ---- 认证 ----
  if (pathname === '/api/auth/login' && (method === 'GET' || method === 'POST')) return handleLogin(request, env);
  if (pathname === '/api/auth/callback' && method === 'GET') return handleCallback(request, env);
  if (pathname === '/api/auth/me' && method === 'GET') return handleMe(request, env);
  if (pathname === '/api/auth/logout' && (method === 'POST' || method === 'GET')) return handleLogout(request, env);

  // ---- 处罚记录 ----
  const punishEndMatch = pathname.match(/^\/api\/punishments\/(\d+)\/end$/);
  const punishMatch = pathname.match(/^\/api\/punishments\/(\d+)\/revoke$/);
  const punishDelMatch = pathname.match(/^\/api\/punishments\/(\d+)$/);
  if (pathname === '/api/punishments') {
    if (method === 'GET') return handlePunishmentList(request, env);
    if (method === 'POST') return handlePunishmentCreate(request, env);
  } else if (punishEndMatch && method === 'POST') {
    return handleEnd(request, env, Number(punishEndMatch[1]));
  } else if (punishMatch && method === 'POST') {
    return handleRevoke(request, env, Number(punishMatch[1]));
  } else if (punishDelMatch && method === 'DELETE') {
    return handlePunishmentDelete(request, env, Number(punishDelMatch[1]));
  }

  // ---- 用户查询 ----
  if (pathname === '/api/users/search' && method === 'GET') return handleSearch(request, env);
  const stockShopDelMatch = pathname.match(/^\/api\/stock\/shop\/(\d+)$/);
  if (stockShopDelMatch && method === 'DELETE') return handleStockShopDelete(request, env, Number(stockShopDelMatch[1]));
  const userMatch = pathname.match(/^\/api\/users\/([^/]+)$/);
  if (userMatch && method === 'GET') return handleProfile(request, env, userMatch[1]);

  // ---- 管理员白名单 ----
  if (pathname === '/api/moderators') {
    if (method === 'GET') return handleModeratorList(request, env);
    if (method === 'POST') return handleModeratorAdd(request, env);
  }
  const modMatch = pathname.match(/^\/api\/moderators\/([^/]+)$/);
  if (modMatch && method === 'DELETE') return handleModeratorRemove(request, env, modMatch[1]);

  // ---- 审计日志 ----
  if (pathname === '/api/audit' && method === 'GET') return handleAuditList(request, env);

  // ---- 用量自检（owner）----
  if (pathname === '/api/usage' && method === 'GET') return handleGetUsage(request, env);
  if (pathname === '/api/public/usage' && method === 'GET') return handlePublicUsage(env);
  if (pathname === '/api/public/news' && method === 'GET') return handlePublicNews(request, env);

  // ---- Bot 身份组配置（owner）----
  if (pathname === '/api/settings') {
    if (method === 'GET') return handleGetSettings(request, env);
    if (method === 'PUT' || method === 'POST') return handleSaveSettings(request, env);
  }

  // ---- 股票系统（仅所有者） ----
  if (pathname === '/api/public/stock' && method === 'GET') return handlePublicStock(request, env);
  if (pathname === '/api/farm/image' && method === 'GET') return handleFarmImage(request, env);
  {
    const m = /^\/api\/chart\/([A-Za-z0-9_]{1,20})\.png$/.exec(pathname);
    if (m && method === 'GET') return handleChartImage(request, env, m[1]);
  }
  if (pathname === '/api/stock' && method === 'GET') return handleStockGet(request, env);
  if (pathname === '/api/stock/advance' && method === 'POST') return handleStockAdvance(request, env);
  if (pathname === '/api/stock/rollback' && method === 'POST') return handleStockRollback(request, env);
  if (pathname === '/api/stock/fee' && method === 'POST') return handleStockFee(request, env);
  if (pathname === '/api/stock/round-limit' && method === 'POST') return handleStockRoundLimit(request, env);
  if (pathname === '/api/stock/exposure' && method === 'POST') return handleStockExposure(request, env);
  if (pathname === '/api/stock/tax' && method === 'POST') return handleStockTax(request, env);
  if (pathname === '/api/stock/short-config' && method === 'POST') return handleStockShortConfig(request, env);
  if (pathname === '/api/stock/bet-config' && method === 'POST') return handleStockBetConfig(request, env);
  if (pathname === '/api/stock/broadcast-config' && method === 'POST') return handleStockBroadcastConfig(request, env);
  if (pathname === '/api/stock/broadcast' && method === 'POST') return handleStockBroadcastNews(request, env);
  if (pathname === '/api/stock/sectors' && method === 'POST') return handleSaveSector(request, env);
  if (pathname === '/api/stock/sectors/reorder' && method === 'PUT') return handleReorderSectors(request, env);
  if (pathname === '/api/stock/shop/reorder' && method === 'PUT') return handleStockShopReorder(request, env);
  if (pathname === '/api/stock/fs-person' && method === 'POST') return handleStockFsPerson(request, env);
  if (pathname === '/api/stock/shop' && method === 'GET') return handleStockShopList(request, env);
  if (pathname === '/api/stock/shop' && method === 'POST') return handleStockShopSave(request, env);
  if (pathname === '/api/stock/push-log' && method === 'GET') return handleStockPushLog(request, env);
  const sectorDelMatch = pathname.match(/^\/api\/stock\/sectors\/(\d+)$/);
  if (sectorDelMatch && method === 'DELETE') return handleDeleteSector(request, env, Number(sectorDelMatch[1]));

  // ---- 资历系统 ----
  if (pathname === '/api/seniority/access' && method === 'GET') return handleSeniorityAccessInfo(request, env);
  if (pathname === '/api/seniority/perms') {
    if (method === 'GET') return handleSeniorityPermList(request, env);
    if (method === 'POST') return handleSeniorityPermSave(request, env);
  }
  if (pathname === '/api/seniority/config') {
    if (method === 'GET') return handleSeniorityConfig(request, env);
    if (method === 'PUT' || method === 'POST') return handleSeniorityConfigSave(request, env);
  }
  if (pathname === '/api/seniority/prizes' && method === 'POST') return handleSavePrize(request, env);
  if (pathname === '/api/seniority/prizes/weights' && (method === 'PUT' || method === 'POST')) return handleSavePrizeWeights(request, env);
  const prizeDelMatch = pathname.match(/^\/api\/seniority\/prizes\/(\d+)$/);
  if (prizeDelMatch && method === 'DELETE') return handleDeletePrize(request, env, Number(prizeDelMatch[1]));
  if (pathname === '/api/seniority/items' && method === 'POST') return handleSaveItem(request, env);
  if (pathname === '/api/props' && method === 'GET') return handlePropList(request, env);
  if (pathname === '/api/props' && method === 'POST') return handlePropSave(request, env);
  if (pathname === '/api/props/give' && method === 'POST') return handlePropGive(request, env);
  const propDelMatch = pathname.match(/^\/api\/props\/(\d+)$/);
  if (propDelMatch && method === 'DELETE') return handlePropDelete(request, env, Number(propDelMatch[1]));
  if (pathname === '/api/farm/crops' && method === 'GET') return handleFarmCropList(request, env);
  if (pathname === '/api/farm/crops' && method === 'POST') return handleFarmCropSave(request, env);
  const farmCropDelMatch = pathname.match(/^\/api\/farm\/crops\/(\d+)$/);
  if (farmCropDelMatch && method === 'DELETE') return handleFarmCropDelete(request, env, Number(farmCropDelMatch[1]));
  if (pathname === '/api/farm/weather' && method === 'GET') return handleFarmWeatherGet(request, env);
  if (pathname === '/api/farm/weather' && method === 'POST') return handleFarmWeatherSave(request, env);
  if (pathname === '/api/farm/giant' && method === 'GET') return handleFarmGiantGet(request, env);
  if (pathname === '/api/farm/giant' && method === 'POST') return handleFarmGiantSave(request, env);
  if (pathname === '/api/farm/prop-crops' && method === 'GET') return handleFarmPropCropGet(request, env);
  if (pathname === '/api/farm/prop-crops' && method === 'POST') return handleFarmPropCropSave(request, env);
  const farmPropCropDelMatch = pathname.match(/^\/api\/farm\/prop-crops\/(\d+)$/);
  if (farmPropCropDelMatch && method === 'DELETE') return handleFarmPropCropDelete(request, env, Number(farmPropCropDelMatch[1]));
  if (pathname === '/api/farm/visit' && method === 'GET') return handleFarmVisitGet(request, env);
  if (pathname === '/api/farm/visit' && method === 'POST') return handleFarmVisitSave(request, env);
  if (pathname === '/api/farm/tuning' && method === 'GET') return handleFarmTuningGet(request, env);
  if (pathname === '/api/farm/tuning' && method === 'POST') return handleFarmTuningSave(request, env);
  if (pathname === '/api/farm/tax' && method === 'GET') return handleFarmTaxGet(request, env);
    if (pathname === '/api/farm/tax' && method === 'POST') return handleFarmTaxSave(request, env);
    if (pathname === '/api/farm/vat' && method === 'GET') return handleFarmVatGet(request, env);
    if (pathname === '/api/farm/vat' && method === 'POST') return handleFarmVatSave(request, env);
  if (pathname === '/api/farm/workshop' && method === 'GET') return handleFarmWorkshopAdminGet(request, env);
  if (pathname === '/api/farm/workshop' && method === 'POST') return handleFarmWorkshopAdminSave(request, env);
  if (pathname === '/api/farm/workshop/player-workers' && method === 'POST') return handleFarmWorkshopAdminPlayer(request, env);
  if (pathname === '/api/farm/shop' && method === 'GET') return handleFarmShopList(request, env);
  if (pathname === '/api/farm/shop' && method === 'POST') return handleFarmShopSave(request, env);
  if (pathname === '/api/farm/shop/reorder' && method === 'PUT') return handleFarmShopReorder(request, env);
  const farmShopRestockMatch = pathname.match(/^\/api\/farm\/shop\/(\d+)\/restock$/);
  if (farmShopRestockMatch && method === 'POST') return handleFarmShopRestock(request, env, Number(farmShopRestockMatch[1]));
  const farmShopDelMatch = pathname.match(/^\/api\/farm\/shop\/(\d+)$/);
  if (farmShopDelMatch && method === 'DELETE') return handleFarmShopDelete(request, env, Number(farmShopDelMatch[1]));
  if (pathname === '/api/seniority/shop/reorder' && method === 'PUT') return handleSeniorityReorderShop(request, env);
  const restockMatch = pathname.match(/^\/api\/seniority\/items\/(\d+)\/restock$/);
  if (restockMatch && method === 'POST') return handleSeniorityRestockItem(request, env, Number(restockMatch[1]));
  const itemDelMatch = pathname.match(/^\/api\/seniority\/items\/(\d+)$/);
  if (itemDelMatch && method === 'DELETE') return handleDeleteItem(request, env, Number(itemDelMatch[1]));
  if (pathname === '/api/seniority/accounts' && method === 'GET') return handleSeniorityAccounts(request, env);
  if (pathname === '/api/seniority/ledger' && method === 'GET') return handleSeniorityLedger(request, env);
  if (pathname === '/api/seniority/pending' && method === 'GET') return handleSeniorityPending(request, env);
  const pendingRetryMatch = pathname.match(/^\/api\/seniority\/pending\/(\d+)\/retry$/);
  if (pendingRetryMatch && method === 'POST') return handleSeniorityRetryPending(request, env, Number(pendingRetryMatch[1]));
  if (pathname === '/api/seniority/test-grant' && method === 'POST') return handleSeniorityTestGrant(request, env);
  if (pathname === '/api/seniority/activities') {
    if (method === 'GET') return handleSeniorityActivities(request, env);
    if (method === 'POST') return handleSeniorityActivitySave(request, env);
  }
  const actDelMatch = pathname.match(/^\/api\/seniority\/activities\/(\d+)$/);
  if (actDelMatch && method === 'DELETE') return handleSeniorityActivityDelete(request, env, Number(actDelMatch[1]));
  const actSettleMatch = pathname.match(/^\/api\/seniority\/activities\/(\d+)\/settle$/);
  if (actSettleMatch && method === 'POST') return handleSeniorityActivitySettle(request, env, Number(actSettleMatch[1]));
  if (pathname === '/api/seniority/tasks') {
    if (method === 'GET') return handleSeniorityTasks(request, env);
    if (method === 'POST') return handleSeniorityTaskSave(request, env);
  }
  const taskDelMatch = pathname.match(/^\/api\/seniority\/tasks\/(\d+)$/);
  if (taskDelMatch && method === 'DELETE') return handleSeniorityTaskDelete(request, env, Number(taskDelMatch[1]));
  if (pathname === '/api/seniority/heat-pushes' && method === 'GET') return handleSeniorityHeatPushes(request, env, url.searchParams.get('status') || 'PENDING');
  const hpConfirmMatch = pathname.match(/^\/api\/seniority\/heat-pushes\/(\d+)\/confirm$/);
  if (hpConfirmMatch && method === 'POST') return handleSeniorityHeatPushConfirm(request, env, Number(hpConfirmMatch[1]));
  const hpRejectMatch = pathname.match(/^\/api\/seniority\/heat-pushes\/(\d+)\/reject$/);
  if (hpRejectMatch && method === 'POST') return handleSeniorityHeatPushReject(request, env, Number(hpRejectMatch[1]));

  return jsonError(404, '接口不存在');
}
