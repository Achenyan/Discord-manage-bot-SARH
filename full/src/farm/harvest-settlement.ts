/** 紧接地块占用或券累计，按上条语句实际影响行数决定入账。 */
export function harvestCredit(db: D1Database, guildId: string, userId: string,
  reward: { cropId: number; amount: number; propId: number; propQuantity: number }, expected = 1) {
  const prop = reward.propId > 0 && reward.propQuantity > 0;
  const table = prop ? 'prop_inventory' : 'farm_inventory';
  const key = prop ? 'prop_id' : 'crop_id';
  return db.prepare(`INSERT INTO ${table} (guild_id,user_id,${key},quantity,updated_at)
    SELECT ?,?,?,?,datetime('now') WHERE changes()=?
    ON CONFLICT(guild_id,user_id,${key}) DO UPDATE SET quantity=MAX(0,${table}.quantity+excluded.quantity),updated_at=datetime('now')`)
    .bind(guildId, userId, prop ? reward.propId : reward.cropId, prop ? reward.propQuantity : reward.amount, expected);
}
