/** 供销社 · 指令快捷入口解析（只读，不参与成交）。 */
import { listShopItems } from '../../seniority';
import { listFarmCrops, type FarmCrop } from '../crops';
import { getFarmShopCosts, type FarmShopCost } from './pricing';
import type { Env } from '../../types';
import { FARM_CROP_NAMES, resolveFarmCropName } from '../crop-registry';
import { getAnyExhibitByKey } from '../../farm-exhibit';
import { FARM_SHOP_PRODUCTION_CURRENCY, getFarmWorkshopProductDef } from '../workshop-recipes';

export async function resolveFarmShopQuickItem(env: Env, guildId: string, shortcutRaw: unknown, typeRaw: unknown): Promise<{ ok: boolean; itemId?: number; itemName?: string; error?: string }> {
  const shortcut = String(shortcutRaw ?? '').trim();
  const type = String(typeRaw ?? '').trim();
  if (!shortcut) return { ok: false, error: '使用快捷批量交易时请先选择「快捷访问」：粮食回收 或 种子' };
  if (!type) return { ok: false, error: `请选择「类型」：${shortcut === '粮食回收' ? '主粮 / 水果 / 蔬菜 / 展品 / 生产制品' : shortcut === '种子' ? FARM_CROP_NAMES.join(' / ') : '未知快捷访问'}` };
  const items = await listShopItems(env.DB, guildId, false, 'farm');
  if (shortcut === '粮食回收') {
    const expected: Record<string, { name: string; currency: string }> = {
      主粮: { name: '主粮回收', currency: 'staple' },
      水果: { name: '水果回收', currency: 'fruit' },
      蔬菜: { name: '蔬菜回收', currency: 'vegetable' },
      展品: { name: '展品回收', currency: 'exhibit' },
    };
    const want = expected[type];
    const candidates = items.filter((it) => it.enabled && it.item_type === 'FARM_RECYCLE' && Number(it.reward_seniority) > 0);
    if (type === '生产制品') {
      for (const it of candidates) {
        const costs = await getFarmShopCosts(env.DB, guildId, Number(it.id)).catch(() => [] as FarmShopCost[]);
        const positive = costs.filter((c) => Number(c.quantity) > 0);
        if (positive.length >= 1 && positive.every((c) => c.currency === FARM_SHOP_PRODUCTION_CURRENCY && !!getFarmWorkshopProductDef(String(c.product_key || '')))) {
          return { ok: true, itemId: Number(it.id), itemName: String(it.name) };
        }
      }
      return { ok: false, error: '商店当前没有上架可用的「生产制品回收」资历回收订单' };
    }
    if (!want) return { ok: false, error: '粮食回收的类型只能是：主粮、水果、蔬菜、展品、生产制品' };
    for (const it of candidates) {
      if (String(it.name) === want.name) return { ok: true, itemId: Number(it.id), itemName: String(it.name) };
    }
    if (type === '展品') {
      for (const it of candidates) {
        const costs = await getFarmShopCosts(env.DB, guildId, Number(it.id)).catch(() => [] as FarmShopCost[]);
        if (costs.some((c) => {
          const exhibit = getAnyExhibitByKey(c.exhibit_key);
          return Number(c.quantity) > 0 && !!exhibit && exhibit.kind !== 'tv';
        })) {
          return { ok: true, itemId: Number(it.id), itemName: String(it.name) };
        }
      }
      return { ok: false, error: '商店当前没有上架可用的「展品回收」资历回收订单' };
    }
    for (const it of candidates) {
      const costs = await getFarmShopCosts(env.DB, guildId, Number(it.id)).catch(() => [] as FarmShopCost[]);
      const positive = costs.filter((c) => Number(c.quantity) > 0);
      if (positive.length === 1 && positive[0].currency === want.currency && !(Number(positive[0].crop_id) > 0)) return { ok: true, itemId: Number(it.id), itemName: String(it.name) };
    }
    return { ok: false, error: `商店当前没有上架可用的「${want.name}」资历回收订单` };
  }
  if (shortcut === '种子') {
    const wantCrop = resolveFarmCropName(type);
    if (!wantCrop) return { ok: false, error: `种子的类型只能是：${FARM_CROP_NAMES.join('、')}` };
    const crops = await listFarmCrops(env.DB, guildId).catch(() => [] as FarmCrop[]);
    const crop = crops.find((c) => String(c.name) === wantCrop);
    const seed = crop ? items.find((it) => it.enabled && it.item_type === 'SEED' && Number(it.seed_crop_id) === Number(crop.id)) : undefined;
    if (!seed) return { ok: false, error: `商店当前没有上架「${wantCrop}」种子` };
    return { ok: true, itemId: Number(seed.id), itemName: String(seed.name) };
  }
  return { ok: false, error: '快捷访问只能是：粮食回收 或 种子' };
}
