/** FS农场 · 农具持有查询（只读，不参与发放或消耗）。 */
import { Env } from '../types';
import { normalizeFarmToolKind } from './catalog';

/** 用户当前持有的全部农场农具种类（只统计数量 > 0 的背包项）；用于首页按钮与金农具效果判定 */
export async function listOwnedFarmToolKinds(env: Env, guildId: string, userId: string): Promise<Set<string>> {
  const r = await env.DB
    .prepare(
      `SELECT i.tool_kind AS tool_kind, SUM(inv.quantity) AS n
         FROM farm_tool_inventory inv
         JOIN seniority_shop_items i ON i.id = inv.item_id
        WHERE inv.guild_id = ? AND inv.user_id = ? AND inv.quantity > 0
          AND i.guild_id = ? AND i.shop_key = 'farm' AND i.item_type = 'FARM_TOOL'
        GROUP BY i.tool_kind`
    )
    .bind(guildId, userId, guildId)
    .all<{ tool_kind: string; n: number }>();
  const kinds = new Set<string>();
  for (const row of r.results ?? []) {
    if (Number(row.n) > 0) kinds.add(normalizeFarmToolKind(row.tool_kind));
  }
  return kinds;
}

export async function hasFarmToolKind(env: Env, guildId: string, userId: string, toolKind: string): Promise<boolean> {
  const kind = normalizeFarmToolKind(toolKind);
  if (!kind) return false;
  try {
    const row = await env.DB
      .prepare(
        `SELECT inv.item_id AS item_id
           FROM farm_tool_inventory inv
           JOIN seniority_shop_items i ON i.id = inv.item_id
          WHERE inv.guild_id = ? AND inv.user_id = ? AND inv.quantity > 0
            AND i.guild_id = ? AND i.shop_key = 'farm' AND i.item_type = 'FARM_TOOL'
            AND UPPER(TRIM(i.tool_kind)) = ?
          LIMIT 1`
      )
      .bind(guildId, userId, guildId, kind)
      .first<{ item_id: number }>();
    return !!row;
  } catch {
    return false;
  }
}
