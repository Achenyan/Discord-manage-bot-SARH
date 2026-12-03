/** 拔除身份组到期/结束/撤销后的自动恢复（由 Cron 定时触发） */
import { addMemberRole, removeMemberRole } from './discord';
import { listDueUnroleRestores, markItemRestored } from './db';
import type { Env } from './types';

export async function processDueRestores(env: Env): Promise<{ processed: number }> {
  if (!env.BOT_TOKEN || !env.GUILD_ID) return { processed: 0 };
  const due = await listDueUnroleRestores(env.DB);
  let processed = 0;
  for (const d of due) {
    const addRoles = (d.restore_roles || '').split(',').map((s) => s.trim()).filter(Boolean);
    const removeRole = d.added_role || '';
    try {
      for (const roleId of addRoles) {
        await addMemberRole(env.BOT_TOKEN, env.GUILD_ID, d.user_id, roleId);
      }
      if (removeRole) {
        await removeMemberRole(env.BOT_TOKEN, env.GUILD_ID, d.user_id, removeRole);
      }
    } catch (e) {
      console.error('[restore] error for item', d.item_id, e);
    }
    // 无论成功失败都标记，避免永久失败项被反复重试；失败会在日志中记录
    await markItemRestored(env.DB, d.item_id);
    processed++;
  }
  if (processed > 0) console.log(`[restore] processed ${processed} unrole item(s)`);
  return { processed };
}
