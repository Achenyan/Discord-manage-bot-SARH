/** Discord HTTP 交互端点：Slash 指令 /处罚（Ed25519 验签 + 真实处罚执行 + 留档） */
import { addAudit, getBotConfig, insertPunishment, upsertUser, type BotConfig } from './db';
import { addMemberRole, removeMemberRole } from './discord';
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
    roles.filter((r) => r.name === modName || r.name.includes(modName)).forEach((r) => allowedRoleIds.add(r.id));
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
      const removed: string[] = [];
      const notes: string[] = [];
      let addedRole: string | null = null;
      for (let i = 0; i < removeRoles.length; i++) {
        const r = await removeMemberRole(t!, g!, userId, removeRoles[i]);
        if (r.ok) { removed.push(removeRoles[i]); notes.push(`移除身份组${i + 1}成功`); }
        else notes.push(`移除身份组${i + 1}失败(${r.status})`);
      }
      if (grantRole) {
        const r = await addMemberRole(t!, g!, userId, grantRole);
        if (r.ok) { addedRole = grantRole; notes.push('添加违例者身份组成功'); }
        else notes.push(`添加违例者身份组失败(${r.status})`);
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
  const actor = interaction.member?.user || {};
  const actorId = actor.id ?? '0';
  const actorName = interaction.member?.nick || actor.global_name || actor.username || '未知管理员';
  const targetId = p.userId!;
  const tu = interaction.data?.resolved?.users?.[targetId];
  const targetName = tu?.global_name || tu?.username || targetId;

  let actionNote = '';
  let actionRes: ActionResult | null = null;
  try {
    actionRes = await executeAction(env, p, targetId, cfg);
    actionNote = actionRes.note;
  } catch (e) {
    actionNote = '执行失败：' + String(e);
    console.error('[interactions] action error:', e);
  }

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
  } catch (e) {
    console.error('[interactions] db error:', e);
  }

  let archiveOk = false;
  try {
    const origin = env.ORIGIN ?? 'https://fs.achenyan.xyz';
    const typeDuration = `${p.type}${p.type === '封禁' ? '' : p.durationText || ''}`;
    const content = `处罚留档：<@${targetId}> 因${p.reason || '（无）'}，${typeDuration}，望各位引以为戒，具体处罚请打开[处罚公示栏](${origin})查看`;
    const body: any = { content, allowed_mentions: { parse: ['users'] } };
    if (p.imageUrl) body.embeds = [{ image: { url: p.imageUrl } }];
    const res = await fetch(`${API}/channels/${channelId}/messages`, {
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

  return jsonResp(ephemeral('未支持的命令'));
}
