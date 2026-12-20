/** Discord 交互通用响应工具：仅处理 HTTP 回复、延迟编辑与共用按钮文案，不含业务规则。 */
import type { Env } from './types';

export const API = 'https://discord.com/api/v10';

export function jsonResp(obj: unknown): Response {
  return new Response(JSON.stringify(obj), { headers: { 'Content-Type': 'application/json' } });
}

export function ephemeral(content: string) {
  return { type: 4, data: { content, flags: 64 } };
}

/** 编辑 deferred 原始响应；失败不抛，避免掩盖业务结果。 */
export async function editOriginal(
  env: Env,
  interaction: any,
  payload: { content?: string; embeds?: any[]; components?: any[] },
): Promise<void> {
  try {
    const res = await fetch(`${API}/webhooks/${interaction.application_id}/${interaction.token}/messages/@original`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ allowed_mentions: { parse: [] }, ...payload }),
    });
    if (!res.ok) console.error('[discord] edit original failed', res.status, await res.text().catch(() => ''));
  } catch (error) {
    console.error('[discord] edit original error:', error);
  }
}

export type DeferredDiscordPayload = { content?: string; embeds?: any[]; components?: any[] };

/** 农场交互统一快速 ACK：立即返回 ephemeral deferred，查库/构建/提交在 waitUntil 中完成后编辑原消息。 */
export function deferEphemeralTask(
  env: Env,
  interaction: any,
  ctx: ExecutionContext,
  label: string,
  task: () => Promise<DeferredDiscordPayload>,
  fallbackMessage: string,
): Response {
  ctx.waitUntil((async () => {
    const startedAt = Date.now();
    try {
      const payload = await task();
      const elapsed = Date.now() - startedAt;
      if (elapsed >= 1500) console.warn(`[farm-defer] slow ${label}: ${elapsed}ms`);
      await editOriginal(env, interaction, payload);
    } catch (error) {
      console.error(`[farm-defer] ${label} error:`, error);
      await editOriginal(env, interaction, { content: fallbackMessage, embeds: [], components: [] });
    }
  })());
  return jsonResp({ type: 5, data: { flags: 64 } });
}

/** 农场消息按钮统一快速 ACK：返回 DEFERRED_UPDATE_MESSAGE，后台完成后编辑原消息。 */
export function deferComponentTask(
  env: Env,
  interaction: any,
  ctx: ExecutionContext,
  label: string,
  task: () => Promise<DeferredDiscordPayload>,
  fallbackMessage: string,
): Response {
  ctx.waitUntil((async () => {
    const startedAt = Date.now();
    try {
      const payload = await task();
      const elapsed = Date.now() - startedAt;
      if (elapsed >= 1500) console.warn(`[farm-defer] slow ${label}: ${elapsed}ms`);
      await editOriginal(env, interaction, payload);
    } catch (error) {
      console.error(`[farm-defer] ${label} error:`, error);
      await editOriginal(env, interaction, { content: fallbackMessage, embeds: [], components: [] });
    }
  })());
  return jsonResp({ type: 6 });
}

export async function postAnnounce(env: Env, channelId: string, content: string): Promise<void> {
  if (!env.BOT_TOKEN || !channelId) return;
  try {
    await fetch(`${API}/channels/${channelId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bot ${env.BOT_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: content.slice(0, 1900), allowed_mentions: { parse: ['users'] } }),
    });
  } catch (error) {
    console.error('[seniority] announce error:', error);
  }
}

export async function postFollowupMessage(env: Env, interaction: any, body: unknown): Promise<any | null> {
  try {
    const res = await fetch(`${API}/webhooks/${interaction.application_id}/${interaction.token}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      console.error('[redpacket] followup failed', res.status, await res.text().catch(() => ''));
      return null;
    }
    return await res.json().catch(() => null);
  } catch (error) {
    console.error('[redpacket] followup error', error);
    return null;
  }
}

export async function commandMention(env: Env, name: string): Promise<string> {
  try {
    const row = await env.DB.prepare("SELECT value FROM bot_config WHERE key = 'command_ids'").first<{ value: string }>();
    if (row?.value) {
      const map = JSON.parse(row.value) as Record<string, string>;
      if (map && map[name]) return `</${name}:${map[name]}>`;
    }
  } catch {
    /* 指令映射未初始化时回退普通斜杠名。 */
  }
  return `/${name}`;
}

/** 拆分名称中的 Discord 自定义表情标签，供按钮文本与 emoji 字段分别使用。 */
export function splitNameEmoji(name: string): { text: string; emoji: { id: string; name: string } | null } {
  const src = String(name ?? '');
  const match = /<(a?):([A-Za-z0-9_]{2,32}):(\d{15,25})>/.exec(src);
  if (!match) return { text: src.trim(), emoji: null };
  const text = src.replace(/<a?:[A-Za-z0-9_]{2,32}:\d{15,25}>/g, '').trim();
  return { text, emoji: { id: match[3], name: match[2] } };
}

/** 截断按钮标签且不切坏自定义表情标签。 */
export function truncateComponentLabel(label: string, max = 80): string {
  const src = String(label ?? '');
  if (src.length <= max) return src;
  let cut = src.slice(0, max);
  const lastOpen = cut.lastIndexOf('<');
  const lastClose = cut.lastIndexOf('>');
  if (lastOpen > lastClose) cut = cut.slice(0, lastOpen);
  return cut;
}

/** 资历商店每页商品数由商店列表与农场供销社共用。 */
export const SHOP_PAGE_ITEMS = 4;
