/** 拜访目标下拉排序：按姓名拼音首字母 Z→A；同首字母按完整拼音倒序，仍相同则按玩家 ID 升序。 */
const PINYIN_COLLATOR = new Intl.Collator('zh-CN', {
  usage: 'sort',
  sensitivity: 'base',
  numeric: true,
});

// 标准普通话拼音各首字母分组的起始汉字；仅用于把汉字映射到首字母，拼音组内仍由 Intl.Collator 排序。
const PINYIN_BOUNDARIES = [
  ['A', '阿'], ['B', '八'], ['C', '擦'], ['D', '搭'], ['E', '蛾'], ['F', '发'], ['G', '噶'],
  ['H', '哈'], ['J', '击'], ['K', '喀'], ['L', '拉'], ['M', '妈'], ['N', '拿'], ['O', '哦'],
  ['P', '趴'], ['Q', '七'], ['R', '然'], ['S', '撒'], ['T', '他'], ['W', '挖'], ['X', '夕'],
  ['Y', '丫'], ['Z', '匝'],
];
const HAN_CHAR_RE = /\p{Script=Han}/u;
const ASCII_LETTER_RE = /^[A-Za-z]$/;
const LETTER_RANK = new Map(Array.from({ length: 26 }, (_, i) => [String.fromCharCode(65 + i), i]));

function visitTargetInitial(name) {
  const first = Array.from(String(name ?? '').trim().normalize('NFKC'))[0] || '';
  if (!first) return -1;
  if (ASCII_LETTER_RE.test(first)) return LETTER_RANK.get(first.toUpperCase()) ?? -1;
  if (!HAN_CHAR_RE.test(first)) return -1;
  let matched = '';
  for (const [letter, boundary] of PINYIN_BOUNDARIES) {
    if (PINYIN_COLLATOR.compare(first, boundary) >= 0) matched = letter;
    else break;
  }
  return LETTER_RANK.get(matched) ?? -1;
}

export function compareVisitTargets(a, b) {
  const nameA = String(a?.name ?? '').trim().normalize('NFKC');
  const nameB = String(b?.name ?? '').trim().normalize('NFKC');
  const rankA = visitTargetInitial(nameA);
  const rankB = visitTargetInitial(nameB);
  if (rankA !== rankB) return rankB - rankA;
  const byName = PINYIN_COLLATOR.compare(nameA, nameB);
  if (byName !== 0) return -byName;
  return String(a?.id ?? '').localeCompare(String(b?.id ?? ''), 'en', { numeric: true });
}

export function sortVisitTargets(players) {
  return [...(Array.isArray(players) ? players : [])].sort(compareVisitTargets);
}
