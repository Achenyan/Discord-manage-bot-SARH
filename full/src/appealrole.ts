/** 申诉资格身份组的授予/移除与定时对账 */
import { addAppealGrant, getBotConfig, listAppealEligibleUsers, listAppealGrants, modDb, removeAppealGrant } from './db';
import { addMemberRole, removeMemberRole } from './discord';
import type { BotConfig } from './db';
import type { Env } from './types';

const ID_RE = /^\d{6,25}$/;

/** 立即授予申诉资格（处罚为警告/拔除身份组时调用） */
export async function grantAppealRole(env: Env, cfg: BotConfig, userId: string): Promise<void> {
  if (!cfg.appeal_role_id || !env.BOT_TOKEN || !env.GUILD_ID || !ID_RE.test(userId)) return;
  const r = await addMemberRole(env.BOT_TOKEN, env.GUILD_ID, userId, cfg.appeal_role_id);
  if (r.ok) await addAppealGrant(modDb(env), userId);
}

/** 立即移除申诉资格（发起申诉进入冷却时调用） */
export async function revokeAppealRole(env: Env, cfg: BotConfig, userId: string): Promise<void> {
  if (!cfg.appeal_role_id || !env.BOT_TOKEN || !env.GUILD_ID || !ID_RE.test(userId)) return;
  const r = await removeMemberRole(env.BOT_TOKEN, env.GUILD_ID, userId, cfg.appeal_role_id);
  // 仅当确实移除成功（或成员已不存在 404）才清账，否则保留待下次对账重试
  if (r.ok || r.status === 404) await removeAppealGrant(modDb(env), userId);
}

/**
 * 定时对账（Cron 调用）：
 * - 应持有资格的用户（有生效中警告/拔除身份组 且 本月未申诉）→ 补发
 * - 不该持有的（处罚失效/已结束/已申诉进入冷却）→ 移除
 */
export async function syncAppealRoles(env: Env): Promise<{ added: number; removed: number }> {
  const cfg = await getBotConfig(env.DB);
  const roleId = cfg.appeal_role_id;
  if (!roleId || !env.BOT_TOKEN || !env.GUILD_ID) return { added: 0, removed: 0 };
  const desired = new Set(await listAppealEligibleUsers(modDb(env)));
  const current = new Set(await listAppealGrants(modDb(env)));
  let added = 0;
  let removed = 0;
  for (const userId of current) {
    if (!desired.has(userId)) {
      const r = await removeMemberRole(env.BOT_TOKEN, env.GUILD_ID, userId, roleId);
      if (r.ok || r.status === 404) {
        await removeAppealGrant(modDb(env), userId);
        removed++;
      }
    }
  }
  for (const userId of desired) {
    if (!current.has(userId) && ID_RE.test(userId)) {
      const r = await addMemberRole(env.BOT_TOKEN, env.GUILD_ID, userId, roleId);
      if (r.ok) {
        await addAppealGrant(modDb(env), userId);
        added++;
      }
    }
  }
  if (added || removed) console.log(`[appealrole] added ${added}, removed ${removed}`);
  return { added, removed };
}
