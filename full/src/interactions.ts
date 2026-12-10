/** Discord HTTP 交互端点：Slash 指令 /处罚（Ed25519 验签 + 真实处罚执行 + 留档） */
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
  type RedPacket,
  type WardrobeItem,
  type SeniorityConfig,
} from './seniority';
import { getStockSeries, getFeePercent, listStockNews, getBetConfig, STOCK_BASE } from './stock';
import { buySecurities, sellSecurities, getHoldings, openShort, closeShort, getShortQuantity } from './stocktrading';
import { listShortSellers, placeBet, settleBetsOnSelfClose } from './stockbet';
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
async function hasPunishPermission(env: Env, interaction: any, cfg: BotConfig): Promise<boolean> {
  const member = interaction.member;
  if (!member) return false;
  try {
    if ((BigInt(member.permissions ?? '0') & ADMINISTRATOR) !== 0n) return true;
  } catch { /* ignore */ }
  const allowedRoleIds = new Set<string>();
  if (cfg.admin_role_id) allowedRoleIds.add(cfg.admin_role_id);
  if (cfg.mod_role_id) allowedRoleIds.add(cfg.mod_role_id);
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
  try {
    await fetch(`${API}/webhooks/${interaction.application_id}/${interaction.token}/messages/@original`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: content.slice(0, 1900) }),
    });
  } catch (e) {
    console.error('[seniority] patch original error:', e);
  }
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
async function buildShopMessage(env: Env, guildId: string, userId: string, page: number): Promise<{ embeds: any[]; components: any[] }> {
  const all = await listShopItems(env.DB, guildId, true); // 仅启用，ORDER BY id ASC
  const total = all.length;
  const totalPages = Math.max(1, Math.ceil(total / SHOP_PAGE_SIZE));
  let p = Number.isInteger(page) ? page : 0;
  if (p < 0) p = 0;
  if (p > totalPages - 1) p = totalPages - 1;
  const start = p * SHOP_PAGE_SIZE;
  const pageItems = all.slice(start, start + SHOP_PAGE_SIZE);
  const balance = await getBalance(env.DB, guildId, userId);

  const descLines = pageItems.map((i, idx) => {
    const n = start + idx + 1;
    const limit = i.per_user_limit == null ? '不限购' : `每人限购 ${i.per_user_limit}`;
    const stock = i.stock == null ? '库存不限' : `库存 ${i.stock}`;
    if (i.item_type === 'INCOME_CARD') {
      const days = i.card_days > 0 ? `有效期 ${i.card_days} 天` : '长期有效';
      return `**${n}. ${i.name}**\n　类型：延迟收益卡 · 价格：${i.price} 资历 · 每日收益：${i.daily_income} 资历 · ${days} · ${stock} · ${limit}`;
    }
    const role = i.role_id ? ` · 身份组 <@&${i.role_id}>` : '';
    return `**${n}. ${i.name}**\n　价格：${i.price} 资历 · ${stock} · ${limit}${role}`;
  });
  const description = total === 0 ? '暂无可用商品' : descLines.join('\n\n');
  const embeds = [{
    title: '资历商店',
    description: description.slice(0, 4000),
    color: 0xd0c782,
    footer: { text: `第 ${p + 1}/${totalPages} 页 · 你的资历：${balance}` },
  }];

  const components: any[] = [];
  if (total > 0) {
    pageItems.forEach((i, idx) => {
      const n = start + idx + 1;
      const label = `购买 ${n}：${i.name}`.slice(0, 80);
      const row: any[] = [{ type: 2, style: 3, label, custom_id: `shop_buy:${i.id}:${p}`, disabled: i.stock != null && i.stock <= 0 }];
      if (idx === pageItems.length - 1) {
        row.push({ type: 2, style: 2, label: '上一页', custom_id: `shop_page:${p - 1}`, disabled: p <= 0 });
        row.push({ type: 2, style: 2, label: '下一页', custom_id: `shop_page:${p + 1}`, disabled: p >= totalPages - 1 });
      }
      components.push({ type: 1, components: row });
    });
  }
  return { embeds, components };
}

async function handleShopPage(env: Env, interaction: any): Promise<Response> {
  const m = /^shop_page:(-?\d+)$/.exec(interaction.data?.custom_id || '');
  if (!m) return jsonResp(ephemeral('未知操作'));
  const page = parseInt(m[1], 10);
  const guildId = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id;
  const msg = await buildShopMessage(env, guildId, userId, page);
  return jsonResp({ type: 7, data: { embeds: msg.embeds, components: msg.components } }); // UPDATE_MESSAGE
}

async function handleShopBuy(env: Env, interaction: any, ctx: ExecutionContext): Promise<Response> {
  const m = /^shop_buy:(\d+):(-?\d+)$/.exec(interaction.data?.custom_id || '');
  if (!m) return jsonResp(ephemeral('未知操作'));
  const itemId = parseInt(m[1], 10);
  const page = parseInt(m[2], 10);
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
        const res = await doPurchase(env, guildId, userId, itemId);
        resultMsg = res.message;
        announce = res.announce ?? null;
        if (res.wardrobeRole) {
          const mention = await commandMention(env, '荣誉柜');
          resultMsg += `\n已放入荣誉柜：<@&${res.wardrobeRole}> → ${mention}`;
        }
      } catch (e) {
        console.error('[shop] purchase error:', e);
        resultMsg = '购买处理失败，请稍后重试';
      }
      // 刷新当前页（编辑原消息；失败也刷新以清掉过期库存展示）
      try {
        const msg = await buildShopMessage(env, guildId, userId, page);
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

  if (name === '资历') {
    const bal = await getBalance(env.DB, guildId, userId);
    const ledger = (await getLedger(env.DB, guildId, userId, 10)) as Array<{ delta: number; reason: string; balance_after: number }>;
    const lines = ledger.map((l) => `${l.delta > 0 ? '+' : ''}${l.delta}　${l.reason}　（余额 ${l.balance_after}）`);
    return jsonResp(ephemeral((`你的资历：${bal}\n最近明细：\n` + (lines.join('\n') || '（暂无）')).slice(0, 1900)));
  }

  if (name === '抽奖') {
    const opts: any[] = interaction.data.options || [];
    const rawCount = opts.find((o) => o.name === 'count')?.value;
    let count = 1;
    if (rawCount !== undefined && rawCount !== null) {
      if (typeof rawCount !== 'number' || !Number.isInteger(rawCount) || rawCount < 1 || rawCount > 100) {
        return jsonResp(ephemeral('抽奖次数须为 1-100 的整数'));
      }
      count = rawCount;
    }
    ctx.waitUntil(
      (async () => {
        const res = await doLotteryBatch(env, guildId, userId, count);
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

// ---------- 红包 ----------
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
    return jsonResp(ephemeral(`手气不错，抢到 **${r.amount}** 资历（剩余 ${r.remaining} 个）`));
  }

  const p = await getRedPacket(env.DB, gid, packetId);
  if (!p) return jsonResp(ephemeral('红包不存在'));
  const claims = await listRedPacketClaims(env.DB, packetId);
  const lines = claims.length ? claims.map((c, i) => `${i + 1}. <@${c.user_id}> +${c.amount}${i === 0 ? '（手气王）' : ''}`).join('\n') : '暂无领取记录';
  return jsonResp({
    type: 4,
    data: {
      flags: 64,
      embeds: [
        {
          title: '红包领取详情',
          description: `**${p.remark}**\n个数 ${p.total_count} · 总金额 ${p.total_amount} · 已领 ${claims.length} · 剩余 ${p.remaining_count}`,
          color: 0xd0c782,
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
    return jsonResp({ type: 7, data: { embeds: data.embeds, components: data.components } });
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
  return jsonResp({ type: 7, data: { embeds: data.embeds, components: data.components } });
}

// ---------- 股票攻略（分页） ----------
const STOCK_GUIDE_PAGES: { title: string; body: string }[] = [
  {
    title: '股票全攻略 · 第 1/5 页 · 资历证券是什么',
    body: [
      '**资历**：你的通用货币，签到、抽奖、任务等获得，可在商店消费。',
      '',
      '**资历证券**：股票系统里的“标的物”，是用资历按当前“股价”兑换出来的持仓。',
      '',
      '**股价**：取股票走势图最新的一个点，单位是「资历/证券」，时不时会推进涨跌。',
      '',
      '**关系**：',
      '· 建仓（做多）= 用资历按当前股价买入证券；',
      '· 结算（卖出）= 把证券按当前股价卖回成资历；',
      '· 所以 资历 ↔ 资历证券 是**双向兑换**，兑换比例就是当时的股价。',
      '',
      '资历证券本身不计息，你的盈亏来自买入价与卖出价之间的股价差。',
    ].join('\n'),
  },
  {
    title: '股票全攻略 · 第 2/5 页 · 做多玩法',
    body: [
      '**做多 = 低买高卖赚差价。**',
      '',
      '**买入**：`/股票建仓 方向:做多 数量:N`',
      '· 花费 = 向上取整(N × 现价) 资历；**买入不收手续费**。',
      '',
      '**卖出**：`/股票结算 方向:做多 数量:N`',
      '· 成交额 = 向上取整(N × 现价)；',
      '· 手续费 = 向下取整(成交额 × 手续费%)；',
      '· 实际到账 = 成交额 − 手续费。',
      '',
      '股价上涨 → 你持有的证券更值钱，结算即盈利；股价下跌则亏损。',
      '',
      '例：现价 10.5 建仓 4 → 花费 42 资历；涨到 12 结算 4 → 成交额 48，手续费 5% 取 2，到账 46，净赚 4。',
    ].join('\n'),
  },
  {
    title: '股票全攻略 · 第 3/5 页 · 做空玩法',
    body: [
      '**做空 = 在高位借证券大量假卖出，跌了再真买入赚差价。**',
      '',
      '**开空**：`/股票建仓 方向:做空 数量:N`',
      '· 冻结保证金 = 向上取整(N × 现价 × 保证金比例%)（默认 100%）；',
      '· 另收开空手续费 = 向下取整(成交额 × 手续费%)。',
      '',
      '**平仓**：`/股票结算 方向:做空 数量:N`',
      '· 盈亏 = 向上取整((开仓价 − 现价) × 数量)，跌则赚、涨则亏；',
      '· 部分平仓按本次平仓数量收阶梯手续费（<3 / 3-10 / >10 三档），全部平仓免手续费；',
      '· 退还 = 释放保证金 + 盈亏 − 手续费，最低为 0。',
      '',
      '**强平**：每次推进后，若浮亏 ≥ 剩余保证金，自动整仓强平、退还 0。',
      '',
      '例：现价 10 开空 3，冻结保证金 30；跌到 8 全部平仓，盈亏 6，退还 36（净赚 6）。',
    ].join('\n'),
  },
  {
    title: '股票全攻略 · 第 4/5 页 · 观望模式',
    body: [
      '**观望 = 对做空者下注，赌他做空亏钱。**',
      '',
      '**查看做空者**：`/股票观望 模式:查看做空者`',
      '· 列出当前所有做空者：保证金、爆仓点、结算等待波次数、已下注人数；',
      '· 仅自己可见，每页 5 人，可翻页。',
      '· 爆仓点 = 该做空者全部空头仓位被强平的单股价格，价格涨到它就会爆仓。',
      '',
      '**下注**：`/股票观望 模式:观望下注 被下注对象:<做空者ID> 下注金额:N`',
      '· 下注用资历，金额须在后台设定的范围内；下注时立即冻结注金；',
      '· 每人最多同时对 2 个不同做空者下注，每个做空者限 1 注；不能给自己下注。',
      '',
      '**结算**：从下注起，经过 {moves} 次价格波动后结算。',
      '· 做空者整体浮亏 → 你获得 注金{mult}倍的奖金；',
      '· 做空者整体浮盈 → 你失去注金（注金转给该做空者）；',
      '· 做空者爆仓 → 其下注者按下注人数瓜分保证金；',
      '· 做空者提前自行全部平仓 → 按当时盈亏立即结算。',
      '',
      '例：赔率 {mult} 倍，你下注 20 对某做空者；{moves} 次价格波动后他整体浮亏 → 你到账 {example}（净赚 {profit}）。',
    ].join('\n'),
  },
  {
    title: '股票全攻略 · 第 5/5 页 · 手续费与结算',
    body: [
      '**手续费比例**：初始值 5%，会根据模拟行规在 1-100% 之间变化，可在 `/股票信息` 查看当前值。',
      '',
      '**手续费怎么收**：',
      '· 做多：建仓不收；卖出结算收 = 向下取整(成交额 × 比例)。',
      '· 做空：建仓收；平仓部分收阶梯手续费，全部平仓免收。',
      '',
      '**取整规则**：',
      '· 成交额、保证金：向上取整；',
      '· 手续费：向下取整；',
      '· 做空平仓盈亏：向上取整。',
      '',
      '**结算**：做多卖出、做空平仓都按当前最新股价即时结算到资历余额，并记入流水。',
      '',
      '小提示：股价任何时候都可能变，注意仓位与保证金，做空爆仓会亏掉该仓位保证金。',
      '',
      '||老实赚钱，很枯燥吧||',
    ].join('\n'),
  },
];

function stockGuideData(page: number, vars?: { moves?: number; mult?: number }): { embeds: any[]; components: any[] } {
  const total = STOCK_GUIDE_PAGES.length;
  let p = Number.isInteger(page) ? page : 0;
  if (p < 0) p = 0;
  if (p > total - 1) p = total - 1;
  const pg = STOCK_GUIDE_PAGES[p];
  const moves = vars?.moves && vars.moves > 0 ? vars.moves : 3;
  const mult = vars?.mult && vars.mult > 0 ? vars.mult : 2;
  const example = 20 * mult;
  const profit = example - 20;
  const body = pg.body
    .replace(/\{moves\}/g, String(moves))
    .replace(/\{mult\}/g, String(mult))
    .replace(/\{example\}/g, String(example))
    .replace(/\{profit\}/g, String(profit));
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

async function handleStockGuideButton(env: Env, interaction: any): Promise<Response> {
  const cid = String(interaction.data?.custom_id || '');
  const gid = interaction.guild_id || env.GUILD_ID || '';
  const m = /^stockguide:(-?\d+)$/.exec(cid);
  const page = m ? parseInt(m[1], 10) : 0;
  let vars: { moves?: number; mult?: number } | undefined;
  if (gid) {
    const cfg = await getBetConfig(env.DB, gid).catch(() => null);
    if (cfg) vars = { moves: cfg.settle_moves, mult: cfg.payout_multiplier };
  }
  const data = stockGuideData(page, vars);
  return jsonResp({ type: 7, data: { embeds: data.embeds, components: data.components } });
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
    return `${n}，<@${s.user_id}> 保证金：${s.margin}  爆仓点：${s.liquidation_price}\n\`下次结算盈亏时间：${cfg.settle_moves}次价格波动后 已下注人数：${s.bettors}\``;
  });
  const desc = blocks.length ? blocks.join('\n\n') : '当前没有人做空。';
  const embed = { title: '目前做空者', description: desc.slice(0, 4000), color: 0xed4245, footer: { text: `第 ${p + 1}/${totalPages} 页 · 共 ${total} 位做空者 · 赔率 ${cfg.payout_multiplier} 倍 · 下注范围 ${cfg.bet_min}-${cfg.bet_max}` } };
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
  return jsonResp({ type: 7, data: { embeds: data.embeds, components: data.components } });
}

// ---------- 入口 ----------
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

  // 自动补全（申诉记录选择）
  if (interaction.type === 4) {
    return await handleAppealAutocomplete(env, interaction);
  }

  // 按钮交互：商店购买/翻页 或 申诉投票
  if (interaction.type === 3) {
    const cid = interaction.data?.custom_id || '';
    if (cid.startsWith('rp_')) return await handleRedPacketButton(env, interaction, ctx);
    if (cid.startsWith('stockguide:')) return await handleStockGuideButton(env, interaction);
    if (cid.startsWith('stockwatch:')) return await handleStockWatchButton(env, interaction);
    if (cid.startsWith('wardrobe_')) return await handleWardrobeButton(env, interaction);
    if (cid.startsWith('shop_buy:')) return await handleShopBuy(env, interaction, ctx);
    if (cid.startsWith('shop_page:')) return await handleShopPage(env, interaction);
    return await handleAppealVote(env, interaction);
  }

  if (interaction.type === 2 && interaction.data?.name === '处罚') {
    const cfg = await getBotConfig(env.DB);
    if (!(await hasPunishPermission(env, interaction, cfg))) {
      return jsonResp(ephemeral('你没有使用 /处罚 的权限（需要「管理」或「版主」身份组）'));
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
    const cfg = await getSeniorityConfig(env.DB, gid);
    const remark = remarkRaw || pickDefaultRemark(cfg.red_packet_default_remarks);
    const day = businessDate(cfg.timezone || 'Asia/Shanghai');
    const r = await createRedPacket(env, gid, userId, userName, count, amount, remark, day, cfg);
    if (!r.ok) return jsonResp(ephemeral(r.message));
    const packetId = r.id as number;
    ctx.waitUntil(
      (async () => {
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
      })().catch((e) => {
        console.error('[redpacket] send error', e);
        return patchOriginal(env, interaction, '红包发送失败，请稍后重试');
      })
    );
    return jsonResp({ type: 5, data: {} });
  }

  // /股票信息：查询行情摘要
  const fmtStock = (v: unknown) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return '-';
    return String(Math.round(n * 10000) / 10000);
  };
  if (interaction.type === 2 && interaction.data?.name === '股票信息') {
    const gid = interaction.guild_id || env.GUILD_ID || '';
    const userId = interaction.member?.user?.id || interaction.user?.id;
    if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
    const [series, fee, news, holdings] = await Promise.all([
      getStockSeries(env.DB, gid),
      getFeePercent(env.DB, gid),
      listStockNews(env.DB, gid, 1),
      getHoldings(env, gid, userId),
    ]);
    const shortQty = await getShortQuantity(env, gid, userId);
    const last = series[series.length - 1] || { value: STOCK_BASE, delta: 0 };
    const prevPoint = series.length >= 2 ? series[series.length - 2] : null;
    const price = Number(last.value);
    const prevPrice = prevPoint ? Number(prevPoint.value) : price;
    const delta = Number(last.delta ?? 0);
    const deltaText = `${delta >= 0 ? '+' : ''}${fmtStock(delta)}`;
    const newsText = news && news.length ? news[0].content : '暂无';
    const origin = env.ORIGIN ?? 'https://fs.achenyan.xyz';
    const stockUrl = `${origin}/gupiao/`;
    const desc = [
      `当前资历证券价格：${fmtStock(price)}`,
      `上轮资历证券价格：${fmtStock(prevPrice)}`,
      `本次涨跌：${deltaText}`,
      '',
      `当前买卖手续费：${fee}%`,
      '',
      `__当期新闻：${newsText}__`,
      '',
      `[点这里](${stockUrl})打开详细走势图`,
    ].join('\n');
    return jsonResp({
      type: 4,
      data: {
        embeds: [{ title: '股票详情摘要', description: desc.slice(0, 4000), color: 0xed4245, footer: { text: `你当前持有：做多：${holdings} 证券  做空：${shortQty} 证券` } }],
        flags: 64,
      },
    });
  }

  // /股票建仓（做多 / 做空）
  if (interaction.type === 2 && interaction.data?.name === '股票建仓') {
    const gid = interaction.guild_id || env.GUILD_ID || '';
    const userId = interaction.member?.user?.id || interaction.user?.id;
    if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
    const opts: any[] = interaction.data.options || [];
    const direction = String(opts.find((o) => o.name === '方向')?.value ?? '做多');
    const qty = Number(opts.find((o) => o.name === '数量')?.value ?? 0);
    if (direction === '做空') {
      const r = await openShort(env, gid, userId, qty);
      if (!r.ok) return jsonResp(ephemeral(r.message));
      const feeLine = r.fee && r.fee > 0 ? `保证金 ${r.margin} 资历 · 手续费 ${r.fee}` : `保证金 ${r.margin} 资历`;
      const lines = [
        `做空成功：开空 ${r.quantity} 证券`,
        feeLine,
        `\`当前余额：${r.balance} 资历 · 空头持仓：${r.shortQuantity} 证券\``,
      ].join('\n');
      return jsonResp({ type: 4, data: { embeds: [{ title: '做空结果', description: lines.slice(0, 4000), color: 0xed4245 }], flags: 64 } });
    }
    const r = await buySecurities(env, gid, userId, qty);
    if (!r.ok) return jsonResp(ephemeral(r.message));
    const lines = [
      `建仓成功：买入 ${r.quantity} 证券`,
      `花费 ${r.amount} 资历`,
      '（买入不收手续费）',
      `\`当前余额：${r.balance} 资历 · 持有：${r.holdings} 证券\``,
    ].join('\n');
    return jsonResp({ type: 4, data: { embeds: [{ title: '建仓结果', description: lines.slice(0, 4000), color: 0xed4245 }], flags: 64 } });
  }

  // /股票结算（做多卖出 / 做空平仓）
  if (interaction.type === 2 && interaction.data?.name === '股票结算') {
    const gid = interaction.guild_id || env.GUILD_ID || '';
    const userId = interaction.member?.user?.id || interaction.user?.id;
    if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
    const opts: any[] = interaction.data.options || [];
    const direction = String(opts.find((o) => o.name === '方向')?.value ?? '做多');
    const qty = Number(opts.find((o) => o.name === '数量')?.value ?? 0);
    if (direction === '做空') {
      const r = await closeShort(env, gid, userId, qty);
      if (!r.ok) return jsonResp(ephemeral(r.message));
      if ((r.shortQuantity ?? 0) === 0) {
        await settleBetsOnSelfClose(env, gid, userId, Number(r.pnl ?? 0)).catch(() => null);
      }
      const pnl = Number(r.pnl ?? 0);
      const pnlText = `${pnl >= 0 ? '+' : ''}${pnl}`;
      const feeText = r.fee && r.fee > 0 ? `手续费 ${r.fee}（${r.feeRate}%，部分平仓）` : '手续费 0（全平免收）';
      const lines = [
        `结算成功：平掉空头 ${r.quantity} 证券`,
        `盈亏 ${pnlText} 资历 · ${feeText} · 退还 ${r.refund} 资历`,
        r.liquidated ? '（浮亏已达保证金，按爆仓处理，退还 0）' : '',
        `\`当前余额：${r.balance} 资历 · 空头持仓：${r.shortQuantity} 证券\``,
      ].filter(Boolean).join('\n');
      return jsonResp({ type: 4, data: { embeds: [{ title: '结算结果', description: lines.slice(0, 4000), color: 0xed4245 }], flags: 64 } });
    }
    const r = await sellSecurities(env, gid, userId, qty);
    if (!r.ok) return jsonResp(ephemeral(r.message));
    const lines = [
      `结算成功：卖出 ${r.quantity} 证券`,
      `成交额 ${r.base} 资历 - 手续费 ${r.fee}（${r.feePercent}%）= 实际到账 ${r.amount} 资历`,
      `\`当前余额：${r.balance} 资历 · 持有：${r.holdings} 证券\``,
    ].join('\n');
    return jsonResp({ type: 4, data: { embeds: [{ title: '结算结果', description: lines.slice(0, 4000), color: 0xed4245 }], flags: 64 } });
  }

  // /股票攻略
  if (interaction.type === 2 && interaction.data?.name === '股票攻略') {
    const gid = interaction.guild_id || env.GUILD_ID || '';
    let vars: { moves?: number; mult?: number } | undefined;
    if (gid) {
      const cfg = await getBetConfig(env.DB, gid).catch(() => null);
      if (cfg) vars = { moves: cfg.settle_moves, mult: cfg.payout_multiplier };
    }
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
    const tm = targetRaw.match(/\d{15,25}/);
    if (!tm) return jsonResp(ephemeral('请填写被下注做空者的用户 ID 或 @提及'));
    const targetId = tm[0];
    const cfg = await getBetConfig(env.DB, gid);
    const r = await placeBet(env, gid, userId, targetId, amount, cfg);
    if (!r.ok) return jsonResp(ephemeral(r.message));
    const lines = [
      `下注成功：对 <@${targetId}> 下注 ${r.amount} 资历`,
      `若 ${r.settleMoves} 次价格波动后其整体浮亏 → 得 ${r.multiplier} 倍注金；整体浮盈 → 失去注金；若爆仓 → 与其它下注者瓜分其保证金`,
      `\`当前余额：${r.balance} 资历\``,
    ].join('\n');
    return jsonResp({ type: 4, data: { embeds: [{ title: '下注结果', description: lines.slice(0, 4000), color: 0xed4245 }], flags: 64 } });
  }

  if (interaction.type === 2 && ['签到', '抽奖', '商店', '资历'].includes(interaction.data?.name)) {
    const cfg = await getSeniorityConfig(env.DB, interaction.guild_id || env.GUILD_ID || '');
    if (!(await hasSeniorityPermission(env, interaction, cfg))) return seniorityDeny(cfg);
    return await handleSeniorityCommand(env, interaction, ctx, interaction.data.name, cfg);
  }

  return jsonResp(ephemeral('未支持的命令'));
}
