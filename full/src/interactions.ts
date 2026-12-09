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
  type SeniorityConfig,
} from './seniority';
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
        await patchOriginal(env, interaction, res.message);
      })().catch((e) => {
        console.error('[seniority] lottery error:', e);
        return patchOriginal(env, interaction, '抽奖处理异常，请稍后重试');
      })
    );
    return jsonResp({ type: 5, data: { flags: 64 } });
  }

  return jsonResp(ephemeral('未支持的命令'));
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

  if (interaction.type === 2 && ['签到', '抽奖', '商店', '资历'].includes(interaction.data?.name)) {
    const cfg = await getSeniorityConfig(env.DB, interaction.guild_id || env.GUILD_ID || '');
    if (!(await hasSeniorityPermission(env, interaction, cfg))) return seniorityDeny(cfg);
    return await handleSeniorityCommand(env, interaction, ctx, interaction.data.name, cfg);
  }

  return jsonResp(ephemeral('未支持的命令'));
}
