/** FS农场 · 玩家个人偏好（各项框选类一键开关、深色模式、启用作物极巨化；每账号独立，缺省为开启框选/白天模式/极巨化）。 */
export interface FarmUserPreferences {
  boxPlantSelect: boolean;
  boxHarvestSelect: boolean;
  boxClearSelect: boolean;
  boxCompostSelect: boolean;
  boxFertilizeSelect: boolean;
  darkMode: boolean;
  gigantamaxEnabled: boolean;
}

export const DEFAULT_FARM_USER_PREFERENCES: FarmUserPreferences = {
  boxPlantSelect: true,
  boxHarvestSelect: true,
  boxClearSelect: true,
  boxCompostSelect: true,
  boxFertilizeSelect: true,
  darkMode: false,
  gigantamaxEnabled: true,
};

export const FARM_USER_PREFERENCE_KEYS = [
  'boxPlantSelect',
  'boxHarvestSelect',
  'boxClearSelect',
  'boxCompostSelect',
  'boxFertilizeSelect',
  'darkMode',
  'gigantamaxEnabled',
] as const;
export type FarmUserPreferenceKey = (typeof FARM_USER_PREFERENCE_KEYS)[number];

export async function getFarmUserPreferences(db: D1Database, guildId: string, userId: string): Promise<FarmUserPreferences> {
  const row = await db
    .prepare('SELECT box_plant_select, box_harvest_select, box_clear_select, box_compost_select, box_fertilize_select, dark_mode, gigantamax_enabled FROM farm_user_preferences WHERE guild_id = ? AND user_id = ?')
    .bind(guildId, userId)
    .first<{
      box_plant_select?: number;
      box_harvest_select?: number;
      box_clear_select?: number;
      box_compost_select?: number;
      box_fertilize_select?: number;
      dark_mode?: number;
      gigantamax_enabled?: number;
    }>();
  if (!row) return { ...DEFAULT_FARM_USER_PREFERENCES };
  return {
    boxPlantSelect: Number(row.box_plant_select) !== 0,
    boxHarvestSelect: Number(row.box_harvest_select) !== 0,
    boxClearSelect: Number(row.box_clear_select) !== 0,
    boxCompostSelect: Number(row.box_compost_select) !== 0,
    boxFertilizeSelect: Number(row.box_fertilize_select) !== 0,
    darkMode: Number(row.dark_mode) === 1,
    gigantamaxEnabled: Number(row.gigantamax_enabled) !== 0,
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
    gigantamaxEnabled: typeof patch.gigantamaxEnabled === 'boolean' ? patch.gigantamaxEnabled : current.gigantamaxEnabled,
  };
  await db
    .prepare(`INSERT INTO farm_user_preferences (guild_id, user_id, box_plant_select, box_harvest_select, box_clear_select, box_compost_select, box_fertilize_select, dark_mode, gigantamax_enabled, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(guild_id, user_id) DO UPDATE SET
        box_plant_select = excluded.box_plant_select,
        box_harvest_select = excluded.box_harvest_select,
        box_clear_select = excluded.box_clear_select,
        box_compost_select = excluded.box_compost_select,
        box_fertilize_select = excluded.box_fertilize_select,
        dark_mode = excluded.dark_mode,
        gigantamax_enabled = excluded.gigantamax_enabled,
        updated_at = datetime('now')`)
    .bind(
      guildId, userId,
      next.boxPlantSelect ? 1 : 0,
      next.boxHarvestSelect ? 1 : 0,
      next.boxClearSelect ? 1 : 0,
      next.boxCompostSelect ? 1 : 0,
      next.boxFertilizeSelect ? 1 : 0,
      next.darkMode ? 1 : 0,
      next.gigantamaxEnabled ? 1 : 0,
    )
    .run();
  return next;
}

/**
 * 关闭「启用作物极巨化」时，立即作废本人所有未完成的极巨化配方进度：
 * - 把中心格 28/29/30 肥料事件上的极巨化绑定改成 9 个 0（配方进度函数会忽略；原肥料生效时间/效果不改）；
 * - 删除本人 farm_gigantamax_rolls 的判定记录。
 * 不删除已形成的极巨化作物/雕像，也不改普通巨大化/金巨大化状态。
 */
export async function clearFarmGigantamaxProgress(db: D1Database, guildId: string, userId: string): Promise<void> {
  const rows = await db
    .prepare("SELECT id, fert_boost_events FROM farm_plots WHERE guild_id = ? AND user_id = ? AND slot IN (5, 6, 9, 10) AND fert_boost_events IS NOT NULL AND fert_boost_events <> ''")
    .bind(guildId, userId)
    .all<{ id: number; fert_boost_events: string }>();
  const statements: D1PreparedStatement[] = [];
  const zeros = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const row of rows.results ?? []) {
    let events: unknown;
    try { events = JSON.parse(String(row.fert_boost_events || '[]')); } catch { continue; }
    if (!Array.isArray(events)) continue;
    let changed = false;
    const next = events.map((event: any) => {
      if (!event || typeof event !== 'object') return event;
      const itemId = Number(event.itemId);
      const hasGmaxBinding = Array.isArray(event.gmaxPlotIds) || Array.isArray(event.gmaxCropIds);
      if (!(itemId === 28 || itemId === 29 || itemId === 30) && !hasGmaxBinding) return event;
      changed = true;
      return { ...event, gmaxPlotIds: zeros.slice(), gmaxCropIds: zeros.slice() };
    });
    if (changed) statements.push(db.prepare("UPDATE farm_plots SET fert_boost_events = ?, updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND user_id = ?").bind(JSON.stringify(next), Number(row.id), guildId, userId));
  }
  statements.push(db.prepare('DELETE FROM farm_gigantamax_rolls WHERE guild_id = ? AND user_id = ?').bind(guildId, userId));
  await db.batch(statements);
}
