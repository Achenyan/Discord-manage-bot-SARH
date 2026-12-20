/** FS农场拜访兼容门面：保留原有导出，实现位于 farm/visit-*。 */
export { FARM_VISIT_INTERACTIONS, FARM_VISIT_DEFAULT_COOLDOWN_MINUTES, FARM_VISIT_HELP_INTERACTIONS, FARM_VISIT_STEAL_INTERACTIONS, FARM_VISIT_GIANT_STEAL_COST, FarmVisit, getFarmVisitConfig, saveFarmVisitConfig, getFarmVisit, FARM_VISIT_MESSAGE_MAX_CHARS, getFarmVisitMaxInteractions, getFarmVisitHelpRemaining, getFarmVisitStealRemaining, isRevengeFarmVisit, getFarmVisitTheftPenaltyPct, getFarmVisitGiantStealMultiplier, getFarmVisitMessageMaxChars, normalizeFarmVisitMessage, canVisitorLeaveFarmMessage, leaveFarmVisitMessage, hasWheelbarrow, hasGoldenWheelbarrow, consumeFarmVisitNotices } from './farm/visit-core';
export { startFarmVisit, startRevengeFarmVisit } from './farm/visit-session';
export { buildFarmVisitView, buildFarmVisitPlantView, buildFarmVisitFertilizerMenu } from './farm/visit-views';
export { performFarmVisitAction, performFarmVisitFertilize, performFarmVisitSteal } from './farm/visit-actions';
export { FARM_VISIT_HISTORY_DAYS, FARM_VISIT_STEAL_MERGE_WINDOW_MS, buildFarmVisitHistory, verifyRecentFarmTheft } from './farm/visit-history';
