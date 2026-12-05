/** Discord API 辅助（OAuth2 + 用户信息） */

const API = 'https://discord.com/api/v10';

export interface DiscordUser {
  id: string;
  username: string;
  global_name: string | null;
  avatar: string | null;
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

// ---------- Bot：服务器成员身份组操作 ----------

/** 移除成员身份组（DELETE /guilds/{guild}/members/{user}/roles/{role}） */
export async function removeMemberRole(
  botToken: string,
  guildId: string,
  userId: string,
  roleId: string
): Promise<{ ok: boolean; status: number }> {
  const res = await fetch(`${API}/guilds/${guildId}/members/${userId}/roles/${roleId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bot ${botToken}` },
  });
  if (!res.ok) console.error('[discord] removeMemberRole failed:', res.status, roleId);
  return { ok: res.ok, status: res.status };
}

/** 添加成员身份组（PUT /guilds/{guild}/members/{user}/roles/{role}） */
export async function addMemberRole(
  botToken: string,
  guildId: string,
  userId: string,
  roleId: string
): Promise<{ ok: boolean; status: number }> {
  const res = await fetch(`${API}/guilds/${guildId}/members/${userId}/roles/${roleId}`, {
    method: 'PUT',
    headers: { Authorization: `Bot ${botToken}` },
  });
  if (!res.ok) console.error('[discord] addMemberRole failed:', res.status, roleId);
  return { ok: res.ok, status: res.status };
}

/** 读取成员当前身份组集合（读不到/不在服务器返回 null） */
export async function getMemberRoles(botToken: string, guildId: string, userId: string): Promise<Set<string> | null> {
  const res = await fetch(`${API}/guilds/${guildId}/members/${userId}`, {
    headers: { Authorization: `Bot ${botToken}` },
  });
  if (!res.ok) return null;
  const m = (await res.json()) as { roles?: string[] };
  return new Set(m.roles || []);
}
