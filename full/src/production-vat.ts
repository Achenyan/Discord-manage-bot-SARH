/** FS农场 · 生产制品增值税：仅对“纯生产制品回收”产生的资历收益征收的独立日/周积累税。 */
import {
  TAX_DEFAULT,
  parseTaxConfig,
  taxConfigJson,
  taxForRealized,
  taxRateAt,
  type TaxConfig,
} from './accumulated-tax';

export interface ProductionVatCumulative {
  day: number;
  week: number;
}

export interface ProductionVatStatus extends ProductionVatCumulative {
  configured: boolean;
  dayRate: number;
  weekRate: number;
  effectiveRate: number;
}

export interface ProductionVatQuote {
  gross: number;
  tax: number;
  net: number;
  rate: number;
  dayRate: number;
  weekRate: number;
  cumulative: ProductionVatCumulative;
}

export async function getProductionVatConfig(db: D1Database, guildId: string): Promise<TaxConfig> {
  try {
    const row = await db.prepare('SELECT config_json FROM farm_vat_config WHERE guild_id = ?').bind(guildId).first<{ config_json: string | null }>();
    return parseTaxConfig(row?.config_json);
  } catch {
    return TAX_DEFAULT;
  }
}

export async function saveProductionVatConfig(db: D1Database, guildId: string, cfg: TaxConfig): Promise<TaxConfig> {
  const clean: TaxConfig = {
    day: [...cfg.day].sort((a, b) => a.upto - b.upto),
    week: [...cfg.week].sort((a, b) => a.upto - b.upto),
  };
  await db
    .prepare("INSERT INTO farm_vat_config (guild_id, config_json, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(guild_id) DO UPDATE SET config_json = excluded.config_json, updated_at = datetime('now')")
    .bind(guildId, taxConfigJson(clean))
    .run();
  return clean;
}

/** 当日（UTC+8 自然日）/ 本周（周一 00:00 起，UTC+8）纯生产制品回收产生的资历收益累计（税前毛额）。 */
export async function getProductionVatCumulative(db: D1Database, guildId: string, userId: string): Promise<ProductionVatCumulative> {
  try {
    const row = await db
      .prepare(
        "SELECT COALESCE(SUM(CASE WHEN date(created_at, '+8 hours') = date('now', '+8 hours') THEN gross_income ELSE 0 END), 0) AS day," +
          " COALESCE(SUM(CASE WHEN date(created_at, '+8 hours', 'weekday 0', '-6 days') = date('now', '+8 hours', 'weekday 0', '-6 days') THEN gross_income ELSE 0 END), 0) AS week" +
          ' FROM farm_vat_income WHERE guild_id = ? AND user_id = ?'
      )
      .bind(guildId, userId)
      .first<{ day: number; week: number }>();
    return { day: Number(row?.day ?? 0), week: Number(row?.week ?? 0) };
  } catch {
    return { day: 0, week: 0 };
  }
}

export async function getProductionVatStatus(db: D1Database, guildId: string, userId: string): Promise<ProductionVatStatus> {
  const [cfg, cum] = await Promise.all([getProductionVatConfig(db, guildId), getProductionVatCumulative(db, guildId, userId)]);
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

/** 单笔纯生产制品回收的增值税试算（供只读/管理用途）；订单结算使用严格快照 prepareProductionVatSettlement。 */
export async function quoteProductionVat(db: D1Database, guildId: string, userId: string, gross: number): Promise<ProductionVatQuote> {
  const income = Math.max(0, Math.trunc(Number(gross) || 0));
  const [cfg, cum] = await Promise.all([getProductionVatConfig(db, guildId), getProductionVatCumulative(db, guildId, userId)]);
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

/** 供订单结算使用的严格增值税快照；读取/解析失败直接抛出，由订单处理回滚拒绝。 */
export async function prepareProductionVatSettlement(db: D1Database, guildId: string, userId: string, gross: number) {
  const dayIncome = "COALESCE(SUM(CASE WHEN date(created_at, '+8 hours') = date('now', '+8 hours') THEN gross_income ELSE 0 END), 0)";
  const weekIncome = "COALESCE(SUM(CASE WHEN date(created_at, '+8 hours', 'weekday 0', '-6 days') = date('now', '+8 hours', 'weekday 0', '-6 days') THEN gross_income ELSE 0 END), 0)";
  const incomeSource = 'FROM farm_vat_income WHERE guild_id = ? AND user_id = ?';
  const configSource = "COALESCE((SELECT config_json FROM farm_vat_config WHERE guild_id = ?), '')";
  const row = await db.prepare(
    `SELECT ${configSource} AS config, ${dayIncome} AS day, ${weekIncome} AS week ${incomeSource}`
  ).bind(guildId, guildId, userId).first<{ config: string; day: number; week: number }>();
  if (!row) throw new Error('生产制品增值税快照读取失败');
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
