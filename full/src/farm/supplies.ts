/** FS农场 · 每日肥料、农具及肥料背包。 */
import { businessDate, getSeniorityConfig } from '../seniority';
import { Env } from '../types';
import { FARM_STANLEY_FERTILIZER_ITEM_ID } from './catalog';
import { FarmPlayer, getEffectiveFarmLand, getFarmPlayer } from './foundation';
// ---------------- FS农场 · 农具与金农具 ----------------

/** 红土地每日自动发放的农具商品：普通肥料 / 高级肥料 / 史丹利复合肥（不含金坷垃与金农具） */
export const FARM_DAILY_FREE_FERTILIZER_ITEMS = { normal: 28, advanced: 29, stanley: FARM_STANLEY_FERTILIZER_ITEM_ID } as const;

export interface FarmDailyFertilizerGrant {
  granted: boolean;
  date: string;
  normal: number;
  advanced: number;
  stanley: number;
}

export function farmDailyFertilizerGrantMessage(grant: FarmDailyFertilizerGrant | null | undefined): string {
  if (!grant?.granted) return '';
  const parts: string[] = [];
  if (grant.normal > 0) parts.push(`普通肥料×${grant.normal}`);
  if (grant.advanced > 0) parts.push(`高级肥料×${grant.advanced}`);
  if (grant.stanley > 0) parts.push(`史丹利复合肥×${grant.stanley}`);
  return parts.length ? `今日红土地免费肥料已自动发放：${parts.join('、')}，已放入农具背包（仅当天发放，不补发）。` : '';
}

/**
 * 红土地每日自动发放肥料（Asia/Shanghai 自然日，仅当天，不补发）。
 * 通过 farm_daily_land_grants 的唯一键与 D1 batch 保证同一天只入包一次；
 * 先写发放记录，再在 delivered=0 时加背包，最后标记 delivered=1。
 */
export async function ensureDailyRedFertilizerGrant(env: Env, guildId: string, userId: string, nowMs: number = Date.now(), prefetchedPlayer?: FarmPlayer | null): Promise<FarmDailyFertilizerGrant> {
  const empty: FarmDailyFertilizerGrant = { granted: false, date: '', normal: 0, advanced: 0, stanley: 0 };
  const player = prefetchedPlayer !== undefined ? prefetchedPlayer : await getFarmPlayer(env.DB, guildId, userId).catch(() => null);
  const land = player ? await getEffectiveFarmLand(env.DB, guildId, player.land) : null;
  if (!land || (!(land.dailyFreeNormalFertilizer > 0) && !(land.dailyFreeAdvancedFertilizer > 0) && !(land.dailyFreeStanleyFertilizer > 0))) return empty;
  const cfg = await getSeniorityConfig(env.DB, guildId).catch(() => null);
  const timezone = String(cfg?.timezone || 'Asia/Shanghai');
  const date = businessDate(timezone, new Date(nowMs));
  const requested = [
    { key: 'red_normal_fertilizer', itemId: FARM_DAILY_FREE_FERTILIZER_ITEMS.normal, quantity: land.dailyFreeNormalFertilizer, kind: 'normal' as const },
    { key: 'red_advanced_fertilizer', itemId: FARM_DAILY_FREE_FERTILIZER_ITEMS.advanced, quantity: land.dailyFreeAdvancedFertilizer, kind: 'advanced' as const },
    { key: 'red_stanley_fertilizer', itemId: FARM_DAILY_FREE_FERTILIZER_ITEMS.stanley, quantity: land.dailyFreeStanleyFertilizer, kind: 'stanley' as const },
  ].filter((x) => x.quantity > 0);
  if (!requested.length) return { ...empty, date };

  // 高频页面刷新/操作回显的快路径：当天所有应发肥料都已发放则不再查商品、不再执行发放 batch。
  const grantKeys = requested.map((x) => x.key);
  const deliveredRows = await env.DB
    .prepare(`SELECT grant_key FROM farm_daily_land_grants WHERE guild_id = ? AND user_id = ? AND grant_date = ? AND delivered = 1 AND grant_key IN (${grantKeys.map(() => '?').join(',')})`)
    .bind(guildId, userId, date, ...grantKeys)
    .all<{ grant_key: string }>()
    .catch(() => ({ results: [] as Array<{ grant_key: string }> }));
  const deliveredToday = new Set((deliveredRows.results ?? []).map((r) => String(r.grant_key)));
  if (grantKeys.every((key) => deliveredToday.has(key))) return { ...empty, date };

  // 只对仍存在的普通/高级/史丹利肥料商品发放；管理员删除商品时不会凭空写入无效 item_id
  const ph = requested.map(() => '?').join(',');
  const existing = await env.DB
    .prepare(`SELECT id FROM seniority_shop_items WHERE guild_id = ? AND shop_key = 'farm' AND item_type = 'FARM_TOOL' AND tool_kind = 'FERTILIZER' AND id IN (${ph})`)
    .bind(guildId, ...requested.map((x) => x.itemId))
    .all<{ id: number }>()
    .catch(() => ({ results: [] as Array<{ id: number }> }));
  const existingIds = new Set((existing.results ?? []).map((r) => Number(r.id)));
  const eligible = requested.filter((x) => existingIds.has(x.itemId));
  if (!eligible.length) return { ...empty, date };

  const stmts: D1PreparedStatement[] = [];
  for (const it of eligible) {
    stmts.push(
      env.DB
        .prepare('INSERT OR IGNORE INTO farm_daily_land_grants (guild_id, user_id, grant_date, grant_key, item_id, quantity, delivered) VALUES (?, ?, ?, ?, ?, ?, 0)')
        .bind(guildId, userId, date, it.key, it.itemId, it.quantity)
    );
    stmts.push(
      env.DB
        .prepare(
          `INSERT INTO farm_tool_inventory (guild_id, user_id, item_id, quantity, updated_at)
           SELECT ?, ?, ?, g.quantity, datetime('now')
             FROM farm_daily_land_grants g
            WHERE g.guild_id = ? AND g.user_id = ? AND g.grant_date = ? AND g.grant_key = ? AND g.delivered = 0
           ON CONFLICT(guild_id, user_id, item_id) DO UPDATE SET
             quantity = farm_tool_inventory.quantity + excluded.quantity,
             updated_at = datetime('now')`
        )
        .bind(guildId, userId, it.itemId, guildId, userId, date, it.key)
    );
    stmts.push(
      env.DB
        .prepare('UPDATE farm_daily_land_grants SET delivered = 1 WHERE guild_id = ? AND user_id = ? AND grant_date = ? AND grant_key = ? AND delivered = 0')
        .bind(guildId, userId, date, it.key)
    );
  }
  const results = await env.DB.batch(stmts);
  const out: FarmDailyFertilizerGrant = { granted: false, date, normal: 0, advanced: 0, stanley: 0 };
  for (let i = 0; i < eligible.length; i++) {
    const invResult = results[i * 3 + 1];
    const changed = Number((invResult?.meta as { changes?: number } | undefined)?.changes ?? 0) > 0;
    if (!changed) continue;
    out.granted = true;
    if (eligible[i].kind === 'normal') out.normal += eligible[i].quantity;
    else if (eligible[i].kind === 'advanced') out.advanced += eligible[i].quantity;
    else out.stanley += eligible[i].quantity;
  }
  return out;
}
