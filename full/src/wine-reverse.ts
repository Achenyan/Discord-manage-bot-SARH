/** 洗脚用红酒新效果：整句说话颠倒。普通字符按字素倒序，Discord标记/URL/代码块等特殊块内部保持完整并随整句移动。 */
export const TEXT_REVERSE_USES_PER_USE = 5;

const SPECIAL_BLOCK_RE = /```[\s\S]*?```|`[^`\n]*`|<https?:\/\/[^>\s]+>|https?:\/\/[^\s<>，。！？；：、|]+|\[[^\]\n]+\]\([^)\s]+\)|<a?:[A-Za-z0-9_~]+:\d+>|<@[!&]?\d+>|<#\d+>|<t:\d+(?::[tTdDfFR])?>|<\/?[A-Za-z0-9_ -]+:\d+>/g;

function splitGraphemes(text: string): string[] {
  if (!text) return [];
  const Segmenter = (Intl as any)?.Segmenter;
  if (typeof Segmenter === 'function') {
    const segmenter = new Segmenter('zh', { granularity: 'grapheme' });
    return Array.from(segmenter.segment(text), (part: any) => String(part.segment));
  }
  return Array.from(text);
}

function pushPlainTokens(tokens: string[], plain: string): void {
  if (!plain) return;
  for (const grapheme of splitGraphemes(plain)) tokens.push(grapheme);
}

export function textReverseTransform(text: string): string {
  const raw = String(text ?? '');
  if (!raw) return raw;
  const tokens: string[] = [];
  let last = 0;
  SPECIAL_BLOCK_RE.lastIndex = 0;
  for (const match of raw.matchAll(SPECIAL_BLOCK_RE)) {
    const index = match.index ?? 0;
    if (index > last) pushPlainTokens(tokens, raw.slice(last, index));
    tokens.push(match[0]);
    last = index + match[0].length;
  }
  if (last < raw.length) pushPlainTokens(tokens, raw.slice(last));
  return tokens.reverse().join('');
}
