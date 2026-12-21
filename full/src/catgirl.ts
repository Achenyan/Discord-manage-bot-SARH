/**
 * 猫娘翻译器：纯文本转换，不调用大模型。
 * 规则：每个标点符号（连续的一串标点视为一个整体）前面加一个「喵」；句尾没有标点时固定补一个「喵」。
 *   「我好，你好，大家好」  → 「我好喵，你好喵，大家好喵」
 *   「我好，你好，大家好。」→ 「我好喵，你好喵，大家好喵。」
 * 表情与链接（自定义/Unicode 表情、网址、Markdown 链接、@提及、频道、时间戳等 Discord 标记）整体原样保留。
 */
export const CATGIRL_MEOW = '喵';

/** 标点：Unicode 标点类（中英文标点、引号、括号、省略号、破折号等）+ 常见波浪号 */
const PUNCT_RUN_RE = /[\p{P}～~]+/gu;
const ENDS_PUNCT_RE = /[\p{P}～~]$/u;
const DISCORD_TOKEN_PATTERN = /<a?:[A-Za-z0-9_]+:\d+>|<@!?\d+>|<@&\d+>|<#\d+>|<\/[^>\n]+:\d+>|<t:\d+(?::[tTdDfFR])?>|@everyone|@here/g;
const URL_PATTERN = /(?:https?:\/\/|www\.)[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=%]+/gi;
const MARKDOWN_LINK_PATTERN = /\[[^\]\n]+\]\([^()\s]+\)/g;
const URL_TRAILING_PUNCTUATION = /[.,!?;:，。！？；：、）】》]+$/;
const EMOJI_PATTERN = /(?:\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?(?:\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?(?:\p{Emoji_Modifier})?)*|[\u{1F1E6}-\u{1F1FF}]{2}|[0-9#*]\uFE0F?\u20E3)+/gu;
const MASK_PREFIX = '\uE000';
const MASK_SUFFIX = '\uE001';

export function catgirlTransform(text: string): string {
  const raw = String(text ?? '');
  const s = raw.trim();
  if (!s) return raw;
  // 先把受保护的表情/链接/提及整段占位，转换完再原样还原，避免标点规则把它们的语法插坏。
  const protectedTokens: string[] = [];
  const mask = (token: string): string => `${MASK_PREFIX}${protectedTokens.push(token) - 1}${MASK_SUFFIX}`;
  let masked = s.replace(MARKDOWN_LINK_PATTERN, (match) => mask(match));
  masked = masked.replace(URL_PATTERN, (match) => {
    let core = match;
    let trailing = '';
    const trimmed = core.match(URL_TRAILING_PUNCTUATION);
    if (trimmed) {
      trailing = trimmed[0];
      core = core.slice(0, -trailing.length);
    }
    return mask(core) + trailing;
  });
  masked = masked.replace(DISCORD_TOKEN_PATTERN, (match) => mask(match));
  masked = masked.replace(EMOJI_PATTERN, (match) => mask(match));
  // 在每个标点串前面加一个喵（「！！」这种连续标点只加一次）
  const out = masked.replace(PUNCT_RUN_RE, (m) => CATGIRL_MEOW + m);
  // 句尾固定加一个喵：如果结尾已经是标点（前面已经加过喵），就不再重复加
  const chars = Array.from(out);
  const last = chars[chars.length - 1] || '';
  const withEnd = ENDS_PUNCT_RE.test(last) ? out : out + CATGIRL_MEOW;
  return withEnd.replace(/\uE000(\d+)\uE001/g, (_match, index) => protectedTokens[Number(index)] ?? '');
}
