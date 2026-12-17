/** 金额取整规则（全站统一）
 *
 * - 正数：小数部分 ≥ 0.5 进位，< 0.5 舍去（四舍五入）
 * - 负数（亏损）：小数直接舍去，不进位（-2.6 → -2，-0.6 → 0）
 * - 本来就是整数的值原样返回
 *
 * 注意：交易额、保证金额外有「不足 1 按 1 算」的下限，用 ``roundAmountAtLeastOne``。
 */
export function roundAmount(value: number): number {
  if (!Number.isFinite(value)) return 0;
  // 本来就是整数（含浮点误差，如 -2.99999999999999）→ 原样返回，不参与取整
  const nearest = Math.round(value);
  if (Math.abs(value - nearest) < 1e-9) return nearest;
  if (value < 0) return -Math.floor(-value);
  return Math.round(value);
}

/** 四舍五入后不足 1 的按 1 算（避免极低股价下出现 0 花费） */
export function roundAmountAtLeastOne(value: number): number {
  return Math.max(1, roundAmount(value));
}

/** 平分金额时向上取整：10 元分给 3 人 → 每人 4 元（允许总额略超本金） */
export function roundSplitUp(total: number, parts: number): number {
  if (!Number.isFinite(total) || !Number.isFinite(parts) || parts <= 0) return 0;
  return Math.max(0, Math.ceil(total / parts));
}
