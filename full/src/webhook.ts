/** Discord Webhook 通知：处罚事件实时推送到管理频道（暖色主题、无 emoji） */
import type { Env, Punishment, PunishmentItem } from './types';
import { durationText, typeLabel } from './labels';

const TYPE_COLOR: Record<string, number> = {
  KICK: 0xa8622f,
  WARN: 0x9c862f,
  MUTE: 0x7d7838,
  UNROLE: 0x8a6f3b,
  CUSTOM: 0x6f6a44,
};

function fmtTime(utc: string): string {
  const d = new Date(utc.replace(' ', 'T') + 'Z');
  return d.toLocaleString('zh-CN', { hour12: false });
}

/** 处罚项明细行："禁言 24小时" */
function itemLine(i: PunishmentItem): string {
  return `${typeLabel(i)}${durationText(i)}`;
}

function embedBase(p: Punishment) {
  return {
    color: p.items.length > 0 ? TYPE_COLOR[p.items[0].type] ?? 0x6f6a44 : 0x6f6a44,
    fields: [
      { name: '用户', value: `${p.user_name} (\`${p.user_id}\`)`, inline: true },
      { name: '处罚明细', value: p.items.map(itemLine).join('\n') || '（无）' },
      { name: '原因', value: p.reason || '（无）' },
      { name: '操作人', value: p.moderator_name, inline: true },
      { name: '时间', value: fmtTime(p.created_at), inline: true },
    ],
  };
}

/** 新增处罚通知 */
export async function notifyPunishmentCreated(env: Env, p: Punishment): Promise<void> {
  if (!env.WEBHOOK_URL) return;
  await send(env, {
    username: '综合管理',
    embeds: [{ title: `新增处罚记录（${p.items.map((i) => typeLabel(i)).join(' + ')}）`, ...embedBase(p) }],
  });
}

/** 撤销处罚通知 */
export async function notifyPunishmentRevoked(env: Env, p: Punishment): Promise<void> {
  if (!env.WEBHOOK_URL) return;
  await send(env, {
    username: '综合管理',
    embeds: [
      {
        title: `处罚已撤销（${p.items.map((i) => typeLabel(i)).join(' + ')}）`,
        color: 0x7d7838,
        fields: [
          { name: '用户', value: `${p.user_name} (\`${p.user_id}\`)`, inline: true },
          { name: '原处罚', value: p.items.map(itemLine).join('\n') || '（无）' },
          { name: '撤销理由', value: p.revoked_reason || '（无）' },
          { name: '撤销人', value: p.revoked_by_name ?? '未知', inline: true },
          { name: '撤销时间', value: p.revoked_at ? fmtTime(p.revoked_at) : '-', inline: true },
        ],
      },
    ],
  });
}

/** 确认结束通知 */
export async function notifyPunishmentEnded(env: Env, p: Punishment): Promise<void> {
  if (!env.WEBHOOK_URL) return;
  await send(env, {
    username: '综合管理',
    embeds: [
      {
        title: `处罚已结束（${p.items.map((i) => typeLabel(i)).join(' + ')}）`,
        color: 0x6d7a38,
        fields: [
          { name: '用户', value: `${p.user_name} (\`${p.user_id}\`)`, inline: true },
          { name: '处罚明细', value: p.items.map(itemLine).join('\n') || '（无）' },
          { name: '确认人', value: p.ended_by_name ?? '未知', inline: true },
          { name: '确认时间', value: p.ended_at ? fmtTime(p.ended_at) : '-', inline: true },
        ],
      },
    ],
  });
}

async function send(env: Env, payload: unknown): Promise<void> {
  try {
    const res = await fetch(env.WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) console.error('webhook send failed:', res.status, await res.text().catch(() => ''));
  } catch (e) {
    console.error('webhook send error:', e);
  }
}
