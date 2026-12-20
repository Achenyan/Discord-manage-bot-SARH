/** Discord 交互 · 股票攻略分页与标的选择自动补全（自 interactions.ts 拆出）。 */
import type { Env } from '../../types';
import { getChartSnapshotSeq } from '../../chart-snap';
import { API, ephemeral, jsonResp, truncateComponentLabel } from '../../interaction-kit';
import { getActiveVip, listActiveVipCards, vipEffectParts, vipLimitText } from '../../vip';
import { FS_SYMBOL, MAIN_NAME, MAIN_SYMBOL, getBetConfig, getExposureConfig, getFeePercent, getFeeThreshold, getMainRoundQtyLimit, getShortConfig, getSymbolPriceMap, getTaxConfig, listSectors, listStockNews, listStockNewsPage, listStockTargets, taxRateAt, taxTiersText } from '../../stock';
import { getRealizedCumulative, getSymbolLimitStates, getUserStockPositions } from '../../stocktrading';
import { getBalance, listShopItems } from '../../seniority';
// ---------- 股票攻略（分页） ----------
const STOCK_GUIDE_PAGES: { title: string; body: string }[] = [
  {
    title: '股票全攻略 · 第 1/6 页 · 先认识三样东西',
    body: [
      '**资历**：你的通用货币，签到、抽奖、任务获得，可在商店消费。',
      '',
      '**资历证券**：用资历按当前股价换来的持仓，股票系统里的“份额”。',
      '',
      '**股价**：走势图最新一个点的值，单位「资历/证券」，会随时涨跌。',
      '',
      '建仓、结算、观望都要先用「股票类型」选定是哪一支。不同股票类型的持仓、空头、下注完全分开，互不抵扣。',
      '',
      '**双向兑换**：建仓是用资历换证券，结算是把证券换回资历，兑换比例就是当时的股价。证券本身不计息，盈亏全部来自买卖价差。',
      '',
      '**会拦住你的三种限制**：每轮交易额度、单账户敞口上限、累计税——分别见第 2、3、6 页。',
    ].join('\n'),
  },
  {
    title: '股票全攻略 · 第 2/6 页 · 做多（低买高卖）',
    body: [
      '**买入**：`/股票建仓 股票类型:资历证券 方向:做多 数量:N`',
      '· 花费 = 四舍五入(N × 现价) 资历；**买入不收手续费**；',
      '· 交易额至少 1 资历才能下单（现价 0.1 时至少要买 10 证券）。',
      '',
      '**卖出**：`/股票结算 股票类型:资历证券 方向:做多 数量:N`',
      '· 交易额 = N × 现价，按精确值计算；同样至少 1 资历才能卖（现价 0.1 时至少 10 证券）；',
      '· 手续费 = {feeNote}；',
      '· 实际到账 = 交易额 − 手续费 − 盈利税（没赚到钱时税为 0），最后对到账金额取整一次。',
      '',
      '股价涨，手里的证券更值钱；跌就亏损。没有强平，随时可以结算。',
      '',
      '{quotaLine}',
      '',
      '{capLine}',
      '',
      '**累计税**：卖出时如果这笔是赚的，手续费之外还会按「当天 / 本周累计净利润」再收一道税，见第 6 页。',
      '',
      '例（按当前手续费 {fee}%）：现价 10.5 建仓 4 → 花 42 资历；涨到 13 结算 4 → 交易额 {exBase}，手续费 {exFee}，到账 {exNet}，净赚 {exProfit}（还没进入累计税计税区间）。',
    ].join('\n'),
  },
  {
    title: '股票全攻略 · 第 3/6 页 · 做空（交保证金赌下跌）',
    body: [
      '**开空**：`/股票建仓 股票类型:资历证券 方向:做空 数量:N 杠杆倍率:L`',
      '· 最低保证金 = 1 倍杠杆保证金（数量 × 现价）× 杠杆倍数：2 倍就是 1 倍的两倍，5 倍就是五倍；不足 1 按 1 算，不填杠杆就用 {levMin} 倍下限；',
      '· **保证金不能自设**，一律按下限收，爆仓点也就固定了；',
      '· 盈亏只看「数量 × 杠杆 × 价差」，**不随保证金放大**；',
      '· 开空另收手续费 = {feeNote}（与保证金合计后只取整一次）；',
      '· 杠杆范围 {levMin}–{levMax} 倍，支持小数。',
      '',
      '**平仓**：`/股票结算 股票类型:资历证券 方向:做空 数量:N`',
      '· 盈亏 = (开仓价 − 现价) × 数量 × 杠杆，按精确值算，退还时统一取整；',
      '· 平仓手续费 = 交易额 × {fee}%，全部平仓同样收（不再按数量分档）；',
      '· 退还 = 释放的保证金 + 盈亏 − 手续费 − 盈利税，最后取整一次；最低 0，不倒扣。',
      '',
      '{shortCapLine}',
      '',
      '**爆仓点** = 开仓价 + 1 倍保证金 ÷ (数量 × 杠杆)，也就是 开仓价 ×（1 + 1 ÷ 杠杆）。价格涨到它就整仓强平、退还 0。',
      '**强平是自动的**：每次价格变动后系统都会检查，浮亏 ≥ 1 倍保证金就强平；板块股同样适用。',
      '',
      '例（按当前手续费 {fee}%）：现价 10 开空 3 张、5 倍杠杆 → 1 倍保证金 30 × 5 = 保证金 {shMargin} + 开空手续费 {shFeeOpen}，实际扣 {shCost}；爆仓点 {shLiq}',
      '· 跌到 9.5：盈亏 +7.5，平仓手续费 {shFeeDown}，退还 {shOutDown}',
      '· 涨到 10.1：盈亏 −1.5，平仓手续费 {shFeeUp}，退还 {shOutUp}',
      '· 涨到 {shLiq}：盈亏 {shLiqPnl}，整仓强平，退还 0',
      '（平仓手续费 {fee}% 下，做空要先赚回两边的费用才开始盈利）',
    ].join('\n'),
  },
  {
    title: '股票全攻略 · 第 4/6 页 · 观望（对做空者下注）',
    body: [
      '**查看做空者**：`/股票观望 模式:查看做空者`',
      '· 列出保证金、爆仓点、已下注人数；同一人在多个股票类型做空会分条列出；',
      '· 仅自己可见，每页 5 条，可翻页。',
      '',
      '**下注**：`/股票观望 模式:观望下注 被下注对象:<用户ID> 股票类型:资历证券 下注金额:N`',
      '· 下注立刻冻结注金，不能给自己下注；',
      '· 同一做空者的同一股票类型限 1 注，最多同时对 2 个不同做空者下注。',
      '',
      '**结算**：下注后经过 {moves} 次该股票类型的价格波动结算',
      '· 做空者整体浮亏 → 你拿到 注金 × {mult}',
      '· 做空者整体浮盈 → 注金归该做空者',
      '· 做空者爆仓 → 该股票类型下的下注者平分其保证金',
      '· 做空者提前全部平仓 → 按当时盈亏立即结算',
      '',
      '例：赔率 {mult} 倍，下注 20；{moves} 次波动后他整体浮亏 → 你到账 {example}，净赚 {profit}。',
    ].join('\n'),
  },
  {
    title: '股票全攻略 · 第 5/6 页 · 这么多股都是什么',
    body: [
      '**资历证券**',
      '· 也称大盘，完全由胡闹交易所控制涨跌，千万别想着研究走向',
      '',
      '**FS大盘**',
      '·  也称FS股，根据FS的动向控制涨跌，你可以尝试研究他本人',
      '',
      '**板块股**',
      '· 与服务器内的帖子挂钩，每30分钟根据帖子数据通过算法计算推进一次',
      '温馨提示：算法很胡闹，跟投需谨慎',
      '',
      '小贴士：有时候跟大流反着买会赚得更多！',
    ].join('\n'),
  },
  {
    title: '股票全攻略 · 第 6/6 页 · 手续费、结算与常见问题',
    body: [
      '**手续费**：在交易证券时会收取的费用，当前为 {fee}%（`/股票信息` 里也能看到实时值）：',
      '· {thresholdLine}；',
      '',
      '**怎么收**：',
      '· 做多：建仓不收，卖出结算收；',
      '· 做空：开空收，平仓也收（全部平仓同样收，比例相同）。',
      '',
      '**交易限制一览**：',
      '· 每轮额度：{quotaSummary}——每次价格变动之间，建仓 + 结算合计，变动后重置；',
      '· 敞口上限：{capSummary}；',
      '· 累计税：日 / 周两套梯度各自分段计算税额，取较高者执行（见下）。',
      '',
      '**累计税（分段）**：结算 / 平仓产生盈利时，在手续费之外再按「累计已实现净利润」分段征税；亏损不征，也不倒扣。',
      '· **税基 = 价差利润 − 手续费**（手续费可抵税）：赚 10、手续费交 11 的单子净利润 −1，不收税；',
      '· 日额度（当天 UTC+8 累计）：{taxDay}',
      '· 周额度（本周一零点起累计）：{taxWeek}',
      '· 填写的起征值是累计区间边界：未超过第一档的部分0%；超过一档后，仅该档到下一档之间的新增累计按该档边际税率计算。每笔只对本次新增的累计区间分段，已结算交易不追溯。',
      '· 日、周两套分别把本笔分段税额算出来，**取较高税额**执行，不叠加。VIP卡的积累税减免按百分点下调每个分段的边际税率。',
      '· 累计口径按当天 / 本周合并净利润计算；拆成小额多笔不会改变累计所处区间。',
      '',
      '**取整规则**：',
      '· 所有金额都按精确值参与计算，只在最终到账 / 扣款时取整一次；',
      '· 正数：小数 ≥ 0.5 进位，< 0.5 舍去；',
      '· 亏损（负数）：小数直接舍去，永不进位；',
      '· 花费与保证金不足 1 时按 1 算；',
      '· 爆仓瓜分保证金：每人向上取整（10 资历 3 人 → 每人 4 资历）。',
      '',
      '**结算**：做多卖出、做空平仓都按当前最新价立刻到账，并记入资历流水。',
      '',
      '**常见问题**：',
      '· 提示「这次操作已经处理过了」：那是网络重发，系统只执行一次，不会重复扣钱；',
      '· 持仓和空头在哪看：`/股票信息` 底部，或游客页 `/gupiao/`；',
      '· 想换一支股票：命令里「股票类型」换成对应板块名或代码即可，各支互不影响；',
      '· 提示「每轮价格变动后最多操作 N 张」：本轮额度见上方「交易限制一览」（建仓 + 结算共用），等下一次价格变动后重置；',
      '· 提示「已达敞口上限」：单账户在这支股票上的持仓撞到上限了，只能减仓，等别人卖出或上限被调整后再买。',
      '',
      '||老实赚钱，很枯燥吧||',
    ].join('\n'),
  },
];

export interface StockGuideVars {
  moves?: number;
  mult?: number;
  fee?: number;
  levMin?: number;
  levMax?: number;
  roundQty?: number;
  sectorQty?: number;
  capMain?: number;
  capSector?: number;
  capRatio?: number;
  shortCap?: number;
  feeThreshold?: number;
  taxDayText?: string;
  taxWeekText?: string;
}

/** 股票在展示时统一叫「XX股」：资历证券保持不变，FS大盘在列表里显示为 FS股 */
/** /股票建仓 · /股票结算 的「股票类型」自动补全：列出大盘 + 全部启用的板块股 */
export async function handleStockTargetAutocomplete(env: Env, interaction: any): Promise<Response> {
  const gid = String(interaction.guild_id || env.GUILD_ID || '');
  const opts: any[] = interaction.data?.options || [];
  const focused = opts.find((o: any) => o.focused);
  // 股票类型 / K线1~4 共用同一套候选
  const query = String(focused?.value ?? '').trim().toLowerCase();
  let choices: { name: string; value: string }[] = [{ name: MAIN_NAME, value: MAIN_SYMBOL }];
  if (gid) {
    try {
      const targets = await listStockTargets(env.DB, gid, true);
      for (const t of targets) {
        if (t.symbol === MAIN_SYMBOL) continue;
        choices.push({ name: `${stockDisplayName(t.symbol, t.name)}（${t.symbol}）`, value: t.symbol });
      }
    } catch (e) {
      console.error('[stock] autocomplete error', e);
    }
  }
  if (query) {
    choices = choices.filter((c) => c.name.toLowerCase().includes(query) || c.value.toLowerCase().includes(query));
  }
  return jsonResp({ type: 8, data: { choices: choices.slice(0, 25) } });
}

export function stockDisplayName(symbol: string, name: string): string {
  if (symbol === MAIN_SYMBOL) return name;
  if (symbol === FS_SYMBOL) return 'FS股';
  return name.endsWith('股') ? name : `${name}股`;
}
export function stockGuideData(page: number, vars?: StockGuideVars): { embeds: any[]; components: any[] } {
  const total = STOCK_GUIDE_PAGES.length;
  let p = Number.isInteger(page) ? page : 0;
  if (p < 0) p = 0;
  if (p > total - 1) p = total - 1;
  const pg = STOCK_GUIDE_PAGES[p];
  const moves = vars?.moves && vars.moves > 0 ? vars.moves : 3;
  const mult = vars?.mult && vars.mult > 0 ? vars.mult : 2;
  const fee = vars?.fee !== undefined && vars.fee >= 0 ? vars.fee : 5;
  const levMin = vars?.levMin !== undefined && vars.levMin > 0 ? vars.levMin : 1;
  const levMax = vars?.levMax !== undefined && vars.levMax >= levMin ? vars.levMax : 10;
  const roundQty = vars?.roundQty !== undefined && vars.roundQty > 0 ? vars.roundQty : 5;
  const sectorQtyText = vars?.sectorQty && vars.sectorQty > 0 ? `${vars.sectorQty} 张` : '不限量';
  const capMain = vars?.capMain && vars.capMain > 0 ? vars.capMain : 0;
  const capSector = vars?.capSector && vars.capSector > 0 ? vars.capSector : 0;
  const capRatio = vars?.capRatio && vars.capRatio > 0 ? vars.capRatio : 0;
  const shortCap = vars?.shortCap && vars.shortCap > 0 ? vars.shortCap : 0;
  const taxDayText = vars?.taxDayText || '未启用';
  const taxWeekText = vars?.taxWeekText || '未启用';
  const feeThreshold = vars?.feeThreshold && vars.feeThreshold > 0 ? vars.feeThreshold : 0;
  // 手续费写法（有门槛 / 无门槛两种）
  const feeNote = feeThreshold > 0 ? `交易额 × ${fee}%（交易额低于 ${feeThreshold} 资历时免收）` : `交易额 × ${fee}%`;
  const thresholdLine =
    feeThreshold > 0 ? `交易额低于 ${feeThreshold} 资历时不收手续费，达到后按 交易额 × ${fee}% 收取` : `当前没有手续费门槛，所有交易都按 交易额 × ${fee}% 收取`;
  // 敞口上限整句（关掉时不显示「不限量」这种病句，直接说当前不限制）
  const ratioNote = capRatio > 0 ? `，且不超过该股流通量的 ${capRatio}%` : '';
  const capTails = '撞到上限后只能减仓、不能加仓（已经超标的不会被强制卖出）。';
  const capLine =
    capMain > 0 && capSector > 0
      ? `**敞口上限**：资历证券单账户最多持有 ${capMain} 张，板块股单账户最多 ${capSector} 张${ratioNote}；${capTails}`
      : capMain > 0
        ? `**敞口上限**：资历证券单账户最多持有 ${capMain} 张${ratioNote}；板块股当前不限制；${capTails}`
        : capSector > 0
          ? `**敞口上限**：板块股单账户最多 ${capSector} 张${ratioNote}；资历证券当前不限制；${capTails}`
          : capRatio > 0
            ? `**敞口上限**：单账户持仓不超过该股流通量的 ${capRatio}%；${capTails}`
            : '**敞口上限**：当前不限制单账户持仓数量。';
  const capSummary =
    capMain > 0 || capSector > 0 || capRatio > 0
      ? `资历证券 ${capMain > 0 ? `${capMain} 张` : '不限'}、板块股 ${capSector > 0 ? `${capSector} 张` : '不限'}${capRatio > 0 ? `，且不超过流通量 ${capRatio}%` : ''}`
      : '当前不限制';
  const shortCapLine =
    shortCap > 0 ? `**做空敞口**：空头名义额（张数 × 现价）单账户最多 ${shortCap} 资历，与杠杆无关；开空时校验。` : '**做空敞口**：当前不限制空头名义额（按张数计入每轮额度）。';
  const quotaSectorText = vars?.sectorQty && vars.sectorQty > 0 ? `${vars.sectorQty} 张` : '';
  const quotaMainText = vars?.roundQty && vars.roundQty > 0 ? `${vars.roundQty} 张` : '';
  const quotaTail = '（建仓 + 结算共用一个额度），下一次价格变动后自动重置';
  const quotaLine =
    quotaMainText && quotaSectorText
      ? `**每轮额度**：资历证券 ${quotaMainText}，板块股各按自己的额度走，为 ${quotaSectorText}${quotaTail}。`
      : quotaMainText
        ? `**每轮额度**：资历证券 ${quotaMainText}${quotaTail}；板块股当前不限量。`
        : quotaSectorText
          ? `**每轮额度**：板块股 ${quotaSectorText}${quotaTail}；资历证券当前不限量。`
          : '**每轮额度**：当前不限制每次价格变动之间的交易张数。';
  const quotaSummary =
    quotaMainText && quotaSectorText
      ? `资历证券 ${quotaMainText}、板块股 ${quotaSectorText}`
      : quotaMainText
        ? `资历证券 ${quotaMainText}（板块股不限）`
        : quotaSectorText
          ? `板块股 ${quotaSectorText}（资历证券不限）`
          : '当前不限';
  // 做多例子：10.5 买 4 → 13 卖 4
  const exBase = 52;
  const exFee = (exBase * fee) / 100;
  const exNet = Math.round(exBase - exFee);
  const exProfit = exNet - 42;
  // 做空例子：现价 10 开空 3 张 5 倍 → 1 倍保证金 30 × 5 = 150，爆仓点 10 + 150/(3×5) = 20
  const shMargin = Math.max(1, Math.round(3 * 10)) * 5;
  const shLiq = 10 + (3 * 10) / (3 * 5); // 1 倍保证金 30 ÷ 15 = 2 → 爆仓点 12
  const shLiqPnl = (10 - shLiq) * 3 * 5;
  const shFeeOpen = (30 * fee) / 100;
  const shCost = Math.max(1, Math.round(shMargin + shFeeOpen));
  const shOutDown = Math.max(0, Math.round(shMargin + 7.5 - (28.5 * fee) / 100));
  const shOutUp = Math.max(0, Math.round(shMargin - 1.5 - (30.3 * fee) / 100));
  const example = 20 * mult;
  const profit = example - 20;
  const body = pg.body
    .replace(/\{moves\}/g, String(moves))
    .replace(/\{mult\}/g, String(mult))
    .replace(/\{example\}/g, String(example))
    .replace(/\{profit\}/g, String(profit))
    .replace(/\{fee\}/g, String(fee))
    .replace(/\{feeNote\}/g, feeNote)
    .replace(/\{thresholdLine\}/g, thresholdLine)
    .replace(/\{levMin\}/g, String(levMin))
    .replace(/\{levMax\}/g, String(levMax))
    .replace(/\{roundQty\}/g, String(roundQty))
    .replace(/\{sectorQty\}/g, sectorQtyText)
    .replace(/\{capLine\}/g, capLine)
    .replace(/\{quotaLine\}/g, quotaLine)
    .replace(/\{quotaSummary\}/g, quotaSummary)
    .replace(/\{capSummary\}/g, capSummary)
    .replace(/\{shortCapLine\}/g, shortCapLine)
    .replace(/\{exBase\}/g, String(exBase))
    .replace(/\{exFee\}/g, String(Math.round(exFee * 100) / 100))
    .replace(/\{exNet\}/g, String(exNet))
    .replace(/\{exProfit\}/g, String(exProfit))
    .replace(/\{shFeeOpen\}/g, String(Math.round(shFeeOpen * 100) / 100))
    .replace(/\{shCost\}/g, String(shCost))
    .replace(/\{shFeeDown\}/g, String(Math.round(((28.5 * fee) / 100) * 100) / 100))
    .replace(/\{shFeeUp\}/g, String(Math.round(((30.3 * fee) / 100) * 100) / 100))
    .replace(/\{shOutDown\}/g, String(shOutDown))
    .replace(/\{shOutUp\}/g, String(shOutUp))
    .replace(/\{shMargin\}/g, String(shMargin))
    .replace(/\{shLiq\}/g, String(shLiq))
    .replace(/\{shLiqPnl\}/g, String(shLiqPnl).replace('-', '−'))
    .replace(/\{taxDay\}/g, taxDayText)
    .replace(/\{taxWeek\}/g, taxWeekText);
  const embed = { title: pg.title, description: body.slice(0, 4000), color: 0x3fb950, footer: { text: `第 ${p + 1}/${total} 页 · /股票攻略` } };
  const components = [
    {
      type: 1,
      components: [
        { type: 2, style: 2, label: '上一页', custom_id: `stockguide:${p - 1}`, disabled: p <= 0 },
        { type: 2, style: 2, label: '下一页', custom_id: `stockguide:${p + 1}`, disabled: p >= total - 1 },
      ],
    },
  ];
  return { embeds: [embed], components };
}

export async function loadGuideVars(env: Env, gid: string): Promise<StockGuideVars | undefined> {
  if (!gid) return undefined;
  const [bet, fee, feeThreshold, short, roundQty, exposure, tax] = await Promise.all([
    getBetConfig(env.DB, gid).catch(() => null),
    getFeePercent(env.DB, gid).catch(() => null),
    getFeeThreshold(env.DB, gid).catch(() => null),
    getShortConfig(env.DB, gid).catch(() => null),
    getMainRoundQtyLimit(env.DB, gid).catch(() => null),
    getExposureConfig(env.DB, gid).catch(() => null),
    getTaxConfig(env.DB, gid).catch(() => null),
  ]);
  return {
    moves: bet?.settle_moves,
    mult: bet?.payout_multiplier,
    fee: fee ?? undefined,
    feeThreshold: feeThreshold ?? 0,
    levMin: short?.lev_min,
    levMax: short?.lev_max,
    roundQty: roundQty ?? undefined,
    sectorQty: exposure?.sector_round_qty,
    capMain: exposure?.main,
    capSector: exposure?.sector,
    capRatio: exposure?.ratio,
    shortCap: exposure?.short_cap,
    taxDayText: tax ? taxTiersText(tax.day) : undefined,
    taxWeekText: tax ? taxTiersText(tax.week) : undefined,
  };
}

export async function handleStockGuideButton(env: Env, interaction: any): Promise<Response> {
  const cid = String(interaction.data?.custom_id || '');
  const gid = interaction.guild_id || env.GUILD_ID || '';
  const m = /^stockguide:(-?\d+)$/.exec(cid);
  const page = m ? parseInt(m[1], 10) : 0;
  const vars = await loadGuideVars(env, gid);
  const data = stockGuideData(page, vars);
  return jsonResp({ type: 7, data: { content: '', embeds: data.embeds, components: data.components } });
}
