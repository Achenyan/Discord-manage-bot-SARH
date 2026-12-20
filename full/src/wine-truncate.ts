/** 洗脚用红酒：整条消息按文字总数保留30%（向下取整）原字符，其余非标点文字原位逐个替换为随机符号。 */
export const WINE_TRUNCATE_SYMBOLS = [
  '#', '@', '&', '*', '！', '￥', '%', '…', '？', '/', '、', '~', '}',
  'Α', 'Β', 'Γ', 'Δ', 'Ε', 'Ζ', 'Η', 'Θ', 'Ι', 'Κ', 'Λ', 'Μ', 'Ν', 'Ξ', 'Ο', 'Π', 'Ρ', 'Σ', 'Τ', 'Υ', 'Φ', 'Χ', 'Ψ', 'Ω',
  'α', 'β', 'γ', 'δ', 'ε', 'ζ', 'η', 'θ', 'ι', 'κ', 'λ', 'μ', 'ν', 'ξ', 'ο', 'π', 'ρ', 'σ', 'τ', 'υ', 'φ', 'χ', 'ψ', 'ω',
  '锟', '斤', '拷', '烫',
] as const;
export const WINE_TRUNCATE_KEEP_PERCENT = 30;
const PUNCTUATION_CHAR_RE = /^\p{P}$/u;

function randomUnit(rng: () => number): number {
  const raw = Number(rng());
  return Number.isFinite(raw) ? Math.max(0, Math.min(0.999999999, raw)) : 0;
}

function isUnicodePunctuation(char: string): boolean {
  return PUNCTUATION_CHAR_RE.test(char);
}

/** 整条消息非标点文字（Unicode 码点）中应保留的原文字数：floor(总数 × 30%)。 */
export function wineTruncateKeepCount(text: string): number {
  let count = 0;
  for (const char of Array.from(String(text ?? ''))) if (!isUnicodePunctuation(char)) count++;
  return Math.floor(count * WINE_TRUNCATE_KEEP_PERCENT / 100);
}

/**
 * 整条消息统一计算保留字数，而不是每个标点分段各自取整。
 * - 标点（Unicode \p{P}）不计数、不替换、原位置原样保留；
 * - 中文、字母、数字、空格、emoji 等非标点字符各计 1 个；
 * - 在全部非标点字符中随机选 floor(总数 × 30%) 个位置保留原字符；
 * - 其余每个位置独立从 # @ & * ！ ￥ % … ？ / 、 ~ }、24个希腊大写字母、24个希腊小写字母及“锟斤拷烫”中有放回随机抽 1 个字符原位替换，总字符数和顺序不变。
 */
export function wineTruncateTransform(text: string, rng: () => number = Math.random): string {
  const raw = String(text ?? '');
  if (!raw) return raw;
  const chars = Array.from(raw);
  const textIndexes: number[] = [];
  for (let index = 0; index < chars.length; index++) {
    if (!isUnicodePunctuation(chars[index])) textIndexes.push(index);
  }
  const keepCount = Math.floor(textIndexes.length * WINE_TRUNCATE_KEEP_PERCENT / 100);
  // 部分 Fisher-Yates：在整条消息的全部非标点字符里均匀抽取 keepCount 个不同位置保留。
  const positions = textIndexes.slice();
  for (let i = 0; i < keepCount; i++) {
    const j = i + Math.floor(randomUnit(rng) * (positions.length - i));
    [positions[i], positions[j]] = [positions[j], positions[i]];
  }
  const keep = new Set(positions.slice(0, keepCount));
  let out = '';
  for (let index = 0; index < chars.length; index++) {
    const char = chars[index];
    if (isUnicodePunctuation(char) || keep.has(index)) {
      out += char;
    } else {
      out += WINE_TRUNCATE_SYMBOLS[Math.floor(randomUnit(rng) * WINE_TRUNCATE_SYMBOLS.length)];
    }
  }
  return out;
}
