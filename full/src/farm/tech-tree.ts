import { getFarmTechTreeViews } from './tech-layout';
import { getFarmTechTreeUnlockedNodeIds } from './tech-effects';
import { FARM_TECH_TREE_LAND_BACKGROUNDS, type FarmTechTreePayload } from './tech-model';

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
  const landRow = await db.prepare('SELECT land FROM farm_players WHERE guild_id = ? AND user_id = ?').bind(guildId, userId).first<{ land?: string }>().catch(() => null);
  const rawLand = String(landRow?.land || '');
  const viewerLandKey = rawLand === 'red_land' || rawLand === 'black_land' || rawLand === 'yellow_land' ? rawLand : 'yellow_land';
  return { canEdit, trees, unlockedNodeIds, viewerLandKey, landBackgrounds: FARM_TECH_TREE_LAND_BACKGROUNDS };
}
