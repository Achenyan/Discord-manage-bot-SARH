/** FS农场 · 玩家个人偏好（各项框选类一键开关、深色模式；每账号独立，缺省为开启框选/白天模式）。 */
export interface FarmUserPreferences {
  boxPlantSelect: boolean;
  boxHarvestSelect: boolean;
  boxClearSelect: boolean;
  boxCompostSelect: boolean;
  boxFertilizeSelect: boolean;
  darkMode: boolean;
}

export const DEFAULT_FARM_USER_PREFERENCES: FarmUserPreferences = {
  boxPlantSelect: true,
  boxHarvestSelect: true,
  boxClearSelect: true,
  boxCompostSelect: true,
  boxFertilizeSelect: true,
  darkMode: false,
};

export const FARM_USER_PREFERENCE_KEYS = [
  'boxPlantSelect',
  'boxHarvestSelect',
  'boxClearSelect',
  'boxCompostSelect',
  'boxFertilizeSelect',
  'darkMode',
] as const;
export type FarmUserPreferenceKey = (typeof FARM_USER_PREFERENCE_KEYS)[number];

export async function getFarmUserPreferences(db: D1Database, guildId: string, userId: string): Promise<FarmUserPreferences> {
  const row = await db
    .prepare('SELECT box_plant_select, box_harvest_select, box_clear_select, box_compost_select, box_fertilize_select, dark_mode FROM farm_user_preferences WHERE guild_id = ? AND user_id = ?')
    .bind(guildId, userId)
    .first<{
      box_plant_select?: number;
      box_harvest_select?: number;
      box_clear_select?: number;
      box_compost_select?: number;
      box_fertilize_select?: number;
      dark_mode?: number;
    }>();
  if (!row) return { ...DEFAULT_FARM_USER_PREFERENCES };
  return {
    boxPlantSelect: Number(row.box_plant_select) !== 0,
    boxHarvestSelect: Number(row.box_harvest_select) !== 0,
    boxClearSelect: Number(row.box_clear_select) !== 0,
    boxCompostSelect: Number(row.box_compost_select) !== 0,
    boxFertilizeSelect: Number(row.box_fertilize_select) !== 0,
    darkMode: Number(row.dark_mode) === 1,
  };
}

export async function saveFarmUserPreferences(
  db: D1Database,
  guildId: string,
  userId: string,
  patch: Partial<FarmUserPreferences>,
): Promise<FarmUserPreferences> {
  const current = await getFarmUserPreferences(db, guildId, userId);
  const next: FarmUserPreferences = {
    boxPlantSelect: typeof patch.boxPlantSelect === 'boolean' ? patch.boxPlantSelect : current.boxPlantSelect,
    boxHarvestSelect: typeof patch.boxHarvestSelect === 'boolean' ? patch.boxHarvestSelect : current.boxHarvestSelect,
    boxClearSelect: typeof patch.boxClearSelect === 'boolean' ? patch.boxClearSelect : current.boxClearSelect,
    boxCompostSelect: typeof patch.boxCompostSelect === 'boolean' ? patch.boxCompostSelect : current.boxCompostSelect,
    boxFertilizeSelect: typeof patch.boxFertilizeSelect === 'boolean' ? patch.boxFertilizeSelect : current.boxFertilizeSelect,
    darkMode: typeof patch.darkMode === 'boolean' ? patch.darkMode : current.darkMode,
  };
  await db
    .prepare(`INSERT INTO farm_user_preferences (guild_id, user_id, box_plant_select, box_harvest_select, box_clear_select, box_compost_select, box_fertilize_select, dark_mode, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(guild_id, user_id) DO UPDATE SET
        box_plant_select = excluded.box_plant_select,
        box_harvest_select = excluded.box_harvest_select,
        box_clear_select = excluded.box_clear_select,
        box_compost_select = excluded.box_compost_select,
        box_fertilize_select = excluded.box_fertilize_select,
        dark_mode = excluded.dark_mode,
        updated_at = datetime('now')`)
    .bind(
      guildId, userId,
      next.boxPlantSelect ? 1 : 0,
      next.boxHarvestSelect ? 1 : 0,
      next.boxClearSelect ? 1 : 0,
      next.boxCompostSelect ? 1 : 0,
      next.boxFertilizeSelect ? 1 : 0,
      next.darkMode ? 1 : 0,
    )
    .run();
  return next;
}
