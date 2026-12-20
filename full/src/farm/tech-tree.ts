import { getFarmTechTreeViews } from './tech-layout';
import { getFarmTechTreeUnlockedNodeIds } from './tech-effects';
import type { FarmTechTreePayload } from './tech-model';

export * from './tech-model';
export { getFarmTechTreeViews, saveFarmTechTreeCrop, type FarmTechTreeSaveResult } from './tech-layout';
export { getFarmTechTreeUnlockedNodeIds, summarizeFarmTechTreeEffects, getFarmTechTreeEffectTotals,
  attachFarmTechTreeEffectsToPlots, attachWeatherEffects } from './tech-effects';
export { unlockFarmTechTreeNode, type FarmTechTreeUnlockResult } from './tech-unlock';

export async function buildFarmTechTreePayload(db: D1Database, guildId: string, canEdit: boolean, userId: string):
  Promise<FarmTechTreePayload & { unlockedNodeIds: string[] }> {
  const [trees, unlockedNodeIds] = await Promise.all([
    getFarmTechTreeViews(db, guildId),
    getFarmTechTreeUnlockedNodeIds(db, guildId, userId),
  ]);
  return { canEdit, trees, unlockedNodeIds };
}
