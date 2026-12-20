/** FS农场 · 作坊产物（生产制品）：跨道具背包与作坊专用库存识别、统计与指定产物扣除分配。 */
import {
  FARM_WORKSHOP_PRODUCT_DEFS,
  getFarmWorkshopProductDef,
  getFarmWorkshopProductKeyByPropEffect,
} from './workshop-recipes';

export interface FarmWorkshopPropStockRow {
  propId: number;
  quantity: number;
}

export interface FarmWorkshopProductionInventory {
  /** 每种指定产物的总可用数量（道具背包 + 作坊专用库存），用于回收计划校验。 */
  byProduct: Map<string, number>;
  /** 道具背包中属于该作坊产物的库存行（同产物可能有多个道具行，按 propId 升序扣除）。 */
  propRows: Map<string, FarmWorkshopPropStockRow[]>;
  /** 作坊专用库存数量，道具背包不足时再扣。 */
  workshopRows: Map<string, number>;
}

export function productDefOrder(productKey: string): number {
  const index = FARM_WORKSHOP_PRODUCT_DEFS.findIndex((p) => p.key === productKey);
  return index < 0 ? Number.MAX_SAFE_INTEGER : index;
}

export async function loadFarmWorkshopProductionInventory(
  db: D1Database,
  guildId: string,
  userId: string,
): Promise<FarmWorkshopProductionInventory> {
  const [propRes, workshopRes] = await Promise.all([
    db.prepare(`SELECT pi.prop_id, pi.quantity, p.effect_type
      FROM prop_inventory pi
      JOIN props p ON p.id = pi.prop_id AND p.guild_id = pi.guild_id
      WHERE pi.guild_id = ? AND pi.user_id = ? AND pi.quantity > 0
      ORDER BY pi.prop_id ASC`).bind(guildId, userId).all<any>(),
    db.prepare(`SELECT product_key, quantity FROM farm_workshop_inventory
      WHERE guild_id = ? AND user_id = ? AND quantity > 0`).bind(guildId, userId).all<any>(),
  ]);
  const byProduct = new Map<string, number>();
  const propRows = new Map<string, FarmWorkshopPropStockRow[]>();
  const workshopRows = new Map<string, number>();
  for (const row of propRes.results ?? []) {
    const productKey = getFarmWorkshopProductKeyByPropEffect(String(row.effect_type || ''));
    if (!productKey) continue;
    const propId = Number(row.prop_id) || 0;
    const quantity = Math.max(0, Math.trunc(Number(row.quantity) || 0));
    if (!(propId > 0) || quantity <= 0) continue;
    byProduct.set(productKey, (byProduct.get(productKey) || 0) + quantity);
    const list = propRows.get(productKey) || [];
    list.push({ propId, quantity });
    propRows.set(productKey, list);
  }
  for (const row of workshopRes.results ?? []) {
    const productKey = String(row.product_key || '');
    if (!getFarmWorkshopProductDef(productKey)) continue;
    const quantity = Math.max(0, Math.trunc(Number(row.quantity) || 0));
    if (quantity <= 0) continue;
    byProduct.set(productKey, (byProduct.get(productKey) || 0) + quantity);
    workshopRows.set(productKey, (workshopRows.get(productKey) || 0) + quantity);
  }
  return { byProduct, propRows, workshopRows };
}

/**
 * 按“先道具背包、再作坊专用库存”拆分已计划好的指定产物需求。
 * 同一产物在道具背包有多行时按 propId 升序；不同产物按作坊产品定义表原顺序处理。
 */
export function allocateFarmWorkshopProductionDeductions(
  productRows: Array<{ product_key: string; quantity: number }>,
  inventory: FarmWorkshopProductionInventory,
): {
  ok: true;
  propUpdates: Array<{ productKey: string; propId: number; quantity: number }>;
  workshopUpdates: Array<{ productKey: string; quantity: number }>;
} | { ok: false; message: string } {
  const rows = [...productRows].sort((a, b) => productDefOrder(a.product_key) - productDefOrder(b.product_key));
  const propUpdates: Array<{ productKey: string; propId: number; quantity: number }> = [];
  const workshopUpdates: Array<{ productKey: string; quantity: number }> = [];
  for (const row of rows) {
    const need = Math.max(0, Math.trunc(Number(row.quantity) || 0));
    if (need <= 0) continue;
    let left = need;
    for (const stock of inventory.propRows.get(row.product_key) || []) {
      if (left <= 0) break;
      const take = Math.min(left, Math.max(0, Math.trunc(Number(stock.quantity) || 0)));
      if (take <= 0) continue;
      propUpdates.push({ productKey: row.product_key, propId: stock.propId, quantity: take });
      left -= take;
    }
    if (left > 0) {
      const workshopHave = Math.max(0, Math.trunc(Number(inventory.workshopRows.get(row.product_key)) || 0));
      if (workshopHave < left) {
        const name = getFarmWorkshopProductDef(row.product_key)?.name || row.product_key;
        return { ok: false, message: `生产制品库存不足：${name} 还差 ${left - workshopHave} 个，请刷新后重试` };
      }
      workshopUpdates.push({ productKey: row.product_key, quantity: left });
    }
  }
  return { ok: true, propUpdates, workshopUpdates };
}
