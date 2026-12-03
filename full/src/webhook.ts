/** Discord Webhook 通知：处罚事件实时推送到管理频道 */
import type { Env, Punishment, PunishmentItem } from './types';
import { durationText, itemsText, typeLabel } from './labels';

const TYPE_META: Record<string, { emoji: string; color: number }> = {
  KICK: { emoji: '👢', color: 0xfaa61a },
  WARN: { emoji: '⚠️', color: 0xfee75c },
  MUTE: { emoji: '🔇', color: 0x5865f2 },
  UNROLE: { emoji: '🏷️', color: 0xeb459e },
  CUSTOM: { emoji: '📌', color: 0x99aab5 },
};

function fmtTime(utc: string): string {
  // D1 datetime('now') 为 UTC，补 Z 后转本地时间
  const d = new Date(utc.replace(' ', 'T') + 'Z');
  return d.toLocaleString('zh-CN', { hour12: false });
}

/** 处罚项明细行："🔨 封禁 7天" / "🔇 禁言 24小时" */
function itemLine(i: PunishmentItem): string {
  const meta = TYPE_META[i.type] ?? { emoji: '📌' };
  return `${meta.emoji} ${typeLabel(i.type)}${durationText(i)}`;
}

function embedBase(p: Punishment) {
  const emojis = p.items.map((i) => TYPE_META[i.type]?.emoji ?? '📌').join('');
  return {
    color: p.items.length > 0 ? TYPE_META[p.items[0].type]?.color ?? 0x99aab5 : 0x99aab5,
    fields: [
      { name: '用户', value: `${p.user_name} (\`${p.user_id}\`)`, inline: true },
      { name: '处罚明细', value: p.items.map(itemLine).join('\n') || '（无）' },
      { name: '原因', value: p.reason || '（无）' },
      { name: '操作人', value: p.moderator_name, inline: true },
      { name: '时间', value: fmtTime(p.created_at), inline: true },
    ],
    footer: { text: emojis },
  };
}

/** 新增处罚通知 */
export async function notifyPunishmentCreated(env: Env, p: Punishment): Promise<void> {
  if (!env.WEBHOOK_URL) return;
  await send(env, {
    username: '综合管理',
    embeds: [{ title: `⚖️ 新增处罚记录（${p.items.map((i) => typeLabel(i)).join(' + ')}）`, ...embedBase(p) }],
  });
}

/** 撤销处罚通知 */
export async function notifyPunishmentRevoked(env: Env, p: Punishment): Promise<void> {
  if (!env.WEBHOOK_URL) return;
  await send(env, {
    username: '综合管理',
    embeds: [
      {
        title: `🟢 处罚已撤销（${p.items.map((i) => typeLabel(i)).join(' + ')}）`,
        color: 0x57f287,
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
        title: `✅ 处罚已结束（${p.items.map((i) => typeLabel(i)).join(' + ')}）`,
        color: 0x57f287,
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
    // 通知失败不阻塞主流程
    console.error('webhook send error:', e);
  }
}
