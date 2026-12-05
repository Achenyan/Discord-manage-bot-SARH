/** 处罚申诉到期结算（由 Cron 定时触发）：统计票数、执行结果、编辑消息 */
import { claimAppeal, closeAppealRow, extendPunishmentOneDay, listDueAppeals, revokePunishment, tallyAppealVotes } from './db';
import type { Env } from './types';

const API = 'https://discord.com/api/v10';

export async function processDueAppeals(env: Env): Promise<{ processed: number }> {
  const due = await listDueAppeals(env.DB);
  let processed = 0;
  for (const a of due) {
    // 原子认领，避免多个 Cron 并发重复结算
    if (!(await claimAppeal(env.DB, a.id))) continue;
    const t = await tallyAppealVotes(env.DB, a.id);
    let result: string;
    if (t.release > t.aggravate) result = 'RELEASE';
    else if (t.aggravate > t.release) result = 'AGGRAVATE';
    else result = 'TIE';
    try {
      if (result === 'RELEASE') {
        await revokePunishment(env.DB, a.punishment_id, {
          moderator_id: 'system',
          moderator_name: '申诉投票',
          reason: '申诉投票通过：解除处罚',
        });
      } else if (result === 'AGGRAVATE') {
        await extendPunishmentOneDay(env.DB, a.punishment_id);
      }
    } catch (e) {
      console.error('[appeal] apply result error', a.id, e);
    }
    await closeAppealRow(env.DB, a.id, result, t.release, t.aggravate);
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
  const resultText = result === 'RELEASE' ? '解除处罚（申诉通过）' : result === 'AGGRAVATE' ? '罪加一等（原处罚 +1 天）' : '平票，维持原判';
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
  await fetch(`${API}/channels/${a.channel_id}/messages/${a.message_id}`, {
    method: 'PATCH',
    headers: { Authorization: `Bot ${env.BOT_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ content, components }),
  });
}
