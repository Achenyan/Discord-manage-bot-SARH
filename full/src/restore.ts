/** 拔除身份组到期/结束/撤销后的自动恢复（由 Cron 定时触发） */
import { addMemberRole, removeMemberRole } from './discord';
import { listDueUnroleRestores, markItemRestored, modDb } from './db';
import type { Env } from './types';

export async function processDueRestores(env: Env): Promise<{ processed: number }> {
  if (!env.BOT_TOKEN || !env.GUILD_ID) return { processed: 0 };
  const due = await listDueUnroleRestores(modDb(env));
  let processed = 0;
  for (const d of due) {
    const addRoles = (d.restore_roles || '').split(',').map((s) => s.trim()).filter(Boolean);
    const removeRole = d.added_role || '';
    let failed = false;
    try {
      for (const roleId of addRoles) {
        const r = await addMemberRole(env.BOT_TOKEN, env.GUILD_ID, d.user_id, roleId);
        // 404：成员/角色已不存在，视为无需恢复；其它失败保留待重试
        if (!r.ok && r.status !== 404) failed = true;
      }
      if (removeRole) {
        const r = await removeMemberRole(env.BOT_TOKEN, env.GUILD_ID, d.user_id, removeRole);
        if (!r.ok && r.status !== 404) failed = true;
      }
    } catch (e) {
      failed = true;
      console.error('[restore] error for item', d.item_id, e);
    }
    if (failed) {
      // 未全部成功：保留待处理，下次 Cron 重试（不标记完成）
      console.error('[restore] incomplete, will retry: item', d.item_id);
      continue;
    }
    await markItemRestored(modDb(env), d.item_id);
    processed++;
  }
  if (processed > 0) console.log(`[restore] processed ${processed} unrole item(s)`);
  return { processed };
}
