/** Bot 状态检查：只读，实际调用 Discord API 验证 Token 与服务器可达性 */
import { json } from '../auth';
import type { Env } from '../types';

const API = 'https://discord.com/api/v10';

export async function handleBotStatus(_request: Request, env: Env): Promise<Response> {
  if (!env.BOT_TOKEN || !env.GUILD_ID) {
    return json({ configured: false, tokenValid: false, guildAccessible: false, reason: 'BOT_TOKEN 或 GUILD_ID 未配置' });
  }
  let tokenValid = false;
  let guildAccessible = false;
  let bot: { id: string; username: string } | null = null;
  let permissions: { administrator: boolean; manageRoles: boolean } | null = null;
  let error: string | null = null;
  try {
    const meRes = await fetch(`${API}/users/@me`, { headers: { Authorization: `Bot ${env.BOT_TOKEN}` } });
    if (meRes.ok) {
      const me = (await meRes.json()) as { id: string; username: string; bot?: boolean };
      tokenValid = true;
      bot = { id: me.id, username: me.username };
    } else {
      error = `token check failed: ${meRes.status}`;
    }
    if (tokenValid && bot) {
      const gRes = await fetch(`${API}/guilds/${env.GUILD_ID}`, { headers: { Authorization: `Bot ${env.BOT_TOKEN}` } });
      guildAccessible = gRes.ok;
      if (!gRes.ok) error = (error ? error + '; ' : '') + `guild check failed: ${gRes.status}`;
      if (gRes.ok) {
        const [memberRes, rolesRes] = await Promise.all([
          fetch(`${API}/guilds/${env.GUILD_ID}/members/${bot.id}`, { headers: { Authorization: `Bot ${env.BOT_TOKEN}` } }),
          fetch(`${API}/guilds/${env.GUILD_ID}/roles`, { headers: { Authorization: `Bot ${env.BOT_TOKEN}` } }),
        ]);
        if (memberRes.ok && rolesRes.ok) {
          const member = (await memberRes.json()) as { roles: string[] };
          const roles = (await rolesRes.json()) as { id: string; permissions: string }[];
          const memberRoleIds = new Set(member.roles);
          let combined = 0n;
          for (const r of roles) {
            if (r.id === env.GUILD_ID || memberRoleIds.has(r.id)) combined |= BigInt(r.permissions);
          }
          const ADMINISTRATOR = 0x8n;
          const MANAGE_ROLES = 0x10000000n;
          permissions = {
            administrator: (combined & ADMINISTRATOR) !== 0n,
            manageRoles: (combined & MANAGE_ROLES) !== 0n,
          };
        }
      }
    }
  } catch (e) {
    error = String(e);
  }
  return json({ configured: true, tokenValid, guildAccessible, bot, permissions, error });
}
