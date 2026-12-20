/** Discord API 辅助（OAuth2 + 用户信息 + Bot 身份组操作 + 统一请求封装） */

const API = 'https://discord.com/api/v10';

export interface DiscordUser {
  id: string;
  username: string;
  global_name: string | null;
  avatar: string | null;
}

/**
 * 统一 Discord API 请求：超时(10s) + 429(按 Retry-After) 与 5xx 有限重试。
 * 返回最终 Response（由调用方判定 ok）。网络异常在重试耗尽后抛出。
 */
export async function discordApi(
  method: string,
  path: string,
  opts: { botToken?: string; body?: unknown; headers?: Record<string, string> } = {}
): Promise<Response> {
  const url = path.startsWith('http') ? path : `${API}${path}`;
  const headers: Record<string, string> = { ...(opts.headers || {}) };
  if (opts.botToken) headers.Authorization = `Bot ${opts.botToken}`;
  let bodyInit: BodyInit | undefined;
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    bodyInit = JSON.stringify(opts.body) as BodyInit;
  }
  let attempt = 0;
  let lastErr: unknown;
  while (attempt < 4) {
    attempt++;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10000);
    try {
      const res = await fetch(url, { method, headers, body: bodyInit, signal: ctrl.signal });
      clearTimeout(timer);
      if (res.status === 429 || (res.status >= 500 && res.status <= 599)) {
        const ra = parseFloat(res.headers.get('Retry-After') || res.headers.get('X-RateLimit-Reset-After') || '');
        const wait = Number.isFinite(ra) ? Math.min(ra * 1000, 5000) : 400 * attempt;
        if (attempt < 4) { await new Promise((r) => setTimeout(r, wait)); continue; }
      }
      return res;
    } catch (e) {
      clearTimeout(timer);
      lastErr = e;
      if (attempt < 4) { await new Promise((r) => setTimeout(r, 400 * attempt)); continue; }
    }
  }
  throw lastErr ?? new Error('discordApi failed');
}

/** 构造 OAuth2 授权跳转 URL */
export function buildAuthorizeUrl(clientId: string, redirectUri: string, state: string): string {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'identify',
    state,
    prompt: 'none',
  });
  return `${API}/oauth2/authorize?${params.toString()}`;
}

/** 用授权码换取 access_token，并返回用户信息 */
export async function exchangeCode(
  clientId: string,
  clientSecret: string,
  code: string,
  redirectUri: string
): Promise<DiscordUser> {
  const res = await fetch(`${API}/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
    }),
  });
  if (!res.ok) {
    throw new Error(`Discord token exchange failed: ${res.status}`);
  }
  const data = (await res.json()) as { access_token: string };
  return fetchDiscordUser(data.access_token);
}

/** 获取当前登录用户信息 */
export async function fetchDiscordUser(token: string): Promise<DiscordUser> {
  const res = await fetch(`${API}/users/@me`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new Error(`Discord user fetch failed: ${res.status}`);
  }
  return res.json() as Promise<DiscordUser>;
}

/** 头像 URL（无头像返回 null） */
export function avatarUrl(u: { id: string; avatar: string | null }): string | null {
  if (!u.avatar) return null;
  const ext = u.avatar.startsWith('a_') ? 'gif' : 'png';
  return `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.${ext}?size=128`;
}

// ---------- Bot：服务器成员身份组操作（统一走 discordApi） ----------

/** 移除成员身份组 */
export async function removeMemberRole(
  botToken: string,
  guildId: string,
  userId: string,
  roleId: string
): Promise<{ ok: boolean; status: number }> {
  const res = await discordApi('DELETE', `/guilds/${guildId}/members/${userId}/roles/${roleId}`, { botToken });
  if (!res.ok) console.error('[discord] removeMemberRole failed:', res.status, roleId);
  return { ok: res.ok, status: res.status };
}

/** 添加成员身份组 */
export async function addMemberRole(
  botToken: string,
  guildId: string,
  userId: string,
  roleId: string
): Promise<{ ok: boolean; status: number }> {
  const res = await discordApi('PUT', `/guilds/${guildId}/members/${userId}/roles/${roleId}`, { botToken });
  if (!res.ok) console.error('[discord] addMemberRole failed:', res.status, roleId);
  return { ok: res.ok, status: res.status };
}

/** 读取成员当前身份组集合（读不到/不在服务器返回 null） */
export async function getMemberRoles(botToken: string, guildId: string, userId: string): Promise<Set<string> | null> {
  const res = await discordApi('GET', `/guilds/${guildId}/members/${userId}`, { botToken });
  if (!res.ok) return null;
  const m = (await res.json()) as { roles?: string[] };
  return new Set(m.roles || []);
}

/** 清除成员的禁言（Timeout） */
export async function clearMemberTimeout(botToken: string, guildId: string, userId: string): Promise<{ ok: boolean; status: number }> {
  const res = await discordApi('PATCH', `/guilds/${guildId}/members/${userId}`, {
    botToken,
    body: { communication_disabled_until: null },
  });
  if (!res.ok) console.error('[discord] clearMemberTimeout failed:', res.status);
  return { ok: res.ok, status: res.status };
}

/** 读取成员当前的禁言（Timeout）到期时间；无禁言时 until 为 null。 */
export async function getMemberTimeoutUntil(botToken: string, guildId: string, userId: string): Promise<{ ok: boolean; status: number; until: string | null }> {
  const res = await discordApi('GET', `/guilds/${guildId}/members/${userId}`, { botToken });
  if (!res.ok) return { ok: false, status: res.status, until: null };
  const m = (await res.json().catch(() => ({}))) as { communication_disabled_until?: string | null };
  return { ok: true, status: res.status, until: m.communication_disabled_until || null };
}

/** 设置成员的禁言（Timeout）到期时间（ISO8601）。 */
export async function setMemberTimeout(botToken: string, guildId: string, userId: string, untilIso: string): Promise<{ ok: boolean; status: number }> {
  const res = await discordApi('PATCH', `/guilds/${guildId}/members/${userId}`, {
    botToken,
    body: { communication_disabled_until: untilIso },
  });
  if (!res.ok) console.error('[discord] setMemberTimeout failed:', res.status);
  return { ok: res.ok, status: res.status };
}

/** 解除封禁 */
export async function unbanMember(botToken: string, guildId: string, userId: string): Promise<{ ok: boolean; status: number }> {
  const res = await discordApi('DELETE', `/guilds/${guildId}/bans/${userId}`, { botToken });
  if (!res.ok) console.error('[discord] unbanMember failed:', res.status);
  return { ok: res.ok, status: res.status };
}
