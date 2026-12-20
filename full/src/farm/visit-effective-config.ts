/**
 * FS农场拜访 · 测试服有效冷却配置。
 * 仅当 Worker 设置 TEST_MODE 时把拜访冷却视为 0：不改动数据库中的后台冷却配置，
 * 正式服不带 TEST_MODE 部署后 getEffectiveFarmVisitCooldownMinutes 自动回退到原配置（回归清单见 _audit/REFACTOR_REPORT.md）。
 */
import { isTestMode } from '../auth';
import { Env } from '../types';
import { FARM_VISIT_DEFAULT_COOLDOWN_MINUTES, getFarmVisitConfig } from './visit-core';

/** 测试服强制关闭 FS农场拜访冷却（包含普通拜访冷却检查与地雷触发的强制冷却效果）。 */
export function isFarmVisitCooldownDisabled(env: Env): boolean {
  return isTestMode(env);
}

/** 当前环境真正生效的拜访冷却分钟数：测试服恒为 0；正式服为数据库配置（缺省 60）。 */
export async function getEffectiveFarmVisitCooldownMinutes(env: Env, guildId: string): Promise<number> {
  if (isFarmVisitCooldownDisabled(env)) return 0;
  try {
    const cfg = await getFarmVisitConfig(env.DB, guildId);
    const n = Number(cfg.cooldown_minutes);
    return Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : FARM_VISIT_DEFAULT_COOLDOWN_MINUTES;
  } catch {
    return FARM_VISIT_DEFAULT_COOLDOWN_MINUTES;
  }
}
