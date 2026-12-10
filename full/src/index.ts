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
import { processDueSeniorityGrants, processDueActivities, processDueWardrobe, processDueRedPackets } from './seniority';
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
import { handleStockGet, handleStockAdvance, handleStockRollback, handleStockFee, handlePublicStock, handleStockShortConfig, handleStockBetConfig } from './api/stock';
import type { Env } from './types';

// 简易按 IP 限流（进程内，近似；跨 isolate 不共享）
const rlBuckets = new Map<string, { t: number; c: number }>();
function isRateLimited(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const e = rlBuckets.get(key);
  if (!e || now - e.t > windowMs) { rlBuckets.set(key, { t: now, c: 1 }); return false; }
  e.c += 1;
  return e.c > limit;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // 健康检查
    if (url.pathname === '/api/health') {
      return new Response(JSON.stringify({ ok: true }), { headers: { 'Content-Type': 'application/json' } });
    }

    // 热度 bot 日榜推送（HMAC 签名，公开端点）
    if (url.pathname === '/api/integrations/heat' && request.method === 'POST') {
      return handleHeatPush(request, env);
    }

    if (url.pathname.startsWith('/api/')) {
      try {
        return await handleApi(request, env, url, ctx);
      } catch (e) {
        console.error('API error:', e);
        return jsonError(500, '服务器内部错误');
      }
    }

    // 游客端股票页（/gupiao/ → static/gupiao/index.html）
    if (url.pathname === '/gupiao') {
      return Response.redirect(new URL('/gupiao/', request.url).toString(), 302);
    }
    if (url.pathname === '/gupiao/') {
      return env.ASSETS.fetch(new Request(new URL('/gupiao/index.html', request.url).toString(), request));
    }

    // 其余路径 → 静态资源
    return env.ASSETS.fetch(request);
  },
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(processDueRestores(env).catch((e) => console.error('scheduled restore error:', e)));
    ctx.waitUntil(processDueAppeals(env).catch((e) => console.error('scheduled appeal error:', e)));
    ctx.waitUntil(syncAppealRoles(env).catch((e) => console.error('scheduled appeal-role sync error:', e)));
    ctx.waitUntil(processDueSeniorityGrants(env).catch((e) => console.error('scheduled seniority grant expiry error:', e)));
    ctx.waitUntil(processDueActivities(env).catch((e) => console.error('scheduled activity settle error:', e)));
    ctx.waitUntil(processDueWardrobe(env).catch((e) => console.error('scheduled wardrobe expiry error:', e)));
    ctx.waitUntil(processDueRedPackets(env).catch((e) => console.error('scheduled red packet refund error:', e)));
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
  if (pathname === '/api/auth/login' && method === 'GET') return handleLogin(request, env);
  if (pathname === '/api/auth/callback' && method === 'GET') return handleCallback(request, env);
  if (pathname === '/api/auth/me' && method === 'GET') return handleMe(request, env);
  if (pathname === '/api/auth/logout' && method === 'POST') return handleLogout(request, env);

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

  // ---- Bot 身份组配置（owner）----
  if (pathname === '/api/settings') {
    if (method === 'GET') return handleGetSettings(request, env);
    if (method === 'PUT' || method === 'POST') return handleSaveSettings(request, env);
  }

  // ---- 股票系统（仅所有者） ----
  if (pathname === '/api/public/stock' && method === 'GET') return handlePublicStock(env);
  if (pathname === '/api/stock' && method === 'GET') return handleStockGet(request, env);
  if (pathname === '/api/stock/advance' && method === 'POST') return handleStockAdvance(request, env);
  if (pathname === '/api/stock/rollback' && method === 'POST') return handleStockRollback(request, env);
  if (pathname === '/api/stock/fee' && method === 'POST') return handleStockFee(request, env);
  if (pathname === '/api/stock/short-config' && method === 'POST') return handleStockShortConfig(request, env);
  if (pathname === '/api/stock/bet-config' && method === 'POST') return handleStockBetConfig(request, env);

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
