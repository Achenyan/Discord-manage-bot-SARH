/** 成形时固定田地、肥料、天气的基础收成。科技只在果实结算或预览时叠加。 */
export function giantFruitReward(base: number, multiplier: number, techPct: unknown): number {
  const factor = 1 + Math.max(0, Number(techPct) || 0) / 100;
  return Math.max(1, Math.floor(Math.trunc(base) * multiplier * factor));
}
