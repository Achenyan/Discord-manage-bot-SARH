/** 夺命大乌苏：大舌头文字转换。仅随机重复汉字/假名（表意文字），每字独立2~5次；每段/每个标点前最后一个可复制字不重复。 */

export const WUSU_MIN_COPIES = 2;
export const WUSU_MAX_COPIES = 5;

// 支持中文路径/查询参数的网址：匹配到空白、尖括号、引号或反引号为止，再剥离尾部普通标点。
const URL_PATTERN = /(?:https?:\/\/|www\.)[^\s<>"'`]+/gi;
const DISCORD_TOKEN_PATTERN = /<a?:[A-Za-z0-9_]+:\d+>|<@!?\d+>|<@&\d+>|<#\d+>|<\/[^>\n]+:\d+>|<t:\d+(?::[tTdDfFR])?>|@everyone|@here/g;
const URL_TRAILING_PUNCTUATION = /[.,!?;:，。！？；：、）】》]+$/;
const MASK_PREFIX = '\uE000';
const MASK_SUFFIX = '\uE001';

/** 仅汉字（含日文汉字）与平假名/片假名可被大舌头复制；英文、数字、emoji、标点空格都不复制。 */
export function isWusuStutterEligibleChar(ch: string): boolean {
  return /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(ch);
}

export function pickWusuCopies(rng: () => number = Math.random): number {
  const raw = Number(rng());
  const roll = Number.isFinite(raw) ? Math.min(0.999999, Math.max(0, raw)) : 0;
  return WUSU_MIN_COPIES + Math.floor(roll * (WUSU_MAX_COPIES - WUSU_MIN_COPIES + 1));
}

export function wusuStutterTransform(text: string, rng: () => number = Math.random): string {
  const raw = String(text ?? '');
  if (!raw) return raw;
  const protectedTokens: string[] = [];
  const mask = (token: string): string => {
    const index = protectedTokens.push(token) - 1;
    return `${MASK_PREFIX}${index}${MASK_SUFFIX}`;
  };
  let masked = raw;
  // 1) 代码块/行内代码整段保护（含围栏、内容、反引号）。
  masked = masked.replace(/```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)/g, (m) => mask(m));
  masked = masked.replace(/`[^`\n]+`/g, (m) => mask(m));
  masked = masked.replace(/`/g, (m) => mask(m));
  // 2) 网址整体保护，只把尾部普通标点留在外面。
  masked = masked.replace(URL_PATTERN, (match) => {
    let core = match, trailing = '';
    const trimmed = core.match(URL_TRAILING_PUNCTUATION);
    if (trimmed) { trailing = trimmed[0]; core = core.slice(0, -trailing.length); }
    return mask(core) + trailing;
  });
  // 3) Discord提及/频道/身份组/自定义表情/时间戳/@everyone/@here整体保护。
  masked = masked.replace(DISCORD_TOKEN_PATTERN, (match) => mask(match));
  // 4) Markdown格式标记保护：* _ ~ | > 与行首标题/列表标记；普通句读标点仍作为小句边界。
  masked = masked.replace(/^[ \t]*#{1,6}[ \t]+/gm, (m) => mask(m));
  masked = masked.replace(/^[ \t]*(?:[-+]|\d+\.)[ \t]+/gm, (m) => mask(m));
  masked = masked.replace(/[*_~|>]+/g, (m) => mask(m));

  const chars = Array.from(masked);
  const protectedTailIndexes = new Set<number>();
  let lastEligible = -1;
  const isBoundary = (ch: string): boolean => ch === '\n' || ch === '\r' || /\p{P}/u.test(ch);
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (isBoundary(ch)) {
      if (lastEligible >= 0) { protectedTailIndexes.add(lastEligible); lastEligible = -1; }
    } else if (isWusuStutterEligibleChar(ch)) lastEligible = i;
  }
  if (lastEligible >= 0) protectedTailIndexes.add(lastEligible);

  let out = '';
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (isWusuStutterEligibleChar(ch) && !protectedTailIndexes.has(i)) out += ch.repeat(pickWusuCopies(rng));
    else out += ch;
  }
  return out.replace(/\uE000(\d+)\uE001/g, (_match, index) => protectedTokens[Number(index)] ?? '');
}
