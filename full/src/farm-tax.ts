/** FS农场 · 农税：仅对粮食回收产生的资历收益征收的日 / 周积累税。 */
import {
  TAX_DEFAULT,
  parseTaxConfig,
  taxConfigJson,
  taxForRealized,
  taxRateAt,
  type TaxConfig,
  type TaxTier,
} from './accumulated-tax';

export interface FarmTaxCumulative {
  day: number;
  week: number;
}

export interface FarmTaxStatus extends FarmTaxCumulative {
  configured: boolean;
  dayRate: number;
  weekRate: number;
  effectiveRate: number;
}

export interface FarmRecycleTaxQuote {
  gross: number;
  tax: number;
  net: number;
  rate: number;
  dayRate: number;
  weekRate: number;
  cumulative: FarmTaxCumulative;
}

export async function getFarmTaxConfig(db: D1Database, guildId: string): Promise<TaxConfig> {
  try {
    const row = await db.prepare('SELECT config_json FROM farm_tax_config WHERE guild_id = ?').bind(guildId).first<{ config_json: string | null }>();
    return parseTaxConfig(row?.config_json);
  } catch {
    return TAX_DEFAULT;
  }
}

export async function saveFarmTaxConfig(db: D1Database, guildId: string, cfg: TaxConfig): Promise<TaxConfig> {
  const clean: TaxConfig = {
    day: [...cfg.day].sort((a, b) => a.upto - b.upto),
    week: [...cfg.week].sort((a, b) => a.upto - b.upto),
  };
  await db
    .prepare("INSERT INTO farm_tax_config (guild_id, config_json, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(guild_id) DO UPDATE SET config_json = excluded.config_json, updated_at = datetime('now')")
    .bind(guildId, taxConfigJson(clean))
    .run();
  return clean;
}

/** 当日（UTC+8 自然日）/ 本周（周一 00:00 起，UTC+8）粮食回收产生的资历收益累计（税前毛额）。 */
export async function getFarmTaxCumulative(db: D1Database, guildId: string, userId: string): Promise<FarmTaxCumulative> {
  try {
    const row = await db
      .prepare(
        "SELECT COALESCE(SUM(CASE WHEN date(created_at, '+8 hours') = date('now', '+8 hours') THEN gross_income ELSE 0 END), 0) AS day," +
          " COALESCE(SUM(CASE WHEN date(created_at, '+8 hours', 'weekday 0', '-6 days') = date('now', '+8 hours', 'weekday 0', '-6 days') THEN gross_income ELSE 0 END), 0) AS week" +
          ' FROM farm_tax_income WHERE guild_id = ? AND user_id = ?'
      )
      .bind(guildId, userId)
      .first<{ day: number; week: number }>();
    return { day: Number(row?.day ?? 0), week: Number(row?.week ?? 0) };
  } catch {
    return { day: 0, week: 0 };
  }
}

/** 农场页天气旁显示用：累计已回收资历与下一元所处的边际税率（实际税额仍按本笔跨档区间分段计算）。 */
export async function getFarmTaxStatus(db: D1Database, guildId: string, userId: string): Promise<FarmTaxStatus> {
  const [cfg, cum] = await Promise.all([getFarmTaxConfig(db, guildId), getFarmTaxCumulative(db, guildId, userId)]);
  const dayRate = taxRateAt(cum.day, cfg.day);
  const weekRate = taxRateAt(cum.week, cfg.week);
  return {
    configured: cfg.day.length > 0 || cfg.week.length > 0,
    day: cum.day,
    week: cum.week,
    dayRate,
    weekRate,
    effectiveRate: Math.max(dayRate, weekRate),
  };
}

/** 按股票积累税同口径计算一笔粮食回收资历收益的农税：本笔新增累计区间分段计税，日/周分别计算后取较高税额。 */
export async function quoteFarmRecycleTax(db: D1Database, guildId: string, userId: string, gross: number): Promise<FarmRecycleTaxQuote> {
  const income = Math.max(0, Math.trunc(Number(gross) || 0));
  const [cfg, cum] = await Promise.all([getFarmTaxConfig(db, guildId), getFarmTaxCumulative(db, guildId, userId)]);
  const calc = taxForRealized(income, cum.day, cum.week, cfg);
  const tax = Math.min(Math.max(0, Math.trunc(calc.tax)), income);
  return {
    gross: income,
    tax,
    net: income - tax,
    rate: calc.rate,
    dayRate: calc.dayRate,
    weekRate: calc.weekRate,
    cumulative: cum,
  };
}

export type { TaxConfig, TaxTier };

/** 供结算使用的严格快照。读取失败交给订单处理，避免套用零累计。 */
const dayIncome = "COALESCE(SUM(CASE WHEN date(created_at, '+8 hours') = date('now', '+8 hours') THEN gross_income ELSE 0 END), 0)";
const weekIncome = "COALESCE(SUM(CASE WHEN date(created_at, '+8 hours', 'weekday 0', '-6 days') = date('now', '+8 hours', 'weekday 0', '-6 days') THEN gross_income ELSE 0 END), 0)";
const incomeSource = 'FROM farm_tax_income WHERE guild_id = ? AND user_id = ?';
const configSource = "COALESCE((SELECT config_json FROM farm_tax_config WHERE guild_id = ?), '')";

export async function prepareFarmRecycleTax(db: D1Database, guildId: string, userId: string, gross: number) {
  const row = await db.prepare(
    `SELECT ${configSource} AS config, ${dayIncome} AS day, ${weekIncome} AS week ${incomeSource}`
  ).bind(guildId, guildId, userId).first<{ config: string; day: number; week: number }>();
  if (!row) throw new Error('农税快照读取失败');
  if (row.config) JSON.parse(row.config);
  const calc = taxForRealized(gross, row.day, row.week, parseTaxConfig(row.config));
  return {
    tax: calc.tax,
    net: gross - calc.tax,
    rate: calc.rate,
    guard: `${configSource} = ? AND EXISTS (SELECT COUNT(*) ${incomeSource} HAVING ${dayIncome} = ? AND ${weekIncome} = ?)`,
    bindings: [guildId, row.config, guildId, userId, row.day, row.week],
  };
}
