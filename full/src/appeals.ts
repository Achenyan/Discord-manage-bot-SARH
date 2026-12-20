/** 处罚申诉到期结算（由 Cron 定时触发）：统计票数、执行结果、编辑消息 */
import { claimAppeal, closeAppealRow, extendPunishmentOneDay, getPunishment, listDueAppeals, modDb, reopenAppeal, revokePunishment, tallyAppealVotes } from './db';
import type { Env } from './types';

const API = 'https://discord.com/api/v10';

export async function processDueAppeals(env: Env): Promise<{ processed: number }> {
  const due = await listDueAppeals(modDb(env));
  let processed = 0;
  for (const a of due) {
    // 原子认领，避免多个 Cron 重复结算
    if (!(await claimAppeal(modDb(env), a.id))) continue;
    const t = await tallyAppealVotes(modDb(env), a.id);
    let result = t.release > t.aggravate ? 'RELEASE' : t.aggravate > t.release ? 'AGGRAVATE' : 'TIE';
    try {
      const p = await getPunishment(modDb(env), a.punishment_id);
      if (result === 'RELEASE') {
        const r = await revokePunishment(modDb(env), a.punishment_id, {
          moderator_id: 'system',
          moderator_name: '申诉投票',
          reason: '申诉投票通过：解除处罚',
        });
        if (!r) result = 'NOEFFECT'; // 已被结束/撤销，无法再解除
      } else if (result === 'AGGRAVATE') {
        if (!p || !p.expires_at || p.status !== 'ACTIVE') {
          result = 'NOEFFECT'; // 永久处罚或已结束，无法加刑
        } else {
          await extendPunishmentOneDay(modDb(env), a.punishment_id);
        }
      }
    } catch (e) {
      // 结算失败：把申诉退回 OPEN 以便下次 Cron 重试，不产生“假成功”
      console.error('[appeal] apply result error, reopen', a.id, e);
      await reopenAppeal(modDb(env), a.id).catch(() => {});
      continue;
    }
    await closeAppealRow(modDb(env), a.id, result, t.release, t.aggravate);
    if (env.BOT_TOKEN) {
      await updateAppealMessage(env, a, result, t.release, t.aggravate).catch((e) => console.error('[appeal] edit message error', e));
    }
    processed++;
  }
  if (processed > 0) console.log(`[appeal] closed ${processed} appeal(s)`);
  return { processed };
}

async function updateAppealMessage(
  env: Env,
  a: { id: number; channel_id: string; message_id: string | null; appellant_id: string },
  result: string,
  release: number,
  aggravate: number
): Promise<void> {
  if (!a.message_id) return;
  const resultText =
    result === 'RELEASE'
      ? '解除处罚（申诉通过）'
      : result === 'AGGRAVATE'
        ? '罪加一等（原处罚 +1 天）'
        : result === 'NOEFFECT'
          ? '维持原判（永久处罚或已结束，无法变更）'
          : '平票，维持原判';
  const content = [
    `处罚申诉：<@${a.appellant_id}> 的申诉投票已结束`,
    `结果：${resultText}`,
    `票数：解除处罚 ${release} ： 罪加一等 ${aggravate}`,
  ].join('\n');
  const components = [
    {
      type: 1,
      components: [
        { type: 2, style: 3, label: '解除处罚', custom_id: `appeal:release:${a.id}`, disabled: true },
        { type: 2, style: 4, label: '罪加一等', custom_id: `appeal:aggravate:${a.id}`, disabled: true },
      ],
    },
  ];
  const res = await fetch(`${API}/channels/${a.channel_id}/messages/${a.message_id}`, {
    method: 'PATCH',
    headers: { Authorization: `Bot ${env.BOT_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ content, components }),
  });
  if (!res.ok) console.error('[appeal] edit message failed:', res.status, await res.text().catch(() => ''));
}
