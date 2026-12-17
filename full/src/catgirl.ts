/**
 * 猫娘翻译器：纯文本转换，不调用大模型。
 * 规则：每个标点符号（连续的一串标点视为一个整体）前面加一个「喵」；句尾没有标点时固定补一个「喵」。
 *   「我好，你好，大家好」  → 「我好喵，你好喵，大家好喵」
 *   「我好，你好，大家好。」→ 「我好喵，你好喵，大家好喵。」
 */
export const CATGIRL_MEOW = '喵';

/** 标点：Unicode 标点类（中英文标点、引号、括号、省略号、破折号等）+ 常见波浪号 */
const PUNCT_RUN_RE = /[\p{P}～~]+/gu;
const ENDS_PUNCT_RE = /[\p{P}～~]$/u;

export function catgirlTransform(text: string): string {
  const raw = String(text ?? '');
  const s = raw.trim();
  if (!s) return raw;
  // 在每个标点串前面加一个喵（「！！」这种连续标点只加一次）
  const out = s.replace(PUNCT_RUN_RE, (m) => CATGIRL_MEOW + m);
  // 句尾固定加一个喵：如果结尾已经是标点（前面已经加过喵），就不再重复加
  const chars = Array.from(out);
  const last = chars[chars.length - 1] || '';
  return ENDS_PUNCT_RE.test(last) ? out : out + CATGIRL_MEOW;
}
