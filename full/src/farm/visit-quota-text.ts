import { isTestMode } from '../auth';
import { Env } from '../types';
import { FARM_VISIT_HELP_INTERACTIONS, FARM_VISIT_STEAL_INTERACTIONS, FarmVisit, getFarmVisitQuotaMax } from './visit-core';

export const HELP_MAX = FARM_VISIT_HELP_INTERACTIONS;
export const STEAL_MAX = FARM_VISIT_STEAL_INTERACTIONS;

export function quotaText(help: number, steal: number, visit?: Pick<FarmVisit, 'used_super_steal'> | null): string {
  const { helpMax, stealMax } = getFarmVisitQuotaMax(visit);
  return `本次拜访剩余照料额度：${help}/${helpMax}，偷菜额度：${steal}/${stealMax}`;
}

/** 额度用完后的再次拜访提示：测试服无冷却可立即重开；正式服提示等待后台冷却。 */
export function revisitSuffix(env: Env): string {
  return isTestMode(env) ? '可立即重新发起拜访获取新额度（测试服无冷却）' : '请等待冷却结束后重新拜访';
}
