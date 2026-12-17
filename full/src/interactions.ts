/** Discord HTTP 交互端点：Slash 指令 /处罚（Ed25519 验签 + 真实处罚执行 + 留档） */
import { COMMAND_HELP } from './command-help';
import { buildFarmerFriendPage, parseFarmerFriendPage } from './farmer-friend';
import { startFarmVisit, getFarmVisit, buildFarmVisitView, buildFarmVisitPlantView, buildFarmVisitFertilizerMenu, performFarmVisitAction, performFarmVisitFertilize, performFarmVisitSteal, consumeFarmVisitNotices, FARM_VISIT_INTERACTIONS } from './farm-visit';
import { buildFarmRelandView, buildFarmRelandSuccessView, buildFarmRelandCancelView, changeFarmLand } from './farm-reland';
import { listGoldenStatues, listExhibitStatues, setGoldenExhibit, FARM_EXHIBIT_CLEAR_VALUE } from './farm-exhibit';
import { toggleFarmOffline } from './farm-offline';
import { FARM_LANDS, FARM_SOIL_COLOR, FARM_GIANT_MULTIPLIER, getFarmLand, getFarmPlayer, claimFarmLand, buildFarmClaimView, buildFarmView, buildFarmCropPicker, buildFarmPlantView, buildFarmFertilizerMenu, listFarmCrops, listFarmPlots, getFarmPlot, getFarmCrop, getFarmPlotBuff, plantFarmCrop, plantFarmCropWithSeed, listFarmSeeds, harvestFarmPlot, waterFarmPlot, weedFarmPlot, waterAllFarmPlots, weedAllFarmPlots, clearAllDamagedFarmPlots, harvestAllFruitingFarmPlots, fertilizeAllFarmPlots, plantAllEmptyFarmPlots, buildFarmSeedBagMenu, buildFarmBasinMenu, buildDiamondCompostConfirmView, compostAllEligibleFarmPlots, placePotatoMine, uprootFarmPlot, compostFarmPlot, useFarmFertilizer, processFarmGiantCandidates, getFarmFruitEmoji, formatFarmRemain, FARM_SLOT_COUNT, ensureFarmWeather, getFarmCropAttributeDef, normalizeFarmToolKind, getFarmToolKindLabel, describeFarmToolEffect, isPermanentFarmToolKind, isRedLandExclusiveFarmItem, FARM_RED_LAND_EXCLUSIVE_HINT, FARM_RED_LAND_EXCLUSIVE_BUTTON, ensureDailyRedFertilizerGrant, farmDailyFertilizerGrantMessage, getFarmFertilizerGrowthMinutes, type FarmCrop, type FarmLandDef } from './farm';
import {
  addAppealVote,
  addAudit,
  deleteAppeal,
  getAppeal,
  getBotConfig,
  getOpenAppealForPunishment,
  getPunishment,
  hasAppealedThisMonth,
  insertAppeal,
  insertPunishment,
  listAppealablePunishments,
  setAppealMessage,
  tallyAppealVotes,
  upsertUser,
  type BotConfig,
} from './db';
import { addMemberRole, removeMemberRole, getMemberRoles, clearMemberTimeout, unbanMember } from './discord';
import { grantAppealRole, revokeAppealRole } from './appealrole';
import { storeEvidence } from './evidence';
import {
  doCheckin,
  doLotteryBatch,
  doPurchase,
  getBalance,
  earn,
  getLedger,
  getSeniorityConfig,
  hasSeniorityPermission,
  listShopItems,
  buildNoticeContent,
  listWardrobe,
  equipWardrobeItem,
  unequipWardrobe,
  syncWardrobeFromMember,
  getEquippedItem,
  businessDate,
  createRedPacket,
  grabRedPacket,
  getRedPacket,
  listRedPacketClaims,
  setRedPacketMessage,
  pickDefaultRemark,
  applyRoleGrant,
  addForcedTitle,
  BADTITLE_MINUTES,
  type RedPacket,
  type WardrobeItem,
  type SeniorityConfig,
} from './seniority';
import { getChartSnapshotSeq } from './chart-snap';
import { listUserProps, listProps, getPropById, consumeOneProp, addUserProp, addGptifyUses, GPTIFY_USES_PER_USE, addClaudeUses, clearClaudeUses, clearGptifyUses, CLAUDE_USES_PER_USE, addDeepseekUses, clearDeepseekUses, DEEPSEEK_USES_PER_USE, addDoubaoUses, clearDoubaoUses, DOUBAO_USES_PER_USE, addCatgirlUses, clearCatgirlUses, CATGIRL_USES_PER_USE, addPhantomUses, clearPhantomUses, PHANTOM_USES_PER_USE } from './props';
import { getFeePercent, getFeeThreshold, getBetConfig, getShortConfig, listStockNews, listStockTargets, resolveStockTarget, getSymbolPriceMap, getMainRoundQtyLimit, getExposureConfig, getTaxConfig, taxTiersText, taxRateAt, MAIN_SYMBOL, MAIN_NAME, FS_SYMBOL, listSectors, listStockNewsPage } from './stock';
import { buySecurities, sellSecurities, openShort, closeShort, getUserStockPositions, maxAffordableBuy, maxAffordableShort, maxSellQuantity, maxCloseQuantity, getRealizedCumulative, getSymbolLimitStates, type SymbolLimitState } from './stocktrading';
import { listShortSellers, placeBet, settleBetsOnSelfClose } from './stockbet';
import { claimInteraction, releaseInteraction, DUPLICATE_MSG } from './idempotency';
import { getChickenShit, formatJin, listChickenShitLedger } from './currency';
import { listStockShopItems, purchaseStockShopItem, stockShopSymbolName } from './stockshop';
import { vipEffectParts, vipLimitText, getActiveVip, listActiveVipCards } from './vip';
import { purchaseFarmShopItem, listFarmShopCosts, quoteFarmShopPrice, type FarmShopPriceQuote } from './farmshop';
import { purchaseFarmShopBulk, resolveFarmShopQuickItem, parseFarmShopBulkQuery } from './farmshop-bulk';
import type { Env, PunishmentItem } from './types';

const API = 'https://discord.com/api/v10';
const ADMINISTRATOR = 0x8n;

// ---------- 小型响应工具 ----------
function jsonResp(obj: unknown): Response {
  return new Response(JSON.stringify(obj), { headers: { 'Content-Type': 'application/json' } });
}
function ephemeral(content: string) {
  return { type: 4, data: { content, flags: 64 } };
}

const fmtNum = (v: unknown) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return '0';
  return String(Math.round(n * 100) / 100);
};

// 编辑 deferred 的原始响应（ephemeral 也适用）。执行失败不抛，避免掩盖业务结果。
async function editOriginal(
  env: Env,
  interaction: any,
  payload: { content?: string; embeds?: any[]; components?: any[] },
): Promise<void> {
  try {
    const res = await fetch(`${API}/webhooks/${interaction.application_id}/${interaction.token}/messages/@original`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ allowed_mentions: { parse: [] }, ...payload }),
    });
    if (!res.ok) console.error('[discord] edit original failed', res.status, await res.text().catch(() => ''));
  } catch (e) {
    console.error('[discord] edit original error:', e);
  }
}

type DeferredDiscordPayload = { content?: string; embeds?: any[]; components?: any[] };

/**
 * 农场交互统一快速 ACK：立即返回 ephemeral deferred（type 5），
 * 把查库/构建/提交放到 waitUntil 中执行，完成后 PATCH 原始响应。
 * 成功与失败都会编辑原消息，避免一直停在“正在思考”。
 */
function deferEphemeralTask(
  env: Env,
  interaction: any,
  ctx: ExecutionContext,
  label: string,
  task: () => Promise<DeferredDiscordPayload>,
  fallbackMessage: string,
): Response {
  ctx.waitUntil((async () => {
    const startedAt = Date.now();
    try {
      const payload = await task();
      const elapsed = Date.now() - startedAt;
      if (elapsed >= 1500) console.warn(`[farm-defer] slow ${label}: ${elapsed}ms`);
      await editOriginal(env, interaction, payload);
    } catch (e) {
      console.error(`[farm-defer] ${label} error:`, e);
      await editOriginal(env, interaction, { content: fallbackMessage, embeds: [], components: [] });
    }
  })());
  return jsonResp({ type: 5, data: { flags: 64 } });
}

/** 农场消息按钮统一快速 ACK：立即返回 DEFERRED_UPDATE_MESSAGE（type 6），后台完成后编辑原消息 */
function deferComponentTask(
  env: Env,
  interaction: any,
  ctx: ExecutionContext,
  label: string,
  task: () => Promise<DeferredDiscordPayload>,
  fallbackMessage: string,
): Response {
  ctx.waitUntil((async () => {
    const startedAt = Date.now();
    try {
      const payload = await task();
      const elapsed = Date.now() - startedAt;
      if (elapsed >= 1500) console.warn(`[farm-defer] slow ${label}: ${elapsed}ms`);
      await editOriginal(env, interaction, payload);
    } catch (e) {
      console.error(`[farm-defer] ${label} error:`, e);
      await editOriginal(env, interaction, { content: fallbackMessage, embeds: [], components: [] });
    }
  })());
  return jsonResp({ type: 6 });
}

// ---------- Ed25519 验签 ----------
function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.substr(i * 2, 2), 16);
  return out;
}
let verifyKeyCache: { token: string; key: string } | null = null;
async function getPublicKey(env: Env): Promise<string | null> {
  if (env.DISCORD_PUBLIC_KEY) return env.DISCORD_PUBLIC_KEY;
  if (verifyKeyCache && verifyKeyCache.token === env.BOT_TOKEN) return verifyKeyCache.key;
  if (!env.BOT_TOKEN) return null;
  const res = await fetch(`${API}/applications/@me`, { headers: { Authorization: `Bot ${env.BOT_TOKEN}` } });
  if (!res.ok) throw new Error('fetch application failed: ' + res.status);
  const app = (await res.json()) as { verify_key?: string };
  if (!app.verify_key) return null;
  verifyKeyCache = { token: env.BOT_TOKEN, key: app.verify_key };
  return app.verify_key;
}
async function verifySignature(request: Request, env: Env, body: string): Promise<boolean> {
  const sig = request.headers.get('X-Signature-Ed25519');
  const ts = request.headers.get('X-Signature-Timestamp');
  if (!sig || !ts) return false;
  const pub = await getPublicKey(env);
  if (!pub) return false;
  try {
    const key = await crypto.subtle.importKey('raw', hexToBytes(pub), { name: 'Ed25519' }, false, ['verify']);
    const ok = await crypto.subtle.verify('Ed25519', key, hexToBytes(sig), new TextEncoder().encode(ts + body));
    return ok;
  } catch (e) {
    console.error('[interactions] verify error:', e);
    return false;
  }
}

// ---------- 权限：管理员 或 版主身份组 ----------
interface DiscordRole { id: string; name: string; permissions: string; }
let roleCache: { guild: string; at: number; roles: DiscordRole[] } | null = null;
async function getGuildRoles(env: Env): Promise<DiscordRole[]> {
  const now = Date.now();
  if (roleCache && roleCache.guild === env.GUILD_ID && now - roleCache.at < 60000) return roleCache.roles;
  const res = await fetch(`${API}/guilds/${env.GUILD_ID}/roles`, { headers: { Authorization: `Bot ${env.BOT_TOKEN}` } });
  if (!res.ok) return [];
  const roles = (await res.json()) as DiscordRole[];
  roleCache = { guild: env.GUILD_ID ?? '', at: now, roles };
  return roles;
}
/** ===== 建仓/结算 限速带：同一用户若干分钟内最多若干次，两个指令共享额度（默认 10 分钟 6 次，后台设置页可改） ===== */
const STOCK_TRADE_RATE_LIMIT_DEFAULT = 6;
const STOCK_TRADE_RATE_WINDOW_MIN_DEFAULT = 10;

/** 管理员与所有者不受限速：服务器所有者 / 管理员权限 / 后台配置的管理员身份组 / 后台管理员表 owner·admin */
async function isStockTradeRateExempt(env: Env, interaction: any, gid: string, userId: string): Promise<boolean> {
  const member = interaction.member;
  try {
    const ownerId = await getGuildOwnerId(env, gid);
    if (ownerId && ownerId === userId) return true;
  } catch {
    /* ignore */
  }
  try {
    if ((BigInt(member?.permissions ?? '0') & ADMINISTRATOR) !== 0n) return true;
  } catch {
    /* ignore */
  }
  const roles: string[] = member?.roles || [];
  if (roles.length) {
    try {
      const cfg = await getBotConfig(env.DB);
      if (cfg.admin_role_id && roles.includes(cfg.admin_role_id)) return true;
    } catch {
      /* 读不到配置就当普通成员 */
    }
  }
  try {
    const row = await env.DB.prepare('SELECT role FROM moderators WHERE discord_id = ? LIMIT 1').bind(userId).first<{ role: string }>();
    if (row && (row.role === 'owner' || row.role === 'admin')) return true;
  } catch {
    /* ignore */
  }
  return false;
}

/** 检查并记一次；返回 ok:false 表示已达上限（只在此时给提示） */
async function checkStockTradeRate(env: Env, interaction: any, gid: string, userId: string): Promise<{ ok: boolean; message?: string }> {
  try {
    if (await isStockTradeRateExempt(env, interaction, gid, userId)) return { ok: true };
    // 读取后台设置（时段分钟 / 次数）；0 次 = 关闭限速
    const botCfg = await getBotConfig(env.DB).catch(() => null);
    const winRaw = String(botCfg?.stock_trade_rate_window ?? '').trim();
    const limRaw = String(botCfg?.stock_trade_rate_limit ?? '').trim();
    const windowMin = winRaw !== '' && Number.isFinite(Number(winRaw)) && Number(winRaw) >= 1 ? Math.trunc(Number(winRaw)) : STOCK_TRADE_RATE_WINDOW_MIN_DEFAULT;
    const limit = limRaw !== '' && Number.isFinite(Number(limRaw)) && Number(limRaw) >= 0 ? Math.trunc(Number(limRaw)) : STOCK_TRADE_RATE_LIMIT_DEFAULT;
    if (limit <= 0) return { ok: true };
    const windowSec = windowMin * 60;
    const now = Math.floor(Date.now() / 1000);
    const since = now - windowSec;
    const iid = String(interaction.id || '');
    if (!iid) return { ok: true };
    // 同一次交互的重复投递（Discord 重试）不重复计数
    const dup = await env.DB.prepare('SELECT 1 AS x FROM stock_trade_rate WHERE interaction_id = ?').bind(iid).first<{ x: number }>();
    if (dup) return { ok: true };
    // 顺手清理该用户窗口外的旧记录，表不会无限涨
    await env.DB.prepare('DELETE FROM stock_trade_rate WHERE guild_id = ? AND user_id = ? AND created_at <= ?').bind(gid, userId, since).run().catch(() => null);
    // 记录这次使用
    await env.DB.prepare('INSERT OR IGNORE INTO stock_trade_rate (interaction_id, guild_id, user_id, created_at) VALUES (?, ?, ?, ?)').bind(iid, gid, userId, now).run();
    // 统计窗口内次数（含本次）；超过上限则撤回本次记录并拒绝
    const row = await env.DB.prepare('SELECT COUNT(*) AS n, MIN(created_at) AS first FROM stock_trade_rate WHERE guild_id = ? AND user_id = ? AND created_at > ?').bind(gid, userId, since).first<{ n: number; first: number | null }>();
    const used = Number(row?.n ?? 0);
    if (used > limit) {
      await env.DB.prepare('DELETE FROM stock_trade_rate WHERE interaction_id = ?').bind(iid).run().catch(() => null);
      const first = Number(row?.first ?? now);
      const waitSec = Math.max(1, first + windowSec - now);
      const waitMin = Math.max(1, Math.ceil(waitSec / 60));
      return { ok: false, message: `操作太频繁：/股票建仓 与 /股票结算 每 ${windowMin} 分钟共享 ${limit} 次额度，本次未执行，请约 ${waitMin} 分钟后再试。` };
    }
    return { ok: true };
  } catch (e) {
    console.error('[stock] rate limit error', e);
    return { ok: true };
  }
}

async function hasPunishPermission(env: Env, interaction: any, cfg: BotConfig): Promise<boolean> {
  const member = interaction.member;
  if (!member) return false;
  try {
    if ((BigInt(member.permissions ?? '0') & ADMINISTRATOR) !== 0n) return true;
  } catch { /* ignore */ }
  const allowedRoleIds = new Set<string>();
  if (cfg.admin_role_id) allowedRoleIds.add(cfg.admin_role_id);
  if (cfg.mod_role_id) allowedRoleIds.add(cfg.mod_role_id);
  if (cfg.qa_role_id) allowedRoleIds.add(cfg.qa_role_id);
  // 未配置任何身份组时，回退按「版主」角色名匹配
  if (allowedRoleIds.size === 0) {
    const roles = await getGuildRoles(env);
    const modName = env.MOD_ROLE_NAME || '版主';
    roles.filter((r) => r.name === modName).forEach((r) => allowedRoleIds.add(r.id));
  }
  return (member.roles || []).some((id: string) => allowedRoleIds.has(id));
}

// ---------- 时长解析 ----------
function parseDuration(raw: unknown): { sec: number | null; text: string } {
  // 一律以「天」为单位：取整数天数
  if (raw === undefined || raw === null || String(raw).trim() === '') return { sec: null, text: '' };
  const n = parseInt(String(raw).trim(), 10);
  if (!Number.isFinite(n) || n <= 0) return { sec: null, text: '' };
  return { sec: n * 86400, text: `${n}天` };
}
function toItemDuration(sec: number | null): { duration: number | null; unit: PunishmentItem['unit'] } {
  if (!sec || sec <= 0) return { duration: null, unit: null };
  if (sec % 86400 === 0) return { duration: sec / 86400, unit: 'DAY' };
  if (sec % 3600 === 0) return { duration: sec / 3600, unit: 'HOUR' };
  if (sec % 60 === 0) return { duration: sec / 60, unit: 'MINUTE' };
  return { duration: Math.max(1, Math.round(sec / 60)), unit: 'MINUTE' };
}
function mapTypeToItem(type: string, sec: number | null, env: Env, cfg: BotConfig): PunishmentItem {
  const d = toItemDuration(sec);
  switch (type) {
    case '封禁':
      return { type: 'CUSTOM', label: '封禁', duration: null, unit: null };
    case '踢出':
      return { type: 'KICK', label: null, duration: null, unit: null };
    case '禁言':
      return { type: 'MUTE', label: null, ...d };
    case '拔除身份组':
      return { type: 'UNROLE', label: null, ...d, role_id: [cfg.unrole_role_id, cfg.unrole_role_id2].filter(Boolean).join(',') || env.UNROLE_ROLE_ID || null, grant_role_id: cfg.violator_role_id || env.VIOLATOR_ROLE_ID || null };
    case '警告':
      return { type: 'WARN', label: null, ...d };
    default:
      return { type: 'CUSTOM', label: type, duration: null, unit: null };
  }
}

// ---------- 选项解析 ----------
function parseOptions(interaction: any, env: Env, cfg: BotConfig): {
  error?: string;
  userId?: string;
  type?: string;
  durationText?: string;
  sec?: number | null;
  reason?: string;
  imageUrl?: string | null;
} {
  const opts: any[] = interaction.data.options || [];
  const get = (n: string) => opts.find((o) => o.name === n)?.value;
  const userId = get('user');
  const type = get('type');
  const reason = String(get('reason') ?? '').trim();
  const imageId = get('image');
  const imageUrl = imageId ? interaction.data.resolved?.attachments?.[imageId]?.url ?? null : null;
  if (!userId) return { error: '缺少目标用户' };
  if (!type) return { error: '缺少处罚类型' };
  if (!reason) return { error: '请填写处罚原因' };
  if (!imageId) return { error: '请上传处罚附图' };
  const d = parseDuration(get('duration'));
  // 禁言：Discord Timeout 上限 28 天，超出按 28 天记录，保证 DB 与真实一致
  if (type === '禁言' && d.sec && d.sec > 28 * 86400) { d.sec = 28 * 86400; d.text = '28天'; }
  if (type === '禁言' && !d.sec) return { error: '禁言必须填写持续时间（天）' };
  if (type === '拔除身份组' && !cfg.unrole_role_id && !cfg.unrole_role_id2 && !env.UNROLE_ROLE_ID) {
    return { error: '拔除身份组需先在后台「设置」里配置「要移除的身份组」' };
  }
  return { userId: String(userId), type: String(type), durationText: d.text, sec: d.sec, reason, imageUrl };
}

// ---------- 真实执行处罚 ----------
interface ActionResult { removedRoles: string[]; addedRole: string | null; note: string; }
async function executeAction(env: Env, p: ReturnType<typeof parseOptions>, userId: string, cfg: BotConfig): Promise<ActionResult> {
  const g = env.GUILD_ID;
  const t = env.BOT_TOKEN;
  const H = (extra?: Record<string, string>) => Object.assign({ Authorization: `Bot ${t}` }, extra || {});
  const reasonQ = '?reason=' + encodeURIComponent(`[${p.reason || ''}]`.slice(0, 400));
  switch (p.type) {
    case '封禁': {
      const r = await fetch(`${API}/guilds/${g}/bans/${userId}${reasonQ}`, {
        method: 'PUT',
        headers: H({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ delete_message_seconds: 0 }),
      });
      if (!r.ok) throw new Error(`封禁失败 ${r.status}: ${await r.text().catch(() => '')}`);
      return { removedRoles: [], addedRole: null, note: '已封禁' };
    }
    case '踢出': {
      const r = await fetch(`${API}/guilds/${g}/members/${userId}`, { method: 'DELETE', headers: H() });
      if (!r.ok) throw new Error(`踢出失败 ${r.status}: ${await r.text().catch(() => '')}`);
      return { removedRoles: [], addedRole: null, note: '已踢出' };
    }
    case '禁言': {
      let sec = p.sec || 0;
      if (!sec) throw new Error('禁言缺少时长');
      const max = 28 * 24 * 3600;
      if (sec > max) sec = max;
      const until = new Date(Date.now() + sec * 1000).toISOString();
      const r = await fetch(`${API}/guilds/${g}/members/${userId}`, {
        method: 'PATCH',
        headers: H({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ communication_disabled_until: until }),
      });
      if (!r.ok) throw new Error(`禁言失败 ${r.status}: ${await r.text().catch(() => '')}`);
      return { removedRoles: [], addedRole: null, note: `已禁言至 ${until}` };
    }
    case '拔除身份组': {
      const removeRoles = [cfg.unrole_role_id, cfg.unrole_role_id2].filter(Boolean);
      if (removeRoles.length === 0 && env.UNROLE_ROLE_ID) removeRoles.push(env.UNROLE_ROLE_ID);
      const grantRole = cfg.violator_role_id || env.VIOLATOR_ROLE_ID;
      // 先读取成员现有身份组做快照，只处理“本次真正需要变更”的项，避免到期恢复时误加/误删
      const before = await getMemberRoles(t!, g!, userId);
      const removed: string[] = [];
      const notes: string[] = [];
      let addedRole: string | null = null;
      for (let i = 0; i < removeRoles.length; i++) {
        if (before && !before.has(removeRoles[i])) { notes.push(`身份组${i + 1}本就不存在，跳过`); continue; }
        const r = await removeMemberRole(t!, g!, userId, removeRoles[i]);
        if (r.ok) { removed.push(removeRoles[i]); notes.push(`移除身份组${i + 1}成功`); }
        else notes.push(`移除身份组${i + 1}失败(${r.status})`);
      }
      if (grantRole) {
        if (before && before.has(grantRole)) { notes.push('违例者身份组已存在，跳过添加'); }
        else {
          const r = await addMemberRole(t!, g!, userId, grantRole);
          if (r.ok) { addedRole = grantRole; notes.push('添加违例者身份组成功'); }
          else notes.push(`添加违例者身份组失败(${r.status})`);
        }
      }
      return { removedRoles: removed, addedRole, note: notes.join('，') || '未配置角色，仅记录' };
    }
    case '警告':
      return { removedRoles: [], addedRole: null, note: '已记录警告' };
    default:
      return { removedRoles: [], addedRole: null, note: '无 Discord 动作' };
  }
}

// ---------- 处理处罚流程（deferred 后异步执行）----------
async function processPunish(env: Env, interaction: any, p: ReturnType<typeof parseOptions>, cfg: BotConfig): Promise<void> {
  const appId = interaction.application_id;
  const token = interaction.token;
  const channelId = interaction.channel_id;
  const archiveChannel = cfg.archive_channel_id || channelId; // 处罚公示统一发到留档频道
  const actor = interaction.member?.user || {};
  const actorId = actor.id ?? '0';
  const actorName = interaction.member?.nick || actor.global_name || actor.username || '未知管理员';
  const targetId = p.userId!;
  const tu = interaction.data?.resolved?.users?.[targetId];
  const targetName = tu?.global_name || tu?.username || targetId;

  let actionNote = '';
  let actionRes: ActionResult | null = null;
  let actionOk = false;
  try {
    actionRes = await executeAction(env, p, targetId, cfg);
    actionNote = actionRes.note;
    actionOk = true;
  } catch (e) {
    actionNote = '执行失败：' + String(e);
    console.error('[interactions] action error:', e);
  }

  if (!actionOk) {
    // Discord 执行失败：不写入生效记录、不发送留档，仅告知操作者
    try {
      await fetch(`${API}/webhooks/${appId}/${token}/messages/@original`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: `处罚执行失败，未生成处罚记录：${actionNote}` }),
      });
    } catch (e) {
      console.error('[interactions] edit fail-response error:', e);
    }
    return;
  }

  const storedImage = await storeEvidence(env, p.imageUrl);
  let recordId: number | null = null;
  try {
    const item = mapTypeToItem(p.type!, p.sec ?? null, env, cfg);
    if (p.type === '拔除身份组' && actionRes) {
      item.restore_roles = actionRes.removedRoles.join(',') || null;
      item.added_role = actionRes.addedRole;
    }
    const reasonComposed = p.reason || '（无）';
    const created = await insertPunishment(env.DB, {
      user_id: targetId,
      user_name: targetName,
      reason: reasonComposed,
      moderator_id: actorId,
      moderator_name: actorName,
      evidence_url: storedImage,
      items: [item],
    });
    recordId = created.id;
    await upsertUser(env.DB, { discord_id: targetId, username: targetName });
    await addAudit(env.DB, {
      actor_id: actorId,
      actor_name: actorName,
      action: 'PUNISHMENT_CREATE',
      detail: `[Bot指令] 处罚 #${created.id} ${targetName}（${targetId}）${p.type}${p.durationText ? ' ' + p.durationText : ''} 原因：${p.reason || '（无）'}`,
    });
    // 警告/拔除身份组：授予「申诉资格」身份组
    if (p.type === '警告' || p.type === '拔除身份组') {
      await grantAppealRole(env, cfg, targetId);
    }
  } catch (e) {
    console.error('[interactions] db error:', e);
    // Discord 已执行成功但记录写入失败：尽力回滚 Discord 侧，避免“无记录的外部副作用”
    try {
      if (p.type === '封禁') await unbanMember(env.BOT_TOKEN!, env.GUILD_ID!, targetId);
      else if (p.type === '禁言') await clearMemberTimeout(env.BOT_TOKEN!, env.GUILD_ID!, targetId);
      else if (p.type === '拔除身份组' && actionRes) {
        for (const rid of actionRes.removedRoles) await addMemberRole(env.BOT_TOKEN!, env.GUILD_ID!, targetId, rid);
        if (actionRes.addedRole) await removeMemberRole(env.BOT_TOKEN!, env.GUILD_ID!, targetId, actionRes.addedRole);
      }
    } catch (e2) {
      console.error('[interactions] compensate error:', e2);
    }
    try {
      await fetch(`${API}/webhooks/${appId}/${token}/messages/@original`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: '处罚已在 Discord 执行，但记录写入失败，已尝试回滚；请稍后重试或联系管理员手动处理。' }),
      });
    } catch { /* ignore */ }
    return;
  }

  let archiveOk = false;
  try {
    const origin = env.ORIGIN ?? 'https://fs.achenyan.xyz';
    const typeDuration = `${p.type}${p.type === '封禁' ? '' : (p.durationText ? ' ' + p.durationText : '')}`;
    const content = [
      `**处罚公示**`,
      `被处罚人：<@${targetId}>`,
      `处罚种类：${typeDuration}`,
      `原因：${p.reason || '（无）'}`,
      `本处罚操作人：<@${actorId}>`,
      `望各位引以为戒，具体请打开[处罚公示栏](${origin})查看`,
      `图片留证：${p.imageUrl ? '' : '（无）'}`,
    ].join('\n');
    const body: any = { content, allowed_mentions: { parse: [], users: [targetId, actorId] } };
    if (storedImage) body.embeds = [{ image: { url: storedImage } }];
    const res = await fetch(`${API}/channels/${archiveChannel}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bot ${env.BOT_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    archiveOk = res.ok;
    if (!res.ok) console.error('[interactions] archive failed:', res.status, await res.text().catch(() => ''));
  } catch (e) {
    console.error('[interactions] archive error:', e);
  }

  // 编辑 deferred 原始响应（仅命令发起者可见）
  try {
    const summary = `已对 <@${targetId}> 执行【${p.type}${p.durationText ? ' ' + p.durationText : ''}】：${actionNote}${recordId ? `；记录 #${recordId}` : ''}${archiveOk ? '；已发送留档' : '；留档发送失败'}`;
    await fetch(`${API}/webhooks/${appId}/${token}/messages/@original`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: summary }),
    });
  } catch (e) {
    console.error('[interactions] edit response error:', e);
  }
}

// ---------- 处罚申诉 ----------
const TYPE_NAME: Record<string, string> = { KICK: '踢出', WARN: '警告', MUTE: '禁言', UNROLE: '拔除身份组', CUSTOM: '自定义' };

function appealComponents(id: number, disabled = false) {
  return [
    {
      type: 1,
      components: [
        { type: 2, style: 3, label: '解除处罚', custom_id: `appeal:release:${id}`, disabled },
        { type: 2, style: 4, label: '罪加一等', custom_id: `appeal:aggravate:${id}`, disabled },
      ],
    },
  ];
}
function appealContent(a: { appellant_id: string; reason: string; evidence_url?: string | null }, origEvidence: string | null) {
  return [
    `处罚申诉：<@${a.appellant_id}> 发起了处罚申诉，这是他的申诉原因：${a.reason}，这是他的申诉证据：${a.evidence_url ? '（见下图）' : '（无）'}`,
    `这是处罚留档原件证据：${origEvidence ? '（见下图）' : '（无）'}`,
    `投票：`,
    `1，解除处罚`,
    `2，罪加一等`,
    `（投票时长：1 天）`,
  ].join('\n');
}

async function handleAppealAutocomplete(env: Env, interaction: any): Promise<Response> {
  const opts: any[] = interaction.data.options || [];
  const focused = opts.find((o) => o.focused);
  if (!focused || focused.name !== 'record') return jsonResp({ type: 8, data: { choices: [] } });
  const userId = interaction.member?.user?.id || interaction.user?.id;
  const list = await listAppealablePunishments(env.DB, userId);
  const typed = String(focused.value ?? '').toLowerCase();
  const choices = list
    .filter((p) => !typed || String(p.id).includes(typed) || String(p.reason).toLowerCase().includes(typed))
    .slice(0, 25)
    .map((p) => ({
      name: `#${p.id} ${(p.types || '').split(',').map((t) => TYPE_NAME[t] || t).join('+')} · ${String(p.created_at).slice(0, 10)} · ${String(p.reason).slice(0, 40)}`,
      value: String(p.id),
    }));
  return jsonResp({ type: 8, data: { choices } });
}

async function handleAppealCommand(env: Env, interaction: any, cfg: BotConfig): Promise<Response> {
  const appealChannel = cfg.appeal_channel_id;
  if (!appealChannel) return jsonResp(ephemeral('管理员尚未在后台「设置」里配置「申诉频道ID」'));
  if (interaction.channel_id !== appealChannel) return jsonResp(ephemeral('请在指定的申诉频道使用 /申诉'));
  if (cfg.appeal_role_id) {
    const rolesArr: string[] = interaction.member?.roles || [];
    if (!rolesArr.includes(cfg.appeal_role_id)) {
      return jsonResp(ephemeral('你当前没有申诉资格（仅处于「警告 / 拔除身份组」处罚中的用户可申诉）'));
    }
  }
  const opts: any[] = interaction.data.options || [];
  const get = (n: string) => opts.find((o) => o.name === n)?.value;
  const recordVal = String(get('record') ?? '').trim();
  const reason = String(get('reason') ?? '').trim();
  const evidenceUrls: string[] = [];
  for (const key of ['evidence', 'evidence2', 'evidence3', 'evidence4', 'evidence5']) {
    const aid = get(key);
    if (aid) {
      const u = interaction.data.resolved?.attachments?.[aid]?.url;
      if (u) evidenceUrls.push(u);
    }
  }
  // 转存证据到 R2（若绑定），保证长期可访问
  for (let i = 0; i < evidenceUrls.length; i++) {
    const stored = await storeEvidence(env, evidenceUrls[i]);
    if (stored) evidenceUrls[i] = stored;
  }
  if (!reason) return jsonResp(ephemeral('请填写申诉原因'));
  const pid = parseInt(recordVal, 10);
  if (!pid) return jsonResp(ephemeral('请选择要申诉的处罚记录'));
  const userId = interaction.member?.user?.id || interaction.user?.id;
  const userName = interaction.member?.user?.global_name || interaction.member?.user?.username || userId;
  const p = await getPunishment(env.DB, pid);
  if (!p || p.user_id !== userId) return jsonResp(ephemeral('找不到属于你的该处罚记录'));
  if (p.status !== 'ACTIVE') return jsonResp(ephemeral('该处罚不在生效中，无法申诉'));
  if (p.expires_at && Date.parse(p.expires_at.replace(' ', 'T') + 'Z') <= Date.now()) return jsonResp(ephemeral('该处罚已到期，无法申诉'));
  const hasType = (p.items || []).some((i) => i.type === 'WARN' || i.type === 'UNROLE');
  if (!hasType) return jsonResp(ephemeral('仅「警告」或「拔除身份组」处罚可申诉'));
  if (await hasAppealedThisMonth(env.DB, userId)) return jsonResp(ephemeral('你本月已使用过一次申诉，每月仅一次'));
  if (await getOpenAppealForPunishment(env.DB, pid)) return jsonResp(ephemeral('该处罚已有进行中的申诉'));

  const appealId = await insertAppeal(env.DB, {
    punishment_id: pid,
    guild_id: interaction.guild_id ?? env.GUILD_ID ?? null,
    channel_id: interaction.channel_id,
    appellant_id: userId,
    appellant_name: userName,
    reason,
    evidence_url: evidenceUrls[0] ?? null,
    evidence_urls: evidenceUrls,
  });
  if (!appealId) return jsonResp(ephemeral('该处罚已有进行中的申诉，或你本月已申诉过，无法重复发起'));
  const orig = p.evidence_url ?? null;
  const embeds: any[] = evidenceUrls.slice(0, 9).map((u, i) => ({ title: `申诉证据 ${i + 1}`, image: { url: u } }));
  if (orig) embeds.push({ title: '处罚留档原件证据', image: { url: orig } });
  const evidenceLine = evidenceUrls.length ? `（见下图，共 ${evidenceUrls.length} 张）` : '（无）';
  const content = [
    `处罚申诉：<@${userId}> 发起了处罚申诉，这是他的申诉原因：${reason}，这是他的申诉证据：${evidenceLine}`,
    `这是处罚留档原件证据：${orig ? '（见下图）' : '（无）'}`,
    `投票：`,
    `1，解除处罚`,
    `2，罪加一等`,
    `（投票时长：1 天）`,
  ].join('\n');
  const body: any = {
    content,
    embeds,
    components: appealComponents(appealId),
    allowed_mentions: { parse: [], users: [userId] },
  };
  let posted = false;
  try {
    const res = await fetch(`${API}/channels/${interaction.channel_id}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bot ${env.BOT_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.ok) {
      const m = (await res.json()) as { id: string };
      await setAppealMessage(env.DB, appealId, m.id);
      posted = true;
    } else {
      console.error('[appeal] post message failed', res.status, await res.text().catch(() => ''));
    }
  } catch (e) {
    console.error('[appeal] post message error', e);
  }
  if (!posted) {
    // 发布失败：回滚申诉，不消耗本月额度、不移除资格身份组
    await deleteAppeal(env.DB, appealId).catch(() => {});
    return jsonResp(ephemeral('申诉公投发布失败，请稍后重试（本次未消耗本月额度）'));
  }
  // 已发起申诉 → 进入本月冷却，移除申诉资格身份组
  await revokeAppealRole(env, cfg, userId);
  return jsonResp(ephemeral(`已发起处罚申诉（#${appealId}），投票为期 1 天。你本月已使用申诉资格。`));
}

async function handleAppealVote(env: Env, interaction: any): Promise<Response> {
  const m = /^appeal:(release|aggravate):(\d+)$/.exec(interaction.data?.custom_id || '');
  if (!m) return jsonResp(ephemeral('未知操作'));
  const choice = m[1] === 'release' ? 'RELEASE' : 'AGGRAVATE';
  const appealId = parseInt(m[2], 10);
  const userId = interaction.member?.user?.id || interaction.user?.id;
  const a = await getAppeal(env.DB, appealId);
  if (!a || a.status !== 'OPEN') return jsonResp(ephemeral('该申诉投票已结束'));
  if (userId === a.appellant_id) return jsonResp(ephemeral('被处罚人本人不能参与该申诉投票'));
  if (a.closes_at && Date.parse(a.closes_at.replace(' ', 'T') + 'Z') <= Date.now()) return jsonResp(ephemeral('投票已结束'));
  const ok = await addAppealVote(env.DB, appealId, userId, choice);
  if (!ok) return jsonResp(ephemeral('你已经投过票了'));
  const t = await tallyAppealVotes(env.DB, appealId);
  return jsonResp(ephemeral(`投票成功：${choice === 'RELEASE' ? '解除处罚' : '罪加一等'}（当前 解除 ${t.release} ： 罪加一等 ${t.aggravate}）`));
}

// ---------- 资历系统：指令与交互 ----------
async function patchOriginal(env: Env, interaction: any, content: string): Promise<void> {
  await editOriginal(env, interaction, { content: content.slice(0, 1900) });
}
async function postAnnounce(env: Env, channelId: string, content: string): Promise<void> {
  if (!env.BOT_TOKEN || !channelId) return;
  try {
    await fetch(`${API}/channels/${channelId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bot ${env.BOT_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: content.slice(0, 1900), allowed_mentions: { parse: ['users'] } }),
    });
  } catch (e) {
    console.error('[seniority] announce error:', e);
  }
}
function seniorityDeny(cfg: SeniorityConfig): Response {
  if (!cfg.permission_role_id) {
    return jsonResp(ephemeral('管理员尚未配置资历指令使用身份组，请先在后台「资历」页设置。'));
  }
  return jsonResp(ephemeral('你没有使用资历指令的权限（需要指定身份组）。'));
}

// ---------- 资历商店：分页列表 + 每商品购买按钮 ----------
const SHOP_PAGE_SIZE = 5;

/** 构造商店分页消息（供 /商店、翻页、购买后刷新复用） */
/** 商品价格文案：有鸡屎价就一起显示，没有就只显示资历价 */
function shopPriceText(i: { price: number; jishi_price?: number | null }): string {
  const jp = Number(i.jishi_price || 0);
  const cash = Number(i.price || 0);
  const parts: string[] = [];
  if (cash > 0) parts.push(`${cash} 资历`);
  if (jp > 0) parts.push(`${formatJin(jp)} 斤鸡屎`);
  if (!parts.length) return '免费';
  return parts.join(' / ');
}

/** 截断按钮标签到 Discord 上限，同时不把 <:名字:ID> / <a:名字:ID> 自定义表情标签切成半截 */
/** 从名字里拆出自定义表情（<:name:id> / <a:name:id>）：text = 去掉表情标签的文字，emoji = 按钮 emoji 字段用的对象 */
function splitNameEmoji(name: string): { text: string; emoji: { id: string; name: string } | null } {
  const src = String(name ?? '');
  const m = /<(a?):([A-Za-z0-9_]{2,32}):(\d{15,25})>/.exec(src);
  if (!m) return { text: src.trim(), emoji: null };
  const text = src.replace(/<a?:[A-Za-z0-9_]{2,32}:\d{15,25}>/g, '').trim();
  return { text, emoji: { id: m[3], name: m[2] } };
}

function truncateComponentLabel(label: string, max = 80): string {
  const s = String(label ?? '');
  if (s.length <= max) return s;
  let cut = s.slice(0, max);
  const lastOpen = cut.lastIndexOf('<');
  const lastClose = cut.lastIndexOf('>');
  if (lastOpen > lastClose) cut = cut.slice(0, lastOpen);
  return cut;
}

/** 股票商店：用股票份额兑换商品（红色主题） */
async function buildStockShopMessage(env: Env, guildId: string, userId: string, page: number): Promise<{ embeds: any[]; components: any[] }> {
  const all = await listStockShopItems(env.DB, guildId, true);
  const total = all.length;
  const totalPages = Math.max(1, Math.ceil(total / SHOP_PAGE_SIZE));
  let p = Number.isInteger(page) ? page : 0;
  if (p < 0) p = 0;
  if (p > totalPages - 1) p = totalPages - 1;
  const start = p * SHOP_PAGE_SIZE;
  const pageItems = all.slice(start, start + SHOP_PAGE_SIZE);
  const [sectors, stockPositions] = await Promise.all([
    listSectors(env.DB, guildId),
    getUserStockPositions(env, guildId, userId),
  ]);
  // 消耗股写成人看得懂的名字：资历证券 / FS股 / ACT股
  const symbolName = (sym: string): string => {
    if (sym === MAIN_SYMBOL) return MAIN_NAME;
    const sec = sectors.find((s) => s.symbol === sym);
    return stockShopSymbolName(sym, sec ? sec.name : sym);
  };

  const lines = pageItems.map((i, idx) => {
    const n = start + idx + 1;
    const limit = i.per_user_limit == null ? '不限购' : `每人限购 ${i.per_user_limit}${i.limit_reset_hours && i.limit_reset_hours > 0 ? `（每 ${i.limit_reset_hours} 小时刷新）` : '（终身）'}`;
    const stock = i.stock == null ? '库存不限' : `库存 ${i.stock}`;
    const costText = i.costs.map((c) => `${symbolName(c.symbol)} ${c.quantity} 股`).join(' + ');
    const rows = [`**${n}. ${i.name}**`, `　价格：${costText}`, `　${stock} · ${limit}`];
    if (i.item_type === 'JISHI') {
      rows.splice(2, 0, `　兑换：${formatJin(i.jishi_amount)} 斤鸡屎`);
    } else if (i.item_type === 'VIP') {
      rows.splice(2, 0, `　类型：VIP 卡 · ${vipLimitText(i)}`);
      rows.splice(3, 0, `　效果：${vipEffectParts(i).join('、')}`);
    } else {
      rows.splice(2, 0, `　类型：奖励身份组 · ${i.duration_minutes == null ? '永久' : Math.round((i.duration_minutes / 60) * 10) / 10 + ' 小时'}`);
      if (i.role_id) rows.push(`　身份组预览 <@&${i.role_id}>`);
    }
    return rows.join('\n');
  });
  const description = total === 0 ? '暂无可用商品' : lines.join('\n\n');
  // 页脚只显示持做多股数量：没持有的股票不列
  const holdParts: string[] = [];
  for (const sym of [MAIN_SYMBOL, FS_SYMBOL]) {
    const q = stockPositions.long.get(sym) ?? 0;
    if (q > 0) holdParts.push(`${symbolName(sym)} ${q} 股`);
  }
  for (const sec of sectors) {
    if (sec.symbol === FS_SYMBOL) continue;
    const q = stockPositions.long.get(sec.symbol) ?? 0;
    if (q > 0) holdParts.push(`${stockShopSymbolName(sec.symbol, sec.name)} ${q} 股`);
  }
  const footParts = [`第 ${p + 1}/${totalPages} 页`, `持仓：${holdParts.length ? holdParts.join(" · ") : "暂无"}`];
  const embeds = [{
    title: '股票商店',
    description: description.slice(0, 4000),
    color: 0xed4245,
    footer: { text: footParts.join(' · ') },
  }];

  const components: any[] = [];
  if (total > 0) {
    pageItems.forEach((i, idx) => {
      const n = start + idx + 1;
      const row: any[] = [
        { type: 2, style: 3, label: `兑换 ${n}：${i.name}`.slice(0, 80), custom_id: `stockshop_buy:${i.id}:${p}`, disabled: i.stock != null && i.stock <= 0 },
      ];
      if (idx === pageItems.length - 1) {
        row.push({ type: 2, style: 2, label: '上一页', custom_id: `stockshop_page:${p - 1}`, disabled: p <= 0 });
        row.push({ type: 2, style: 2, label: '下一页', custom_id: `stockshop_page:${p + 1}`, disabled: p >= totalPages - 1 });
      }
      components.push({ type: 1, components: row });
    });
  }
  return { embeds, components };
}

async function handleStockShopPage(env: Env, interaction: any): Promise<Response> {
  const m = /^stockshop_page:(-?\d+)$/.exec(interaction.data?.custom_id || '');
  if (!m) return jsonResp(ephemeral('未知操作'));
  const guildId = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id;
  const msg = await buildStockShopMessage(env, guildId, userId, parseInt(m[1], 10));
  return jsonResp({ type: 7, data: { embeds: msg.embeds, components: msg.components } });
}

async function handleStockShopBuy(env: Env, interaction: any, ctx: ExecutionContext): Promise<Response> {
  const m = /^stockshop_buy:(\d+):(-?\d+)$/.exec(interaction.data?.custom_id || '');
  if (!m) return jsonResp(ephemeral('未知操作'));
  const itemId = parseInt(m[1], 10);
  const page = parseInt(m[2], 10);
  const guildId = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id;
  if (!userId) return jsonResp(ephemeral('无法获取你的用户信息'));
  const appId = interaction.application_id;
  const token = interaction.token;
  ctx.waitUntil(
    (async () => {
      let resultMsg = '';
      let announce: string | null = null;
      let wardrobeRole: string | null = null;
      try {
        if (!(await claimInteraction(env, interaction.id, 'stockshop_buy'))) {
          resultMsg = DUPLICATE_MSG;
        } else {
          const res = await purchaseStockShopItem(env, guildId, userId, itemId);
          resultMsg = res.message;
          announce = res.announce ?? null;
          wardrobeRole = res.wardrobeRole ?? null;
          if (wardrobeRole) {
            const mention = await commandMention(env, '荣誉柜');
            resultMsg += `\n已放入荣誉柜：<@&${wardrobeRole}> → ${mention}`;
          }
          if (!res.ok) await releaseInteraction(env, interaction.id);
        }
      } catch (e) {
        console.error('[stockshop] purchase error:', e);
        await releaseInteraction(env, interaction.id);
        resultMsg = '兑换处理失败，请稍后重试';
      }
      try {
        const msg = await buildStockShopMessage(env, guildId, userId, page);
        await fetch(`${API}/webhooks/${appId}/${token}/messages/@original`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ embeds: msg.embeds, components: msg.components }),
        });
      } catch (e) {
        console.error('[stockshop] refresh error:', e);
      }
      try {
        await fetch(`${API}/webhooks/${appId}/${token}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ content: resultMsg.slice(0, 1900), flags: 64 }),
        });
      } catch (e) {
        console.error('[stockshop] followup error:', e);
      }
      if (announce) {
        try {
          const cfg = await getSeniorityConfig(env.DB, guildId);
          if (cfg.announce_channel_id) await postAnnounce(env, cfg.announce_channel_id, announce);
        } catch (e) {
          console.error('[stockshop] announce error:', e);
        }
      }
    })()
  );
  return jsonResp({ type: 6 });
}
type ShopFilterKey = 'ALL' | 'ROLE' | 'PROP' | 'INCOME_CARD';

function normalizeShopFilterKey(v: unknown): ShopFilterKey {
  const k = String(v ?? '').toUpperCase();
  return k === 'ROLE' || k === 'PROP' || k === 'INCOME_CARD' ? k : 'ALL';
}

/** 资历商店筛选按钮（固定正序）：显示身份组 → 显示道具 → 显示延时收益卡 → 全部 */
const SHOP_FILTER_BUTTONS: { key: ShopFilterKey; label: string }[] = [
  { key: 'ROLE', label: '显示身份组' },
  { key: 'PROP', label: '显示道具' },
  { key: 'INCOME_CARD', label: '显示延时收益卡' },
  { key: 'ALL', label: '全部' },
];
const SHOP_FILTER_TITLE: Record<ShopFilterKey, string> = {
  ROLE: '资历商店 · 身份组',
  PROP: '资历商店 · 道具',
  INCOME_CARD: '资历商店 · 延时收益卡',
  ALL: '资历商店 · 全部',
};
// 资历商店每页 4 个商品：1 行筛选按钮 + 4 行商品按钮（最后一行的购买按钮旁放上一页/下一页），不超过 Discord 最多 5 行组件
const SHOP_PAGE_ITEMS = 4;

async function buildShopMessage(env: Env, guildId: string, userId: string, page: number, filter: ShopFilterKey = 'ALL'): Promise<{ embeds: any[]; components: any[] }> {
  const allItems = await listShopItems(env.DB, guildId, true); // 仅启用，ORDER BY sort_order ASC, id ASC
  const all = filter === 'ALL' ? allItems : allItems.filter((i) => i.item_type === filter);
  const total = all.length;
  const totalPages = Math.max(1, Math.ceil(total / SHOP_PAGE_ITEMS));
  let p = Number.isInteger(page) ? page : 0;
  if (p < 0) p = 0;
  if (p > totalPages - 1) p = totalPages - 1;
  const start = p * SHOP_PAGE_ITEMS;
  const pageItems = all.slice(start, start + SHOP_PAGE_ITEMS);
  const [balance, shopJishi, propsList] = await Promise.all([
    getBalance(env.DB, guildId, userId),
    getChickenShit(env, guildId, userId).catch(() => 0),
    listProps(env.DB, guildId).catch(() => [] as any[]),
  ]);

  const descLines = pageItems.map((i, idx) => {
    const n = start + idx + 1;
    const limit = i.per_user_limit == null ? '不限购' : `每人限购 ${i.per_user_limit}${i.limit_reset_hours && i.limit_reset_hours > 0 ? `（每 ${i.limit_reset_hours} 小时刷新）` : '（终身）'}`;
    const stock = i.stock == null ? '库存不限' : `库存 ${i.stock}`;
    if (i.item_type === 'INCOME_CARD') {
      const days = i.card_days > 0 ? `有效期 ${i.card_days} 天` : '长期有效';
      return [
        `**${n}. ${i.name}**`,
        '　类型：延迟收益卡',
        `　价格：${shopPriceText(i)} · 每日收益：${i.daily_income} 资历 · ${days}`,
        `　${stock} · ${limit}`,
      ].join('\n');
    }
    if (i.item_type === 'PROP') {
      const prop = propsList.find((pp: any) => Number(pp.id) === Number(i.prop_id));
      const propName = prop ? String(prop.name) : `道具 #${i.prop_id}`;
      return [
        `**${n}. ${i.name}**`,
        '　类型：道具',
        `　价格：${shopPriceText(i)}`,
        `　内容：${propName} ×${Math.max(1, Math.trunc(Number(i.prop_quantity || 1)))}`,
        `　${stock} · ${limit}`,
      ].join('\n');
    }
    const lines = [
      `**${n}. ${i.name}**`,
      `　价格：${shopPriceText(i)}`,
      `　${stock} · ${limit}`,
    ];
    if (i.role_id) lines.push(`　身份组预览 <@&${i.role_id}>`);
    return lines.join('\n');
  });
  const description = total === 0 ? '暂无可用商品' : descLines.join('\n\n');
  const embeds = [{
    title: SHOP_FILTER_TITLE[filter] || '资历商店 · 全部',
    description: description.slice(0, 4000),
    color: 0xd0c782,
    footer: { text: `第 ${p + 1}/${totalPages} 页 · 你的资历：${balance} 你的鸡屎：${formatJin(shopJishi)}斤` },
  }];

  const components: any[] = [];
  // 第一行：筛选按钮（按正序），点击后在原消息内替换列表
  components.push({
    type: 1,
    components: SHOP_FILTER_BUTTONS.map((f) => ({
      type: 2,
      style: f.key === filter ? 3 : 2,
      label: f.label,
      custom_id: `shop_filter:${f.key}`,
    })),
  });
  if (total > 0) {
    pageItems.forEach((i, idx) => {
      const n = start + idx + 1;
      // 商品名里带 <:name:id> 自定义表情的：label 只留文字，表情改放到按钮的 emoji 字段（label 是纯文本，直接写 <:...> 不会渲染）
      const nm = splitNameEmoji(i.name);
      const label = truncateComponentLabel(`购买 ${n}：${nm.text}`, 80);
      const buyBtn: any = { type: 2, style: 3, label, custom_id: `shop_buy:${i.id}:${p}:${filter}`, disabled: i.stock != null && i.stock <= 0 };
      if (nm.emoji) buyBtn.emoji = nm.emoji;
      const row: any[] = [buyBtn];
      if (idx === pageItems.length - 1) {
        row.push({ type: 2, style: 2, label: '上一页', custom_id: `shop_page:${filter}:${p - 1}`, disabled: p <= 0 });
        row.push({ type: 2, style: 2, label: '下一页', custom_id: `shop_page:${filter}:${p + 1}`, disabled: p >= totalPages - 1 });
      }
      components.push({ type: 1, components: row });
    });
  }
  return { embeds, components };
}

async function handleShopPage(env: Env, interaction: any): Promise<Response> {
  // 新 custom_id：shop_page:筛选:页码；兼容旧消息 shop_page:页码（按全部处理）
  const cid = String(interaction.data?.custom_id || '');
  let filter: ShopFilterKey = 'ALL';
  let page = 0;
  const m = /^shop_page:(ALL|ROLE|PROP|INCOME_CARD):(-?\d+)$/.exec(cid);
  if (m) {
    filter = normalizeShopFilterKey(m[1]);
    page = parseInt(m[2], 10);
  } else {
    const m2 = /^shop_page:(-?\d+)$/.exec(cid);
    if (!m2) return jsonResp(ephemeral('未知操作'));
    page = parseInt(m2[1], 10);
  }
  const guildId = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id;
  if (!userId) return jsonResp(ephemeral('无法获取你的用户信息'));
  const msg = await buildShopMessage(env, guildId, userId, page, filter);
  return jsonResp({ type: 7, data: { embeds: msg.embeds, components: msg.components } }); // UPDATE_MESSAGE
}

/** 筛选按钮：点击后在原消息内替换对应类型的商品列表（显示身份组 / 显示道具 / 显示延时收益卡 / 全部） */
async function handleShopFilter(env: Env, interaction: any): Promise<Response> {
  const m = /^shop_filter:(ALL|ROLE|PROP|INCOME_CARD)$/.exec(interaction.data?.custom_id || '');
  if (!m) return jsonResp(ephemeral('未知操作'));
  const filter = normalizeShopFilterKey(m[1]);
  const guildId = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id;
  if (!userId) return jsonResp(ephemeral('无法获取你的用户信息'));
  const msg = await buildShopMessage(env, guildId, userId, 0, filter);
  return jsonResp({ type: 7, data: { embeds: msg.embeds, components: msg.components } }); // UPDATE_MESSAGE
}

async function handleShopBuy(env: Env, interaction: any, ctx: ExecutionContext): Promise<Response> {
  const m = /^shop_buy:(\d+):(-?\d+)(?::(ALL|ROLE|PROP|INCOME_CARD))?$/.exec(interaction.data?.custom_id || '');
  if (!m) return jsonResp(ephemeral('未知操作'));
  const itemId = parseInt(m[1], 10);
  const page = parseInt(m[2], 10);
  const filter = normalizeShopFilterKey(m[3] || 'ALL');
  const guildId = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id; // 购买人必须是点击者本人
  if (!userId) return jsonResp(ephemeral('无法获取你的用户信息'));
  const appId = interaction.application_id;
  const token = interaction.token;

  // 立即 ack（DEFERRED_UPDATE_MESSAGE），避免 3 秒超时；随后异步购买并刷新原消息
  ctx.waitUntil(
    (async () => {
      let resultMsg = '';
      let announce: string | null = null;
      try {
        // 同一次点击被 Discord 重发时不再重复扣费/发货
        if (!(await claimInteraction(env, interaction.id, 'shop_buy'))) {
          resultMsg = DUPLICATE_MSG;
        } else {
          const res = await doPurchase(env, guildId, userId, itemId);
          resultMsg = res.message;
          announce = res.announce ?? null;
          if (res.wardrobeRole) {
            const mention = await commandMention(env, '荣誉柜');
            resultMsg += `\n已放入荣誉柜：<@&${res.wardrobeRole}> → ${mention}`;
          }
          if (!res.ok) await releaseInteraction(env, interaction.id);
        }
      } catch (e) {
        console.error('[shop] purchase error:', e);
        await releaseInteraction(env, interaction.id);
        resultMsg = '购买处理失败，请稍后重试';
      }
      // 刷新当前页（编辑原消息；失败也刷新以清掉过期库存展示）
      try {
        const msg = await buildShopMessage(env, guildId, userId, page, filter);
        await fetch(`${API}/webhooks/${appId}/${token}/messages/@original`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ embeds: msg.embeds, components: msg.components }),
        });
      } catch (e) {
        console.error('[shop] refresh error:', e);
      }
      // 仅购买者可见的结果
      try {
        await fetch(`${API}/webhooks/${appId}/${token}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ content: resultMsg.slice(0, 1900), flags: 64 }),
        });
      } catch (e) {
        console.error('[shop] followup error:', e);
      }
      // 购买公告（仅成功且商品设为公告时）
      if (announce) {
        try {
          const cfg = await getSeniorityConfig(env.DB, guildId);
          if (cfg.announce_channel_id) await postAnnounce(env, cfg.announce_channel_id, announce);
        } catch (e) {
          console.error('[shop] announce error:', e);
        }
      }
    })()
  );
  return jsonResp({ type: 6 }); // DEFERRED_UPDATE_MESSAGE
}

// ---------- 农场商店（/供销社）：FS生产大队供销社农资部 ----------
const FARM_SHOP_TITLE = 'FS生产大队供销社农资部';
const FARM_SHOP_FOOTERS = [
  '庄稼一枝花，全靠肥当家',
  '积肥如积粮，肥足粮满仓',
  '有肥就有粮，粪土如黄金',
  '变冬闲为冬忙',
  '人有多大胆，地有多大产',
  '只怕想不到，不怕做不到',
  '南瓜塞大象，全社吃不完',
];
function pickFarmShopFooter(): string {
  return FARM_SHOP_FOOTERS[Math.floor(Math.random() * FARM_SHOP_FOOTERS.length)];
}

type FarmShopFilterKey = 'ALL' | 'SEED' | 'FARM_RECYCLE' | 'FARM_TOOL';
function normalizeFarmShopFilterKey(v: unknown): FarmShopFilterKey {
  const k = String(v ?? '').toUpperCase();
  return k === 'SEED' || k === 'FARM_RECYCLE' || k === 'FARM_TOOL' ? k : 'ALL';
}
/** 农场商店筛选（固定正序）：种子 → 农具 → 粮食回收 → 全部 */
const FARM_SHOP_FILTER_BUTTONS: { key: FarmShopFilterKey; label: string }[] = [
  { key: 'SEED', label: '显示种子' },
  { key: 'FARM_TOOL', label: '显示农具' },
  { key: 'FARM_RECYCLE', label: '显示粮食回收' },
  { key: 'ALL', label: '全部' },
];

function farmShopPriceText(quote: FarmShopPriceQuote): string {
  const cash = Number(quote.price || 0);
  if (cash <= 0) return '免费';
  const original = quote.originalPrice > 0 && quote.originalPrice !== cash ? `（原价 ${quote.originalPrice} 资历）` : '';
  return `${cash} 资历${original}`;
}

function farmToolPriceText(quote: FarmShopPriceQuote): string {
  const cash = Number(quote.price || 0);
  const jishi = Math.max(0, Number(quote.jishiPrice || 0));
  const parts: string[] = [];
  if (cash > 0) parts.push(`${cash} 资历`);
  if (jishi > 0) parts.push(`${formatJin(jishi)} 斤鸡屎`);
  if (!parts.length) return '未设价';
  const oldParts: string[] = [];
  if (quote.originalPrice > 0) oldParts.push(`${quote.originalPrice} 资历`);
  if (quote.originalJishiPrice > 0) oldParts.push(`${formatJin(quote.originalJishiPrice)} 斤鸡屎`);
  return `${parts.join(' / ')}${oldParts.length && quote.discounted ? `（原价 ${oldParts.join(' / ')}）` : ''}`;
}

/** 农场商店消息：泥土色、固定标题、页脚随机农谚；类别：种子 / 粮食回收 / 农具·肥料 */
async function buildFarmShopMessage(env: Env, guildId: string, userId: string, page: number, filter: FarmShopFilterKey = 'ALL'): Promise<{ embeds: any[]; components: any[] }> {
  const dailyGrant = await ensureDailyRedFertilizerGrant(env, guildId, userId).catch(() => null);
  const [allItems, crops, costMap, player] = await Promise.all([
    listShopItems(env.DB, guildId, true, 'farm'),
    listFarmCrops(env.DB, guildId).catch(() => []),
    listFarmShopCosts(env.DB, guildId).catch(() => new Map()),
    getFarmPlayer(env.DB, guildId, userId).catch(() => null),
  ]);
  const land = player ? getFarmLand(player.land) : null;
  const all = filter === 'ALL' ? allItems : allItems.filter((i) => i.item_type === filter);
  const total = all.length;
  const totalPages = Math.max(1, Math.ceil(total / SHOP_PAGE_ITEMS));
  let p = Number.isInteger(page) ? page : 0;
  if (p < 0) p = 0;
  if (p > totalPages - 1) p = totalPages - 1;
  const start = p * SHOP_PAGE_ITEMS;
  const pageItems = all.slice(start, start + SHOP_PAGE_ITEMS);
  const balance = await getBalance(env.DB, guildId, userId);
  const cropMap = new Map<number, FarmCrop>();
  for (const c of crops) cropMap.set(Number(c.id), c);

  const descLines = pageItems.map((i, idx) => {
    const n = start + idx + 1;
    const quote = quoteFarmShopPrice(i, land);
    const limit = i.per_user_limit == null ? '不限购' : `每人限购 ${i.per_user_limit}${i.limit_reset_hours && i.limit_reset_hours > 0 ? `（每 ${i.limit_reset_hours} 小时刷新）` : '（终身）'}`;
    const stock = i.stock == null ? '库存不限' : `库存 ${i.stock}`;
    if (i.item_type === 'SEED') {
      const crop = cropMap.get(Number(i.seed_crop_id));
      const seedEmoji = String(i.seed_emoji || crop?.emoji || '').trim();
      const seedName = `${seedEmoji ? seedEmoji + ' ' : ''}${i.name}`;
      const grownName = crop ? `${crop.name}${getFarmFruitEmoji(crop)}` : '未配置作物';
      return [
        `**${i.name}**`,
        '',
        '　类型：种子',
        `　价格：${farmShopPriceText(quote)}`,
        `　种子：${seedName} → 长大后：${grownName}`,
        `　${stock} · ${limit}`,
      ].join('\n');
    }
    if (i.item_type === 'FARM_RECYCLE') {
          const costs = costMap.get(Number(i.id)) || [];
          const costText = costs.length
            ? costs.map((c: { currency: string; crop_id?: number; quantity: number }) => {
                const def = getFarmCropAttributeDef(c.currency);
                if (def) return `${c.quantity} ${def.name}`;
                const crop = cropMap.get(Number(c.crop_id));
                return crop ? `${getFarmFruitEmoji(crop) ? getFarmFruitEmoji(crop) + ' ' : ''}${crop.name} ×${c.quantity}` : `作物#${c.crop_id} ×${c.quantity}`;
              }).join(' + ')
            : '未配置';
      const rewardSeniority = Math.max(0, Math.trunc(Number(i.reward_seniority) || 0));
      const durText = i.duration_minutes == null ? '永久' : `${Math.round((i.duration_minutes / 60) * 10) / 10} 小时`;
      const lines = [
        `**${n}. ${i.name}**`,
        '　类型：粮食回收',
        `　需求：${costText}`,
        `　奖励：${rewardSeniority > 0 ? `${rewardSeniority} 资历` : `奖励身份组 ${durText}`}`,
        `　${stock} · ${limit}`,
      ];
      if (rewardSeniority <= 0 && i.role_id) lines.push(`　身份组预览 <@&${i.role_id}>`);
      return lines.join('\n');
    }
    // FARM_TOOL：肥料（消耗品）/ 独轮手推车 / 金农具（永久持有、不消耗）
    if (i.item_type === 'FARM_TOOL') {
      const em = String(i.tool_emoji || '').trim();
      const kind = normalizeFarmToolKind(i.tool_kind);
      const kindLabel = getFarmToolKindLabel(kind);
      const gm = Math.max(0, Math.trunc(Number(i.tool_growth_minutes) || 0));
      const effectiveGm = kind === 'FERTILIZER' ? getFarmFertilizerGrowthMinutes(land, gm) : gm;
      const yp = Math.max(0, Math.trunc(Number(i.tool_yield_pct) || 0));
      const reusable = isPermanentFarmToolKind(kind);
      const redLandOnly = isRedLandExclusiveFarmItem(i);
      return [
        `**${n}. ${em ? em + ' ' : ''}${i.name}**`,
        `　类型：农具 · ${kindLabel}`,
        `　价格：${farmToolPriceText(quote)}${Number(i.jishi_price || 0) > 0 ? '（鸡屎足够时优先扣鸡屎）' : ''}`,
        `　效果：${describeFarmToolEffect(kind, effectiveGm, yp)}`,
        ...(redLandOnly ? [`　地区：${FARM_RED_LAND_EXCLUSIVE_HINT}（仅红土地玩家可购买；红土地玩家每天免费获得3包，仅当天领取、不补发）`] : []),
        ...(reusable ? ['　持有：永久持有 · 不消耗'] : []),
        `　${stock} · ${limit}`,
      ].join('\n');
    }
    // 未知类别兜底
    return [
      `**${n}. ${i.name}**`,
      '　类型：农具',
      `　价格：${farmShopPriceText(quote)}`,
      `　${stock} · ${limit}`,
    ].join('\n');
  });
  const landNotes: string[] = [];
  const dailyGrantMsg = farmDailyFertilizerGrantMessage(dailyGrant);
  if (dailyGrantMsg) landNotes.push(dailyGrantMsg);
  if (land?.shopDiscountPct) landNotes.push(`你的土地：${land.name} · 供销社种子与农具的资历、鸡屎价格降低${land.shopDiscountPct}%（粮食回收按原需求）`);
  if (land?.autoWeed) landNotes.push('红土地福利：作物自动获得满额除草加成；每天自动发放普通肥料×5、高级肥料×1、史丹利复合肥×3到农具背包（仅当天，不补发）');
  if (land && land.fertilizerGrowthMultiplier !== 1) landNotes.push(`你的土地：${land.name} · 肥料加速生长效果为 1/4，下方肥料已按实际生效分钟显示；产量提升不变`);
  let description = total === 0 ? '暂无可用商品' : descLines.join('\n\n');
  if (landNotes.length) description = `${landNotes.join('\n')}\n\n${description}`;
  // 引脚留给随机农谚，页码/余额并入正文末尾（不含鸡屎）
  description += `\n\n第 ${p + 1}/${totalPages} 页 · 你的资历：${balance}`;

  const embeds = [{
    title: FARM_SHOP_TITLE,
    description: description.slice(0, 4000),
    color: FARM_SOIL_COLOR,
    footer: { text: pickFarmShopFooter() },
  }];

  const components: any[] = [];
  components.push({
    type: 1,
    components: FARM_SHOP_FILTER_BUTTONS.map((f) => ({
      type: 2,
      style: f.key === filter ? 3 : 2,
      label: f.label,
      custom_id: `farmshop_filter:${f.key}`,
    })),
  });
  if (total > 0) {
    pageItems.forEach((i, idx) => {
      const n = start + idx + 1;
      const nm = splitNameEmoji(i.name);
      const verb = i.item_type === 'FARM_RECYCLE' ? '兑换' : '购买';
      const redLandLocked = isRedLandExclusiveFarmItem(i) && String(land?.key || '') !== 'red_land';
      const label = redLandLocked ? FARM_RED_LAND_EXCLUSIVE_BUTTON : truncateComponentLabel(`${verb} ${n}：${nm.text}`, 80);
      const disabled = redLandLocked || (i.stock != null && i.stock <= 0);
      const buyBtn: any = { type: 2, style: 3, label, custom_id: `farmshop_buy:${i.id}:${p}:${filter}`, disabled };
      const toolEmoji = i.item_type === 'FARM_TOOL' ? splitNameEmoji(String(i.tool_emoji || '')).emoji : null;
      if (toolEmoji) buyBtn.emoji = toolEmoji;
      else if (nm.emoji) buyBtn.emoji = nm.emoji;
      const row: any[] = [buyBtn];
      if (idx === pageItems.length - 1) {
        row.push({ type: 2, style: 2, label: '上一页', custom_id: `farmshop_page:${filter}:${p - 1}`, disabled: p <= 0 });
        row.push({ type: 2, style: 2, label: '下一页', custom_id: `farmshop_page:${filter}:${p + 1}`, disabled: p >= totalPages - 1 });
      }
      components.push({ type: 1, components: row });
    });
  }
  return { embeds, components };
}

async function handleFarmShopPage(env: Env, interaction: any, ctx: ExecutionContext): Promise<Response> {
  const m = /^farmshop_page:(ALL|SEED|FARM_RECYCLE|FARM_TOOL):(-?\d+)$/.exec(interaction.data?.custom_id || '');
  if (!m) return jsonResp(ephemeral('未知操作'));
  const guildId = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id;
  if (!userId) return jsonResp(ephemeral('无法获取你的用户信息'));
  const page = parseInt(m[2], 10);
  const filter = normalizeFarmShopFilterKey(m[1]);
  return deferComponentTask(env, interaction, ctx, 'farmshop/page', async () => {
    const msg = await buildFarmShopMessage(env, guildId, userId, page, filter);
    return { embeds: msg.embeds, components: msg.components };
  }, '供销社翻页失败，请稍后重试');
}

async function handleFarmShopFilter(env: Env, interaction: any, ctx: ExecutionContext): Promise<Response> {
  const m = /^farmshop_filter:(ALL|SEED|FARM_RECYCLE|FARM_TOOL)$/.exec(interaction.data?.custom_id || '');
  if (!m) return jsonResp(ephemeral('未知操作'));
  const guildId = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id;
  if (!userId) return jsonResp(ephemeral('无法获取你的用户信息'));
  const filter = normalizeFarmShopFilterKey(m[1]);
  return deferComponentTask(env, interaction, ctx, 'farmshop/filter', async () => {
    const msg = await buildFarmShopMessage(env, guildId, userId, 0, filter);
    return { embeds: msg.embeds, components: msg.components };
  }, '供销社分类加载失败，请稍后重试');
}

async function handleFarmShopBuy(env: Env, interaction: any, ctx: ExecutionContext): Promise<Response> {
  const m = /^farmshop_buy:(\d+):(-?\d+)(?::(ALL|SEED|FARM_RECYCLE|FARM_TOOL))?$/.exec(interaction.data?.custom_id || '');
  if (!m) return jsonResp(ephemeral('未知操作'));
  const itemId = parseInt(m[1], 10);
  const page = parseInt(m[2], 10);
  const filter = normalizeFarmShopFilterKey(m[3] || 'ALL');
  const guildId = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id;
  if (!userId) return jsonResp(ephemeral('无法获取你的用户信息'));
  const appId = interaction.application_id;
  const token = interaction.token;

  // 立即 ack（DEFERRED_UPDATE_MESSAGE），随后异步兑换并刷新原消息
  ctx.waitUntil(
    (async () => {
      let resultMsg = '';
      let announce: string | null = null;
      try {
        if (!(await claimInteraction(env, interaction.id, 'farmshop_buy'))) {
          resultMsg = DUPLICATE_MSG;
        } else {
          const res = await purchaseFarmShopItem(env, guildId, userId, itemId);
          resultMsg = res.message;
          announce = res.announce ?? null;
          if (res.wardrobeRole) {
            const mention = await commandMention(env, '荣誉柜');
            resultMsg += `\n已放入荣誉柜：<@&${res.wardrobeRole}> → ${mention}`;
          }
          if (!res.ok) await releaseInteraction(env, interaction.id);
        }
      } catch (e) {
        console.error('[farmshop] purchase error:', e);
        await releaseInteraction(env, interaction.id);
        resultMsg = '购买处理失败，请稍后重试';
      }
      try {
        const msg = await buildFarmShopMessage(env, guildId, userId, page, filter);
        await fetch(`${API}/webhooks/${appId}/${token}/messages/@original`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ embeds: msg.embeds, components: msg.components }),
        });
      } catch (e) {
        console.error('[farmshop] refresh error:', e);
      }
      try {
        await fetch(`${API}/webhooks/${appId}/${token}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ content: resultMsg.slice(0, 1900), flags: 64 }),
        });
      } catch (e) {
        console.error('[farmshop] followup error:', e);
      }
      if (announce) {
        try {
          const cfg = await getSeniorityConfig(env.DB, guildId);
          if (cfg.announce_channel_id) await postAnnounce(env, cfg.announce_channel_id, announce);
        } catch (e) {
          console.error('[farmshop] announce error:', e);
        }
      }
    })()
  );
  return jsonResp({ type: 6 }); // DEFERRED_UPDATE_MESSAGE
}

async function handleSeniorityCommand(env: Env, interaction: any, ctx: ExecutionContext, name: string, cfg: SeniorityConfig): Promise<Response> {
  const guildId = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id;
  if (!userId) return jsonResp(ephemeral('无法获取你的用户信息'));

  if (name === '签到') {
    const res = await doCheckin(env, guildId, userId);
    return jsonResp(ephemeral(res.message));
  }

  if (name === '商店') {
    const msg = await buildShopMessage(env, guildId, userId, 0);
    // 保持该指令原有的私有属性（仅使用者可见）；分页/购买通过按钮在此消息上交互
    return jsonResp({ type: 4, data: { embeds: msg.embeds, components: msg.components, flags: 64 } });
  }

  if (name === '抽奖') {
    const opts: any[] = interaction.data.options || [];
    const payWith = String(opts.find((o) => o.name === '消耗')?.value ?? '资历');
    const pool: 'ZILI' | 'JISHI' = payWith === '鸡屎' ? 'JISHI' : 'ZILI';
    const rawCount = (opts.find((o) => o.name === '数量') || opts.find((o) => o.name === 'count'))?.value;
    let count = 1;
    if (rawCount !== undefined && rawCount !== null) {
      if (typeof rawCount !== 'number' || !Number.isInteger(rawCount) || rawCount < 1 || rawCount > 100) {
        return jsonResp(ephemeral('抽奖次数须为 1-100 的整数'));
      }
      count = rawCount;
    }
    ctx.waitUntil(
      (async () => {
        if (!(await claimInteraction(env, interaction.id, '抽奖'))) {
          await patchOriginal(env, interaction, DUPLICATE_MSG);
          return;
        }
        const res = await doLotteryBatch(env, guildId, userId, count, pool);
        if (res.announces && res.announces.length && cfg.announce_channel_id) {
          for (const a of res.announces) await postAnnounce(env, cfg.announce_channel_id, a);
        }
        let outMsg = res.message;
        if (res.wonRoles && res.wonRoles.length) {
          const mention = await commandMention(env, '荣誉柜');
          outMsg = (outMsg + '\n' + res.wonRoles.map((w) => `中奖：<@&${w.roleId}> → ${mention}`).join('\n')).slice(0, 1900);
        }
        await patchOriginal(env, interaction, outMsg);
      })().catch((e) => {
        console.error('[seniority] lottery error:', e);
        return patchOriginal(env, interaction, '抽奖处理异常，请稍后重试');
      })
    );
    return jsonResp({ type: 5, data: { flags: 64 } });
  }

  return jsonResp(ephemeral('未支持的命令'));
}


/** /关闭股市 的确认按钮：是 = 发身份组 + 100 资历；否 = 取消 */
async function handleStockCloseButton(env: Env, interaction: any): Promise<Response> {
  const cid = String(interaction.data?.custom_id || '');
  const gid = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id;
  if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
  const reply = (text: string) =>
    jsonResp({ type: 7, data: { embeds: [{ description: text, color: 0xed4245 }], components: [] } });

  if (cid === 'stockclose:no') {
    return reply('已取消，股市没有关闭。');
  }

  const botCfg = await getBotConfig(env.DB);
  const roleId = String(botCfg.stock_close_role_id || '').trim();
  if (!roleId) return reply('还没配置「关闭股市」身份组，请管理员先在后台「设置」里填写。');

  // 同一用户并发点两次也只发一次（幂等键固定为 user，不是 interaction.id）
  if (!(await claimInteraction(env, `stockclose:${gid}:${userId}`, 'stockclose'))) {
    return reply('这次操作已经处理过了。');
  }

  const claimed = await env.DB
    .prepare("SELECT 1 AS x FROM seniority_ledger WHERE guild_id = ? AND user_id = ? AND ref_type = 'STOCK_CLOSE' LIMIT 1")
    .bind(gid, userId)
    .first<{ x: number }>();
  if (claimed) {
    return reply('你已经领取过关闭股市奖励了。');
  }
  if (env.BOT_TOKEN) {
    const roles = await getMemberRoles(env.BOT_TOKEN, gid, userId);
    if (Array.isArray(roles) && roles.includes(roleId)) {
      return reply('你已经关闭过股市了。');
    }
  }

  const gr = await applyRoleGrant(env, gid, userId, roleId, null, 'STOCK_CLOSE');
  if (!gr.ok) {
    await releaseInteraction(env, `stockclose:${gid}:${userId}`);
    return reply('发放身份组失败：请确认 Bot 有「管理身份组」权限、且该身份组层级低于 Bot 的最高身份组。');
  }
  const bal = await earn(env.DB, gid, userId, 100, '关闭股市奖励', 'STOCK_CLOSE', null);
  return reply(`股市已关闭：获得身份组 <@&${roleId}>，并到账 **100** 资历（当前 ${bal} 资历）`);
}

/** /我的持仓：分页查看自己全部持仓与购入价，快捷计算全仓结算盈亏（灰） */
const PORTFOLIO_PAGE_SIZE = 5;
const PORTFOLIO_COLOR = 0x808080;

type PortfolioLongLeg = { price: number; qty: number };
type PortfolioShortLeg = { price: number; qty: number; leverage: number };
type PortfolioItem = {
  symbol: string;
  name: string;
  price: number;
  longs: PortfolioLongLeg[];
  shorts: PortfolioShortLeg[];
};

/** 数字格式化：去掉浮点尾差，最多两位小数 */
function portfolioNum(v: number): string {
  const n = Math.round(Number(v) * 100) / 100;
  return Number.isFinite(n) ? String(n) : '0';
}

/** 带符号显示（正数带 +，负数自带 -） */
function portfolioSigned(v: number): string {
  const n = Math.round(Number(v) * 100) / 100;
  if (!Number.isFinite(n)) return '0';
  return (n > 0 ? '+' : '') + String(n);
}

async function buildPortfolioMessage(
  env: Env,
  guildId: string,
  userId: string,
  page: number
): Promise<{ embeds: any[]; components: any[] }> {
  const [targets, priceMap, longRes, shortRes] = await Promise.all([
    listStockTargets(env.DB, guildId, false),
    getSymbolPriceMap(env.DB, guildId),
    env.DB
      .prepare('SELECT symbol, quantity, avg_cost FROM stock_holdings WHERE guild_id = ? AND user_id = ? AND quantity > 0')
      .bind(guildId, userId)
      .all<{ symbol: string; quantity: number; avg_cost: number }>(),
    env.DB
      .prepare("SELECT symbol, open_price, quantity, leverage FROM stock_shorts WHERE guild_id = ? AND user_id = ? AND status = 'OPEN' AND quantity > 0 ORDER BY open_price ASC, id ASC")
      .bind(guildId, userId)
      .all<{ symbol: string; open_price: number; quantity: number; leverage: number }>(),
  ]);

  const posBySymbol = new Map<string, PortfolioItem>();
  // 展示顺序：资历证券 → FS大盘 → 其余板块（与 /股票信息 的价格列表一致）
  const rankOf = (sym: string) => (sym === MAIN_SYMBOL ? 0 : sym === FS_SYMBOL ? 1 : 2);
  const order: string[] = targets.map((t) => t.symbol).sort((x, y) => rankOf(x) - rankOf(y));

  const ensure = (sym: string): PortfolioItem => {
    let it = posBySymbol.get(sym);
    if (it) return it;
    const t = targets.find((x) => x.symbol === sym);
    const base = t ? Number(t.base) : 10;
    const price = Number(priceMap.get(sym) ?? base);
    it = { symbol: sym, name: t ? t.name : sym, price, longs: [], shorts: [] };
    posBySymbol.set(sym, it);
    if (!order.includes(sym)) order.push(sym);
    return it;
  };

  for (const r of longRes.results ?? []) {
    const it = ensure(String(r.symbol || MAIN_SYMBOL));
    it.longs.push({ price: Number(r.avg_cost ?? 0), qty: Number(r.quantity || 0) });
  }
  for (const r of shortRes.results ?? []) {
    const it = ensure(String(r.symbol || MAIN_SYMBOL));
    const priceKey = Math.round(Number(r.open_price) * 10000) / 10000;
    const levKey = Math.round(Number(r.leverage ?? 1) * 100) / 100;
    const hit = it.shorts.find((x) => x.price === priceKey && x.leverage === levKey);
    if (hit) hit.qty += Number(r.quantity || 0);
    else it.shorts.push({ price: priceKey, qty: Number(r.quantity || 0), leverage: levKey });
  }
  for (const it of posBySymbol.values()) {
    it.shorts.sort((a, b) => a.price - b.price || a.leverage - b.leverage);
  }

  const items = order.map((s) => posBySymbol.get(s)).filter((x): x is PortfolioItem => !!x && (x.longs.length > 0 || x.shorts.length > 0));
  const totalPages = Math.max(1, Math.ceil(items.length / PORTFOLIO_PAGE_SIZE));
  let p = Number.isFinite(page) ? Math.trunc(page) : 0;
  if (p < 0) p = 0;
  if (p > totalPages - 1) p = totalPages - 1;
  const slice = items.slice(p * PORTFOLIO_PAGE_SIZE, p * PORTFOLIO_PAGE_SIZE + PORTFOLIO_PAGE_SIZE);

  const blocks: string[] = [];
  for (const it of slice) {
    const lines: string[] = [];
    lines.push(`**${it.name}**`);
    if (it.longs.length) {
      const legs = it.longs.map((l) => `(${portfolioNum(l.price)})·**${l.qty}**`).join(' | ');
      const pnl = it.longs.reduce((sum, l) => sum + (it.price - l.price) * l.qty, 0);
      lines.push(`做多：${legs} ^括号内为平均价^`);
      lines.push(`> 全仓结算盈亏：${portfolioSigned(pnl)}`);
    }
    if (it.shorts.length) {
      const legs = it.shorts
        .map((s) => `(${portfolioNum(s.price)})·**${s.qty}** × ${portfolioNum(s.leverage)}倍杠杆`)
        .join(' | ');
      const pnl = it.shorts.reduce((sum, s) => sum + (s.price - it.price) * s.qty * s.leverage, 0);
      lines.push(`做空：${legs}`);
      lines.push(`> 全仓结算盈亏：${portfolioSigned(pnl)}`);
    }
    blocks.push(lines.join('\n'));
  }

  const description = blocks.length ? blocks.join('\n\n') : '暂无持仓';
  const embeds = [
    {
      title: '我的持仓',
      description: description.slice(0, 4000),
      color: PORTFOLIO_COLOR,
      footer: { text: `第 ${p + 1}/${totalPages} 页 · 注：盈亏未扣除手续费与增值税` },
    },
  ];
  const components: any[] = [
    {
      type: 1,
      components: [
        { type: 2, style: 2, label: '上一页', custom_id: `portfolio:${p - 1}`, disabled: p <= 0 },
        { type: 2, style: 2, label: '下一页', custom_id: `portfolio:${p + 1}`, disabled: p >= totalPages - 1 },
        { type: 2, style: 4, label: '关闭', custom_id: 'portfolio:close' },
      ],
    },
  ];
  return { embeds, components };
}

async function handlePortfolioButton(env: Env, interaction: any): Promise<Response> {
  const cid = String(interaction.data?.custom_id || '');
  const gid = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id;
  if (cid === 'portfolio:close') {
    return jsonResp({ type: 7, data: { embeds: [{ description: '已关闭我的持仓', color: PORTFOLIO_COLOR }], components: [] } });
  }
  const m = /^portfolio:(-?\d+)$/.exec(cid);
  if (!m) return jsonResp(ephemeral('未知操作'));
  if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
  const msg = await buildPortfolioMessage(env, gid, userId, parseInt(m[1], 10));
  return jsonResp({ type: 7, data: { embeds: msg.embeds, components: msg.components } });
}



/** /我的道具：分页查看自己持有的道具（每页 10 个，主题色） */
const MY_PROPS_PAGE_SIZE = 10;
const MY_PROPS_THEME_COLOR = 0xd0c782;

/** 道具效果文案的 Discord 渲染：头衔类道具若文案里还是纯文字 @角色名，换成身份组提及语法（只显示、不 ping） */
function renderPropEffectText(text: string, effectType: string, botCfg: { bad_title_role_id?: string; milk_title_role_id?: string } | null): string {
  let t = String(text || '');
  if (!t || t.includes('<@&')) return t;
  const roleId = String((effectType === 'MILKTITLE' ? botCfg?.milk_title_role_id : effectType === 'BADTITLE' ? botCfg?.bad_title_role_id : '') || '').trim();
  if (roleId) t = t.replace(/@([^\s@<>]+?)(?=身份组|身份|$)/, `<@&${roleId}>`);
  return t;
}
async function buildMyPropsMessage(env: Env, guildId: string, userId: string, page: number): Promise<{ embeds: any[]; components: any[] }> {
  const all = await listUserProps(env.DB, guildId, userId).catch(() => [] as any[]);
  const botCfg = (await getBotConfig(env.DB).catch(() => null)) as { bad_title_role_id?: string; milk_title_role_id?: string } | null;
  const totalPages = Math.max(1, Math.ceil(all.length / MY_PROPS_PAGE_SIZE));
  let p = Number.isFinite(page) ? Math.trunc(page) : 0;
  if (p < 0) p = 0;
  if (p > totalPages - 1) p = totalPages - 1;
  const slice = all.slice(p * MY_PROPS_PAGE_SIZE, p * MY_PROPS_PAGE_SIZE + MY_PROPS_PAGE_SIZE);
  const blocks = slice.map((it: any) => {
    const emoji = String(it.emoji || '').trim();
    const head = `${emoji ? emoji + ' ' : ''}**${String(it.name || '')}**`;
    const effect = renderPropEffectText(String(it.effect || '').trim(), String(it.effect_type || ''), botCfg) || '—';
    return `${head}\n数量：${Number(it.quantity || 0)}\n效果：${effect}`;
  });
  const description = blocks.length ? blocks.join('\n\n') : '暂无道具';
  const embeds = [
    {
      title: '我的道具',
      description: description.slice(0, 4000),
      color: MY_PROPS_THEME_COLOR,
      footer: { text: `第 ${p + 1}/${totalPages} 页 · 道具不会过期，放心屯` },
    },
  ];
  const components: any[] = [
    {
      type: 1,
      components: [
        { type: 2, style: 2, label: '上一页', custom_id: `myprops:${p - 1}`, disabled: p <= 0 },
        { type: 2, style: 2, label: '下一页', custom_id: `myprops:${p + 1}`, disabled: p >= totalPages - 1 },
        { type: 2, style: 4, label: '关闭', custom_id: 'myprops:close' },
      ],
    },
  ];
  return { embeds, components };
}

async function handleMyPropsButton(env: Env, interaction: any): Promise<Response> {
  const cid = String(interaction.data?.custom_id || '');
  const gid = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id;
  if (cid === 'myprops:close') {
    return jsonResp({ type: 7, data: { embeds: [{ description: '已关闭我的道具', color: MY_PROPS_THEME_COLOR }], components: [] } });
  }
  const m = /^myprops:(-?\d+)$/.exec(cid);
  if (!m) return jsonResp(ephemeral('未知操作'));
  if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
  const msg = await buildMyPropsMessage(env, gid, userId, parseInt(m[1], 10));
  // 面板里的效果说明可能含身份组提及：只显示成提及样式，不真的 @ 身份组
  return jsonResp({ type: 7, data: { embeds: msg.embeds, components: msg.components, allowed_mentions: { parse: [] } } });
}

/** /我的道具 的「使用道具」自动补全：只列该用户持有（数量>0）且启用的道具 */
async function handleMyPropsAutocomplete(env: Env, interaction: any): Promise<Response> {
  const gid = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id || '';
  if (!gid || !userId) return jsonResp({ type: 8, data: { choices: [] } });
  const opts: any[] = interaction.data?.options || [];
  const focused = opts.find((o: any) => o.focused);
  const q = String(focused?.value ?? '').trim().toLowerCase();
  console.log('[props-autocomplete-debug] cmd=', interaction.data?.name, 'focused=', focused?.name, 'value=', JSON.stringify(focused?.value), 'gid=', gid, 'uid=', userId);
  try {
    const rows = await listUserProps(env.DB, gid, userId);
    // 自动补全的 name 是纯文本，Discord 不会渲染自定义表情标签；这里只显示道具名称
    let choices = rows
      .filter((r) => r.enabled)
      .map((r) => ({ name: String(r.name || '').slice(0, 100), value: String(r.id) }));
    if (q) choices = choices.filter((c) => c.name.toLowerCase().includes(q));
    console.log('[props-autocomplete-debug] rows=', rows.length, 'choices=', JSON.stringify(choices.slice(0, 25)));
    return jsonResp({ type: 8, data: { choices: choices.slice(0, 25) } });
  } catch (e) {
    console.error('[props] autocomplete error', e);
    return jsonResp({ type: 8, data: { choices: [] } });
  }
}

/** /我的农场 的「展品配置」自动补全：列出当前已拥有的金巨大化与极巨化雕像，并附撤下选项 */
async function handleFarmExhibitAutocomplete(env: Env, interaction: any): Promise<Response> {
  const gid = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id || '';
  if (!gid || !userId) return jsonResp({ type: 8, data: { choices: [] } });
  try {
    const opts: any[] = interaction.data?.options || [];
    const focused = opts.find((o: any) => o.focused);
    const q = String(focused?.value ?? '').trim().toLowerCase();
    const owned = await listExhibitStatues(env.DB, gid, userId);
    let choices: Array<{ name: string; value: string }> = owned.map((d) => ({ name: `${d.statueName}（拥有×${d.quantity}）`.slice(0, 100), value: d.key }));
    choices.push({ name: '撤下当前展品', value: FARM_EXHIBIT_CLEAR_VALUE });
    if (q) choices = choices.filter((c) => c.name.toLowerCase().includes(q));
    return jsonResp({ type: 8, data: { choices: choices.slice(0, 25) } });
  } catch (e) {
    console.error('[farm-exhibit] autocomplete error', e);
    return jsonResp({ type: 8, data: { choices: [] } });
  }
}

/** /供销社 的「类型」自动补全：根据已选快捷访问动态给出回收类型或种子类型 */
function handleFarmShopBulkAutocomplete(interaction: any): Response {
  const opts: any[] = Array.isArray(interaction.data?.options) ? interaction.data.options : [];
  const focused = opts.find((o: any) => o?.focused);
  if (!focused || focused.name !== '类型') return jsonResp({ type: 8, data: { choices: [] } });
  const shortcut = String(opts.find((o: any) => o?.name === '快捷访问')?.value ?? '').trim();
  const q = String(focused.value ?? '').trim().toLowerCase();
  const all: string[] = shortcut === '粮食回收' ? ['主粮', '水果', '蔬菜'] : shortcut === '种子' ? ['小麦', '西瓜', '番茄', '白菜'] : [];
  const choices = all.filter((s) => !q || s.toLowerCase().includes(q)).slice(0, 25).map((s) => ({ name: s, value: s }));
  return jsonResp({ type: 8, data: { choices } });
}

/** 使用一个道具对目标施法。目前只实现了 GPTIFY（GPT翻译器）：目标接下来 10 条发言被改写成 GPT 风格 */
/** 解析「对象」参数：支持 <@id> / <@!id> 提及与纯数字 ID，分隔符为空格 / 逗号 / 顿号 / 换行；去重，最多 20 个 */
function parsePropTargetIds(raw: string): string[] {
  const s = String(raw || '');
  const ids: string[] = [];
  const push = (v: string) => { if (/^\d{5,25}$/.test(v) && !ids.includes(v)) ids.push(v); };
  const re = /<@!?(\d{5,25})>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) push(m[1]);
  const rest = s.replace(/<@!?\d{5,25}>/g, ' ');
  for (const tok of rest.split(/[\s,，、;；]+/)) {
    const t = tok.replace(/^<|>$/g, '');
    if (/^\d{5,25}$/.test(t)) push(t);
  }
  return ids.slice(0, 20);
}

/** 读取成员的显示名与头像（伪装对象用）：优先服务器昵称，其次全局显示名/用户名；头像优先服务器专属头像 */
async function getGuildMemberProfile(botToken: string, guildId: string, userId: string): Promise<{ name: string; avatar: string } | null> {
  try {
    const res = await fetch(`${API}/guilds/${guildId}/members/${userId}`, { headers: { Authorization: `Bot ${botToken}` } });
    if (!res.ok) return null;
    const m: any = await res.json();
    const u = m.user || {};
    const name = String(m.nick || u.global_name || u.username || '').trim() || '成员';
    let avatar = '';
    if (m.avatar) avatar = `https://cdn.discordapp.com/guilds/${guildId}/users/${userId}/avatars/${m.avatar}.png?size=128`;
    else if (u.avatar) avatar = `https://cdn.discordapp.com/avatars/${userId}/${u.avatar}.png?size=128`;
    else {
      let idx = 0;
      try { idx = Number((BigInt(userId) >> 22n) % 6n); } catch { idx = 0; }
      avatar = `https://cdn.discordapp.com/embed/avatars/${idx}.png`;
    }
    return { name, avatar };
  } catch {
    return null;
  }
}

/** 幻影坦克：使用时不改消息文字，只把发送者 webhook 名字/头像换成“伪装对象”，并在名字后加（伪装中） */
async function useMyProp(env: Env, gid: string, userId: string, propRaw: string, targetRaw: string, noticeChannelId = '', disguiseRaw = ''): Promise<Response> {
  const propId = Number(String(propRaw || '').trim());
  if (!Number.isInteger(propId) || propId <= 0) return jsonResp(ephemeral('请从自动补全列表里选择要使用的道具'));
  const prop = await getPropById(env.DB, gid, propId);
  if (!prop || prop.enabled !== 1) return jsonResp(ephemeral('道具不存在或已停用'));
  const propEffect = String(prop.effect_type || '');
  if (propEffect !== 'GPTIFY' && propEffect !== 'CLAUDE' && propEffect !== 'DEEPSEEK' && propEffect !== 'DOUBAO' && propEffect !== 'BADTITLE' && propEffect !== 'MILKTITLE' && propEffect !== 'CATGIRL' && propEffect !== 'PHANTOM') return jsonResp(ephemeral('这个道具目前没有可用的效果'));

  const targetIds = parsePropTargetIds(targetRaw);
  if (!targetIds.length) return jsonResp(ephemeral('请填写要施法的对象：@提及（<@成员ID>）或成员 ID，多个用空格分隔，最多 20 个'));

  // 幻影坦克：伪装对象必填；取该成员的显示名与头像（发消息时使用）
  let disguiseId = '';
  let disguiseName = '';
  let disguiseAvatar = '';
  if (propEffect === 'PHANTOM') {
    disguiseId = String(disguiseRaw || '').replace(/[<@!>]/g, '').trim();
    if (!/^\d{5,25}$/.test(disguiseId)) return jsonResp(ephemeral('使用「幻影坦克」必须选择「伪装对象」'));
    if (!env.BOT_TOKEN) return jsonResp(ephemeral('Bot 未配置，无法读取伪装对象资料'));
    const prof = await getGuildMemberProfile(env.BOT_TOKEN, gid, disguiseId).catch(() => null);
    if (!prof) return jsonResp(ephemeral('找不到「伪装对象」（必须是本服务器成员）'));
    disguiseName = prof.name;
    disguiseAvatar = prof.avatar;
  }

  // 屎盆子 / 牛奶碗：头衔身份组在后台「设置」里分别配置，没配就直接拒绝（不扣道具）
  let badTitleRoleId = '';
  let forceBotCfg: { bad_title_role_id?: string; milk_title_role_id?: string } | null = null;
  if (propEffect === 'BADTITLE' || propEffect === 'MILKTITLE') {
    forceBotCfg = (await getBotConfig(env.DB).catch(() => null)) as { bad_title_role_id?: string; milk_title_role_id?: string } | null;
    badTitleRoleId = String((propEffect === 'MILKTITLE' ? forceBotCfg?.milk_title_role_id : forceBotCfg?.bad_title_role_id) || '').trim();
    if (!/^\d{6,25}$/.test(badTitleRoleId)) return jsonResp(ephemeral(propEffect === 'MILKTITLE' ? '管理员还没在后台「设置」里配置「牛奶碗头衔身份组」' : '管理员还没在后台「设置」里配置「屎盆子头衔身份组」'));
    if (!env.BOT_TOKEN) return jsonResp(ephemeral('Bot 未配置，无法发放头衔'));
  }

  // 当前持有数量（道具按实际生效人数扣）
  let owned = 0;
  try {
    const rows = await listUserProps(env.DB, gid, userId);
    owned = Number(rows.find((r) => r.id === propId)?.quantity ?? 0);
  } catch {
    /* ignore */
  }
  if (owned <= 0) return jsonResp(ephemeral(`你没有「${prop.name}」了`));
  // 只处理前 min(对象数, 持有数) 个
  const targets = targetIds.slice(0, Math.min(targetIds.length, owned));

  let successCount = 0;
  const affectedIds: string[] = [];
  const okLines: string[] = [];
  const failLines: string[] = [];

  for (const targetId of targets) {
    // 目标必须是本服务器成员（读不到就跳过，不扣道具）
    if (env.BOT_TOKEN) {
      const roles = await getMemberRoles(env.BOT_TOKEN, gid, targetId).catch(() => null);
      if (!roles) {
        failLines.push(`<@${targetId}>：找不到这个成员`);
        continue;
      }
    }
    try {
      if (propEffect === 'BADTITLE' || propEffect === 'MILKTITLE') {
        if (!env.BOT_TOKEN) throw new Error('Bot 未配置');
        const rr = await addMemberRole(env.BOT_TOKEN, gid, targetId, badTitleRoleId).catch(() => ({ ok: false, status: 0 }));
        if (!rr.ok && rr.status !== 404) {
          failLines.push(`<@${targetId}>：发放头衔失败（HTTP ${rr.status}，请检查 Bot 权限与身份组层级）`);
          continue;
        }
        const ft = await addForcedTitle(env, gid, targetId, badTitleRoleId, BADTITLE_MINUTES);
        successCount++;
        affectedIds.push(targetId);
        okLines.push(`<@${targetId}>：获得头衔 <@&${badTitleRoleId}>，持续 ${BADTITLE_MINUTES} 分钟（${ft.expiresAt} UTC 到期），期间不可脱下`);
      } else if (propEffect === 'CLAUDE') {
        const left = await addClaudeUses(env.DB, gid, targetId, CLAUDE_USES_PER_USE);
        await clearGptifyUses(env.DB, gid, targetId);
        await clearDeepseekUses(env.DB, gid, targetId);
        await clearDoubaoUses(env.DB, gid, targetId);
        await clearCatgirlUses(env.DB, gid, targetId);
        await clearPhantomUses(env.DB, gid, targetId);
        successCount++;
        affectedIds.push(targetId);
        okLines.push(`<@${targetId}>：下 ${CLAUDE_USES_PER_USE} 次命中检测的发言会被替换成「Your account has been suspended」（当前剩余 ${left} 次）`);
      } else if (propEffect === 'DEEPSEEK') {
        const left = await addDeepseekUses(env.DB, gid, targetId, DEEPSEEK_USES_PER_USE);
        await clearGptifyUses(env.DB, gid, targetId);
        await clearClaudeUses(env.DB, gid, targetId);
        await clearDoubaoUses(env.DB, gid, targetId);
        await clearCatgirlUses(env.DB, gid, targetId);
        await clearPhantomUses(env.DB, gid, targetId);
        successCount++;
        affectedIds.push(targetId);
        okLines.push(`<@${targetId}>：下 ${DEEPSEEK_USES_PER_USE} 次说话会被改写成 DeepSeek 鱼八股风格（当前剩余 ${left} 次）`);
      } else if (propEffect === 'DOUBAO') {
        const left = await addDoubaoUses(env.DB, gid, targetId, DOUBAO_USES_PER_USE);
        await clearGptifyUses(env.DB, gid, targetId);
        await clearClaudeUses(env.DB, gid, targetId);
        await clearDeepseekUses(env.DB, gid, targetId);
        await clearCatgirlUses(env.DB, gid, targetId);
        await clearPhantomUses(env.DB, gid, targetId);
        successCount++;
        affectedIds.push(targetId);
        okLines.push(`<@${targetId}>：下 ${DOUBAO_USES_PER_USE} 次说话会被改写成豆包腔风格（当前剩余 ${left} 次）`);
      } else if (propEffect === 'CATGIRL') {
        const left = await addCatgirlUses(env.DB, gid, targetId, CATGIRL_USES_PER_USE);
        await clearGptifyUses(env.DB, gid, targetId);
        await clearClaudeUses(env.DB, gid, targetId);
        await clearDeepseekUses(env.DB, gid, targetId);
        await clearDoubaoUses(env.DB, gid, targetId);
        successCount++;
        affectedIds.push(targetId);
        okLines.push(`<@${targetId}>：下 ${CATGIRL_USES_PER_USE} 次说话会被改写成猫娘腔（当前剩余 ${left} 次）`);
      } else if (propEffect === 'PHANTOM') {
        const left = await addPhantomUses(env.DB, gid, targetId, PHANTOM_USES_PER_USE, disguiseId, disguiseName, disguiseAvatar);
        await clearGptifyUses(env.DB, gid, targetId);
        await clearClaudeUses(env.DB, gid, targetId);
        await clearDeepseekUses(env.DB, gid, targetId);
        await clearDoubaoUses(env.DB, gid, targetId);
        await clearCatgirlUses(env.DB, gid, targetId);
        successCount++;
        affectedIds.push(targetId);
        okLines.push(`<@${targetId}>：下 ${PHANTOM_USES_PER_USE} 次发言会以「${disguiseName}（伪装中）」的名字和头像发出（当前剩余 ${left} 次）`);
      } else {
        const left = await addGptifyUses(env.DB, gid, targetId, GPTIFY_USES_PER_USE);
        await clearClaudeUses(env.DB, gid, targetId);
        await clearDeepseekUses(env.DB, gid, targetId);
        await clearDoubaoUses(env.DB, gid, targetId);
        await clearCatgirlUses(env.DB, gid, targetId);
        await clearPhantomUses(env.DB, gid, targetId);
        successCount++;
        affectedIds.push(targetId);
        okLines.push(`<@${targetId}>：下 ${GPTIFY_USES_PER_USE} 次说话会被改写成 GPT 风格（当前剩余 ${left} 次）`);
      }
    } catch (e) {
      console.error('[props] apply target error', targetId, e);
      failLines.push(`<@${targetId}>：处理失败`);
    }
  }

  if (successCount === 0) {
    return jsonResp(ephemeral([`「${prop.name}」没有对任何目标生效，未扣除道具。`, ...failLines].join('\n').slice(0, 1900)));
  }

  // 按实际生效人数扣道具（失败 / 未处理的都不扣）
  let deductOk = true;
  try {
    await addUserProp(env.DB, gid, userId, propId, -successCount);
  } catch (e) {
    deductOk = false;
    console.error('[props] deduct error', e);
  }
  const mine = Math.max(0, owned - successCount);
  const descLines: string[] = [`已对 ${successCount} 个目标使用「${prop.name}」成功，消耗 ${successCount} 个（按实际生效人数计）。`];
  descLines.push(...okLines);
  if (propEffect === 'CLAUDE') descLines.push('检测规则：发言含简体中文、繁体中文或中文标点（按后台开关与自定义正则；只命中才扣次数）。');
  if (propEffect !== 'CLAUDE' && propEffect !== 'BADTITLE' && propEffect !== 'MILKTITLE') descLines.push('目标身上之前生效的其他翻译器道具效果已被覆盖。');
  if (failLines.length) descLines.push('未生效（不扣道具）：', ...failLines);
  if (targetIds.length > targets.length) descLines.push(`你的「${prop.name}」只有 ${owned} 个，只对前 ${targets.length} 个对象尝试生效。`);
  if (!deductOk) descLines.push('（提示：道具数量扣除写入失败，请管理员检查）');
  descLines.push(`你的「${prop.name}」剩余 ${mine} 个。`);
  const desc = descLines.join('\n');

  // 在发送指令的频道公开发一条红色通知（所有生效目标一起 @，一条 embed）
  const noticeChannel = String(noticeChannelId || '').trim();
  if (noticeChannel && env.BOT_TOKEN) {
    try {
      const effectText = renderPropEffectText(String(prop.effect || '').trim(), propEffect, forceBotCfg) || '—';
      const noticeEmbed = {
        title: '有人使用了道具',
        description: `${affectedIds.map((id) => `<@${id}>`).join(' ')}，有人对你使用了道具「${prop.name}」\n效果：${effectText}`,
        color: 0xed4245,
        footer: { text: '尽情的享受吧，装兜吧' },
      };
      const nr = await fetch(`${API}/channels/${noticeChannel}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bot ${env.BOT_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ embeds: [noticeEmbed], allowed_mentions: { parse: ['users'] } }),
      });
      if (!nr.ok) {
        const t = await nr.text().catch(() => '');
        console.error('[props] notice post failed:', nr.status, t.slice(0, 200));
      }
    } catch (e) {
      console.error('[props] notice post error', e);
    }
  }

  return jsonResp({
    type: 4,
    data: {
      embeds: [{ title: '使用成功', description: desc.slice(0, 4000), color: 0xd0c782 }],
      flags: 64,
      allowed_mentions: { parse: [] },
    },
  });
}

/** /历史新闻：分页查看股票新闻历史（每页 10 条，主题色） */
const NEWS_PAGE_SIZE = 10;
const NEWS_THEME_COLOR = 0xd0c782;

function newsKindText(k: string): string {
  return k === 'FEE' ? '手续费' : k === 'NEWS' ? '预报' : '走势';
}

function newsTimeText(iso: string): string {
  const raw = String(iso || '').trim();
  if (!raw) return '';
  const d = new Date(raw.includes('T') ? raw : raw.replace(' ', 'T') + 'Z');
  if (Number.isNaN(d.getTime())) return raw;
  const bj = new Date(d.getTime() + 8 * 3600_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(bj.getUTCMonth() + 1)}-${pad(bj.getUTCDate())} ${pad(bj.getUTCHours())}:${pad(bj.getUTCMinutes())}`;
}

async function buildNewsHistoryMessage(env: Env, guildId: string, page: number): Promise<{ embeds: any[]; components: any[] }> {
  const data = await listStockNewsPage(env.DB, guildId, page, NEWS_PAGE_SIZE);
  const start = data.page * NEWS_PAGE_SIZE;
  const lines = data.items.map((n, idx) => {
    const no = start + idx + 1;
    const head = `${no}. \`${newsTimeText(n.created_at)}\` · ${newsKindText(n.kind)}`;
    const extra =
      n.kind === 'FEE'
        ? `（${n.fee_before ?? '-'}% → ${n.fee_after ?? '-'}%）`
        : n.delta != null
          ? `（${Number(n.delta) >= 0 ? '+' : ''}${fmtNum(Number(n.delta))}）`
          : '';
    return `${head}${extra}\n${String(n.content || '（无内容）').slice(0, 300)}`;
  });
  const description = data.total === 0 ? '暂无新闻记录' : lines.join('\n\n');
  const embeds = [
    {
      title: '历史新闻',
      description: description.slice(0, 4000),
      color: NEWS_THEME_COLOR,
      footer: { text: `第 ${data.page + 1}/${data.totalPages} 页` },
    },
  ];
  const components: any[] = [
    {
      type: 1,
      components: [
        { type: 2, style: 2, label: '上一页', custom_id: `news_page:${data.page - 1}`, disabled: data.page <= 0 },
        { type: 2, style: 2, label: '下一页', custom_id: `news_page:${data.page + 1}`, disabled: data.page >= data.totalPages - 1 },
        { type: 2, style: 4, label: '关闭', custom_id: 'news_close' },
      ],
    },
  ];
  return { embeds, components };
}

async function handleNewsHistoryButton(env: Env, interaction: any): Promise<Response> {
  const cid = String(interaction.data?.custom_id || '');
  const gid = interaction.guild_id || env.GUILD_ID || '';
  if (cid === 'news_close') {
    return jsonResp({ type: 7, data: { embeds: [{ description: '已关闭历史新闻', color: NEWS_THEME_COLOR }], components: [] } });
  }
  const m = /^news_page:(-?\d+)$/.exec(cid);
  if (!m) return jsonResp(ephemeral('未知操作'));
  const msg = await buildNewsHistoryMessage(env, gid, parseInt(m[1], 10));
  return jsonResp({ type: 7, data: { embeds: msg.embeds, components: msg.components } });
}

// ---------- 红包 ----------
const guildOwnerCache = new Map<string, { id: string; ts: number }>();
async function getGuildOwnerId(env: Env, gid: string): Promise<string> {
  const now = Date.now();
  const hit = guildOwnerCache.get(gid);
  if (hit && now - hit.ts < 10 * 60 * 1000) return hit.id;
  if (!env.BOT_TOKEN) return '';
  try {
    const res = await fetch(`${API}/guilds/${gid}`, { headers: { Authorization: `Bot ${env.BOT_TOKEN}` } });
    if (!res.ok) return '';
    const data = (await res.json()) as { owner_id?: string };
    const id = String(data.owner_id || '');
    if (id) guildOwnerCache.set(gid, { id, ts: now });
    return id;
  } catch {
    return '';
  }
}

async function postFollowupMessage(env: Env, interaction: any, body: unknown): Promise<any | null> {
  try {
    const res = await fetch(`${API}/webhooks/${interaction.application_id}/${interaction.token}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      console.error('[redpacket] followup failed', res.status, await res.text().catch(() => ''));
      return null;
    }
    return await res.json().catch(() => null);
  } catch (e) {
    console.error('[redpacket] followup error', e);
    return null;
  }
}

async function disableRedPacketMessage(env: Env, packet: { channel_id: string | null; message_id: string | null }): Promise<void> {
  if (!env.BOT_TOKEN || !packet.channel_id || !packet.message_id) return;
  try {
    await fetch(`${API}/channels/${packet.channel_id}/messages/${packet.message_id}`, {
      method: 'PATCH',
      headers: { Authorization: `Bot ${env.BOT_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ components: [{ type: 1, components: [{ type: 2, style: 2, label: '已抢完', custom_id: 'rp_done', disabled: true }] }] }),
    });
  } catch (e) {
    console.error('[redpacket] disable buttons error', e);
  }
}

function redPacketEmbed(p: RedPacket, extra?: { done?: boolean }): any {
  const head = `### <@${p.sender_id}> 发送了拼手气红包`;
  let desc = `${head}\n**${p.remark}**`;
  if (extra?.done) desc += '\n\n已抢完';
  return {
    description: desc.slice(0, 4000),
    color: 0xed4245,
  };
}

async function finalizeRedPacket(env: Env, gid: string, packetId: number): Promise<void> {
  const p = await getRedPacket(env.DB, gid, packetId);
  if (!p) return;
  const claims = await listRedPacketClaims(env.DB, packetId);
  const top = claims[0] || null;
  const cfg = await getSeniorityConfig(env.DB, gid);
  const luckyId: string | null = top ? top.user_id : null;
  if (top && cfg.red_packet_lucky_role_id && cfg.red_packet_lucky_duration_minutes > 0) {
    try {
      await applyRoleGrant(env, gid, top.user_id, cfg.red_packet_lucky_role_id, cfg.red_packet_lucky_duration_minutes, 'REDPACKET_LUCKY');
    } catch (e) {
      console.error('[redpacket] lucky role error', e);
    }
  }
  if (!env.BOT_TOKEN || !p.channel_id) return;
  if (p.message_id) {
    try {
      await fetch(`${API}/channels/${p.channel_id}/messages/${p.message_id}`, {
        method: 'PATCH',
        headers: { Authorization: `Bot ${env.BOT_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          embeds: [redPacketEmbed(p, { done: true })],
          components: [
            {
              type: 1,
              components: [
                { type: 2, style: 2, label: '已抢完', custom_id: 'rp_done', disabled: true },
                { type: 2, style: 2, label: '查看领取详情', custom_id: `rp_detail:${p.id}` },
              ],
            },
          ],
        }),
      });
    } catch (e) {
      console.error('[redpacket] patch done error', e);
    }
  }
  if (luckyId) {
    try {
      await fetch(`${API}/channels/${p.channel_id}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bot ${env.BOT_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: `<@${p.sender_id}> 发出的红包已抢完，<@${luckyId}> 是手气王`.slice(0, 1900), allowed_mentions: { parse: ['users'] } }),
      });
    } catch (e) {
      console.error('[redpacket] lucky notice error', e);
    }
  }
}

async function handleRedPacketButton(env: Env, interaction: any, ctx: ExecutionContext): Promise<Response> {
  const cid = String(interaction.data?.custom_id || '');
  const gid = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id;
  if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
  const match = /^rp_(grab|detail):(\d+)$/.exec(cid);
  if (!match) return jsonResp(ephemeral('未知操作'));
  const packetId = parseInt(match[2], 10);

  if (match[1] === 'grab') {
    const r = await grabRedPacket(env, gid, userId, packetId);
    if (!r.ok) return jsonResp(ephemeral(r.message));
    if ((r.remaining ?? 0) <= 0) ctx.waitUntil(finalizeRedPacket(env, gid, packetId));
    if (r.jishi) {
      const parts: string[] = ['抽到 **鸡屎位**：本次没有资历'];
      if ((r.jishiTotal ?? 0) > 0) parts.push(`获得 ${formatJin(r.jishiTotal ?? 0)} 斤鸡屎`);
      if (r.roleId) parts.push(`获得限时身份组 <@&${r.roleId}>`);
      else parts.push('后台还没配置鸡屎身份组');
      return jsonResp(ephemeral(`${parts.join('，')}\n剩余 ${r.remaining} 个`));
    }
    return jsonResp(ephemeral(`手气不错，抢到 **${r.amount}** 资历（剩余 ${r.remaining} 个）`));
  }

  const p = await getRedPacket(env.DB, gid, packetId);
  if (!p) return jsonResp(ephemeral('红包不存在'));
  const claims = await listRedPacketClaims(env.DB, packetId);
  const hasJishi = Number(p.has_jishi ?? 0) === 1;
  // 领完之前不暴露里面有鸡屎
  const revealJishi = hasJishi && Number(p.remaining_count) <= 0;
  const lines = claims.length
    ? claims
        .map((c, i) => {
          const tag = revealJishi && Number(c.amount) === 0 ? '（鸡屎位·没拿到资历）' : i === 0 ? '（手气王）' : '';
          return `${i + 1}. <@${c.user_id}> +${c.amount}${tag}`;
        })
        .join('\n')
    : '暂无领取记录';
  return jsonResp({
    type: 4,
    data: {
      flags: 64,
      embeds: [
        {
          title: '红包领取详情',
          description: `**${p.remark}**\n个数 ${p.total_count} · 总金额 ${p.total_amount} · 已领 ${claims.length} · 剩余 ${p.remaining_count}`,
          color: 0xed4245,
          fields: [{ name: '领取记录（从多到少）', value: lines.slice(0, 1000) }],
        },
      ],
    },
  });
}

// ---------- 荣誉柜 ----------
async function commandMention(env: Env, name: string): Promise<string> {
  try {
    const row = await env.DB.prepare("SELECT value FROM bot_config WHERE key = 'command_ids'").first<{ value: string }>();
    if (row?.value) {
      const m = JSON.parse(row.value) as Record<string, string>;
      if (m && m[name]) return `</${name}:${m[name]}>`;
    }
  } catch {
    /* ignore */
  }
  return `/${name}`;
}
function fmtUtcTime(s: string): string {
  const d = new Date(String(s).replace(' ', 'T') + 'Z');
  if (isNaN(d.getTime())) return s;
  return d.toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
}
function wardrobeDur(item: WardrobeItem): string {
  return item.expires_at == null ? '永久' : `到期 ${fmtUtcTime(item.expires_at)}`;
}
// 荣誉柜视图：柜内身份组 + 特权指定身份组合并，每页 5 个，全场只能戴一个
const WARDROBE_PAGE_SIZE = 5;
async function buildWardrobeData(env: Env, gid: string, userId: string, memberRoleIds: string[], page: number): Promise<{ embeds: any[]; components: any[]; flags: number }> {
  await syncWardrobeFromMember(env, gid, userId);
  const items = await listWardrobe(env.DB, gid, userId);
  const cfg = await getSeniorityConfig(env.DB, gid);
  const mention = await commandMention(env, '荣誉柜');
  const onBody = new Set(memberRoleIds);
  const isPriv = !!(cfg.wardrobe_priv_role_id && memberRoleIds.includes(cfg.wardrobe_priv_role_id));
  const freeIds = isPriv ? cfg.wardrobe_free_role_ids.split(/[,\s]+/).map((s) => s.trim()).filter(Boolean) : [];

  const entries: { kind: 'i' | 'p'; value: string; name: string; roleId: string; equipped: boolean; expires: string | null }[] = [];
  for (const it of items) entries.push({ kind: 'i', value: String(it.id), name: it.item_name || it.role_id, roleId: it.role_id, equipped: it.status === 'EQUIPPED', expires: it.expires_at });
  for (const rid of freeIds) entries.push({ kind: 'p', value: rid, name: '特权身份组', roleId: rid, equipped: onBody.has(rid), expires: null });

  const total = entries.length;
  const totalPages = Math.max(1, Math.ceil(total / WARDROBE_PAGE_SIZE));
  let p = Number.isInteger(page) ? page : 0;
  if (p < 0) p = 0;
  if (p > totalPages - 1) p = totalPages - 1;
  const pageEntries = entries.slice(p * WARDROBE_PAGE_SIZE, p * WARDROBE_PAGE_SIZE + WARDROBE_PAGE_SIZE);
  const lines = pageEntries.length
    ? pageEntries.map((e, idx) => {
        const n = p * WARDROBE_PAGE_SIZE + idx + 1;
        const dur = e.kind === 'i' ? (e.expires ? ` · 到期 ${fmtUtcTime(e.expires)}` : ' · 永久') : '';
        return `${n}. ${e.name}（<@&${e.roleId}>）${dur} · ${e.equipped ? '**穿戴中**' : '未穿戴'}`;
      })
    : ['荣誉柜空空如也。'];
  if (isPriv && !freeIds.length) lines.push('', '（你拥有特权，但管理员尚未配置可自由穿脱的身份组）');
  const embeds = [{ title: '荣誉柜', description: lines.join('\n').slice(0, 4000), color: 0xd0c782, footer: { text: `共 ${total} 个 · 第 ${p + 1}/${totalPages} 页 · 同时只能穿戴 1 个 · ${mention}` } }];
  const components: any[] = [];
  if (pageEntries.length) {
    components.push({
      type: 1,
      components: pageEntries.map((e, idx) => ({
        type: 2,
        style: e.equipped ? 4 : 1,
        label: `${e.equipped ? '脱下' : '穿戴'} ${p * WARDROBE_PAGE_SIZE + idx + 1}`,
        custom_id: `wardrobe_do:${p}:${e.kind}:${e.value}`,
      })),
    });
  }
  components.push({
    type: 1,
    components: [
      { type: 2, style: 2, label: '上一页', custom_id: `wardrobe_page:${p - 1}`, disabled: p <= 0 },
      { type: 2, style: 2, label: '下一页', custom_id: `wardrobe_page:${p + 1}`, disabled: p >= totalPages - 1 },
    ],
  });
  return { embeds, components: components.slice(0, 5), flags: 64 };
}
async function handleWardrobeButton(env: Env, interaction: any): Promise<Response> {
  const cid = interaction.data?.custom_id || '';
  const gid = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id;
  if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
  const roleArr: string[] = interaction.member?.roles || [];
  if (cid.startsWith('wardrobe_page:')) {
    const page = parseInt(cid.split(':')[1], 10);
    const data = await buildWardrobeData(env, gid, userId, roleArr, page);
    return jsonResp({ type: 7, data: { content: '', embeds: data.embeds, components: data.components } });
  }
  const m = /^wardrobe_do:(-?\d+):([ip]):(\d+)$/.exec(cid);
  if (!m) return jsonResp(ephemeral('未知操作'));
  const page = parseInt(m[1], 10);
  const kind = m[2];
  const value = m[3];
  const cfg = await getSeniorityConfig(env.DB, gid);
  const isPriv = !!(cfg.wardrobe_priv_role_id && roleArr.includes(cfg.wardrobe_priv_role_id));
  const freeIds = cfg.wardrobe_free_role_ids.split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);
  let resultMsg = '';

  if (kind === 'i') {
    const itemId = parseInt(value, 10);
    const item = await env.DB.prepare('SELECT * FROM seniority_wardrobe WHERE id = ? AND guild_id = ? AND user_id = ?').bind(itemId, gid, userId).first<WardrobeItem>();
    if (!item) return jsonResp(ephemeral('该身份组不在你的荣誉柜里'));
    if (item.status === 'EQUIPPED') {
      if (env.BOT_TOKEN) await removeMemberRole(env.BOT_TOKEN, gid, userId, item.role_id);
      await env.DB.prepare("UPDATE seniority_wardrobe SET status = 'OWNED', updated_at = datetime('now') WHERE id = ?").bind(itemId).run();
      resultMsg = '已卸下';
    } else {
      const r = await equipWardrobeItem(env, gid, userId, itemId);
      resultMsg = r.message;
      // 穿上柜内身份组后，脱掉身上其它特权指定身份组（全场只留一个）
      if (r.ok && env.BOT_TOKEN) {
        const member = await getMemberRoles(env.BOT_TOKEN, gid, userId);
        for (const rid of freeIds) {
          if (rid !== item.role_id && member?.has(rid)) await removeMemberRole(env.BOT_TOKEN, gid, userId, rid);
        }
      }
    }
  } else {
    const roleId = value;
    if (!isPriv) return jsonResp(ephemeral('你没有荣誉柜特权身份组'));
    if (!freeIds.includes(roleId)) return jsonResp(ephemeral('该身份组不在特权可穿脱列表里'));
    if (!env.BOT_TOKEN) return jsonResp(ephemeral('Bot 未配置'));
    const member = await getMemberRoles(env.BOT_TOKEN, gid, userId);
    const has = !!member && member.has(roleId);
    if (has) {
      await removeMemberRole(env.BOT_TOKEN, gid, userId, roleId);
      resultMsg = '已脱下特权身份组';
    } else {
      // 全场只戴一个：先脱掉柜内穿戴中的，再脱掉其它特权指定身份组，最后穿上目标
      const cur = await getEquippedItem(env.DB, gid, userId);
      if (cur) {
        await removeMemberRole(env.BOT_TOKEN, gid, userId, cur.role_id);
        await env.DB.prepare("UPDATE seniority_wardrobe SET status = 'OWNED', updated_at = datetime('now') WHERE id = ?").bind(cur.id).run();
      }
      for (const rid of freeIds) {
        if (rid !== roleId && member?.has(rid)) await removeMemberRole(env.BOT_TOKEN, gid, userId, rid);
      }
      const r = await addMemberRole(env.BOT_TOKEN, gid, userId, roleId);
      if (!r.ok && r.status !== 404) return jsonResp(ephemeral(`操作失败（${r.status}）`));
      resultMsg = '已穿上特权身份组';
    }
  }
  let freshRoles = roleArr;
  if (env.BOT_TOKEN) {
    const fresh = await getMemberRoles(env.BOT_TOKEN, gid, userId);
    if (fresh) freshRoles = Array.from(fresh);
  }
  const data = await buildWardrobeData(env, gid, userId, freshRoles, page);
  if (resultMsg) data.embeds[0].description = `**${resultMsg}**\n\n` + (data.embeds[0].description || '');
  return jsonResp({ type: 7, data: { content: '', embeds: data.embeds, components: data.components } });
}

// ---------- 股票攻略（分页） ----------
const STOCK_GUIDE_PAGES: { title: string; body: string }[] = [
  {
    title: '股票全攻略 · 第 1/6 页 · 先认识三样东西',
    body: [
      '**资历**：你的通用货币，签到、抽奖、任务获得，可在商店消费。',
      '',
      '**资历证券**：用资历按当前股价换来的持仓，股票系统里的“份额”。',
      '',
      '**股价**：走势图最新一个点的值，单位「资历/证券」，会随时涨跌。',
      '',
      '建仓、结算、观望都要先用「股票类型」选定是哪一支。不同股票类型的持仓、空头、下注完全分开，互不抵扣。',
      '',
      '**双向兑换**：建仓是用资历换证券，结算是把证券换回资历，兑换比例就是当时的股价。证券本身不计息，盈亏全部来自买卖价差。',
      '',
      '**会拦住你的三种限制**：每轮交易额度、单账户敞口上限、累计税——分别见第 2、3、6 页。',
    ].join('\n'),
  },
  {
    title: '股票全攻略 · 第 2/6 页 · 做多（低买高卖）',
    body: [
      '**买入**：`/股票建仓 股票类型:资历证券 方向:做多 数量:N`',
      '· 花费 = 四舍五入(N × 现价) 资历；**买入不收手续费**；',
      '· 交易额至少 1 资历才能下单（现价 0.1 时至少要买 10 证券）。',
      '',
      '**卖出**：`/股票结算 股票类型:资历证券 方向:做多 数量:N`',
      '· 交易额 = N × 现价，按精确值计算；同样至少 1 资历才能卖（现价 0.1 时至少 10 证券）；',
      '· 手续费 = {feeNote}；',
      '· 实际到账 = 交易额 − 手续费 − 盈利税（没赚到钱时税为 0），最后对到账金额取整一次。',
      '',
      '股价涨，手里的证券更值钱；跌就亏损。没有强平，随时可以结算。',
      '',
      '{quotaLine}',
      '',
      '{capLine}',
      '',
      '**累计税**：卖出时如果这笔是赚的，手续费之外还会按「当天 / 本周累计净利润」再收一道税，见第 6 页。',
      '',
      '例（按当前手续费 {fee}%）：现价 10.5 建仓 4 → 花 42 资历；涨到 13 结算 4 → 交易额 {exBase}，手续费 {exFee}，到账 {exNet}，净赚 {exProfit}（还没到累计税的档位）。',
    ].join('\n'),
  },
  {
    title: '股票全攻略 · 第 3/6 页 · 做空（交保证金赌下跌）',
    body: [
      '**开空**：`/股票建仓 股票类型:资历证券 方向:做空 数量:N 杠杆倍率:L`',
      '· 最低保证金 = 1 倍杠杆保证金（数量 × 现价）× 杠杆倍数：2 倍就是 1 倍的两倍，5 倍就是五倍；不足 1 按 1 算，不填杠杆就用 {levMin} 倍下限；',
      '· **保证金不能自设**，一律按下限收，爆仓点也就固定了；',
      '· 盈亏只看「数量 × 杠杆 × 价差」，**不随保证金放大**；',
      '· 开空另收手续费 = {feeNote}（与保证金合计后只取整一次）；',
      '· 杠杆范围 {levMin}–{levMax} 倍，支持小数。',
      '',
      '**平仓**：`/股票结算 股票类型:资历证券 方向:做空 数量:N`',
      '· 盈亏 = (开仓价 − 现价) × 数量 × 杠杆，按精确值算，退还时统一取整；',
      '· 平仓手续费 = 交易额 × {fee}%，全部平仓同样收（不再按数量分档）；',
      '· 退还 = 释放的保证金 + 盈亏 − 手续费 − 盈利税，最后取整一次；最低 0，不倒扣。',
      '',
      '{shortCapLine}',
      '',
      '**爆仓点** = 开仓价 + 1 倍保证金 ÷ (数量 × 杠杆)，也就是 开仓价 ×（1 + 1 ÷ 杠杆）。价格涨到它就整仓强平、退还 0。',
      '**强平是自动的**：每次价格变动后系统都会检查，浮亏 ≥ 1 倍保证金就强平；板块股同样适用。',
      '',
      '例（按当前手续费 {fee}%）：现价 10 开空 3 张、5 倍杠杆 → 1 倍保证金 30 × 5 = 保证金 {shMargin} + 开空手续费 {shFeeOpen}，实际扣 {shCost}；爆仓点 {shLiq}',
      '· 跌到 9.5：盈亏 +7.5，平仓手续费 {shFeeDown}，退还 {shOutDown}',
      '· 涨到 10.1：盈亏 −1.5，平仓手续费 {shFeeUp}，退还 {shOutUp}',
      '· 涨到 {shLiq}：盈亏 {shLiqPnl}，整仓强平，退还 0',
      '（平仓手续费 {fee}% 下，做空要先赚回两边的费用才开始盈利）',
    ].join('\n'),
  },
  {
    title: '股票全攻略 · 第 4/6 页 · 观望（对做空者下注）',
    body: [
      '**查看做空者**：`/股票观望 模式:查看做空者`',
      '· 列出保证金、爆仓点、已下注人数；同一人在多个股票类型做空会分条列出；',
      '· 仅自己可见，每页 5 条，可翻页。',
      '',
      '**下注**：`/股票观望 模式:观望下注 被下注对象:<用户ID> 股票类型:资历证券 下注金额:N`',
      '· 下注立刻冻结注金，不能给自己下注；',
      '· 同一做空者的同一股票类型限 1 注，最多同时对 2 个不同做空者下注。',
      '',
      '**结算**：下注后经过 {moves} 次该股票类型的价格波动结算',
      '· 做空者整体浮亏 → 你拿到 注金 × {mult}',
      '· 做空者整体浮盈 → 注金归该做空者',
      '· 做空者爆仓 → 该股票类型下的下注者平分其保证金',
      '· 做空者提前全部平仓 → 按当时盈亏立即结算',
      '',
      '例：赔率 {mult} 倍，下注 20；{moves} 次波动后他整体浮亏 → 你到账 {example}，净赚 {profit}。',
    ].join('\n'),
  },
  {
    title: '股票全攻略 · 第 5/6 页 · 这么多股都是什么',
    body: [
      '**资历证券**',
      '· 也称大盘，完全由胡闹交易所控制涨跌，千万别想着研究走向',
      '',
      '**FS大盘**',
      '·  也称FS股，根据FS的动向控制涨跌，你可以尝试研究他本人',
      '',
      '**板块股**',
      '· 与服务器内的帖子挂钩，每30分钟根据帖子数据通过算法计算推进一次',
      '温馨提示：算法很胡闹，跟投需谨慎',
      '',
      '小贴士：有时候跟大流反着买会赚得更多！',
    ].join('\n'),
  },
  {
    title: '股票全攻略 · 第 6/6 页 · 手续费、结算与常见问题',
    body: [
      '**手续费**：在交易证券时会收取的费用，当前为 {fee}%（`/股票信息` 里也能看到实时值）：',
      '· {thresholdLine}；',
      '',
      '**怎么收**：',
      '· 做多：建仓不收，卖出结算收；',
      '· 做空：开空收，平仓也收（全部平仓同样收，比例相同）。',
      '',
      '**交易限制一览**：',
      '· 每轮额度：{quotaSummary}——每次价格变动之间，建仓 + 结算合计，变动后重置；',
      '· 敞口上限：{capSummary}；',
      '· 累计税：日 / 周两套梯度，取较高者执行（见下）。',
      '',
      '**累计税**：结算 / 平仓产生盈利时，在手续费之外再按「累计已实现净利润」征一道税；亏损不征，也不倒扣。',
      '· **税基 = 价差利润 − 手续费**（手续费可抵税）：赚 10、手续费交 11 的单子净利润 −1，不收税；',
      '· 日额度（当天 UTC+8 累计）：{taxDay}',
      '· 周额度（本周一零点起累计）：{taxWeek}',
      '· 两套各算出一个税率，**取较高者**执行，不叠加；档位看的是累计净利润总额，不是单笔金额。',
      '· 所以把一次大额卖出拆成很多次小块，档位反而更高——累计口径按当天 / 本周合并计算。',
      '',
      '**取整规则**：',
      '· 所有金额都按精确值参与计算，只在最终到账 / 扣款时取整一次；',
      '· 正数：小数 ≥ 0.5 进位，< 0.5 舍去；',
      '· 亏损（负数）：小数直接舍去，永不进位；',
      '· 花费与保证金不足 1 时按 1 算；',
      '· 爆仓瓜分保证金：每人向上取整（10 资历 3 人 → 每人 4 资历）。',
      '',
      '**结算**：做多卖出、做空平仓都按当前最新价立刻到账，并记入资历流水。',
      '',
      '**常见问题**：',
      '· 提示「这次操作已经处理过了」：那是网络重发，系统只执行一次，不会重复扣钱；',
      '· 持仓和空头在哪看：`/股票信息` 底部，或游客页 `/gupiao/`；',
      '· 想换一支股票：命令里「股票类型」换成对应板块名或代码即可，各支互不影响；',
      '· 提示「每轮价格变动后最多操作 N 张」：本轮额度见上方「交易限制一览」（建仓 + 结算共用），等下一次价格变动后重置；',
      '· 提示「已达敞口上限」：单账户在这支股票上的持仓撞到上限了，只能减仓，等别人卖出或上限被调整后再买。',
      '',
      '||老实赚钱，很枯燥吧||',
    ].join('\n'),
  },
];

interface StockGuideVars {
  moves?: number;
  mult?: number;
  fee?: number;
  levMin?: number;
  levMax?: number;
  roundQty?: number;
  sectorQty?: number;
  capMain?: number;
  capSector?: number;
  capRatio?: number;
  shortCap?: number;
  feeThreshold?: number;
  taxDayText?: string;
  taxWeekText?: string;
}

/** 股票在展示时统一叫「XX股」：资历证券保持不变，FS大盘在列表里显示为 FS股 */
/** /股票建仓 · /股票结算 的「股票类型」自动补全：列出大盘 + 全部启用的板块股 */
async function handleStockTargetAutocomplete(env: Env, interaction: any): Promise<Response> {
  const gid = String(interaction.guild_id || env.GUILD_ID || '');
  const opts: any[] = interaction.data?.options || [];
  const focused = opts.find((o: any) => o.focused);
  // 股票类型 / K线1~4 共用同一套候选
  const query = String(focused?.value ?? '').trim().toLowerCase();
  let choices: { name: string; value: string }[] = [{ name: MAIN_NAME, value: MAIN_SYMBOL }];
  if (gid) {
    try {
      const targets = await listStockTargets(env.DB, gid, true);
      for (const t of targets) {
        if (t.symbol === MAIN_SYMBOL) continue;
        choices.push({ name: `${stockDisplayName(t.symbol, t.name)}（${t.symbol}）`, value: t.symbol });
      }
    } catch (e) {
      console.error('[stock] autocomplete error', e);
    }
  }
  if (query) {
    choices = choices.filter((c) => c.name.toLowerCase().includes(query) || c.value.toLowerCase().includes(query));
  }
  return jsonResp({ type: 8, data: { choices: choices.slice(0, 25) } });
}

function stockDisplayName(symbol: string, name: string): string {
  if (symbol === MAIN_SYMBOL) return name;
  if (symbol === FS_SYMBOL) return 'FS股';
  return name.endsWith('股') ? name : `${name}股`;
}
function stockGuideData(page: number, vars?: StockGuideVars): { embeds: any[]; components: any[] } {
  const total = STOCK_GUIDE_PAGES.length;
  let p = Number.isInteger(page) ? page : 0;
  if (p < 0) p = 0;
  if (p > total - 1) p = total - 1;
  const pg = STOCK_GUIDE_PAGES[p];
  const moves = vars?.moves && vars.moves > 0 ? vars.moves : 3;
  const mult = vars?.mult && vars.mult > 0 ? vars.mult : 2;
  const fee = vars?.fee !== undefined && vars.fee >= 0 ? vars.fee : 5;
  const levMin = vars?.levMin !== undefined && vars.levMin > 0 ? vars.levMin : 1;
  const levMax = vars?.levMax !== undefined && vars.levMax >= levMin ? vars.levMax : 10;
  const roundQty = vars?.roundQty !== undefined && vars.roundQty > 0 ? vars.roundQty : 5;
  const sectorQtyText = vars?.sectorQty && vars.sectorQty > 0 ? `${vars.sectorQty} 张` : '不限量';
  const capMain = vars?.capMain && vars.capMain > 0 ? vars.capMain : 0;
  const capSector = vars?.capSector && vars.capSector > 0 ? vars.capSector : 0;
  const capRatio = vars?.capRatio && vars.capRatio > 0 ? vars.capRatio : 0;
  const shortCap = vars?.shortCap && vars.shortCap > 0 ? vars.shortCap : 0;
  const taxDayText = vars?.taxDayText || '未启用';
  const taxWeekText = vars?.taxWeekText || '未启用';
  const feeThreshold = vars?.feeThreshold && vars.feeThreshold > 0 ? vars.feeThreshold : 0;
  // 手续费写法（有门槛 / 无门槛两种）
  const feeNote = feeThreshold > 0 ? `交易额 × ${fee}%（交易额低于 ${feeThreshold} 资历时免收）` : `交易额 × ${fee}%`;
  const thresholdLine =
    feeThreshold > 0 ? `交易额低于 ${feeThreshold} 资历时不收手续费，达到后按 交易额 × ${fee}% 收取` : `当前没有手续费门槛，所有交易都按 交易额 × ${fee}% 收取`;
  // 敞口上限整句（关掉时不显示「不限量」这种病句，直接说当前不限制）
  const ratioNote = capRatio > 0 ? `，且不超过该股流通量的 ${capRatio}%` : '';
  const capTails = '撞到上限后只能减仓、不能加仓（已经超标的不会被强制卖出）。';
  const capLine =
    capMain > 0 && capSector > 0
      ? `**敞口上限**：资历证券单账户最多持有 ${capMain} 张，板块股单账户最多 ${capSector} 张${ratioNote}；${capTails}`
      : capMain > 0
        ? `**敞口上限**：资历证券单账户最多持有 ${capMain} 张${ratioNote}；板块股当前不限制；${capTails}`
        : capSector > 0
          ? `**敞口上限**：板块股单账户最多 ${capSector} 张${ratioNote}；资历证券当前不限制；${capTails}`
          : capRatio > 0
            ? `**敞口上限**：单账户持仓不超过该股流通量的 ${capRatio}%；${capTails}`
            : '**敞口上限**：当前不限制单账户持仓数量。';
  const capSummary =
    capMain > 0 || capSector > 0 || capRatio > 0
      ? `资历证券 ${capMain > 0 ? `${capMain} 张` : '不限'}、板块股 ${capSector > 0 ? `${capSector} 张` : '不限'}${capRatio > 0 ? `，且不超过流通量 ${capRatio}%` : ''}`
      : '当前不限制';
  const shortCapLine =
    shortCap > 0 ? `**做空敞口**：空头名义额（张数 × 现价）单账户最多 ${shortCap} 资历，与杠杆无关；开空时校验。` : '**做空敞口**：当前不限制空头名义额（按张数计入每轮额度）。';
  const quotaSectorText = vars?.sectorQty && vars.sectorQty > 0 ? `${vars.sectorQty} 张` : '';
  const quotaMainText = vars?.roundQty && vars.roundQty > 0 ? `${vars.roundQty} 张` : '';
  const quotaTail = '（建仓 + 结算共用一个额度），下一次价格变动后自动重置';
  const quotaLine =
    quotaMainText && quotaSectorText
      ? `**每轮额度**：资历证券 ${quotaMainText}，板块股各按自己的额度走，为 ${quotaSectorText}${quotaTail}。`
      : quotaMainText
        ? `**每轮额度**：资历证券 ${quotaMainText}${quotaTail}；板块股当前不限量。`
        : quotaSectorText
          ? `**每轮额度**：板块股 ${quotaSectorText}${quotaTail}；资历证券当前不限量。`
          : '**每轮额度**：当前不限制每次价格变动之间的交易张数。';
  const quotaSummary =
    quotaMainText && quotaSectorText
      ? `资历证券 ${quotaMainText}、板块股 ${quotaSectorText}`
      : quotaMainText
        ? `资历证券 ${quotaMainText}（板块股不限）`
        : quotaSectorText
          ? `板块股 ${quotaSectorText}（资历证券不限）`
          : '当前不限';
  // 做多例子：10.5 买 4 → 13 卖 4
  const exBase = 52;
  const exFee = (exBase * fee) / 100;
  const exNet = Math.round(exBase - exFee);
  const exProfit = exNet - 42;
  // 做空例子：现价 10 开空 3 张 5 倍 → 1 倍保证金 30 × 5 = 150，爆仓点 10 + 150/(3×5) = 20
  const shMargin = Math.max(1, Math.round(3 * 10)) * 5;
  const shLiq = 10 + (3 * 10) / (3 * 5); // 1 倍保证金 30 ÷ 15 = 2 → 爆仓点 12
  const shLiqPnl = (10 - shLiq) * 3 * 5;
  const shFeeOpen = (30 * fee) / 100;
  const shCost = Math.max(1, Math.round(shMargin + shFeeOpen));
  const shOutDown = Math.max(0, Math.round(shMargin + 7.5 - (28.5 * fee) / 100));
  const shOutUp = Math.max(0, Math.round(shMargin - 1.5 - (30.3 * fee) / 100));
  const example = 20 * mult;
  const profit = example - 20;
  const body = pg.body
    .replace(/\{moves\}/g, String(moves))
    .replace(/\{mult\}/g, String(mult))
    .replace(/\{example\}/g, String(example))
    .replace(/\{profit\}/g, String(profit))
    .replace(/\{fee\}/g, String(fee))
    .replace(/\{feeNote\}/g, feeNote)
    .replace(/\{thresholdLine\}/g, thresholdLine)
    .replace(/\{levMin\}/g, String(levMin))
    .replace(/\{levMax\}/g, String(levMax))
    .replace(/\{roundQty\}/g, String(roundQty))
    .replace(/\{sectorQty\}/g, sectorQtyText)
    .replace(/\{capLine\}/g, capLine)
    .replace(/\{quotaLine\}/g, quotaLine)
    .replace(/\{quotaSummary\}/g, quotaSummary)
    .replace(/\{capSummary\}/g, capSummary)
    .replace(/\{shortCapLine\}/g, shortCapLine)
    .replace(/\{exBase\}/g, String(exBase))
    .replace(/\{exFee\}/g, String(Math.round(exFee * 100) / 100))
    .replace(/\{exNet\}/g, String(exNet))
    .replace(/\{exProfit\}/g, String(exProfit))
    .replace(/\{shFeeOpen\}/g, String(Math.round(shFeeOpen * 100) / 100))
    .replace(/\{shCost\}/g, String(shCost))
    .replace(/\{shFeeDown\}/g, String(Math.round(((28.5 * fee) / 100) * 100) / 100))
    .replace(/\{shFeeUp\}/g, String(Math.round(((30.3 * fee) / 100) * 100) / 100))
    .replace(/\{shOutDown\}/g, String(shOutDown))
    .replace(/\{shOutUp\}/g, String(shOutUp))
    .replace(/\{shMargin\}/g, String(shMargin))
    .replace(/\{shLiq\}/g, String(shLiq))
    .replace(/\{shLiqPnl\}/g, String(shLiqPnl).replace('-', '−'))
    .replace(/\{taxDay\}/g, taxDayText)
    .replace(/\{taxWeek\}/g, taxWeekText);
  const embed = { title: pg.title, description: body.slice(0, 4000), color: 0x3fb950, footer: { text: `第 ${p + 1}/${total} 页 · /股票攻略` } };
  const components = [
    {
      type: 1,
      components: [
        { type: 2, style: 2, label: '上一页', custom_id: `stockguide:${p - 1}`, disabled: p <= 0 },
        { type: 2, style: 2, label: '下一页', custom_id: `stockguide:${p + 1}`, disabled: p >= total - 1 },
      ],
    },
  ];
  return { embeds: [embed], components };
}

async function loadGuideVars(env: Env, gid: string): Promise<StockGuideVars | undefined> {
  if (!gid) return undefined;
  const [bet, fee, feeThreshold, short, roundQty, exposure, tax] = await Promise.all([
    getBetConfig(env.DB, gid).catch(() => null),
    getFeePercent(env.DB, gid).catch(() => null),
    getFeeThreshold(env.DB, gid).catch(() => null),
    getShortConfig(env.DB, gid).catch(() => null),
    getMainRoundQtyLimit(env.DB, gid).catch(() => null),
    getExposureConfig(env.DB, gid).catch(() => null),
    getTaxConfig(env.DB, gid).catch(() => null),
  ]);
  return {
    moves: bet?.settle_moves,
    mult: bet?.payout_multiplier,
    fee: fee ?? undefined,
    feeThreshold: feeThreshold ?? 0,
    levMin: short?.lev_min,
    levMax: short?.lev_max,
    roundQty: roundQty ?? undefined,
    sectorQty: exposure?.sector_round_qty,
    capMain: exposure?.main,
    capSector: exposure?.sector,
    capRatio: exposure?.ratio,
    shortCap: exposure?.short_cap,
    taxDayText: tax ? taxTiersText(tax.day) : undefined,
    taxWeekText: tax ? taxTiersText(tax.week) : undefined,
  };
}

async function handleStockGuideButton(env: Env, interaction: any): Promise<Response> {
  const cid = String(interaction.data?.custom_id || '');
  const gid = interaction.guild_id || env.GUILD_ID || '';
  const m = /^stockguide:(-?\d+)$/.exec(cid);
  const page = m ? parseInt(m[1], 10) : 0;
  const vars = await loadGuideVars(env, gid);
  const data = stockGuideData(page, vars);
  return jsonResp({ type: 7, data: { content: '', embeds: data.embeds, components: data.components } });
}

// ---------- 股票观望（查看做空者 / 下注） ----------
const STOCK_WATCH_PAGE_SIZE = 5;
async function stockWatchData(env: Env, gid: string, page: number): Promise<{ embeds: any[]; components: any[] }> {
  const sellers = await listShortSellers(env, gid);
  const cfg = await getBetConfig(env.DB, gid);
  const total = sellers.length;
  const totalPages = Math.max(1, Math.ceil(total / STOCK_WATCH_PAGE_SIZE));
  let p = Number.isInteger(page) ? page : 0;
  if (p < 0) p = 0;
  if (p > totalPages - 1) p = totalPages - 1;
  const slice = sellers.slice(p * STOCK_WATCH_PAGE_SIZE, p * STOCK_WATCH_PAGE_SIZE + STOCK_WATCH_PAGE_SIZE);
  const blocks = slice.map((s, idx) => {
    const n = p * STOCK_WATCH_PAGE_SIZE + idx + 1;
    return `${n}，<@${s.user_id}> 股票类型：${s.symbol_name}  保证金：${s.margin}  爆仓点：${s.liquidation_price}\n\`下次结算盈亏时间：${cfg.settle_moves}次价格波动后 已下注人数：${s.bettors}\``;
  });
  const desc = blocks.length ? blocks.join('\n\n') : '当前没有人做空。';
  const embed = { title: '目前做空者', description: desc.slice(0, 4000), color: 0xed4245, footer: { text: `第 ${p + 1}/${totalPages} 页 · 共 ${total} 条做空持仓 · 赔率 ${cfg.payout_multiplier} 倍 · 下注范围 ${cfg.bet_min}-${cfg.bet_max}` } };
  const components = [
    {
      type: 1,
      components: [
        { type: 2, style: 2, label: '上一页', custom_id: `stockwatch:${p - 1}`, disabled: p <= 0 },
        { type: 2, style: 2, label: '下一页', custom_id: `stockwatch:${p + 1}`, disabled: p >= totalPages - 1 },
      ],
    },
  ];
  return { embeds: [embed], components };
}

async function handleStockWatchButton(env: Env, interaction: any): Promise<Response> {
  const cid = String(interaction.data?.custom_id || '');
  const gid = interaction.guild_id || env.GUILD_ID || '';
  const m = /^stockwatch:(-?\d+)$/.exec(cid);
  const page = m ? parseInt(m[1], 10) : 0;
  if (!gid) return jsonResp(ephemeral('无法获取服务器信息'));
  const data = await stockWatchData(env, gid, page);
  return jsonResp({ type: 7, data: { content: '', embeds: data.embeds, components: data.components } });
}

// ---------- 入口 ----------
// ---------- 股票交易：defer 之后的后台执行 ----------
async function runStockOpen(
  env: Env,
  interaction: any,
  gid: string,
  userId: string,
  opts: any[],
): Promise<void> {
  const target = await resolveStockTarget(env.DB, gid, opts.find((o) => o.name === '股票类型')?.value);
  if (!target) return editOriginal(env, interaction, { content: '股票类型不存在，可先用 /股票信息 查看当前可交易的股票类型' });
  if (!target.enabled) return editOriginal(env, interaction, { content: `「${target.name}」已停用，暂不可交易` });
  const direction = String(opts.find((o) => o.name === '方向')?.value ?? '做多');
  const rawQty = String(opts.find((o) => o.name === '数量')?.value ?? '').trim();
  const rawLev = opts.find((o) => o.name === '杠杆倍率')?.value;
  const lev = rawLev === undefined || rawLev === null ? undefined : Number(rawLev);

  // 数量支持 all：按余额自动算能买 / 能开多少
  const isAll = /^all$/i.test(rawQty);
  let qty = 0;
  let allNote = '';
  if (isAll) {
    if (direction === '做空') {
      const levForAll = lev === undefined ? (await getShortConfig(env.DB, gid)).lev_min : lev;
      const m = await maxAffordableShort(env, gid, userId, levForAll, target.symbol);
      if (m.qty < 1) {
        return editOriginal(env, interaction, {
          content: `余额 ${m.balance} 资历，不够开 1 证券空头（现价 ${m.price}，${m.leverage} 倍杠杆）`,
        });
      }
      qty = m.qty;
      allNote = `已按全部余额开空 ${qty} 证券`;
    } else {
      const m = await maxAffordableBuy(env, gid, userId, target.symbol);
      if (m.qty < 1) {
        return editOriginal(env, interaction, {
          content: `余额 ${m.balance} 资历，不够买入（现价 ${m.price}，至少要 ${m.minQty} 证券才够 1 资历交易额）`,
        });
      }
      qty = m.qty;
      allNote = `已按全部余额买入 ${qty} 证券`;
    }
  } else {
    if (!/^\d+$/.test(rawQty) || Number(rawQty) < 1) {
      return editOriginal(env, interaction, { content: '数量须为正整数，或填 all 表示全部' });
    }
    qty = Number(rawQty);
    if (qty > 1000000) return editOriginal(env, interaction, { content: '数量过大' });
  }

  // Discord 在 3 秒未收到响应时会重发同一 interaction，资金操作必须只执行一次
  if (!(await claimInteraction(env, interaction.id, '股票建仓'))) {
    return editOriginal(env, interaction, { content: DUPLICATE_MSG });
  }

  if (direction === '做空') {
    const levFinal = lev === undefined ? (await getShortConfig(env.DB, gid)).lev_min : lev;
    const r = await openShort(env, gid, userId, qty, levFinal, target.symbol);
    if (!r.ok) {
      await releaseInteraction(env, interaction.id);
      return editOriginal(env, interaction, { content: r.message });
    }
    const feeLine =
      r.fee && r.fee > 0
        ? `保证金 ${fmtNum(r.margin)} 资历 · 手续费 ${fmtNum(r.fee)}`
        : `保证金 ${fmtNum(r.margin)} 资历`;
    const lines = [
      `做空成功：开空 ${r.quantity} ${r.stockName}（${r.leverage} 倍杠杆）`,
      feeLine,
      allNote,
      `\`当前余额：${r.balance} 资历 · 空头持仓：${r.shortQuantity} 证券\``,
    ]
      .filter(Boolean)
      .join('\n');
    return editOriginal(env, interaction, {
      embeds: [{ title: '做空结果', description: lines.slice(0, 4000), color: 0xed4245 }],
    });
  }

  const r = await buySecurities(env, gid, userId, qty, target.symbol);
  if (!r.ok) {
    await releaseInteraction(env, interaction.id);
    return editOriginal(env, interaction, { content: r.message });
  }
  const lines = [
    `建仓成功：买入 ${r.quantity} ${r.stockName}`,
    `花费 ${r.amount} 资历`,
    '（买入不收手续费）',
    allNote,
    `\`当前余额：${r.balance} 资历 · 持有：${r.holdings} 证券\``,
  ]
    .filter(Boolean)
    .join('\n');
  return editOriginal(env, interaction, {
    embeds: [{ title: '建仓结果', description: lines.slice(0, 4000), color: 0xed4245 }],
  });
}

async function runStockSettle(
  env: Env,
  interaction: any,
  gid: string,
  userId: string,
  opts: any[],
): Promise<void> {
  const target = await resolveStockTarget(env.DB, gid, opts.find((o) => o.name === '股票类型')?.value);
  if (!target) return editOriginal(env, interaction, { content: '股票类型不存在，可先用 /股票信息 查看当前可交易的股票类型' });
  const direction = String(opts.find((o) => o.name === '方向')?.value ?? '做多');
  const rawQty = String(opts.find((o) => o.name === '数量')?.value ?? '').trim();

  // 数量支持 all：做多卖光持仓、做空平光空头
  const isAll = /^all$/i.test(rawQty);
  let qty = 0;
  let allNote = '';
  if (isAll) {
    qty =
      direction === '做空'
        ? await maxCloseQuantity(env, gid, userId, target.symbol)
        : await maxSellQuantity(env, gid, userId, target.symbol);
    if (qty < 1) {
      return editOriginal(env, interaction, {
        content: direction === '做空' ? `你当前没有 ${target.name} 的空头持仓` : `你当前没有 ${target.name} 的持仓`,
      });
    }
    allNote = direction === '做空' ? `已全部平仓 ${qty} 证券` : `已全部卖出 ${qty} 证券`;
  } else {
    if (!/^\d+$/.test(rawQty) || Number(rawQty) < 1) {
      return editOriginal(env, interaction, { content: '数量须为正整数，或填 all 表示全部' });
    }
    qty = Number(rawQty);
    if (qty > 1000000) return editOriginal(env, interaction, { content: '数量过大' });
  }

  if (!(await claimInteraction(env, interaction.id, '股票结算'))) {
    return editOriginal(env, interaction, { content: DUPLICATE_MSG });
  }

  if (direction === '做空') {
    const r = await closeShort(env, gid, userId, qty, target.symbol);
    if (!r.ok) {
      await releaseInteraction(env, interaction.id);
      return editOriginal(env, interaction, { content: r.message });
    }
    if ((r.shortQuantity ?? 0) === 0) {
      await settleBetsOnSelfClose(env, gid, userId, Number(r.pnl ?? 0), target.symbol).catch(() => null);
    }
    const pnl = Number(r.pnl ?? 0);
    const pnlText = `${pnl >= 0 ? '+' : ''}${fmtNum(pnl)}`;
    // 盈亏按「价差 × 数量 × 杠杆」展示算式，而不是只给一个最终数字
    const openP = Number(r.openPrice ?? 0);
    const closeP = Number(r.price ?? 0);
    const levUsed = Number(r.leverage ?? 1);
    const pnlFormula = `（${fmtNum(openP)} − ${fmtNum(closeP)}）× ${r.quantity} 张 × ${fmtNum(levUsed)} 倍`;
    const feeText = `手续费 ${fmtNum(r.fee ?? 0)}（${r.feeRate ?? 0}%）`;
    const taxText = r.tax && r.tax > 0 ? ` · 盈利税 ${fmtNum(r.tax)}（${r.taxRate}%）` : '';
    const lines = [
      `结算成功：平掉 ${r.stockName} 空头 ${r.quantity} 证券`,
      `盈亏 ${pnlFormula} = ${pnlText} 资历 · ${feeText}${taxText} · 退还 ${r.refund} 资历`,
      r.liquidated ? '（浮亏已达保证金，按爆仓处理，退还 0）' : '',
      allNote,
      `\`当前余额：${r.balance} 资历 · 空头持仓：${r.shortQuantity} 证券\``,
    ]
      .filter(Boolean)
      .join('\n');
    return editOriginal(env, interaction, {
      embeds: [{ title: '结算结果', description: lines.slice(0, 4000), color: 0xed4245 }],
    });
  }

  const r = await sellSecurities(env, gid, userId, qty, target.symbol);
  if (!r.ok) {
    await releaseInteraction(env, interaction.id);
    return editOriginal(env, interaction, { content: r.message });
  }
  const lines = [
    `结算成功：卖出 ${r.quantity} ${r.stockName}`,
    `交易额 ${fmtNum(r.base)} 资历 - 手续费 ${fmtNum(r.fee)}（${r.feePercent}%）` +
      (r.tax && r.tax > 0 ? ` - 盈利税 ${fmtNum(r.tax)}（${r.taxRate}%）` : '') +
      ` = 实际到账 ${r.amount} 资历（取整）`,
    allNote,
    `\`当前余额：${r.balance} 资历 · 持有：${r.holdings} 证券\``,
  ]
    .filter(Boolean)
    .join('\n');
  return editOriginal(env, interaction, {
    embeds: [{ title: '结算结果', description: lines.slice(0, 4000), color: 0xed4245 }],
  });
}

const CMDHELP_PAGE_SIZE = 4;
const CMDHELP_THEME_COLOR = 0xd0c782;

/** 指令目录：每页 4 个指令；第一行上一页/下一页，下面每个指令一个按钮（共最多 5 行组件） */
function buildCommandHelpDirectory(page: number): { embeds: any[]; components: any[] } {
  const total = COMMAND_HELP.length;
  const totalPages = Math.max(1, Math.ceil(total / CMDHELP_PAGE_SIZE));
  let p = Number.isInteger(page) ? page : 0;
  if (p < 0) p = 0;
  if (p > totalPages - 1) p = totalPages - 1;
  const start = p * CMDHELP_PAGE_SIZE;
  const items = COMMAND_HELP.slice(start, start + CMDHELP_PAGE_SIZE);
  const lines = items.map((it, idx) => `${start + idx + 1}，/${it.name}`);
  const embeds = [{ title: '指令目录', description: lines.join('\n').slice(0, 4000), color: CMDHELP_THEME_COLOR, footer: { text: `第 ${p + 1}/${totalPages} 页 · 我恨embed` } }];
  const components: any[] = [];
  components.push({
    type: 1,
    components: [
      { type: 2, style: 2, label: '上一页', custom_id: `cmdhelp_page:${p - 1}`, disabled: p <= 0 },
      { type: 2, style: 2, label: '下一页', custom_id: `cmdhelp_page:${p + 1}`, disabled: p >= totalPages - 1 },
    ],
  });
  items.forEach((it, idx) => {
    const globalIdx = start + idx;
    components.push({ type: 1, components: [{ type: 2, style: 2, label: `/${it.name}`, custom_id: `cmdhelp_cmd:${globalIdx}:${p}` }] });
  });
  return { embeds, components };
}

/** 单个指令说明：标题 = 指令名，正文 = 用途 + 示例格式，按钮 = 返回目录 / 关闭 */
function buildCommandHelpDetail(index: number, fromPage: number): { embeds: any[]; components: any[] } | null {
  if (!Number.isInteger(index) || index < 0 || index >= COMMAND_HELP.length) return null;
  const it = COMMAND_HELP[index];
  const desc = `${it.purpose}\n\n**示例格式：**\n${it.examples.join('\n')}`;
  const embeds = [{ title: `/${it.name}`, description: desc.slice(0, 4000), color: CMDHELP_THEME_COLOR }];
  const page = Number.isInteger(fromPage) && fromPage >= 0 ? fromPage : 0;
  const components = [{ type: 1, components: [
    { type: 2, style: 2, label: '返回目录', custom_id: `cmdhelp_back:${page}` },
    { type: 2, style: 2, label: '关闭', custom_id: 'cmdhelp_close' },
  ] }];
  return { embeds, components };
}

/** 指令目录按钮：翻页 / 查看指令说明 / 返回目录 / 关闭（都在原消息内替换） */
async function handleCommandHelpButton(env: Env, interaction: any): Promise<Response> {
  const cid = String(interaction.data?.custom_id || '');
  if (cid === 'cmdhelp_close') {
    return jsonResp({ type: 7, data: { content: '已关闭', embeds: [], components: [], allowed_mentions: { parse: [] } } });
  }
  let m = /^cmdhelp_page:(-?\d+)$/.exec(cid);
  if (m) {
    const msg = buildCommandHelpDirectory(parseInt(m[1], 10));
    return jsonResp({ type: 7, data: { embeds: msg.embeds, components: msg.components, allowed_mentions: { parse: [] } } });
  }
  m = /^cmdhelp_back:(-?\d+)$/.exec(cid);
  if (m) {
    const msg = buildCommandHelpDirectory(parseInt(m[1], 10));
    return jsonResp({ type: 7, data: { embeds: msg.embeds, components: msg.components, allowed_mentions: { parse: [] } } });
  }
  m = /^cmdhelp_cmd:(\d+):(-?\d+)$/.exec(cid);
  if (m) {
    const msg = buildCommandHelpDetail(parseInt(m[1], 10), parseInt(m[2], 10));
    if (!msg) return jsonResp(ephemeral('该指令说明不存在'));
    return jsonResp({ type: 7, data: { embeds: msg.embeds, components: msg.components, allowed_mentions: { parse: [] } } });
  }
  return jsonResp(ephemeral('未知操作'));
}

/** /农民之友 翻页按钮：在原消息内替换为对应页 */
async function handleFarmerFriendButton(env: Env, interaction: any, ctx: ExecutionContext): Promise<Response> {
  const gid = interaction.guild_id || env.GUILD_ID || '';
  const page = parseFarmerFriendPage(String(interaction.data?.custom_id || ''));
  if (page === null || !gid) return jsonResp(ephemeral('未知操作'));
  return deferComponentTask(env, interaction, ctx, 'farmerfriend/page', async () => {
    const msg = await buildFarmerFriendPage(env, gid, page);
    return { embeds: msg.embeds, components: msg.components };
  }, '农民之友加载失败，请稍后重试');
}


/** 植物操作（已 defer）：后台执行实际逻辑，完成后编辑原消息 / 发私有提示；避免 3 秒 ACK 超时 */
async function runFarmAction(env: Env, interaction: any, gid: string, userId: string, slot: number, action: string): Promise<void> {
  try {
    const player = await getFarmPlayer(env.DB, gid, userId);
    if (!player) {
      await postFollowupMessage(env, interaction, { content: '请先使用 /我的农场 认领土地', flags: 64 });
      return;
    }
    const land = getFarmLand(player.land) || FARM_LANDS[0];
    const now = Date.now();
    const offlineActive = Number(player.offline_mode) === 1 && Number(player.offline_started_at) > 0;

    // 先把到点的天气切换处理掉，再对当前地块执行操作
    const weatherInfo = await ensureFarmWeather(env, gid, now).catch(() => null);
    // 结算干涸扣产/枯死并检测巨大化（四格可能在本次操作前刚好满足条件）
    await processFarmGiantCandidates(env, gid, userId, land, now, undefined, undefined, offlineActive).catch(() => null);
    const prePlot = await getFarmPlot(env.DB, gid, userId, slot).catch(() => null);
    if (prePlot && String(prePlot.stolen_by || '').trim()) {
      await postFollowupMessage(env, interaction, { content: '植物已经被偷走了，请返回农场点击该地块清理后重新种植', flags: 64 });
      const v = await buildFarmView(env, gid, userId, land, { skipProcess: true, skipDailyGrant: true, weatherInfo, player, nowMs: now });
      await editOriginal(env, interaction, { content: '', embeds: v.embeds, components: v.components });
      return;
    }
    if (prePlot && Number(prePlot.weather_destroyed) === 1) {
      await postFollowupMessage(env, interaction, { content: '植物已被暴雨摧毁，请返回农场点击该地块清理后重新种植', flags: 64 });
      const v = await buildFarmView(env, gid, userId, land, { skipProcess: true, skipDailyGrant: true, weatherInfo, player, nowMs: now });
      await editOriginal(env, interaction, { content: '', embeds: v.embeds, components: v.components });
      return;
    }
    if (prePlot && Number(prePlot.dry_withered) === 1) {
      await postFollowupMessage(env, interaction, { content: '植物因持续干涸而枯死，请返回农场点击该地块清理后重新种植', flags: 64 });
      const v = await buildFarmView(env, gid, userId, land, { skipProcess: true, skipDailyGrant: true, weatherInfo, player, nowMs: now });
      await editOriginal(env, interaction, { content: '', embeds: v.embeds, components: v.components });
      return;
    }

    const showStatusOrFarm = async (preferStatus: boolean): Promise<void> => {
      if (preferStatus) {
        const pv = await buildFarmPlantView(env, gid, userId, slot, land, { skipRefresh: true, skipDailyGrant: true, player, nowMs: now });
        if (pv) { await editOriginal(env, interaction, { content: '', embeds: pv.embeds, components: pv.components }); return; }
      }
      const v = await buildFarmView(env, gid, userId, land, { skipProcess: true, skipDailyGrant: true, weatherInfo, player, nowMs: now });
      await editOriginal(env, interaction, { content: '', embeds: v.embeds, components: v.components });
    };

    if (action === 'place_mine') {
      const res = await placePotatoMine(env, gid, userId, slot);
      await showStatusOrFarm(true);
      await postFollowupMessage(env, interaction, { content: res.message, flags: 64 });
      return;
    }

    if (action === 'harvest') {
      const res = await harvestFarmPlot(env, gid, userId, slot, { skipProcess: true });
      await showStatusOrFarm(false);
      if (!res.ok) {
        await postFollowupMessage(env, interaction, { content: res.error || '采收失败', flags: 64 });
        return;
      }
      const fe = getFarmFruitEmoji(res.crop);
      const fruitText = `${fe ? fe + ' ' : ''}${res.crop?.name || '作物'} ×${res.amount}`;
      if (res.giant && res.gigantamax) {
        const cleared = (res.clearedSlots || []).map((s) => `${s + 1}号地`).join('、');
        const statue = res.gigantamaxStatue ? `；额外获得「${res.gigantamaxStatue.name}」×1（已进入极巨化雕像仓库，当前持有×${res.gigantamaxStatue.quantity}）` : '';
        await postFollowupMessage(env, interaction, { content: `已采收极巨化作物：${fruitText}${statue}。收成与雕像均已入仓；${cleared || '九格'}已同时恢复为空地，可重新种植。`, flags: 64 });
      } else if (res.giant && res.gold) {
        const cleared = (res.clearedSlots || []).map((s) => `${s + 1}号地`).join('、');
        const statue = res.goldStatue ? `；额外获得「${res.goldStatue.name}」×1（已进入雕像仓库，当前持有×${res.goldStatue.quantity}）` : '';
        await postFollowupMessage(env, interaction, { content: `已采收金巨大化作物：${fruitText}${statue}。两份收成均已入仓；${cleared || '四格'}已同时恢复为空地。可在 /我的农场 的「展品配置」选择展示。`, flags: 64 });
      } else if (res.giant) {
        const cleared = (res.clearedSlots || []).map((s) => `${s + 1}号地`).join('、');
        await postFollowupMessage(env, interaction, { content: `已采收巨大化作物：${fruitText}（触发巨大化的那一格最终产量 ×${FARM_GIANT_MULTIPLIER}，已放入你的农场仓库）。${cleared || '四格'}已同时恢复为空地，可重新种植。`, flags: 64 });
      } else {
        await postFollowupMessage(env, interaction, { content: `已采收：${fruitText}（已放入你的农场仓库）。这块土地已恢复为空地，可重新种植。`, flags: 64 });
      }
      return;
    }

    let res: { ok: boolean; message: string };
    if (action === 'uproot') res = await uprootFarmPlot(env, gid, userId, slot);
    else if (action === 'weed') res = await weedFarmPlot(env, gid, userId, slot);
    else if (action === 'water') res = await waterFarmPlot(env, gid, userId, slot);
    else res = await compostFarmPlot(env, gid, userId, slot);

    const isStatusAction = action === 'weed' || action === 'water';
    await showStatusOrFarm(isStatusAction);
    if (!res.ok) {
      await postFollowupMessage(env, interaction, { content: res.message || '操作失败', flags: 64 });
    } else if (!isStatusAction) {
      await postFollowupMessage(env, interaction, { content: res.message, flags: 64 });
    }
  } catch (e) {
    console.error('[farm] action error', action, e);
    await editOriginal(env, interaction, { content: '操作失败，请稍后重试', embeds: [], components: [] });
    await postFollowupMessage(env, interaction, { content: '操作失败，请稍后重试', flags: 64 }).catch(() => null);
  }
}

/** 使用肥料（已 defer）：扣背包 1 个肥料并应用效果，然后刷新植物详情 / 私有提示 */
async function runFarmFertilize(env: Env, interaction: any, gid: string, userId: string, slot: number, itemId: number): Promise<void> {
  try {
    const player = await getFarmPlayer(env.DB, gid, userId);
    if (!player) {
      await postFollowupMessage(env, interaction, { content: '请先使用 /我的农场 认领土地', flags: 64 });
      return;
    }
    const land = getFarmLand(player.land) || FARM_LANDS[0];
    const res = await useFarmFertilizer(env, gid, userId, slot, itemId);
    const now = Date.now();
    const pv = await buildFarmPlantView(env, gid, userId, slot, land, { skipRefresh: true, skipDailyGrant: true, player, nowMs: now });
    if (pv) await editOriginal(env, interaction, { content: '', embeds: pv.embeds, components: pv.components });
    else {
      const v = await buildFarmView(env, gid, userId, land, { skipProcess: true, skipDailyGrant: true, player, nowMs: now });
      await editOriginal(env, interaction, { content: '', embeds: v.embeds, components: v.components });
    }
    await postFollowupMessage(env, interaction, { content: res.message, flags: 64 });
  } catch (e) {
    console.error('[farm] fertilize error', e);
    await editOriginal(env, interaction, { content: '使用肥料失败，请稍后重试', embeds: [], components: [] });
    await postFollowupMessage(env, interaction, { content: '使用肥料失败，请稍后重试', flags: 64 }).catch(() => null);
  }
}


/** 刷新农场（已 defer）：后台构建总览后编辑原消息 */
async function runFarmRefresh(env: Env, interaction: any, gid: string, userId: string): Promise<void> {
  try {
    const player = await getFarmPlayer(env.DB, gid, userId).catch(() => null);
    if (!player) {
      await postFollowupMessage(env, interaction, { content: '请先使用 /我的农场 认领土地', flags: 64 });
      return;
    }
    const land = getFarmLand(player.land) || FARM_LANDS[0];
    const [v, notices] = await Promise.all([
      buildFarmView(env, gid, userId, land, { player }),
      consumeFarmVisitNotices(env, gid, userId).catch(() => ''),
    ]);
    await editOriginal(env, interaction, { content: notices || '', embeds: v.embeds, components: v.components });
  } catch (e) {
    console.error('[farm] refresh error', e);
    await editOriginal(env, interaction, { content: '农场加载失败，请稍后重试', embeds: [], components: [] });
    await postFollowupMessage(env, interaction, { content: '农场加载失败，请稍后重试', flags: 64 }).catch(() => null);
  }
}

/** 金水壶 / 金手套：一键照料（已 defer），完成后刷新农场并用私有消息报告处理数量 */
async function runFarmGoldenBatchCare(env: Env, interaction: any, gid: string, userId: string, action: 'water' | 'weed'): Promise<void> {
  try {
    const player = await getFarmPlayer(env.DB, gid, userId).catch(() => null);
    if (!player) {
      await postFollowupMessage(env, interaction, { content: '请先使用 /我的农场 认领土地', flags: 64 });
      return;
    }
    const land = getFarmLand(player.land) || FARM_LANDS[0];
    const res = action === 'water'
      ? await waterAllFarmPlots(env, gid, userId)
      : await weedAllFarmPlots(env, gid, userId);
    const v = await buildFarmView(env, gid, userId, land, { skipProcess: true, skipDailyGrant: true, player });
    await editOriginal(env, interaction, { content: '', embeds: v.embeds, components: v.components });
    await postFollowupMessage(env, interaction, { content: res.message, flags: 64 });
  } catch (e) {
    console.error('[farm] golden batch care error', action, e);
    await editOriginal(env, interaction, { content: '一键照料失败，请稍后重试', embeds: [], components: [] });
    await postFollowupMessage(env, interaction, { content: '一键照料失败，请稍后重试', flags: 64 }).catch(() => null);
  }
}

/** 金铲子：已 defer，一键清理被偷光/暴雨摧毁/干涸枯死的地块，完成后刷新农场并报告结果 */
async function runFarmShovelClear(env: Env, interaction: any, gid: string, userId: string): Promise<void> {
  try {
    const player = await getFarmPlayer(env.DB, gid, userId).catch(() => null);
    if (!player) {
      await editOriginal(env, interaction, { content: '请先使用 /我的农场 认领土地', embeds: [], components: [] });
      return;
    }
    const land = getFarmLand(player.land) || FARM_LANDS[0];
    const res = await clearAllDamagedFarmPlots(env, gid, userId);
    const v = await buildFarmView(env, gid, userId, land, { skipProcess: true, skipDailyGrant: true, player });
    await editOriginal(env, interaction, { content: res.message, embeds: v.embeds, components: v.components });
  } catch (e) {
    console.error('[farm] golden shovel clear error', e);
    await editOriginal(env, interaction, { content: '一键清理失败，请稍后重试', embeds: [], components: [] });
  }
}

/** 小推车 / 屎盆子 / 种子袋：一键批量操作（已 defer），完成后刷新农场并反馈结果。targetId 为肥料商品 ID 或作物 ID。 */
async function runFarmSupplyBatch(env: Env, interaction: any, gid: string, userId: string, kind: 'mower' | 'basin' | 'seedbag', targetId = 0): Promise<void> {
  try {
    const player = await getFarmPlayer(env.DB, gid, userId).catch(() => null);
    if (!player) {
      await postFollowupMessage(env, interaction, { content: '请先使用 /我的农场 认领土地', flags: 64 });
      return;
    }
    const land = getFarmLand(player.land) || FARM_LANDS[0];
    const res = kind === 'mower'
      ? await harvestAllFruitingFarmPlots(env, gid, userId)
      : kind === 'basin'
        ? await fertilizeAllFarmPlots(env, gid, userId, targetId)
        : await plantAllEmptyFarmPlots(env, gid, userId, targetId);
    const v = await buildFarmView(env, gid, userId, land, { skipProcess: kind !== 'seedbag', skipDailyGrant: true, player });
    await editOriginal(env, interaction, { content: res.message, embeds: v.embeds, components: v.components });
  } catch (e) {
    console.error('[farm] supply batch error', kind, e);
    await editOriginal(env, interaction, { content: '一键操作失败，请稍后重试', embeds: [], components: [] }).catch(() => null);
    await postFollowupMessage(env, interaction, { content: '一键操作失败，请稍后重试', flags: 64 }).catch(() => null);
  }
}

/** 屎盆子 / 种子袋：打开选择肥料或种子的界面（已 defer）。 */
async function runFarmSupplyMenu(env: Env, interaction: any, gid: string, userId: string, kind: 'basin' | 'seedbag'): Promise<void> {
  try {
    const player = await getFarmPlayer(env.DB, gid, userId).catch(() => null);
    if (!player) {
      await postFollowupMessage(env, interaction, { content: '请先使用 /我的农场 认领土地', flags: 64 });
      return;
    }
    const v = kind === 'basin'
      ? await buildFarmBasinMenu(env, gid, userId)
      : await buildFarmSeedBagMenu(env, gid, userId);
    await editOriginal(env, interaction, { content: '', embeds: v.embeds, components: v.components });
  } catch (e) {
    console.error('[farm] supply menu error', kind, e);
    await editOriginal(env, interaction, { content: '一键操作选择界面加载失败，请稍后重试', embeds: [], components: [] }).catch(() => null);
    await postFollowupMessage(env, interaction, { content: '一键操作选择界面加载失败，请稍后重试', flags: 64 }).catch(() => null);
  }
}

/** 钻石锄头：打开一键沤肥二次确认界面（已 defer；此时不修改任何地块）。 */
async function runDiamondCompostConfirm(env: Env, interaction: any, gid: string, userId: string): Promise<void> {
  try {
    const v = await buildDiamondCompostConfirmView(env, gid, userId);
    await editOriginal(env, interaction, { content: '', embeds: v.embeds, components: v.components });
  } catch (e) {
    console.error('[farm] diamond compost confirm view error', e);
    await editOriginal(env, interaction, { content: '一键沤肥确认界面加载失败，请稍后重试', embeds: [], components: [] }).catch(() => null);
    await postFollowupMessage(env, interaction, { content: '一键沤肥确认界面加载失败，请稍后重试', flags: 64 }).catch(() => null);
  }
}

/** 钻石锄头：用户点击确认后才执行一键沤肥，随后刷新农场并反馈结果。 */
async function runDiamondCompostExecute(env: Env, interaction: any, gid: string, userId: string): Promise<void> {
  try {
    const player = await getFarmPlayer(env.DB, gid, userId).catch(() => null);
    if (!player?.land) {
      await postFollowupMessage(env, interaction, { content: '请先使用 /我的农场 认领土地', flags: 64 });
      return;
    }
    const res = await compostAllEligibleFarmPlots(env, gid, userId);
    const land = getFarmLand(player.land) || FARM_LANDS[0];
    const v = await buildFarmView(env, gid, userId, land, { skipProcess: true, skipDailyGrant: true, player });
    await editOriginal(env, interaction, { content: res.message, embeds: v.embeds, components: v.components });
    if (!res.ok) await postFollowupMessage(env, interaction, { content: res.message, flags: 64 });
  } catch (e) {
    console.error('[farm] diamond compost execute error', e);
    await editOriginal(env, interaction, { content: '一键沤肥失败，请稍后重试', embeds: [], components: [] }).catch(() => null);
    await postFollowupMessage(env, interaction, { content: '一键沤肥失败，请稍后重试', flags: 64 }).catch(() => null);
  }
}

/** 打开肥料选择界面（已 defer） */
async function runFarmFertMenu(env: Env, interaction: any, gid: string, userId: string, slot: number): Promise<void> {
  try {
    const player = await getFarmPlayer(env.DB, gid, userId).catch(() => null);
    if (!player) {
      await postFollowupMessage(env, interaction, { content: '请先使用 /我的农场 认领土地', flags: 64 });
      return;
    }
    const land = getFarmLand(player.land) || FARM_LANDS[0];
    const v = await buildFarmFertilizerMenu(env, gid, userId, slot, land);
    if (!v) {
      await postFollowupMessage(env, interaction, { content: '这块地没有作物，或植物已枯死 / 被暴雨摧毁 / 已巨大化', flags: 64 });
      return;
    }
    await editOriginal(env, interaction, { content: '', embeds: v.embeds, components: v.components });
  } catch (e) {
    console.error('[farm] fert menu error', e);
    await editOriginal(env, interaction, { content: '使用肥料界面加载失败，请稍后重试', embeds: [], components: [] });
    await postFollowupMessage(env, interaction, { content: '使用肥料界面加载失败，请稍后重试', flags: 64 }).catch(() => null);
  }
}

/** 播种（已 defer）：扣种子并占用地块，然后刷新农场总览 */
async function runFarmPlant(env: Env, interaction: any, gid: string, userId: string, slot: number, cropId: number): Promise<void> {
  try {
    const player = await getFarmPlayer(env.DB, gid, userId).catch(() => null);
    if (!player) {
      await postFollowupMessage(env, interaction, { content: '请先使用 /我的农场 认领土地', flags: 64 });
      return;
    }
    const crop = await getFarmCrop(env.DB, gid, cropId).catch(() => null);
    if (!crop || Number(crop.enabled) !== 1) {
      await postFollowupMessage(env, interaction, { content: '作物不存在或已停用', flags: 64 });
      return;
    }
    const planted = await plantFarmCropWithSeed(env, gid, userId, slot, crop.id).catch(() => ({ ok: false, error: '种植失败，请稍后重试' }));
    if (!planted.ok) {
      await postFollowupMessage(env, interaction, { content: planted.error || '种植失败', flags: 64 });
      return;
    }
    const land = getFarmLand(player.land) || FARM_LANDS[0];
    const v = await buildFarmView(env, gid, userId, land, { skipDailyGrant: true, player });
    await editOriginal(env, interaction, { content: '', embeds: v.embeds, components: v.components });
  } catch (e) {
    console.error('[farm] plant error', e);
    await editOriginal(env, interaction, { content: '种植失败，请稍后重试', embeds: [], components: [] });
    await postFollowupMessage(env, interaction, { content: '种植失败，请稍后重试', flags: 64 }).catch(() => null);
  }
}

/** 点地块（已 defer）：空 → 选作物；有作物 → 植物详情；枯死/摧毁 → 清空后选作物 */
async function runFarmPlotClick(env: Env, interaction: any, gid: string, userId: string, slot: number): Promise<void> {
  try {
    const player = await getFarmPlayer(env.DB, gid, userId).catch(() => null);
    if (!player) {
      await postFollowupMessage(env, interaction, { content: '请先使用 /我的农场 认领土地', flags: 64 });
      return;
    }
    const land = getFarmLand(player.land) || FARM_LANDS[0];
    const now = Date.now();
    // 统一只做一次：天气切换 + 干涸/枯死结算 + 巨大化检测
    await ensureFarmWeather(env, gid).catch(() => null);
    await processFarmGiantCandidates(env, gid, userId, land, now).catch(() => null);
    let plot = await getFarmPlot(env.DB, gid, userId, slot).catch(() => null);
    if (plot && (Number(plot.weather_destroyed) === 1 || Number(plot.dry_withered) === 1)) {
      // 被暴雨摧毁 / 因持续干涸枯死：变空土地，保留翻地沤肥 buff
      await env.DB.prepare('DELETE FROM farm_plots WHERE id = ? AND guild_id = ? AND user_id = ? AND (weather_destroyed = 1 OR dry_withered = 1)').bind(plot.id, gid, userId).run().catch(() => null);
      plot = null;
    }
    if (!plot) {
      const [crops, buff] = await Promise.all([listFarmCrops(env.DB, gid), getFarmPlotBuff(env.DB, gid, userId, slot)]);
      const seedRows = await listFarmSeeds(env.DB, gid, userId).catch(() => []);
      const seedMap = new Map<number, number>();
      for (const r of seedRows) seedMap.set(Number(r.crop_id), Number(r.quantity) || 0);
      const v = buildFarmCropPicker(env, slot, crops, land, buff, seedMap);
      await editOriginal(env, interaction, { content: '', embeds: v.embeds, components: v.components });
      return;
    }
    // skipRefresh=true：天气/干涸/巨大化刚刚已在上面统一处理过，这里不再重复查询和结算
    const v = await buildFarmPlantView(env, gid, userId, slot, land, { skipRefresh: true, player, nowMs: now });
    if (!v) {
      await postFollowupMessage(env, interaction, { content: '这个作物当前无法查看（可能已枯死、被摧毁或配置已被删除），请返回农场刷新', flags: 64 });
      return;
    }
    await editOriginal(env, interaction, { content: '', embeds: v.embeds, components: v.components });
  } catch (e) {
    console.error('[farm] plot click error', e);
    await editOriginal(env, interaction, { content: '这个作物加载失败，请稍后重试', embeds: [], components: [] });
    await postFollowupMessage(env, interaction, { content: '这个作物加载失败，请稍后重试', flags: 64 }).catch(() => null);
  }
}


// ---------------- FS农场 · 拜访土地（多人交互） ----------------

async function getOwnedFarmVisit(env: Env, gid: string, userId: string, visitId: number): Promise<any | null> {
  const v = await getFarmVisit(env.DB, visitId).catch(() => null);
  if (!v || String(v.guild_id) !== String(gid) || String(v.visitor_id) !== String(userId)) return null;
  return v;
}

async function runFarmVisitViewUpdate(env: Env, interaction: any, gid: string, userId: string, visitId: number, mode: 'view' | 'plot' | 'fert', slot = 0): Promise<void> {
  try {
    const v = await getOwnedFarmVisit(env, gid, userId, visitId);
    if (!v) {
      await postFollowupMessage(env, interaction, { content: '拜访记录不存在或不属于你', flags: 64 });
      return;
    }
    let data: any = null;
    if (mode === 'view') data = await buildFarmVisitView(env, gid, visitId);
    else if (mode === 'plot') data = await buildFarmVisitPlantView(env, gid, visitId, slot);
    else data = await buildFarmVisitFertilizerMenu(env, gid, visitId, slot);
    if (!data) {
      await postFollowupMessage(env, interaction, { content: '土地或作物不存在，请重新使用 /拜访土地', flags: 64 });
      return;
    }
    await editOriginal(env, interaction, { content: '', embeds: data.embeds, components: data.components });
  } catch (e) {
    console.error('[farmvisit] view error', e);
    await editOriginal(env, interaction, { content: '拜访加载失败，请稍后重试', embeds: [], components: [] });
    await postFollowupMessage(env, interaction, { content: '拜访加载失败，请稍后重试', flags: 64 }).catch(() => null);
  }
}

async function runFarmVisitAction(env: Env, interaction: any, gid: string, userId: string, visitId: number, slot: number, action: 'water' | 'weed'): Promise<void> {
  try {
    const res = await performFarmVisitAction(env, gid, visitId, userId, slot, action);
    const pv = await buildFarmVisitPlantView(env, gid, visitId, slot).catch(() => null);
    if (pv) await editOriginal(env, interaction, { content: '', embeds: pv.embeds, components: pv.components });
    else {
      const v = await buildFarmVisitView(env, gid, visitId).catch(() => null);
      if (v) await editOriginal(env, interaction, { content: '', embeds: v.embeds, components: v.components });
    }
    await postFollowupMessage(env, interaction, { content: res.message, flags: 64 });
  } catch (e) {
    console.error('[farmvisit] action error', e);
    await editOriginal(env, interaction, { content: '帮忙互动失败，请稍后重试', embeds: [], components: [] });
    await postFollowupMessage(env, interaction, { content: '帮忙互动失败，请稍后重试', flags: 64 }).catch(() => null);
  }
}

async function runFarmVisitFertilize(env: Env, interaction: any, gid: string, userId: string, visitId: number, slot: number, itemId: number): Promise<void> {
  try {
    const res = await performFarmVisitFertilize(env, gid, visitId, userId, slot, itemId);
    const pv = await buildFarmVisitPlantView(env, gid, visitId, slot).catch(() => null);
    if (pv) await editOriginal(env, interaction, { content: '', embeds: pv.embeds, components: pv.components });
    else {
      const v = await buildFarmVisitView(env, gid, visitId).catch(() => null);
      if (v) await editOriginal(env, interaction, { content: '', embeds: v.embeds, components: v.components });
    }
    await postFollowupMessage(env, interaction, { content: res.message, flags: 64 });
  } catch (e) {
    console.error('[farmvisit] fertilizer error', e);
    await editOriginal(env, interaction, { content: '帮忙施肥失败，请稍后重试', embeds: [], components: [] });
    await postFollowupMessage(env, interaction, { content: '帮忙施肥失败，请稍后重试', flags: 64 }).catch(() => null);
  }
}

async function runFarmVisitSteal(env: Env, interaction: any, gid: string, userId: string, visitId: number, slot: number): Promise<void> {
  try {
    const res = await performFarmVisitSteal(env, gid, visitId, userId, slot);
    if (res.mineTriggered) {
      const embed = {
        title: '你被伪装的土豆地雷骗了！',
        description: `医药费-${Math.max(0, Number(res.mineFee) || 0)}`,
        color: 0xed4245,
        footer: { text: '贪心不足蛇吞象' },
      };
      const components = [{ type: 1, components: [{ type: 2, style: 4, label: '退回我的农场', custom_id: 'farm_refresh' }] }];
      await editOriginal(env, interaction, { content: '', embeds: [embed], components });
      return;
    }
    const pv = await buildFarmVisitPlantView(env, gid, visitId, slot).catch(() => null);
    if (pv) await editOriginal(env, interaction, { content: '', embeds: pv.embeds, components: pv.components });
    else {
      const v = await buildFarmVisitView(env, gid, visitId).catch(() => null);
      if (v) await editOriginal(env, interaction, { content: '', embeds: v.embeds, components: v.components });
    }
    await postFollowupMessage(env, interaction, { content: res.message, flags: 64 });
  } catch (e) {
    console.error('[farmvisit] steal error', e);
    await editOriginal(env, interaction, { content: '偷菜失败，请稍后重试', embeds: [], components: [] });
    await postFollowupMessage(env, interaction, { content: '偷菜失败，请稍后重试', flags: 64 }).catch(() => null);
  }
}

async function handleFarmVisitButton(env: Env, interaction: any, ctx: ExecutionContext): Promise<Response> {
  const cid = String(interaction.data?.custom_id || '');
  const gid = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id;
  if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
  let m = /^visitfarm_view:(\d+)$/.exec(cid);
  if (m) {
    const visitId = Number(m[1]);
    ctx.waitUntil(runFarmVisitViewUpdate(env, interaction, gid, userId, visitId, 'view'));
    return jsonResp({ type: 6 });
  }
  if (m = /^visitfarm_plot:(\d+):(\d+)$/.exec(cid)) {
    const visitId = Number(m[1]);
    const slot = Number(m[2]);
    if (!Number.isInteger(slot) || slot < 0 || slot >= FARM_SLOT_COUNT) return jsonResp(ephemeral('未知地块'));
    ctx.waitUntil(runFarmVisitViewUpdate(env, interaction, gid, userId, visitId, 'plot', slot));
    return jsonResp({ type: 6 });
  }
  if (m = /^visitfarm_fert_menu:(\d+):(\d+)$/.exec(cid)) {
    const visitId = Number(m[1]);
    const slot = Number(m[2]);
    if (!Number.isInteger(slot) || slot < 0 || slot >= FARM_SLOT_COUNT) return jsonResp(ephemeral('未知地块'));
    ctx.waitUntil(runFarmVisitViewUpdate(env, interaction, gid, userId, visitId, 'fert', slot));
    return jsonResp({ type: 6 });
  }
  if (m = /^visitfarm_action:(\d+):(\d+):(water|weed)$/.exec(cid)) {
    const visitId = Number(m[1]);
    const slot = Number(m[2]);
    if (!Number.isInteger(slot) || slot < 0 || slot >= FARM_SLOT_COUNT) return jsonResp(ephemeral('未知地块'));
    ctx.waitUntil(runFarmVisitAction(env, interaction, gid, userId, visitId, slot, m[3] as 'water' | 'weed'));
    return jsonResp({ type: 6 });
  }
  if (m = /^visitfarm_fert:(\d+):(\d+):(\d+)$/.exec(cid)) {
    const visitId = Number(m[1]);
    const slot = Number(m[2]);
    const itemId = Number(m[3]);
    if (!Number.isInteger(slot) || slot < 0 || slot >= FARM_SLOT_COUNT) return jsonResp(ephemeral('未知地块'));
    ctx.waitUntil(runFarmVisitFertilize(env, interaction, gid, userId, visitId, slot, itemId));
    return jsonResp({ type: 6 });
  }
  if (m = /^visitfarm_steal:(\d+):(\d+)$/.exec(cid)) {
    const visitId = Number(m[1]);
    const slot = Number(m[2]);
    if (!Number.isInteger(slot) || slot < 0 || slot >= FARM_SLOT_COUNT) return jsonResp(ephemeral('未知地块'));
    ctx.waitUntil(runFarmVisitSteal(env, interaction, gid, userId, visitId, slot));
    return jsonResp({ type: 6 });
  }
  if (m = /^visitfarm_leave:(\d+)$/.exec(cid)) {
    const visitId = Number(m[1]);
    return deferComponentTask(env, interaction, ctx, 'farmvisit/leave', async () => {
      const v = await getOwnedFarmVisit(env, gid, userId, visitId);
      if (!v) return { content: '拜访记录不存在或不属于你', embeds: [], components: [] };
      return { content: '已离开这块土地。', embeds: [], components: [] };
    }, '离开土地失败，请稍后重试');
  }
  return jsonResp(ephemeral('未知操作'));
}

/** /更换土地 确认：已 defer，后台扣款、换地并清空作物；成功后编辑为同色结果 embed，失败私下提示且保留选择界面 */
async function runFarmRelandConfirm(env: Env, interaction: any, gid: string, userId: string, targetKey: string): Promise<void> {
  try {
    if (!(await claimInteraction(env, interaction.id, 'farm_reland_confirm'))) return;
    const res = await changeFarmLand(env, gid, userId, targetKey);
    if (res.ok && res.land) {
      const v = buildFarmRelandSuccessView(res.land, res.cost, res.relandCount);
      await editOriginal(env, interaction, { content: '', embeds: v.embeds, components: v.components });
      return;
    }
    await releaseInteraction(env, interaction.id);
    await postFollowupMessage(env, interaction, { content: res.message, flags: 64 });
  } catch (e) {
    console.error('[farm reland] confirm error', e);
    await releaseInteraction(env, interaction.id).catch(() => null);
    await editOriginal(env, interaction, { content: '更换土地失败，请稍后重试', embeds: [], components: [] });
    await postFollowupMessage(env, interaction, { content: '更换土地失败，请稍后重试', flags: 64 }).catch(() => null);
  }
}

/** /更换土地 按钮：预览只切 embed，确认才扣款，取消清空按钮 */
async function handleFarmRelandButton(env: Env, interaction: any, ctx: ExecutionContext): Promise<Response> {
  const cid = String(interaction.data?.custom_id || '');
  const gid = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id;
  if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
  if (cid === 'farm_reland_cancel') {
    return jsonResp({ type: 7, data: buildFarmRelandCancelView() });
  }
  let m = /^farm_reland_pick:([a-z_]+)$/.exec(cid);
  if (m) {
    const land = getFarmLand(m[1]);
    if (!land) return jsonResp(ephemeral('未知土地'));
    return deferComponentTask(env, interaction, ctx, 'farm/reland-pick', async () => {
      const v = await buildFarmRelandView(env, gid, userId, land.key);
      if (!v) return { content: '请先使用 /我的农场 认领土地', embeds: [], components: [] };
      return { content: '', embeds: v.embeds, components: v.components };
    }, '更换土地页面加载失败，请稍后重试');
  }
  m = /^farm_reland_confirm:([a-z_]+)$/.exec(cid);
  if (m) {
    const land = getFarmLand(m[1]);
    if (!land) return jsonResp(ephemeral('未知土地'));
    ctx.waitUntil(runFarmRelandConfirm(env, interaction, gid, userId, land.key));
    return jsonResp({ type: 6 }); // DEFERRED_UPDATE_MESSAGE
  }
  return jsonResp(ephemeral('未知操作'));
}

/** /我的农场 按钮：土地认领（farm_pick / farm_claim / farm_think）、地块（farm_plot）、播种（farm_plant）、刷新（farm_refresh） */
async function handleFarmButton(env: Env, interaction: any, ctx: ExecutionContext): Promise<Response> {
  const cid = String(interaction.data?.custom_id || '');
  const gid = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id;
  if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
  if (cid.startsWith('farm_reland_')) return await handleFarmRelandButton(env, interaction, ctx);

  // 植物操作：先立即 ack（DEFERRED_UPDATE_MESSAGE，避免 3 秒超时），实际逻辑放到 waitUntil 里执行
  let am = /^farm_action:(\d+):(harvest|uproot|weed|water|compost|place_mine)$/.exec(cid);
  if (am) {
    const slot = Number(am[1]);
    if (!Number.isInteger(slot) || slot < 0 || slot >= FARM_SLOT_COUNT) return jsonResp(ephemeral('未知地块'));
    ctx.waitUntil(runFarmAction(env, interaction, gid, userId, slot, am[2]));
    return jsonResp({ type: 6 }); // DEFERRED_UPDATE_MESSAGE
  }

  // 使用肥料：同样先立即 ack，实际逻辑在 waitUntil 中执行
  let fertM = /^farm_fert:(\d+):(\d+)$/.exec(cid);
  if (fertM) {
    const slot = Number(fertM[1]);
    const itemId = Number(fertM[2]);
    if (!Number.isInteger(slot) || slot < 0 || slot >= FARM_SLOT_COUNT) return jsonResp(ephemeral('未知地块'));
    ctx.waitUntil(runFarmFertilize(env, interaction, gid, userId, slot, itemId));
    return jsonResp({ type: 6 }); // DEFERRED_UPDATE_MESSAGE
  }

  // 以下入口都先立即 ACK（DEFERRED_UPDATE_MESSAGE），实际 D1 查询/构建放到 waitUntil 后台执行，避免超过 3 秒无响应

  // 肥料选择界面：延迟响应
  let fmenu = /^farm_fert_menu:(\d+)$/.exec(cid);
  if (fmenu) {
    const slot = Number(fmenu[1]);
    if (!Number.isInteger(slot) || slot < 0 || slot >= FARM_SLOT_COUNT) return jsonResp(ephemeral('未知地块'));
    ctx.waitUntil(runFarmFertMenu(env, interaction, gid, userId, slot));
    return jsonResp({ type: 6 }); // DEFERRED_UPDATE_MESSAGE
  }

  // 刷新农场界面：延迟响应
  if (cid === 'farm_refresh') {
    ctx.waitUntil(runFarmRefresh(env, interaction, gid, userId));
    return jsonResp({ type: 6 }); // DEFERRED_UPDATE_MESSAGE
  }

  // 金水壶 / 金手套：一键给所有符合条件的自有作物浇水 / 除草（延迟响应）
  if (cid === 'farm_water_all' || cid === 'farm_weed_all') {
    ctx.waitUntil(runFarmGoldenBatchCare(env, interaction, gid, userId, cid === 'farm_water_all' ? 'water' : 'weed'));
    return jsonResp({ type: 6 }); // DEFERRED_UPDATE_MESSAGE
  }
  if (cid === 'farm_shovel_all') {
    ctx.waitUntil(runFarmShovelClear(env, interaction, gid, userId));
    return jsonResp({ type: 6 });
  }
  if (cid === 'farm_mower_all') {
    ctx.waitUntil(runFarmSupplyBatch(env, interaction, gid, userId, 'mower'));
    return jsonResp({ type: 6 });
  }
  if (cid === 'farm_seedbag_menu' || cid === 'farm_basin_menu') {
    ctx.waitUntil(runFarmSupplyMenu(env, interaction, gid, userId, cid === 'farm_basin_menu' ? 'basin' : 'seedbag'));
    return jsonResp({ type: 6 });
  }
  if (cid === 'farm_diamond_compost') {
    ctx.waitUntil(runDiamondCompostConfirm(env, interaction, gid, userId));
    return jsonResp({ type: 6 });
  }
  if (cid === 'farm_diamond_compost_confirm') {
    ctx.waitUntil(runDiamondCompostExecute(env, interaction, gid, userId));
    return jsonResp({ type: 6 });
  }
  const seedBagAll = /^farm_seedbag_all:(\d+)$/.exec(cid);
  if (seedBagAll) {
    const cropId = Number(seedBagAll[1]);
    if (!Number.isInteger(cropId) || cropId <= 0) return jsonResp(ephemeral('未知种子'));
    ctx.waitUntil(runFarmSupplyBatch(env, interaction, gid, userId, 'seedbag', cropId));
    return jsonResp({ type: 6 });
  }
  const basinAll = /^farm_basin_all:(\d+)$/.exec(cid);
  if (basinAll) {
    const itemId = Number(basinAll[1]);
    if (!Number.isInteger(itemId) || itemId <= 0) return jsonResp(ephemeral('未知肥料'));
    ctx.waitUntil(runFarmSupplyBatch(env, interaction, gid, userId, 'basin', itemId));
    return jsonResp({ type: 6 });
  }

  // 点地块：空 → 选作物；有作物 → 进入植物状态界面（延迟响应）
  let pm = /^farm_plot:(\d+)$/.exec(cid);
  if (pm) {
    const slot = Number(pm[1]);
    if (!Number.isInteger(slot) || slot < 0 || slot >= FARM_SLOT_COUNT) return jsonResp(ephemeral('未知地块'));
    ctx.waitUntil(runFarmPlotClick(env, interaction, gid, userId, slot));
    return jsonResp({ type: 6 }); // DEFERRED_UPDATE_MESSAGE
  }

  // 播种：farm_plant:<slot>:<cropId>（延迟响应）
  let plm = /^farm_plant:(\d+):(\d+)$/.exec(cid);
  if (plm) {
    const slot = Number(plm[1]);
    const cropId = Number(plm[2]);
    if (!Number.isInteger(slot) || slot < 0 || slot >= FARM_SLOT_COUNT) return jsonResp(ephemeral('未知地块'));
    ctx.waitUntil(runFarmPlant(env, interaction, gid, userId, slot, cropId));
    return jsonResp({ type: 6 }); // DEFERRED_UPDATE_MESSAGE
  }

  // 点土地按钮：已认领显示农场；未认领只切换预览。先 ACK，再后台读取/构建。
  let m = /^farm_pick:([a-z_]+)$/.exec(cid);
  if (m) {
    const previewLand = getFarmLand(m[1]);
    if (!previewLand) return jsonResp(ephemeral('未知土地'));
    return deferComponentTask(env, interaction, ctx, 'farm/pick-land', async () => {
      const player = await getFarmPlayer(env.DB, gid, userId);
      if (player) {
        const land = getFarmLand(player.land) || FARM_LANDS[0];
        const v = await buildFarmView(env, gid, userId, land);
        return { content: '', embeds: v.embeds, components: v.components };
      }
      const v = buildFarmClaimView(env, previewLand.key);
      return { content: '', embeds: v.embeds, components: v.components };
    }, '农场土地预览加载失败，请稍后重试');
  }

  // 确定认领：写入玩家土地（只能认领一次）
  m = /^farm_claim:([a-z_]+)$/.exec(cid);
  if (m) {
    const land = getFarmLand(m[1]);
    if (!land) return jsonResp(ephemeral('未知土地'));
    return deferComponentTask(env, interaction, ctx, 'farm/claim-land', async () => {
      const existing = await getFarmPlayer(env.DB, gid, userId).catch(() => null);
      if (existing) {
        const curLand = getFarmLand(existing.land) || FARM_LANDS[0];
        const v = await buildFarmView(env, gid, userId, curLand);
        return { content: '', embeds: v.embeds, components: v.components };
      }
      const ok = await claimFarmLand(env.DB, gid, userId, land.key).catch(() => false);
      if (!ok) {
        const cur = await getFarmPlayer(env.DB, gid, userId).catch(() => null);
        if (cur) {
          const ld = getFarmLand(cur.land) || FARM_LANDS[0];
          const v = await buildFarmView(env, gid, userId, ld);
          return { content: '', embeds: v.embeds, components: v.components };
        }
        return { content: '认领失败，请稍后再试', embeds: [], components: [] };
      }
      const v = await buildFarmView(env, gid, userId, land);
      return { content: '', embeds: v.embeds, components: v.components };
    }, '认领土地失败，请稍后重试');
  }

  // 我再想想：收起认领界面
  if (cid.startsWith('farm_think:')) {
    return jsonResp({ type: 7, data: { content: '好的，想好了再输入 /我的农场 来认领土地。', embeds: [], components: [] } });
  }

  return jsonResp(ephemeral('未知操作'));
}

export async function handleDiscordInteraction(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const body = await request.text();
  if (!(await verifySignature(request, env, body))) {
    return new Response('invalid request signature', { status: 401 });
  }
  let interaction: any;
  try {
    interaction = JSON.parse(body);
  } catch {
    return new Response('bad request', { status: 400 });
  }
  // PING
  if (interaction.type === 1) return jsonResp({ type: 1 });

  // 自动补全（申诉记录选择 / 股票类型）
  if (interaction.type === 4) {
    const cmdName = String(interaction.data?.name || '');
    const focusedName0 = String(((interaction.data?.options ?? []) as any[]).find((o: any) => o.focused)?.name ?? '');
    const isChartOpt = focusedName0.startsWith('k线') || focusedName0.startsWith('K线') || focusedName0.startsWith('走势图');
    if (cmdName === '我的道具') return await handleMyPropsAutocomplete(env, interaction);
    if (cmdName === '我的农场') return await handleFarmExhibitAutocomplete(env, interaction);
    if (cmdName === '供销社') return await handleFarmShopBulkAutocomplete(interaction);
    if (cmdName === '股票建仓' || cmdName === '股票结算' || cmdName === '股票信息' || isChartOpt) {
      return await handleStockTargetAutocomplete(env, interaction);
    }
    return await handleAppealAutocomplete(env, interaction);
  }

  // 按钮交互：商店购买/翻页 或 申诉投票
  if (interaction.type === 3) {
    const cid = interaction.data?.custom_id || '';
    if (cid.startsWith('rp_')) return await handleRedPacketButton(env, interaction, ctx);
    if (cid.startsWith('stockguide:')) return await handleStockGuideButton(env, interaction);
    if (cid.startsWith('stockwatch:')) return await handleStockWatchButton(env, interaction);
    if (cid.startsWith('wardrobe_')) return await handleWardrobeButton(env, interaction);
    if (cid.startsWith('news_page:') || cid === 'news_close') return await handleNewsHistoryButton(env, interaction);
    if (cid.startsWith('portfolio:')) return await handlePortfolioButton(env, interaction);
    if (cid.startsWith('myprops:')) return await handleMyPropsButton(env, interaction);
    if (cid.startsWith('stockclose:')) return await handleStockCloseButton(env, interaction);
    if (cid.startsWith('stockshop_buy:')) return await handleStockShopBuy(env, interaction, ctx);
    if (cid.startsWith('stockshop_page:')) return await handleStockShopPage(env, interaction);
    if (cid.startsWith('farm_')) return await handleFarmButton(env, interaction, ctx);
    if (cid.startsWith('visitfarm_')) return await handleFarmVisitButton(env, interaction, ctx);
    if (cid.startsWith('cmdhelp_')) return await handleCommandHelpButton(env, interaction);
    if (cid.startsWith('farmerfriend_page:')) return await handleFarmerFriendButton(env, interaction, ctx);
    if (cid.startsWith('shop_filter:')) return await handleShopFilter(env, interaction);
    if (cid.startsWith('shop_buy:')) return await handleShopBuy(env, interaction, ctx);
    if (cid.startsWith('shop_page:')) return await handleShopPage(env, interaction);
    if (cid.startsWith('farmshop_filter:')) return await handleFarmShopFilter(env, interaction, ctx);
    if (cid.startsWith('farmshop_page:')) return await handleFarmShopPage(env, interaction, ctx);
    if (cid.startsWith('farmshop_buy:')) return await handleFarmShopBuy(env, interaction, ctx);
    return await handleAppealVote(env, interaction);
  }

  if (interaction.type === 2 && interaction.data?.name === '处罚') {
    const cfg = await getBotConfig(env.DB);
    if (!(await hasPunishPermission(env, interaction, cfg))) {
      return jsonResp(ephemeral('你没有使用 /处罚 的权限（需要「管理」或「版主」身份组）'));
    }
    // 答疑区版主：仅允许 禁言 / 拔除身份组 / 警告，且只针对单个用户
    if (cfg.qa_role_id) {
      const member = interaction.member;
      const roles: string[] = member?.roles || [];
      let isAdmin = false;
      try {
        if ((BigInt(member?.permissions ?? '0') & ADMINISTRATOR) !== 0n) isAdmin = true;
      } catch { /* ignore */ }
      const hasFullRole = (cfg.admin_role_id && roles.includes(cfg.admin_role_id)) || (cfg.mod_role_id && roles.includes(cfg.mod_role_id));
      const isQaOnly = roles.includes(cfg.qa_role_id) && !isAdmin && !hasFullRole;
      if (isQaOnly) {
        const typeOpt = (interaction.data.options || []).find((o: any) => o.name === 'type');
        const typeValue = String(typeOpt?.value ?? '');
        const allowedTypes = ['禁言', '拔除身份组', '警告'];
        if (!allowedTypes.includes(typeValue)) {
          return jsonResp(ephemeral('答疑区版主只能使用：禁言 / 拔除身份组 / 警告'));
        }
      }
    }
    const p = parseOptions(interaction, env, cfg);
    if (p.error) return jsonResp(ephemeral(p.error));
    ctx.waitUntil(processPunish(env, interaction, p, cfg).catch((e) => console.error('[interactions] processPunish error:', e)));
    // 先回 deferred（ephemeral）
    return jsonResp({ type: 5, data: { flags: 64 } });
  }

  if (interaction.type === 2 && interaction.data?.name === '申诉') {
    const cfg = await getBotConfig(env.DB);
    return await handleAppealCommand(env, interaction, cfg);
  }

  // /公示：任何成员可用，仅自己可见（ephemeral），只读；先 defer 再编辑，避免首响超时
  if (interaction.type === 2 && interaction.data?.name === '公示') {
    const gid = interaction.guild_id || env.GUILD_ID || '';
    if (!gid) return jsonResp({ type: 4, data: { content: '无法确定当前服务器，请稍后重试', flags: 64, allowed_mentions: { parse: [] } } });
    const appId = interaction.application_id;
    const token = interaction.token;
    ctx.waitUntil(
      (async () => {
        let content = '公示读取失败，请稍后重试';
        let allowed: any = { parse: [] };
        try {
          const notice = await buildNoticeContent(env, gid);
          content = notice.content;
          // Discord 要求 parse 与 roles 互斥：只允许列出的身份组（不解析其它任何提及）
          allowed = notice.roleIds.length ? { parse: [], roles: notice.roleIds } : { parse: [] };
        } catch (e) {
          console.error('[seniority] notice error:', e);
        }
        try {
          const res = await fetch(`${API}/webhooks/${appId}/${token}/messages/@original`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ content, allowed_mentions: allowed }),
          });
          if (!res.ok) console.error('[seniority] notice patch failed:', res.status, await res.text().catch(() => ''));
        } catch (e) {
          console.error('[seniority] notice patch error:', e);
        }
      })()
    );
    return jsonResp({ type: 5, data: { flags: 64 } });
  }

  // /荣誉柜：任何成员可用，仅自己可见；查看并穿戴身份组
  if (interaction.type === 2 && interaction.data?.name === '荣誉柜') {
    const gid = interaction.guild_id || env.GUILD_ID || '';
    const userId = interaction.member?.user?.id || interaction.user?.id;
    if (!gid || !userId) return jsonResp({ type: 4, data: { content: '无法获取用户或服务器信息', flags: 64 } });
    const memberRoles: string[] = interaction.member?.roles || [];
    const data = await buildWardrobeData(env, gid, userId, memberRoles, 0);
    return jsonResp({ type: 4, data });
  }

  // /发红包：任何成员可用；公开消息
  if (interaction.type === 2 && interaction.data?.name === '发红包') {
    const gid = interaction.guild_id || env.GUILD_ID || '';
    const userId = interaction.member?.user?.id || interaction.user?.id;
    const userName = interaction.member?.user?.username || interaction.user?.username || '';
    if (!gid || !userId) return jsonResp({ type: 4, data: { content: '无法获取用户或服务器信息', flags: 64 } });
    const opts: any[] = interaction.data.options || [];
    const count = Number(opts.find((o) => o.name === 'count')?.value ?? 0);
    const amount = Number(opts.find((o) => o.name === 'amount')?.value ?? 0);
    const remarkRaw = String(opts.find((o) => o.name === 'remark')?.value ?? '').trim();
    const withJishi = String(opts.find((o) => o.name === '塞鸡屎')?.value ?? '') === '是';
    // 先立即 ACK（3 秒窗口内不做任何 DB / Discord 调用）：读配置、判断管理员、扣款、写红包、发消息全部异步执行
    ctx.waitUntil(
      (async () => {
        let deferred = true;
        try {
          const cfg = await getSeniorityConfig(env.DB, gid);
          const remark = remarkRaw || pickDefaultRemark(cfg.red_packet_default_remarks);
          const day = businessDate(cfg.timezone || 'Asia/Shanghai');
          const ownerId = await getGuildOwnerId(env, gid);
          // 不受数量限制的身份：服务器所有者 / 有「管理员」权限 / 后台配置的管理员身份组
          const member = interaction.member;
          const roles: string[] = member?.roles || [];
          let unlimited = !!ownerId && ownerId === userId;
          if (!unlimited) {
            try {
              unlimited = (BigInt(member?.permissions ?? '0') & ADMINISTRATOR) !== 0n;
            } catch {
              unlimited = false;
            }
          }
          if (!unlimited && roles.length) {
            try {
              const botCfg = await getBotConfig(env.DB);
              unlimited = !!botCfg.admin_role_id && roles.includes(botCfg.admin_role_id);
            } catch {
              /* 读不到配置就当普通成员 */
            }
          }
          const isOwner = unlimited;
          const r = await createRedPacket(env, gid, userId, userName, count, amount, remark, day, cfg, isOwner, withJishi);
          if (!r.ok) {
            // 失败提示只给提问者看：发一条仅自己可见的 followup，并删掉公开的「思考中」占位
            deferred = false;
            await postFollowupMessage(env, interaction, { content: r.message.slice(0, 1900), flags: 64 });
            await fetch(`${API}/webhooks/${interaction.application_id}/${interaction.token}/messages/@original`, { method: 'DELETE' }).catch(() => null);
            return;
          }
          const packetId = r.id as number;
          const packet = await getRedPacket(env.DB, gid, packetId);
          const msg = await postFollowupMessage(env, interaction, {
            embeds: packet ? [redPacketEmbed(packet)] : [],
            components: [
              {
                type: 1,
                components: [
                  { type: 2, style: 1, label: '抢红包', custom_id: `rp_grab:${packetId}` },
                  { type: 2, style: 2, label: '查看领取详情', custom_id: `rp_detail:${packetId}` },
                ],
              },
            ],
          });
          if (msg?.id) {
            await setRedPacketMessage(env.DB, packetId, String(msg.id), String(interaction.channel_id || ''));
          } else {
            await patchOriginal(env, interaction, '红包已创建，但发送消息失败，请检查 Bot 权限');
          }
        } catch (e) {
          console.error('[redpacket] send error', e);
          if (deferred) {
            try {
              await postFollowupMessage(env, interaction, { content: '红包发送失败，请稍后重试', flags: 64 });
              await fetch(`${API}/webhooks/${interaction.application_id}/${interaction.token}/messages/@original`, { method: 'DELETE' }).catch(() => null);
            } catch {
              /* ignore */
            }
          }
        }
      })()
    );
    return jsonResp({ type: 5, data: {} });
  }
  // /股票信息：查询行情摘要
  const fmtStock = (v: unknown) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return '-';
    return String(Math.round(n * 10000) / 10000);
  };
  if (interaction.type === 2 && interaction.data?.name === '我的道具') {
    const gid = interaction.guild_id || env.GUILD_ID || '';
    const userId = interaction.member?.user?.id || interaction.user?.id;
    if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
    const myPropOpts: any[] = interaction.data.options || [];
    const useOpt = myPropOpts.find((o) => o.name === '道具') || myPropOpts.find((o) => o.name === '使用道具');
    const targetOpt = myPropOpts.find((o) => o.name === '对象') || myPropOpts.find((o) => o.name === '施法目标');
    const disguiseOpt = myPropOpts.find((o) => o.name === '伪装对象');
    if (useOpt || targetOpt) {
      if (!useOpt || !targetOpt) return jsonResp(ephemeral('使用道具需要同时选择「道具」和「对象」'));
      // 先立即 ACK（ephemeral「思考中」）：多目标逐个处理可能超过 Discord 的 3 秒响应窗口；处理完再编辑原响应
      ctx.waitUntil((async () => {
        try {
          const res = await useMyProp(env, gid, userId, String(useOpt.value ?? ''), String(targetOpt.value ?? ''), String(interaction.channel_id || ''), String(disguiseOpt?.value ?? ''));
          const payload: any = await res.json().catch(() => null);
          const d = payload?.data || {};
          if (d.embeds) await editOriginal(env, interaction, { embeds: d.embeds });
          else if (d.content) await editOriginal(env, interaction, { content: d.content });
          else await editOriginal(env, interaction, { content: '使用道具失败，请稍后再试' });
        } catch (e) {
          console.error('[props] use error', e);
          await editOriginal(env, interaction, { content: '使用道具失败，请稍后再试' });
        }
      })());
      return jsonResp({ type: 5, data: { flags: 64 } });
    }
    try {
      const msg = await buildMyPropsMessage(env, gid, userId, 0);
      return jsonResp({ type: 4, data: { embeds: msg.embeds, components: msg.components, flags: 64, allowed_mentions: { parse: [] } } });
    } catch (e) {
      console.error('[props] error', e);
      return jsonResp(ephemeral('道具查询失败，请稍后再试'));
    }
  }
  if (interaction.type === 2 && interaction.data?.name === '我的持仓') {
    const gid = interaction.guild_id || env.GUILD_ID || '';
    const userId = interaction.member?.user?.id || interaction.user?.id;
    if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
    try {
      const msg = await buildPortfolioMessage(env, gid, userId, 0);
      return jsonResp({ type: 4, data: { embeds: msg.embeds, components: msg.components, flags: 64 } });
    } catch (e) {
      console.error('[portfolio] error', e);
      return jsonResp(ephemeral('持仓查询失败，请稍后再试'));
    }
  }
  if (interaction.type === 2 && interaction.data?.name === '历史新闻') {
    const gid = interaction.guild_id || env.GUILD_ID || '';
    if (!gid) return jsonResp(ephemeral('无法获取服务器信息'));
    try {
      const msg = await buildNewsHistoryMessage(env, gid, 0);
      return jsonResp({ type: 4, data: { embeds: msg.embeds, components: msg.components, flags: 64 } });
    } catch (e) {
      console.error('[news] history error', e);
      return jsonResp(ephemeral('历史新闻加载失败，请稍后重试'));
    }
  }
  if (interaction.type === 2 && interaction.data?.name === '我的资产') {
    const gid = interaction.guild_id || env.GUILD_ID || '';
    const userId = interaction.member?.user?.id || interaction.user?.id;
    if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
    const [bal, ledger, shit, shitLedger] = await Promise.all([
      getBalance(env.DB, gid, userId),
      getLedger(env.DB, gid, userId, 5),
      getChickenShit(env, gid, userId).catch(() => 0),
      listChickenShitLedger(env, gid, userId, 5).catch(() => []),
    ]);
    const ziliLines = (ledger as Array<{ delta: number; reason: string; balance_after: number }>).map(
      (l, i) => `${i + 1}. ${l.delta > 0 ? '+' : ''}${l.delta}　${l.reason}（余额 ${l.balance_after}）`
    );
    const shitLines = shitLedger.map(
      (l, i) => `${i + 1}. ${l.delta > 0 ? '+' : ''}${formatJin(l.delta)} 斤　${l.reason}（余额 ${formatJin(l.balance_after)} 斤）`
    );
    // 页脚：鸡屎 > 100 优先；否则按资历档位
    let footer = '';
    if (shit > 100) footer = '你好臭，离我远点';
    else if (bal < 100) footer = '你很穷，请合理规划消费';
    else if (bal < 500) footer = '小康生活离你不远了';
    else if (bal <= 1000) footer = '你怎么这么有钱，挂路灯！';
    else footer = '准备接受无产阶级的愤怒吧';
    const desc = [
      `你的资历：${bal}`,
      '资历明细：',
      ziliLines.length ? ziliLines.join('\n') : '（暂无记录）',
      '',
      `你的鸡屎：${formatJin(shit)}斤`,
      '鸡屎明细：',
      shitLines.length ? shitLines.join('\n') : '（暂无记录）',
    ].join('\n');
    return jsonResp({
      type: 4,
      data: {
        embeds: [{ title: '我的资产', description: desc.slice(0, 4000), color: 0xd0c782, footer: { text: footer } }],
        flags: 64,
      },
    });
  }

  if (interaction.type === 2 && interaction.data?.name === '关闭股市') {
    const gid = interaction.guild_id || env.GUILD_ID || '';
    const userId = interaction.member?.user?.id || interaction.user?.id;
    if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
    // 先弹确认卡片：点「是」才真正关闭股市
    return jsonResp({
      type: 4,
      data: {
        embeds: [{
          title: '是否关闭股市？',
          description: '关闭股市会使您不可使用股票相关的斜杠指令，并获得100资历\n**此操作不可逆**',
          color: 0xed4245,
        }],
        components: [
          {
            type: 1,
            components: [
              { type: 2, style: 4, label: '是', custom_id: 'stockclose:yes' },
              { type: 2, style: 2, label: '否', custom_id: 'stockclose:no' },
            ],
          },
        ],
        flags: 64,
      },
    });
  }


  if (interaction.type === 2 && interaction.data?.name === '股票商店') {
    const gid = interaction.guild_id || env.GUILD_ID || '';
    const userId = interaction.member?.user?.id || interaction.user?.id;
    if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
    try {
      const msg = await buildStockShopMessage(env, gid, userId, 0);
      return jsonResp({ type: 4, data: { embeds: msg.embeds, components: msg.components, flags: 64 } });
    } catch (e) {
      console.error('[stockshop] render error', e);
      return jsonResp(ephemeral('股票商店加载失败，请稍后重试'));
    }
  }

  if (interaction.type === 2 && interaction.data?.name === '股票信息') {
    const gid = interaction.guild_id || env.GUILD_ID || '';
    const userId = interaction.member?.user?.id || interaction.user?.id;
    if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
    try {
      /* 一次并行取全部数据：板块清单 / 手续费 / 新闻 / 各标的最新价 / 本人持仓与空头
         （串行按标的查询在板块变多后会超过 Discord 的 3 秒 ACK 限制） */
      const [targets, fee, feeThreshold, news, priceMap, positions, balance, taxCfg, cum, vip, vipCards, exposureCfg] = await Promise.all([
        listStockTargets(env.DB, gid),
        getFeePercent(env.DB, gid),
        getFeeThreshold(env.DB, gid),
        listStockNews(env.DB, gid, 1),
        getSymbolPriceMap(env.DB, gid),
        getUserStockPositions(env, gid, userId),
        getBalance(env.DB, gid, userId),
        getTaxConfig(env.DB, gid).catch(() => null),
        getRealizedCumulative(env, gid, userId).catch(() => ({ day: 0, week: 0 })),
        getActiveVip(env.DB, gid, userId).catch(() => ({ feeCut: 0, taxCut: 0, shortCapAdd: 0, feeCardId: null, taxCardId: null, capCardId: null })),
        listActiveVipCards(env.DB, gid, userId).catch(() => [] as any[]),
        getExposureConfig(env.DB, gid).catch(() => null),
      ]);
      // 价格列表顺序：资历证券 → FS股 → 其余板块股
      const prices = targets
        .map((t) => ({ ...t, price: priceMap.get(t.symbol) ?? t.base }))
        .sort((a, b) => {
          const rank = (sym: string) => (sym === MAIN_SYMBOL ? 0 : sym === FS_SYMBOL ? 1 : 2);
          return rank(a.symbol) - rank(b.symbol);
        });
      // 额度 / 敞口：只取大盘 + 有持仓的标的，固定 5 次查询
      const limitSymbols = prices
        .map((p) => p.symbol)
        .filter((s) => s === MAIN_SYMBOL || (positions.long.get(s) ?? 0) > 0 || (positions.short.get(s) ?? 0) > 0);
      const limitStates = await getSymbolLimitStates(env, gid, userId, limitSymbols).catch(() => new Map<string, SymbolLimitState>());
      const newsText = news && news.length ? news[0].content : '暂无';
      const origin = env.ORIGIN ?? 'https://fs.achenyan.xyz';
      const stockUrl = `${origin}/gupiao/`;
      // “已获利”= 累计已实现净利润；档位按该窗口累计判（与扣税时一致）
      const fmtProfit = (v: number) => `${v >= 0 ? '+' : ''}${Math.round(v * 10) / 10}`;
      const vipTaxCut = Math.max(0, Number(vip?.taxCut || 0));
      const vipFeeCut = Math.max(0, Number(vip?.feeCut || 0));
      const round2 = (v: number) => Math.round(v * 100) / 100;
      const taxDayRate = Math.max(0, round2((taxCfg ? taxRateAt(cum.day, taxCfg.day) : 0) - vipTaxCut));
      const taxWeekRate = Math.max(0, round2((taxCfg ? taxRateAt(cum.week, taxCfg.week) : 0) - vipTaxCut));
      const effFee = Math.max(0, round2(fee - vipFeeCut));
      const feeDiscounted = effFee < fee;
      const vipTaxCard = vipCards.find((c) => Number(c.id) === Number(vip?.taxCardId));
      const quotaText = (st?: SymbolLimitState) => (st && st.quotaLimit > 0 ? `${st.quotaUsed}/${st.quotaLimit}` : '不限');
      const capText = (st?: SymbolLimitState, hold = 0) => (st && st.cap > 0 ? `${hold}/${st.cap}` : '不限');
      // 持有区块：大盘始终显示，板块股只列有持仓的（鸡屎不在股票信息里显示）
      const holdsLines = ['你当前持有：'];
      holdsLines.push(`资历余额：${balance}`);
      if (vipCards.length) {
        const cardParts = vipCards.map((c: any) => {
          const exp = c.expires_at ? String(c.expires_at) : null;
          let dayText = '永久';
          if (exp) {
            const t = Date.parse(exp.includes('T') ? exp : exp.replace(' ', 'T') + 'Z');
            const days = Number.isFinite(t) ? Math.max(0, Math.ceil((t - Date.now()) / 86400000)) : 0;
            dayText = `${days}天`;
          }
          const useText = c.uses_left == null ? '不限次' : `${c.uses_left}次`;
          return `${c.name} ${dayText} ${useText}`;
        });
        holdsLines.push(`生效中的VIP卡：${cardParts.join(' | ')}`);
      }
      for (const t of prices) {
        const long = positions.long.get(t.symbol) ?? 0;
        const short = positions.short.get(t.symbol) ?? 0;
        const isMain = t.symbol === MAIN_SYMBOL;
        if (!isMain && long <= 0 && short <= 0) continue;
        const st = limitStates.get(t.symbol);
        const extra = isMain ? '' : `（本轮 ${quotaText(st)} · 上限 ${capText(st, long)}）`;
        holdsLines.push(`${t.name} 做多**${long}** 做空**${short}**${extra}`);
      }
      // 本轮额度：大盘始终列，板块股列有持仓的；没有上限就写「不限」
      const quotaLines: string[] = ['本轮额度：'];
      {
        let shortNotional = 0;
        for (const t of prices) {
          const q = positions.short.get(t.symbol) ?? 0;
          if (q > 0) shortNotional += q * t.price;
        }
        const baseCap = Number(exposureCfg?.short_cap ?? 0);
        const capAdd = Math.max(0, Number(vip?.shortCapAdd || 0));
        const fmtMoney = (v: number) => String(Math.round(v * 100) / 100);
        quotaLines.push(
          baseCap > 0
            ? `**开空名义额** ${fmtMoney(shortNotional)} / ${baseCap}${capAdd > 0 ? ` **+${fmtMoney(capAdd)}**` : ''}`
            : `**开空名义额** ${fmtMoney(shortNotional)} / 不限`
        );
      }
      for (const t of prices) {
        const st = limitStates.get(t.symbol);
        const long = positions.long.get(t.symbol) ?? 0;
        const short = positions.short.get(t.symbol) ?? 0;
        const isMain = t.symbol === MAIN_SYMBOL;
        if (!isMain && long <= 0 && short <= 0) continue;
        const label = isMain ? '大盘' : stockDisplayName(t.symbol, t.name);
        const quotaPart = st && st.quotaLimit > 0 ? `已用 ${st.quotaUsed}/${st.quotaLimit} 张（下次价格变动重置）` : '额度不限';
        const capPart = st && st.cap > 0 ? `持股上限 ${long}/${st.cap}` : '持股上限 不限';
        quotaLines.push(`**${label}**  ${quotaPart}· ${capPart}`);
      }
      // K线参数：最多 4 个标的，各附一张走势图；没生成过快照的跳过
      const chartOpts: string[] = [];
      for (const o of (interaction.data?.options ?? []) as any[]) {
        const optName = String(o?.name ?? '');
        if (!(optName.startsWith('k线') || optName.startsWith('K线') || optName.startsWith('走势图'))) continue;
        const v = String(o?.value ?? '').trim().toUpperCase();
        if (v && !chartOpts.includes(v)) chartOpts.push(v);
      }
      const chartEmbeds: any[] = [];
      for (const sym of chartOpts.slice(0, 4)) {
        try {
          const seq = await getChartSnapshotSeq(env.DB, gid, sym);
          if (!seq) continue;
          const t = prices.find((x) => x.symbol === sym);
          const label = t ? stockDisplayName(t.symbol, t.name) : sym;
          chartEmbeds.push({
            title: `${label} 走势`,
            image: { url: `${origin}/api/chart/${sym}.png?v=${seq}` },
            color: 0xed4245,
          });
        } catch (e) {
          console.error('[stock] chart embed error', sym, e);
        }
      }

      const desc = [
        ...prices.map((p) => `当前 ${stockDisplayName(p.symbol, p.name)} 价格：${fmtStock(p.price)}`),
        '',
        '当前买卖手续费：',
        (feeThreshold > 0
          ? `交易额超过 **${feeThreshold} 资历** 时，收取 **${effFee}%** 的手续费`
          : `交易额不限，统一收取 **${effFee}%** 的手续费`) + (feeDiscounted ? `（原**${fee}%**）` : ''),
        '',
        `__当期新闻：${newsText}__`,
        '',
        `[点这里](${stockUrl})打开详细走势图`,
        '',
        ...(vipTaxCard || vipTaxCut > 0 ? [`^${vipTaxCard ? vipTaxCard.name : 'VIP卡'}生效中，积累税减免**${vipTaxCut}%**^`] : []),
        `今日已获利：${fmtProfit(cum.day)}（累计档位 ${taxDayRate}%）`,
        `本周已获利：${fmtProfit(cum.week)}（累计档位 ${taxWeekRate}%）`,
        '',
        ...quotaLines,
        '',
        ...holdsLines,
      ].join('\n');
      return jsonResp({
        type: 4,
        data: {
          embeds: [{ title: '股票详情摘要', description: desc.slice(0, 4000), color: 0xed4245 }, ...chartEmbeds].slice(0, 10),
          flags: 64,
        },
      });
    } catch (e) {
      console.error('[interactions] 股票信息查询失败:', e);
      return jsonResp(ephemeral('行情查询失败，请稍后再试'));
    }
  }

  // /股票建仓（做多 / 做空）
  // 先回 defer 再执行：all 分支要十几次串行 D1 往返，超过 Discord 的 3 秒 ACK 红线。
  if (interaction.type === 2 && interaction.data?.name === '股票建仓') {
    const gid = interaction.guild_id || env.GUILD_ID || '';
    const userId = interaction.member?.user?.id || interaction.user?.id;
    if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
    {
      const rl = await checkStockTradeRate(env, interaction, gid, userId);
      if (!rl.ok) return jsonResp(ephemeral(rl.message || '操作太频繁，请稍后再试'));
    }
    const opts: any[] = interaction.data.options || [];
    const rawQty = String(opts.find((o) => o.name === '数量')?.value ?? '').trim();
    if (!/^all$/i.test(rawQty) && (!/^\d+$/.test(rawQty) || Number(rawQty) < 1)) {
      return jsonResp(ephemeral('数量须为正整数，或填 all 表示全部'));
    }
    if (!/^all$/i.test(rawQty) && Number(rawQty) > 1000000) {
      return jsonResp(ephemeral('数量过大'));
    }
    ctx.waitUntil(
      runStockOpen(env, interaction, gid, userId, opts).catch(async (e) => {
        console.error('[stock] open error:', e);
        await editOriginal(env, interaction, { content: '建仓失败：服务器内部错误，资金未变动，请稍后重试' });
      }),
    );
    return jsonResp({ type: 5, data: { flags: 64 } });
  }

  // /股票结算（做多卖出 / 做空平仓）
  if (interaction.type === 2 && interaction.data?.name === '股票结算') {
    const gid = interaction.guild_id || env.GUILD_ID || '';
    const userId = interaction.member?.user?.id || interaction.user?.id;
    if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
    {
      const rl = await checkStockTradeRate(env, interaction, gid, userId);
      if (!rl.ok) return jsonResp(ephemeral(rl.message || '操作太频繁，请稍后再试'));
    }
    const opts: any[] = interaction.data.options || [];
    const rawQty = String(opts.find((o) => o.name === '数量')?.value ?? '').trim();
    if (!/^all$/i.test(rawQty) && (!/^\d+$/.test(rawQty) || Number(rawQty) < 1)) {
      return jsonResp(ephemeral('数量须为正整数，或填 all 表示全部'));
    }
    if (!/^all$/i.test(rawQty) && Number(rawQty) > 1000000) {
      return jsonResp(ephemeral('数量过大'));
    }
    ctx.waitUntil(
      runStockSettle(env, interaction, gid, userId, opts).catch(async (e) => {
        console.error('[stock] settle error:', e);
        await editOriginal(env, interaction, { content: '结算失败：服务器内部错误，资金未变动，请稍后重试' });
      }),
    );
    return jsonResp({ type: 5, data: { flags: 64 } });
  }

  // /股票攻略
  if (interaction.type === 2 && interaction.data?.name === '股票攻略') {
    const gid = interaction.guild_id || env.GUILD_ID || '';
    const vars = await loadGuideVars(env, gid);
    const data = stockGuideData(0, vars);
    return jsonResp({ type: 4, data: { embeds: data.embeds, components: data.components, flags: 64 } });
  }

  // /股票观望
  if (interaction.type === 2 && interaction.data?.name === '股票观望') {
    const gid = interaction.guild_id || env.GUILD_ID || '';
    const userId = interaction.member?.user?.id || interaction.user?.id;
    if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
    const opts: any[] = interaction.data.options || [];
    const mode = String(opts.find((o) => o.name === '模式')?.value ?? '查看做空者');
    if (mode === '查看做空者') {
      const data = await stockWatchData(env, gid, 0);
      return jsonResp({ type: 4, data: { embeds: data.embeds, components: data.components, flags: 64 } });
    }
    const targetRaw = String(opts.find((o) => o.name === '被下注对象')?.value ?? '').trim();
    const amount = Number(opts.find((o) => o.name === '下注金额')?.value ?? 0);
    const stock = await resolveStockTarget(env.DB, gid, opts.find((o) => o.name === '股票类型')?.value);
    if (!stock) return jsonResp(ephemeral('股票类型不存在，可先用 /股票信息 查看当前可交易的股票类型'));
    const tm = targetRaw.match(/\d{15,25}/);
    if (!tm) return jsonResp(ephemeral('请填写被下注做空者的用户 ID 或 @提及'));
    const targetId = tm[0];
    const cfg = await getBetConfig(env.DB, gid);
    if (!(await claimInteraction(env, interaction.id, '股票观望'))) return jsonResp(ephemeral(DUPLICATE_MSG));
    const r = await placeBet(env, gid, userId, targetId, amount, cfg, stock.symbol);
    if (!r.ok) {
      await releaseInteraction(env, interaction.id);
      return jsonResp(ephemeral(r.message));
    }
    const lines = [
      `下注成功：对 <@${targetId}> 的 ${r.stockName} 下注 ${r.amount} 资历`,
      `若 ${r.settleMoves} 次价格波动后其整体浮亏 → 得 ${r.multiplier} 倍注金；整体浮盈 → 失去注金；若爆仓 → 与其它下注者瓜分其保证金`,
      `\`当前余额：${r.balance} 资历\``,
    ].join('\n');
    return jsonResp({ type: 4, data: { embeds: [{ title: '下注结果', description: lines.slice(0, 4000), color: 0xed4245 }], flags: 64 } });
  }

  // /供销社：农场商店（FS生产大队供销社农资部），仅资历支付，任何成员可用，仅自己可见
  if (interaction.type === 2 && interaction.data?.name === '供销社') {
    const gid = interaction.guild_id || env.GUILD_ID || '';
    const userId = interaction.member?.user?.id || interaction.user?.id;
    if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
    return deferEphemeralTask(env, interaction, ctx, 'farmshop/open', async () => {
      const opts: any[] = Array.isArray(interaction.data?.options) ? interaction.data.options : [];
      const val = (name: string): string => {
        const o = opts.find((x: any) => x?.name === name);
        return o && o.value !== undefined && o.value !== null ? String(o.value).trim() : '';
      };
      const shortcut = val('快捷访问');
      const type = val('类型');
      const rawQty = val('数量');
      // 任一快捷参数出现即进入批量交易模式；完全不传参数仍打开交互式商店
      if (shortcut || type || rawQty) {
        if (!shortcut) return { content: '使用快捷批量交易时请先选择「快捷访问」：粮食回收 或 种子', embeds: [], components: [] };
        const resolved = await resolveFarmShopQuickItem(env, gid, shortcut, type);
        if (!resolved.ok || !resolved.itemId) return { content: resolved.error || '无法识别快捷交易类型', embeds: [], components: [] };
        if (!rawQty) return { content: `请填写「数量」：${shortcut === '种子' ? '要购买的种子粒数' : '要完成的回收订单数'}（正整数），或输入 all 自动取最大可成交数量。`, embeds: [], components: [] };
        const parsed = parseFarmShopBulkQuery(rawQty);
        if (!parsed.ok) return { content: parsed.error || '数量格式不正确', embeds: [], components: [] };
        const r = await purchaseFarmShopBulk(env, gid, userId, resolved.itemId, rawQty);
        return { content: r.message.slice(0, 2000), embeds: [], components: [] };
      }
      const msg = await buildFarmShopMessage(env, gid, userId, 0);
      return { embeds: msg.embeds, components: msg.components };
    }, '供销社加载失败，请稍后重试');
  }

  // /农民之友：FS农场知识（主题色 embed，共 4 页，可翻页，仅自己可见）
  if (interaction.type === 2 && interaction.data?.name === '农民之友') {
    const gid = interaction.guild_id || env.GUILD_ID || '';
    if (!gid) return jsonResp(ephemeral('无法获取服务器信息'));
    return deferEphemeralTask(env, interaction, ctx, 'farmerfriend/open', async () => {
      const msg = await buildFarmerFriendPage(env, gid, 0);
      return { embeds: msg.embeds, components: msg.components };
    }, '农民之友加载失败，请稍后重试');
  }

  if (interaction.type === 2 && ['签到', '抽奖', '商店'].includes(interaction.data?.name)) {
    const cfg = await getSeniorityConfig(env.DB, interaction.guild_id || env.GUILD_ID || '');
    if (!(await hasSeniorityPermission(env, interaction, cfg))) return seniorityDeny(cfg);
    return await handleSeniorityCommand(env, interaction, ctx, interaction.data.name, cfg);
  }

  // /快速embed：任何成员可用，直接在指令所在频道公开发一条主题色 embed
  if (interaction.type === 2 && interaction.data?.name === '快速embed') {
    const eopts: any[] = interaction.data.options || [];
    const val = (name: string) => {
      const o = eopts.find((x: any) => x.name === name);
      return o && o.value !== undefined && o.value !== null ? String(o.value) : '';
    };
    const title = val('标题').trim();
    const body = val('正文').trim();
    const footer = val('引脚').trim();
    if (!title) return jsonResp(ephemeral('请填写「标题」'));
    if (Array.from(title).length > 256) return jsonResp(ephemeral('标题不能超过 256 个字符'));
    if (!body) return jsonResp(ephemeral('请填写「正文」'));
    if (Array.from(body).length > 4096) return jsonResp(ephemeral('正文不能超过 4096 个字符'));
    if (Array.from(footer).length > 2048) return jsonResp(ephemeral('引脚不能超过 2048 个字符'));
    // Discord 的斜杠文本选项不会自动把「@身份组名」转成提及；这里读取本服务器身份组列表，把正文里的 @角色名 换成 <@&ID>
    let bodyOut = body;
    if (env.BOT_TOKEN && body.includes('@')) {
      const roleGuildId = interaction.guild_id || env.GUILD_ID || '';
      if (roleGuildId) {
        try {
          const roleRes = await fetch(`${API}/guilds/${roleGuildId}/roles`, { headers: { Authorization: `Bot ${env.BOT_TOKEN}` } });
          if (roleRes.ok) {
            const roles = (await roleRes.json().catch(() => [])) as Array<{ id: string; name: string }>;
            const sorted = (Array.isArray(roles) ? roles : [])
              .filter((r) => r && r.id && r.name && r.name !== '@everyone')
              .sort((a, b) => b.name.length - a.name.length);
            for (const role of sorted) {
              const esc = role.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
              const re = new RegExp('@' + esc + '(?![\\p{L}\\p{N}_])', 'gu');
              bodyOut = bodyOut.replace(re, `<@&${role.id}>`);
            }
          }
        } catch (e) {
          console.error('[quickembed] convert role mentions error', e);
        }
      }
    }
    if (Array.from(bodyOut).length > 4096) return jsonResp(ephemeral('转换身份组提及后正文超过 4096 个字符，请缩短正文'));
    const embed: any = { title, description: bodyOut, color: 0xd0c782 };
    if (footer) embed.footer = { text: footer };
    // 提及只显示为提及样式，不触发任何提醒（用户 / 身份组 / everyone 都不 ping）
    return jsonResp({ type: 4, data: { embeds: [embed], allowed_mentions: { parse: [] } } });
  }

  // /这些指令都是什么意思：指令目录（ephemeral，每页 4 个；可在原消息翻页 / 查看详情 / 关闭）
  if (interaction.type === 2 && interaction.data?.name === '这些指令都是什么意思') {
    const msg = buildCommandHelpDirectory(0);
    return jsonResp({ type: 4, data: { embeds: msg.embeds, components: msg.components, flags: 64, allowed_mentions: { parse: [] } } });
  }


  // /拜访土地 对象:@xxx：拜访已认领土地的服务器成员，每次最多互动 4 次
  if (interaction.type === 2 && interaction.data?.name === '拜访土地') {
    const gid = interaction.guild_id || env.GUILD_ID || '';
    const userId = interaction.member?.user?.id || interaction.user?.id;
    if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
    const opts = Array.isArray(interaction.data?.options) ? interaction.data.options : [];
    const targetOpt = opts.find((o: any) => o?.name === '对象');
    const targetId = targetOpt && targetOpt.value != null ? String(targetOpt.value).trim() : '';
    if (!targetId) return jsonResp(ephemeral('请选择要拜访的服务器成员'));
    return deferEphemeralTask(env, interaction, ctx, 'farmvisit/open', async () => {
      const started = await startFarmVisit(env, gid, userId, targetId);
      if (!started.ok || !started.visit) return { content: started.message || '无法发起拜访', embeds: [], components: [] };
      const v = await buildFarmVisitView(env, gid, started.visit.id);
      if (!v) return { content: '拜访土地加载失败，请稍后重试', embeds: [], components: [] };
      return { embeds: v.embeds, components: v.components };
    }, '拜访土地加载失败，请稍后重试');
  }

  // /更换土地：未认领直接进入认领界面；已认领进入换地预览，确认后才扣 10 资历并清空作物
  if (interaction.type === 2 && interaction.data?.name === '更换土地') {
    const gid = interaction.guild_id || env.GUILD_ID || '';
    const userId = interaction.member?.user?.id || interaction.user?.id;
    if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
    return deferEphemeralTask(env, interaction, ctx, 'farm/reland-open', async () => {
      const player = await getFarmPlayer(env.DB, gid, userId);
      if (!player) {
        const v = buildFarmClaimView(env, 'yellow_land');
        return { embeds: v.embeds, components: v.components };
      }
      const v = await buildFarmRelandView(env, gid, userId);
      if (!v) return { content: '更换土地页面加载失败，请稍后重试', embeds: [], components: [] };
      return { embeds: v.embeds, components: v.components };
    }, '更换土地页面加载失败，请稍后重试');
  }

  // /离线模式：再输一次关闭并一次性结算；未满2小时奖励为无
  if (interaction.type === 2 && interaction.data?.name === '离线模式') {
    const gid = interaction.guild_id || env.GUILD_ID || '';
    const userId = interaction.member?.user?.id || interaction.user?.id;
    if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
    return deferEphemeralTask(env, interaction, ctx, 'farm/offline-toggle', async () => {
      const r = await toggleFarmOffline(env, gid, userId);
      return { content: r.message, embeds: [], components: [] };
    }, '离线模式操作失败，请稍后重试');
  }

  // /我的农场：未认领 → 认领土地预览界面；已认领 → 我的农场
  if (interaction.type === 2 && interaction.data?.name === '我的农场') {
    const gid = interaction.guild_id || env.GUILD_ID || '';
    const userId = interaction.member?.user?.id || interaction.user?.id;
    if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
    return deferEphemeralTask(env, interaction, ctx, 'farm/my-farm-open', async () => {
      const farmOpts = Array.isArray(interaction.data?.options) ? interaction.data.options : [];
      const exhibitOpt = farmOpts.find((o: any) => o?.name === '展品配置');
      let exhibitMsg = '';
      if (exhibitOpt && exhibitOpt.value != null && String(exhibitOpt.value) !== '') {
        const changed = await setGoldenExhibit(env, gid, userId, exhibitOpt.value);
        if (!changed.ok) return { content: changed.message, embeds: [], components: [] };
        exhibitMsg = changed.message;
      }
      const player = await getFarmPlayer(env.DB, gid, userId);
      if (player) {
        const land = getFarmLand(player.land) || FARM_LANDS[0];
        const [v, notices] = await Promise.all([
          buildFarmView(env, gid, userId, land),
          consumeFarmVisitNotices(env, gid, userId).catch(() => ''),
        ]);
        const content = [notices, exhibitMsg].filter(Boolean).join('\n');
        return { content, embeds: v.embeds, components: v.components };
      }
      const v = buildFarmClaimView(env, 'yellow_land');
      return { embeds: v.embeds, components: v.components };
    }, '农场加载失败，请稍后重试');
  }
  return jsonResp(ephemeral('未支持的命令'));
}
