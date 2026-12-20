/** FS农场后台配置 · 商店商品删除、补货与排序。 */
import { Env } from '../../types';
import { json, jsonError } from '../../auth';
import { addAudit } from '../../db';
import { requireSeniorityPerm } from '../../api/seniority';
import { listShopItems, reorderShopItems } from '../../seniority';
import { listFarmShopCosts } from '../../farmshop';
import { FARM_SHOP_KEY as SHOP_KEY, farmGuildId as guildId } from './common';

/** DELETE /api/farm/shop/:id */
export async function handleFarmShopDelete(request: Request, env: Env, id: number): Promise<Response> {
  const g = await requireSeniorityPerm(request, env, 'shop');
  if (!g.ok) return g.res;
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  const cur = await env.DB
    .prepare('SELECT id, name FROM seniority_shop_items WHERE id = ? AND guild_id = ? AND shop_key = ?')
    .bind(id, gid, SHOP_KEY)
    .first<{ id: number; name: string }>();
  if (!cur) return jsonError(404, '商品不存在');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM farm_shop_costs WHERE guild_id = ? AND item_id = ?').bind(gid, id),
    env.DB.prepare("DELETE FROM seniority_shop_items WHERE id = ? AND guild_id = ? AND shop_key = 'farm'").bind(id, gid),
  ]);
  await addAudit(env.DB, {
    actor_id: g.mod.discord_id,
    actor_name: g.mod.username,
    action: 'FARM_SHOP_DELETE',
    detail: `删除农场商店商品「${cur.name}」（#${id}）`,
  });
  return json({ ok: true });
}

/** POST /api/farm/shop/:id/restock */
export async function handleFarmShopRestock(request: Request, env: Env, id: number): Promise<Response> {
  const g = await requireSeniorityPerm(request, env, 'shop');
  if (!g.ok) return g.res;
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  const item = await env.DB
    .prepare('SELECT id, name, restock_to FROM seniority_shop_items WHERE id = ? AND guild_id = ? AND shop_key = ?')
    .bind(id, gid, SHOP_KEY)
    .first<{ id: number; name: string; restock_to: number }>();
  if (!item) return jsonError(404, '商品不存在');
  if (!item.restock_to || item.restock_to <= 0) return jsonError(400, '该商品未设置补货值，请先编辑商品填写「补货值」');
  await env.DB.prepare("UPDATE seniority_shop_items SET stock = ? WHERE id = ? AND guild_id = ? AND shop_key = 'farm'").bind(item.restock_to, id, gid).run();
  await addAudit(env.DB, {
    actor_id: g.mod.discord_id,
    actor_name: g.mod.username,
    action: 'FARM_SHOP_ITEM_RESTOCK',
    detail: `农场商店补货商品「${item.name}」（#${id}）至库存 ${item.restock_to}`,
  });
  return json({ ok: true, id, name: item.name, stock: item.restock_to });
}

/** PUT /api/farm/shop/reorder */
export async function handleFarmShopReorder(request: Request, env: Env): Promise<Response> {
  const g = await requireSeniorityPerm(request, env, 'shop');
  if (!g.ok) return g.res;
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  let b: Record<string, unknown>;
  try {
    b = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonError(400, '请求体格式错误');
  }
  const raw = b.item_ids ?? b.itemIds;
  if (!Array.isArray(raw) || raw.length === 0) return jsonError(400, 'item_ids 必须为非空数组');
  const ids = raw.map((x) => Number(x));
  if (ids.some((n) => !Number.isInteger(n))) return jsonError(400, '商品 ID 必须为整数');
  const r = await reorderShopItems(env.DB, gid, ids, SHOP_KEY);
  if (!r.ok) return jsonError(400, r.error || '排序保存失败');
  await addAudit(env.DB, {
    actor_id: g.mod.discord_id,
    actor_name: g.mod.username,
    action: 'FARM_SHOP_ITEM_REORDER',
    detail: `重排农场商店商品顺序：${ids.join(',')}（操作者 ${g.mod.username}，服务器 ${gid}）`,
  });
  const items = await listShopItems(env.DB, gid, false, SHOP_KEY);
  const costMap = await listFarmShopCosts(env.DB, gid);
  return json({ ok: true, items: items.map((it) => ({ ...it, costs: costMap.get(Number(it.id)) ?? [] })) });
}
