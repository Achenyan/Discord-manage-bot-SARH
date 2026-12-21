/**
 * 成员消息改写（热度 bot 读消息 → 本接口转换 → 主 bot 删除原消息 → webhook 以原作者名/头像重发）
 *
 * POST /api/integrations/rewrite
 *   X-Heat-Timestamp: <unix 秒>
 *   X-Heat-Signature: hex(HMAC_SHA256(secret, f"{ts}.{rawBody}"))
 *   { guild_id, channel_id, message_id, author_id, author_name, author_avatar, content, attachments?: [{url, filename}] }
 *
 * 流程：转换文字（占位：src/rewriter.ts 的 convertMessageText）→ 用频道 webhook 发出（username/avatar_url = 原作者）
 *      → 删除原消息。删除失败会把刚发的 webhook 消息撤回，原消息保持不动。
 */
import { json, jsonError } from '../auth';
import { discordApi } from '../discord';
import type { Env } from '../types';
import { convertMessageText, detectPromptInjection, checkModelOutput, LONGYU_SYSTEM_PROMPT, YUBAGU_SYSTEM_PROMPT, DOUBAO_SYSTEM_PROMPT } from '../rewriter';
import { getLlmConfig } from '../llm';
import { getGptifyRemaining, consumeGptifyUse, getClaudeRemaining, consumeClaudeUse, getDeepseekRemaining, consumeDeepseekUse, getDoubaoRemaining, consumeDoubaoUse, getCatgirlRemaining, consumeCatgirlUse, getPhantomTarget, consumePhantomUse, getWusuStutterRemaining, consumeWusuStutterUse, getTaisaTranslatorRemaining, consumeTaisaTranslatorUse, type PhantomTargetRow } from '../props';
import { catgirlTransform } from '../catgirl';
import { kouqiuTransform } from '../kouqiu';
import { getKouqiuRemaining, consumeKouqiuUse } from '../props';
import { wineTruncateTransform } from '../wine-truncate';
import { getWineTruncateRemaining, consumeWineTruncateUse } from '../props';
import { textReverseTransform } from '../wine-reverse';
import { getTextReverseRemaining, consumeTextReverseUse } from '../props';
import { huoxingwenTransform } from '../huoxingwen';
import { getHuoxingwenRemaining, consumeHuoxingwenUse } from '../props';
import { wusuStutterTransform } from '../wusu-stutter';
import { taisaTranslatorTransform } from '../taisa-translator';
import { getClaudeFilterConfig, matchClaudeFilter, CLAUDE_SUSPEND_TEXT } from '../claude-filter';
import { hmacHex, safeEqual } from './signature';

const aiDb = (env: Env): D1Database => env.AUX_DB || env.DB;
const WEBHOOK_NAME = '消息改写';

/** webhook 用户名限制：1-80 字符，不能含 clyde / discord */
export function cleanWebhookName(name: string): string {
  let n = String(name || '').replace(/[\r\n]+/g, ' ').trim();
  n = n.replace(/clyde/gi, '').replace(/discord/gi, '').trim();
  if (!n) n = '成员';
  return n.slice(0, 80);
}

/** 道具生效期间，webhook 显示名在原作者名后追加的后缀 */
const WEBHOOK_ACTIVE_SUFFIX = '（神秘道具生效中）';

/** webhook 显示名 = 原作者名 + （神秘道具生效中）；总长遵守 Discord 80 字符上限，超长时截断原名保留后缀 */
function webhookDisplayName(name: string): string {
  const base = cleanWebhookName(name);
  const suffix = WEBHOOK_ACTIVE_SUFFIX;
  const max = Math.max(0, 80 - Array.from(suffix).length);
  return Array.from(base).slice(0, max).join('').trimEnd() + suffix;
}

/** 幻影坦克：webhook 显示名 = 伪装对象的显示名 + （伪装中）；总长遵守 Discord 80 字符上限 */
const WEBHOOK_PHANTOM_SUFFIX = '（伪装中）';
function phantomWebhookName(name: string): string {
  const base = cleanWebhookName(name);
  const suffix = WEBHOOK_PHANTOM_SUFFIX;
  const max = Math.max(0, 80 - Array.from(suffix).length);
  return Array.from(base).slice(0, max).join('').trimEnd() + suffix;
}

type WebhookInfo = { id: string; token: string };

export async function getOrCreateWebhook(env: Env, gid: string, channelId: string): Promise<{ ok: boolean; webhook?: WebhookInfo; error?: string }> {
  const token = env.BOT_TOKEN || '';
  if (!token) return { ok: false, error: '主 Bot 未配置 BOT_TOKEN' };
  try {
    const cached = await aiDb(env).prepare('SELECT webhook_id, token FROM message_rewrite_webhooks WHERE channel_id = ?')
      .bind(channelId)
      .first<{ webhook_id: string; token: string }>();
    if (cached) return { ok: true, webhook: { id: cached.webhook_id, token: cached.token } };

    // 该频道已有同名 webhook（上次建了但没存上）→ 直接复用
    const listRes = await discordApi('GET', `/channels/${channelId}/webhooks`, { botToken: token });
    if (listRes.ok) {
      const list = (await listRes.json().catch(() => [])) as any[];
      const existing = Array.isArray(list) ? list.find((w) => w && w.name === WEBHOOK_NAME && w.token) : null;
      if (existing) {
        const info: WebhookInfo = { id: String(existing.id), token: String(existing.token) };
        await saveWebhook(env, gid, channelId, info);
        return { ok: true, webhook: info };
      }
    }

    const res = await discordApi('POST', `/channels/${channelId}/webhooks`, { botToken: token, body: { name: WEBHOOK_NAME } });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return { ok: false, error: `创建频道 webhook 失败（HTTP ${res.status}）：主 Bot 需要「管理 Webhook」权限。${text.slice(0, 120)}` };
    }
    const created = (await res.json()) as { id?: string; token?: string };
    if (!created?.id || !created?.token) return { ok: false, error: '创建频道 webhook 未返回 id/token' };
    const info: WebhookInfo = { id: String(created.id), token: String(created.token) };
    await saveWebhook(env, gid, channelId, info);
    return { ok: true, webhook: info };
  } catch (e) {
    return { ok: false, error: `获取频道 webhook 异常：${(e as Error).message}` };
  }
}

async function saveWebhook(env: Env, gid: string, channelId: string, info: WebhookInfo): Promise<void> {
  await aiDb(env)
    .prepare(
      "INSERT INTO message_rewrite_webhooks (channel_id, guild_id, webhook_id, token, created_at) VALUES (?, ?, ?, ?, datetime('now')) " +
        'ON CONFLICT(channel_id) DO UPDATE SET webhook_id = excluded.webhook_id, token = excluded.token'
    )
    .bind(channelId, gid, info.id, info.token)
    .run()
    .catch(() => null);
}

export async function dropWebhookCache(env: Env, channelId: string): Promise<void> {
  await aiDb(env).prepare('DELETE FROM message_rewrite_webhooks WHERE channel_id = ?').bind(channelId).run().catch(() => null);
}

type RewriteRecord = {
  gid: string;
  channelId: string;
  messageId: string;
  authorId: string;
  authorName: string;
  original: string;
  converted: string;
  status: string;
  error: string | null;
};

async function saveRewriteRecord(env: Env, r: RewriteRecord): Promise<void> {
  await aiDb(env)
    .prepare(
      'INSERT INTO message_rewrites (guild_id, channel_id, message_id, author_id, author_name, original_content, converted_content, status, error, created_at) ' +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now')) " +
        "ON CONFLICT(message_id) DO UPDATE SET converted_content = excluded.converted_content, status = excluded.status, error = excluded.error, created_at = datetime('now')"
    )
    .bind(r.gid, r.channelId, r.messageId, r.authorId, r.authorName, r.original.slice(0, 4000), r.converted.slice(0, 4000), r.status, r.error)
    .run()
    .catch((e) => console.error('[rewrite] save record error', e));
}

/** 在原频道用 webhook 发一条公开提示（不动原消息，不用 @） */
async function postInjectionWarning(env: Env, gid: string, channelId: string): Promise<void> {
  try {
    const wh = await getOrCreateWebhook(env, gid, channelId);
    if (!wh.ok || !wh.webhook) {
      console.error('[rewrite] injection warning webhook unavailable:', wh.error);
      return;
    }
    await discordApi('POST', `https://discord.com/api/v10/webhooks/${wh.webhook.id}/${wh.webhook.token}`, {
      body: {
        username: 'AI改写',
        content: '检测到这条消息疑似包含提示词注入内容，已跳过道具改写；原消息保持不变。',
        allowed_mentions: { parse: [] },
      },
    });
  } catch (e) {
    console.error('[rewrite] injection warning error', e);
  }
}

/** 拦截：不调模型（或丢弃模型输出）、不删原消息、不扣次数；记录 BLOCKED 并在频道里提示 */
async function blockRewrite(env: Env, meta: { gid: string; channelId: string; messageId: string; authorId: string; authorName: string; original: string }, rule: string): Promise<Response> {
  await saveRewriteRecord(env, {
    gid: meta.gid,
    channelId: meta.channelId,
    messageId: meta.messageId,
    authorId: meta.authorId,
    authorName: meta.authorName,
    original: meta.original,
    converted: '',
    status: 'BLOCKED',
    error: rule.slice(0, 300),
  });
  await postInjectionWarning(env, meta.gid, meta.channelId);
  return json({ ok: true, skipped: true, reason: 'injection_blocked', rule });
}

/** POST /api/integrations/rewrite —— 热度 bot 转发的成员消息（HMAC 签名） */
export async function handleMessageRewrite(request: Request, env: Env): Promise<Response> {
  const secret = env.HEAT_WEBHOOK_SECRET;
  if (!secret) return jsonError(503, '未配置 HEAT_WEBHOOK_SECRET');
  const ts = (request.headers.get('X-Heat-Timestamp') || '').trim();
  const sig = (request.headers.get('X-Heat-Signature') || '').trim().toLowerCase();
  if (!ts || !sig) return jsonError(401, '缺少签名头');
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(Number(ts)) || Math.abs(now - Number(ts)) > 300) return jsonError(401, '时间戳过期');
  const raw = await request.text();
  const expect = await hmacHex(secret, `${ts}.${raw}`);
  if (!safeEqual(expect, sig)) return jsonError(401, '签名不匹配');

  let body: Record<string, any>;
  try {
    body = JSON.parse(raw) as Record<string, any>;
  } catch {
    return jsonError(400, '请求体不是 JSON');
  }
  const gid = String(body.guild_id || env.GUILD_ID || '').trim();
  const channelId = String(body.channel_id ?? '').trim();
  const messageId = String(body.message_id ?? '').trim();
  const authorId = String(body.author_id ?? '').trim();
  const authorName = String(body.author_name ?? '').trim();
  const authorAvatar = String(body.author_avatar ?? '').trim();
  const content = String(body.content ?? '');
  const attachments = Array.isArray(body.attachments) ? body.attachments : [];
  if (!/^\d{5,25}$/.test(channelId) || !/^\d{5,25}$/.test(messageId)) return jsonError(400, 'channel_id / message_id 无效');
  if (!gid) return jsonError(400, '缺少 guild_id');
  if (!content.trim()) return json({ ok: true, skipped: true, reason: 'empty_content' });

  // 幂等：处理成功过 / 正在处理中 / 已拦截 的同一条消息不再重复处理
  const prev = await aiDb(env).prepare('SELECT status FROM message_rewrites WHERE message_id = ?').bind(messageId).first<{ status: string }>();
  if (prev && (prev.status === 'DONE' || prev.status === 'PROCESSING' || prev.status === 'BLOCKED')) {
    return json({ ok: true, duplicate: true, status: prev.status });
  }
  if (!env.BOT_TOKEN) return jsonError(503, '主 Bot 未配置 BOT_TOKEN');

  const meta = { gid, channelId, messageId, authorId, authorName, original: content };

  // 道具效果（互斥，后施法覆盖前者）：GPT翻译器 → gptify_targets（龙语）；Deepseek翻译器 → deepseek_targets（鱼八股）；豆包翻译器 → doubao_targets（豆包腔）；Claude翻译器 → claude_targets
  const gptLeft = await getGptifyRemaining(env.DB, gid, authorId).catch(() => 0);
  const claudeLeft = await getClaudeRemaining(env.DB, gid, authorId).catch(() => 0);
  const dsLeft = await getDeepseekRemaining(env.DB, gid, authorId).catch(() => 0);
  const dbLeft = await getDoubaoRemaining(env.DB, gid, authorId).catch(() => 0);
  const catLeft = await getCatgirlRemaining(env.DB, gid, authorId).catch(() => 0);
  const kouLeft = await getKouqiuRemaining(env.DB, gid, authorId).catch(() => 0);
  const wineLeft = await getWineTruncateRemaining(env.DB, gid, authorId).catch(() => 0);
  const reverseLeft = await getTextReverseRemaining(env.DB, gid, authorId).catch(() => 0);
  const hxwLeft = await getHuoxingwenRemaining(env.DB, gid, authorId).catch(() => 0);
  const wusuLeft = await getWusuStutterRemaining(env.DB, gid, authorId).catch(() => 0);
  const taisaLeft = await getTaisaTranslatorRemaining(env.DB, gid, authorId).catch(() => 0);
  const phRow: PhantomTargetRow | null = await getPhantomTarget(env.DB, gid, authorId).catch(() => null);
  const phLeft = phRow && Number(phRow.remaining || 0) > 0 ? Number(phRow.remaining || 0) : 0;
  if (!(gptLeft > 0) && !(claudeLeft > 0) && !(dsLeft > 0) && !(dbLeft > 0) && !(catLeft > 0) && !(kouLeft > 0) && !(reverseLeft > 0) && !(wineLeft > 0) && !(hxwLeft > 0) && !(wusuLeft > 0) && !(taisaLeft > 0) && !(phLeft > 0)) return json({ ok: true, skipped: true, reason: 'no_prop_effect' });

  let converted = '';
  let effectKind: 'gptify' | 'deepseek' | 'doubao' | 'catgirl' | 'kouqiu' | 'text_reverse' | 'wine_truncate' | 'huoxingwen' | 'wusu_stutter' | 'taisa_translator' | 'claude' | 'phantom' = 'gptify';

  // Claude翻译器：纯正则检测，不调大模型。命中 → 把消息替换为封号文案（扣 1 次）；不命中 → 整条跳过（不动、不扣）
  if (claudeLeft > 0) {
    const claudeCfg = await getClaudeFilterConfig(aiDb(env));
    const hitRule = matchClaudeFilter(content, claudeCfg);
    if (!hitRule) return json({ ok: true, skipped: true, reason: 'claude_no_match' });
    converted = CLAUDE_SUSPEND_TEXT;
    effectKind = 'claude';
    console.log('[rewrite] claude hit:', hitRule, 'message_id=', messageId);
  } else if (dsLeft > 0) {
    effectKind = 'deepseek';
  } else if (dbLeft > 0) {
    effectKind = 'doubao';
  } else if (catLeft > 0) {
    effectKind = 'catgirl';
  } else if (kouLeft > 0) {
    effectKind = 'kouqiu';
  } else if (reverseLeft > 0) {
    effectKind = 'text_reverse';
  } else if (wineLeft > 0) {
    effectKind = 'wine_truncate';
  } else if (hxwLeft > 0) {
    effectKind = 'huoxingwen';
  } else if (wusuLeft > 0) {
    effectKind = 'wusu_stutter';
  } else if (taisaLeft > 0) {
    effectKind = 'taisa_translator';
  } else if (phLeft > 0) {
    effectKind = 'phantom';
  }

  if (effectKind === 'catgirl') {
    // 猫娘翻译器：纯文本转换（不调模型、不受 AI改写 开关影响）
    converted = catgirlTransform(content);
  } else if (effectKind === 'kouqiu') {
    // 口球：纯文本转换（不调模型、不受 AI改写 开关影响）
    converted = kouqiuTransform(content);
  } else if (effectKind === 'text_reverse') {
    // 洗脚用红酒新效果：纯文本整句颠倒（不调模型、不受 AI改写 开关影响）
    converted = textReverseTransform(content);
  } else if (effectKind === 'wine_truncate') {
    // 洗脚用红酒：纯文本转换（不调模型、不受 AI改写 开关影响）
    converted = wineTruncateTransform(content);
  } else if (effectKind === 'huoxingwen') {
    // 满山红葡萄酒：纯文本转换（不调模型、不受 AI改写 开关影响）
    converted = huoxingwenTransform(content);
  } else if (effectKind === 'wusu_stutter') {
    // 夺命大乌苏：纯文本大舌头转换（不调模型、不受 AI改写 开关影响）；无实际改写时保留原消息且不扣次数。
    converted = wusuStutterTransform(content);
    if (converted === content) return json({ ok: true, skipped: true, reason: 'wusu_no_change' });
  } else if (effectKind === 'taisa_translator') {
    // 日式清酒：使用本地协和语机械翻译器的汉文→协和语规则；即使译文等于原文也算一次（按用户确认）。
    converted = taisaTranslatorTransform(content);
  } else if (effectKind === 'phantom') {
    // 幻影坦克：不改写文字，只把 webhook 的发送者名字/头像换成伪装对象；附件仍以链接保留
    converted = content;
    const links = attachments.map((a: any) => (a && a.url ? String(a.url) : '')).filter(Boolean);
    if (links.length) converted = (converted ? converted + '\n' : '') + links.join('\n');
  }

  if (effectKind !== 'claude' && effectKind !== 'catgirl' && effectKind !== 'kouqiu' && effectKind !== 'text_reverse' && effectKind !== 'wine_truncate' && effectKind !== 'huoxingwen' && effectKind !== 'wusu_stutter' && effectKind !== 'taisa_translator' && effectKind !== 'phantom') {
    // AI改写：读后台设置（API Key + 龙语 / 鱼八股 / 豆包腔 各自的开关与提示词）
    const llm = await getLlmConfig(aiDb(env));
    if (!llm.api_key) {
      return json({ ok: true, skipped: true, reason: 'llm_disabled' });
    }
    const isDeepseek = effectKind === 'deepseek';
    const isDoubao = effectKind === 'doubao';
    const styleEnabled = isDeepseek ? llm.yubagu_enabled : isDoubao ? llm.doubao_enabled : llm.longyu_enabled;
    if (!styleEnabled) {
      return json({ ok: true, skipped: true, reason: 'ai_style_disabled' });
    }
    const systemPrompt = isDeepseek
      ? (llm.yubagu_prompt.trim() || YUBAGU_SYSTEM_PROMPT)
      : isDoubao
        ? (llm.doubao_prompt.trim() || DOUBAO_SYSTEM_PROMPT)
        : (llm.longyu_prompt.trim() || LONGYU_SYSTEM_PROMPT);

    // 输入侧注入检测：命中就根本不调模型（省掉这次调用），原消息不动、发提示、不扣次数
    const inputRule = detectPromptInjection(content);
    if (inputRule) return await blockRewrite(env, meta, `input:${inputRule}`);

    // 调大模型（龙语 / 鱼八股 提示词）改写原文；原文超过 200 字不调模型，直接输出「[原文太长]」
    let outRule: string | null = null;
    try {
      converted = await convertMessageText(content, llm, systemPrompt);
      outRule = checkModelOutput(converted, content);
      if (outRule && outRule !== 'empty_output') {
        // 异常输出：重试一次，看是不是偶发
        converted = await convertMessageText(content, llm, systemPrompt);
        outRule = checkModelOutput(converted, content);
      }
    } catch (e) {
      console.error('[rewrite] converter error', e);
      await saveRewriteRecord(env, {
        gid,
        channelId,
        messageId,
        authorId,
        authorName,
        original: content,
        converted: '',
        status: 'FAILED',
        error: String((e as Error)?.message || e).slice(0, 300),
      });
      return jsonError(502, '大模型改写失败，原消息保持不动');
    }
    // 输出侧校验：模型输出泄露提示词 / 仍在复述元指令 / 模型自己判为 [拦截] → 丢弃，原消息不动
    if (outRule) {
      console.warn('[rewrite] output blocked:', outRule, 'message_id=', messageId);
      return await blockRewrite(env, meta, `output:${outRule}`);
    }
    // 附件只保留链接（不转存文件）
    const links = attachments.map((a: any) => (a && a.url ? String(a.url) : '')).filter(Boolean);
    if (links.length) converted = (converted ? converted + '\n' : '') + links.join('\n');
  }
  converted = String(converted ?? '').slice(0, 2000);
  if (!converted.trim()) return json({ ok: true, skipped: true, reason: 'empty_converted' });

  const rec: RewriteRecord = {
    gid,
    channelId,
    messageId,
    authorId,
    authorName,
    original: content,
    converted,
    status: 'PROCESSING',
    error: null,
  };
  // 占位：先落一条 PROCESSING，防止同一条消息并发重复处理
  const claim = await aiDb(env)
    .prepare(
      'INSERT INTO message_rewrites (guild_id, channel_id, message_id, author_id, author_name, original_content, converted_content, status, error, created_at) ' +
        "VALUES (?, ?, ?, ?, ?, ?, ?, 'PROCESSING', NULL, datetime('now')) " +
        'ON CONFLICT(message_id) DO UPDATE SET status = excluded.status, converted_content = excluded.converted_content, error = NULL, created_at = datetime(\'now\') WHERE message_rewrites.status = \'FAILED\''
    )
    .bind(gid, channelId, messageId, authorId, authorName, content.slice(0, 4000), converted)
    .run()
    .catch((e) => {
      console.error('[rewrite] claim error', e);
      return null;
    });
  if (claim && ((claim.meta as { changes?: number }).changes ?? 0) === 0) {
    return json({ ok: true, duplicate: true, status: 'PROCESSING' });
  }
  if (!claim) return jsonError(500, '写入处理记录失败');

  // 1) 先用 webhook 发转换后的消息（显示原作者名 + 头像）
  let webhook: WebhookInfo | null = null;
  let postedId: string | null = null;
  try {
    let wh = await getOrCreateWebhook(env, gid, channelId);
    if (!wh.ok || !wh.webhook) throw new Error(wh.error || 'webhook 不可用');
    webhook = wh.webhook;
    const phantomActive = effectKind === 'phantom' && !!phRow;
    const whName = phantomActive ? phantomWebhookName(String(phRow?.disguise_name || '')) : webhookDisplayName(authorName);
    const whAvatar = phantomActive ? (String(phRow?.disguise_avatar || '') || undefined) : (authorAvatar || undefined);
    const sendViaWebhook = async (w: WebhookInfo) => {
      return discordApi('POST', `https://discord.com/api/v10/webhooks/${w.id}/${w.token}?wait=true`, {
        body: {
          username: whName,
          avatar_url: whAvatar,
          content: converted,
          allowed_mentions: { parse: [] },
        },
      });
    };
    let postRes = await sendViaWebhook(webhook);
    if (postRes.status === 404) {
      // webhook 被删了：清缓存重建一次
      await dropWebhookCache(env, channelId);
      wh = await getOrCreateWebhook(env, gid, channelId);
      if (!wh.ok || !wh.webhook) throw new Error(wh.error || 'webhook 不可用');
      webhook = wh.webhook;
      postRes = await sendViaWebhook(webhook);
    }
    if (!postRes.ok) {
      const text = await postRes.text().catch(() => '');
      throw new Error(`webhook 发送失败（HTTP ${postRes.status}）：${text.slice(0, 160)}`);
    }
    const posted = (await postRes.json()) as { id?: string };
    postedId = posted?.id ? String(posted.id) : null;
  } catch (e) {
    rec.status = 'FAILED';
    rec.error = String((e as Error).message || e).slice(0, 300);
    await saveRewriteRecord(env, rec);
    return jsonError(502, rec.error);
  }

  // 2) 再删除原消息（主 bot token，需要「管理消息」权限 + 身份组高于原作者）
  let delStatus = 0;
  try {
    const delRes = await discordApi('DELETE', `/channels/${channelId}/messages/${messageId}`, { botToken: env.BOT_TOKEN });
    delStatus = delRes.status;
    if (!delRes.ok && delRes.status !== 404) {
      // 回滚：删除刚发的 webhook 消息
      if (webhook && postedId) {
        await discordApi('DELETE', `https://discord.com/api/v10/webhooks/${webhook.id}/${webhook.token}/messages/${postedId}`, {}).catch(() => null);
      }
      rec.status = 'FAILED';
      rec.error = `删除原消息失败（HTTP ${delRes.status}），已撤回重发的消息`;
      await saveRewriteRecord(env, rec);
      return jsonError(502, rec.error);
    }
  } catch (e) {
    if (webhook && postedId) {
      await discordApi('DELETE', `https://discord.com/api/v10/webhooks/${webhook.id}/${webhook.token}/messages/${postedId}`, {}).catch(() => null);
    }
    rec.status = 'FAILED';
    rec.error = `删除原消息异常：${(e as Error).message}`;
    await saveRewriteRecord(env, rec);
    return jsonError(502, rec.error);
  }

  rec.status = 'DONE';
  rec.error = null;
  await saveRewriteRecord(env, rec);
  // 成功处理一条：只扣当前生效的那种道具各 1 次（Claude 只在命中替换时扣；GPT / Deepseek 每条改写成功扣）
  if (effectKind === 'claude') await consumeClaudeUse(env.DB, gid, authorId);
  else if (effectKind === 'deepseek') await consumeDeepseekUse(env.DB, gid, authorId);
  else if (effectKind === 'doubao') await consumeDoubaoUse(env.DB, gid, authorId);
  else if (effectKind === 'catgirl') await consumeCatgirlUse(env.DB, gid, authorId);
  else if (effectKind === 'kouqiu') await consumeKouqiuUse(env.DB, gid, authorId);
  else if (effectKind === 'text_reverse') await consumeTextReverseUse(env.DB, gid, authorId);
  else if (effectKind === 'wine_truncate') await consumeWineTruncateUse(env.DB, gid, authorId);
  else if (effectKind === 'huoxingwen') await consumeHuoxingwenUse(env.DB, gid, authorId);
  else if (effectKind === 'wusu_stutter') await consumeWusuStutterUse(env.DB, gid, authorId);
  else if (effectKind === 'taisa_translator') await consumeTaisaTranslatorUse(env.DB, gid, authorId);
  else if (effectKind === 'phantom') await consumePhantomUse(env.DB, gid, authorId);
  else await consumeGptifyUse(env.DB, gid, authorId);
  return json({ ok: true, status: 'DONE', channel_id: channelId, message_id: messageId, deleted_status: delStatus });
}

/** GET /api/integrations/rewrite/targets —— 给热度 bot 拉取当前「被施法」用户名单（HMAC 签名，GET 签 "{ts}."）
 *  返回 { ok, guild_id, targets: ["用户ID"...], remaining: { 用户ID: 剩余次数 }, llm_enabled }
 *  大模型未启用 / 没配 Key 时返回空名单（heat 就不会转发任何消息）。
 */
export async function handleRewriteTargets(request: Request, env: Env): Promise<Response> {
  const secret = env.HEAT_WEBHOOK_SECRET;
  if (!secret) return jsonError(503, '未配置 HEAT_WEBHOOK_SECRET');
  const ts = (request.headers.get('X-Heat-Timestamp') || '').trim();
  const sig = (request.headers.get('X-Heat-Signature') || '').trim().toLowerCase();
  if (!ts || !sig) return jsonError(401, '缺少签名头');
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(Number(ts)) || Math.abs(now - Number(ts)) > 300) return jsonError(401, '时间戳过期');
  const expect = await hmacHex(secret, `${ts}.`);
  if (!safeEqual(expect, sig)) return jsonError(401, '签名不匹配');
  const gid = String(env.GUILD_ID || '').trim();
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  const llm = await getLlmConfig(aiDb(env));
  const gptEnabled = !!(llm.api_key && llm.longyu_enabled);
  const dsEnabled = !!(llm.api_key && llm.yubagu_enabled);
  const dbEnabled = !!(llm.api_key && llm.doubao_enabled);
  let rows: Array<{ user_id: string; remaining: number }> = [];
  if (gptEnabled) {
    const res = await env.DB
      .prepare('SELECT user_id, remaining FROM gptify_targets WHERE guild_id = ? AND remaining > 0 ORDER BY user_id')
      .bind(gid)
      .all<{ user_id: string; remaining: number }>();
    rows = res.results ?? [];
  }
  const remaining: Record<string, number> = {};
  for (const r of rows) remaining[String(r.user_id)] = Number(r.remaining || 0);
  // Deepseek翻译器（鱼八股改写）：看鱼八股开关
  let dsRows: Array<{ user_id: string; remaining: number }> = [];
  if (dsEnabled) {
    const dsRes = await env.DB
      .prepare('SELECT user_id, remaining FROM deepseek_targets WHERE guild_id = ? AND remaining > 0 ORDER BY user_id')
      .bind(gid)
      .all<{ user_id: string; remaining: number }>();
    dsRows = dsRes.results ?? [];
  }
  const deepseekRemaining: Record<string, number> = {};
  for (const r of dsRows) deepseekRemaining[String(r.user_id)] = Number(r.remaining || 0);
  // 豆包翻译器（豆包腔改写）：看豆包腔开关
  let dbRows: Array<{ user_id: string; remaining: number }> = [];
  if (dbEnabled) {
    const dbRes = await env.DB
      .prepare('SELECT user_id, remaining FROM doubao_targets WHERE guild_id = ? AND remaining > 0 ORDER BY user_id')
      .bind(gid)
      .all<{ user_id: string; remaining: number }>();
    dbRows = dbRes.results ?? [];
  }
  const doubaoRemaining: Record<string, number> = {};
  for (const r of dbRows) doubaoRemaining[String(r.user_id)] = Number(r.remaining || 0);
  // Claude翻译器 不依赖大模型：只要还有剩余次数就加入转发名单
  const claudeRes = await env.DB
    .prepare('SELECT user_id, remaining FROM claude_targets WHERE guild_id = ? AND remaining > 0 ORDER BY user_id')
    .bind(gid)
    .all<{ user_id: string; remaining: number }>();
  const claudeRows = claudeRes.results ?? [];
  const claudeRemaining: Record<string, number> = {};
  for (const r of claudeRows) claudeRemaining[String(r.user_id)] = Number(r.remaining || 0);
  // 猫娘翻译器 不依赖大模型：只要还有剩余次数就加入转发名单
  const catRes = await env.DB
    .prepare('SELECT user_id, remaining FROM catgirl_targets WHERE guild_id = ? AND remaining > 0 ORDER BY user_id')
    .bind(gid)
    .all<{ user_id: string; remaining: number }>();
  const catRows = catRes.results ?? [];
  const catgirlRemaining: Record<string, number> = {};
  for (const r of catRows) catgirlRemaining[String(r.user_id)] = Number(r.remaining || 0);
  // 口球 不依赖大模型：只要还有剩余次数就加入转发名单
  const kouRes = await env.DB
    .prepare('SELECT user_id, remaining FROM kouqiu_targets WHERE guild_id = ? AND remaining > 0 ORDER BY user_id')
    .bind(gid)
    .all<{ user_id: string; remaining: number }>();
  const kouRows = kouRes.results ?? [];
  const kouqiuRemaining: Record<string, number> = {};
  for (const r of kouRows) kouqiuRemaining[String(r.user_id)] = Number(r.remaining || 0);
  // 洗脚用红酒 不依赖大模型：只要还有剩余次数就加入转发名单
  const wineRes = await env.DB
    .prepare('SELECT user_id, remaining FROM wine_truncate_targets WHERE guild_id = ? AND remaining > 0 ORDER BY user_id')
    .bind(gid)
    .all<{ user_id: string; remaining: number }>();
  const wineRows = wineRes.results ?? [];
  const wineTruncateRemaining: Record<string, number> = {};
  for (const r of wineRows) wineTruncateRemaining[String(r.user_id)] = Number(r.remaining || 0);
  // 新洗脚用红酒颠倒：同样不依赖大模型，按剩余次数加入转发名单。
  const reverseRes = await env.DB
    .prepare('SELECT user_id, remaining FROM wine_reverse_targets WHERE guild_id = ? AND remaining > 0 ORDER BY user_id')
    .bind(gid)
    .all<{ user_id: string; remaining: number }>();
  const reverseRows = reverseRes.results ?? [];
  const textReverseRemaining: Record<string, number> = {};
  for (const r of reverseRows) textReverseRemaining[String(r.user_id)] = Number(r.remaining || 0);
  const hxwRes = await env.DB
    .prepare('SELECT user_id, remaining FROM huoxingwen_targets WHERE guild_id = ? AND remaining > 0 ORDER BY user_id')
    .bind(gid)
    .all<{ user_id: string; remaining: number }>();
  const hxwRows = hxwRes.results ?? [];
  const huoxingwenRemaining: Record<string, number> = {};
  for (const r of hxwRows) huoxingwenRemaining[String(r.user_id)] = Number(r.remaining || 0);
  // 夺命大乌苏大舌头 不依赖大模型：只要还有剩余次数就加入转发名单
  const wusuRes = await env.DB
    .prepare('SELECT user_id, remaining FROM wusu_stutter_targets WHERE guild_id = ? AND remaining > 0 ORDER BY user_id')
    .bind(gid)
    .all<{ user_id: string; remaining: number }>();
  const wusuRows = wusuRes.results ?? [];
  const wusuStutterRemaining: Record<string, number> = {};
  for (const r of wusuRows) wusuStutterRemaining[String(r.user_id)] = Number(r.remaining || 0);
  // 日式清酒（协和语翻译/大佐）：不依赖大模型，只要还有剩余次数就加入转发名单
  const taisaRes = await env.DB
    .prepare('SELECT user_id, remaining FROM taisa_translator_targets WHERE guild_id = ? AND remaining > 0 ORDER BY user_id')
    .bind(gid)
    .all<{ user_id: string; remaining: number }>();
  const taisaRows = taisaRes.results ?? [];
  const taisaTranslatorRemaining: Record<string, number> = {};
  for (const r of taisaRows) taisaTranslatorRemaining[String(r.user_id)] = Number(r.remaining || 0);
  // 幻影坦克 不依赖大模型：只要还有剩余次数就加入转发名单
  const phRes = await env.DB
    .prepare('SELECT user_id, remaining FROM phantom_targets WHERE guild_id = ? AND remaining > 0 ORDER BY user_id')
    .bind(gid)
    .all<{ user_id: string; remaining: number }>();
  const phRows = phRes.results ?? [];
  const phantomRemaining: Record<string, number> = {};
  for (const r of phRows) phantomRemaining[String(r.user_id)] = Number(r.remaining || 0);
  const targetSet = new Set<string>();
  for (const r of rows) targetSet.add(String(r.user_id));
  for (const r of dsRows) targetSet.add(String(r.user_id));
  for (const r of dbRows) targetSet.add(String(r.user_id));
  for (const r of claudeRows) targetSet.add(String(r.user_id));
  for (const r of catRows) targetSet.add(String(r.user_id));
  for (const r of kouRows) targetSet.add(String(r.user_id));
  for (const r of wineRows) targetSet.add(String(r.user_id));
  for (const r of reverseRows) targetSet.add(String(r.user_id));
  for (const r of hxwRows) targetSet.add(String(r.user_id));
  for (const r of wusuRows) targetSet.add(String(r.user_id));
  for (const r of taisaRows) targetSet.add(String(r.user_id));
  for (const r of phRows) targetSet.add(String(r.user_id));
  return json({
    ok: true,
    guild_id: gid,
    targets: Array.from(targetSet),
    remaining,
    deepseek_remaining: deepseekRemaining,
    doubao_remaining: doubaoRemaining,
    claude_remaining: claudeRemaining,
    catgirl_remaining: catgirlRemaining,
    kouqiu_remaining: kouqiuRemaining,
    wine_truncate_remaining: wineTruncateRemaining,
    text_reverse_remaining: textReverseRemaining,
    huoxingwen_remaining: huoxingwenRemaining,
    wusu_stutter_remaining: wusuStutterRemaining,
    taisa_translator_remaining: taisaTranslatorRemaining,
    phantom_remaining: phantomRemaining,
    llm_enabled: gptEnabled,
    yubagu_enabled: dsEnabled,
    doubao_enabled: dbEnabled,
    generated_at: now,
  });
}
