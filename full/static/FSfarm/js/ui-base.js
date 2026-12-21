/** FS农场网页 · DOM 查询、转义、数字与坐标基础函数。 */
export const $ = (sel) => document.querySelector(sel);
export const $$ = (sel) => Array.from(document.querySelectorAll(sel));

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
export function fmtNum(n, digits = 2) {
  const v = Number(n);
  if (!Number.isFinite(v)) return '0';
  return String(Math.round(v * 10 ** digits) / 10 ** digits);
}

/** 作物雪碧图共 7 行（小麦/西瓜/番茄/大白菜/葡萄/柠檬/南瓜），row 为 0 起行号。 */
export function rowPos(row) { return `${(Number(row) / 7 * 100).toFixed(4)}%`; }
export function pctX(px, base = 1024) { return `${(px / base * 100).toFixed(5)}%`; }
export function pctY(px, base = 720) { return `${(px / base * 100).toFixed(5)}%`; }
