/** FS农场后台配置 · 商店商品列表。 */
import { Env } from '../../types';
import { json, jsonError } from '../../auth';
import { requireSeniorityPerm } from '../../api/seniority';
import { listShopItems } from '../../seniority';
import { listFarmShopCosts } from '../../farmshop';
import { listFarmCrops } from '../../farm';
import { listRecyclableExhibits } from '../../farm-exhibit';
import { FARM_WORKSHOP_PRODUCT_DEFS, getFarmWorkshopProductTags } from '../workshop-recipes';
import { FARM_SHOP_KEY as SHOP_KEY, farmGuildId as guildId } from './common';

/** GET /api/farm/shop —— 农场商店商品（带果实消耗清单）+ 可用作物（种子/回收配置用） */
export async function handleFarmShopList(request: Request, env: Env): Promise<Response> {
  const g = await requireSeniorityPerm(request, env, 'shop');
  if (!g.ok) return g.res;
  const gid = guildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  const [items, costMap, crops] = await Promise.all([
    listShopItems(env.DB, gid, false, SHOP_KEY),
    listFarmShopCosts(env.DB, gid),
    listFarmCrops(env.DB, gid).catch(() => []),
  ]);
  const withCosts = items.map((it) => ({ ...it, costs: costMap.get(Number(it.id)) ?? [] }));
  const products = FARM_WORKSHOP_PRODUCT_DEFS.map((p) => ({ key: p.key, name: p.name, icon: p.icon, tags: getFarmWorkshopProductTags(p.key) }));
  return json({ ok: true, items: withCosts, crops, exhibits: listRecyclableExhibits(), products });
}
