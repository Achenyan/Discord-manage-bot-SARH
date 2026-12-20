/** 日 / 周两套累计税梯度：股票积累税与 FS 农场农税共用同一套解析与分段计算。 */
export interface TaxTier {
  /** 分段起征值：累计额超过该值后，超出该边界的区间适用本档税率（字段名沿用旧名 upto） */
  upto: number;
  /** 该区间适用的边际税率（%） */
  rate: number;
}

export interface TaxConfig {
  day: TaxTier[];
  week: TaxTier[];
}

export const TAX_DEFAULT: TaxConfig = { day: [], week: [] };
export const TAX_MAX_TIERS = 12;
export const TAX_MAX_LIMIT = 1000000000;

/** 规范化：丢弃非法档位，按起征档位升序；税率表示累计额超过该起征值后、对应区间的边际税率。 */
export function normalizeTiers(raw: unknown): TaxTier[] {
  if (!Array.isArray(raw)) return [];
  const out: TaxTier[] = [];
  const seen = new Set<number>();
  for (const item of raw.slice(0, TAX_MAX_TIERS)) {
    const src = item as Record<string, unknown> | null;
    if (!src || typeof src !== 'object') continue;
    const upto = Number(src.upto);
    const rate = Number(src.rate);
    if (!Number.isInteger(upto) || upto < 1 || upto > TAX_MAX_LIMIT) continue;
    if (!Number.isInteger(rate) || rate < 0 || rate > 100) continue;
    if (seen.has(upto)) continue;
    seen.add(upto);
    out.push({ upto, rate });
  }
  return out.sort((a, b) => a.upto - b.upto);
}

export function parseTaxConfig(raw: unknown): TaxConfig {
  if (!raw) return TAX_DEFAULT;
  let obj: unknown = raw;
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) return TAX_DEFAULT;
    try {
      obj = JSON.parse(text);
    } catch {
      return TAX_DEFAULT;
    }
  }
  if (!obj || typeof obj !== 'object') return TAX_DEFAULT;
  const src = obj as Record<string, unknown>;
  return { day: normalizeTiers(src.day), week: normalizeTiers(src.week) };
}

export function taxConfigJson(cfg: TaxConfig): string {
  const clean = { day: normalizeTiers(cfg.day), week: normalizeTiers(cfg.week) };
  if (!clean.day.length && !clean.week.length) return '';
  return JSON.stringify(clean);
}

/** 当前累计额所处区间的下一单位边际税率（累计 ≥ 档位值取最高已达档）；未达最低档/空梯度 = 0% */
export function taxRateAt(cumulative: number, tiers: TaxTier[]): number {
  if (!tiers.length) return 0;
  const cum = Number.isFinite(cumulative) ? cumulative : 0;
  let rate = 0;
  for (const t of tiers) {
    if (t.upto > 0 && cum >= t.upto) rate = t.rate;
  }
  return rate;
}

/**
 * 单套税档对本次收益的分段原始税额（未取整）。
 * 累计区间 (0, t1] 税率 0%；(t1, t2] 用 r1；…；(tk, +∞) 用 rk。
 * beforeCumulative 是本笔之前的累计净收益（股票允许为负，负额先抵扣本笔收益，不产生负税）。
 * rateCut 为 VIP 税率减免百分点，逐档将边际税率下调，最低为 0。
 */
export function progressiveTaxRaw(profit: number, beforeCumulative: number, tiers: TaxTier[], rateCut = 0): number {
  if (!Number.isFinite(profit) || profit <= 0) return 0;
  const before = Number.isFinite(beforeCumulative) ? beforeCumulative : 0;
  const start = Math.max(0, before);
  const end = before + profit;
  if (!(end > start)) return 0;
  const cut = Number.isFinite(rateCut) ? Math.max(0, rateCut) : 0;
  let raw = 0;
  for (let i = 0; i < tiers.length; i++) {
    const low = tiers[i].upto;
    const high = i + 1 < tiers.length ? tiers[i + 1].upto : Infinity;
    const from = Math.max(start, low);
    const to = Math.min(end, high);
    if (!(to > from)) continue;
    const rate = Math.max(0, tiers[i].rate - cut);
    if (rate > 0) raw += ((to - from) * rate) / 100;
  }
  return raw;
}

export interface RealizedTaxResult {
  /** 本次税额相对本次收益的折算百分比（两位小数，用于账目/提示，不代表单一档位） */
  rate: number;
  /** 最终税额（整数资历，最多不超过本次收益四舍五入值） */
  tax: number;
  /** 日/周分别分段后的原始税额与折算百分比，用于展示和审计 */
  dayRawTax: number;
  weekRawTax: number;
  dayRate: number;
  weekRate: number;
}

/**
 * 股票与农税共用：按本笔之前累计计算本次收益的分段税。
 * 日/周各自对本次 (before, before+profit] 区间分段积分，取原始税额较高的一套，再四舍五入、封顶一次。
 * 注意 cumDayBefore / cumWeekBefore 必须是不含本笔收益的累计值。
 */
export function taxForRealized(
  profit: number,
  cumDayBefore: number,
  cumWeekBefore: number,
  cfg: TaxConfig,
  rateCut = 0
): RealizedTaxResult {
  if (!Number.isFinite(profit) || profit <= 0) {
    return { rate: 0, tax: 0, dayRawTax: 0, weekRawTax: 0, dayRate: 0, weekRate: 0 };
  }
  const dayRawTax = progressiveTaxRaw(profit, cumDayBefore, cfg.day, rateCut);
  const weekRawTax = progressiveTaxRaw(profit, cumWeekBefore, cfg.week, rateCut);
  const rawTax = Math.max(dayRawTax, weekRawTax);
  const tax = Math.min(Math.max(0, Math.round(rawTax)), Math.max(0, Math.round(profit)));
  const pct = (raw: number) => Math.round((raw / profit) * 10000) / 100;
  return {
    rate: pct(tax),
    tax,
    dayRawTax,
    weekRawTax,
    dayRate: pct(dayRawTax),
    weekRate: pct(weekRawTax),
  };
}

/** 日 / 周梯度的人话描述（攻略与审计用）：未超过第一档起征值的部分不税，其后各段按对应边际税率。 */
export function taxTiersText(tiers: TaxTier[]): string {
  if (!tiers.length) return '未启用';
  const clean = normalizeTiers(tiers);
  if (!clean.length) return '未启用';
  const parts: string[] = [`累计不超过 ${clean[0].upto} 的部分 0%`];
  for (let i = 0; i < clean.length; i++) {
    if (i + 1 < clean.length) parts.push(`超过 ${clean[i].upto} 至 ${clean[i + 1].upto} 的部分 ${clean[i].rate}%`);
    else parts.push(`超过 ${clean[i].upto} 的部分 ${clean[i].rate}%`);
  }
  return parts.join('；');
}

/** 严格校验后台提交的日 / 周额度：正整数起征档位、0-100 整数税率、最多 12 档、档位不重复。 */
export function validateTaxConfigInput(raw: unknown): { ok: true; config: TaxConfig } | { ok: false; error: string } {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const pick = (value: unknown, label: string): { ok: true; tiers: TaxTier[] } | { ok: false; error: string } => {
    if (value === undefined || value === null) return { ok: true, tiers: [] };
    if (!Array.isArray(value)) return { ok: false, error: `${label}梯度须为数组` };
    if (value.length > TAX_MAX_TIERS) return { ok: false, error: `${label}梯度最多 ${TAX_MAX_TIERS} 档` };
    const tiers: TaxTier[] = [];
    for (const item of value) {
      const s = (item ?? {}) as Record<string, unknown>;
      const upto = typeof s.upto === 'number' ? s.upto : parseInt(String(s.upto ?? '').trim(), 10);
      const rate = typeof s.rate === 'number' ? s.rate : parseInt(String(s.rate ?? '').trim(), 10);
      if (!Number.isInteger(upto) || upto < 1 || upto > TAX_MAX_LIMIT) return { ok: false, error: `${label}梯度的累计起征值须为 1-${TAX_MAX_LIMIT} 的整数` };
      if (!Number.isInteger(rate) || rate < 0 || rate > 100) return { ok: false, error: `${label}梯度的税率须为 0-100 的整数（%）` };
      if (tiers.some((t) => t.upto === upto)) return { ok: false, error: `${label}梯度的累计起征值不能重复` };
      tiers.push({ upto, rate });
    }
    return { ok: true, tiers };
  };
  const day = pick(src.day, '日');
  if (!day.ok) return day;
  const week = pick(src.week, '周');
  if (!week.ok) return week;
  return { ok: true, config: { day: day.tiers, week: week.tiers } };
}
