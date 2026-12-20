import { plotHarvest } from './harvest-calculation';
/** 第三环施肥时，把肥料消耗、唯一判定与九格合并放在同一事务。 */
import type { FarmGameConfig } from '../farm-config';
import type { FarmCrop } from './crops';
import type { FarmLandDef } from './foundation';
import type { getGigantamaxRecipeState } from './gigantamax-recipe';
import { FarmPlotBuff } from './growth';

export function prepareGigantamaxCompletion(
  db: D1Database, guildId: string, userId: string, recipe: NonNullable<ReturnType<typeof getGigantamaxRecipeState>>,
  crop: FarmCrop, land: FarmLandDef, centerBuff: FarmPlotBuff | null | undefined,
  yieldPct: number, config: FarmGameConfig,
): D1PreparedStatement[] {
  const { block, rows } = recipe;
  const center = rows.find(plot => Number(plot.slot) === block.centerSlot);
  if (!recipe.ready || recipe.progress !== 2 || !center) throw new Error('极巨化结算计划缺少九格状态');
  const ids = rows.map(plot => Number(plot.id));
  const success = Math.random() * 100 < config.gigantamaxChancePct;
  const roll = db.prepare(`INSERT INTO farm_gigantamax_rolls (guild_id,user_id,block_key,crop_id,plot_ids,center_slot,success,created_at)
    SELECT ?,?,?,?,?,?,?,datetime('now') WHERE changes()=1
    ON CONFLICT(guild_id,user_id,block_key) DO UPDATE SET crop_id=excluded.crop_id,plot_ids=excluded.plot_ids,
      center_slot=excluded.center_slot,success=excluded.success,created_at=excluded.created_at
    WHERE farm_gigantamax_rolls.crop_id<>excluded.crop_id OR farm_gigantamax_rolls.plot_ids<>excluded.plot_ids`)
    .bind(guildId,userId,block.key,crop.id,ids.join(','),block.centerSlot,success?1:0);
  if (!success) return [roll];
  const amount = plotHarvest(crop,land,center,centerBuff,{giantBase:true,extraFertilizer:yieldPct});
  return [roll,
    db.prepare(`INSERT INTO farm_giants (guild_id,user_id,crop_id,trigger_slot,base_amount,block_key,is_gold,is_gigantamax,reward_multiplier)
      SELECT ?,?,?,?,?,?,0,1,? WHERE changes()=1`)
      .bind(guildId,userId,crop.id,block.centerSlot,amount,block.key,config.gigantamaxYieldMultiplier),
    db.prepare(`UPDATE farm_plots SET giant_id=last_insert_rowid(),state_version=state_version+1,updated_at=datetime('now')
      WHERE id IN (SELECT CAST(value AS INTEGER) FROM json_each(?)) AND changes()=1`).bind(JSON.stringify(ids)),
  ];
}
