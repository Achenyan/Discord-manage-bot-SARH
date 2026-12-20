/** Discord HTTP 交互端点：Slash 指令 /处罚（Ed25519 验签 + 真实处罚执行 + 留档） */
import { grantAppealRole, revokeAppealRole } from './appealrole';
import { getChartSnapshotSeq } from './chart-snap';
import { handleStockGuideButton, handleStockTargetAutocomplete, loadGuideVars, stockDisplayName, stockGuideData } from './discord/handlers/stock-guide';
import { handleAppealAutocomplete, handleAppealCommand, handleAppealVote } from './discord/handlers/appeals';
import { buildWardrobeData, getGuildOwnerId, handleRedPacketButton, handleWardrobeButton, redPacketEmbed } from './discord/handlers/red-packets-wardrobe';
import { COMMAND_HELP } from './command-help';
import { formatJin, getChickenShit, listChickenShitLedger } from './currency';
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
  modDb,
  setAppealMessage,
  tallyAppealVotes,
  upsertUser,
  type BotConfig,
} from './db';
import { addMemberRole, clearMemberTimeout, getMemberRoles, removeMemberRole, unbanMember } from './discord';
import { storeEvidence } from './evidence';
import { handleFarmExhibitAutocomplete, handleFarmShopBulkAutocomplete } from './farm/discord/autocomplete';
import { handleFarmerFriendButton } from './farm/discord/farm-actions';
import { handleFarmButton } from './farm/discord/farm-buttons';
import { handleFarmShopBuy, handleFarmShopFilter, handleFarmShopPage } from './farm/discord/shop-buttons';
import { handleFarmHomeSlash, handleFarmOfflineSlash, handleFarmRelandSlash, handleFarmShopSlash, handleFarmVisitSlash, handleFarmerFriendSlash } from './farm/discord/slash-commands';
import { handleFarmTechTreeComponent, handleFarmTechTreeSlash } from './farm/discord/tech-tree-commands';
import { handleFarmWorkshopComponent, handleFarmWorkshopSlash } from './farm/discord/workshop-commands';
import { handleFarmVisitHistoryButton, handleFarmVisitHistorySlash } from './farm/discord/visit-history';
import { handleFarmVisitButton } from './farm/discord/visit-buttons';
import { DUPLICATE_MSG, claimInteraction, releaseInteraction } from './idempotency';
import { API, SHOP_PAGE_ITEMS, commandMention, editOriginal, ephemeral, jsonResp, postAnnounce, postFollowupMessage, splitNameEmoji, truncateComponentLabel } from './interaction-kit';
import { listProps } from './props';
import { buildMyPropsMessage, handleMyPropsAutocomplete, handleMyPropsButton, handleMyPropsContextComponent, handleUsePropContextCommand, useMyProp } from './props-command';
import {
  applyRoleGrant,
  buildNoticeContent,
  businessDate,
  createRedPacket,
  doCheckin,
  doLotteryBatch,
  doPurchase,
  earn,
  equipWardrobeItem,
  getBalance,
  getEquippedItem,
  getLedger,
  getRedPacket,
  getSeniorityConfig,
  grabRedPacket,
  hasSeniorityPermission,
  listRedPacketClaims,
  listShopItems,
  listWardrobe,
  pickDefaultRemark,
  setRedPacketMessage,
  syncWardrobeFromMember,
  type RedPacket,
  type SeniorityConfig,
  type WardrobeItem
} from './seniority';
import { FS_SYMBOL, MAIN_NAME, MAIN_SYMBOL, getBetConfig, getExposureConfig, getFeePercent, getFeeThreshold, getMainRoundQtyLimit, getShortConfig, getSymbolPriceMap, getTaxConfig, listSectors, listStockNews, listStockNewsPage, listStockTargets, resolveStockTarget, taxRateAt, taxTiersText } from './stock';
import { listShortSellers, placeBet, settleBetsOnSelfClose } from './stockbet';
import { listStockShopItems, purchaseStockShopItem, stockShopSymbolName } from './stockshop';
import { buySecurities, closeShort, getRealizedCumulative, getSymbolLimitStates, getUserStockPositions, maxAffordableBuy, maxAffordableShort, maxCloseQuantity, maxSellQuantity, openShort, sellSecurities, type SymbolLimitState } from './stocktrading';
import type { Env, PunishmentItem } from './types';
import { getActiveVip, listActiveVipCards, vipEffectParts, vipLimitText } from './vip';
const ADMINISTRATOR = 0x8n;

const fmtNum = (v: unknown) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return '0';
  return String(Math.round(n * 100) / 100);
};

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
    const created = await insertPunishment(modDb(env), {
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


// ---------- 资历系统：指令与交互 ----------
async function patchOriginal(env: Env, interaction: any, content: string): Promise<void> {
  await editOriginal(env, interaction, { content: content.slice(0, 1900) });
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
    if (cid.startsWith('propctx:')) return await handleMyPropsContextComponent(env, interaction, ctx);
    if (cid.startsWith('myprops:')) return await handleMyPropsButton(env, interaction);
    if (cid.startsWith('stockclose:')) return await handleStockCloseButton(env, interaction);
    if (cid.startsWith('stockshop_buy:')) return await handleStockShopBuy(env, interaction, ctx);
    if (cid.startsWith('stockshop_page:')) return await handleStockShopPage(env, interaction);
    if (cid.startsWith('farm_')) return await handleFarmButton(env, interaction, ctx);
    if (cid.startsWith('visitfarm_')) return await handleFarmVisitButton(env, interaction, ctx);
    if (cid.startsWith('farm_visit_history:')) return await handleFarmVisitHistoryButton(env, interaction, ctx);
    if (cid.startsWith('cmdhelp_')) return await handleCommandHelpButton(env, interaction);
    if (cid.startsWith('farmerfriend_page:')) return await handleFarmerFriendButton(env, interaction, ctx);
    if (cid.startsWith('shop_filter:')) return await handleShopFilter(env, interaction);
    if (cid.startsWith('shop_buy:')) return await handleShopBuy(env, interaction, ctx);
    if (cid.startsWith('shop_page:')) return await handleShopPage(env, interaction);
    if (cid.startsWith('farmshop_filter:')) return await handleFarmShopFilter(env, interaction, ctx);
    if (cid.startsWith('farmshop_page:')) return await handleFarmShopPage(env, interaction, ctx);
    if (cid.startsWith('farmshop_buy:')) return await handleFarmShopBuy(env, interaction, ctx);
    if (cid.startsWith('techtree_')) return await handleFarmTechTreeComponent(env, interaction, ctx);
    if (cid.startsWith('workshop_')) return await handleFarmWorkshopComponent(env, interaction, ctx);
    return await handleAppealVote(env, interaction);
  }

  // 右键用户 → 应用 → 使用道具（USER 上下文命令）：打开仅本人可见的快捷道具面板
  if (interaction.type === 2 && interaction.data?.type === 2 && interaction.data?.name === '使用道具') {
    return await handleUsePropContextCommand(env, interaction, ctx);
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
          const r = await createRedPacket(env, gid, userId, userName, count, amount, remark, day, cfg, isOwner, withJishi, String(interaction.id || ''));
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
      // “已获利”= 累计已实现净利润；税率显示的是下一元所处的边际档（分段计税时每段分别适用对应税率）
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
        `今日已获利：${fmtProfit(cum.day)}（下一元边际税率 ${taxDayRate}%）`,
        `本周已获利：${fmtProfit(cum.week)}（下一元边际税率 ${taxWeekRate}%）`,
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
  if (interaction.type === 2 && interaction.data?.name === '供销社') return await handleFarmShopSlash(env, interaction, ctx);

    // /农民之友：FS农场知识（主题色 embed，共 9 页，可翻页，仅自己可见）
  if (interaction.type === 2 && interaction.data?.name === '农民之友') return await handleFarmerFriendSlash(env, interaction, ctx);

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
  if (interaction.type === 2 && interaction.data?.name === '拜访土地') return await handleFarmVisitSlash(env, interaction, ctx);
  if (interaction.type === 2 && interaction.data?.name === '拜访历史') return await handleFarmVisitHistorySlash(env, interaction, ctx);

  // /更换土地：未认领直接进入认领界面；已认领进入换地预览，确认后才扣 10 资历并清空作物
  if (interaction.type === 2 && interaction.data?.name === '更换土地') return await handleFarmRelandSlash(env, interaction, ctx);

  // /离线模式：再输一次关闭并一次性结算；未满2小时奖励为无
  if (interaction.type === 2 && interaction.data?.name === '离线模式') return await handleFarmOfflineSlash(env, interaction, ctx);
  if (interaction.type === 2 && interaction.data?.name === '科技树') return await handleFarmTechTreeSlash(env, interaction, ctx);
  if (interaction.type === 2 && interaction.data?.name === '农场作坊') return await handleFarmWorkshopSlash(env, interaction, ctx);

  // /我的农场：未认领 → 认领土地预览界面；已认领 → 我的农场
  if (interaction.type === 2 && interaction.data?.name === '我的农场') return await handleFarmHomeSlash(env, interaction, ctx);
  return jsonResp(ephemeral('未支持的命令'));
}
