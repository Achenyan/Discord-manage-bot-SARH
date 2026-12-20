/** 口球：纯文本转换，不调用大模型。每条消息按原文汉字/字母/数字的数量每 5 个一组，组间随机标点。 */
export const KOUQIU_GROUP_TEXT = '呜呜呜♥';
export const KOUQIU_PUNCTUATION = ['！', '#', '？', '。', '，', '*'] as const;
const KOUQIU_COUNT_CHAR_RE = /[\p{L}\p{N}]/u;

/** 只数汉字/字母/数字；标点、空格、换行等不计。 */
export function countKouqiuChars(text: string): number {
  let n = 0;
  for (const ch of Array.from(String(text ?? ''))) if (KOUQIU_COUNT_CHAR_RE.test(ch)) n++;
  return n;
}

function shufflePunctuation(rng: () => number): string[] {
  const arr = [...KOUQIU_PUNCTUATION];
  for (let i = arr.length - 1; i > 0; i--) {
    const raw = Number(rng());
    const j = Math.floor((Number.isFinite(raw) ? Math.max(0, Math.min(0.999999999, raw)) : 0) * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** 组间标点：六个等概率不放回抽取；抽完六个后重新洗牌再抽，以此类推。 */
export function kouqiuSeparators(count: number, rng: () => number = Math.random): string[] {
  const out: string[] = [];
  let bag: string[] = [];
  while (out.length < Math.max(0, Math.trunc(count))) {
    if (!bag.length) bag = shufflePunctuation(rng);
    out.push(bag.pop() as string);
  }
  return out;
}

/**
 * 「我是傻逼」=4 字→1 组：呜呜呜♥
 * 「我是傻逼的傻逼」=7 字→2 组：呜呜呜♥<标点>呜呜呜♥
 * 最后一组不加标点；只算汉字/字母/数字，空白与原标点都不计数也不保留。
 */
export function kouqiuTransform(text: string, rng: () => number = Math.random): string {
  const count = countKouqiuChars(text);
  const groups = Math.ceil(count / 5);
  if (groups <= 0) return '';
  const seps = kouqiuSeparators(groups - 1, rng);
  let out = KOUQIU_GROUP_TEXT;
  for (let i = 0; i < groups - 1; i++) out += seps[i] + KOUQIU_GROUP_TEXT;
  return out;
}
