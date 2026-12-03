/** 服务器权限检测：判断登录用户是否拥有足够的管理权限（用于自动注册管理员） */
import type { Env } from './types';

const API = 'https://discord.com/api/v10';

// 管理类权限位（Discord permission flags）
const MANAGE_BITS: bigint[] = [
  0x2n, // KICK_MEMBERS 踢出成员
  0x4n, // BAN_MEMBERS 封禁成员
  0x10n, // MANAGE_CHANNELS 管理频道
  0x20n, // MANAGE_GUILD 管理服务器
  0x80n, // VIEW_AUDIT_LOG 查看审计日志
  0x2000n, // MANAGE_MESSAGES 管理消息
  0x8000000n, // MANAGE_NICKNAMES 管理昵称
  0x10000000n, // MANAGE_ROLES 管理身份组
  0x20000000n, // MANAGE_WEBHOOKS 管理 Webhook
  0x40000000n, // MANAGE_GUILD_EXPRESSIONS 管理表情
  0x200000000n, // MANAGE_EVENTS 管理活动
  0x400000000n, // MANAGE_THREADS 管理帖子
  0x10000000000n, // MODERATE_MEMBERS 禁言成员
];
const ADMINISTRATOR = 0x8n;

/**
 * 检测用户在指定服务器中是否拥有管理权限：
 * - 拥有 ADMINISTRATOR（最高权限）→ 直接通过
 * - 合并该用户所有身份组权限后，管理类权限超过 5 项 → 通过
 * - Bot Token / 服务器 ID 未配置、请求失败 → 不通过
 */
export async function hasManagePermission(env: Env, userId: string): Promise<boolean> {
  if (!env.BOT_TOKEN || !env.GUILD_ID) return false;
  try {
    // 1. 获取成员信息（该用户的身份组列表）
    const memberRes = await fetch(`${API}/guilds/${env.GUILD_ID}/members/${userId}`, {
      headers: { Authorization: `Bot ${env.BOT_TOKEN}` },
    });
    if (!memberRes.ok) {
      console.error('[guildcheck] member fetch failed:', memberRes.status);
      return false;
    }
    const member = (await memberRes.json()) as { roles: string[] };
    const roleIds = new Set(member.roles);

    // 2. 获取服务器全部身份组（含权限位）
    const rolesRes = await fetch(`${API}/guilds/${env.GUILD_ID}/roles`, {
      headers: { Authorization: `Bot ${env.BOT_TOKEN}` },
    });
    if (!rolesRes.ok) {
      console.error('[guildcheck] roles fetch failed:', rolesRes.status);
      return false;
    }
    const roles = (await rolesRes.json()) as { id: string; permissions: string }[];

    // 3. 合并该用户所有身份组权限（包含 @everyone 的默认权限）
    let combined = 0n;
    for (const r of roles) {
      if (r.id === env.GUILD_ID || roleIds.has(r.id)) {
        combined |= BigInt(r.permissions);
      }
    }

    // 拥有 ADMINISTRATOR（Discord 最高权限）直接通过
    if ((combined & ADMINISTRATOR) !== 0n) return true;

    // 统计管理类权限数量，超过 5 项通过
    let count = 0;
    for (const bit of MANAGE_BITS) {
      if ((combined & bit) !== 0n) count++;
    }
    console.log(`[guildcheck] user ${userId} manage permission count: ${count}`);
    return count > 5;
  } catch (e) {
    console.error('[guildcheck] error:', e);
    return false;
  }
}
