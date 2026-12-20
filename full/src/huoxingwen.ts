/**
 * 满山红葡萄酒：复刻 DeerTools 火星文转换器的“重度 + 关闭只用安全字符”规则。
 * 数据来源：https://deertools.cn/tools/huoxingwen 页面脚本内嵌的对照表与预设。
 * 策略：同音异形、繁体化（OpenCC s2t/t2s）、假名注音、拆字部首、标点装饰；每次命中随机按网站 harmonic 权重选择一个写法。
 */
import { Converter as Cn2TConverter } from 'opencc-js/cn2t';
import { Converter as T2CnConverter } from 'opencc-js/t2cn';
import { HUOXINGWEN_DD, HUOXINGWEN_PUNCT, HUOXINGWEN_R7 } from './huoxingwen-data';

export type HuoxingwenKind = 'homophone' | 'traditional' | 'kana' | 'split' | 'punct';
export interface HuoxingwenVariant { to: string; kind: HuoxingwenKind; hardness: number; }

const VARIANTS_BY_CHAR = new Map<string, HuoxingwenVariant[]>();
function addVariant(char: string, variant: HuoxingwenVariant): void {
  const existing = VARIANTS_BY_CHAR.get(char);
  if (existing) existing.push(variant);
  else VARIANTS_BY_CHAR.set(char, [variant]);
}
for (const row of HUOXINGWEN_DD) for (const v of row.variants) addVariant(row.char, { to: v.to, kind: v.kind, hardness: v.hardness });
for (const row of HUOXINGWEN_R7) addVariant(row.char, { to: row.to, kind: 'kana', hardness: row.hardness });
for (const [from, to] of HUOXINGWEN_PUNCT) addVariant(from, { to, kind: 'punct', hardness: 1 });
// 与网站一致：同字候选按 hardness 升序稳定排序（同 hardness 保留数据表顺序）。
for (const [char, list] of VARIANTS_BY_CHAR) VARIANTS_BY_CHAR.set(char, [...list].sort((a, b) => a.hardness - b.hardness));

let s2tConverter: ((text: string) => string) | null = null;
let t2sConverter: ((text: string) => string) | null = null;
function toTraditionalChars(text: string): string[] | null {
  try {
    if (!s2tConverter) s2tConverter = Cn2TConverter({ from: 'cn', to: 't' });
    const converted = [...s2tConverter(text)];
    return converted.length === [...text].length ? converted : null;
  } catch { return null; }
}
function toSimplifiedChars(text: string): string[] | null {
  try {
    if (!t2sConverter) t2sConverter = T2CnConverter({ from: 't', to: 'cn' });
    const converted = [...t2sConverter(text)];
    return converted.length === [...text].length ? converted : null;
  } catch { return null; }
}

/** 与 DeerTools 相同的 harmonic 权重抽取：越靠前（通常越常见/越轻度）权重越高，但每一种候选都有机会。 */
function pickWeighted(candidates: HuoxingwenVariant[], rng: () => number): HuoxingwenVariant {
  let total = 0;
  for (let i = 0; i < candidates.length; i++) total += 1 / (i + 1);
  const raw = Number(rng());
  let cursor = (Number.isFinite(raw) ? Math.max(0, Math.min(0.999999999, raw)) : 0) * total;
  for (let i = 0; i < candidates.length; i++) {
    cursor -= 1 / (i + 1);
    if (cursor <= 0 && candidates[i]) return candidates[i];
  }
  return candidates[candidates.length - 1];
}

// 保护 @提及、频道/命令链接、自定义表情、时间戳和网址整体不被转换。
const URL_PATTERN = /(?:https?:\/\/|www\.)[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=%]+/gi;
const DISCORD_TOKEN_PATTERN = /<a?:[A-Za-z0-9_]+:\d+>|<@!?\d+>|<@&\d+>|<#\d+>|<\/[^>\n]+:\d+>|<t:\d+(?::[tTdDfFR])?>|@everyone|@here/g;
const URL_TRAILING_PUNCTUATION = /[.,!?;:，。！？；：、）】》]+$/;
const MASK_PREFIX = '\uE000';
const MASK_SUFFIX = '\uE001';

function convertPlainText(text: string, rng: () => number): string {
  const originalChars = [...text];
  if (!originalChars.length) return text;
  const simplifiedChars = toSimplifiedChars(text);
  const traditionalChars = toTraditionalChars(text);
  let out = '';
  for (let i = 0; i < originalChars.length; i++) {
    const original = originalChars[i];
    const lookupChar = simplifiedChars?.[i] ?? original;
    const candidates: HuoxingwenVariant[] = [];
    const seen = new Set<string>();
    for (const v of VARIANTS_BY_CHAR.get(lookupChar) || []) {
      if (seen.has(v.to)) continue;
      seen.add(v.to);
      candidates.push(v);
    }
    const traditional = traditionalChars?.[i] ?? '';
    if (traditional && traditional !== original && !seen.has(traditional)) {
      seen.add(traditional);
      candidates.push({ to: traditional, kind: 'traditional', hardness: 2 });
    }
    if (!candidates.length) {
      out += original;
      continue;
    }
    out += pickWeighted(candidates, rng).to;
  }
  return out;
}

/**
 * 将整条消息按“重度 + 关闭安全字符限制”转换为火星文；默认每次调用使用 Math.random 随机候选。
 * 英文、数字、普通 emoji 及未收录汉字若没有繁体写法则原样保留；被保护的链接/提及整段原样保留。
 */
export function huoxingwenTransform(text: string, rng: () => number = Math.random): string {
  const raw = String(text ?? '');
  if (!raw) return raw;
  const protectedTokens: string[] = [];
  const mask = (token: string): string => {
    const index = protectedTokens.push(token) - 1;
    return `${MASK_PREFIX}${index}${MASK_SUFFIX}`;
  };
  let masked = raw.replace(URL_PATTERN, (match) => {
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
  const converted = convertPlainText(masked, rng);
  return converted.replace(/\uE000(\d+)\uE001/g, (_match, index) => protectedTokens[Number(index)] ?? '');
}
