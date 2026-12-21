/** 勇闯地府：在当前频道用 webhook 以目标群友的昵称/头像发一条随机病因/死因的讣告。 */
import type { Env } from './types';
import { discordApi } from './discord';
import { cleanWebhookName, dropWebhookCache, getOrCreateWebhook } from './api/rewrite';

export const OBITUARY_CAUSES = ['急性肠胃癌', '急性脑梗', '急性七窍流血', '急性生殖器爆炸', '急性杀人症', '急性想死症'] as const;
export const OBITUARY_FATES = ['不治身亡', '爆体而亡', '精尽而亡'] as const;
export const OBITUARY_PRAY_REACTION = '🙏';

function pickIndex(raw: number, length: number): number {
  const n = Number(raw);
  const roll = Number.isFinite(n) ? Math.min(0.999999, Math.max(0, n)) : 0;
  return Math.floor(roll * length);
}

/** 病因6选1、死因3选1；各自独立均匀随机。 */
export function rollObituary(rng: () => number = Math.random): { cause: string; fate: string } {
  return {
    cause: OBITUARY_CAUSES[pickIndex(rng(), OBITUARY_CAUSES.length)],
    fate: OBITUARY_FATES[pickIndex(rng(), OBITUARY_FATES.length)],
  };
}

/** 使用时实时北京时间日期，格式 YYYY年M月D日（月/日不补零）。 */
export function obituaryDate(nowMs: number = Date.now()): string {
  const d = new Date(nowMs + 8 * 60 * 60 * 1000);
  return `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日`;
}

export function buildObituaryContent(targetId: string, date: string, cause: string, fate: string): string {
  return [
    '## 讣告',
    '',
    `<@${targetId}>， 在 **${date}** 因饮用了假酒**“勇闯地府”**`,
    `引发**${cause}**`,
    `**${fate}**`,
    '**特此讣告**，为他默哀三秒钟',
  ].join('\n');
}

export interface ObituaryWebhookProfile {
  name: string;
  avatar: string;
}

export interface ObituarySendResult {
  ok: boolean;
  error?: string;
  messageId?: string;
  prayAdded?: boolean;
  reactionError?: string;
}

/** 讣告消息已发出后，由主Bot对该消息添加🙏（:pray:）反应；失败只回报，不影响讣告成功/扣费。 */
async function addObituaryPrayReaction(botToken: string, channelId: string, messageId: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await discordApi('PUT', `/channels/${encodeURIComponent(channelId)}/messages/${encodeURIComponent(messageId)}/reactions/${encodeURIComponent(OBITUARY_PRAY_REACTION)}/@me`, { botToken });
    if (res.ok) return { ok: true };
    const text = await res.text().catch(() => '');
    console.error('[props] obituary pray reaction failed:', res.status, text.slice(0, 200));
    return { ok: false, error: `HTTP ${res.status}` };
  } catch (e) {
    console.error('[props] obituary pray reaction error:', e);
    return { ok: false, error: '网络异常' };
  }
}

/** 通过频道webhook以目标昵称/头像发送；返回失败原因，失败时调用方不扣道具。 */
export async function sendObituaryWebhook(
  env: Env,
  guildId: string,
  channelId: string,
  targetId: string,
  profile: ObituaryWebhookProfile,
  content: string,
): Promise<ObituarySendResult> {
  const botToken = env.BOT_TOKEN || '';
  if (!botToken) return { ok: false, error: '主 Bot 未配置 BOT_TOKEN' };
  if (!String(channelId || '').trim()) return { ok: false, error: '无法确定当前频道' };
  try {
    let wh = await getOrCreateWebhook(env, guildId, channelId);
    if (!wh.ok || !wh.webhook) return { ok: false, error: wh.error || '频道 webhook 不可用' };
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await discordApi('POST', `https://discord.com/api/v10/webhooks/${wh.webhook.id}/${wh.webhook.token}?wait=true`, {
        body: {
          username: cleanWebhookName(profile.name),
          ...(profile.avatar ? { avatar_url: profile.avatar } : {}),
          content,
          // Discord: parse:['users'] 与显式 users 白名单互斥（MESSAGE_ALLOWED_MENTIONS_PARSE_EXCLUSIVE）；只白名单目标ID。
          allowed_mentions: { parse: [], users: [targetId] },
        },
      });
      if (res.ok) {
        const data: any = await res.json().catch(() => null);
        const messageId = data?.id ? String(data.id) : undefined;
        if (!messageId) return { ok: true, prayAdded: false, reactionError: 'Webhook未返回讣告消息ID' };
        const reaction = await addObituaryPrayReaction(botToken, channelId, messageId);
        return { ok: true, messageId, prayAdded: reaction.ok, ...(reaction.ok ? {} : { reactionError: reaction.error || '未知错误' }) };
      }
      const text = await res.text().catch(() => '');
      console.error('[props] obituary webhook send failed:', res.status, text.slice(0, 200));
      // 缓存的 webhook 被删除/重置时清缓存重建一次；仍失败则交给调用方不扣道具。
      if (attempt === 0 && (res.status === 401 || res.status === 404)) {
        await dropWebhookCache(env, channelId);
        wh = await getOrCreateWebhook(env, guildId, channelId);
        if (!wh.ok || !wh.webhook) return { ok: false, error: wh.error || '频道 webhook 不可用' };
        continue;
      }
      return { ok: false, error: `发送讣告失败（HTTP ${res.status}）` };
    }
    return { ok: false, error: '发送讣告失败' };
  } catch (e) {
    console.error('[props] obituary webhook error:', e);
    return { ok: false, error: '发送讣告时网络异常' };
  }
}
