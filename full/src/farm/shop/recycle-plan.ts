/** 粮食回收 · 纯需求归一化与最大流分配；不访问数据库，可按完整订单数重复调用。 */
import { getFarmFruitEmoji } from '../catalog';
import {
  FARM_CROP_ATTRIBUTES,
  getFarmCropAttributeDef,
  parseFarmCropAttributes,
  type FarmCrop,
  type FarmCropAttribute,
} from '../crops';
import { getAnyExhibitByKey } from '../../farm-exhibit';
import { getFarmWorkshopProductDef } from '../workshop-recipes';
import { productDefOrder } from '../workshop-goods';
import type { FarmShopCost } from './pricing';

export interface RecycleRule {
  fixedNeed: Map<number, number>;
  attrNeed: Map<FarmCropAttribute, number>;
  /** 固定展品需求：key 为金巨大化雕像 key 或 gmax:<key>，按对应雕像库存精确扣除。 */
  exhibitNeed: Map<string, number>;
  /** 固定生产制品需求：具体作坊最终产物 key，像指定作物一样不可用其他产物替代。 */
  productNeed: Map<string, number>;
}

export interface RecyclePlanRow {
  crop_id: number;
  name: string;
  quantity: number;
}

export interface RecycleExhibitPlanRow {
  exhibit_key: string;
  name: string;
  quantity: number;
}

export interface RecycleProductPlanRow {
  product_key: string;
  name: string;
  quantity: number;
}

export type RecyclePlanResult =
  | { ok: true; rows: RecyclePlanRow[]; exhibitRows: RecycleExhibitPlanRow[]; productRows: RecycleProductPlanRow[]; needText: string }
  | { ok: false; message: string; needText: string };

interface RecycleFlowEdge {
  to: number;
  rev: number;
  cap: number;
  orig: number;
}

/** 把配置行归一为「固定作物需求」「属性货币需求」「固定展品需求」「固定生产制品需求」。 */
export function normalizeRecycleRule(
  costs: FarmShopCost[],
): { ok: true; rule: RecycleRule } | { ok: false; message: string } {
  const fixedNeed = new Map<number, number>();
  const attrNeed = new Map<FarmCropAttribute, number>();
  const exhibitNeed = new Map<string, number>();
  const productNeed = new Map<string, number>();
  for (const cost of costs) {
    const quantity = Math.max(0, Math.trunc(Number(cost.quantity) || 0));
    if (quantity <= 0) continue;
    const productKey = String(cost.product_key || '').trim();
    if (productKey || String(cost.currency || '').trim() === 'production_goods') {
      const product = getFarmWorkshopProductDef(productKey);
      if (!product) return { ok: false, message: '该商品的生产制品回收需求配置无效，请联系管理员' };
      productNeed.set(product.key, (productNeed.get(product.key) || 0) + quantity);
      continue;
    }
    const def = getFarmCropAttributeDef(cost.currency);
    if (def) {
      attrNeed.set(def.key, (attrNeed.get(def.key) || 0) + quantity);
      continue;
    }
    const cropId = Number(cost.crop_id) || 0;
    if (cropId > 0) {
      fixedNeed.set(cropId, (fixedNeed.get(cropId) || 0) + quantity);
      continue;
    }
    const exhibit = getAnyExhibitByKey(cost.exhibit_key);
    if (exhibit && exhibit.kind !== 'tv') {
      exhibitNeed.set(exhibit.key, (exhibitNeed.get(exhibit.key) || 0) + quantity);
      continue;
    }
    return { ok: false, message: '该商品的粮食回收需求配置无效，请联系管理员' };
  }
  if (!fixedNeed.size && !attrNeed.size && !exhibitNeed.size && !productNeed.size) return { ok: false, message: '该商品还没配置有效的粮食、展品或生产制品需求' };
  return { ok: true, rule: { fixedNeed, attrNeed, exhibitNeed, productNeed } };
}

function cropName(cropMap: Map<number, FarmCrop>, cropId: number): string {
  return cropMap.get(cropId)?.name || `作物#${cropId}`;
}

function attrName(key: FarmCropAttribute): string {
  return FARM_CROP_ATTRIBUTES.find((entry) => entry.key === key)?.name || String(key);
}

export function recycleNeedText(rule: RecycleRule, crops: FarmCrop[]): string {
  const cropMap = new Map(crops.map((crop) => [Number(crop.id), crop]));
  const fixed = [...rule.fixedNeed.entries()].map(([cropId, quantity]) => `${cropName(cropMap, cropId)} ×${quantity}`);
  const attrs = FARM_CROP_ATTRIBUTES
    .filter((entry) => (rule.attrNeed.get(entry.key) || 0) > 0)
    .map((entry) => `${rule.attrNeed.get(entry.key)} ${entry.name}`);
  const exhibits = [...rule.exhibitNeed.entries()].map(([key, quantity]) => `${getAnyExhibitByKey(key)?.statueName || key} ×${quantity}`);
  const products = [...rule.productNeed.entries()]
    .sort(([a], [b]) => productDefOrder(a) - productDefOrder(b))
    .map(([key, quantity]) => `${getFarmWorkshopProductDef(key)?.name || key} ×${quantity}`);
  return [...fixed, ...attrs, ...exhibits, ...products].join(' + ');
}

/**
 * 指定作物先占用自身库存；剩余库存进入最大流：
 * 每个作物单位只能流向一种所需属性，因此多属性作物不会被重复计算。
 */
export function planRecycleOrders(
  crops: FarmCrop[],
  inventory: Map<number, number>,
  rule: RecycleRule,
  orders: number,
  exhibitInventory: Map<string, number> = new Map(),
  productInventory: Map<string, number> = new Map(),
): RecyclePlanResult {
  const needText = recycleNeedText(rule, crops);
  if (!Number.isSafeInteger(orders) || orders <= 0) {
    return { ok: false, needText, message: `粮食不足：无法完成 ${orders} 单（每单需求：${needText}）；本次未扣任何果实。` };
  }
  const cropMap = new Map(crops.map((crop) => [Number(crop.id), crop]));
  const remaining = new Map<number, number>();
  for (const [cropId, raw] of inventory) remaining.set(cropId, Math.max(0, Math.trunc(Number(raw) || 0)));
  const spent = new Map<number, number>();

  for (const [cropId, perOrder] of rule.fixedNeed) {
    const required = perOrder * orders;
    const have = remaining.get(cropId) || 0;
    if (have < required) {
      return {
        ok: false,
        needText,
        message: `粮食不足：${cropName(cropMap, cropId)} 每单需 ${perOrder} 份，现有 ${have} 份，无法完成 ${orders} 单。本次未扣任何果实。`,
      };
    }
    spent.set(cropId, required);
    remaining.set(cropId, have - required);
  }

  const productRows: RecycleProductPlanRow[] = [];
  const orderedProductNeeds = [...rule.productNeed.entries()].sort(([a], [b]) => productDefOrder(a) - productDefOrder(b));
  for (const [productKey, perOrder] of orderedProductNeeds) {
    const required = perOrder * orders;
    const have = Math.max(0, Math.trunc(Number(productInventory.get(productKey)) || 0));
    const name = getFarmWorkshopProductDef(productKey)?.name || productKey;
    if (have < required) {
      return {
        ok: false,
        needText,
        message: `生产制品不足：${name} 每单需 ${perOrder} 个，现有 ${have} 个，无法完成 ${orders} 单。本次未扣任何作物、展品或生产制品。`,
      };
    }
    productRows.push({ product_key: productKey, name, quantity: required });
  }

  const exhibitRows: RecycleExhibitPlanRow[] = [];
  for (const [exhibitKey, perOrder] of rule.exhibitNeed) {
    const required = perOrder * orders;
    const have = Math.max(0, Math.trunc(Number(exhibitInventory.get(exhibitKey)) || 0));
    const name = getAnyExhibitByKey(exhibitKey)?.statueName || exhibitKey;
    if (have < required) {
      return {
        ok: false,
        needText,
        message: `展品不足：${name} 每单需 ${perOrder} 个，现有 ${have} 个，无法完成 ${orders} 单。本次未扣任何作物或展品。`,
      };
    }
    exhibitRows.push({ exhibit_key: exhibitKey, name, quantity: required });
  }

  type Holding = { crop_id: number; name: string; emoji: string; quantity: number; attrs: FarmCropAttribute[] };
  const holdings: Holding[] = [];
  if (rule.attrNeed.size) {
    for (const [cropId, quantity] of remaining) {
      if (quantity <= 0) continue;
      const crop = cropMap.get(cropId);
      if (!crop) continue;
      const attrs = parseFarmCropAttributes(crop.attributes);
      if (!attrs.length) continue;
      holdings.push({ crop_id: cropId, name: crop.name, emoji: getFarmFruitEmoji(crop) || '', quantity, attrs });
    }
  }

  const attrKeys = FARM_CROP_ATTRIBUTES.map((entry) => entry.key).filter((key) => (rule.attrNeed.get(key) || 0) > 0);
  const totalNeed = attrKeys.reduce((sum, key) => sum + (rule.attrNeed.get(key) || 0) * orders, 0);
  if (totalNeed > 0) {
    const n = holdings.length;
    const source = 0;
    const cropBase = 1;
    const attrBase = cropBase + n;
    const attrIndex = new Map<FarmCropAttribute, number>();
    FARM_CROP_ATTRIBUTES.forEach((entry, index) => attrIndex.set(entry.key, attrBase + index));
    const sink = attrBase + FARM_CROP_ATTRIBUTES.length;
    const nodeCount = sink + 1;
    const graph: RecycleFlowEdge[][] = Array.from({ length: nodeCount }, () => []);
    const addEdge = (from: number, to: number, capacity: number): RecycleFlowEdge => {
      const forward: RecycleFlowEdge = { to, rev: graph[to].length, cap: capacity, orig: capacity };
      const reverse: RecycleFlowEdge = { to: from, rev: graph[from].length, cap: 0, orig: 0 };
      graph[from].push(forward);
      graph[to].push(reverse);
      return forward;
    };
    const matchEdges: Array<{ edge: RecycleFlowEdge; holdingIndex: number }> = [];
    for (let index = 0; index < n; index++) {
      const holding = holdings[index];
      addEdge(source, cropBase + index, holding.quantity);
      for (const attr of holding.attrs) {
        const attrNode = attrIndex.get(attr);
        if (attrNode == null) continue;
        const edge = addEdge(cropBase + index, attrNode, holding.quantity);
        matchEdges.push({ edge, holdingIndex: index });
      }
    }
    for (const key of attrKeys) {
      const attrNode = attrIndex.get(key);
      if (attrNode != null) addEdge(attrNode, sink, (rule.attrNeed.get(key) || 0) * orders);
    }

    let totalFlow = 0;
    for (;;) {
      const prevNode = new Array<number>(nodeCount).fill(-1);
      const prevEdge = new Array<number>(nodeCount).fill(-1);
      const queue: number[] = [source];
      prevNode[source] = source;
      for (let cursor = 0; cursor < queue.length; cursor++) {
        const from = queue[cursor];
        for (let edgeIndex = 0; edgeIndex < graph[from].length; edgeIndex++) {
          const edge = graph[from][edgeIndex];
          if (edge.cap > 0 && prevNode[edge.to] === -1) {
            prevNode[edge.to] = from;
            prevEdge[edge.to] = edgeIndex;
            queue.push(edge.to);
            if (edge.to === sink) break;
          }
        }
        if (prevNode[sink] !== -1) break;
      }
      if (prevNode[sink] === -1) break;
      let augment = Infinity;
      for (let node = sink; node !== source; node = prevNode[node]) {
        augment = Math.min(augment, graph[prevNode[node]][prevEdge[node]].cap);
      }
      if (!(augment > 0) || !Number.isFinite(augment)) break;
      for (let node = sink; node !== source; node = prevNode[node]) {
        const from = prevNode[node];
        const edge = graph[from][prevEdge[node]];
        edge.cap -= augment;
        graph[node][edge.rev].cap += augment;
      }
      totalFlow += augment;
    }
    if (totalFlow < totalNeed) {
      const haveText = holdings.length
        ? holdings.map((entry) => `${entry.name}${entry.emoji}（${entry.attrs.map(attrName).join('/')}）×${entry.quantity}`).join('、')
        : '无';
      return {
        ok: false,
        needText,
        message: `粮食不足：需求 ${needText}。扣除指定作物后，当前可用于回收的作物：${haveText}。本次未扣任何果实。`,
      };
    }
    for (const match of matchEdges) {
      const used = match.edge.orig - match.edge.cap;
      if (used > 0) {
        const cropId = holdings[match.holdingIndex].crop_id;
        spent.set(cropId, (spent.get(cropId) || 0) + used);
      }
    }
  }

  const rows: RecyclePlanRow[] = [];
  for (const [cropId, quantity] of spent) {
    if (quantity > 0) rows.push({ crop_id: cropId, name: cropName(cropMap, cropId), quantity });
  }
  return { ok: true, rows, exhibitRows, productRows, needText };
}

/** 不扣库存，求当前库存最多能完成的完整订单数；可行性随订单数单调，使用二分。 */
export function maxRecycleOrders(crops: FarmCrop[], inventory: Map<number, number>, rule: RecycleRule, exhibitInventory: Map<string, number> = new Map(), productInventory: Map<string, number> = new Map()): number {
  let upper = Number.MAX_SAFE_INTEGER;
  for (const [cropId, perOrder] of rule.fixedNeed) {
    upper = Math.min(upper, Math.floor((inventory.get(cropId) || 0) / perOrder));
  }
  for (const [exhibitKey, perOrder] of rule.exhibitNeed) {
    upper = Math.min(upper, Math.floor(Math.max(0, Number(exhibitInventory.get(exhibitKey)) || 0) / perOrder));
  }
  for (const [productKey, perOrder] of rule.productNeed) {
    upper = Math.min(upper, Math.floor((productInventory.get(productKey) || 0) / perOrder));
  }
  const attrPerOrder = [...rule.attrNeed.values()].reduce((sum, value) => sum + value, 0);
  if (attrPerOrder > 0) {
    const cropMap = new Map(crops.map((crop) => [Number(crop.id), crop]));
    let usable = 0;
    for (const [cropId, quantity] of inventory) {
      if (quantity <= 0) continue;
      const attrs = parseFarmCropAttributes(cropMap.get(cropId)?.attributes);
      if ([...rule.attrNeed.keys()].some((key) => attrs.includes(key))) usable += quantity;
    }
    upper = Math.min(upper, Math.floor(usable / attrPerOrder));
  }
  if (!Number.isFinite(upper) || upper < 0) return 0;
  let low = 0;
  let high = upper;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (planRecycleOrders(crops, inventory, rule, mid, exhibitInventory, productInventory).ok) low = mid;
    else high = mid - 1;
  }
  return low;
}
