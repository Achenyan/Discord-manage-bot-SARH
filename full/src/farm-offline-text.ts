/** 离线收益规则文案：供离线按钮悬浮窗与 /离线模式 开启后的回复共用。 */
import { DEFAULT_FARM_GAME_CONFIG, type FarmGameConfig } from './farm-config';

type OfflineRewardConfig = Pick<FarmGameConfig, 'offlinePeriodMinutes' | 'offlineYieldPct'>;

export function farmOfflineRewardRuleText(cfg: OfflineRewardConfig = DEFAULT_FARM_GAME_CONFIG): string {
  const rawMinutes = Number(cfg.offlinePeriodMinutes);
  const periodMinutes = Number.isFinite(rawMinutes) && rawMinutes >= 1
    ? Math.trunc(rawMinutes)
    : DEFAULT_FARM_GAME_CONFIG.offlinePeriodMinutes;
  const periodText = periodMinutes % 60 === 0 ? `${periodMinutes / 60}小时` : `${periodMinutes}分钟`;
  const rawYield = Number(cfg.offlineYieldPct);
  const yieldPct = Number.isFinite(rawYield) && rawYield >= 0
    ? Math.round(rawYield * 100) / 100
    : DEFAULT_FARM_GAME_CONFIG.offlineYieldPct;
  return [
    `每满${periodText}为一个离线结算周期，不足一个完整周期不产出离线收益；`,
    `每个完整周期按有效在土作物的种子基础产量累计${yieldPct}%：同种作物先汇总全部有效地块的基础产量，再乘以完整周期数与${yieldPct}%，最后向下取整；`,
    '巨大化、极巨化作物不计入；被暴雨摧毁、因干涸枯死或被偷光的地块也不产出；',
    '离线收益只按种子基础产量计算，不受当前生长阶段、土地倍率、除草、肥料、翻地沤肥或天气加成影响；',
    '开启离线模式时不立即发放，关闭时一次性结算并放入农场仓库。',
  ].join('\n');
}
