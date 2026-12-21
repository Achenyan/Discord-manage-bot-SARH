/** FS农场网页 API · 商店展示与成本文案。 */
import { FarmShopCost, listFarmShopCosts, quoteFarmShopPrice } from '../../farmshop';
import { FSFARM_DISPLAY, formatDisplayText } from '../../fsfarm-display';
import { listShopItems } from '../../seniority';
import { Env } from '../../types';
import { getFarmToolKindLabel, isFarmShopItemLockedByLand, isRedLandExclusiveFarmItem, normalizeFarmToolKind } from '../catalog';
import { FarmCrop, getFarmCropAttributeDef } from '../crops';
import { FarmLandDef, getFarmFertilizerGrowthMinutes } from '../foundation';
import { WEB_ASSET_BASE, recycleIcon, seedIconForWebKey, toolIconForRow, webCropKey, webToolEffect } from './web-model';
import { getFarmOrnamentalSeedIconPath, getFarmOrnamentalSeedLockMessage, isFarmOrnamentalCrop, isFarmOrnamentalSeedLocked } from '../ornamental';
import { getAnyExhibitByKey } from '../../farm-exhibit';
import { getFarmWorkshopProductDef } from '../workshop-recipes';
import { getFarmTechTreeEffectTotals } from '../tech-effects';
function costTextFor(costRows: FarmShopCost[], cropMap: Map<number, FarmCrop>): string {
  if (!costRows.length) return '未配置';
  return costRows.map((c) => {
    if (c.product_key) {
      const product = getFarmWorkshopProductDef(c.product_key);
      return `生产制品「${product?.name || c.product_key}」 ×${Number(c.quantity) || 0}`;
    }
    if (c.exhibit_key) return `${getAnyExhibitByKey(c.exhibit_key)?.statueName || c.exhibit_key} ×${Number(c.quantity) || 0}`;
    const attr = getFarmCropAttributeDef(c.currency);
    if (attr) return `${attr.name} ×${Number(c.quantity) || 0}`;
    const crop = cropMap.get(Number(c.crop_id));
    return `${crop ? crop.name : `作物#${c.crop_id}`} ×${Number(c.quantity) || 0}`;
  }).join(' + ');
}

export async function buildWebShopItems(env: Env, gid: string, crops: FarmCrop[], landDef: FarmLandDef | null = null, userId = ''): Promise<any[]> {
  const rows = await listShopItems(env.DB, gid, false, 'farm').catch(() => [] as any[]);
  const costMap = await listFarmShopCosts(env.DB, gid).catch(() => new Map<number, FarmShopCost[]>());
  const cropMap = new Map<number, FarmCrop>();
  for (const c of crops) cropMap.set(Number(c.id), c);
  const techTotals = userId ? await getFarmTechTreeEffectTotals(env.DB, gid, userId) : null;
  const fertilizerPricePct = techTotals?.byCrop.fertilizer?.fertilizerPricePct ?? null;
  const fertTech = techTotals?.byCrop.fertilizer;
  const seedUnlockNames = techTotals?.byCrop?.land_transform?.ornamentalSeedUnlockNames || [];
  const out: any[] = [];
  for (const row of rows as any[]) {
    const category = String(row.item_type || '');
    const seedCrop = category === 'SEED' ? cropMap.get(Number(row.seed_crop_id)) : undefined;
    const seedTechLocked = category === 'SEED' && isFarmOrnamentalSeedLocked(seedCrop?.name, seedUnlockNames);
    const seedPricePct = seedCrop ? (techTotals?.byCrop[webCropKey(seedCrop)]?.seedPricePct ?? null) : null;
    const quote = quoteFarmShopPrice(row, landDef, seedPricePct, fertilizerPricePct);
    const isRecycle = category === 'FARM_RECYCLE';
    const base = {
      id: String(row.id),
      name: String(row.name || ''),
      category,
      price: isRecycle ? (Number(row.price) || 0) : quote.price,
      jishiPrice: isRecycle ? (Number(row.jishi_price) || 0) : quote.jishiPrice,
      techFree: quote.techFree,
      originalPrice: quote.originalPrice,
      originalJishiPrice: quote.originalJishiPrice,
      discountPct: isRecycle ? 0 : quote.discountPct,
      discounted: isRecycle ? false : quote.discounted,
      discountLabel: quote.techFree ? '科技减免' : !isRecycle && quote.discounted
        ? (Number(quote.discountPct) === 50 ? FSFARM_DISPLAY.shop.discountLabel : formatDisplayText(FSFARM_DISPLAY.shop.discountGeneric, { pct: quote.discountPct }))
        : '',
      stock: row.stock == null ? null : Number(row.stock),
      perUserLimit: row.per_user_limit == null ? null : Number(row.per_user_limit),
      limitResetHours: Number(row.limit_reset_hours) || 0,
      enabled: Number(row.enabled) === 1,
      redLandOnly: isRedLandExclusiveFarmItem(row),
      landLocked: isFarmShopItemLockedByLand(row, landDef?.key || ''),
      techLocked: seedTechLocked,
      techLockMessage: seedTechLocked ? getFarmOrnamentalSeedLockMessage() : '',
    };
    if (category === 'SEED') {
      const crop = cropMap.get(Number(row.seed_crop_id));
      const key = webCropKey(crop);
      out.push({
        ...base,
        cropId: key,
        description: `长大后：${crop ? crop.name : '未配置作物'}`,
        icon: isFarmOrnamentalCrop(crop) ? getFarmOrnamentalSeedIconPath(crop) : (key ? seedIconForWebKey(key) : `${WEB_ASSET_BASE}/icons/wheat_01_seed.png`),
      });
    } else if (category === 'FARM_TOOL') {
      const toolKind = normalizeFarmToolKind(row.tool_kind);
      const rawGm = Math.max(0, Math.trunc(Number(row.tool_growth_minutes) || 0));
      const rawYp = Math.trunc(Number(row.tool_yield_pct) || 0);
      const isFertilizer = toolKind === 'FERTILIZER';
      const gm = rawGm + (isFertilizer ? Math.max(0, Math.trunc(Number(fertTech?.fertilizerGrowthMinutes) || 0)) : 0);
      const yp = rawYp < 0 ? rawYp : rawYp + (isFertilizer ? Math.max(0, Math.trunc(Number(fertTech?.fertilizerYieldPct) || 0)) : 0);
      const effectiveGrowthMinutes = toolKind === 'FERTILIZER' ? getFarmFertilizerGrowthMinutes(landDef, gm) : gm;
      let description = webToolEffect(toolKind, gm, yp, landDef);
      if (isRedLandExclusiveFarmItem(row)) {
        const baseEffect = `基础效果：${formatDisplayText(FSFARM_DISPLAY.tools.effects.FERTILIZER_GROWTH, { minutes: gm })} · ${formatDisplayText(FSFARM_DISPLAY.tools.effects.FERTILIZER_YIELD, { yieldPct: yp })}`;
        description = effectiveGrowthMinutes !== gm && landDef
          ? `${baseEffect}；当前土地生效：${description}。${FSFARM_DISPLAY.shop.redLandExclusiveDesc}`
          : `${baseEffect}。${FSFARM_DISPLAY.shop.redLandExclusiveDesc}`;
      }
      out.push({
        ...base,
        toolKind,
        toolKindLabel: getFarmToolKindLabel(toolKind),
        growthMinutes: effectiveGrowthMinutes,
        rawGrowthMinutes: rawGm,
        effectiveGrowthMinutes,
        yieldPct: yp,
        description,
        icon: toolIconForRow(row),
      });
    } else if (category === 'FARM_FOOD') {
      out.push({
        ...base,
        description: '可放入农场作坊工作站，效果等同于作物果实',
        icon: String((row as any).food_icon || '') || FSFARM_DISPLAY.assets.icons.fruitFallback || `${WEB_ASSET_BASE}/icons/wheat_sheaf.png`,
      });
    } else if (category === 'FARM_RECYCLE') {
      const costRows = costMap.get(Number(row.id)) || [];
      const rewardSeniority = Math.max(0, Math.trunc(Number(row.reward_seniority) || 0));
      out.push({
        ...base,
        costText: costTextFor(costRows, cropMap),
        rewardSeniority,
        rewardTitle: String(row.name || '永久称号'),
        description: `需求：${costTextFor(costRows, cropMap)}`,
        icon: recycleIcon(costRows),
      });
    }
  }
  return out;
}
