/** FS农场 · 土地/农具/表情目录与纯展示文本。 */
import { FARM_CROP_REGISTRY } from './crop-registry';
/** 园艺工具像素表情（之前上传的应用表情） */
export const FARM_TOOL_EMOJI = {
  shovel: { tag: '<:shovel_pixel:1582590552044474418>', id: '1582590552044474418', name: 'shovel_pixel' },
  hoe: { tag: '<:hoe_pixel:1582590549846663198>', id: '1582590549846663198', name: 'hoe_pixel' },
  watering_can: { tag: '<:watering_can_pixel:1582590554347405392>', id: '1582590554347405392', name: 'watering_can_pixel' },
  gloves: { tag: '<:gloves_pixel:1582590547753828392>', id: '1582590547753828392', name: 'gloves_pixel' },
};

/** 金农具：购买后永久持有、不消耗；按钮也复用这些已上传的应用表情 */
export const FARM_GOLDEN_TOOL_EMOJI = {
  hoe: { id: '1582695264173563974', name: 'golden_hoe_pixel' },
  watering_can: { id: '1582695334176366612', name: 'golden_watering_can_pixel' },
  gloves: { id: '1582695119818203198', name: 'golden_gloves_pixel' },
  wheelbarrow: { id: '1582695369328951327', name: 'golden_wheelbarrow_pixel' },
} as const;

/** 复古农具像素表情（Discord 应用表情）：收音机 / 电视 */
export const FARM_APPLIANCE_EMOJI = {
  radio: { tag: '<:radio_1960s_pixel_128:1582838685659824129>', id: '1582838685659824129', name: 'radio_1960s_pixel_128' },
  tv: { tag: '<:crt_tv_pixel_128:1582838744363311104>', id: '1582838744363311104', name: 'crt_tv_pixel_128' },
} as const;

/** 农场补给类新农具像素表情（Discord 应用表情）：种子袋 / 小推车 / 屎盆子 */
export const FARM_SUPPLY_EMOJI = {
  seedBag: { tag: '<:seed_bag_pixel_128:1582839869355331724>', id: '1582839869355331724', name: 'seed_bag_pixel_128' },
  mower: { tag: '<:pvz_lawn_mower_pixel_128:1582839899357450250>', id: '1582839899357450250', name: 'pvz_lawn_mower_pixel_128' },
  basin: { tag: '<:liquid_basin_pixel_128:1582839932391526551>', id: '1582839932391526551', name: 'liquid_basin_pixel_128' },
} as const;

/** 钻石锄头像素表情（Discord 应用表情） */
export const FARM_DIAMOND_HOE_EMOJI = {
  diamondHoe: { tag: '<:diamond_hoe_pixel_128:1582851699360407641>', id: '1582851699360407641', name: 'diamond_hoe_pixel_128' },
} as const;

/** 土豆地雷像素表情（Discord 应用表情，已上传；效果机制待实现） */
export const FARM_POTATO_MINE_EMOJI = {
  potatoMine: { tag: '<:potato_mine_pixel_128:1582857056040255518>', id: '1582857056040255518', name: 'potato_mine_pixel_128' },
} as const;

/** 除草剂像素表情（Discord 应用表情，已上传；效果机制待实现） */
export const FARM_HERBICIDE_SPRAY_EMOJI = {
  herbicideSpray: { tag: '<:herbicide_spray_pixel_128:1582867913419792444>', id: '1582867913419792444', name: 'herbicide_spray_pixel_128' },
} as const;

/** 史丹利复合肥像素表情（Discord 应用表情，已上传；效果机制待实现） */
export const FARM_STANLEY_FERTILIZER_EMOJI = {
  stanleyFertilizer: { tag: '<:stanley_fertilizer_pixel_128:1582884475522523307>', id: '1582884475522523307', name: 'stanley_fertilizer_pixel_128' },
} as const;

/** 红土地专属「史丹利复合肥」商品 ID（v106 线上配置） */
export const FARM_STANLEY_FERTILIZER_ITEM_ID = 50;
export const FARM_RED_LAND_EXCLUSIVE_HINT = '红土地地区专属';
export const FARM_RED_LAND_EXCLUSIVE_BUTTON = '[红土地地区专属]';
export const FARM_RED_LAND_EXCLUSIVE_ERROR = '红土地地区专属：只有红土地玩家可以购买';

/** 是否为仅红土地玩家可购买的商品（史丹利复合肥，农具/肥料）。 */
export function isRedLandExclusiveFarmItem(item: { id?: unknown; item_type?: unknown; tool_kind?: unknown } | null | undefined): boolean {
  return !!item
    && String(item.item_type || '') === 'FARM_TOOL'
    && normalizeFarmToolKind(item.tool_kind) === 'FERTILIZER'
    && Number(item.id) === FARM_STANLEY_FERTILIZER_ITEM_ID;
}

/** 当前土地是否不能购买该地区专属商品（其他土地可看到商品与按钮，但按钮显示为专属提示）。 */
export function isFarmShopItemLockedByLand(item: { id?: unknown; item_type?: unknown; tool_kind?: unknown } | null | undefined, landKey: unknown): boolean {
  return isRedLandExclusiveFarmItem(item) && String(landKey || '') !== 'red_land';
}

export const FARM_TOOL_KIND_VALUES = [
  'FERTILIZER',
  'WHEELBARROW',
  'GOLDEN_HOE',
  'GOLDEN_WATERING_CAN',
  'GOLDEN_GLOVES',
  'GOLDEN_WHEELBARROW',
  'GOLDEN_SHOVEL',
  'RADIO',
  'MOWER',
  'BASIN',
  'SEED_BAG',
  'TV',
  'DIAMOND_HOE',
  'POTATO_MINE',
  'HERBICIDE_SPRAY',
  'KOUJIAO_SAKE',
] as const;
export type FarmToolKind = (typeof FARM_TOOL_KIND_VALUES)[number];
export type FarmGoldenToolKind = 'GOLDEN_HOE' | 'GOLDEN_WATERING_CAN' | 'GOLDEN_GLOVES' | 'GOLDEN_WHEELBARROW' | 'GOLDEN_SHOVEL';
export type FarmApplianceToolKind = 'RADIO' | 'MOWER' | 'BASIN' | 'SEED_BAG' | 'TV';

export function normalizeFarmToolKind(raw: unknown): string {
  return String(raw ?? '').trim().toUpperCase();
}

export function isSupportedFarmToolKind(raw: unknown): raw is FarmToolKind {
  return (FARM_TOOL_KIND_VALUES as readonly string[]).includes(normalizeFarmToolKind(raw));
}

export function isGoldenFarmToolKind(raw: unknown): raw is FarmGoldenToolKind {
  const kind = normalizeFarmToolKind(raw);
  return kind === 'GOLDEN_HOE' || kind === 'GOLDEN_WATERING_CAN' || kind === 'GOLDEN_GLOVES' || kind === 'GOLDEN_WHEELBARROW' || kind === 'GOLDEN_SHOVEL';
}

export function isFarmApplianceToolKind(raw: unknown): raw is FarmApplianceToolKind {
  const kind = normalizeFarmToolKind(raw);
  return kind === 'RADIO' || kind === 'MOWER' || kind === 'BASIN' || kind === 'SEED_BAG' || kind === 'TV';
}

/** 需要按“每人终身限购 1、库存不限”原子占用背包的新农具（复古家电/补给农具与钻石锄头）。 */
export function isLifetimeOneFarmToolKind(raw: unknown): boolean {
  const kind = normalizeFarmToolKind(raw);
  return isFarmApplianceToolKind(kind) || kind === 'DIAMOND_HOE';
}

/** 永久持有、不消耗的农具（金农具、独轮手推车与本期新增的复古家电/补给农具）。 */
export function isPermanentFarmToolKind(raw: unknown): boolean {
  const kind = normalizeFarmToolKind(raw);
  return kind === 'WHEELBARROW' || isLifetimeOneFarmToolKind(kind) || isGoldenFarmToolKind(kind);
}

export function getFarmToolKindLabel(raw: unknown): string {
  switch (normalizeFarmToolKind(raw)) {
    case 'FERTILIZER': return '肥料';
    case 'WHEELBARROW': return '独轮手推车';
    case 'GOLDEN_HOE': return '金锄头';
    case 'GOLDEN_WATERING_CAN': return '金水壶';
    case 'GOLDEN_GLOVES': return '金手套';
    case 'GOLDEN_WHEELBARROW': return '金独轮车';
    case 'GOLDEN_SHOVEL': return '金铲子';
    case 'RADIO': return '收音机';
    case 'MOWER': return '小推车';
    case 'BASIN': return '屎盆子';
    case 'SEED_BAG': return '种子袋';
    case 'TV': return '电视机';
    case 'DIAMOND_HOE': return '钻石锄头';
    case 'POTATO_MINE': return '土豆地雷';
    case 'HERBICIDE_SPRAY': return '除草剂';
    case 'KOUJIAO_SAKE': return '玖弦口嚼酒';
    default: return '农具';
  }
}

/** 供销社、购买结果与后台共用的一套农具效果说明 */
export function describeFarmToolEffect(raw: unknown, growthMinutes = 0, yieldPct = 0, theftPenaltyPct = 25): string {
  const kind = normalizeFarmToolKind(raw);
  if (kind === 'FERTILIZER') {
    const gm = Math.max(0, Math.trunc(Number(growthMinutes) || 0));
    const yp = Math.trunc(Number(yieldPct) || 0);
    const parts: string[] = [];
    if (gm > 0) parts.push(`生长增快 ${gm} 分钟`);
    if (yp > 0) parts.push(`产量提升 ${yp}%`);
    if (yp < 0) parts.push(`产量降低 ${Math.abs(yp)}%`);
    return parts.length ? parts.join(' · ') : '未配置效果';
  }
  const penaltyPct = Number.isFinite(Number(theftPenaltyPct)) ? Math.max(0, Math.min(100, Number(theftPenaltyPct))) : 25;
  if (kind === 'WHEELBARROW') return `拜访时可偷普通结果期作物：访客获得偷前预计产量与偷后东道主保留预计产量的差值（至少1个，整株偷光则获得偷前预计产量），直接进仓库；东道主作物回退花期并减产${penaltyPct}%`;
  if (kind === 'GOLDEN_HOE') return '单格翻地沤肥时可明确选择金档：下一棵作物产量 ×3（+200%，普通档为 ×2）；不选择金档不会自动升档。金档会写入金档沤肥快照，可用于金巨大化/极巨化配方';
  if (kind === 'GOLDEN_WATERING_CAN') return '农场主页刷新旁可一键给所有可浇水的自有作物浇水（红土地无需浇水）';
  if (kind === 'GOLDEN_GLOVES') return '农场主页刷新旁可一键给所有可除草的自有作物除草（每块最终产量 +10%；红土地自动满额，无需使用）';
  if (kind === 'GOLDEN_WHEELBARROW') return '拜访时可偷普通结果期作物，获得偷前与偷后东道主预计产量差值（至少1个，直接进仓库）；也可偷普通巨大化作物，额外获得四颗作物的基础产量总和（4×基础产量），并拆回四株干净花期小作物（不额外减产）。金巨大化作物受到保护，金独轮车也无法偷取';
  if (kind === 'GOLDEN_SHOVEL') return '我的农场刷新旁可一键清理被偷光、被暴雨摧毁或因干涸枯死的地块（恢复为空地，翻地沤肥等加成保留；离线模式中禁用）';
  if (kind === 'RADIO') return '拥有后，在显示天气详情时会用括号附上下一次天气预报，预报有10%的概率出错；永久持有、不消耗';
  if (kind === 'MOWER') return '可在 /我的农场 主页点击「一键收割」，一次采收所有已到结果期的自有作物（包括可采收的巨大化/极巨化作物）；永久持有、不消耗';
  if (kind === 'BASIN') return '可在 /我的农场 主页点击「一键施肥」，选择一种肥料后给所有符合条件的自有作物施肥；每块地各消耗1份所选肥料，并遵守每阶段限一次、结果期不可用等规则；永久持有、不消耗';
  if (kind === 'SEED_BAG') return '可在 /我的农场 主页点击「一键播种」，选择种子后在所有空地上种植；每块空地消耗1粒对应种子；永久持有、不消耗';
  if (kind === 'TV') return '可在 /我的农场 的「展品配置」中选择「复古电视机」摆上展台；永久持有、不消耗';
  if (kind === 'DIAMOND_HOE') return '单格翻地沤肥时可明确选择金档；也可在 /我的农场 点击「一键沤肥」，二次确认后将所有符合条件的自有作物按金档翻地沤肥；沤肥倍率与金锄头金档一致，永久持有、不消耗';
  if (kind === 'POTATO_MINE') return '消耗品：可在 /我的农场 点击有作物的地块，在植物详情中埋设土豆地雷（每次消耗1个）；拜访者会看到埋雷格所在2×2方格伪装成埋雷格作物的巨大化果实，尝试偷取时触发地雷：偷菜者扣除100资历（不足100扣到0）并立即进入拜访冷却；每人每24小时限购1个';
  if (kind === 'HERBICIDE_SPRAY') return '消耗品：在拜访偷菜时若触发土豆地雷，会自动消耗1个除草剂免疫本次伤害（不扣资历、不立即进入强制冷却），并拆除该颗土豆地雷、解除对应2×2巨大化伪装；每人每24小时限购2个';
  if (kind === 'KOUJIAO_SAKE') return '消耗品：在植物详情里对普通作物任意生长阶段或普通巨大化使用（每次消耗1个），直接按该作物当前配置的道具化产物变异，并使当刻预计产量提高50%（×1.5向下取整，至少1）并立即锁定；未配置道具化产物、已变异、观赏作物、金巨大化/极巨化不可用；由酿酒桶产出，不上架供销社';
  return '未配置效果';
}

export function getFarmToolUseHint(raw: unknown): string {
  switch (normalizeFarmToolKind(raw)) {
    case 'FERTILIZER': return '可在植物详情里使用，每次消耗 1 个';
    case 'WHEELBARROW':
    case 'GOLDEN_WHEELBARROW': return '可在 /拜访土地 进入他人土地时使用，持有即可、不消耗';
    case 'GOLDEN_HOE': return '翻地沤肥时自动生效，持有即可、不消耗';
    case 'GOLDEN_WATERING_CAN': return '可在 /我的农场 主页刷新旁点击「一键浇水」，持有即可、不消耗';
    case 'GOLDEN_GLOVES': return '可在 /我的农场 主页刷新旁点击「一键除草」，持有即可、不消耗';
    case 'GOLDEN_SHOVEL': return '可在 /我的农场 主页刷新旁点击「一键清理」，持有即可、不消耗';
    case 'RADIO': return '拥有后自动生效，不消耗';
    case 'MOWER': return '可在 /我的农场 主页点击「一键收割」，持有即可、不消耗';
    case 'BASIN': return '可在 /我的农场 主页点击「一键施肥」并选择肥料，持有即可、不消耗';
    case 'SEED_BAG': return '可在 /我的农场 主页点击「一键播种」并选择种子，持有即可、不消耗';
    case 'TV': return '可在 /我的农场 的「展品配置」中选择展示，持有即可、不消耗';
    case 'DIAMOND_HOE': return '可在 /我的农场 点击「一键沤肥」并二次确认，持有即可、不消耗';
    case 'POTATO_MINE': return '点击有作物的地块，在植物详情中埋设土豆地雷，每次埋雷消耗1个';
    case 'HERBICIDE_SPRAY': return '拜访偷菜踩到土豆地雷时自动消耗1个免疫伤害并拆除地雷，每次消耗1个';
    case 'KOUJIAO_SAKE': return '可在植物详情里对普通作物任意生长阶段或普通巨大化使用，每次消耗1个；直接道具化并使本次产量+50%';
    default: return '农具说明';
  }
}

/** 内置作物的果实表情（由作物注册表派生；采收获得 / 已收获展示用） */
export const FARM_FRUIT_EMOJIS: Record<string, { id: string; name: string }> = Object.fromEntries(
  FARM_CROP_REGISTRY.filter((c) => !!c.fruitEmojiId).map((c) => [c.name, { id: c.fruitEmojiId, name: c.fruitEmojiName }]),
);

/** 取作物的果实表情 `<:name:id>`；未匹配时返回空串（调用处回退成作物名/个数） */
export function getFarmFruitEmoji(crop: { name?: string } | null | undefined): string {
  const m = FARM_FRUIT_EMOJIS[String(crop?.name || '').trim()];
  return m ? `<:${m.name}:${m.id}>` : '';
}

/** 取作物的果实表情对象（按钮 emoji 用）；未匹配时返回 null */
export function getFarmFruitEmojiObject(crop: { name?: string } | null | undefined): { id: string; name: string } | null {
  const m = FARM_FRUIT_EMOJIS[String(crop?.name || '').trim()];
  return m ? { id: m.id, name: m.name } : null;
}

export function parseFarmCustomEmoji(tag: string): { id: string; name: string } | null {
  const m = /^<a?:([A-Za-z0-9_]{2,32}):(\d{15,25})>$/.exec(String(tag || '').trim());
  if (!m) return null;
  return { id: m[2], name: m[1] };
}
