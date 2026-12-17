/** FS农场 · 基础土地认领（/我的农场） */
import type { Env } from './types';
import { businessDate, getSeniorityConfig } from './seniority';
import { FARM_GOLD_FERTILIZER_ITEM_ID, FARM_GOLD_HOE_COMPOST_PCT, FARM_GOLD_GIANT_CHANCE_PCT, FARM_GOLDEN_EXHIBITS, getGoldenExhibitByCropName, addGoldenStatue, buildGoldenExhibitEmbed } from './farm-exhibit';
import { isFarmerOffline, getFarmOfflineStatus, effectiveFarmNow, FARM_OFFLINE_BLOCK_MESSAGE } from './farm-offline';
import { onFarmGiantFormed, onFarmCropPlanted } from './farm-background';
import { FARM_GIGANTAMAX_BLOCKS, FARM_GIGANTAMAX_CHANCE_PCT, FARM_GIGANTAMAX_FERTILIZER_SEQUENCE, FARM_GIGANTAMAX_MULTIPLIER, getGigantamaxDefByCropName, addGigantamaxStatue } from './farm-gigantamax';
import { DEFAULT_FARM_GAME_CONFIG, getFarmGameConfig, applyFarmLandTuning, applyPlotLandSnapshot, makeFarmPlotLandSnapshot, parseFarmPlotLandSnapshot, type FarmGameConfig, type FarmLandTuning } from './farm-config';

/** FS农场 主题色：泥土色 */
export const FARM_SOIL_COLOR = 0x8b5a2b;

export type FarmLandKey = 'yellow_land' | 'red_land' | 'black_land';

export interface FarmLandDef {
  key: FarmLandKey;
  name: string;
  /** 地图图片（相对站点根路径） */
  image: string;
  /** 环境增益说明（显示在认领预览 / 农场里） */
  effectText: string;
  /** 生长速度倍率：1.5 = 生长速度 +50%；0.25 = 生长速度 -75%（各阶段耗时 ×4） */
  growthSpeedMultiplier: number;
  /** 是否需要浇水；红土地为不需要 */
  needsWater: boolean;
  /** 是否自动视为已完成每阶段除草；红土地自动获得满额 +30% 除草加成，不再手动除草 */
  autoWeed: boolean;
  /** 采收数量倍率：1.1 = 产量 +10%；2 = 产量 +100% */
  harvestMultiplier: number;
  /** 供销社资历/鸡屎标价的种子与农具折扣百分比（粮食回收不参与）；0=无折扣 */
  shopDiscountPct: number;
  /** 红土地每日自动发放到农具背包的普通肥料数量（仅当天，不补发） */
  dailyFreeNormalFertilizer: number;
  /** 红土地每日自动发放到农具背包的高级肥料数量（仅当天，不补发） */
  dailyFreeAdvancedFertilizer: number;
  /** 红土地每日自动发放到农具背包的史丹利复合肥数量（仅当天，不补发） */
  dailyFreeStanleyFertilizer: number;
  /** 肥料本次使用的加速生长倍率：黑土地为 1/4，其余土地为 1；不影响产量提升部分 */
  fertilizerGrowthMultiplier: number;
}

export const FARM_LANDS: FarmLandDef[] = [
  { key: 'yellow_land', name: '黄土地', image: '/farm/map/yellow_land_map.png', effectText: '植物生长速度提升50%；供销社种子与农具的资历、鸡屎价格降低50%（粮食回收不参与）', growthSpeedMultiplier: 1.5, needsWater: true, autoWeed: false, harvestMultiplier: 1, shopDiscountPct: 50, dailyFreeNormalFertilizer: 0, dailyFreeAdvancedFertilizer: 0, dailyFreeStanleyFertilizer: 0, fertilizerGrowthMultiplier: 1 },
  { key: 'red_land', name: '红土地', image: '/farm/map/red_land_map.png', effectText: '无需浇水、无需除草（自动获得满额除草加成）；作物产量提升10%；每天自动获得普通肥料×5、高级肥料×1、史丹利复合肥×3', growthSpeedMultiplier: 1, needsWater: false, autoWeed: true, harvestMultiplier: 1.1, shopDiscountPct: 0, dailyFreeNormalFertilizer: 5, dailyFreeAdvancedFertilizer: 1, dailyFreeStanleyFertilizer: 3, fertilizerGrowthMultiplier: 1 },
  { key: 'black_land', name: '黑土地', image: '/farm/map/black_land_map.png', effectText: '作物产量提升100%；作物生长速度降低75%（各阶段耗时变为原来的4倍）；肥料加速生长效果为1/4', growthSpeedMultiplier: 0.25, needsWater: true, autoWeed: false, harvestMultiplier: 2, shopDiscountPct: 0, dailyFreeNormalFertilizer: 0, dailyFreeAdvancedFertilizer: 0, dailyFreeStanleyFertilizer: 0, fertilizerGrowthMultiplier: 0.25 },
];

export function getFarmLand(key: string): FarmLandDef | null {
  for (const l of FARM_LANDS) if (l.key === key) return l;
  return null;
}

/** D1 batch / run 结果是否实际发生变化（兼容 RETURNING 结果与 meta.changes）。 */
export function farmD1Changes(res: D1Result | undefined | null): number {
  const n = Number((res?.meta as { changes?: number } | undefined)?.changes);
  if (Number.isFinite(n) && n > 0) return n;
  return Array.isArray(res?.results) ? res.results.length : 0;
}
/** 当前生效土地配置（后台数值覆盖默认定义）。 */
export async function getEffectiveFarmLand(db: D1Database, guildId: string, key: string): Promise<FarmLandDef | null> {
  const base = getFarmLand(key);
  if (!base) return null;
  return applyFarmLandTuning(base, await getFarmGameConfig(db, guildId));
}
export async function listEffectiveFarmLands(db: D1Database, guildId: string): Promise<FarmLandDef[]> {
  const cfg = await getFarmGameConfig(db, guildId);
  return FARM_LANDS.map((l) => applyFarmLandTuning(l, cfg));
}

/** 当前土地实际生效的肥料加速生长分钟数（黑土地为配置值的 1/4；产量提升部分不受影响） */
export function getFarmFertilizerGrowthMinutes(land: Pick<FarmLandDef, 'fertilizerGrowthMultiplier'> | null | undefined, configuredMinutes: number): number {
  const raw = Math.max(0, Number(configuredMinutes) || 0);
  const mult = Number(land?.fertilizerGrowthMultiplier);
  const factor = Number.isFinite(mult) && mult > 0 ? mult : 1;
  return Math.round(raw * factor * 10000) / 10000;
}

export function farmImageUrl(env: Env, land: FarmLandDef): string {
  const origin = String(env.ORIGIN ?? 'https://fs.achenyan.xyz').replace(/\/$/, '');
  return origin + land.image;
}

export interface FarmPlayer {
  guild_id: string;
  user_id: string;
  land: string;
  claimed_at: string;
  updated_at: string;
  /** 当前展示的金巨大化雕像 key；空字符串=未配置 */
  exhibit_key?: string;
  /** 1=离线模式中：作物暂停生长，田地操作与访客互动暂停 */
  offline_mode?: number;
  /** 离线模式开启的毫秒时间戳 */
  offline_started_at?: number | null;
  /** 网页版持久背景 key：空=默认，tomato/watermelon/cabbage=对应作物背景 */
  background_key?: string;
  /** 已成功更换土地次数（终身最多10次，下一次费用按10的幂递增） */
  reland_count?: number;
}

export async function getFarmPlayer(db: D1Database, guildId: string, userId: string): Promise<FarmPlayer | null> {
  return db
    .prepare('SELECT guild_id, user_id, land, claimed_at, updated_at, exhibit_key, offline_mode, offline_started_at, background_key, reland_count FROM farm_players WHERE guild_id = ? AND user_id = ?')
    .bind(guildId, userId)
    .first<FarmPlayer>();
}

/** 认领一块土地（每人只有一次；已认领过返回 false） */
export async function claimFarmLand(db: D1Database, guildId: string, userId: string, land: string): Promise<boolean> {
  const res = await db
    .prepare(
      "INSERT INTO farm_players (guild_id, user_id, land, claimed_at, updated_at) VALUES (?, ?, ?, datetime('now'), datetime('now')) ON CONFLICT(guild_id, user_id) DO NOTHING"
    )
    .bind(guildId, userId, land)
    .run();
  return Number((res.meta as { changes?: number })?.changes ?? 0) > 0;
}

/** 土地效果文案（待填） */

/** 首次进入：认领土地预览界面（点土地按钮切换预览图） */
export function buildFarmClaimView(env: Env, picked: FarmLandKey): { embeds: any[]; components: any[] } {
  const land = getFarmLand(picked) ?? FARM_LANDS[0];
  const embed = {
    title: '认领你的土地',
    description: `欢迎来到FS农场，先来认领你的土地吧！\n当前查看：${land.name}（${land.effectText}）`,
    color: FARM_SOIL_COLOR,
    image: { url: farmImageUrl(env, land) },
  };
  const components: any[] = [
    {
      type: 1,
      components: FARM_LANDS.map((l) => ({
        type: 2,
        style: l.key === land.key ? 3 : 2,
        label: l.name,
        custom_id: `farm_pick:${l.key}`,
      })),
    },
    {
      type: 1,
      components: [
        { type: 2, style: 3, label: '确定认领', custom_id: `farm_claim:${land.key}` },
        { type: 2, style: 2, label: '我再想想', custom_id: `farm_think:${land.key}` },
      ],
    },
  ];
  return { embeds: [embed], components };
}

/** 园艺工具像素表情（之前上传的应用表情） */
const FARM_TOOL_EMOJI = {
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
    default: return '农具';
  }
}

/** 供销社、购买结果与后台共用的一套农具效果说明 */
export function describeFarmToolEffect(raw: unknown, growthMinutes = 0, yieldPct = 0): string {
  const kind = normalizeFarmToolKind(raw);
  if (kind === 'FERTILIZER') {
    const gm = Math.max(0, Math.trunc(Number(growthMinutes) || 0));
    const yp = Math.max(0, Math.trunc(Number(yieldPct) || 0));
    const parts: string[] = [];
    if (gm > 0) parts.push(`生长增快 ${gm} 分钟`);
    if (yp > 0) parts.push(`产量提升 ${yp}%`);
    return parts.length ? parts.join(' · ') : '未配置效果';
  }
  if (kind === 'WHEELBARROW') return '拜访时可偷普通结果期作物：访客获得偷前预计产量与偷后东道主保留预计产量的差值（至少1个，整株偷光则获得偷前预计产量），直接进仓库；东道主作物回退花期并减产50%';
  if (kind === 'GOLDEN_HOE') return '翻地沤肥时自动生效：下一棵作物产量 ×3（+200%，普通锄头为 ×2）';
  if (kind === 'GOLDEN_WATERING_CAN') return '农场主页刷新旁可一键给所有可浇水的自有作物浇水（红土地无需浇水）';
  if (kind === 'GOLDEN_GLOVES') return '农场主页刷新旁可一键给所有可除草的自有作物除草（每块最终产量 +10%；红土地自动满额，无需使用）';
  if (kind === 'GOLDEN_WHEELBARROW') return '拜访时可偷普通结果期作物，获得偷前与偷后东道主预计产量差值（至少1个，直接进仓库）；也可偷普通巨大化作物，额外获得四颗作物的基础产量总和（4×基础产量），并拆回四株干净花期小作物（不额外减产）。金巨大化作物受到保护，金独轮车也无法偷取';
  if (kind === 'GOLDEN_SHOVEL') return '我的农场刷新旁可一键清理被偷光、被暴雨摧毁或因干涸枯死的地块（恢复为空地，翻地沤肥等加成保留；离线模式中禁用）';
  if (kind === 'RADIO') return '拥有后，在显示天气详情时会用括号附上下一次天气预报，预报有10%的概率出错；永久持有、不消耗';
  if (kind === 'MOWER') return '可在 /我的农场 主页点击「一键收割」，一次采收所有已到结果期的自有作物（包括可采收的巨大化/极巨化作物）；永久持有、不消耗';
  if (kind === 'BASIN') return '可在 /我的农场 主页点击「一键施肥」，选择一种肥料后给所有符合条件的自有作物施肥；每块地各消耗1份所选肥料，并遵守每阶段限一次、结果期不可用等规则；永久持有、不消耗';
  if (kind === 'SEED_BAG') return '可在 /我的农场 主页点击「一键播种」，选择种子后在所有空地上种植；每块空地消耗1粒对应种子；永久持有、不消耗';
  if (kind === 'TV') return '可在 /我的农场 的「展品配置」中选择「复古电视机」摆上展台；永久持有、不消耗';
  if (kind === 'DIAMOND_HOE') return '可在 /我的农场 点击「一键沤肥」，二次确认后将所有符合条件的自有作物翻地沤肥；沤肥倍率与金锄头一致，永久持有、不消耗';
  if (kind === 'POTATO_MINE') return '消耗品：可在 /我的农场 点击有作物的地块，在植物详情中埋设土豆地雷（每次消耗1个）；拜访者会看到埋雷格所在2×2方格伪装成埋雷格作物的巨大化果实，尝试偷取时触发地雷：偷菜者扣除100资历（不足100扣到0）并立即进入拜访冷却；每人每24小时限购1个';
  if (kind === 'HERBICIDE_SPRAY') return '消耗品：在拜访偷菜时若触发土豆地雷，会自动消耗1个除草剂免疫本次伤害（不扣资历、不立即进入强制冷却），并拆除该颗土豆地雷、解除对应2×2巨大化伪装；每人每24小时限购2个';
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
    default: return '农具说明';
  }
}

/** 四种作物的果实表情（已上传到应用的自定义表情；采收获得 / 已收获展示用） */
export const FARM_FRUIT_EMOJIS: Record<string, { id: string; name: string }> = {
  '小麦': { id: '1582618190851342460', name: 'wheat_sheaf' },
  '西瓜': { id: '1582618188615524393', name: 'watermelon' },
  '番茄': { id: '1582618186090684466', name: 'tomato_stack' },
  '大白菜': { id: '1582618183645532292', name: 'cabbage' },
};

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

function parseFarmCustomEmoji(tag: string): { id: string; name: string } | null {
  const m = /^<a?:([A-Za-z0-9_]{2,32}):(\d{15,25})>$/.exec(String(tag || '').trim());
  if (!m) return null;
  return { id: m[2], name: m[1] };
}

/** 已认领：我的农场界面（12 块地 + 种植/采收按钮） */
export async function buildFarmView(
  env: Env,
  guildId: string,
  userId: string,
  land: FarmLandDef,
  opts?: {
    /** 调用方刚完成天气切换/巨大化判定，跳过本函数内再次全田扫描 */
    skipProcess?: boolean;
    /** 日常操作回显无需重复发放/查询红土地每日肥料 */
    skipDailyGrant?: boolean;
    /** 调用方已读取天气状态时直接复用，避免重复查询 */
    weatherInfo?: FarmWeatherInfo | null;
    /** 调用方已读取当前玩家（含离线/土地信息）时复用 */
    player?: FarmPlayer | null;
    nowMs?: number;
  },
): Promise<{ embeds: any[]; components: any[] }> {
  // 互不依赖的前置读取一次并行：天气结算、每日发放、离线状态、巨大化名单、展品
  const playerPromise = opts?.player !== undefined ? Promise.resolve(opts.player) : getFarmPlayer(env.DB, guildId, userId).catch(() => null);
  const [weatherInfo, dailyGrant, offlineStatus, giantRows, exhibit] = await Promise.all([
    opts?.weatherInfo !== undefined ? Promise.resolve(opts.weatherInfo) : ensureFarmWeather(env, guildId, opts?.nowMs).catch(() => null),
    playerPromise.then((player) => opts?.skipDailyGrant ? null : ensureDailyRedFertilizerGrant(env, guildId, userId, opts?.nowMs, player).catch(() => null)),
    playerPromise.then((player) => getFarmOfflineStatus(env.DB, guildId, userId, player)),
    listFarmGiants(env.DB, guildId, userId),
    buildGoldenExhibitEmbed(env, guildId, userId, land.key, '我的展品').catch(() => null),
  ]);
  const weatherDef = weatherInfo?.weather || getFarmWeatherDef('cloudy');
  const [crops, plots, inv, buffs, ownedToolKinds] = await Promise.all([
    listFarmCrops(env.DB, guildId),
    listFarmPlots(env.DB, guildId, userId),
    listFarmInventory(env.DB, guildId, userId),
    listFarmPlotBuffs(env.DB, guildId, userId),
    listOwnedFarmToolKinds(env, guildId, userId).catch(() => new Set<string>()),
  ]);
  const cropMap = new Map<number, FarmCrop>();
  for (const c of crops) cropMap.set(Number(c.id), c);
  const plotMap = new Map<number, FarmPlot>();
  for (const p of plots) plotMap.set(Number(p.slot), p);
  const buffMap = new Map<number, FarmPlotBuff>();
  for (const b of buffs) if (hasFarmCompostBuff(b)) buffMap.set(Number(b.slot), b);
  const now = effectiveFarmNow(offlineStatus, opts?.nowMs ?? Date.now());
  // 统一结算干涸扣产/枯死，并检测相邻 2×2 同作物且至少一格结果期的巨大化机会（内部只遍历一次地块）
  if (!opts?.skipProcess) {
    await processFarmGiantCandidates(env, guildId, userId, land, now, crops, plots, offlineStatus.active, buffs).catch(() => null);
  }
  const goldGiantIds = new Set<number>();
  const gigantamaxIds = new Set<number>();
  for (const g of giantRows) {
    if (Number(g.is_gold) === 1) goldGiantIds.add(Number(g.id));
    if (Number(g.is_gigantamax) === 1) gigantamaxIds.add(Number(g.id));
  }
  const actualNextWeather = weatherInfo?.nextWeather || getFarmWeatherDef('cloudy');
  const weatherLine = buildFarmWeatherDetailLine(
    { weather: weatherDef, nextWeather: actualNextWeather, nextSwitchAt: Number(weatherInfo?.nextSwitchAt ?? now), rotationMinutes: Number(weatherInfo?.rotationMinutes ?? FARM_WEATHER_DEFAULT_ROTATION_MINUTES) },
    ownedToolKinds.has('RADIO'),
  );
  const lines: string[] = [
    weatherLine,
    `土地：${land.name}（${land.effectText}） · 共 ${FARM_SLOT_COUNT} 块地（点击地块按钮：空地播种 / 有作物进入植物状态）`,
  ];
  if (offlineStatus.active) lines.push('离线模式：已开启 · 作物暂停生长、天气对田地失效，田地操作与访客互动暂停；再次输入 /离线模式 关闭并结算离线收益。');
  const dailyGrantMsg = farmDailyFertilizerGrantMessage(dailyGrant);
  if (dailyGrantMsg) lines.push(dailyGrantMsg);
  const slotTexts: string[] = [];
  for (let slot = 0; slot < FARM_SLOT_COUNT; slot++) {
    const p = plotMap.get(slot);
    let text = `${slot + 1}号地：`;
    if (!p) {
      const buff = buffMap.get(slot);
      text += buff ? `空（已翻地沤肥：下一棵产量${getFarmCompostMultiplierText(getFarmCompostBonusPct(buff))}）` : '空';
    } else {
      const c = cropMap.get(Number(p.crop_id));
      if (!c) {
        text += '未知作物';
      } else if (Number(p.giant_id) > 0) {
        text = `${slot + 1}号地：${c.name}(${gigantamaxIds.has(Number(p.giant_id)) ? '极巨化' : goldGiantIds.has(Number(p.giant_id)) ? '金巨大化' : '巨大化'})`;
      } else if (String(p.stolen_by || '').trim()) {
        text = `${slot + 1}号地：${c.name}（被<@${String(p.stolen_by).trim()}>偷走了）`;
      } else if (Number(p.weather_destroyed) === 1) {
        text = `${slot + 1}号地 · ${c.name} 被暴雨摧毁`;
      } else if (Number(p.dry_withered) === 1) {
        text = `${slot + 1}号地 · ${c.name} 因干涸枯死`;
      } else {
        const plotLand = getFarmPlotLandForCrop(p, land);
        const g = getFarmGrowthForPlot(c, p, now, land);
        const em = getFarmStageEmoji(c, g.stage);
        text += `${em ? em + ' ' : ''}${c.name} · ${FARM_STAGE_LABEL[g.stage]}${g.dry ? ' · 干涸' : ''}`;
        if (g.stage === 'fruiting') {
          const compostPct = getFarmCompostBonusPct(buffMap.get(slot));
          const hasBuff = hasFarmCompostBuff(buffMap.get(slot));
          const amount = getFarmHarvestAmount(c, plotLand, { weedCount: getFarmEffectiveWeedCount(plotLand, p.weed_mask), weedBonusPct: parseFarmPlotLandSnapshot(p.land_snapshot).weedBonusPct ?? 10, compost: hasBuff, compostBonusPct: hasBuff ? compostPct : undefined, weatherMultiplier: normalizeFarmWeatherHarvestMultiplier(p.weather_harvest_mult), fertilizerPct: Number(p.fert_yield_pct) || 0 });
          const fe = getFarmFruitEmoji(c);
          text += ` · 可采收（${fe ? `${fe} ×${amount}` : `${amount} 个`}）`;
        }
      }
    }
    slotTexts.push(text);
  }
  // 每行显示两块地：1号地：xxx 2号地：xxx
  for (let i = 0; i < slotTexts.length; i += 2) {
    lines.push(slotTexts[i + 1] ? `${slotTexts[i]} ${slotTexts[i + 1]}` : slotTexts[i]);
  }
  if (inv.length) {
    lines.push('');
    lines.push('已收获：' + inv.map((r) => {
      const c = cropMap.get(Number(r.crop_id));
      const fe = getFarmFruitEmoji(c);
      return `${fe ? fe + ' ' : ''}${c?.name || '作物#' + r.crop_id} ×${r.quantity}`;
    }).join('、'));
  }
  // 图片用动态合成接口：土地底图 + 当前种植作物的生长阶段（版本号用当前时间戳，保证每次刷新拿到最新图）
  const origin = String(env.ORIGIN ?? 'https://fs.achenyan.xyz').replace(/\/$/, '');
  const farmViewImage = `${origin}/api/farm/image?u=${encodeURIComponent(userId)}&v=${now}`;
  const embed = { title: '我的农场', description: lines.join('\n').slice(0, 4000), color: FARM_SOIL_COLOR, image: { url: farmViewImage } };
  const components: any[] = [];
  for (let r = 0; r < 3; r++) {
    const row: any[] = [];
    for (let ci = 0; ci < 4; ci++) {
      const slot = r * 4 + ci;
      const p = plotMap.get(slot);
      let label = `${slot + 1}号地 · 空`;
      let style = 2;
      if (p) {
        const c = cropMap.get(Number(p.crop_id));
        if (c) {
          if (Number(p.giant_id) > 0) {
            label = `${slot + 1}号地 · ${c.name}(${gigantamaxIds.has(Number(p.giant_id)) ? '极巨化' : goldGiantIds.has(Number(p.giant_id)) ? '金巨大化' : '巨大化'})`;
            style = 3;
          } else if (String(p.stolen_by || '').trim()) {
            label = `${slot + 1}号地 · ${c.name}（被偷走了）`;
          } else if (Number(p.weather_destroyed) === 1) {
            label = `${slot + 1}号地 · ${c.name} 被暴雨摧毁`;
          } else if (Number(p.dry_withered) === 1) {
            label = `${slot + 1}号地 · ${c.name} 因干涸枯死`;
          } else {
            const g = getFarmGrowthForPlot(c, p, now, land);
            label = `${slot + 1}号地 · ${c.name} ${FARM_STAGE_LABEL[g.stage]}`;
            if (g.stage === 'fruiting') style = 3;
          }
        } else {
          label = `${slot + 1}号地 · 未知`;
        }
      }
      row.push({ type: 2, style, label: label.slice(0, 80), custom_id: `farm_plot:${slot}` });
    }
    components.push({ type: 1, components: row });
  }
  const bottomButtons: any[] = [];
  const seenHarvestGiants = new Set<number>();
  let harvestableCount = 0;
  let compostableCount = 0;
  for (const p of plots) {
    if (String(p.stolen_by || '').trim() || Number(p.weather_destroyed) === 1 || Number(p.dry_withered) === 1) continue;
    const c = cropMap.get(Number(p.crop_id));
    if (!c) continue;
    if (Number(p.giant_id) > 0) {
      const gid = Number(p.giant_id);
      if (seenHarvestGiants.has(gid)) continue;
      seenHarvestGiants.add(gid);
      harvestableCount++;
      continue;
    }
    const g = getFarmGrowthForPlot(c, p, now, land);
    if (g.stage === 'fruiting') harvestableCount++;
    if (g.stageIndex >= 2 && !hasFarmCompostBuff(buffMap.get(Number(p.slot)))) compostableCount++;
  }
  const emptyPlotCount = Math.max(0, FARM_SLOT_COUNT - plots.length);
  const clearableCount = plots.filter((p) => Number(p.weather_destroyed) === 1 || Number(p.dry_withered) === 1 || !!String(p.stolen_by || '').trim()).length;
  if (!offlineStatus.active && ownedToolKinds.has('MOWER') && harvestableCount > 0) {
    bottomButtons.push({ type: 2, style: 2, label: `一键收割（${harvestableCount}株）`, custom_id: 'farm_mower_all', emoji: { id: FARM_SUPPLY_EMOJI.mower.id, name: FARM_SUPPLY_EMOJI.mower.name } });
  }
  if (!offlineStatus.active && ownedToolKinds.has('SEED_BAG') && emptyPlotCount > 0) {
    bottomButtons.push({ type: 2, style: 2, label: `一键播种（${emptyPlotCount}块空地）`, custom_id: 'farm_seedbag_menu', emoji: { id: FARM_SUPPLY_EMOJI.seedBag.id, name: FARM_SUPPLY_EMOJI.seedBag.name } });
  }
  if (!offlineStatus.active && ownedToolKinds.has('BASIN') && plots.length > 0) {
    bottomButtons.push({ type: 2, style: 2, label: '一键施肥', custom_id: 'farm_basin_menu', emoji: { id: FARM_SUPPLY_EMOJI.basin.id, name: FARM_SUPPLY_EMOJI.basin.name } });
  }
  if (!offlineStatus.active && ownedToolKinds.has('GOLDEN_WATERING_CAN') && land.needsWater) {
    bottomButtons.push({ type: 2, style: 2, label: '一键浇水', custom_id: 'farm_water_all', emoji: FARM_GOLDEN_TOOL_EMOJI.watering_can });
  }
  if (!offlineStatus.active && ownedToolKinds.has('GOLDEN_GLOVES') && !land.autoWeed) {
    bottomButtons.push({ type: 2, style: 2, label: '一键除草', custom_id: 'farm_weed_all', emoji: FARM_GOLDEN_TOOL_EMOJI.gloves });
  }
  if (!offlineStatus.active && ownedToolKinds.has('GOLDEN_SHOVEL') && clearableCount > 0) {
    bottomButtons.push({ type: 2, style: 2, label: `一键清理（${clearableCount}块）`, custom_id: 'farm_shovel_all' });
  }
  if (!offlineStatus.active && ownedToolKinds.has('DIAMOND_HOE') && compostableCount > 0) {
    bottomButtons.push({ type: 2, style: 2, label: `一键沤肥（${compostableCount}块）`, custom_id: 'farm_diamond_compost', emoji: { id: FARM_DIAMOND_HOE_EMOJI.diamondHoe.id, name: FARM_DIAMOND_HOE_EMOJI.diamondHoe.name } });
  }
  bottomButtons.push({ type: 2, style: 2, label: '刷新', custom_id: 'farm_refresh' });
  for (let i = 0; i < bottomButtons.length; i += 5) {
    components.push({ type: 1, components: bottomButtons.slice(i, i + 5) });
  }
  return { embeds: exhibit ? [exhibit, embed] : [embed], components };
}

/** 点空地块：选择要种植的作物（种植后默认幼苗期；若该地块翻地沤肥生效中，按记录的倍率预览下一棵产量） */
export function buildFarmCropPicker(env: Env, slot: number, crops: FarmCrop[], land: FarmLandDef = FARM_LANDS[0], compostState: boolean | Pick<FarmPlotBuff, 'compost' | 'compost_bonus_pct'> | null = false, seedCounts: Map<number, number> = new Map()): { embeds: any[]; components: any[] } {
  const enabled = crops.filter((c) => Number(c.enabled) === 1);
  const compostPct = typeof compostState === 'boolean'
    ? (compostState ? 100 : 0)
    : getFarmCompostBonusPct(compostState);
  const compostActive = typeof compostState === 'boolean' ? compostState : hasFarmCompostBuff(compostState);
  const lines = [`第 ${slot + 1} 号地 · 选择要种植的作物（种下后为幼苗期）`, `当前土地：${land.name}（${land.effectText}）`];
  if (compostActive) lines.push(`这块地已翻地沤肥：下一棵作物产量${getFarmCompostMultiplierText(compostPct)}，直到采收完成`);
  lines.push('种植需要消耗 1 粒对应种子（每粒种子只能种一次，采收后土地变为空地、不返还种子）；种子可在 /供销社 购买。');
  if (!enabled.length) lines.push('暂无已启用的作物，请先到后台 FS农场 配置。');
  const speed = land.growthSpeedMultiplier > 0 ? land.growthSpeedMultiplier : 1;
  const fmtMin = (m: number) => { const v = Number(m) || 0; if (!(v > 0)) return '未配置'; const eff = Math.round((v / speed) * 100) / 100; return `${eff} 分钟`; };
  enabled.forEach((c, i) => {
    const t = [c.grow_seedling_minutes, c.grow_growing_minutes, c.grow_flowering_minutes].map(fmtMin).join(' → ');
    const fe = getFarmFruitEmoji(c);
    const amount = getFarmHarvestAmount(c, land, { weedCount: getFarmEffectiveWeedCount(land, 0), compost: compostActive, compostBonusPct: compostActive ? compostPct : undefined });
    const have = Number(seedCounts.get(Number(c.id)) || 0);
    lines.push(`${i + 1}. ${c.emoji ? c.emoji + ' ' : ''}${c.name} — ${t} · 采收 ${fe ? fe + ' ' : ''}×${amount} · 种子 ${have} 粒`);
  });
  const embed = { title: '选择作物', description: lines.join('\n').slice(0, 4000), color: FARM_SOIL_COLOR };
  const list = enabled.slice(0, 20);
  const components: any[] = [];
  for (let i = 0; i < list.length; i += 5) {
    components.push({ type: 1, components: list.slice(i, i + 5).map((c) => {
      const have = Number(seedCounts.get(Number(c.id)) || 0);
      return { type: 2, style: 2, label: `种植：${c.name}`.slice(0, 80), custom_id: `farm_plant:${slot}:${c.id}`, disabled: have <= 0 };
    }) });
  }
  components.push({ type: 1, components: [{ type: 2, style: 2, label: '返回农场', custom_id: 'farm_refresh' }] });
  return { embeds: [embed], components };
}

/**
 * 植物状态界面：点击地块里的作物进入。
 * 只显示当前可用的操作（铲除 / 除草 / 浇水 / 翻地沤肥，结果期额外显示采收）。
 */
export async function buildFarmPlantView(env: Env, guildId: string, userId: string, slot: number, land: FarmLandDef, opts?: { skipRefresh?: boolean; nowMs?: number; skipDailyGrant?: boolean; player?: FarmPlayer | null }): Promise<{ embeds: any[]; components: any[] } | null> {
  const offlineStatus = await getFarmOfflineStatus(env.DB, guildId, userId, opts?.player);
  const offlineActive = offlineStatus.active;
  const now = offlineActive ? effectiveFarmNow(offlineStatus, Date.now()) : (opts?.nowMs ?? Date.now());
  if (!opts?.skipDailyGrant) await ensureDailyRedFertilizerGrant(env, guildId, userId, now, opts?.player).catch(() => null);
  if (!opts?.skipRefresh) {
    await ensureFarmWeather(env, guildId).catch(() => null);
    await processFarmGiantCandidates(env, guildId, userId, land, now).catch(() => null);
  }
  const plot = await getFarmPlot(env.DB, guildId, userId, slot);
  if (!plot) return null;
  const [crop, buff] = await Promise.all([
    getFarmCrop(env.DB, guildId, plot.crop_id),
    getFarmPlotBuff(env.DB, guildId, userId, slot),
  ]);
  if (!crop) return null;
  if (Number(plot.giant_id) > 0) return await buildFarmGiantPlantView(env, guildId, userId, slot, land, plot, crop);
  if (Number(plot.weather_destroyed) === 1) return null;
  if (Number(plot.dry_withered) === 1) return null;
  const waterTimes = parseFarmWaterTimes(plot.water_times);
  const plotLand = getFarmPlotLandForCrop(plot, land);
  const weedBonusPct = parseFarmPlotLandSnapshot(plot.land_snapshot).weedBonusPct ?? 10;
  const g = getFarmGrowthForPlot(crop, plot, now, land);
  const weedMask = Math.max(0, Math.trunc(Number(plot.weed_mask) || 0));
  const weedCount = getFarmEffectiveWeedCount(plotLand, weedMask);
  const compostPct = getFarmCompostBonusPct(buff);
  const hasCompost = hasFarmCompostBuff(buff);
  const preview = getFarmHarvestAmount(crop, plotLand, { weedCount, weedBonusPct, compost: hasCompost, compostBonusPct: hasCompost ? compostPct : undefined, weatherMultiplier: normalizeFarmWeatherHarvestMultiplier(plot.weather_harvest_mult), fertilizerPct: Number(plot.fert_yield_pct) || 0 });
  const fertPct = Math.max(0, Math.trunc(Number(plot.fert_yield_pct) || 0));
  const fertMask = Math.max(0, Math.trunc(Number(plot.fert_mask) || 0));
  const fertUsedThisStage = g.stageIndex < 3 && !!(fertMask & (1 << g.stageIndex));
  const gmaxNextId = !offlineActive ? await getFarmGigantamaxNextFertilizer(env, guildId, userId, slot) : null;
  const ownedFerts = (g.stageIndex < 3 || gmaxNextId) ? await listOwnedFertilizers(env, guildId, userId).catch(() => [] as OwnedFarmFertilizer[]) : [];
  const canFert = !offlineActive && ((g.stageIndex < 3 && !fertUsedThisStage && ownedFerts.length > 0) || gmaxNextId != null);
  const canHarvest = !offlineActive && g.stageIndex >= 3;
  const canWeed = !offlineActive && !plotLand.autoWeed && g.stageIndex < 3 && !(weedMask & (1 << g.stageIndex));
  const canWater = !offlineActive && plotLand.needsWater && g.stageIndex < 3 && waterTimes[g.stageIndex] == null;
  const canCompost = !offlineActive && (g.stage === 'flowering' || g.stage === 'fruiting') && !hasCompost;
  let hasGoldenHoe = false;
  let hasDiamondHoe = false;
  let compostTuning: FarmGameConfig | null = null;
  if (canCompost) {
    const [golden, diamond, tuning] = await Promise.all([
      hasFarmToolKind(env, guildId, userId, 'GOLDEN_HOE'),
      hasFarmToolKind(env, guildId, userId, 'DIAMOND_HOE'),
      getFarmGameConfig(env.DB, guildId),
    ]);
    hasGoldenHoe = golden;
    hasDiamondHoe = diamond;
    compostTuning = tuning;
  }
  const potatoMine = Number(plot.potato_mine) === 1;
  const canPlacePotatoMine = !offlineActive && !potatoMine && !String(plot.stolen_by || '').trim()
    ? await hasFarmToolKind(env, guildId, userId, 'POTATO_MINE').catch(() => false)
    : false;

  const lines: string[] = [];
  if (offlineActive) lines.push('离线模式：已开启 · 作物暂停生长，田地操作暂停，关闭后恢复。');
  lines.push(`当前状态：${FARM_STAGE_LABEL[g.stage]}${g.dry ? ` · 干涸（生长速度 ${getFarmPlotGrowthArgs(plot, land).dryRatePct}%）` : ''}${weedCount ? ` · 除草加成 +${Math.round(weedCount * weedBonusPct * 100) / 100}%${plotLand.autoWeed ? '（红土地自动满额）' : ''}` : ''}${fertPct ? ` · 肥料加成 +${fertPct}%` : ''}${hasCompost ? ` · 翻地沤肥：本次产量${getFarmCompostMultiplierText(compostPct)}` : ''}${fertUsedThisStage ? ' · 本阶段已施肥' : ''}`);
  const fruitEmoji = getFarmFruitEmoji(crop);
  lines.push(`预计采收：${fruitEmoji ? fruitEmoji + ' ' : ''}×${preview}`);
  if (g.nextAtMs != null) {
    const mins = Math.max(1, Math.ceil(g.remainMs / 60000));
    lines.push(`生长到下一阶段：**${mins}** 分钟`);
  } else if (g.stage !== 'fruiting') {
    lines.push('生长到下一阶段：未配置');
  }
  lines.push(`是否埋雷：${potatoMine ? '是' : '否'}`);
  lines.push('');
  const actionButtons: any[] = [];
  const addAction = (key: string, label: string, line: string, emoji?: { id: string; name: string } | null) => {
    lines.push(line);
    const btn: any = { type: 2, style: 2, label, custom_id: `farm_action:${slot}:${key}` };
    if (emoji) btn.emoji = emoji;
    actionButtons.push(btn);
  };
  if (canHarvest) {
    addAction('harvest', '采收', `采收 · 收获 ${fruitEmoji ? fruitEmoji + ' ' : ''}×${preview}`, getFarmFruitEmojiObject(crop));
  }
  if (!offlineActive) addAction('uproot', '铲除植物', `${FARM_TOOL_EMOJI.shovel.tag} 铲除植物 · 恢复这块地`, { id: FARM_TOOL_EMOJI.shovel.id, name: FARM_TOOL_EMOJI.shovel.name });
  if (canWeed) addAction('weed', '除草', `${FARM_TOOL_EMOJI.gloves.tag} 除草 · 增加最终产量${weedBonusPct}%`, { id: FARM_TOOL_EMOJI.gloves.id, name: FARM_TOOL_EMOJI.gloves.name });
  if (canWater) addAction('water', '浇水', `${FARM_TOOL_EMOJI.watering_can.tag} 浇水 · 解除干涸状态`, { id: FARM_TOOL_EMOJI.watering_can.id, name: FARM_TOOL_EMOJI.watering_can.name });
  if (canFert) {
    const fEmoji = ownedFerts[0]?.emoji || '';
    if (gmaxNextId != null) {
      const nextName = gmaxNextId === 28 ? '普通肥料' : gmaxNextId === 29 ? '高级肥料' : '金坷垃';
      lines.push(`极巨化配方：九格同种均已结果，九格金锄头满额沤肥。中心必须按普通肥料→高级肥料→金坷垃顺序各用一次；下一步只能使用「${nextName}」。`);
    } else {
      lines.push(`${fEmoji ? fEmoji + ' ' : ''}使用肥料 · 选择一种肥料（每个生长阶段仅可使用一次任意肥料）`);
    }
    const fbtn: any = { type: 2, style: 2, label: '使用肥料', custom_id: `farm_fert_menu:${slot}` };
    const fem = parseFarmCustomEmoji(fEmoji);
    if (fem) fbtn.emoji = fem;
    actionButtons.push(fbtn);
  }
  if (canCompost) {
    const goldTool = hasDiamondHoe || hasGoldenHoe;
    const nextPct = goldTool ? (compostTuning?.goldCompostBonusPct ?? 200) : (compostTuning?.normalCompostBonusPct ?? 100);
    const hoeEmoji = hasDiamondHoe
      ? FARM_DIAMOND_HOE_EMOJI.diamondHoe
      : hasGoldenHoe
        ? { tag: `<:${FARM_GOLDEN_TOOL_EMOJI.hoe.name}:${FARM_GOLDEN_TOOL_EMOJI.hoe.id}>`, ...FARM_GOLDEN_TOOL_EMOJI.hoe }
        : FARM_TOOL_EMOJI.hoe;
    const hoeName = hasDiamondHoe ? '钻石锄头' : hasGoldenHoe ? '金锄头' : '';
    addAction('compost', '翻地沤肥', `${hoeEmoji.tag} 翻地沤肥 · 仅花期/结果期可用，将此作物翻地沤肥，下一棵作物产量${getFarmCompostMultiplierText(nextPct)}${goldTool ? `（${hoeName}生效）` : ''}`, { id: hoeEmoji.id, name: hoeEmoji.name });
  }
  if (canPlacePotatoMine) {
    addAction('place_mine', '埋设土豆地雷', `${FARM_POTATO_MINE_EMOJI.potatoMine.tag} 埋设土豆地雷 · 消耗1个，在此地块埋雷`, { id: FARM_POTATO_MINE_EMOJI.potatoMine.id, name: FARM_POTATO_MINE_EMOJI.potatoMine.name });
  }

  const components: any[] = [];
  if (actionButtons.length) components.push({ type: 1, components: actionButtons });
  components.push({ type: 1, components: [{ type: 2, style: 2, label: '返回农场', custom_id: 'farm_refresh' }] });
  const embed = { title: `${slot + 1}号地 · ${crop.name}`, description: lines.join('\n').slice(0, 4000), color: FARM_SOIL_COLOR, footer: { text: '好好珍惜你的作物哦' } };
  return { embeds: [embed], components };
}

// ---------------- FS农场 · 作物配置（后台配置，类似道具系统） ----------------

export type FarmCropAttribute = 'staple' | 'fruit' | 'vegetable';

/** 作物属性（也是粮食回收的属性货币）：主粮 / 水果 / 蔬菜 */
export const FARM_CROP_ATTRIBUTES: Array<{ key: FarmCropAttribute; name: string }> = [
  { key: 'staple', name: '主粮' },
  { key: 'fruit', name: '水果' },
  { key: 'vegetable', name: '蔬菜' },
];

export function getFarmCropAttributeDef(key: unknown): { key: FarmCropAttribute; name: string } | null {
  const k = String(key ?? '').trim().toLowerCase();
  return FARM_CROP_ATTRIBUTES.find((a) => a.key === k) || null;
}

/** 解析 farm_crops.attributes（JSON 字符串 / 数组），去重并只保留合法属性 key */
export function parseFarmCropAttributes(raw: unknown): FarmCropAttribute[] {
  let arr: unknown = raw;
  if (typeof raw === 'string') {
    try { arr = JSON.parse(raw || '[]'); } catch { arr = []; }
  }
  if (!Array.isArray(arr)) return [];
  const seen = new Set<string>();
  const out: FarmCropAttribute[] = [];
  for (const item of arr) {
    const k = String(item ?? '').trim().toLowerCase();
    if (!seen.has(k) && FARM_CROP_ATTRIBUTES.some((a) => a.key === k)) {
      seen.add(k);
      out.push(k as FarmCropAttribute);
    }
  }
  return out;
}

export interface FarmCrop {
  id: number;
  guild_id: string;
  name: string;
  /** 种子阶段表情（主表情） */
  emoji: string;
  emoji_seedling: string;
  emoji_growing: string;
  emoji_flowering: string;
  emoji_fruiting: string;
  effect: string;
  effect_type: string;
  /** 作物属性 JSON 数组：staple 主粮 / fruit 水果 / vegetable 蔬菜（可多选） */
  attributes: string;
  /** 幼苗期 → 生长期 所需分钟（0 = 不生长） */
  grow_seedling_minutes: number;
  /** 生长期 → 花期 所需分钟 */
  grow_growing_minutes: number;
  /** 花期 → 结果期 所需分钟 */
  grow_flowering_minutes: number;
  /** 结果期采收基础数量（受后续农场道具/环境影响） */
  harvest_amount: number;
  enabled: number;
  created_at?: string;
}

export async function listFarmCrops(db: D1Database, guildId: string): Promise<FarmCrop[]> {
  const rows = await db
    .prepare(
      'SELECT id, guild_id, name, emoji, emoji_seedling, emoji_growing, emoji_flowering, emoji_fruiting, effect, effect_type, attributes, grow_seedling_minutes, grow_growing_minutes, grow_flowering_minutes, harvest_amount, enabled, created_at FROM farm_crops WHERE guild_id = ? ORDER BY id ASC'
    )
    .bind(guildId)
    .all<FarmCrop>();
  return rows.results ?? [];
}

export async function getFarmCrop(db: D1Database, guildId: string, id: number): Promise<FarmCrop | null> {
  return db
    .prepare(
      'SELECT id, guild_id, name, emoji, emoji_seedling, emoji_growing, emoji_flowering, emoji_fruiting, effect, effect_type, attributes, grow_seedling_minutes, grow_growing_minutes, grow_flowering_minutes, harvest_amount, enabled, created_at FROM farm_crops WHERE guild_id = ? AND id = ?'
    )
    .bind(guildId, id)
    .first<FarmCrop>();
}

export type FarmCropInput = {
  id?: number | null;
  name: string;
  emoji?: string;
  emoji_seedling?: string;
  emoji_growing?: string;
  emoji_flowering?: string;
  emoji_fruiting?: string;
  effect?: string;
  effect_type?: string;
  attributes?: string[];
  grow_seedling_minutes?: number;
  grow_growing_minutes?: number;
  grow_flowering_minutes?: number;
  harvest_amount?: number;
  enabled?: number;
};

export async function saveFarmCrop(db: D1Database, guildId: string, input: FarmCropInput): Promise<number> {
  const name = String(input.name || '').trim();
  const emoji = String(input.emoji ?? '').trim();
  const emoji_seedling = String(input.emoji_seedling ?? '').trim();
  const emoji_growing = String(input.emoji_growing ?? '').trim();
  const emoji_flowering = String(input.emoji_flowering ?? '').trim();
  const emoji_fruiting = String(input.emoji_fruiting ?? '').trim();
  const effect = String(input.effect ?? '').trim();
  const effectType = String(input.effect_type ?? '').trim().toUpperCase();
  const attributes = JSON.stringify(parseFarmCropAttributes(input.attributes ?? []));
  const growSeedling = Math.max(0, Math.trunc(Number(input.grow_seedling_minutes) || 0));
  const growGrowing = Math.max(0, Math.trunc(Number(input.grow_growing_minutes) || 0));
  const growFlowering = Math.max(0, Math.trunc(Number(input.grow_flowering_minutes) || 0));
  const harvestAmount = Math.max(0, Math.trunc(Number(input.harvest_amount) || 0));
  const enabled = input.enabled === 0 ? 0 : 1;
  const id = Number(input.id || 0);
  if (id > 0) {
    await db
      .prepare(
        'UPDATE farm_crops SET name = ?, emoji = ?, emoji_seedling = ?, emoji_growing = ?, emoji_flowering = ?, emoji_fruiting = ?, effect = ?, effect_type = ?, attributes = ?, grow_seedling_minutes = ?, grow_growing_minutes = ?, grow_flowering_minutes = ?, harvest_amount = ?, enabled = ? WHERE id = ? AND guild_id = ?'
      )
      .bind(name, emoji, emoji_seedling, emoji_growing, emoji_flowering, emoji_fruiting, effect, effectType, attributes, growSeedling, growGrowing, growFlowering, harvestAmount, enabled, id, guildId)
      .run();
    return id;
  }
  const res = await db
    .prepare(
      'INSERT INTO farm_crops (guild_id, name, emoji, emoji_seedling, emoji_growing, emoji_flowering, emoji_fruiting, effect, effect_type, attributes, grow_seedling_minutes, grow_growing_minutes, grow_flowering_minutes, harvest_amount, enabled) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .bind(guildId, name, emoji, emoji_seedling, emoji_growing, emoji_flowering, emoji_fruiting, effect, effectType, attributes, growSeedling, growGrowing, growFlowering, harvestAmount, enabled)
    .run();
  return Number((res.meta as { last_row_id?: number }).last_row_id ?? 0);
}

export async function deleteFarmCrop(db: D1Database, guildId: string, id: number): Promise<void> {
  await db.prepare('DELETE FROM farm_crops WHERE guild_id = ? AND id = ?').bind(guildId, id).run();
}


// ---------------- FS农场 · 种植 / 生长 / 采收 ----------------

export type FarmStage = 'seedling' | 'growing' | 'flowering' | 'fruiting';
export const FARM_STAGES: FarmStage[] = ['seedling', 'growing', 'flowering', 'fruiting'];
export const FARM_STAGE_LABEL: Record<FarmStage, string> = { seedling: '幼苗期', growing: '生长期', flowering: '花期', fruiting: '结果期' };

/** 种植默认从幼苗期开始；按配置的分钟数依次推进：幼苗→生长期→花期→结果期。0 表示不推进（停在当前阶段） */
export interface FarmGrowth {
  stage: FarmStage;
  stageIndex: number;
  /** 下一阶段开始时的时间戳（毫秒）；没有下一阶段或未配置时为 null */
  nextAtMs: number | null;
  /** 距离下一阶段还剩多少毫秒 */
  remainMs: number;
  /** 当前阶段是否处于干涸（红土地 / 已浇水 / 结果期 → false） */
  dry: boolean;
  /** 已经结束、且结束前一直未解除干涸的阶段下标（用于每个阶段枯到下一阶段时扣产/枯死） */
  dryBreaches: number[];
}

function parseSqlUtc(s: string): number {
  const t = String(s || '').trim().replace(' ', 'T');
  const ms = Date.parse(t.endsWith('Z') ? t : t + 'Z');
  return Number.isFinite(ms) ? ms : Date.now();
}

/** 读 farm_plots.water_times（JSON 数组，下标=阶段，值=浇水时间戳 ms） */
export function parseFarmWaterTimes(raw: unknown): Array<number | null> {
  let arr: unknown = raw;
  if (typeof raw === 'string') {
    try { arr = JSON.parse(raw || '[]'); } catch { arr = []; }
  }
  if (!Array.isArray(arr)) return [];
  return arr.slice(0, 4).map((v) => (v !== null && v !== undefined && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null));
}

/** 读 farm_plots.weather_sun_events（JSON 数组：每次晴天生效的时间戳 ms，永久生长加速 ×1.5 可累计） */
export function parseFarmSunEvents(raw: unknown): number[] {
  let arr: unknown = raw;
  if (typeof raw === 'string') {
    try { arr = JSON.parse(raw || '[]'); } catch { arr = []; }
  }
  if (!Array.isArray(arr)) return [];
  return arr.map((v) => Number(v)).filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
}

/** 每次晴天事件对应的生长加成百分比快照；旧事件缺省按迁移前 +50% 计算。 */
export function parseFarmSunBonusPcts(raw: unknown): number[] {
  let arr: unknown = raw;
  if (typeof raw === 'string') {
    try { arr = JSON.parse(raw || '[]'); } catch { arr = []; }
  }
  if (!Array.isArray(arr)) return [];
  return arr.map((v) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : 50;
  });
}
/** 已种植作物的土地：旧作物没有快照→迁移前默认土地；新作物→种下时的土地数值快照。 */
export function getFarmPlotLandForCrop<T extends FarmLandDef>(plot: Pick<FarmPlot, 'land_snapshot'> | null | undefined, land: T): T {
  const legacy = getFarmLand(String(land.key || '')) || land;
  return applyPlotLandSnapshot(legacy as T, plot?.land_snapshot || '');
}
/** 统一生成已种作物生长计算的地块与晴天加成快照选项。 */
export function getFarmPlotGrowthArgs(plot: FarmPlot, land: FarmLandDef): { land: FarmLandDef; speed: number; dryRatePct: number; opts: { waterTimes: Array<number | null>; needsWater: boolean; sunnyEvents: number[]; sunnyBonusPcts: number[]; dryGrowthRatePct: number; fertEvents: FarmFertBoostEvent[]; forceFruiting: boolean; floweringResetAt?: number } } {
  const effective = getFarmPlotLandForCrop(plot, land);
  const dryRatePct = parseFarmPlotLandSnapshot(plot.land_snapshot).dryGrowthRatePct ?? 50;
  return {
    land: effective,
    speed: effective.growthSpeedMultiplier,
    dryRatePct,
    opts: {
      waterTimes: parseFarmWaterTimes(plot.water_times),
      needsWater: effective.needsWater,
      sunnyEvents: parseFarmSunEvents(plot.weather_sun_events),
      sunnyBonusPcts: parseFarmSunBonusPcts(plot.weather_sun_bonus_pcts),
      dryGrowthRatePct: dryRatePct,
      fertEvents: parseFarmFertBoostEvents(plot.fert_boost_events),
      forceFruiting: Number(plot.force_fruiting) === 1,
      floweringResetAt: Number(plot.flowering_reset_at) || undefined,
    },
  };
}

/** 已除草次数（bit0 幼苗期 / bit1 生长期 / bit2 花期，最多 3 次） */
export function countFarmWeedUses(mask: unknown): number {
  let m = Math.max(0, Math.trunc(Number(mask) || 0));
  let c = 0;
  while (m > 0) { c += m & 1; m >>>= 1; }
  return Math.min(3, c);
}

/** 实际用于产量计算的除草次数：红土地自动视为三阶段均完成（+30%），其他土地读取手动除草记录 */
export function getFarmEffectiveWeedCount(land: Pick<FarmLandDef, 'autoWeed'> | null | undefined, mask: unknown): number {
  return land?.autoWeed ? 3 : countFarmWeedUses(mask);
}

/**
 * 计算当前生长阶段。
 * - 非红土地：每个阶段开始就干涸（刚种下也算进入幼苗期）；浇水后本阶段解除，下一阶段再次干涸。
 * - 干涸时生长速度降低 50%。
 * - 红土地（needsWater=false）：不会干涸，按正常速度推进。
 * - sunnyEvents：每次晴天切换给在场非结果期植物永久 +50% 生长速度（×1.5，可累计）；按生效时间戳分段计算。
 * - forceFruiting：被大粪雨直接催到结果期。
 */
export interface FarmFertBoostEvent {
  /** 使用肥料的时刻（毫秒时间戳） */
  at: number;
  /** 生长增快的分钟数（按基础生长分钟直接跳过，不受土地/天气/干涸速度影响） */
  minutes: number;
  /** 使用时的肥料商店物品 ID；历史记录可缺省。用于识别金坷垃催熟的金巨大化配方 */
  itemId?: number;
}

/** 解析 farm_plots.fert_boost_events（[{at,minutes}]） */
export function parseFarmFertBoostEvents(raw: unknown): FarmFertBoostEvent[] {
  let arr: unknown = raw;
  if (typeof raw === 'string') {
    try { arr = JSON.parse(raw || '[]'); } catch { arr = []; }
  }
  if (!Array.isArray(arr)) return [];
  const out: FarmFertBoostEvent[] = [];
  for (const e of arr) {
    if (!e || typeof e !== 'object') continue;
    const at = Number((e as { at?: unknown }).at);
    const minutes = Number((e as { minutes?: unknown }).minutes);
    if (Number.isFinite(at) && at > 0 && Number.isFinite(minutes) && minutes > 0) {
      const rawItemId = Number((e as { itemId?: unknown }).itemId);
      const itemId = Number.isInteger(rawItemId) && rawItemId > 0 ? rawItemId : undefined;
      out.push({ at, minutes: Math.min(1000000, minutes), ...(itemId !== undefined ? { itemId } : {}) });
    }
  }
  out.sort((x, y) => x.at - y.at);
  return out;
}

/**
 * 计算当前生长阶段。
 * - 非红土地：每个阶段开始就干涸；浇水后本阶段解除，下一阶段再次干涸；干涸时生长速度降低 50%。
 * - 红土地（needsWater=false）：不会干涸，按正常速度推进。
 * - sunnyEvents：每次晴天切换给在场非结果期植物永久 +50% 生长速度（×1.5，可累计）。
 * - fertEvents：肥料在 at 时刻直接跳过 minutes 分钟基础生长量（可跨阶段）。
 * - forceFruiting：被大粪雨直接催到结果期。
 */
export function getFarmGrowth(
  crop: Pick<FarmCrop, 'grow_seedling_minutes' | 'grow_growing_minutes' | 'grow_flowering_minutes'>,
  plantedAt: string,
  nowMs: number = Date.now(),
  speedMultiplier: number = 1,
  opts?: { waterTimes?: Array<number | null>; needsWater?: boolean; sunnyEvents?: number[]; sunnyBonusPcts?: number[]; sunnyBonusPct?: number; dryGrowthRatePct?: number; fertEvents?: FarmFertBoostEvent[]; forceFruiting?: boolean; floweringResetAt?: number }
): FarmGrowth {
  const factor = Number.isFinite(Number(speedMultiplier)) && Number(speedMultiplier) > 0 ? Number(speedMultiplier) : 1;
  const startMs = parseSqlUtc(plantedAt);
  const mins = [Number(crop.grow_seedling_minutes) || 0, Number(crop.grow_growing_minutes) || 0, Number(crop.grow_flowering_minutes) || 0];
  const needsWater = !!opts?.needsWater;
  const waterTimes = Array.isArray(opts?.waterTimes) ? (opts!.waterTimes as Array<number | null>) : [];
  const sunnyFallbackPct = Number.isFinite(Number(opts?.sunnyBonusPct)) ? Math.max(0, Number(opts?.sunnyBonusPct)) : 50;
  const sunnyInput = Array.isArray(opts?.sunnyEvents) ? (opts!.sunnyEvents as number[]).map(Number) : [];
  const sunnyPairs = sunnyInput.map((at, idx) => {
    const own = Number(opts?.sunnyBonusPcts?.[idx]);
    return { at, pct: Number.isFinite(own) && own >= 0 ? own : sunnyFallbackPct };
  }).filter((e) => Number.isFinite(e.at) && e.at > 0).sort((a, b) => a.at - b.at);
  const sunnyEvents = sunnyPairs.map((e) => e.at);
  const sunnyRates = sunnyPairs.map((e) => 1 + e.pct / 100);
  const dryRate = Number.isFinite(Number(opts?.dryGrowthRatePct)) ? Math.max(0.01, Math.min(1, Number(opts?.dryGrowthRatePct) / 100)) : 0.5;
  const fertEvents = Array.isArray(opts?.fertEvents) ? (opts!.fertEvents as FarmFertBoostEvent[]).map((e) => ({ at: Number(e.at), minutes: Number(e.minutes), ...(e.itemId !== undefined ? { itemId: Number(e.itemId) } : {}) })).filter((e) => Number.isFinite(e.at) && e.at > 0 && Number.isFinite(e.minutes) && e.minutes > 0).sort((x, y) => x.at - y.at) : [];
  const dryBreaches: number[] = [];
  if (opts?.forceFruiting) return { stage: 'fruiting', stageIndex: 3, nextAtMs: null, remainMs: 0, dry: false, dryBreaches };
  let i = 0;
  let t = startMs;
  let done = 0;
  let sunnyMul = 1;
  let si = 0;
  let fi = 0;
  // 被偷菜后从指定时间重新开始花期（之前的生长/肥料时间跳过，晴天永久加成仍保留）
  const resetMs = Number(opts?.floweringResetAt) || 0;
  if (resetMs > startMs) {
    i = 2;
    t = resetMs;
    while (fi < fertEvents.length && fertEvents[fi].at <= t) fi++;
  }
  while (si < sunnyEvents.length && sunnyEvents[si] <= t) { sunnyMul *= sunnyRates[si] ?? 1; si++; }
  for (;;) {
    if (i >= 3) return { stage: 'fruiting', stageIndex: 3, nextAtMs: null, remainMs: 0, dry: false, dryBreaches };
    const m = mins[i];
    if (!(m > 0)) {
      // 未配置 / 0 = 不推进：停在当前阶段
      return { stage: FARM_STAGES[i], stageIndex: i, nextAtMs: null, remainMs: 0, dry: needsWater && waterTimes[i] == null, dryBreaches };
    }
    let work = m * 60000;
    // 在本时刻及之前到达的肥料：按基础生长分钟直接跳过进度（可跨越多个阶段）
    while (fi < fertEvents.length && fertEvents[fi].at <= t) {
      done += fertEvents[fi].minutes * 60000;
      fi++;
    }
    while (done >= work && i < 3) {
      // 施肥/溢出进度跨阶段时，若本阶段仍是干涸状态就记一次“干涸跨阶段”
      const wtRawSkip = waterTimes[i];
      const wtSkip = (wtRawSkip != null && Number.isFinite(Number(wtRawSkip))) ? Number(wtRawSkip) : null;
      const wetSkip = !needsWater || (wtSkip != null && wtSkip <= t);
      if (needsWater && !wetSkip) dryBreaches.push(i);
      done -= work;
      i++;
      if (i >= 3) return { stage: 'fruiting', stageIndex: 3, nextAtMs: null, remainMs: 0, dry: false, dryBreaches };
      const m2 = mins[i];
      if (!(m2 > 0)) {
        return { stage: FARM_STAGES[i], stageIndex: i, nextAtMs: null, remainMs: 0, dry: needsWater && waterTimes[i] == null, dryBreaches };
      }
      work = m2 * 60000;
    }
    if (i >= 3) return { stage: 'fruiting', stageIndex: 3, nextAtMs: null, remainMs: 0, dry: false, dryBreaches };
    const wtRaw = waterTimes[i];
    const wt = (wtRaw != null && Number.isFinite(Number(wtRaw))) ? Number(wtRaw) : null;
    const wet = !needsWater || (wt != null && wt <= t);
    const rate = factor * (wet ? 1 : dryRate) * sunnyMul;
    const tFull = t + (work - done) / rate;
    const nextSunny = si < sunnyEvents.length ? sunnyEvents[si] : Infinity;
    const nextFert = fi < fertEvents.length ? fertEvents[fi].at : Infinity;
    const nextWater = (!wet && wt != null && wt > t) ? wt : Infinity;
    const nextEvent = Math.min(nextSunny, nextFert, nextWater);
    if (tFull <= nextEvent) {
      if (nowMs >= tFull) {
        // 自然生长到下一阶段：本阶段没有浇水（仍干涸）→ 记一次干涸跨阶段
        if (needsWater && !wet) dryBreaches.push(i);
        t = tFull;
        i++;
        done = 0;
        continue;
      }
      return { stage: FARM_STAGES[i], stageIndex: i, nextAtMs: tFull, remainMs: tFull - nowMs, dry: needsWater && waterTimes[i] == null, dryBreaches };
    }
    // 到下一个事件时间：按当前速度累计自然生长量，随后循环顶部处理事件（晴天/施肥/浇水在下一轮重新算速率）
    done += (nextEvent - t) * rate;
    t = nextEvent;
    while (si < sunnyEvents.length && sunnyEvents[si] <= t) { sunnyMul *= sunnyRates[si] ?? 1; si++; }
  }
}

/** 已种作物统一走土地/晴天事件快照，避免后台调数值影响已种植进度。 */
export function getFarmGrowthForPlot(crop: FarmCrop, plot: FarmPlot, nowMs: number, land: FarmLandDef): FarmGrowth {
  const a = getFarmPlotGrowthArgs(plot, land);
  return getFarmGrowth(crop, plot.planted_at, nowMs, a.speed, a.opts);
}

export function getFarmStageEmoji(crop: FarmCrop, stage: FarmStage): string {
  switch (stage) {
    case 'seedling': return crop.emoji_seedling || '';
    case 'growing': return crop.emoji_growing || '';
    case 'flowering': return crop.emoji_flowering || '';
    case 'fruiting': return crop.emoji_fruiting || '';
  }
}

export interface FarmHarvestContext {
  /** 已除草次数（每次 +10%，相加，最多 3 次） */
  weedCount?: number;
  /** 本次是否享受翻地沤肥加成 */
  compost?: boolean;
  /** 翻地沤肥的产量加成百分比：普通 100（×2），金锄头翻地 200（×3）；不填时兼容旧调用按 100 处理 */
  compostBonusPct?: number;
  /** 天气对收成的累计倍率：暴雨 ×0.5（每株最多一次）、大粪雨 ×11；默认 1 */
  weatherMultiplier?: number;
  /** 肥料累计产量提升百分比（多次使用加法叠加，例如 10 表示 +10%） */
  fertilizerPct?: number;
  /** 单次除草最终产量加成百分比；未传=旧规则10% */
  weedBonusPct?: number;
}

/** 天气/干涸共用的最终产量倍率：0 是合法倍率（100%减产），只有缺省/非法值才回退 1。 */
export function normalizeFarmWeatherHarvestMultiplier(raw: unknown): number {
  if (raw === null || raw === undefined || raw === '') return 1;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 1;
}

/** 是否有生效中的翻地沤肥状态；与加成百分比是否为 0 无关。 */
export function hasFarmCompostBuff(buff: Pick<FarmPlotBuff, 'compost'> | null | undefined): boolean {
  return !!buff && Number(buff.compost) === 1;
}

/**
 * 结果期采收数量 = 基础数量 × 土地倍率 × 除草倍率(1 + 0.1×除草次数) × 翻地沤肥倍率(1 + 加成%/100) × 天气倍率
 * 最终理论值统一向下取整；不足 1 时保底按 1 计。
 */
export function getFarmHarvestAmount(crop: FarmCrop, land?: Pick<FarmLandDef, 'harvestMultiplier'> | null, ctx?: FarmHarvestContext): number {
  const base = Math.max(0, Math.trunc(Number(crop.harvest_amount) || 0));
  if (base <= 0) return 0;
  const mul = Number(land?.harvestMultiplier);
  const factor = Number.isFinite(mul) && mul > 0 ? mul : 1;
  const weed = Math.max(0, Math.min(3, Math.trunc(Number(ctx?.weedCount) || 0)));
  const fertPct = Math.max(0, Number(ctx?.fertilizerPct) || 0);
  const weedPctRaw = Number(ctx?.weedBonusPct);
  const weedPct = Number.isFinite(weedPctRaw) && weedPctRaw >= 0 ? Math.min(100000, weedPctRaw) : 10;
  const bonusMul = 1 + (weedPct / 100) * weed + fertPct / 100;
  let compostPct = 100;
  if (ctx?.compostBonusPct !== undefined && ctx?.compostBonusPct !== null) {
    const raw = Number(ctx.compostBonusPct);
    compostPct = Number.isFinite(raw) && raw >= 0 ? Math.min(1000000, raw) : 100;
  }
  const compostMul = ctx?.compost === true ? 1 + compostPct / 100 : 1;
  const weatherMul = normalizeFarmWeatherHarvestMultiplier(ctx?.weatherMultiplier);
  return Math.max(1, Math.floor(base * factor * bonusMul * compostMul * weatherMul));
}

export function formatFarmRemain(ms: number): string {
  const mins = Math.max(1, Math.ceil(ms / 60000));
  if (mins < 60) return `${mins} 分钟`;
  const h = Math.floor(mins / 60), m = mins % 60;
  return m ? `${h} 小时 ${m} 分钟` : `${h} 小时`;
}

export interface FarmPlot {
  id: number;
  guild_id: string;
  user_id: string;
  slot: number;
  crop_id: number;
  planted_at: string;
  updated_at: string;
  /** 除草记录：bit0 幼苗期 / bit1 生长期 / bit2 花期（每阶段最多一次，结果期不可用） */
  weed_mask: number;
  /** 浇水记录 JSON 数组：下标 = 阶段 0..2，值 = 浇水时间戳（毫秒），未浇为 null */
  water_times: string;
  /** 晴天累计：每次晴天切换给在场非结果期植物永久 +50% 生长速度，JSON 数组为生效时间戳（ms） */
  weather_sun_events: string;
  /** 天气对收成的倍率：暴雨 ×0.5（每株最多一次）、大粪雨 ×11；默认 1 */
  weather_harvest_mult: number;
  /** 暴雨减收是否已对该植物生效过（每株最多减一次 50%） */
  weather_storm_hit: number;
  /** 是否被暴雨摧毁：1=被摧毁（等玩家点击地块清理） */
  weather_destroyed: number;
  /** 大粪雨：直接成长到结果期 */
  force_fruiting: number;
  /** 肥料使用记录：bit0 幼苗期 / bit1 生长期 / bit2 花期（结果期不可用；每阶段仅可使用一次任意肥料） */
  fert_mask: number;
  /** 肥料累计产量提升百分比（可叠加，加法） */
  fert_yield_pct: number;
  /** 肥料生长加速事件 JSON：[{at: 时间戳ms, minutes: 分钟}] */
  fert_boost_events: string;
  /** 已处理的“干涸跨阶段”记录 bit0 幼苗 / bit1 生长 / bit2 花期（每次触发最终产量 ×0.8） */
  dry_mask: number;
  /** 是否因持续干涸枯死：1=枯死（等玩家点击地块清理，类似暴雨摧毁） */
  dry_withered: number;
  /** 巨大化作物组 ID（0=普通作物；>0 表示与另外三格合并为同一株巨大化作物，对应 farm_giants.id） */
  giant_id: number;
  /** 被偷菜后重新从花期开始生长的时间戳（ms）；0=正常按 planted_at 计算 */
  flowering_reset_at: number;
  /** 被偷光时记录偷菜访客的 Discord ID；空字符串=未被偷光 */
  stolen_by: string;
  /** 种下时所在地块的数值快照JSON；空=迁移前旧作物，按旧默认土地值计算 */
  land_snapshot?: string;
  /** 每次晴天生效时的生长加成百分比快照JSON数组；旧事件空数组按旧默认+50% */
  weather_sun_bonus_pcts?: string;
  /** 1=该地块已埋设土豆地雷（消耗品，埋雷时已从背包扣除） */
  potato_mine?: number;
  /** 地块状态版本：每次修改递增，所有基于旧快照的写入必须绑定 id + state_version。 */
  state_version?: number;
  /** 最近一次已应用的天气事件 ID（事件级幂等标记，不按每块地建状态表）。 */
  last_weather_event_id?: number;
}

export interface FarmPlotBuff {
  guild_id: string;
  user_id: string;
  slot: number;
  compost: number;
  /** 翻地沤肥的产量加成百分比：100=普通 ×2；200=金锄头生效时 ×3 */
  compost_bonus_pct: number;
  /** 本次沤肥是否由金锄头生成；空/0兼容按 compost_bonus_pct>=200 判断旧快照 */
  is_golden?: number;
  updated_at: string;
}

/** 读取生效中的翻地沤肥加成百分比；没有生效或数据缺失时兼容旧规则 */
export function getFarmCompostBonusPct(buff: Pick<FarmPlotBuff, 'compost' | 'compost_bonus_pct'> | null | undefined): number {
  if (!hasFarmCompostBuff(buff)) return 0;
  const raw = buff!.compost_bonus_pct;
  if (raw === null || raw === undefined) return 100;
  const pct = Number(raw);
  return Number.isFinite(pct) && pct >= 0 ? Math.min(1000000, Math.trunc(pct)) : 100;
}

export function getFarmCompostMultiplierText(compostBonusPct: number): string {
  const pct = Math.max(0, Math.min(1000000, Math.trunc(Number(compostBonusPct) || 0)));
  const mult = Math.round((1 + pct / 100) * 100) / 100;
  return `×${mult}（+${pct}%）`;
}
/** 沤肥快照是否由金锄头生成；优先读取保存时的 is_golden，缺省兼容旧 +200%。 */
export function isGoldenFarmCompost(buff: Pick<FarmPlotBuff, 'compost' | 'compost_bonus_pct' | 'is_golden'> | null | undefined): boolean {
  if (!buff || Number(buff.compost) !== 1) return false;
  if (buff.is_golden !== undefined && buff.is_golden !== null) return Number(buff.is_golden) === 1;
  return getFarmCompostBonusPct(buff) === 200;
}

export const FARM_SLOT_COUNT = 12;

/** 土地图上的 12 个兴趣点（1024×720 像素坐标；4 列 × 3 行，与地图窝型槽中心一致；slot 顺序为行优先 0..11） */
export interface FarmSlotPoint {
  slot: number;
  x: number;
  y: number;
}
export const FARM_SLOT_POINTS: FarmSlotPoint[] = [
  { slot: 0, x: 176, y: 184 },
  { slot: 1, x: 400, y: 184 },
  { slot: 2, x: 624, y: 184 },
  { slot: 3, x: 848, y: 184 },
  { slot: 4, x: 176, y: 368 },
  { slot: 5, x: 400, y: 368 },
  { slot: 6, x: 624, y: 368 },
  { slot: 7, x: 848, y: 368 },
  { slot: 8, x: 176, y: 552 },
  { slot: 9, x: 400, y: 552 },
  { slot: 10, x: 624, y: 552 },
  { slot: 11, x: 848, y: 552 },
];

export async function listFarmPlots(db: D1Database, guildId: string, userId: string): Promise<FarmPlot[]> {
  const r = await db.prepare('SELECT id, guild_id, user_id, slot, crop_id, planted_at, updated_at, weed_mask, water_times, weather_sun_events, weather_harvest_mult, weather_storm_hit, weather_destroyed, force_fruiting, fert_mask, fert_yield_pct, fert_boost_events, dry_mask, dry_withered, giant_id, flowering_reset_at, stolen_by, land_snapshot, weather_sun_bonus_pcts, potato_mine, COALESCE(state_version, 0) AS state_version FROM farm_plots WHERE guild_id = ? AND user_id = ? ORDER BY slot ASC').bind(guildId, userId).all<FarmPlot>();
  return r.results ?? [];
}

export async function getFarmPlot(db: D1Database, guildId: string, userId: string, slot: number): Promise<FarmPlot | null> {
  return db.prepare('SELECT id, guild_id, user_id, slot, crop_id, planted_at, updated_at, weed_mask, water_times, weather_sun_events, weather_harvest_mult, weather_storm_hit, weather_destroyed, force_fruiting, fert_mask, fert_yield_pct, fert_boost_events, dry_mask, dry_withered, giant_id, flowering_reset_at, stolen_by, land_snapshot, weather_sun_bonus_pcts, potato_mine, COALESCE(state_version, 0) AS state_version FROM farm_plots WHERE guild_id = ? AND user_id = ? AND slot = ?').bind(guildId, userId, slot).first<FarmPlot>();
}

/** 播种：占住一块空地（有主了返回 false） */
export async function plantFarmCrop(db: D1Database, guildId: string, userId: string, slot: number, cropId: number, landSnapshot: string = ''): Promise<boolean> {
  const res = await db
    .prepare("INSERT INTO farm_plots (guild_id, user_id, slot, crop_id, planted_at, updated_at, land_snapshot) VALUES (?, ?, ?, ?, datetime('now'), datetime('now'), ?) ON CONFLICT(guild_id, user_id, slot) DO NOTHING")
    .bind(guildId, userId, slot, cropId, landSnapshot)
    .run();
  return Number((res.meta as { changes?: number })?.changes ?? 0) > 0;
}

export async function deleteFarmPlot(db: D1Database, guildId: string, userId: string, slot: number): Promise<void> {
  await db.prepare('DELETE FROM farm_plots WHERE guild_id = ? AND user_id = ? AND slot = ?').bind(guildId, userId, slot).run();
}

export async function addFarmInventory(db: D1Database, guildId: string, userId: string, cropId: number, delta: number): Promise<number> {
  const d = Math.trunc(Number(delta) || 0);
  const row = await db
    .prepare("INSERT INTO farm_inventory (guild_id, user_id, crop_id, quantity, updated_at) VALUES (?, ?, ?, MAX(0, ?), datetime('now')) ON CONFLICT(guild_id, user_id, crop_id) DO UPDATE SET quantity = MAX(0, quantity + ?), updated_at = datetime('now') RETURNING quantity")
    .bind(guildId, userId, cropId, d, d)
    .first<{ quantity: number }>();
  return Number(row?.quantity ?? 0);
}

export async function listFarmInventory(db: D1Database, guildId: string, userId: string): Promise<Array<{ crop_id: number; quantity: number }>> {
  const r = await db.prepare('SELECT crop_id, quantity FROM farm_inventory WHERE guild_id = ? AND user_id = ? AND quantity > 0 ORDER BY crop_id ASC').bind(guildId, userId).all<{ crop_id: number; quantity: number }>();
  return r.results ?? [];
}

/** 某块地的 buff（目前只有翻地沤肥 compost=1） */
export async function getFarmPlotBuff(db: D1Database, guildId: string, userId: string, slot: number): Promise<FarmPlotBuff | null> {
  return db.prepare('SELECT guild_id, user_id, slot, compost, compost_bonus_pct, is_golden, updated_at FROM farm_plot_buffs WHERE guild_id = ? AND user_id = ? AND slot = ?').bind(guildId, userId, slot).first<FarmPlotBuff>();
}

export async function listFarmPlotBuffs(db: D1Database, guildId: string, userId: string): Promise<FarmPlotBuff[]> {
  const r = await db.prepare('SELECT guild_id, user_id, slot, compost, compost_bonus_pct, is_golden, updated_at FROM farm_plot_buffs WHERE guild_id = ? AND user_id = ? AND compost = 1').bind(guildId, userId).all<FarmPlotBuff>();
  return r.results ?? [];
}

export interface FarmActionResult {
  ok: boolean;
  message: string;
}

/**
 * 采收：只有结果期可收。
 * 数量 = 基础 × 土地倍率 × 除草倍率 × 翻地沤肥倍率；采收成功后清空地块并消耗翻地沤肥 buff。
 */
export async function harvestFarmPlot(env: Env, guildId: string, userId: string, slot: number, opts?: { skipProcess?: boolean; owner?: FarmPlayer | null; crops?: FarmCrop[] }): Promise<{ ok: boolean; amount: number; crop: FarmCrop | null; error?: string; giant?: boolean; clearedSlots?: number[]; gold?: boolean; goldStatue?: { key: string; name: string; quantity: number } | null; gigantamax?: boolean; gigantamaxStatue?: { key: string; name: string; quantity: number } | null }> {
  const owner = opts?.owner !== undefined ? opts.owner : await getFarmPlayer(env.DB, guildId, userId);
  if (owner?.offline_mode === 1 && Number(owner.offline_started_at) > 0) return { ok: false, amount: 0, crop: null, error: FARM_OFFLINE_BLOCK_MESSAGE };
  const land = getFarmLand(owner?.land || '') || FARM_LANDS[0];
  const now = Date.now();
  // 采收前先处理巨大化判定：可能本次刚达到概率并立即合并
  if (!opts?.skipProcess) await processFarmGiantCandidates(env, guildId, userId, land, now).catch(() => null);
  const plot = await getFarmPlot(env.DB, guildId, userId, slot);
  if (!plot) return { ok: false, amount: 0, crop: null, error: '这块地没有作物' };
  const crop = opts?.crops !== undefined
    ? opts.crops.find((c) => Number(c.id) === Number(plot.crop_id)) || null
    : await getFarmCrop(env.DB, guildId, plot.crop_id);
  if (!crop) return { ok: false, amount: 0, crop: null, error: '这个作物的配置已被删除' };
  if (Number(plot.giant_id) > 0) return await harvestFarmGiantPlot(env, guildId, userId, slot, land, plot, crop);
  if (Number(plot.weather_destroyed) === 1) return { ok: false, amount: 0, crop: null, error: '植物已被暴雨摧毁，请点击地块清理后重新种植' };
  if (Number(plot.dry_withered) === 1) return { ok: false, amount: 0, crop, error: '植物因干涸枯死，请点击地块清理后重新种植' };
  const growth = getFarmGrowthForPlot(crop, plot, now, land);
  if (growth.stage !== 'fruiting') return { ok: false, amount: 0, crop, error: `还没到结果期（当前${FARM_STAGE_LABEL[growth.stage]}）` };
  const buff = await getFarmPlotBuff(env.DB, guildId, userId, slot);
  const hasCompost = hasFarmCompostBuff(buff);
  const compostPct = getFarmCompostBonusPct(buff);
  const plotLand = getFarmPlotLandForCrop(plot, land);
  const weatherMult = normalizeFarmWeatherHarvestMultiplier(plot.weather_harvest_mult);
  const amount = getFarmHarvestAmount(crop, plotLand, {
    weedCount: getFarmEffectiveWeedCount(plotLand, plot.weed_mask),
    weedBonusPct: parseFarmPlotLandSnapshot(plot.land_snapshot).weedBonusPct ?? 10,
    compost: hasCompost,
    compostBonusPct: hasCompost ? compostPct : undefined,
    weatherMultiplier: weatherMult,
    fertilizerPct: Number(plot.fert_yield_pct) || 0,
  });
  const version = Math.max(0, Math.trunc(Number(plot.state_version) || 0));
  const versionCase = "COALESCE(state_version, 0) = ?";
  const stmts: D1PreparedStatement[] = [
    env.DB
      .prepare(`DELETE FROM farm_plots WHERE id = ? AND guild_id = ? AND user_id = ? AND slot = ? AND crop_id = ? AND COALESCE(giant_id, 0) = 0 AND weather_destroyed = 0 AND dry_withered = 0 AND TRIM(COALESCE(stolen_by, '')) = '' AND ${versionCase} RETURNING id`)
      .bind(plot.id, guildId, userId, slot, crop.id, version),
    env.DB
      .prepare("INSERT INTO farm_inventory (guild_id, user_id, crop_id, quantity, updated_at) SELECT ?, ?, ?, ?, datetime('now') WHERE changes() = 1 ON CONFLICT(guild_id, user_id, crop_id) DO UPDATE SET quantity = MAX(0, farm_inventory.quantity + excluded.quantity), updated_at = datetime('now')")
      .bind(guildId, userId, crop.id, amount),
  ];
  if (hasCompost) {
    stmts.push(env.DB.prepare('DELETE FROM farm_plot_buffs WHERE guild_id = ? AND user_id = ? AND slot = ? AND changes() = 1').bind(guildId, userId, slot));
  }
  let results: D1Result[];
  try {
    results = await env.DB.batch(stmts);
  } catch (e) {
    console.error('[farm] harvest batch error', e);
    return { ok: false, amount: 0, crop, error: '采收结算失败，请稍后重试' };
  }
  if (farmD1Changes(results[0]) < 1) return { ok: false, amount: 0, crop, error: '这块地已经被采收过了' };
  return { ok: true, amount, crop };
}

/** 浇水：解除本阶段干涸；每阶段一次，结果期不可用，红土地不需要浇水 */
export async function waterFarmPlot(env: Env, guildId: string, userId: string, slot: number): Promise<FarmActionResult> {
  const [offline, plot] = await Promise.all([
    isFarmerOffline(env.DB, guildId, userId),
    getFarmPlot(env.DB, guildId, userId, slot),
  ]);
  if (offline) return { ok: false, message: FARM_OFFLINE_BLOCK_MESSAGE };
  if (!plot) return { ok: false, message: '这块地没有作物' };
  if (Number(plot.giant_id) > 0) return { ok: false, message: '巨大化作物已合并为同一株并进入结果期，只能采收' };
  if (Number(plot.weather_destroyed) === 1) return { ok: false, message: '植物已被暴雨摧毁，请点击地块清理后重新种植' };
  const [crop, owner] = await Promise.all([
    getFarmCrop(env.DB, guildId, plot.crop_id),
    getFarmPlayer(env.DB, guildId, userId),
  ]);
  if (!crop) return { ok: false, message: '这个作物的配置已被删除' };
  const land = getFarmLand(owner?.land || '') || FARM_LANDS[0];
  await processFarmDroughtForPlot(env, plot, getFarmPlotLandForCrop(plot, land), crop, Date.now()).catch(() => null);
  if (Number(plot.dry_withered) === 1) return { ok: false, message: '植物因干涸枯死，请点击地块清理后重新种植' };
  const plotLand = getFarmPlotLandForCrop(plot, land);
  if (!plotLand.needsWater) return { ok: false, message: '红土地不需要浇水' };
  const parsed = parseFarmWaterTimes(plot.water_times);
  const waterTimes: Array<number | null> = [parsed[0] ?? null, parsed[1] ?? null, parsed[2] ?? null, parsed[3] ?? null];
  const g = getFarmGrowthForPlot(crop, { ...plot, water_times: JSON.stringify(waterTimes) }, Date.now(), land);
  if (g.stageIndex >= 3) return { ok: false, message: '结果期不能再浇水了' };
  if (waterTimes[g.stageIndex] != null) return { ok: false, message: '这个阶段已经浇过水了' };
  waterTimes[g.stageIndex] = Date.now();
  const upd = await env.DB
    .prepare("UPDATE farm_plots SET water_times = ?, state_version = COALESCE(state_version, 0) + 1, updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND user_id = ? AND COALESCE(state_version, 0) = ?")
    .bind(JSON.stringify(waterTimes), plot.id, guildId, userId, Math.max(0, Math.trunc(Number(plot.state_version) || 0)))
    .run();
  if (farmD1Changes(upd) < 1) return { ok: false, message: '这块地的状态已经变化，请刷新后重试' };
  return { ok: true, message: '已浇水，干涸状态解除' };
}

/** 除草：每阶段一次，结果期不可用；每次最终产量 +10%（相加，最多 3 次 +30%） */
export async function weedFarmPlot(env: Env, guildId: string, userId: string, slot: number): Promise<FarmActionResult> {
  const [offline, plot] = await Promise.all([
    isFarmerOffline(env.DB, guildId, userId),
    getFarmPlot(env.DB, guildId, userId, slot),
  ]);
  if (offline) return { ok: false, message: FARM_OFFLINE_BLOCK_MESSAGE };
  if (!plot) return { ok: false, message: '这块地没有作物' };
  if (Number(plot.giant_id) > 0) return { ok: false, message: '巨大化作物已合并为同一株并进入结果期，只能采收' };
  if (Number(plot.weather_destroyed) === 1) return { ok: false, message: '植物已被暴雨摧毁，请点击地块清理后重新种植' };
  const [crop, owner] = await Promise.all([
    getFarmCrop(env.DB, guildId, plot.crop_id),
    getFarmPlayer(env.DB, guildId, userId),
  ]);
  if (!crop) return { ok: false, message: '这个作物的配置已被删除' };
  const land = getFarmLand(owner?.land || '') || FARM_LANDS[0];
  const plotLand = getFarmPlotLandForCrop(plot, land);
  const weedBonusPct = parseFarmPlotLandSnapshot(plot.land_snapshot).weedBonusPct ?? 10;
  if (plotLand.autoWeed) return { ok: false, message: `红土地无需除草：作物已自动获得每阶段除草加成（共 +${weedBonusPct * 3}%）` };
  await processFarmDroughtForPlot(env, plot, plotLand, crop, Date.now()).catch(() => null);
  if (Number(plot.dry_withered) === 1) return { ok: false, message: '植物因干涸枯死，请点击地块清理后重新种植' };
  const g = getFarmGrowthForPlot(crop, plot, Date.now(), land);
  if (g.stageIndex >= 3) return { ok: false, message: '结果期不能再除草了' };
  const mask = Math.max(0, Math.trunc(Number(plot.weed_mask) || 0));
  const bit = 1 << g.stageIndex;
  if (mask & bit) return { ok: false, message: '这个阶段已经除过草了' };
  const upd = await env.DB
    .prepare("UPDATE farm_plots SET weed_mask = weed_mask | ?, state_version = COALESCE(state_version, 0) + 1, updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND user_id = ? AND COALESCE(state_version, 0) = ?")
    .bind(bit, plot.id, guildId, userId, Math.max(0, Math.trunc(Number(plot.state_version) || 0)))
    .run();
  if (farmD1Changes(upd) < 1) return { ok: false, message: '这块地的状态已经变化，请刷新后重试' };
  return { ok: true, message: `已除草，最终产量 +${weedBonusPct}%` };
}

/** 铲除植物：清空地块；翻地沤肥的 buff 不消失（按规则保留到下一棵作物被采收） */
export async function uprootFarmPlot(env: Env, guildId: string, userId: string, slot: number): Promise<FarmActionResult> {
  const [offline, plot] = await Promise.all([
    isFarmerOffline(env.DB, guildId, userId),
    getFarmPlot(env.DB, guildId, userId, slot),
  ]);
  if (offline) return { ok: false, message: FARM_OFFLINE_BLOCK_MESSAGE };
  if (!plot) return { ok: false, message: '这块地没有作物' };
  if (Number(plot.giant_id) > 0) return { ok: false, message: '巨大化作物已合并为同一株并进入结果期，只能采收' };
  const del = await env.DB
    .prepare('DELETE FROM farm_plots WHERE id = ? AND guild_id = ? AND user_id = ? AND COALESCE(state_version, 0) = ? RETURNING id')
    .bind(plot.id, guildId, userId, Math.max(0, Math.trunc(Number(plot.state_version) || 0)))
    .first<{ id: number }>();
  if (!del) return { ok: false, message: '这块地的状态已经变化，请刷新后重试' };
  return { ok: true, message: '已铲除植物，土地已恢复' };
}

/** 翻地沤肥：清掉当前作物，按施放时是否持有金锄头记录下一棵作物的产量倍率（×2 或 ×3）；生效中不能再次使用，直到下一棵作物被采收 */
export async function compostFarmPlot(env: Env, guildId: string, userId: string, slot: number): Promise<FarmActionResult> {
  const [offline, plot] = await Promise.all([
    isFarmerOffline(env.DB, guildId, userId),
    getFarmPlot(env.DB, guildId, userId, slot),
  ]);
  if (offline) return { ok: false, message: FARM_OFFLINE_BLOCK_MESSAGE };
  if (!plot) return { ok: false, message: '这块地没有作物' };
  if (Number(plot.giant_id) > 0) return { ok: false, message: '巨大化作物已合并为同一株并进入结果期，只能采收' };
  if (Number(plot.weather_destroyed) === 1) return { ok: false, message: '植物已被暴雨摧毁，请点击地块清理后重新种植' };
  const [crop, owner] = await Promise.all([
    getFarmCrop(env.DB, guildId, plot.crop_id),
    getFarmPlayer(env.DB, guildId, userId),
  ]);
  if (!crop) return { ok: false, message: '这个作物的配置已被删除' };
  const land = getFarmLand(owner?.land || '') || FARM_LANDS[0];
  await processFarmDroughtForPlot(env, plot, getFarmPlotLandForCrop(plot, land), crop, Date.now()).catch(() => null);
  if (Number(plot.dry_withered) === 1) return { ok: false, message: '植物因干涸枯死，请点击地块清理后重新种植' };
  const growth = getFarmGrowthForPlot(crop, plot, Date.now(), land);
  if (growth.stage !== 'flowering' && growth.stage !== 'fruiting') {
    return { ok: false, message: '翻地沤肥仅可在花期或结果期使用' };
  }
  const buff = await getFarmPlotBuff(env.DB, guildId, userId, slot);
  if (hasFarmCompostBuff(buff)) return { ok: false, message: '翻地沤肥生效中，必须采收下一棵作物后才能再次使用' };
  const [hasGoldenHoe, hasDiamondHoe, cfg] = await Promise.all([
    hasFarmToolKind(env, guildId, userId, 'GOLDEN_HOE'),
    hasFarmToolKind(env, guildId, userId, 'DIAMOND_HOE'),
    getFarmGameConfig(env.DB, guildId),
  ]);
  const hasGoldCompostTool = hasGoldenHoe || hasDiamondHoe;
  const compostBonusPct = hasGoldCompostTool ? cfg.goldCompostBonusPct : cfg.normalCompostBonusPct;
  const results = await env.DB.batch([
    env.DB
      .prepare('DELETE FROM farm_plots WHERE id = ? AND guild_id = ? AND user_id = ? AND COALESCE(state_version, 0) = ? RETURNING id')
      .bind(plot.id, guildId, userId, Math.max(0, Math.trunc(Number(plot.state_version) || 0))),
    env.DB
      .prepare("INSERT INTO farm_plot_buffs (guild_id, user_id, slot, compost, compost_bonus_pct, is_golden, updated_at) SELECT ?, ?, ?, 1, ?, ?, datetime('now') WHERE changes() = 1 ON CONFLICT(guild_id, user_id, slot) DO UPDATE SET compost = 1, compost_bonus_pct = excluded.compost_bonus_pct, is_golden = excluded.is_golden, updated_at = datetime('now')")
      .bind(guildId, userId, slot, compostBonusPct, hasGoldCompostTool ? 1 : 0),
  ]);
  if (farmD1Changes(results[0]) < 1) return { ok: false, message: '这块地的状态已经变化，请刷新后重试' };
  const hoeNote = hasDiamondHoe ? '（钻石锄头生效）' : hasGoldenHoe ? '（金锄头生效）' : '';
  return { ok: true, message: `已翻地沤肥：下一棵作物的产量${getFarmCompostMultiplierText(compostBonusPct)}${hoeNote}` };
}

// ---------------- FS农场 · 种子库存与播种消耗 ----------------

/** 给用户增加/扣除种子（cropId = 对应作物，可长成的作物）返回改后数量 */
export async function addFarmSeeds(db: D1Database, guildId: string, userId: string, cropId: number, delta: number): Promise<number> {
  const d = Math.trunc(Number(delta) || 0);
  const row = await db
    .prepare("INSERT INTO farm_seeds (guild_id, user_id, crop_id, quantity, updated_at) VALUES (?, ?, ?, MAX(0, ?), datetime('now')) ON CONFLICT(guild_id, user_id, crop_id) DO UPDATE SET quantity = MAX(0, quantity + ?), updated_at = datetime('now') RETURNING quantity")
    .bind(guildId, userId, cropId, d, d)
    .first<{ quantity: number }>();
  return Number(row?.quantity ?? 0);
}

export async function listFarmSeeds(db: D1Database, guildId: string, userId: string): Promise<Array<{ crop_id: number; quantity: number }>> {
  const r = await db.prepare('SELECT crop_id, quantity FROM farm_seeds WHERE guild_id = ? AND user_id = ? ORDER BY crop_id ASC').bind(guildId, userId).all<{ crop_id: number; quantity: number }>();
  return r.results ?? [];
}

/** 原子扣 1 粒种子；没有种子返回 false */
export async function consumeFarmSeed(db: D1Database, guildId: string, userId: string, cropId: number): Promise<boolean> {
  const r = await db
    .prepare("UPDATE farm_seeds SET quantity = quantity - 1, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND crop_id = ? AND quantity > 0")
    .bind(guildId, userId, cropId)
    .run();
  return (((r.meta as { changes?: number })?.changes ?? 0) > 0);
}

/**
 * 播种（需要种子）：先原子扣 1 粒对应种子，再占空地；若地块已被占用则退还种子。
 * 旧调用方仍可使用 plantFarmCrop；当前指令入口应使用本函数。
 */
export async function plantFarmCropWithSeed(env: Env, guildId: string, userId: string, slot: number, cropId: number): Promise<{ ok: boolean; error?: string }> {
  if (await isFarmerOffline(env.DB, guildId, userId)) return { ok: false, error: FARM_OFFLINE_BLOCK_MESSAGE };
  const [owner, cfg] = await Promise.all([getFarmPlayer(env.DB, guildId, userId).catch(() => null), getFarmGameConfig(env.DB, guildId)]);
  const land = applyFarmLandTuning(getFarmLand(owner?.land || '') || FARM_LANDS[0], cfg);
  const landSnapshot = makeFarmPlotLandSnapshot(land, cfg.weedBonusPct, cfg.dryGrowthRatePct);
  let results: D1Result[];
  try {
    results = await env.DB.batch([
      env.DB
        .prepare("INSERT INTO farm_plots (guild_id, user_id, slot, crop_id, planted_at, updated_at, land_snapshot) SELECT ?, ?, ?, ?, datetime('now'), datetime('now'), ? FROM farm_seeds WHERE guild_id = ? AND user_id = ? AND crop_id = ? AND quantity > 0 ON CONFLICT(guild_id, user_id, slot) DO NOTHING")
        .bind(guildId, userId, slot, cropId, landSnapshot, guildId, userId, cropId),
      env.DB
        .prepare("UPDATE farm_seeds SET quantity = quantity - 1, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND crop_id = ? AND quantity > 0 AND changes() = 1")
        .bind(guildId, userId, cropId),
    ]);
  } catch (e) {
    console.error('[farm] single plant atomic error', e);
    return { ok: false, error: '播种失败，请稍后重试' };
  }
  if (farmD1Changes(results[0]) < 1) {
    const occupied = await getFarmPlot(env.DB, guildId, userId, slot);
    if (occupied) return { ok: false, error: '这块地已经有作物了' };
    return { ok: false, error: '种子不足，请先到 /供销社 购买对应种子' };
  }
  if (farmD1Changes(results[1]) < 1) {
    console.error('[farm] single plant seed deduction missing after claim', { guildId, userId, slot, cropId });
    return { ok: false, error: '这块地已经有作物了' };
  }
  await onFarmCropPlanted(env, guildId, userId, cropId).catch(() => '');
  return { ok: true };
}

// ---------------- FS农场 · 天气系统 ----------------

export type FarmWeatherKey = 'sunny' | 'cloudy' | 'light_rain' | 'storm' | 'manure_rain';

export interface FarmWeatherDef {
  key: FarmWeatherKey;
  name: string;
  effectText: string;
}

export const FARM_WEATHERS: FarmWeatherDef[] = [
  { key: 'sunny', name: '晴天', effectText: '植物生长速度加50%' },
  { key: 'cloudy', name: '多云', effectText: '无效果' },
  { key: 'light_rain', name: '小雨', effectText: '植物无需浇水' },
  { key: 'storm', name: '暴雨', effectText: '植物收成减少50%' },
  { key: 'manure_rain', name: '大粪雨', effectText: '所有植物直接成长到结果期，同时收成提高1000%' },
];

export const FARM_WEATHER_DEFAULT_ROTATION_MINUTES = 60;
/** 收音机下一次天气预报出错的概率（0.1 = 10%）；出错时必定报成另一种天气。 */
export const FARM_RADIO_FORECAST_ERROR_RATE = 0.1;
export const FARM_WEATHER_DEFAULT_WEIGHTS: Record<FarmWeatherKey, number> = {
  sunny: 20,
  cloudy: 20,
  light_rain: 20,
  storm: 20,
  manure_rain: 20,
};

export function getFarmWeatherDef(key: unknown, tuning?: FarmGameConfig | null): FarmWeatherDef {
  const k = String(key ?? '').trim();
  const base = FARM_WEATHERS.find((w) => w.key === k) || FARM_WEATHERS[1];
  if (!tuning) return base;
  if (base.key === 'sunny') {
    const pct = Number(tuning.sunnyGrowthBonusPct);
    return { ...base, effectText: `植物生长速度${pct >= 0 ? '+' : ''}${pct}%` };
  }
  if (base.key === 'storm') {
    return { ...base, effectText: `植物收成减少${tuning.stormYieldPenaltyPct}%` };
  }
  if (base.key === 'manure_rain') {
    return { ...base, effectText: `所有植物直接成长到结果期，同时收成提高${tuning.manureRainYieldBonusPct}%` };
  }
  return base;
}

function normalizeFarmWeatherWeights(raw: unknown): Record<FarmWeatherKey, number> {
  let obj: any = raw;
  if (typeof raw === 'string') {
    try { obj = JSON.parse(raw || '{}'); } catch { obj = {}; }
  }
  const out: Record<FarmWeatherKey, number> = { ...FARM_WEATHER_DEFAULT_WEIGHTS };
  if (obj && typeof obj === 'object') {
    for (const w of FARM_WEATHERS) {
      const n = Number(obj[w.key]);
      if (Number.isFinite(n) && n >= 0) out[w.key] = Math.min(1000000, Math.floor(n));
    }
  }
  return out;
}

export interface FarmWeatherConfig {
  guild_id?: string;
  rotation_minutes: number;
  weights: Record<FarmWeatherKey, number>;
  updated_at?: string;
}

export interface FarmWeatherState {
  guild_id: string;
  current_weather: string;
  /** 预先生成的下一场天气（到点直接切换为它）；旧记录为空时自动补齐 */
  next_weather?: string;
  next_switch_at: number;
  last_switch_at: number | null;
  updated_at?: string;
}

function isKnownFarmWeatherKey(raw: unknown): raw is FarmWeatherKey {
  const k = String(raw ?? '').trim();
  return FARM_WEATHERS.some((w) => w.key === k);
}

/**
 * 收音机天气预报：90% 报出真实下一场天气；10% 出错，报成另一种天气。
 * rand 可注入以便测试；一次预报只调用它两次（是否出错、出错时选哪一种）。
 */
export function getFarmRadioForecast(actualNext: FarmWeatherDef, rand: () => number = Math.random): FarmWeatherDef {
  const actual = isKnownFarmWeatherKey(actualNext?.key) ? actualNext : getFarmWeatherDef('cloudy');
  const roll = Math.max(0, Math.min(0.999999999, Number(rand()) || 0));
  if (roll >= FARM_RADIO_FORECAST_ERROR_RATE) return actual;
  const wrongPool = FARM_WEATHERS.filter((w) => w.key !== actual.key);
  const pickRoll = Math.max(0, Math.min(0.999999999, Number(rand()) || 0));
  return wrongPool[Math.min(wrongPool.length - 1, Math.floor(pickRoll * wrongPool.length))];
}

/** 天气详情统一文案：拥有收音机时在末尾括号内附加下一次天气。 */
export function buildFarmWeatherDetailLine(info: FarmWeatherInfo, hasRadio: boolean, rand: () => number = Math.random): string {
  let line = `当前天气：${info.weather.name}（${info.weather.effectText}）`;
  if (hasRadio) {
    const actualNext = info.nextWeather && isKnownFarmWeatherKey(info.nextWeather.key) ? info.nextWeather : getFarmWeatherDef('cloudy');
    const forecast = getFarmRadioForecast(actualNext, rand);
    line += `（下次天气：${forecast.name}）`;
  }
  return line;
}

export async function getFarmWeatherConfig(db: D1Database, guildId: string): Promise<FarmWeatherConfig> {
  const row = await db
    .prepare('SELECT guild_id, rotation_minutes, weights, updated_at FROM farm_weather_config WHERE guild_id = ?')
    .bind(guildId)
    .first<{ guild_id: string; rotation_minutes: number; weights: string; updated_at?: string }>();
  if (!row) {
    return { rotation_minutes: FARM_WEATHER_DEFAULT_ROTATION_MINUTES, weights: { ...FARM_WEATHER_DEFAULT_WEIGHTS } };
  }
  return {
    guild_id: row.guild_id,
    rotation_minutes: Math.max(1, Math.trunc(Number(row.rotation_minutes) || FARM_WEATHER_DEFAULT_ROTATION_MINUTES)),
    weights: normalizeFarmWeatherWeights(row.weights),
    updated_at: row.updated_at,
  };
}

export async function saveFarmWeatherConfig(
  env: Env,
  guildId: string,
  input: { rotation_minutes: number; weights: Record<string, number> }
): Promise<{ ok: boolean; error?: string }> {
  const rotation = Math.trunc(Number(input.rotation_minutes));
  if (!Number.isFinite(rotation) || rotation < 1 || rotation > 43200) return { ok: false, error: '轮换时间须为 1-43200 的整数分钟' };
  const weights: Record<FarmWeatherKey, number> = { ...FARM_WEATHER_DEFAULT_WEIGHTS };
  let total = 0;
  for (const w of FARM_WEATHERS) {
    const n = Number((input.weights || {})[w.key]);
    if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0 || n > 1000000) return { ok: false, error: `「${w.name}」权重须为 0-1000000 的整数` };
    weights[w.key] = n;
    total += n;
  }
  if (total <= 0) return { ok: false, error: '至少一种天气的权重要大于 0' };
  const now = Date.now();
  const nextAt = now + rotation * 60000;
  const nextWeather = pickWeightedFarmWeather(weights);
  await env.DB
    .prepare("INSERT INTO farm_weather_config (guild_id, rotation_minutes, weights, updated_at) VALUES (?, ?, ?, datetime('now')) ON CONFLICT(guild_id) DO UPDATE SET rotation_minutes = excluded.rotation_minutes, weights = excluded.weights, updated_at = datetime('now')")
    .bind(guildId, rotation, JSON.stringify(weights))
    .run();
  // 保存后从现在重新计时；当前天气保留，下一次到点再切换
  await env.DB
    .prepare("INSERT INTO farm_weather_state (guild_id, current_weather, next_weather, next_switch_at, last_switch_at, updated_at) VALUES (?, 'cloudy', ?, ?, NULL, datetime('now')) ON CONFLICT(guild_id) DO UPDATE SET next_weather = excluded.next_weather, next_switch_at = excluded.next_switch_at, updated_at = datetime('now')")
    .bind(guildId, nextWeather, nextAt)
    .run();
  return { ok: true };
}

export function pickWeightedFarmWeather(weights: Record<FarmWeatherKey, number>, rand: number = Math.random()): FarmWeatherKey {
  let total = 0;
  const vals: number[] = [];
  for (const w of FARM_WEATHERS) {
    const v = Math.max(0, Number(weights[w.key]) || 0);
    vals.push(v);
    total += v;
  }
  if (!(total > 0)) return 'cloudy';
  let r = Math.max(0, Math.min(0.999999999, rand)) * total;
  for (let i = 0; i < FARM_WEATHERS.length; i++) {
    r -= vals[i];
    if (r < 0) return FARM_WEATHERS[i].key;
  }
  return FARM_WEATHERS[FARM_WEATHERS.length - 1].key;
}

/**
 * 天气切换时对全服在土里的植物生效一次（结果期 / 已被摧毁的植物无效）。
 * - 晴天：追加晴天提速事件（永久 ×1.5，可累计）
 * - 小雨：把当前阶段视为已浇水（解除当前阶段干涸）
 * - 暴雨：每株最多减收一次 50%；若当前预估收成 ≤1 则标记被暴雨摧毁
 * - 大粪雨：直接到结果期，且收成 ×11（提高1000%）
 * - 多云：无效果
 */
interface FarmWeatherEventRow {
  id: number;
  guild_id: string;
  event_key: string;
  weather: FarmWeatherKey;
  switch_at: number;
  status: string;
  affected_count?: number;
}

const FARM_WEATHER_EVENT_SELECT = 'SELECT id, guild_id, event_key, weather, switch_at, status, affected_count FROM farm_weather_events';

async function markFarmWeatherEventFailed(env: Env, eventId: number, error: unknown): Promise<void> {
  const message = String((error as { message?: string } | null)?.message || error || 'unknown weather apply error').slice(0, 300);
  await env.DB
    .prepare("UPDATE farm_weather_events SET status = 'FAILED', attempts = attempts + 1, last_error = ?, updated_at = datetime('now') WHERE id = ? AND status IN ('PENDING', 'FAILED')")
    .bind(message, eventId)
    .run()
    .catch(() => null);
}

/**
 * 应用一个天气事件：按事件 ID 对地块做幂等标记，全部地块更新与事件 DONE 标记放在同一个 D1 batch。
 * 任意地块版本冲突都会使完成标记不成立，事件保留 PENDING/FAILED 供下一次刷新/定时任务重试。
 */
async function processFarmWeatherEvent(env: Env, event: FarmWeatherEventRow, nowMs: number): Promise<{ ok: boolean; affected: number }> {
  try {
    const tuning = await getFarmGameConfig(env.DB, event.guild_id);
    const plotsRes = await env.DB.prepare('SELECT * FROM farm_plots WHERE guild_id = ?').bind(event.guild_id).all<FarmPlot>();
    const plots = plotsRes.results ?? [];
    const snapshotIds = plots.map((p) => Number(p.id));
    const [crops, playersRes, buffsRes] = await Promise.all([
      listFarmCrops(env.DB, event.guild_id),
      env.DB.prepare('SELECT user_id, land, offline_mode, offline_started_at FROM farm_players WHERE guild_id = ?').bind(event.guild_id).all<{ user_id: string; land: string; offline_mode?: number; offline_started_at?: number | null }>(),
      env.DB.prepare('SELECT user_id, slot, compost, compost_bonus_pct FROM farm_plot_buffs WHERE guild_id = ? AND compost = 1').bind(event.guild_id).all<FarmPlotBuff>(),
    ]);
    const cropMap = new Map<number, FarmCrop>();
    for (const c of crops) cropMap.set(Number(c.id), c);
    const landByUser = new Map<string, FarmLandDef>();
    const offlineUsers = new Set<string>();
    for (const p of playersRes.results ?? []) {
      const l = getFarmLand(String(p.land || ''));
      if (l) landByUser.set(String(p.user_id), l);
      if (Number(p.offline_mode) === 1 && Number(p.offline_started_at) > 0) offlineUsers.add(String(p.user_id));
    }
    const buffBySlot = new Map<string, number>();
    for (const b of buffsRes.results ?? []) {
      if (Number.isInteger(Number(b.slot))) buffBySlot.set(`${b.user_id}:${b.slot}`, getFarmCompostBonusPct(b));
    }

    const stmts: D1PreparedStatement[] = [];
    let affected = 0;
    for (const p of plots) {
      if (Number(p.last_weather_event_id || 0) >= Number(event.id)) continue;
      const sets: string[] = ['last_weather_event_id = ?', 'state_version = COALESCE(state_version, 0) + 1', "updated_at = datetime('now')"];
      const binds: Array<string | number | null> = [event.id];
      const skip = offlineUsers.has(String(p.user_id))
        || Number(p.giant_id) > 0
        || Number(p.weather_destroyed) === 1
        || Number(p.dry_withered) === 1;
      if (!skip) {
        const crop = cropMap.get(Number(p.crop_id));
        if (crop) {
          const land = landByUser.get(String(p.user_id)) || FARM_LANDS[0];
          const plotLand = getFarmPlotLandForCrop(p, land);
          const growth = getFarmGrowthForPlot(crop, p, nowMs, land);
          if (growth.stageIndex < 3) {
            const sunny = parseFarmSunEvents(p.weather_sun_events);
            const waterTimes = parseFarmWaterTimes(p.water_times);
            if (event.weather === 'sunny') {
              const oldBonuses = parseFarmSunBonusPcts(p.weather_sun_bonus_pcts);
              const bonuses = sunny.map((_, i) => oldBonuses[i] ?? 50);
              sunny.push(nowMs);
              bonuses.push(tuning.sunnyGrowthBonusPct);
              sets.push('weather_sun_events = ?', 'weather_sun_bonus_pcts = ?');
              binds.push(JSON.stringify(sunny), JSON.stringify(bonuses));
              affected++;
            } else if (event.weather === 'light_rain') {
              if (plotLand.needsWater) {
                const wt: Array<number | null> = [waterTimes[0] ?? null, waterTimes[1] ?? null, waterTimes[2] ?? null, waterTimes[3] ?? null];
                if (wt[growth.stageIndex] == null) {
                  wt[growth.stageIndex] = nowMs;
                  sets.push('water_times = ?');
                  binds.push(JSON.stringify(wt));
                  affected++;
                }
              }
            } else if (event.weather === 'storm') {
              if (Number(p.weather_storm_hit) !== 1) {
                const mult = normalizeFarmWeatherHarvestMultiplier(p.weather_harvest_mult);
                const buffKey = `${p.user_id}:${p.slot}`;
                const estimate = getFarmHarvestAmount(crop, plotLand, {
                  weedCount: getFarmEffectiveWeedCount(plotLand, p.weed_mask),
                  weedBonusPct: parseFarmPlotLandSnapshot(p.land_snapshot).weedBonusPct ?? 10,
                  compost: buffBySlot.has(buffKey),
                  compostBonusPct: buffBySlot.has(buffKey) ? buffBySlot.get(buffKey) : undefined,
                  weatherMultiplier: mult,
                  fertilizerPct: Number(p.fert_yield_pct) || 0,
                });
                if (estimate <= 1) {
                  sets.push('weather_destroyed = 1');
                } else {
                  const newMult = Math.round(mult * (1 - tuning.stormYieldPenaltyPct / 100) * 1000000) / 1000000;
                  sets.push('weather_harvest_mult = ?', 'weather_storm_hit = 1');
                  binds.push(newMult);
                }
                affected++;
              }
            } else if (event.weather === 'manure_rain') {
              const mult = normalizeFarmWeatherHarvestMultiplier(p.weather_harvest_mult);
              const newMult = Math.round(mult * (1 + tuning.manureRainYieldBonusPct / 100) * 1000000) / 1000000;
              sets.push('force_fruiting = 1', 'weather_harvest_mult = ?');
              binds.push(newMult);
              affected++;
            }
          }
        }
      }
      const version = Math.max(0, Math.trunc(Number(p.state_version) || 0));
      stmts.push(env.DB
        .prepare(`UPDATE farm_plots SET ${sets.join(', ')} WHERE id = ? AND COALESCE(state_version, 0) = ? AND COALESCE(last_weather_event_id, 0) < ?`)
        .bind(...binds, p.id, version, event.id));
    }
    const plotIdsJson = JSON.stringify(snapshotIds);
    stmts.push(env.DB
      .prepare(`UPDATE farm_weather_events
        SET status = 'DONE', attempts = attempts + 1, affected_count = ?, plot_ids = ?, completed_at = datetime('now'), last_error = '', updated_at = datetime('now')
        WHERE id = ? AND status IN ('PENDING', 'FAILED')
          AND NOT EXISTS (
            SELECT 1 FROM json_each(?) j JOIN farm_plots p ON p.id = CAST(j.value AS INTEGER)
            WHERE COALESCE(p.last_weather_event_id, 0) < ?
          )`)
      .bind(affected, plotIdsJson, event.id, plotIdsJson, event.id));
    const results = await env.DB.batch(stmts);
    const done = farmD1Changes(results[results.length - 1]) > 0;
    if (!done) {
      await env.DB
        .prepare("UPDATE farm_weather_events SET status = 'FAILED', attempts = attempts + 1, last_error = 'plot state changed during weather event', updated_at = datetime('now') WHERE id = ? AND status IN ('PENDING', 'FAILED')")
        .bind(event.id)
        .run()
        .catch(() => null);
      return { ok: false, affected: 0 };
    }
    return { ok: true, affected };
  } catch (e) {
    console.error('[farm weather] event apply error', event.id, e);
    await markFarmWeatherEventFailed(env, event.id, e);
    return { ok: false, affected: 0 };
  }
}

async function processPendingFarmWeatherEvents(env: Env, guildId: string, nowMs: number): Promise<{ ok: boolean; affected: number }> {
  try {
    const rows = await env.DB
      .prepare(`${FARM_WEATHER_EVENT_SELECT} WHERE guild_id = ? AND status IN ('PENDING', 'FAILED') ORDER BY id ASC LIMIT 20`)
      .bind(guildId)
      .all<FarmWeatherEventRow>();
    let affected = 0;
    for (const event of rows.results ?? []) {
      const res = await processFarmWeatherEvent(env, event, nowMs);
      if (!res.ok) return { ok: false, affected };
      affected += res.affected;
    }
    return { ok: true, affected };
  } catch (e) {
    console.error('[farm weather] pending events read error', guildId, e);
    return { ok: false, affected: 0 };
  }
}

export async function applyFarmWeatherToGuild(env: Env, guildId: string, weather: FarmWeatherKey, nowMs: number = Date.now()): Promise<number> {
  if (weather === 'cloudy') return 0;
  const at = Math.trunc(nowMs);
  const eventKey = `manual:${at}:${weather}`;
  await env.DB
    .prepare("INSERT OR IGNORE INTO farm_weather_events (guild_id, event_key, weather, switch_at, status) VALUES (?, ?, ?, ?, 'PENDING')")
    .bind(guildId, eventKey, weather, at)
    .run();
  const event = await env.DB
    .prepare(`${FARM_WEATHER_EVENT_SELECT} WHERE guild_id = ? AND event_key = ?`)
    .bind(guildId, eventKey)
    .first<FarmWeatherEventRow>();
  if (!event) throw new Error('天气事件创建失败');
  if (event.status === 'DONE') return Number(event.affected_count || 0);
  const res = await processFarmWeatherEvent(env, event, nowMs);
  return res.ok ? res.affected : 0;
}

export interface FarmWeatherInfo {
  weather: FarmWeatherDef;
  /** 预先确定的真实下一场天气（用于收音机预报与到点切换） */
  nextWeather: FarmWeatherDef;
  nextSwitchAt: number;
  rotationMinutes: number;
}

/** 读取/初始化天气状态；到点自动按权重切换一次并应用天气效果 */
export async function ensureFarmWeather(env: Env, guildId: string, nowMs: number = Date.now()): Promise<FarmWeatherInfo> {
  const [cfg, gameTuning] = await Promise.all([getFarmWeatherConfig(env.DB, guildId), getFarmGameConfig(env.DB, guildId)]);
  const pendingBefore = await processPendingFarmWeatherEvents(env, guildId, nowMs);
  let st = await env.DB
    .prepare('SELECT guild_id, current_weather, next_weather, next_switch_at, last_switch_at FROM farm_weather_state WHERE guild_id = ?')
    .bind(guildId)
    .first<FarmWeatherState>();
  if (!st) {
    const firstNext = nowMs + cfg.rotation_minutes * 60000;
    const firstNextWeather = pickWeightedFarmWeather(cfg.weights);
    await env.DB
      .prepare("INSERT OR IGNORE INTO farm_weather_state (guild_id, current_weather, next_weather, next_switch_at, last_switch_at, updated_at) VALUES (?, 'cloudy', ?, ?, NULL, datetime('now'))")
      .bind(guildId, firstNextWeather, firstNext)
      .run();
    st = await env.DB
      .prepare('SELECT guild_id, current_weather, next_weather, next_switch_at, last_switch_at FROM farm_weather_state WHERE guild_id = ?')
      .bind(guildId)
      .first<FarmWeatherState>();
  }
  // 兼容 v102 之前已经存在的天气状态：尚未预存下一场天气时补齐一次，之后该值即真实下一场天气。
  if (st && !isKnownFarmWeatherKey(st.next_weather)) {
    const filledNext = pickWeightedFarmWeather(cfg.weights);
    await env.DB
      .prepare("UPDATE farm_weather_state SET next_weather = ?, updated_at = datetime('now') WHERE guild_id = ? AND COALESCE(next_weather, '') = ''")
      .bind(filledNext, guildId)
      .run();
    const fresh = await env.DB
      .prepare('SELECT guild_id, current_weather, next_weather, next_switch_at, last_switch_at FROM farm_weather_state WHERE guild_id = ?')
      .bind(guildId)
      .first<FarmWeatherState>();
    if (fresh) st = fresh;
  }
  if (st && nowMs >= Number(st.next_switch_at) && pendingBefore.ok) {
    const newKey: FarmWeatherKey = isKnownFarmWeatherKey(st.next_weather) ? st.next_weather : pickWeightedFarmWeather(cfg.weights);
    const followingWeather = pickWeightedFarmWeather(cfg.weights);
    const nextAt = nowMs + cfg.rotation_minutes * 60000;
    const oldNext = Number(st.next_switch_at);
    const eventKey = `${oldNext}:${newKey}:${Math.trunc(nowMs)}`;
    let switched = false;
    try {
      const [stateUpd] = await env.DB.batch([
        env.DB
          .prepare("UPDATE farm_weather_state SET current_weather = ?, next_weather = ?, last_switch_at = ?, next_switch_at = ?, updated_at = datetime('now') WHERE guild_id = ? AND next_switch_at = ?")
          .bind(newKey, followingWeather, nowMs, nextAt, guildId, oldNext),
        env.DB
          .prepare("INSERT OR IGNORE INTO farm_weather_events (guild_id, event_key, weather, switch_at, status) SELECT ?, ?, ?, ?, 'PENDING' WHERE changes() = 1")
          .bind(guildId, eventKey, newKey, oldNext),
      ]);
      switched = farmD1Changes(stateUpd) > 0;
    } catch (e) {
      console.error('[farm weather] switch state + event batch error', e);
    }
    if (switched) {
      await processPendingFarmWeatherEvents(env, guildId, nowMs);
      const fresh = await env.DB
        .prepare('SELECT guild_id, current_weather, next_weather, next_switch_at, last_switch_at FROM farm_weather_state WHERE guild_id = ?')
        .bind(guildId)
        .first<FarmWeatherState>();
      if (fresh) st = fresh;
    } else {
      const fresh = await env.DB
        .prepare('SELECT guild_id, current_weather, next_weather, next_switch_at, last_switch_at FROM farm_weather_state WHERE guild_id = ?')
        .bind(guildId)
        .first<FarmWeatherState>();
      if (fresh) st = fresh;
    }
  }
  const nextWeather = getFarmWeatherDef(isKnownFarmWeatherKey(st?.next_weather) ? st?.next_weather : 'cloudy', gameTuning);
  return { weather: getFarmWeatherDef(st?.current_weather, gameTuning), nextWeather, nextSwitchAt: Number(st?.next_switch_at ?? nowMs), rotationMinutes: cfg.rotation_minutes };
}

/** 管理端读取：当前天气 + 下次轮换时间 + 配置 + 天气字典 */
export async function getFarmWeatherAdminInfo(env: Env, guildId: string): Promise<any> {
  const info = await ensureFarmWeather(env, guildId);
  const [cfg, gameTuning] = await Promise.all([getFarmWeatherConfig(env.DB, guildId), getFarmGameConfig(env.DB, guildId)]);
  return {
    ok: true,
    rotation_minutes: cfg.rotation_minutes,
    weights: cfg.weights,
    current_weather: info.weather.key,
    current_name: info.weather.name,
    current_effect: info.weather.effectText,
    next_weather: info.nextWeather.key,
    next_name: info.nextWeather.name,
    next_switch_at: info.nextSwitchAt,
    weathers: FARM_WEATHERS.map((w) => getFarmWeatherDef(w.key, gameTuning)),
  };
}

/** 定时任务：所有配置/有农场数据服务器的天气到点检查 */
export async function processDueFarmWeather(env: Env): Promise<void> {
  const gids = new Set<string>();
  if (env.GUILD_ID) gids.add(String(env.GUILD_ID));
  try {
    const r = await env.DB
      .prepare('SELECT guild_id FROM farm_weather_config UNION SELECT guild_id FROM farm_weather_state UNION SELECT guild_id FROM farm_players')
      .all<{ guild_id: string }>();
    for (const row of r.results ?? []) if (row.guild_id) gids.add(String(row.guild_id));
  } catch (e) {
    console.error('[farm weather] list guilds error', e);
  }
  for (const gid of gids) {
    try { await ensureFarmWeather(env, gid); } catch (e) { console.error('[farm weather] scheduled error', gid, e); }
  }
}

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
  const land = player ? getFarmLand(player.land) : null;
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

/** 金水壶 / 金手套的批量照料：逐块复用单株规则（每阶段一次、跳过结果期/巨大化/异常地块），不消耗工具 */
async function runFarmBatchCare(env: Env, guildId: string, userId: string, action: 'water' | 'weed'): Promise<FarmActionResult> {
  const requiredKind = action === 'water' ? 'GOLDEN_WATERING_CAN' : 'GOLDEN_GLOVES';
  const toolName = action === 'water' ? '金水壶' : '金手套';
  const verb = action === 'water' ? '浇水' : '除草';
  const [hasTool, owner] = await Promise.all([
    hasFarmToolKind(env, guildId, userId, requiredKind),
    getFarmPlayer(env.DB, guildId, userId).catch(() => null),
  ]);
  if (!hasTool) {
    return { ok: false, message: `还没有${toolName}，无法一键${verb}。可在 /供销社 农具类别购买。` };
  }
  if (!owner?.land) return { ok: false, message: '请先使用 /我的农场 认领土地' };
  const land = getFarmLand(owner.land) || FARM_LANDS[0];
  const now = Date.now();
  await ensureFarmWeather(env, guildId, now).catch(() => null);
  await processFarmGiantCandidates(env, guildId, userId, land, now, undefined, undefined, false).catch(() => null);
  const [plots, crops] = await Promise.all([
    listFarmPlots(env.DB, guildId, userId),
    listFarmCrops(env.DB, guildId),
  ]);
  const cropMap = new Map<number, FarmCrop>();
  for (const c of crops) cropMap.set(Number(c.id), c);
  const reasons = new Map<string, number>();
  const planned: Array<{ slot: number; statement: D1PreparedStatement; bonusPct?: number }> = [];
  const skip = (reason: string) => reasons.set(reason, (reasons.get(reason) || 0) + 1);
  for (const plot of plots) {
    if (Number(plot.giant_id) > 0) { skip('巨大化作物已合并为同一株并进入结果期，只能采收'); continue; }
    if (Number(plot.weather_destroyed) === 1) { skip('植物已被暴雨摧毁，请点击地块清理后重新种植'); continue; }
    const crop = cropMap.get(Number(plot.crop_id));
    if (!crop) { skip('这个作物的配置已被删除'); continue; }
    if (Number(plot.dry_withered) === 1) { skip('植物因干涸枯死，请点击地块清理后重新种植'); continue; }
    const plotLand = getFarmPlotLandForCrop(plot, land);
    if (action === 'water') {
      if (!plotLand.needsWater) { skip('红土地不需要浇水'); continue; }
      const parsed = parseFarmWaterTimes(plot.water_times);
      const waterTimes: Array<number | null> = [parsed[0] ?? null, parsed[1] ?? null, parsed[2] ?? null, parsed[3] ?? null];
      const g = getFarmGrowthForPlot(crop, { ...plot, water_times: JSON.stringify(waterTimes) }, now, land);
      if (g.stageIndex >= 3) { skip('结果期不能再浇水了'); continue; }
      if (waterTimes[g.stageIndex] != null) { skip('这个阶段已经浇过水了'); continue; }
      waterTimes[g.stageIndex] = now;
      planned.push({
        slot: Number(plot.slot),
        statement: env.DB
          .prepare("UPDATE farm_plots SET water_times = ?, state_version = COALESCE(state_version, 0) + 1, updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND user_id = ? AND COALESCE(state_version, 0) = ? AND COALESCE(giant_id, 0) = 0 AND weather_destroyed = 0 AND dry_withered = 0")
          .bind(JSON.stringify(waterTimes), plot.id, guildId, userId, Math.max(0, Math.trunc(Number(plot.state_version) || 0))),
      });
    } else {
      const weedBonusPct = parseFarmPlotLandSnapshot(plot.land_snapshot).weedBonusPct ?? 10;
      if (plotLand.autoWeed) { skip(`红土地无需除草：作物已自动获得每阶段除草加成（共 +${weedBonusPct * 3}%）`); continue; }
      const g = getFarmGrowthForPlot(crop, plot, now, land);
      if (g.stageIndex >= 3) { skip('结果期不能再除草了'); continue; }
      const mask = Math.max(0, Math.trunc(Number(plot.weed_mask) || 0));
      const bit = 1 << g.stageIndex;
      if (mask & bit) { skip('这个阶段已经除过草了'); continue; }
      planned.push({
        slot: Number(plot.slot),
        bonusPct: weedBonusPct,
        statement: env.DB
          .prepare("UPDATE farm_plots SET weed_mask = weed_mask | ?, state_version = COALESCE(state_version, 0) + 1, updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND user_id = ? AND COALESCE(state_version, 0) = ? AND COALESCE(giant_id, 0) = 0 AND weather_destroyed = 0 AND dry_withered = 0 AND (weed_mask & ?) = 0")
          .bind(bit, plot.id, guildId, userId, Math.max(0, Math.trunc(Number(plot.state_version) || 0)), bit),
      });
    }
  }
  let success = 0;
  if (planned.length) {
    const results = await env.DB.batch(planned.map((p) => p.statement));
    for (let i = 0; i < planned.length; i++) {
      const changed = farmD1Changes(results[i]) > 0;
      if (changed) success++;
      else skip('操作时地块状态已变化');
    }
  }
  const skipped = Array.from(reasons.values()).reduce((sum, n) => sum + n, 0);
  const reasonSummary = Array.from(reasons.entries()).map(([reason, count]) => (count > 1 ? `${reason}（${count}块）` : reason)).join('；');
  if (success === 0) {
    return { ok: false, message: `没有可一键${verb}的作物${reasonSummary ? `：${reasonSummary}` : ''}。` };
  }
  const resultText = action === 'water' ? '解除当前阶段干涸' : '按各地块作物快照累计除草加成';
  return {
    ok: true,
    message: `一键${verb}完成：已处理 ${success} 块地，${resultText}${skipped ? `；另有 ${skipped} 块地按现有规则跳过（${reasonSummary}）` : ''}。`,
  };
}

/** 金水壶：一键为所有可浇水的自有作物浇水（持有永久有效、不消耗） */
export async function waterAllFarmPlots(env: Env, guildId: string, userId: string): Promise<FarmActionResult> {
  if (await isFarmerOffline(env.DB, guildId, userId)) return { ok: false, message: FARM_OFFLINE_BLOCK_MESSAGE };
  return await runFarmBatchCare(env, guildId, userId, 'water');
}

/** 金手套：一键为所有可除草的自有作物除草（持有永久有效、不消耗） */
export async function weedAllFarmPlots(env: Env, guildId: string, userId: string): Promise<FarmActionResult> {
  if (await isFarmerOffline(env.DB, guildId, userId)) return { ok: false, message: FARM_OFFLINE_BLOCK_MESSAGE };
  return await runFarmBatchCare(env, guildId, userId, 'weed');
}

/**
 * 金铲子：一键清理被偷光 / 暴雨摧毁 / 干涸枯死的地块，恢复为空地。
 * 只删除受损的农作物记录，保留该格的翻地沤肥等增益；持有即永久可用、不消耗；离线模式禁用。
 */
export async function clearAllDamagedFarmPlots(env: Env, guildId: string, userId: string): Promise<FarmActionResult & { cleared?: number; slots?: number[] }> {
  if (await isFarmerOffline(env.DB, guildId, userId)) return { ok: false, message: FARM_OFFLINE_BLOCK_MESSAGE };
  if (!(await hasFarmToolKind(env, guildId, userId, 'GOLDEN_SHOVEL').catch(() => false))) {
    return { ok: false, message: '还没有金铲子，无法一键清理。可在 /供销社 农具类别购买。' };
  }
  const owner = await getFarmPlayer(env.DB, guildId, userId).catch(() => null);
  if (!owner?.land) return { ok: false, message: '请先使用 /我的农场 认领土地' };
  const land = getFarmLand(owner.land) || FARM_LANDS[0];
  // 先把到点天气/干涸结算到当前时刻，再统一清理此时已受损的地块
  await ensureFarmWeather(env, guildId).catch(() => null);
  await processFarmGiantCandidates(env, guildId, userId, land, Date.now()).catch(() => null);
  const deleted = await env.DB
    .prepare("DELETE FROM farm_plots WHERE guild_id = ? AND user_id = ? AND (weather_destroyed = 1 OR dry_withered = 1 OR TRIM(COALESCE(stolen_by, '')) <> '') RETURNING slot")
    .bind(guildId, userId)
    .all<{ slot: number }>();
  const slots = (deleted.results ?? []).map((r) => Number(r.slot)).filter((slot) => Number.isInteger(slot) && slot >= 0 && slot < FARM_SLOT_COUNT).sort((a, b) => a - b);
  if (!slots.length) return { ok: false, message: '没有可一键清理的地块：没有被偷光、被暴雨摧毁或因干涸枯死的作物。', cleared: 0, slots: [] };
  return { ok: true, cleared: slots.length, slots, message: `一键清理完成：已清理 ${slots.length} 块受损土地（${slots.map((s) => `${s + 1}号地`).join('、')}），已恢复为空地，可以重新播种；翻地沤肥等加成保留。` };
}

export interface FarmPotatoMineTrap {
  mineSlot: number;
  blockKey: string;
  blockSlots: number[];
  /** 2×2 中最小格子号，用于巨大化伪装显示的代表格 */
  repSlot: number;
  cropId: number;
  cropName: string;
}

/** 埋雷格对应的2×2巨大化组合：取现有相邻2×2巨大化组合表中第一个包含该格的组合（确定性）。 */
export function getFarmPotatoMineBlock(slot: number): { key: string; slots: number[] } | null {
  const n = Number(slot);
  if (!Number.isInteger(n) || n < 0 || n >= FARM_SLOT_COUNT) return null;
  const block = FARM_GIANT_BLOCKS.find((b) => b.slots.includes(n));
  return block ? { key: block.key, slots: [...block.slots] } : null;
}

/** 从东道主地块列表提取所有已埋土豆地雷的伪装巨大化区域（供拜访者视图/踩雷判定复用）。 */
export function listFarmPotatoMineTraps(
  plots: Array<Pick<FarmPlot, 'slot' | 'crop_id' | 'potato_mine'>>,
  crops: FarmCrop[],
): FarmPotatoMineTrap[] {
  const cropMap = new Map<number, FarmCrop>();
  for (const c of crops) cropMap.set(Number(c.id), c);
  const seenBlocks = new Set<string>();
  const out: FarmPotatoMineTrap[] = [];
  for (const p of [...plots].sort((a, b) => Number(a.slot) - Number(b.slot))) {
    if (Number(p.potato_mine) !== 1) continue;
    const crop = cropMap.get(Number(p.crop_id));
    if (!crop) continue;
    const block = getFarmPotatoMineBlock(Number(p.slot));
    if (!block || seenBlocks.has(block.key)) continue;
    seenBlocks.add(block.key);
    out.push({
      mineSlot: Number(p.slot),
      blockKey: block.key,
      blockSlots: block.slots,
      repSlot: Math.min(...block.slots),
      cropId: Number(crop.id),
      cropName: crop.name,
    });
  }
  return out;
}

export function getFarmPotatoMineTrapForSlot(
  plots: Array<Pick<FarmPlot, 'slot' | 'crop_id' | 'potato_mine'>>,
  crops: FarmCrop[],
  slot: number,
): FarmPotatoMineTrap | null {
  return listFarmPotatoMineTraps(plots, crops).find((t) => t.blockSlots.includes(Number(slot))) || null;
}

/**
 * 东道主在指定的一格有作物的土地上埋设土豆地雷：消耗背包 1 个土豆地雷。
 * 不能埋在巨大化/受损/枯死/被偷光/已埋雷的地块；同一2×2区域附近不能重复埋雷。
 */
export async function placePotatoMine(env: Env, guildId: string, userId: string, slot: number): Promise<FarmActionResult> {
  const n = Number(slot);
  if (!Number.isInteger(n) || n < 0 || n >= FARM_SLOT_COUNT) return { ok: false, message: '未知地块' };
  const [offline, hasMine, crops, plots] = await Promise.all([
    isFarmerOffline(env.DB, guildId, userId),
    hasFarmToolKind(env, guildId, userId, 'POTATO_MINE').catch(() => false),
    listFarmCrops(env.DB, guildId).catch(() => [] as FarmCrop[]),
    listFarmPlots(env.DB, guildId, userId).catch(() => [] as FarmPlot[]),
  ]);
  if (offline) return { ok: false, message: FARM_OFFLINE_BLOCK_MESSAGE };
  if (!hasMine) return { ok: false, message: '背包里没有土豆地雷，请先到 /供销社 购买。' };
  const plot = plots.find((p) => Number(p.slot) === n);
  if (!plot) return { ok: false, message: '这块地没有作物，不能埋设土豆地雷' };
  if (!crops.some((c) => Number(c.id) === Number(plot.crop_id))) return { ok: false, message: '这个作物的配置已被删除' };
  if (Number(plot.giant_id) > 0) return { ok: false, message: '巨大化/极巨化作物不能埋设土豆地雷' };
  if (Number(plot.weather_destroyed) === 1) return { ok: false, message: '植物已被暴雨摧毁，不能埋设土豆地雷' };
  if (Number(plot.dry_withered) === 1) return { ok: false, message: '植物因干涸枯死，不能埋设土豆地雷' };
  if (String(plot.stolen_by || '').trim()) return { ok: false, message: '被偷光的作物地块不能埋设土豆地雷' };
  if (Number(plot.potato_mine) === 1) return { ok: false, message: '这块地已经埋有土豆地雷了' };
  const block = getFarmPotatoMineBlock(n);
  if (!block) return { ok: false, message: '未知地块' };
  const existing = listFarmPotatoMineTraps(plots, crops);
  if (existing.some((t) => t.blockSlots.some((s) => block.slots.includes(s)))) {
    return { ok: false, message: '该2×2区域附近已有土豆地雷，请选择其他地块埋雷' };
  }
  const consumed = await env.DB
    .prepare(
      `UPDATE farm_tool_inventory
          SET quantity = quantity - 1, updated_at = datetime('now')
        WHERE guild_id = ? AND user_id = ? AND quantity > 0
          AND item_id IN (SELECT id FROM seniority_shop_items WHERE guild_id = ? AND shop_key = 'farm' AND item_type = 'FARM_TOOL' AND UPPER(TRIM(tool_kind)) = 'POTATO_MINE')
        RETURNING item_id, quantity`
    )
    .bind(guildId, userId, guildId)
    .first<{ item_id: number; quantity: number }>();
  if (!consumed) return { ok: false, message: '背包里没有土豆地雷了，请先到 /供销社 购买。' };
  const claimed = await env.DB
    .prepare(
      `UPDATE farm_plots
          SET potato_mine = 1, updated_at = datetime('now')
        WHERE guild_id = ? AND user_id = ? AND slot = ?
          AND COALESCE(potato_mine, 0) = 0 AND giant_id = 0
          AND weather_destroyed = 0 AND dry_withered = 0 AND TRIM(COALESCE(stolen_by, '')) = ''
        RETURNING id`
    )
    .bind(guildId, userId, n)
    .first<{ id: number }>()
    .catch(() => null);
  if (!claimed) {
    await addFarmToolInventory(env.DB, guildId, userId, Number(consumed.item_id), 1).catch(() => null);
    return { ok: false, message: '埋雷失败：这块地的状态已变化，已退还土豆地雷' };
  }
  const left = Math.max(0, Number(consumed.quantity) || 0);
  return { ok: true, message: `已在第 ${n + 1} 号地埋下土豆地雷（消耗 1 个，背包剩余 ×${left}）。拜访者会看到埋雷格所在2×2方格伪装成巨大化果实，尝试偷取时触发地雷。` };
}

export interface FarmDiamondCompostPreview {
  ok: boolean;
  message: string;
  /** ok=true 时可用：当前符合一键沤肥条件的地块与沤肥档位 */
  eligibleCount?: number;
  slots?: number[];
  bonusPct?: number;
  multiplierText?: string;
}

/**
 * 钻石锄头一键沤肥预览：只结算天气/干涸/巨大化，返回当前可一键沤肥的花期/结果期、未巨大化、未受损、尚未沤肥地块。
 * 倍率按当前后台配置的金锄头档位读取（is_golden=1）。
 */
export async function getFarmDiamondHoeCompostPreview(env: Env, guildId: string, userId: string): Promise<FarmDiamondCompostPreview> {
  const [offline, hasTool, owner] = await Promise.all([
    isFarmerOffline(env.DB, guildId, userId),
    hasFarmToolKind(env, guildId, userId, 'DIAMOND_HOE').catch(() => false),
    getFarmPlayer(env.DB, guildId, userId).catch(() => null),
  ]);
  if (offline) return { ok: false, message: FARM_OFFLINE_BLOCK_MESSAGE };
  if (!hasTool) return { ok: false, message: '还没有钻石锄头，无法一键沤肥。可在 /供销社 查看农具。' };
  if (!owner?.land) return { ok: false, message: '请先使用 /我的农场 认领土地' };
  const land = getFarmLand(owner.land) || FARM_LANDS[0];
  const now = Date.now();
  await ensureFarmWeather(env, guildId, now).catch(() => null);
  await processFarmGiantCandidates(env, guildId, userId, land, now, undefined, undefined, false).catch(() => null);
  const [plots, crops, buffs, cfg] = await Promise.all([
    listFarmPlots(env.DB, guildId, userId).catch(() => [] as FarmPlot[]),
    listFarmCrops(env.DB, guildId).catch(() => [] as FarmCrop[]),
    listFarmPlotBuffs(env.DB, guildId, userId).catch(() => [] as FarmPlotBuff[]),
    getFarmGameConfig(env.DB, guildId),
  ]);
  const cropMap = new Map<number, FarmCrop>();
  for (const c of crops) cropMap.set(Number(c.id), c);
  const buffMap = new Map<number, FarmPlotBuff>();
  for (const b of buffs) if (hasFarmCompostBuff(b)) buffMap.set(Number(b.slot), b);
  const slots: number[] = [];
  for (const p of plots) {
    if (Number(p.giant_id) > 0 || Number(p.weather_destroyed) === 1 || Number(p.dry_withered) === 1) continue;
    if (String(p.stolen_by || '').trim()) continue;
    const crop = cropMap.get(Number(p.crop_id));
    if (!crop) continue;
    if (hasFarmCompostBuff(buffMap.get(Number(p.slot)))) continue;
    const g = getFarmGrowthForPlot(crop, p, now, land);
    if (g.stage === 'flowering' || g.stage === 'fruiting') slots.push(Number(p.slot));
  }
  slots.sort((a, b) => a - b);
  const bonusPct = Math.max(0, Math.trunc(Number(cfg.goldCompostBonusPct) || 0));
  return {
    ok: true,
    message: `当前可一键沤肥 ${slots.length} 块地`,
    eligibleCount: slots.length,
    slots,
    bonusPct,
    multiplierText: getFarmCompostMultiplierText(bonusPct),
  };
}

/**
 * 钻石锄头：一键把所有符合单株沤肥条件的自有作物翻地沤肥，生成与金锄头一致的沤肥增益（is_golden=1）。
 * 持有即用、不消耗；离线禁用。调用方负责前端二次确认（Discord 确认按钮 / 网页确认弹窗）。
 */
export async function compostAllEligibleFarmPlots(env: Env, guildId: string, userId: string): Promise<FarmActionResult & { composted?: number }> {
  const preview = await getFarmDiamondHoeCompostPreview(env, guildId, userId);
  if (!preview.ok) return { ok: false, message: preview.message };
  const slots = preview.slots || [];
  if (!slots.length) {
    return { ok: false, message: '没有可一键沤肥的作物：需要处于花期或结果期、未巨大化、未受损且该地块尚未沤肥。', composted: 0 };
  }
  const bonusPct = Math.max(0, Math.trunc(Number(preview.bonusPct) || 0));
  const stmts: D1PreparedStatement[] = [];
  for (const slot of slots) {
    stmts.push(
      env.DB.prepare('DELETE FROM farm_plots WHERE guild_id = ? AND user_id = ? AND slot = ?').bind(guildId, userId, slot),
      env.DB.prepare(
        "INSERT INTO farm_plot_buffs (guild_id, user_id, slot, compost, compost_bonus_pct, is_golden, updated_at) VALUES (?, ?, ?, 1, ?, 1, datetime('now')) ON CONFLICT(guild_id, user_id, slot) DO UPDATE SET compost = 1, compost_bonus_pct = excluded.compost_bonus_pct, is_golden = 1, updated_at = datetime('now')"
      ).bind(guildId, userId, slot, bonusPct),
    );
  }
  try {
    await env.DB.batch(stmts);
  } catch (e) {
    console.error('[farm] diamond hoe batch compost error', e);
    return { ok: false, message: '一键沤肥失败，请稍后重试', composted: 0 };
  }
  return {
    ok: true,
    composted: slots.length,
    message: `一键沤肥完成：已将 ${slots.length} 块地的作物翻地沤肥，下一棵作物产量${preview.multiplierText || getFarmCompostMultiplierText(bonusPct)}（与金锄头一致），钻石锄头不消耗。`,
  };
}

/** 钻石锄头一键沤肥的二次确认界面（Discord）。 */
export async function buildDiamondCompostConfirmView(env: Env, guildId: string, userId: string): Promise<{ embeds: any[]; components: any[] }> {
  const preview = await getFarmDiamondHoeCompostPreview(env, guildId, userId);
  const backBtn = { type: 2, style: 2, label: '返回农场', custom_id: 'farm_refresh' };
  if (!preview.ok) {
    return {
      embeds: [{ title: '一键沤肥 · 钻石锄头', description: preview.message, color: FARM_SOIL_COLOR }],
      components: [{ type: 1, components: [backBtn] }],
    };
  }
  const slots = preview.slots || [];
  if (!slots.length) {
    return {
      embeds: [{ title: '一键沤肥 · 钻石锄头', description: '当前没有可一键沤肥的作物：\n需要处于花期或结果期、未巨大化、未受损（未枯死/未被摧毁/未被偷光），且该地块尚未沤肥。\n已有沤肥增益的地块、巨大化/极巨化作物的地块不会自动覆盖。', color: FARM_SOIL_COLOR }],
      components: [{ type: 1, components: [backBtn] }],
    };
  }
  const lines = [
    '钻石锄头：拥有后可一键把符合条件的自有作物翻地沤肥；使用前需要二次确认，钻石锄头不消耗。',
    '',
    `本次将一键沤肥：**${slots.length} 块地**（${slots.map((s) => `${s + 1}号地`).join('、')}）。`,
    '符合条件：正在花期或结果期、未巨大化、未受损（未枯死/未被摧毁/未被偷光），且这些地块当前都没有沤肥增益。',
    `沤肥倍率：与金锄头一致，下一棵作物产量 **${preview.multiplierText || getFarmCompostMultiplierText(preview.bonusPct || 0)}**（+${preview.bonusPct || 0}%）。`,
    '确认后将清空上述地块的当前作物并生成沤肥增益，不可撤销；钻石锄头本身不会被消耗。',
  ];
  const confirmBtn: any = { type: 2, style: 3, label: `确认一键沤肥（${slots.length}块）`.slice(0, 80), custom_id: 'farm_diamond_compost_confirm', emoji: { id: FARM_DIAMOND_HOE_EMOJI.diamondHoe.id, name: FARM_DIAMOND_HOE_EMOJI.diamondHoe.name } };
  return {
    embeds: [{ title: '一键沤肥 · 确认使用钻石锄头', description: lines.join('\n').slice(0, 4000), color: FARM_SOIL_COLOR }],
    components: [{ type: 1, components: [{ type: 2, style: 2, label: '取消', custom_id: 'farm_refresh' }, confirmBtn] }],
  };
}

/**
 * 小推车：一键采收所有已到结果期的自有作物（含可采收的巨大化/极巨化）。
 * 批量实现：一次加载田块/作物/buff/巨大化快照并纯计算采收计划，再用条件 DELETE 批量占位；
 * 只对真正删除成功的地块在一个奖励 batch 中统一入仓、发放雕像和清理 buff，不再逐块复用单株查询。
 */
export async function harvestAllFruitingFarmPlots(env: Env, guildId: string, userId: string): Promise<FarmActionResult & { harvested?: number }> {
  const [offline, hasMower, owner] = await Promise.all([
    isFarmerOffline(env.DB, guildId, userId),
    hasFarmToolKind(env, guildId, userId, 'MOWER').catch(() => false),
    getFarmPlayer(env.DB, guildId, userId).catch(() => null),
  ]);
  if (offline) return { ok: false, message: FARM_OFFLINE_BLOCK_MESSAGE };
  if (!hasMower) {
    return { ok: false, message: '还没有小推车，无法一键收割。可在 /供销社 查看农具。' };
  }
  if (!owner?.land) return { ok: false, message: '请先使用 /我的农场 认领土地' };
  const land = getFarmLand(owner.land) || FARM_LANDS[0];
  const now = Date.now();
  await ensureFarmWeather(env, guildId, now).catch(() => null);
  await processFarmGiantCandidates(env, guildId, userId, land, now).catch(() => null);
  const [plots, crops, buffs, giants] = await Promise.all([
    listFarmPlots(env.DB, guildId, userId),
    listFarmCrops(env.DB, guildId),
    listFarmPlotBuffs(env.DB, guildId, userId),
    listFarmGiants(env.DB, guildId, userId),
  ]);
  const cropMap = new Map<number, FarmCrop>();
  for (const c of crops) cropMap.set(Number(c.id), c);
  const buffMap = new Map<number, FarmPlotBuff>();
  for (const b of buffs) if (hasFarmCompostBuff(b) && Number.isInteger(Number(b.slot))) buffMap.set(Number(b.slot), b);
  const giantMap = new Map<number, FarmGiant>();
  for (const g of giants) giantMap.set(Number(g.id), g);

  const normalPlans: Array<{ plot: FarmPlot; slot: number; cropId: number; cropName: string; amount: number; consumeBuff: boolean }> = [];
  const giantPlans: Array<{ giantId: number; plots: FarmPlot[]; cropId: number; cropName: string; amount: number; goldKey: string; goldName: string; gmaxKey: string; gmaxName: string }> = [];
  const seenGiants = new Set<number>();
  const reasons = new Map<string, number>();
  const skip = (reason: string) => reasons.set(reason, (reasons.get(reason) || 0) + 1);
  for (const p of plots) {
    if (String(p.stolen_by || '').trim() || Number(p.weather_destroyed) === 1 || Number(p.dry_withered) === 1) continue;
    const crop = cropMap.get(Number(p.crop_id));
    if (!crop) continue;
    const giantId = Number(p.giant_id);
    if (giantId > 0) {
      if (seenGiants.has(giantId)) continue;
      seenGiants.add(giantId);
      const giant = giantMap.get(giantId);
      if (!giant) { skip('巨大化记录不存在，请返回农场刷新'); continue; }
      const gigantamax = Number(giant.is_gigantamax) === 1;
      const gold = !gigantamax && Number(giant.is_gold) === 1;
      const group = plots.filter((x) => Number(x.giant_id) === giantId).sort((a, b) => Number(a.slot) - Number(b.slot));
      const expectedCount = gigantamax ? 9 : 4;
      if (group.length !== expectedCount || group.some((x) => Number(x.crop_id) !== Number(crop.id) || Number(x.weather_destroyed) === 1 || Number(x.dry_withered) === 1 || String(x.stolen_by || '').trim())) {
        skip('巨大化作物状态异常，请刷新农场后再试');
        continue;
      }
      const multiplier = Number(giant.reward_multiplier) > 0 ? Number(giant.reward_multiplier) : (gigantamax ? FARM_GIGANTAMAX_MULTIPLIER : FARM_GIANT_MULTIPLIER);
      const amount = Math.max(1, Math.trunc(Number(giant.base_amount) || 0) * multiplier);
      const goldDef = gold ? getGoldenExhibitByCropName(crop.name) : undefined;
      const gmaxDef = gigantamax ? getGigantamaxDefByCropName(crop.name) : undefined;
      giantPlans.push({
        giantId,
        plots: group,
        cropId: Number(crop.id),
        cropName: crop.name,
        amount,
        goldKey: goldDef?.key || '',
        goldName: goldDef?.statueName || '',
        gmaxKey: gmaxDef?.key || '',
        gmaxName: gmaxDef?.statueName || '',
      });
      continue;
    }
    if (getFarmGrowthForPlot(crop, p, now, land).stageIndex < 3) continue;
    const compostPct = getFarmCompostBonusPct(buffMap.get(Number(p.slot)));
    const plotLand = getFarmPlotLandForCrop(p, land);
    const amount = getFarmHarvestAmount(crop, plotLand, {
      weedCount: getFarmEffectiveWeedCount(plotLand, p.weed_mask),
      weedBonusPct: parseFarmPlotLandSnapshot(p.land_snapshot).weedBonusPct ?? 10,
      compost: hasFarmCompostBuff(buffMap.get(Number(p.slot))),
      compostBonusPct: hasFarmCompostBuff(buffMap.get(Number(p.slot))) ? compostPct : undefined,
      weatherMultiplier: normalizeFarmWeatherHarvestMultiplier(p.weather_harvest_mult),
      fertilizerPct: Number(p.fert_yield_pct) || 0,
    });
    normalPlans.push({ plot: p, slot: Number(p.slot), cropId: Number(crop.id), cropName: crop.name, amount, consumeBuff: hasFarmCompostBuff(buffMap.get(Number(p.slot))) });
  }
  if (!normalPlans.length && !giantPlans.length && reasons.size === 0) {
    return { ok: false, message: '没有可一键收割的作物：当前没有已到结果期的自有作物。', harvested: 0 };
  }

  // 所有地块删除、仓库入账、buff 清理、雕像发放和巨大化记录删除放进同一个 D1 batch：
  // 每个计划都先以 id + state_version 条件删除占用实例，再用 changes() 紧邻原子入账，冲突则不产生任何奖励。
  const stmts: D1PreparedStatement[] = [];
  type DeleteTrack = { kind: 'normal' | 'giant'; index: number; expected: number; plan: typeof normalPlans[number] | typeof giantPlans[number] };
  const tracks: DeleteTrack[] = [];
  for (const plan of normalPlans) {
    const index = stmts.length;
    stmts.push(env.DB
      .prepare("DELETE FROM farm_plots WHERE id = ? AND guild_id = ? AND user_id = ? AND slot = ? AND crop_id = ? AND COALESCE(giant_id, 0) = 0 AND weather_destroyed = 0 AND dry_withered = 0 AND TRIM(COALESCE(stolen_by, '')) = '' AND COALESCE(state_version, 0) = ? RETURNING id")
      .bind(plan.plot.id, guildId, userId, plan.slot, plan.cropId, Math.max(0, Math.trunc(Number(plan.plot.state_version) || 0))));
    stmts.push(env.DB
      .prepare("INSERT INTO farm_inventory (guild_id, user_id, crop_id, quantity, updated_at) SELECT ?, ?, ?, ?, datetime('now') WHERE changes() = 1 ON CONFLICT(guild_id, user_id, crop_id) DO UPDATE SET quantity = MAX(0, farm_inventory.quantity + excluded.quantity), updated_at = datetime('now')")
      .bind(guildId, userId, plan.cropId, plan.amount));
    if (plan.consumeBuff) {
      stmts.push(env.DB
        .prepare('DELETE FROM farm_plot_buffs WHERE guild_id = ? AND user_id = ? AND slot = ? AND changes() = 1')
        .bind(guildId, userId, plan.slot));
    }
    tracks.push({ kind: 'normal', index, expected: 1, plan });
  }
  for (const plan of giantPlans) {
    const index = stmts.length;
    const ids = plan.plots.map((p) => Number(p.id));
    const matchClause = plan.plots.map(() => '(q.id = ? AND COALESCE(q.state_version, 0) = ? AND q.crop_id = ? AND COALESCE(q.giant_id, 0) = ? AND q.weather_destroyed = 0 AND q.dry_withered = 0 AND TRIM(COALESCE(q.stolen_by, \'\')) = \'\')').join(' OR ');
    const matchBinds: Array<number | string> = [];
    for (const p of plan.plots) matchBinds.push(Number(p.id), Math.max(0, Math.trunc(Number(p.state_version) || 0)), Number(p.crop_id), plan.giantId);
    const delSql = `DELETE FROM farm_plots
      WHERE guild_id = ? AND user_id = ? AND giant_id = ? AND id IN (${ids.map(() => '?').join(',')})
        AND EXISTS (SELECT 1 FROM farm_giants WHERE id = ? AND guild_id = ? AND user_id = ?)
        AND (SELECT COUNT(*) FROM farm_plots q WHERE q.guild_id = ? AND q.user_id = ? AND q.giant_id = ? AND (${matchClause})) = ?
      RETURNING id`;
    stmts.push(env.DB.prepare(delSql).bind(guildId, userId, plan.giantId, ...ids, plan.giantId, guildId, userId, guildId, userId, plan.giantId, ...matchBinds, plan.plots.length));
    stmts.push(env.DB
      .prepare("INSERT INTO farm_inventory (guild_id, user_id, crop_id, quantity, updated_at) SELECT ?, ?, ?, ?, datetime('now') WHERE changes() = ? ON CONFLICT(guild_id, user_id, crop_id) DO UPDATE SET quantity = MAX(0, farm_inventory.quantity + excluded.quantity), updated_at = datetime('now')")
      .bind(guildId, userId, plan.cropId, plan.amount, plan.plots.length));
    if (plan.goldKey) {
      stmts.push(env.DB
        .prepare("INSERT INTO farm_golden_statues (guild_id, user_id, statue_key, quantity, updated_at) SELECT ?, ?, ?, 1, datetime('now') WHERE changes() = 1 ON CONFLICT(guild_id, user_id, statue_key) DO UPDATE SET quantity = MAX(0, farm_golden_statues.quantity + excluded.quantity), updated_at = datetime('now')")
        .bind(guildId, userId, plan.goldKey));
    }
    if (plan.gmaxKey) {
      stmts.push(env.DB
        .prepare("INSERT INTO farm_gigantamax_statues (guild_id, user_id, statue_key, quantity, updated_at) SELECT ?, ?, ?, 1, datetime('now') WHERE changes() = 1 ON CONFLICT(guild_id, user_id, statue_key) DO UPDATE SET quantity = MAX(0, farm_gigantamax_statues.quantity + excluded.quantity), updated_at = datetime('now')")
        .bind(guildId, userId, plan.gmaxKey));
    }
    stmts.push(env.DB
      .prepare('DELETE FROM farm_giants WHERE id = ? AND guild_id = ? AND user_id = ? AND changes() = 1')
      .bind(plan.giantId, guildId, userId));
    stmts.push(env.DB
      .prepare(`DELETE FROM farm_plot_buffs WHERE guild_id = ? AND user_id = ? AND slot IN (${plan.plots.map(() => '?').join(',')}) AND changes() = 1`)
      .bind(guildId, userId, ...plan.plots.map((p) => Number(p.slot))));
    tracks.push({ kind: 'giant', index, expected: plan.plots.length, plan });
  }
  let batchResults: D1Result[] = [];
  if (stmts.length) {
    try {
      batchResults = await env.DB.batch(stmts);
    } catch (e) {
      console.error('[farm] harvest all atomic batch error', e);
      return { ok: false, message: '一键收割结算失败，本次未扣除任何作物，请稍后重试', harvested: 0 };
    }
  }
  const rewardByCrop = new Map<number, { cropId: number; cropName: string; amount: number }>();
  const addReward = (cropId: number, cropName: string, amount: number) => {
    const cur = rewardByCrop.get(cropId) || { cropId, cropName, amount: 0 };
    cur.amount += Math.max(0, Math.trunc(Number(amount) || 0));
    rewardByCrop.set(cropId, cur);
  };
  const statueNames: string[] = [];
  const goldCounts = new Map<string, number>();
  const gmaxCounts = new Map<string, number>();
  let harvested = 0;
  for (const track of tracks) {
    const deleted = farmD1Changes(batchResults[track.index]) >= track.expected;
    if (!deleted) {
      skip(track.kind === 'giant' ? '这株巨大化作物已经被采收或状态已变化' : '这块地已经被采收或状态已变化');
      continue;
    }
    const plan = track.plan;
    harvested++;
    addReward(plan.cropId, plan.cropName, plan.amount);
    if (track.kind === 'giant') {
      const gp = plan as typeof giantPlans[number];
      if (gp.goldKey) {
        statueNames.push(gp.goldName);
        goldCounts.set(gp.goldKey, (goldCounts.get(gp.goldKey) || 0) + 1);
      }
      if (gp.gmaxKey) {
        statueNames.push(gp.gmaxName);
        gmaxCounts.set(gp.gmaxKey, (gmaxCounts.get(gp.gmaxKey) || 0) + 1);
      }
    }
  }
  if (harvested <= 0) {
    const detail = Array.from(reasons.entries()).map(([reason, count]) => (count > 1 ? `${reason}（${count}株）` : reason)).join('；');
    return { ok: false, message: `一键收割失败${detail ? `：${detail}` : ''}`, harvested: 0 };
  }
  // 雕像计数仅用于文案；数据库增量和删除已经与地块占用在同一原子 batch 内完成。
  void goldCounts;
  void gmaxCounts;

  const harvestedByCropName = new Map<string, number>();
  for (const info of rewardByCrop.values()) {
    if (info.amount > 0) harvestedByCropName.set(info.cropName, (harvestedByCropName.get(info.cropName) || 0) + info.amount);
  }
  const fruitText = Array.from(harvestedByCropName.entries()).map(([name, amount]) => `${name} ×${amount}`).join('、') || '作物';
  const statueText = statueNames.length ? `；额外获得 ${statueNames.map((name) => `「${name}」×1`).join('、')}（已进入雕像仓库）` : '';
  const skipped = Array.from(reasons.values()).reduce((sum, n) => sum + n, 0);
  const reasonText = Array.from(reasons.entries()).map(([reason, count]) => (count > 1 ? `${reason}（${count}株）` : reason)).join('；');
  return {
    ok: true,
    harvested,
    message: `一键收割完成：已采收 ${harvested} 株结果期作物，共获得 ${fruitText}（已放入农场仓库）${statueText}${skipped ? `；另有 ${skipped} 株未采收（${reasonText}）` : ''}。`,
  };
}

/**
 * 屎盆子：选择一种自有肥料，一键给所有符合条件的自有作物各施用 1 份。
 * 批量实现：一次加载田块/作物/buff/极巨化配方快照，内存中完成全部资格判断与配方判断，
 * 一次性原子扣减 N 份肥料并批量写入所有目标；加速肥料统一在批量写入后结算干涸/巨大化一次。
 */
export async function fertilizeAllFarmPlots(env: Env, guildId: string, userId: string, itemId: number): Promise<FarmActionResult & { applied?: number }> {
  const [offline, hasBasin, owner] = await Promise.all([
    isFarmerOffline(env.DB, guildId, userId),
    hasFarmToolKind(env, guildId, userId, 'BASIN').catch(() => false),
    getFarmPlayer(env.DB, guildId, userId).catch(() => null),
  ]);
  if (offline) return { ok: false, message: FARM_OFFLINE_BLOCK_MESSAGE };
  if (!hasBasin) {
    return { ok: false, message: '还没有屎盆子，无法一键施肥。可在 /供销社 查看农具。' };
  }
  if (!owner?.land) return { ok: false, message: '请先使用 /我的农场 认领土地' };
  const fertilizerId = Math.trunc(Number(itemId) || 0);
  if (!(fertilizerId > 0)) return { ok: false, message: '请选择要使用的肥料类型' };
  const ownedBefore = await listOwnedFertilizers(env, guildId, userId).catch(() => [] as OwnedFarmFertilizer[]);
  const fertilizer = ownedBefore.find((it) => Number(it.item_id) === fertilizerId);
  if (!fertilizer) return { ok: false, message: '背包里没有这种肥料，无法一键施肥' };
  const label = `${fertilizer.emoji ? fertilizer.emoji + ' ' : ''}${fertilizer.name}`;
  const land = getFarmLand(owner.land) || FARM_LANDS[0];
  const now = Date.now();
  await ensureFarmWeather(env, guildId, now).catch(() => null);
  await processFarmGiantCandidates(env, guildId, userId, land, now, undefined, undefined, false).catch(() => null);
  const [plots, crops, buffs, rollsRes] = await Promise.all([
    listFarmPlots(env.DB, guildId, userId).catch(() => [] as FarmPlot[]),
    listFarmCrops(env.DB, guildId).catch(() => [] as FarmCrop[]),
    listFarmPlotBuffs(env.DB, guildId, userId).catch(() => [] as FarmPlotBuff[]),
    env.DB
      .prepare('SELECT block_key, crop_id, plot_ids FROM farm_gigantamax_rolls WHERE guild_id = ? AND user_id = ?')
      .bind(guildId, userId)
      .all<{ block_key: string; crop_id: number; plot_ids: string }>()
      .catch(() => ({ results: [] as Array<{ block_key: string; crop_id: number; plot_ids: string }> })),
  ]);
  if (!plots.length) return { ok: false, message: '没有可一键施肥的作物：你的农场里还没有作物。', applied: 0 };

  const cropMap = new Map<number, FarmCrop>();
  for (const c of crops) cropMap.set(Number(c.id), c);
  const plotMap = new Map<number, FarmPlot>();
  for (const p of plots) plotMap.set(Number(p.slot), p);
  const buffBySlot = new Map<number, FarmPlotBuff>();
  for (const b of buffs) buffBySlot.set(Number(b.slot), b);
  const rollByBlock = new Map<string, { crop_id: number; plot_ids: string }>();
  for (const r of rollsRes.results ?? []) rollByBlock.set(String(r.block_key), { crop_id: Number(r.crop_id), plot_ids: String(r.plot_ids) });

  const growthMinutes = Math.max(0, Math.trunc(Number(fertilizer.growth_minutes) || 0));
  const yieldPct = Math.max(0, Math.trunc(Number(fertilizer.yield_pct) || 0));
  const effectiveGrowthMinutes = getFarmFertilizerGrowthMinutes(land, growthMinutes);
  const ownedQuantity = Math.max(0, Math.trunc(Number(fertilizer.quantity) || 0));
  const reasons = new Map<string, number>();
  const skip = (reason: string) => reasons.set(reason, (reasons.get(reason) || 0) + 1);
  const plans: Array<{ slot: number; plotId: number; stateVersion: number; cropId: number; bit: number; gmaxRecipeOverride: boolean; events: string }> = [];
  const rawSeq = FARM_GIGANTAMAX_FERTILIZER_SEQUENCE;
  for (const plot of plots) {
    const slot = Number(plot.slot);
    if (Number(plot.giant_id) > 0) { skip('巨大化作物已合并为同一株并进入结果期，只能采收'); continue; }
    if (Number(plot.weather_destroyed) === 1) { skip('植物已被暴雨摧毁，请点击地块清理后重新种植'); continue; }
    const crop = cropMap.get(Number(plot.crop_id));
    if (!crop) { skip('这个作物的配置已被删除'); continue; }
    if (Number(plot.dry_withered) === 1) { skip('植物因干涸枯死，请点击地块清理后重新种植'); continue; }
    if (growthMinutes <= 0 && yieldPct <= 0) { skip('该肥料尚未配置效果'); continue; }
    const g = getFarmGrowthForPlot(crop, plot, now, land);
    const mask = Math.max(0, Math.trunc(Number(plot.fert_mask) || 0));
    const bit = 1 << g.stageIndex;
    const fertEvents = parseFarmFertBoostEvents(plot.fert_boost_events);
    const fertIds = fertEvents.map((e) => Number(e.itemId || 0));
    let gmaxRecipeOverride = false;
    if (fertIds.length < rawSeq.length && fertIds.every((id, i) => id === rawSeq[i]) && Number(fertilizerId) === Number(rawSeq[fertIds.length])) {
      const block = FARM_GIGANTAMAX_BLOCKS.find((b) => b.centerSlot === slot);
      if (block) {
        const ps = block.slots.map((s) => plotMap.get(s));
        if (ps.every((p) => p && Number(p.crop_id) === Number(plot.crop_id) && Number(p.giant_id) === 0 && Number(p.weather_destroyed) !== 1 && Number(p.dry_withered) !== 1)) {
          const rows = ps as FarmPlot[];
          const buffsReady = rows.every((p) => isGoldenFarmCompost(buffBySlot.get(Number(p.slot))));
          const allResult = rows.every((p) => getFarmGrowthForPlot(crop, p, now, land).stageIndex >= 3);
          if (buffsReady && allResult) {
            const signature = rows.map((p) => Number(p.id)).join(',');
            const usedRoll = rollByBlock.get(block.key);
            if (!usedRoll || Number(usedRoll.crop_id) !== Number(plot.crop_id) || String(usedRoll.plot_ids) !== signature) gmaxRecipeOverride = true;
          }
        }
      }
    }
    if (!gmaxRecipeOverride) {
      if (g.stageIndex >= 3) { skip('结果期不能再使用肥料了'); continue; }
      if (mask & bit) { skip('当前生长阶段已经使用过肥料了（每个阶段仅可使用一次任意肥料）'); continue; }
    }
    // 与旧逐块逻辑一致：库存用完后，遇到下一个本来符合条件的地块就停止判断后续地块。
    if (plans.length >= ownedQuantity) break;
    const newEvents = fertEvents.slice();
    if (effectiveGrowthMinutes > 0) newEvents.push({ at: now, minutes: effectiveGrowthMinutes, itemId: fertilizerId });
    newEvents.sort((a, b) => a.at - b.at);
    plans.push({ slot, plotId: Number(plot.id), stateVersion: Math.max(0, Math.trunc(Number(plot.state_version) || 0)), cropId: Number(plot.crop_id), bit, gmaxRecipeOverride, events: JSON.stringify(newEvents) });
  }
  if (!plans.length) {
    const reasonText = Array.from(reasons.entries()).map(([reason, count]) => (count > 1 ? `${reason}（${count}块）` : reason)).join('；');
    return { ok: false, applied: 0, message: `没有可一键施肥的作物${reasonText ? `：${reasonText}` : `（背包里已没有 ${label}）`}。` };
  }

  // 每块地的“按 id+state_version 写入效果 → changes()=1 才扣 1 份肥料”成对放进同一个 batch；
  // 并发冲突不扣库存，全部提交失败则整体回滚，不依赖事后退款。
  const stmts: D1PreparedStatement[] = [];
  const updateIndexes: number[] = [];
  for (const plan of plans) {
    updateIndexes.push(stmts.length);
    const base = "UPDATE farm_plots SET fert_mask = fert_mask | ?, fert_yield_pct = fert_yield_pct + ?, fert_boost_events = ?, state_version = COALESCE(state_version, 0) + 1, updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND user_id = ? AND crop_id = ? AND COALESCE(state_version, 0) = ? AND COALESCE(giant_id, 0) = 0 AND weather_destroyed = 0 AND dry_withered = 0 AND EXISTS (SELECT 1 FROM farm_tool_inventory i WHERE i.guild_id = ? AND i.user_id = ? AND i.item_id = ? AND i.quantity > 0)";
    stmts.push(plan.gmaxRecipeOverride
      ? env.DB.prepare(base).bind(plan.bit, yieldPct, plan.events, plan.plotId, guildId, userId, plan.cropId, plan.stateVersion, guildId, userId, fertilizerId)
      : env.DB.prepare(`${base} AND (fert_mask & ?) = 0`).bind(plan.bit, yieldPct, plan.events, plan.plotId, guildId, userId, plan.cropId, plan.stateVersion, guildId, userId, fertilizerId, plan.bit));
    stmts.push(env.DB
      .prepare("UPDATE farm_tool_inventory SET quantity = quantity - 1, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND item_id = ? AND quantity > 0 AND changes() = 1")
      .bind(guildId, userId, fertilizerId));
  }
  let applied = 0;
  const appliedPlans: typeof plans = [];
  try {
    const results = await env.DB.batch(stmts);
    for (let i = 0; i < plans.length; i++) {
      const changed = farmD1Changes(results[updateIndexes[i]]) > 0;
      if (changed) {
        applied++;
        appliedPlans.push(plans[i]);
      } else {
        skip('操作时地块状态已变化');
      }
    }
  } catch (e) {
    console.error('[farm] basin batch fertilize error', e);
    return { ok: false, applied: 0, message: '一键施肥失败，请稍后重试' };
  }
  // 加速肥料可能跨阶段/改变巨大化条件；按确认后的规则：批量写入后统一结算一次干涸与巨大化。
  if (applied > 0 && appliedPlans.some((p) => effectiveGrowthMinutes > 0 || p.gmaxRecipeOverride)) {
    await processFarmGiantCandidates(env, guildId, userId, land, Date.now(), undefined, undefined, false).catch(() => null);
  }
  const ownedAfter = await listOwnedFertilizers(env, guildId, userId).catch(() => [] as OwnedFarmFertilizer[]);
  const remaining = Number(ownedAfter.find((it) => Number(it.item_id) === fertilizerId)?.quantity || 0);
  const skipped = Array.from(reasons.values()).reduce((sum, n) => sum + n, 0);
  const reasonText = Array.from(reasons.entries()).map(([reason, count]) => (count > 1 ? `${reason}（${count}块）` : reason)).join('；');
  if (applied <= 0) {
    return { ok: false, applied: 0, message: `没有可一键施肥的作物${reasonText ? `：${reasonText}` : `（背包里已没有 ${label}）`}。` };
  }
  return {
    ok: true,
    applied,
    message: `一键施肥完成：已为 ${applied} 块地的作物各施用 ${label} ×1，背包剩余 ×${remaining}${skipped ? `；另有 ${skipped} 块地按规则跳过（${reasonText}）` : ''}。`,
  };
}

/**
 * 种子袋：选择一种已拥有且已启用的作物种子，一键在所有空地上播种，直到空地或种子用尽。
 * 每块地仍复用 plantFarmCropWithSeed 的扣种、占位、失败退种与落地快照规则；持有即用、不消耗。
 */
export async function plantAllEmptyFarmPlots(env: Env, guildId: string, userId: string, cropId: number): Promise<FarmActionResult & { planted?: number }> {
  const [offline, hasBag, owner] = await Promise.all([
    isFarmerOffline(env.DB, guildId, userId),
    hasFarmToolKind(env, guildId, userId, 'SEED_BAG').catch(() => false),
    getFarmPlayer(env.DB, guildId, userId).catch(() => null),
  ]);
  if (offline) return { ok: false, message: FARM_OFFLINE_BLOCK_MESSAGE };
  if (!hasBag) {
    return { ok: false, message: '还没有种子袋，无法一键播种。可在 /供销社 查看农具。' };
  }
  if (!owner?.land) return { ok: false, message: '请先使用 /我的农场 认领土地' };
  const cid = Math.trunc(Number(cropId) || 0);
  const crop = cid > 0 ? await getFarmCrop(env.DB, guildId, cid).catch(() => null) : null;
  if (!crop || Number(crop.enabled) !== 1) return { ok: false, message: '请选择已启用的作物种子' };
  const [plots, seedRows] = await Promise.all([
    listFarmPlots(env.DB, guildId, userId),
    listFarmSeeds(env.DB, guildId, userId),
  ]);
  const occupied = new Set(plots.map((p) => Number(p.slot)));
  const emptySlots: number[] = [];
  for (let slot = 0; slot < FARM_SLOT_COUNT; slot++) if (!occupied.has(slot)) emptySlots.push(slot);
  if (!emptySlots.length) return { ok: false, message: '没有可一键播种的空地：12 块地都已有作物或待清理。', planted: 0 };
  const available = Number(seedRows.find((r) => Number(r.crop_id) === cid)?.quantity || 0);
  if (available <= 0) return { ok: false, message: `没有「${crop.name}」种子了，请先到 /供销社 购买。`, planted: 0 };
  const cfg = await getFarmGameConfig(env.DB, guildId);
  const plantedLand = applyFarmLandTuning(getFarmLand(owner.land) || FARM_LANDS[0], cfg);
  const landSnapshot = makeFarmPlotLandSnapshot(plantedLand, cfg.weedBonusPct, cfg.dryGrowthRatePct);
  // 每个槽位的“占位插入 + 成功后才扣 1 粒”成对放入同一个 D1 batch：
  // 并发占用/种子不足时插入 changes()=0，紧邻的扣种语句不执行；全部成功/失败原子提交，不依赖退款。
  const stmts: D1PreparedStatement[] = [];
  const insertIndexes: number[] = [];
  for (const slot of emptySlots) {
    insertIndexes.push(stmts.length);
    stmts.push(env.DB
      .prepare("INSERT INTO farm_plots (guild_id, user_id, slot, crop_id, planted_at, updated_at, land_snapshot) SELECT ?, ?, ?, ?, datetime('now'), datetime('now'), ? FROM farm_seeds WHERE guild_id = ? AND user_id = ? AND crop_id = ? AND quantity > 0 ON CONFLICT(guild_id, user_id, slot) DO NOTHING")
      .bind(guildId, userId, slot, cid, landSnapshot, guildId, userId, cid));
    stmts.push(env.DB
      .prepare("UPDATE farm_seeds SET quantity = quantity - 1, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND crop_id = ? AND quantity > 0 AND changes() = 1")
      .bind(guildId, userId, cid));
  }
  const reasons = new Map<string, number>();
  let planted = 0;
  try {
    const results = await env.DB.batch(stmts);
    for (const index of insertIndexes) {
      if (farmD1Changes(results[index]) > 0) planted++;
    }
  } catch (e) {
    console.error('[farm] seed bag batch plant error', e);
    return { ok: false, planted: 0, message: '一键播种失败，请稍后重试' };
  }
  const failedCount = insertIndexes.length - planted;
  if (failedCount > 0) reasons.set('这块地已经有作物了或种子已用完', failedCount);
  if (planted > 0) await onFarmCropPlanted(env, guildId, userId, cid).catch(() => '');
  const seedLeftRow = await env.DB.prepare('SELECT quantity FROM farm_seeds WHERE guild_id = ? AND user_id = ? AND crop_id = ?').bind(guildId, userId, cid).first<{ quantity: number }>();
  const remaining = Math.max(0, Number(seedLeftRow?.quantity || 0));
  const reasonText = Array.from(reasons.entries()).map(([reason, count]) => (count > 1 ? `${reason}（${count}块）` : reason)).join('；');
  if (planted <= 0) {
    return { ok: false, planted: 0, message: `一键播种失败${reasonText ? `：${reasonText}` : '，请稍后重试'}。` };
  }
  const unplanted = Math.max(0, emptySlots.length - planted);
  return {
    ok: true,
    planted,
    message: `一键播种完成：已在 ${planted} 块空地上种下「${crop.name}」，消耗 ${planted} 粒种子，剩余 ×${remaining}${unplanted ? `；还有 ${unplanted} 块空地${available < emptySlots.length ? '（种子不足）' : '未种植'}` : ''}${reasonText ? `；${reasonText}` : ''}。`,
  };
}

/** 种子袋：选择要一键播种的种子类型（仅显示已启用作物且背包中数量 > 0 的种子）。 */
export async function buildFarmSeedBagMenu(env: Env, guildId: string, userId: string): Promise<{ embeds: any[]; components: any[] }> {
  const [crops, seedRows] = await Promise.all([
    listFarmCrops(env.DB, guildId).catch(() => [] as FarmCrop[]),
    listFarmSeeds(env.DB, guildId, userId).catch(() => [] as Array<{ crop_id: number; quantity: number }>),
  ]);
  const cropMap = new Map<number, FarmCrop>();
  for (const c of crops) if (Number(c.enabled) === 1) cropMap.set(Number(c.id), c);
  const owned = seedRows
    .map((r) => ({ crop: cropMap.get(Number(r.crop_id)), quantity: Number(r.quantity) || 0 }))
    .filter((x): x is { crop: FarmCrop; quantity: number } => !!x.crop && x.quantity > 0);
  const lines = [
    '选择要播撒的种子：将依次种在全部空地上，每块空地消耗 1 粒对应种子，直到空地或种子用尽。',
    '种子袋永久持有、不消耗；该操作不会动已有作物或待清理的地块。',
  ];
  if (!owned.length) lines.push('', '你当前没有可一键播种的种子（仅列出已启用作物且数量大于 0 的种子），请先到 /供销社 购买。');
  const embed = { title: '一键播种 · 选择种子类型', description: lines.join('\n').slice(0, 4000), color: FARM_SOIL_COLOR };
  const components: any[] = [];
  // 4 个按钮一行，最多 4 行种子 + 1 行返回 = Discord 组件上限 5 行
  const list = owned.slice(0, 16);
  for (let i = 0; i < list.length; i += 4) {
    components.push({
      type: 1,
      components: list.slice(i, i + 4).map((x) => {
        const btn: any = { type: 2, style: 2, label: `一键播种：${x.crop.name}（${x.quantity}粒）`.slice(0, 80), custom_id: `farm_seedbag_all:${x.crop.id}` };
        const emoji = parseFarmCustomEmoji(x.crop.emoji || '');
        if (emoji) btn.emoji = emoji;
        return btn;
      }),
    });
  }
  components.push({ type: 1, components: [{ type: 2, style: 2, label: '返回农场', custom_id: 'farm_refresh' }] });
  return { embeds: [embed], components };
}

/** 屎盆子：选择要一键施用的肥料（仅显示背包中数量 > 0 的肥料商品）。 */
export async function buildFarmBasinMenu(env: Env, guildId: string, userId: string): Promise<{ embeds: any[]; components: any[] }> {
  await ensureDailyRedFertilizerGrant(env, guildId, userId).catch(() => null);
  const [owner, owned] = await Promise.all([
    getFarmPlayer(env.DB, guildId, userId).catch(() => null),
    listOwnedFertilizers(env, guildId, userId).catch(() => [] as OwnedFarmFertilizer[]),
  ]);
  const land = getFarmLand(owner?.land || '') || FARM_LANDS[0];
  const lines = [
    '选择要批量施用的肥料：将依次给每块可施肥的自有作物使用 1 份所选肥料，肥料不足时自动停止。',
    '仍遵守每阶段仅能使用一次任意肥料、结果期不可用、巨大化作物只能采收的规则；极巨化配方中心格只接受其下一步所需肥料。',
    '屎盆子永久持有、不消耗；只有实际成功施肥的地块才会消耗 1 份对应肥料。',
  ];
  if (!owned.length) lines.push('', '你当前没有可用肥料，请先到 /供销社 购买。');
  else {
    lines.push('');
    owned.forEach((it) => {
      lines.push(`- ${it.emoji ? it.emoji + ' ' : ''}${it.name}（持有 ×${it.quantity}）— ${fertEffectText(getFarmFertilizerGrowthMinutes(land, it.growth_minutes), it.yield_pct)}`);
    });
    if (land.fertilizerGrowthMultiplier !== 1) lines.push(`当前土地：${land.name} · 肥料加速生长效果为 ${land.fertilizerGrowthMultiplier === 0.25 ? '1/4' : `${land.fertilizerGrowthMultiplier} 倍`}，产量提升不变。`);
  }
  const embed = { title: '一键施肥 · 选择肥料类型', description: lines.join('\n').slice(0, 4000), color: FARM_SOIL_COLOR };
  const components: any[] = [];
  // 4 个按钮一行，最多 4 行肥料 + 1 行返回 = Discord 组件上限 5 行
  const list = owned.slice(0, 16);
  for (let i = 0; i < list.length; i += 4) {
    components.push({
      type: 1,
      components: list.slice(i, i + 4).map((it) => {
        const btn: any = { type: 2, style: 2, label: `施肥全部：${it.name}（×${it.quantity}）`.slice(0, 80), custom_id: `farm_basin_all:${it.item_id}` };
        const emoji = parseFarmCustomEmoji(it.emoji || '');
        if (emoji) btn.emoji = emoji;
        return btn;
      }),
    });
  }
  components.push({ type: 1, components: [{ type: 2, style: 2, label: '返回农场', custom_id: 'farm_refresh' }] });
  return { embeds: [embed], components };
}

export interface FarmToolInventoryRow {
  item_id: number;
  quantity: number;
}

export async function addFarmToolInventory(db: D1Database, guildId: string, userId: string, itemId: number, delta: number): Promise<number> {
  const d = Math.trunc(Number(delta) || 0);
  const row = await db
    .prepare("INSERT INTO farm_tool_inventory (guild_id, user_id, item_id, quantity, updated_at) VALUES (?, ?, ?, MAX(0, ?), datetime('now')) ON CONFLICT(guild_id, user_id, item_id) DO UPDATE SET quantity = MAX(0, quantity + ?), updated_at = datetime('now') RETURNING quantity")
    .bind(guildId, userId, itemId, d, d)
    .first<{ quantity: number }>();
  return Number(row?.quantity ?? 0);
}

export async function listFarmToolInventory(db: D1Database, guildId: string, userId: string): Promise<FarmToolInventoryRow[]> {
  const r = await db
    .prepare('SELECT item_id, quantity FROM farm_tool_inventory WHERE guild_id = ? AND user_id = ? AND quantity > 0 ORDER BY item_id ASC')
    .bind(guildId, userId)
    .all<FarmToolInventoryRow>();
  return r.results ?? [];
}

export interface OwnedFarmFertilizer {
  item_id: number;
  quantity: number;
  name: string;
  emoji: string;
  growth_minutes: number;
  yield_pct: number;
}

/** 用户背包里可用的肥料（关联农场商店 FARM_TOOL / FERTILIZER 商品，按商品排序） */
export async function listOwnedFertilizers(env: Env, guildId: string, userId: string): Promise<OwnedFarmFertilizer[]> {
  const r = await env.DB
    .prepare(
      `SELECT inv.item_id AS item_id, inv.quantity AS quantity, i.name AS name, i.tool_emoji AS emoji, i.tool_growth_minutes AS growth_minutes, i.tool_yield_pct AS yield_pct
         FROM farm_tool_inventory inv
         JOIN seniority_shop_items i ON i.id = inv.item_id
        WHERE inv.guild_id = ? AND inv.user_id = ? AND inv.quantity > 0
          AND i.guild_id = ? AND i.shop_key = 'farm' AND i.item_type = 'FARM_TOOL' AND i.tool_kind = 'FERTILIZER'
        ORDER BY i.sort_order ASC, i.id ASC`
    )
    .bind(guildId, userId, guildId)
    .all<OwnedFarmFertilizer>();
  return (r.results ?? []).map((x) => ({
    item_id: Number(x.item_id),
    quantity: Number(x.quantity) || 0,
    name: String(x.name || ''),
    emoji: String(x.emoji || ''),
    growth_minutes: Math.max(0, Math.trunc(Number(x.growth_minutes) || 0)),
    yield_pct: Math.max(0, Math.trunc(Number(x.yield_pct) || 0)),
  }));
}

function fertEffectText(growthMinutes: number, yieldPct: number): string {
  const parts: string[] = [];
  if (growthMinutes > 0) parts.push(`生长增快 ${growthMinutes} 分钟`);
  if (yieldPct > 0) parts.push(`产量提升 ${yieldPct}%`);
  return parts.length ? parts.join(' · ') : '未配置效果';
}

/**
 * 对指定地块使用一个肥料：消耗背包 1 个，每个生长阶段仅可使用一次任意肥料；结果期不可用。
 * - 生长增快 x 分钟：按基础生长分钟直接跳过进度，可跨阶段
 * - 产量提升 x%：累加到该作物 final 产量加成（加法叠加）
 */
/**
 * 网页/界面提示用纯函数：只使用调用方已经读取的地块、作物、沤肥加成与判定记录计算
 * 极巨化配方下一环肥料（28→29→30）。不发任何 D1 查询，非合格中心格返回 null。
 */
export function getFarmGigantamaxNextFertilizerFromState(
  slot: number,
  plots: FarmPlot[],
  crops: FarmCrop[],
  buffPctBySlot: ArrayLike<number>,
  rolls: Array<{ block_key: string; crop_id: number; plot_ids: string }>,
  land: FarmLandDef,
  nowMs: number = Date.now(),
  buffGoldenBySlot?: ArrayLike<number>
): number | null {
  const block = FARM_GIGANTAMAX_BLOCKS.find((b) => b.centerSlot === slot);
  if (!block) return null;
  const plotMap = new Map<number, FarmPlot>();
  for (const p of plots) plotMap.set(Number(p.slot), p);
  const ps = block.slots.map((s) => plotMap.get(s));
  if (ps.some((p) => !p)) return null;
  const group = ps as FarmPlot[];
  const cropId = Number(group[0].crop_id);
  if (!group.every((p) => Number(p.crop_id) === cropId && Number(p.giant_id) === 0 && Number(p.weather_destroyed) !== 1 && Number(p.dry_withered) !== 1)) return null;
  const crop = crops.find((c) => Number(c.id) === cropId);
  if (!crop || !getGigantamaxDefByCropName(crop.name)) return null;
  if (!group.every((p) => buffGoldenBySlot ? Number(buffGoldenBySlot[Number(p.slot)] || 0) === 1 : Number(buffPctBySlot[Number(p.slot)] || 0) === FARM_GOLD_HOE_COMPOST_PCT)) return null;
  const allResult = group.every((p) => getFarmGrowthForPlot(crop, p, nowMs, land).stageIndex >= 3);
  if (!allResult) return null;
  const center = group.find((p) => Number(p.slot) === slot)!;
  const ids = parseFarmFertBoostEvents(center.fert_boost_events).map((e) => Number(e.itemId || 0));
  const seq = FARM_GIGANTAMAX_FERTILIZER_SEQUENCE;
  if (ids.length >= seq.length || !ids.every((id, i) => id === seq[i])) return null;
  const signature = group.map((p) => Number(p.id)).join(',');
  const used = rolls.find((r) => String(r.block_key) === block.key);
  if (used && Number(used.crop_id) === cropId && String(used.plot_ids) === signature) return null;
  return Number(seq[ids.length]);
}

/** Discord 菜单等无预加载上下文的入口：批量读取一次状态后复用纯函数计算。 */
export async function getFarmGigantamaxNextFertilizer(env: Env, guildId: string, userId: string, slot: number): Promise<number | null> {
  try {
    if (!FARM_GIGANTAMAX_BLOCKS.some((b) => b.centerSlot === slot)) return null;
    const [plots, owner, crops, buffRows, rollsRes] = await Promise.all([
      listFarmPlots(env.DB, guildId, userId).catch(() => [] as FarmPlot[]),
      getFarmPlayer(env.DB, guildId, userId).catch(() => null),
      listFarmCrops(env.DB, guildId).catch(() => [] as FarmCrop[]),
      listFarmPlotBuffs(env.DB, guildId, userId).catch(() => [] as FarmPlotBuff[]),
      env.DB.prepare('SELECT block_key, crop_id, plot_ids FROM farm_gigantamax_rolls WHERE guild_id = ? AND user_id = ?').bind(guildId, userId).all<{ block_key: string; crop_id: number; plot_ids: string }>().catch(() => ({ results: [] as Array<{ block_key: string; crop_id: number; plot_ids: string }> })),
    ]);
    if (!owner?.land) return null;
    const buffPct = Array.from({ length: FARM_SLOT_COUNT }, () => 0);
    const buffGolden = Array.from({ length: FARM_SLOT_COUNT }, () => 0);
    for (const b of buffRows) { buffPct[Number(b.slot)] = getFarmCompostBonusPct(b); buffGolden[Number(b.slot)] = isGoldenFarmCompost(b) ? 1 : 0; }
    return getFarmGigantamaxNextFertilizerFromState(slot, plots, crops, buffPct, rollsRes.results ?? [], getFarmLand(owner.land) || FARM_LANDS[0], Date.now(), buffGolden);
  } catch { return null; }
}

export interface FarmFertilizerUseContext {
  owner?: FarmPlayer | null;
  crops?: FarmCrop[];
  item?: { id: number; name: string; tool_emoji: string; tool_growth_minutes: number; tool_yield_pct: number } | null;
  /** 批量入口已检查离线与天气，逐块复用规则时跳过重复公共查询 */
  skipOfflineCheck?: boolean;
  skipWeather?: boolean;
  /** 批量入口已在循环前完成过巨大化/干涸预检 */
  skipProcess?: boolean;
}

export async function useFarmFertilizer(env: Env, guildId: string, userId: string, slot: number, itemId: number, fertilizerUserId: string = userId, opts?: FarmFertilizerUseContext): Promise<{ ok: boolean; message: string }> {
  const [offline, , owner] = await Promise.all([
    opts?.skipOfflineCheck ? Promise.resolve(false) : isFarmerOffline(env.DB, guildId, userId),
    opts?.skipWeather ? Promise.resolve(null) : ensureFarmWeather(env, guildId).catch(() => null),
    opts?.owner !== undefined ? Promise.resolve(opts.owner) : getFarmPlayer(env.DB, guildId, userId),
  ]);
  if (offline) return { ok: false, message: FARM_OFFLINE_BLOCK_MESSAGE };
  const land = getFarmLand(owner?.land || '') || FARM_LANDS[0];
  const now = Date.now();
  if (!opts?.skipProcess) await processFarmGiantCandidates(env, guildId, userId, land, now, undefined, undefined, false).catch(() => null);
  const plot = await getFarmPlot(env.DB, guildId, userId, slot);
  if (!plot) return { ok: false, message: '这块地没有作物' };
  if (Number(plot.giant_id) > 0) return { ok: false, message: '巨大化作物已合并为同一株并进入结果期，只能采收' };
  if (Number(plot.weather_destroyed) === 1) return { ok: false, message: '植物已被暴雨摧毁，请点击地块清理后重新种植' };
  const crop = opts?.crops !== undefined
    ? opts.crops.find((c) => Number(c.id) === Number(plot.crop_id)) || null
    : await getFarmCrop(env.DB, guildId, plot.crop_id);
  if (!crop) return { ok: false, message: '这个作物的配置已被删除' };
  if (Number(plot.dry_withered) === 1) return { ok: false, message: '植物因干涸枯死，请点击地块清理后重新种植' };
  const item = opts?.item !== undefined
    ? opts.item
    : await env.DB
      .prepare("SELECT id, name, tool_emoji, tool_growth_minutes, tool_yield_pct FROM seniority_shop_items WHERE id = ? AND guild_id = ? AND shop_key = 'farm' AND item_type = 'FARM_TOOL' AND tool_kind = 'FERTILIZER'")
      .bind(itemId, guildId)
      .first<{ id: number; name: string; tool_emoji: string; tool_growth_minutes: number; tool_yield_pct: number }>();
  if (!item) return { ok: false, message: '找不到该肥料商品' };
  const growthMinutes = Math.max(0, Math.trunc(Number(item.tool_growth_minutes) || 0));
  const yieldPct = Math.max(0, Math.trunc(Number(item.tool_yield_pct) || 0));
  const effectiveGrowthMinutes = getFarmFertilizerGrowthMinutes(land, growthMinutes);
  if (growthMinutes <= 0 && yieldPct <= 0) return { ok: false, message: '该肥料尚未配置效果' };

  const waterTimes = parseFarmWaterTimes(plot.water_times);
  const fertEvents = parseFarmFertBoostEvents(plot.fert_boost_events);
  const g = getFarmGrowthForPlot(crop, plot, now, land);
  const mask = Math.max(0, Math.trunc(Number(plot.fert_mask) || 0));
  const bit = 1 << g.stageIndex;
  // 极巨化配方专用通道：九格同种、全部结果、全部金锄头满额沤肥时，
  // 仅中心格可按普通(28)→高级(29)→金坷垃(30)顺序接受这三种肥料，不受常规阶段/每阶段一次限制。
  const fertIds = fertEvents.map((e) => Number(e.itemId || 0));
  const seq = FARM_GIGANTAMAX_FERTILIZER_SEQUENCE;
  let gmaxRecipeOverride = false;
  if (fertIds.length < seq.length && fertIds.every((id, i) => id === seq[i]) && Number(itemId) === Number(seq[fertIds.length])) {
    const block = FARM_GIGANTAMAX_BLOCKS.find((b) => b.centerSlot === slot);
    if (block) {
      const rows = await Promise.all(block.slots.map((s) => getFarmPlot(env.DB, guildId, userId, s).catch(() => null)));
      if (rows.every((p) => p && Number(p.crop_id) === Number(plot.crop_id) && Number(p.giant_id) === 0 && Number(p.weather_destroyed) !== 1 && Number(p.dry_withered) !== 1)) {
        const ps = rows as FarmPlot[];
        const buffs = await Promise.all(ps.map((p) => getFarmPlotBuff(env.DB, guildId, userId, Number(p.slot)).catch(() => null)));
        const buffsReady = buffs.every((b) => isGoldenFarmCompost(b));
        const allResult = ps.every((p) => getFarmGrowthForPlot(crop, p, now, land).stageIndex >= 3);
        if (buffsReady && allResult) {
          const signature = ps.map((p) => Number(p.id)).join(',');
          const usedRoll = await env.DB.prepare('SELECT crop_id, plot_ids FROM farm_gigantamax_rolls WHERE guild_id = ? AND user_id = ? AND block_key = ?').bind(guildId, userId, block.key).first<{ crop_id: number; plot_ids: string }>().catch(() => null);
          if (!usedRoll || Number(usedRoll.crop_id) !== Number(plot.crop_id) || String(usedRoll.plot_ids) !== signature) gmaxRecipeOverride = true;
        }
      }
    }
  }
  if (!gmaxRecipeOverride) {
    if (g.stageIndex >= 3) return { ok: false, message: '结果期不能再使用肥料了' };
    if (mask & bit) return { ok: false, message: '当前生长阶段已经使用过肥料了（每个阶段仅可使用一次任意肥料）' };
  }

  if (effectiveGrowthMinutes > 0) fertEvents.push({ at: now, minutes: effectiveGrowthMinutes, itemId });
  const newEvents = fertEvents.sort((a, b) => a.at - b.at);
  // 同一个 D1 batch：先以 plot.id + state_version 和背包数量条件写入效果，changes()=1 才扣 1 份肥料。
  // 并发导致阶段/实例变化或库存耗尽时不改地块也不扣肥；数据库异常则整批回滚。
  const version = Math.max(0, Math.trunc(Number(plot.state_version) || 0));
  const baseUpdate = "UPDATE farm_plots SET fert_mask = fert_mask | ?, fert_yield_pct = fert_yield_pct + ?, fert_boost_events = ?, state_version = COALESCE(state_version, 0) + 1, updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND user_id = ? AND COALESCE(state_version, 0) = ? AND COALESCE(giant_id, 0) = 0 AND weather_destroyed = 0 AND dry_withered = 0 AND EXISTS (SELECT 1 FROM farm_tool_inventory i WHERE i.guild_id = ? AND i.user_id = ? AND i.item_id = ? AND i.quantity > 0)";
  const updateStmt = gmaxRecipeOverride
    ? env.DB.prepare(baseUpdate).bind(bit, yieldPct, JSON.stringify(newEvents), plot.id, guildId, userId, version, guildId, fertilizerUserId, itemId)
    : env.DB.prepare(`${baseUpdate} AND (fert_mask & ?) = 0`).bind(bit, yieldPct, JSON.stringify(newEvents), plot.id, guildId, userId, version, guildId, fertilizerUserId, itemId, bit);
  const consumeStmt = env.DB
    .prepare("UPDATE farm_tool_inventory SET quantity = quantity - 1, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND item_id = ? AND quantity > 0 AND changes() = 1")
    .bind(guildId, fertilizerUserId, itemId);
  let fertResults: D1Result[];
  try {
    fertResults = await env.DB.batch([updateStmt, consumeStmt]);
  } catch (e) {
    console.error('[farm] single fertilize atomic error', e);
    return { ok: false, message: '施肥失败，本次未扣肥料，请稍后重试' };
  }
  if (farmD1Changes(fertResults[0]) < 1) {
    return { ok: false, message: '当前生长阶段已经使用过肥料、地块状态变化或背包里没有这种肥料了' };
  }
  const em = String(item.tool_emoji || '').trim();
  const label = `${em ? em + ' ' : ''}${item.name}`;
  // 只有加速生长肥料会让作物跨阶段；纯增产肥料不重读地块、不重复全田扫描。
  let formedPlot: FarmPlot | null = plot;
  if (effectiveGrowthMinutes > 0) {
    // 肥料可能让作物在干涸状态下跨阶段，立刻结算干涸扣产（不会枯死）
    const freshAfter = await getFarmPlot(env.DB, guildId, userId, slot).catch(() => null);
    if (freshAfter) {
      await processFarmDroughtForPlot(env, freshAfter, land, crop, Date.now()).catch(() => null);
      formedPlot = freshAfter;
    }
  }
  // 生长跨阶段或极巨化配方完成后才需要立即检测巨大化/金化
  if (effectiveGrowthMinutes > 0 || gmaxRecipeOverride) {
    await processFarmGiantCandidates(env, guildId, userId, land, Date.now(), opts?.crops, undefined, false).catch(() => null);
    formedPlot = await getFarmPlot(env.DB, guildId, userId, slot).catch(() => formedPlot);
  }
  let giantNote = '';
  const formedGiant = formedPlot && Number(formedPlot.giant_id) > 0 ? await getFarmGiantById(env.DB, guildId, userId, Number(formedPlot.giant_id)).catch(() => null) : null;
  const gmaxRoll = gmaxRecipeOverride && Number(itemId) === seq[seq.length - 1]
    ? await env.DB.prepare('SELECT success FROM farm_gigantamax_rolls WHERE guild_id = ? AND user_id = ? AND center_slot = ?').bind(guildId, userId, slot).first<{ success: number }>().catch(() => null)
    : null;
  if (gmaxRecipeOverride && Number(itemId) === seq[seq.length - 1] && gmaxRoll && Number(gmaxRoll.success) !== 1) {
    const cfg = await getFarmGameConfig(env.DB, guildId).catch(() => null);
    const chancePct = Number.isFinite(Number(cfg?.gigantamaxChancePct)) ? Number(cfg?.gigantamaxChancePct) : FARM_GIGANTAMAX_CHANCE_PCT;
    const missedText = `极巨化判定未成功（本次${chancePct}%未命中）`;
    if (formedGiant && Number(formedGiant.is_gigantamax) !== 1) {
      giantNote = formedGiant.is_gold
        ? `\n${missedText}，本批不可重试；九格已释放，并继续按普通/金化规则判定，四格已保底形成金巨大化作物。`
        : `\n${missedText}，本批不可重试；九格已释放，并继续按普通/金化规则判定，四格已合并为普通巨大化作物。`;
    } else {
      giantNote = `\n${missedText}：九格保留为普通成熟作物，本批不可重试；九格已释放，继续按普通2×2/金巨大化规则判定。`;
    }
  } else if (formedPlot && Number(formedPlot.giant_id) > 0) {
    const giant = formedGiant;
    if (Number(giant?.is_gigantamax) === 1) {
      const storedMultiplier = Number(giant?.reward_multiplier);
      const cfg = storedMultiplier > 0 ? null : await getFarmGameConfig(env.DB, guildId).catch(() => null);
      const multiplier = storedMultiplier > 0 ? storedMultiplier : (Number.isFinite(Number(cfg?.gigantamaxYieldMultiplier)) ? Number(cfg?.gigantamaxYieldMultiplier) : FARM_GIGANTAMAX_MULTIPLIER);
      giantNote = `\n极巨化成功！九格已合并为极巨化${crop.name}，受到保护无法被偷取；采收可获得中心最终预估产量 ×${multiplier} 的果实，并额外获得对应极巨化雕像×1。`;
    }
    else giantNote = giant?.is_gold ? '\n金化成功！四格已合并为金巨大化作物，金巨大化受到保护、无法被偷取，采收可额外获得对应雕像。' : '\n四格已合并为巨大化作物，可在农场中点击查看。';
  }
  const landNote = land.fertilizerGrowthMultiplier !== 1 ? `（${land.name}肥料加速生长效果为 ${land.fertilizerGrowthMultiplier === 0.25 ? '1/4' : `${land.fertilizerGrowthMultiplier} 倍`}）` : '';
  return { ok: true, message: `已对第 ${slot + 1} 号地的「${crop.name}」使用 ${label}：${fertEffectText(effectiveGrowthMinutes, yieldPct)}${landNote}。${giantNote}` };
}

/** 植物详情里点“使用肥料”打开的肥料选择界面 */
export async function buildFarmFertilizerMenu(env: Env, guildId: string, userId: string, slot: number, land: FarmLandDef): Promise<{ embeds: any[]; components: any[] } | null> {
  await ensureFarmWeather(env, guildId).catch(() => null);
  await ensureDailyRedFertilizerGrant(env, guildId, userId).catch(() => null);
  const now = Date.now();
  await processFarmGiantCandidates(env, guildId, userId, land, now).catch(() => null);
  const plot = await getFarmPlot(env.DB, guildId, userId, slot);
  if (!plot) return null;
  if (Number(plot.giant_id) > 0) return null;
  if (Number(plot.weather_destroyed) === 1) return null;
  const crop = await getFarmCrop(env.DB, guildId, plot.crop_id);
  if (!crop) return null;
  if (Number(plot.dry_withered) === 1) return null;
  const g = getFarmGrowthForPlot(crop, plot, now, land);
  const fertPct = Math.max(0, Math.trunc(Number(plot.fert_yield_pct) || 0));
  const mask = Math.max(0, Math.trunc(Number(plot.fert_mask) || 0));
  const used = g.stageIndex < 3 && !!(mask & (1 << g.stageIndex));
  const gmaxNextId = await getFarmGigantamaxNextFertilizer(env, guildId, userId, slot);
  const allOwned = await listOwnedFertilizers(env, guildId, userId).catch(() => [] as OwnedFarmFertilizer[]);
  const owned = gmaxNextId != null ? allOwned.filter((it) => Number(it.item_id) === gmaxNextId) : allOwned;
  const lines: string[] = [
    `第 ${slot + 1} 号地 · ${crop.name} · ${FARM_STAGE_LABEL[g.stage]}`,
    `当前肥料累计产量加成：+${fertPct}%`,
    ...(gmaxNextId != null ? [] : ['每个生长阶段仅可使用一次任意肥料（结果期不可用）。']),
  ];
  const canUse = gmaxNextId != null || (g.stageIndex < 3 && !used);
  if (gmaxNextId != null) {
    const nextName = gmaxNextId === 28 ? '普通肥料' : gmaxNextId === 29 ? '高级肥料' : '金坷垃';
    lines.push(`极巨化配方专用通道：九格同种、全部结果、全部金锄头满额沤肥。中心须按普通肥料→高级肥料→金坷垃各一次，当前下一步只能使用「${nextName}」。`);
    if (!owned.length) lines.push(`背包里没有「${nextName}」，请先到 /供销社 购买；本配方不消耗其他阶段次数，也不会接受其他肥料。`);
  } else if (g.stageIndex >= 3) lines.push('当前已到结果期，不能使用肥料。');
  else if (used) lines.push('本阶段已经使用过肥料了，进入下一阶段后才能再次使用。');
  else if (!owned.length) lines.push('背包里没有可用的肥料，请到 /供销社 购买。');
    else {
      lines.push('');
      if (land.fertilizerGrowthMultiplier !== 1) lines.push(`当前土地：${land.name} · 肥料加速生长效果为${land.fertilizerGrowthMultiplier === 0.25 ? '1/4' : ` ${land.fertilizerGrowthMultiplier} 倍`}，产量提升不变。`);
      lines.push('选择要使用的肥料：');
      owned.forEach((it, i) => {
      lines.push(`${i + 1}. ${it.emoji ? it.emoji + ' ' : ''}${it.name}（持有 ×${it.quantity}）— ${fertEffectText(getFarmFertilizerGrowthMinutes(land, it.growth_minutes), it.yield_pct)}`);
      });
  }
  const embed = { title: gmaxNextId != null ? '使用肥料 · 极巨化配方' : '使用肥料', description: lines.join('\n').slice(0, 4000), color: gmaxNextId != null ? 0xb73a5c : FARM_SOIL_COLOR, footer: { text: gmaxNextId != null ? '极巨化配方专用通道：仅中心格按普通→高级→金坷垃顺序使用' : '每个生长阶段仅可使用一次任意肥料' } };
  const components: any[] = [];
  if (canUse && owned.length) {
    const list = owned.slice(0, 20);
    for (let i = 0; i < list.length; i += 4) {
      components.push({
        type: 1,
        components: list.slice(i, i + 4).map((it) => {
          const btn: any = { type: 2, style: 2, label: `施肥：${it.name}`.slice(0, 80), custom_id: `farm_fert:${slot}:${it.item_id}` };
          const em = parseFarmCustomEmoji(it.emoji || '');
          if (em) btn.emoji = em;
          return btn;
        }),
      });
    }
  }
  components.push({ type: 1, components: [{ type: 2, style: 2, label: '返回植物', custom_id: `farm_plot:${slot}` }] });
  return { embeds: [embed], components };
}

/**
 * 处理干涸的跨阶段惩罚（懒触发，类似天气）：
 * - 某个生长阶段一直处于干涸状态直至进入下一阶段（没有浇水解除）→ 该阶段记一次干涸跨阶段，最终产量 ×0.8（-20%）
 * - 干涸扣产只累计减少最终产量，不再导致植物枯死（即使按当前状态预估最终收成 ≤1）
 * - 干涸跨阶段可多次发生并累计（幼苗 / 生长 / 花期最多各一次）
 * - 红土地不具备干涸状态，不会触发
 * 返回值可能是被更新的同一个 plot。
 */
export async function processFarmDroughtForPlot(env: Env, plot: FarmPlot, land: FarmLandDef, cropArg?: FarmCrop | null, nowMs: number = Date.now()): Promise<FarmPlot> {
  if (!plot) return plot;
  if (Number(plot.weather_destroyed) === 1 || Number(plot.dry_withered) === 1) return plot;
  if (Number(plot.giant_id) > 0) return plot;
  if (!land.needsWater) return plot;
  let crop = cropArg;
  if (crop === undefined) crop = await getFarmCrop(env.DB, plot.guild_id, plot.crop_id);
  if (!crop) return plot;
  const g = getFarmGrowthForPlot(crop, plot, nowMs, land);
  let mask = Math.max(0, Math.trunc(Number(plot.dry_mask) || 0));
  const newStages = Array.from(new Set(g.dryBreaches || []))
    .filter((s) => Number.isInteger(s) && s >= 0 && s < 3 && !(mask & (1 << s)))
    .sort((a, b) => a - b);
  if (!newStages.length) return plot;

  const tuning = await getFarmGameConfig(env.DB, plot.guild_id);
  const penaltyPct = Number.isFinite(Number(tuning.dryBreachPenaltyPct))
    ? Math.max(0, Math.min(100, Number(tuning.dryBreachPenaltyPct)))
    : 20;
  let mult = normalizeFarmWeatherHarvestMultiplier(plot.weather_harvest_mult);
  for (const s of newStages) {
    mask |= 1 << s;
    mult = Math.round(mult * (1 - penaltyPct / 100) * 1000000) / 1000000;
  }

  const version = Math.max(0, Math.trunc(Number(plot.state_version) || 0));
  const r = await env.DB
    .prepare("UPDATE farm_plots SET weather_harvest_mult = ?, dry_mask = ?, state_version = COALESCE(state_version, 0) + 1, updated_at = datetime('now') WHERE id = ? AND guild_id = ? AND user_id = ? AND COALESCE(state_version, 0) = ? AND dry_withered = 0 AND weather_destroyed = 0")
    .bind(mult, mask, plot.id, plot.guild_id, plot.user_id, version)
    .run();
  if ((((r.meta as { changes?: number })?.changes ?? 0) > 0)) {
    plot.weather_harvest_mult = mult;
    plot.dry_mask = mask;
    plot.state_version = version + 1;
  } else {
    const fresh = await getFarmPlot(env.DB, plot.guild_id, plot.user_id, plot.slot).catch(() => null);
    if (fresh) Object.assign(plot, fresh);
  }
  return plot;
}

// ---------------- FS农场 · 巨大化作物 ----------------

export const FARM_GIANT_DEFAULT_PROBABILITY = 5;
/** 普通/金巨大化采收倍率：触发格最终预估产量 ×4 */
export const FARM_GIANT_MULTIPLIER = 4;

/** 所有相邻 2×2 四格组合（12 块地按 4 列 × 3 行排列，共 6 组） */
export const FARM_GIANT_BLOCKS: Array<{ key: string; slots: number[] }> = (() => {
  const out: Array<{ key: string; slots: number[] }> = [];
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 3; c++) {
      const slots = [r * 4 + c, r * 4 + c + 1, (r + 1) * 4 + c, (r + 1) * 4 + c + 1];
      out.push({ key: slots.join(','), slots });
    }
  }
  return out;
})();

export interface FarmGiant {
  id: number;
  guild_id: string;
  user_id: string;
  crop_id: number;
  trigger_slot: number;
  base_amount: number;
  block_key: string;
  /** 1=金巨大化作物（不可被偷，采收额外掉落对应雕像）；0=普通巨大化 */
  is_gold: number;
  /** 1=极巨化九宫格作物（不可被偷，采收中心最终产量×9并掉落极巨化雕像） */
  is_gigantamax?: number;
  /** 形成时快照的采收倍率；空=旧记录按类型默认值 */
  reward_multiplier?: number;
  created_at?: string;
}

export async function getFarmGiantById(db: D1Database, guildId: string, userId: string, giantId: number): Promise<FarmGiant | null> {
  if (!(Number(giantId) > 0)) return null;
  return db.prepare('SELECT id, guild_id, user_id, crop_id, trigger_slot, base_amount, block_key, is_gold, is_gigantamax, reward_multiplier, created_at FROM farm_giants WHERE id = ? AND guild_id = ? AND user_id = ?').bind(giantId, guildId, userId).first<FarmGiant>().catch(() => null);
}

export async function listFarmGiants(db: D1Database, guildId: string, userId: string): Promise<FarmGiant[]> {
  const res = await db.prepare('SELECT id, guild_id, user_id, crop_id, trigger_slot, base_amount, block_key, is_gold, is_gigantamax, reward_multiplier, created_at FROM farm_giants WHERE guild_id = ? AND user_id = ?').bind(guildId, userId).all<FarmGiant>().catch(() => ({ results: [] as FarmGiant[] }));
  return res.results ?? [];
}

export async function getFarmGiantProbability(db: D1Database, guildId: string): Promise<number> {
  try {
    const row = await db.prepare('SELECT probability_pct FROM farm_giant_config WHERE guild_id = ?').bind(guildId).first<{ probability_pct: number }>();
    const n = Number(row?.probability_pct);
    if (Number.isFinite(n)) return Math.max(0, Math.min(100, n));
  } catch {
    // 表尚未迁移 / 读取失败时使用默认值
  }
  return FARM_GIANT_DEFAULT_PROBABILITY;
}

export async function saveFarmGiantProbability(env: Env, guildId: string, raw: unknown): Promise<{ ok: boolean; error?: string; probability_pct?: number }> {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || n > 100) return { ok: false, error: '巨大化概率须为 0-100 的数字（%，0=关闭）' };
  const pct = Math.round(n * 100) / 100;
  await env.DB
    .prepare("INSERT INTO farm_giant_config (guild_id, probability_pct, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(guild_id) DO UPDATE SET probability_pct = excluded.probability_pct, updated_at = datetime('now')")
    .bind(guildId, pct)
    .run();
  return { ok: true, probability_pct: pct };
}

/**
 * 检测并处理巨大化：
 * 相邻 2×2 四格种着相同作物，任一格达到结果期时，对该格判定一次概率（每次四格组合/每一格仅判定一次）。
 * 成功则四格合并为一株巨大化作物：所有四格标记同一个 giant_id，并记录触发格与触发时的最终产量（采收时 ×4）。
 */
export async function processFarmGiantCandidates(
  env: Env,
  guildId: string,
  userId: string,
  land: FarmLandDef,
  nowMs: number = Date.now(),
  cropsArg?: FarmCrop[],
  plotsArg?: FarmPlot[],
  /** 调用方已读取过离线状态时传入，避免重复 D1 查询 */
  offlineAlreadyChecked?: boolean,
  /** 调用方已读取过本玩家全部沤肥快照时传入，避免逐格重复查询 */
  buffsArg?: FarmPlotBuff[]
): Promise<{ changed: boolean; plotsChanged: boolean }> {
  const unchanged = { changed: false, plotsChanged: false };
  // 离线模式冻结整块田地：不推进干涸/枯死、不判定巨大化，等待关闭后恢复
  if (offlineAlreadyChecked === true || (offlineAlreadyChecked === undefined && await isFarmerOffline(env.DB, guildId, userId))) return unchanged;
  const [plots, crops] = await Promise.all([
    plotsArg ? Promise.resolve(plotsArg) : listFarmPlots(env.DB, guildId, userId).catch(() => [] as FarmPlot[]),
    cropsArg ? Promise.resolve(cropsArg) : listFarmCrops(env.DB, guildId).catch(() => [] as FarmCrop[]),
  ]);
  if (!plots.length || !crops.length) return unchanged;
  const cropMap = new Map<number, FarmCrop>();
  for (const c of crops) cropMap.set(Number(c.id), c);

  // 先结算干涸：枯死/被摧毁的植物不能参与巨大化
  let changedAny = false;
  let plotsChanged = false;
  let tuning: FarmGameConfig | null = null;
  const getTuning = async (): Promise<FarmGameConfig> => tuning || (tuning = await getFarmGameConfig(env.DB, guildId));
  for (const p of plots) {
    if (Number(p.giant_id) > 0 || Number(p.weather_destroyed) === 1 || Number(p.dry_withered) === 1) continue;
    const c = cropMap.get(Number(p.crop_id));
    if (!c) continue;
    const beforeMult = Number(p.weather_harvest_mult);
    const beforeMask = Number(p.dry_mask) || 0;
    await processFarmDroughtForPlot(env, p, land, c, nowMs).catch(() => null);
    if (Number(p.weather_harvest_mult) !== beforeMult || (Number(p.dry_mask) || 0) !== beforeMask) {
      changedAny = true;
      plotsChanged = true;
    }
  }
  // 普通巨大化概率为 0 时只是关闭常规判定；满足金化配方的保底巨大化仍应生效
  const plotMap = new Map<number, FarmPlot>();
  for (const p of plots) plotMap.set(Number(p.slot), p);
  const growthCache = new Map<number, FarmGrowth>();
  const getGrowthFor = (p: FarmPlot, crop: FarmCrop): FarmGrowth => {
    const key = Number(p.id);
    const cached = growthCache.get(key);
    if (cached) return cached;
    const g = getFarmGrowthForPlot(crop, p, nowMs, land);
    growthCache.set(key, g);
    return g;
  };
  // 整个判定过程最多查询一次沤肥表；调用方已加载时零查询。
  let buffCache: Map<number, FarmPlotBuff> | null = null;
  if (buffsArg) {
    buffCache = new Map<number, FarmPlotBuff>();
    for (const b of buffsArg) buffCache.set(Number(b.slot), b);
  }
  const getBuffFor = async (slot: number): Promise<FarmPlotBuff | null> => {
    if (!buffCache) {
      const rows = await listFarmPlotBuffs(env.DB, guildId, userId).catch(() => [] as FarmPlotBuff[]);
      buffCache = new Map<number, FarmPlotBuff>();
      for (const b of rows) buffCache.set(Number(b.slot), b);
    }
    return buffCache.get(slot) || null;
  };

  const newlyFormedCropNames = new Set<string>();
  const reservedForGigantamax = new Set<number>();
  // 普通/金巨大化概率只在确有可判定的2×2成熟候选时才读取，普通刷新不再无条件查配置。
  let cachedGiantProbability: number | null = null;
  const getProbabilityOnce = async (): Promise<number> => {
    if (cachedGiantProbability === null) cachedGiantProbability = await getFarmGiantProbability(env.DB, guildId);
    return cachedGiantProbability;
  };
  // 极巨化九宫格：先于普通2×2判定。合格候选在定型前不参与普通/金巨大化概率抽取。
  for (const gblock of FARM_GIGANTAMAX_BLOCKS) {
    const ggroup = gblock.slots.map((s) => plotMap.get(s));
    if (ggroup.some((p) => !p)) continue;
    const group = ggroup as FarmPlot[];
    if (group.some((p) => Number(p.giant_id) > 0 || Number(p.weather_destroyed) === 1 || Number(p.dry_withered) === 1)) continue;
    const cropId = Number(group[0].crop_id);
    if (!group.every((p) => Number(p.crop_id) === cropId)) continue;
    const crop = cropMap.get(cropId);
    if (!crop || !getGigantamaxDefByCropName(crop.name)) continue;
    const gbuffs = await Promise.all(group.map((p) => getBuffFor(Number(p.slot))));
    if (!gbuffs.every((b) => isGoldenFarmCompost(b))) continue;
    const ids = group.map((p) => Number(p.id));
    const center = group.find((p) => Number(p.slot) === gblock.centerSlot)!;
    const centerEvents = parseFarmFertBoostEvents(center.fert_boost_events).map((e) => Number(e.itemId || 0));
    const sequence = FARM_GIGANTAMAX_FERTILIZER_SEQUENCE;
    const sequenceReady = centerEvents.length === sequence.length && sequence.every((id, i) => centerEvents[i] === id);
    const sequenceCanProgress = centerEvents.length < sequence.length && centerEvents.every((id, i) => id === sequence[i]);
    if (!sequenceReady) {
      // 正确的配方前缀（包括尚未施肥的空序列）继续等待；用错肥料/序列已无法继续的九格释放保留，
      // 让它们可以按普通/金巨大化规则照常判定，避免永久卡在等待状态。
      if (sequenceCanProgress) for (const id of ids) reservedForGigantamax.add(id);
      continue;
    }
    for (const id of ids) reservedForGigantamax.add(id);
    if (!group.every((p) => getGrowthFor(p, crop).stageIndex >= 3)) continue;
    const signature = ids.join(',');
    const priorRoll = await env.DB.prepare('SELECT crop_id, plot_ids, success FROM farm_gigantamax_rolls WHERE guild_id = ? AND user_id = ? AND block_key = ?').bind(guildId, userId, gblock.key).first<{ crop_id: number; plot_ids: string; success: number }>().catch(() => null);
    if (priorRoll && Number(priorRoll.crop_id) === cropId && String(priorRoll.plot_ids) === signature) {
      // 本批极巨化已经判定过：极巨化本身不重抽；若本批没有对应的已合并地块，释放九格给普通/金巨大化规则。
      for (const id of ids) reservedForGigantamax.delete(id);
      continue;
    }
    const cfg = await getTuning();
    const success = Math.random() * 100 < cfg.gigantamaxChancePct;
    // 同一用户同一极巨化区域只保留一行：同批签名不重抽；收获/翻地后新的一批九格原子覆盖旧记录，
    // 修复旧记录主键冲突导致新的批次永远不会再真正掷骰/写入判定的问题。
    const claim = await env.DB.prepare(
      "INSERT INTO farm_gigantamax_rolls (guild_id, user_id, block_key, crop_id, plot_ids, center_slot, success, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now')) ON CONFLICT(guild_id, user_id, block_key) DO UPDATE SET crop_id = excluded.crop_id, plot_ids = excluded.plot_ids, center_slot = excluded.center_slot, success = excluded.success, created_at = excluded.created_at WHERE farm_gigantamax_rolls.crop_id <> excluded.crop_id OR farm_gigantamax_rolls.plot_ids <> excluded.plot_ids RETURNING block_key"
    ).bind(guildId, userId, gblock.key, cropId, signature, gblock.centerSlot, success ? 1 : 0).first<{ block_key: string }>().catch(() => null);
    if (!claim) continue;
    changedAny = true;
    if (!success) {
      // 失败也消耗本批唯一一次极巨化机会；九株不重抽，但立即释放给普通2×2/金巨大化规则继续判定。
      for (const id of ids) reservedForGigantamax.delete(id);
      for (const p of group) p.giant_id = 0;
      continue;
    }
    const centerBuff = gbuffs[group.indexOf(center)];
    const centerPct = getFarmCompostBonusPct(centerBuff);
    const centerLand = getFarmPlotLandForCrop(center, land);
    const baseAmount = getFarmHarvestAmount(crop, centerLand, {
      weedCount: getFarmEffectiveWeedCount(centerLand, center.weed_mask),
      weedBonusPct: parseFarmPlotLandSnapshot(center.land_snapshot).weedBonusPct ?? 10,
      compost: hasFarmCompostBuff(centerBuff),
      compostBonusPct: hasFarmCompostBuff(centerBuff) ? centerPct : undefined,
      weatherMultiplier: normalizeFarmWeatherHarvestMultiplier(center.weather_harvest_mult),
      fertilizerPct: Number(center.fert_yield_pct) || 0,
    });
    let newGiantId = 0;
    try {
      const ins = await env.DB.prepare('INSERT INTO farm_giants (guild_id, user_id, crop_id, trigger_slot, base_amount, block_key, is_gold, is_gigantamax, reward_multiplier) VALUES (?, ?, ?, ?, ?, ?, 0, 1, ?) RETURNING id').bind(guildId, userId, cropId, gblock.centerSlot, baseAmount, gblock.key, cfg.gigantamaxYieldMultiplier).first<{ id: number }>();
      newGiantId = Number(ins?.id ?? 0);
    } catch (e) { console.error('[farm] gigantamax insert error', e); }
    if (newGiantId) {
      try {
        const linkClause = ids.map(() => '(q.id = ? AND COALESCE(q.state_version, 0) = ?)').join(' OR ');
        const linkBinds: number[] = [];
        for (const p of group) linkBinds.push(Number(p.id), Math.max(0, Math.trunc(Number(p.state_version) || 0)));
        const upd = await env.DB.prepare(`UPDATE farm_plots SET giant_id = ?, state_version = COALESCE(state_version, 0) + 1, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND id IN (${ids.map(() => '?').join(',')}) AND COALESCE(giant_id, 0) = 0 AND (SELECT COUNT(*) FROM farm_plots q WHERE q.guild_id = ? AND q.user_id = ? AND COALESCE(q.giant_id, 0) = 0 AND (${linkClause})) = ?`)
          .bind(newGiantId, guildId, userId, ...ids, guildId, userId, ...linkBinds, ids.length)
          .run();
        if (Number((upd.meta as { changes?: number })?.changes ?? 0) === ids.length) {
          for (const p of group) { p.giant_id = newGiantId; p.state_version = Math.max(0, Math.trunc(Number(p.state_version) || 0)) + 1; }
          plotsChanged = true;
          newlyFormedCropNames.add(crop.name);
          continue;
        }
      } catch (e) { console.error('[farm] gigantamax link plots error', e); }
      await env.DB.prepare('UPDATE farm_plots SET giant_id = 0, updated_at = datetime(\'now\') WHERE guild_id = ? AND user_id = ? AND giant_id = ?').bind(guildId, userId, newGiantId).run().catch(() => null);
      await env.DB.prepare('DELETE FROM farm_giants WHERE id = ?').bind(newGiantId).run().catch(() => null);
    }
    await env.DB.prepare('DELETE FROM farm_gigantamax_rolls WHERE guild_id = ? AND user_id = ? AND block_key = ? AND plot_ids = ?').bind(guildId, userId, gblock.key, signature).run().catch(() => null);
  }
  for (const block of FARM_GIANT_BLOCKS) {
    const ps = block.slots.map((s) => plotMap.get(s));
    if (ps.some((p) => !p)) continue;
    const group = ps as FarmPlot[];
    if (group.some((p) => reservedForGigantamax.has(Number(p.id)))) continue;
    if (group.some((p) => Number(p.giant_id) > 0)) continue;
    if (group.some((p) => Number(p.weather_destroyed) === 1 || Number(p.dry_withered) === 1)) continue;
    const cropId = Number(group[0].crop_id);
    if (!group.every((p) => Number(p.crop_id) === cropId)) continue;
    const crop = cropMap.get(cropId);
    if (!crop) continue;
    const gs = group.map((p) => getGrowthFor(p, crop));
    const fruitingIdx: number[] = [];
    for (let i = 0; i < gs.length; i++) if (gs[i].stageIndex >= 3) fruitingIdx.push(i);
    if (!fruitingIdx.length) continue;

    const signature = group.map((p) => Number(p.id)).join(',');
    const rollRow = await env.DB
      .prepare('SELECT crop_id, plot_ids, rolled_mask FROM farm_giant_rolls WHERE guild_id = ? AND user_id = ? AND block_key = ?')
      .bind(guildId, userId, block.key)
      .first<{ crop_id: number; plot_ids: string; rolled_mask: number }>()
      .catch(() => null);
    let rolledMask = (rollRow && Number(rollRow.crop_id) === cropId && String(rollRow.plot_ids) === signature) ? (Number(rollRow.rolled_mask) || 0) : 0;
    let changed = false;
    let formed = false;

    // 金化配方：四格全部达到结果期、四格均为金锄头沤肥快照、四格同种可金化作物，
    // 且至少触发判定的这一格本次生长使用过金坷垃。配方保底普通巨大化，再做一次独立的 10% 金化判定。
    let goldTriggerIdx = -1;
    if (getGoldenExhibitByCropName(crop.name) && fruitingIdx.length === 4) {
      const triggerGoldIdx = fruitingIdx.find((idx) => parseFarmFertBoostEvents(group[idx].fert_boost_events).some((e) => e.itemId === FARM_GOLD_FERTILIZER_ITEM_ID));
      if (triggerGoldIdx !== undefined) {
        const recipeBuffs = await Promise.all(group.map((p) => getBuffFor(Number(p.slot))));
        if (recipeBuffs.every((b) => isGoldenFarmCompost(b))) goldTriggerIdx = triggerGoldIdx;
      }
    }

    const tryForm = async (idx: number, goldEligible: boolean): Promise<boolean> => {
      const trigger = group[idx];
      const buff = await getBuffFor(block.slots[idx]);
      const giantCompostPct = getFarmCompostBonusPct(buff);
      const triggerLand = getFarmPlotLandForCrop(trigger, land);
      const baseAmount = getFarmHarvestAmount(crop, triggerLand, {
        weedCount: getFarmEffectiveWeedCount(triggerLand, trigger.weed_mask),
        weedBonusPct: parseFarmPlotLandSnapshot(trigger.land_snapshot).weedBonusPct ?? 10,
        compost: hasFarmCompostBuff(buff),
        compostBonusPct: hasFarmCompostBuff(buff) ? giantCompostPct : undefined,
        weatherMultiplier: normalizeFarmWeatherHarvestMultiplier(trigger.weather_harvest_mult),
        fertilizerPct: Number(trigger.fert_yield_pct) || 0,
      });
      // 配方保底形成巨大化；仅配方合格时消耗一次金化随机数。
      const cfg = goldEligible ? await getTuning() : null;
      const gold = goldEligible && Math.random() * 100 < (cfg?.goldGiantChancePct ?? 0);
      let newGiantId = 0;
      try {
        const ins = await env.DB
          .prepare('INSERT INTO farm_giants (guild_id, user_id, crop_id, trigger_slot, base_amount, block_key, is_gold, reward_multiplier) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id')
          .bind(guildId, userId, cropId, block.slots[idx], baseAmount, block.key, gold ? 1 : 0, (cfg ?? await getTuning()).giantYieldMultiplier)
          .first<{ id: number }>();
        newGiantId = Number(ins?.id ?? 0);
      } catch (e) {
        console.error('[farm] giant insert error', e);
      }
      if (!newGiantId) return false;
      try {
        const groupIds = group.map((p) => Number(p.id));
        const linkClause = group.map(() => '(q.id = ? AND COALESCE(q.state_version, 0) = ?)').join(' OR ');
        const linkBinds: number[] = [];
        for (const p of group) linkBinds.push(Number(p.id), Math.max(0, Math.trunc(Number(p.state_version) || 0)));
        const upd = await env.DB
          .prepare(`UPDATE farm_plots SET giant_id = ?, state_version = COALESCE(state_version, 0) + 1, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND id IN (${groupIds.map(() => '?').join(',')}) AND COALESCE(giant_id, 0) = 0 AND (SELECT COUNT(*) FROM farm_plots q WHERE q.guild_id = ? AND q.user_id = ? AND COALESCE(q.giant_id, 0) = 0 AND (${linkClause})) = ?`)
          .bind(newGiantId, guildId, userId, ...groupIds, guildId, userId, ...linkBinds, groupIds.length)
          .run();
        const changedRows = Number((upd.meta as { changes?: number })?.changes ?? 0);
        if (changedRows === 4) {
          for (const p of group) { p.giant_id = newGiantId; p.state_version = Math.max(0, Math.trunc(Number(p.state_version) || 0)) + 1; }
          changedAny = true;
          plotsChanged = true;
          newlyFormedCropNames.add(crop.name);
          return true;
        }
      } catch (e) {
        console.error('[farm] giant link plots error', e);
      }
      // 并发导致未能把四格全部合并：先清回已经写入的地块引用，再清理本次插入的巨大化记录
      await env.DB.prepare('UPDATE farm_plots SET giant_id = 0, updated_at = datetime(\'now\') WHERE guild_id = ? AND user_id = ? AND giant_id = ?').bind(guildId, userId, newGiantId).run().catch(() => null);
      await env.DB.prepare('DELETE FROM farm_giants WHERE id = ?').bind(newGiantId).run().catch(() => null);
      return false;
    };

    // 先处理金化配方的保底巨大化；即使此前普通概率判定失败，也允许由金坷垃催熟重新触发。
    if (goldTriggerIdx >= 0 && await tryForm(goldTriggerIdx, true)) {
      formed = true;
    }
    if (!formed) {
      const prob = await getProbabilityOnce();
      if (prob > 0) {
      for (const idx of fruitingIdx) {
        if (idx === goldTriggerIdx) continue;
        const bit = 1 << idx;
        if (rolledMask & bit) continue;
        rolledMask |= bit;
        changed = true;
        if (!(Math.random() * 100 < prob)) continue;
        if (await tryForm(idx, false)) {
          formed = true;
          break;
        }
      }
      }
    }
    if (formed) continue;
    if (changed) {
      changedAny = true;
      await env.DB
        .prepare("INSERT INTO farm_giant_rolls (guild_id, user_id, block_key, crop_id, plot_ids, rolled_mask, updated_at) VALUES (?, ?, ?, ?, ?, ?, datetime('now')) ON CONFLICT(guild_id, user_id, block_key) DO UPDATE SET crop_id = excluded.crop_id, plot_ids = excluded.plot_ids, rolled_mask = excluded.rolled_mask, updated_at = datetime('now')")
        .bind(guildId, userId, block.key, cropId, signature, rolledMask)
        .run()
        .catch(() => null);
    }
  }
  // 网页版背景：本次检测若同时形成多种巨大化，按番茄→西瓜→大白菜固定优先级取一个；
  // 不同时间发生的触发由 onFarmGiantFormed 逐次覆盖，后者生效。
  for (const cropName of ['番茄', '西瓜', '大白菜']) {
    if (newlyFormedCropNames.has(cropName)) {
      await onFarmGiantFormed(env, guildId, userId, cropName).catch(() => '');
      break;
    }
  }
  return { changed: changedAny, plotsChanged };
}

/** 巨大化作物详情（任意一格点击都进入同一株巨大化作物的详情） */
export async function buildFarmGiantPlantView(
  env: Env,
  guildId: string,
  userId: string,
  slot: number,
  land: FarmLandDef,
  plot: FarmPlot,
  crop: FarmCrop
): Promise<{ embeds: any[]; components: any[] } | null> {
  const offlineActive = await isFarmerOffline(env.DB, guildId, userId);
  const giant = await getFarmGiantById(env.DB, guildId, userId, Number(plot.giant_id));
  if (!giant) return null;
  const gigantamax = Number(giant.is_gigantamax) === 1;
  const gold = !gigantamax && Number(giant.is_gold) === 1;
  const slotsRes = await env.DB
    .prepare('SELECT slot FROM farm_plots WHERE guild_id = ? AND user_id = ? AND giant_id = ? ORDER BY slot ASC')
    .bind(guildId, userId, plot.giant_id)
    .all<{ slot: number }>()
    .catch(() => ({ results: [] as Array<{ slot: number }> }));
  const slots = (slotsRes.results ?? []).map((r) => Number(r.slot));
  const baseAmount = Math.max(1, Math.trunc(Number(giant.base_amount) || 0));
  const multiplier = Number(giant.reward_multiplier) > 0 ? Number(giant.reward_multiplier) : (gigantamax ? FARM_GIGANTAMAX_MULTIPLIER : FARM_GIANT_MULTIPLIER);
  const totalAmount = Math.max(1, baseAmount * multiplier);
  const fruitEmoji = getFarmFruitEmoji(crop);
  const lines = [
    `当前状态：${gigantamax ? '极巨化作物' : gold ? '金巨大化作物' : '巨大化作物'} · 可采收`,
    `占据地块：${slots.length ? slots.map((s) => `${s + 1}号地`).join('、') : '四格'}`,
    `${gigantamax ? '极巨化中心' : '触发巨大化的地块'}：${Number(giant.trigger_slot) + 1}号地`,
    `预计采收：${fruitEmoji ? fruitEmoji + ' ' : ''}×${totalAmount}（${gigantamax ? '中心最终预估产量' : '触发格最终产量'} ${baseAmount} ×${multiplier}）`,
    `是否埋雷：${Number(plot.potato_mine) === 1 ? '是' : '否'}`,
    ...(gigantamax ? ['极巨化作物受到保护：访客即使持有金独轮车也无法偷取，只能由东道主采收。', `额外收藏奖励：采收后获得「${getGigantamaxDefByCropName(crop.name)?.statueName || '极巨化作物雕像'}」×1（进入独立极巨化雕像仓库，不消耗，可在 /我的农场 配置展示）。`] : gold ? ['金巨大化作物受到保护：访客即使持有金独轮车也无法偷取。', `额外收藏奖励：采收后获得「${getGoldenExhibitByCropName(crop.name)?.statueName || '金巨大化作物雕像'}」×1（直接进入雕像仓库，可在 /我的农场 配置展示）。`] : []),
    `${gigantamax ? '九格' : '四格'}已合并为同一株：在任意一格点击采收，都会一次清空这${gigantamax ? '九' : '四'}格，只发放一份 ×${multiplier} 收成；不返还种子。`,
  ];
  if (offlineActive) lines.push('离线模式：已开启 · 作物已冻结，暂时不能采收；关闭离线模式后恢复。');
  const embed = {
    title: `${slot + 1}号地 · ${crop.name}(${gigantamax ? '极巨化' : gold ? '金巨大化' : '巨大化'})`,
    description: lines.join('\n').slice(0, 4000),
    color: gigantamax ? 0xb73a5c : gold ? 0xd6a63c : FARM_SOIL_COLOR,
    footer: { text: gigantamax ? '极巨化作物 · 传世收藏' : gold ? '金巨大化作物 · 荣耀收藏' : '好好珍惜你的巨大化作物哦' },
  };
  const harvestBtn: any = { type: 2, style: 3, label: `采收 ${crop.name}(${gigantamax ? '极巨化' : gold ? '金巨大化' : '巨大化'})`.slice(0, 80), custom_id: `farm_action:${slot}:harvest` };
  const feObj = getFarmFruitEmojiObject(crop);
  if (feObj) harvestBtn.emoji = feObj;
  const components = [
    { type: 1, components: [...(offlineActive ? [] : [harvestBtn]), { type: 2, style: 2, label: '返回农场', custom_id: 'farm_refresh' }] },
  ];
  return { embeds: [embed], components };
}

/** 采收巨大化作物：清空同组四格，发放触发格最终产量 ×4（只发一份）；极巨化为中心最终预估 ×9 */
export async function harvestFarmGiantPlot(
  env: Env,
  guildId: string,
  userId: string,
  slot: number,
  land: FarmLandDef,
  plot: FarmPlot,
  crop: FarmCrop
): Promise<{ ok: boolean; amount: number; crop: FarmCrop | null; error?: string; giant?: boolean; clearedSlots?: number[]; gold?: boolean; goldStatue?: { key: string; name: string; quantity: number } | null; gigantamax?: boolean; gigantamaxStatue?: { key: string; name: string; quantity: number } | null }> {
  const giant = await getFarmGiantById(env.DB, guildId, userId, Number(plot.giant_id));
  if (!giant) return { ok: false, amount: 0, crop, error: '巨大化记录不存在，请返回农场刷新' };
  const gigantamax = Number(giant.is_gigantamax) === 1;
  const gold = !gigantamax && Number(giant.is_gold) === 1;
  const slotsRes = await env.DB
    .prepare('SELECT id, guild_id, user_id, slot, crop_id, giant_id, weather_destroyed, dry_withered, stolen_by, COALESCE(state_version, 0) AS state_version FROM farm_plots WHERE guild_id = ? AND user_id = ? AND giant_id = ? ORDER BY slot ASC')
    .bind(guildId, userId, plot.giant_id)
    .all<FarmPlot>();
  const group = slotsRes.results ?? [];
  const expectedCount = gigantamax ? 9 : 4;
  if (!group.length) return { ok: false, amount: 0, crop, error: '这株巨大化作物已经被采收过了' };
  if (group.length !== expectedCount || group.some((p) => Number(p.crop_id) !== Number(crop.id) || Number(p.weather_destroyed) === 1 || Number(p.dry_withered) === 1 || String(p.stolen_by || '').trim())) {
    return { ok: false, amount: 0, crop, error: '这株巨大化作物的状态已经变化，请刷新后重试' };
  }
  const slots = group.map((r) => Number(r.slot));
  const multiplier = Number(giant.reward_multiplier) > 0 ? Number(giant.reward_multiplier) : (gigantamax ? FARM_GIGANTAMAX_MULTIPLIER : FARM_GIANT_MULTIPLIER);
  const amount = Math.max(1, Math.trunc(Number(giant.base_amount) || 0) * multiplier);
  const giantId = Number(plot.giant_id);
  const ids = group.map((p) => Number(p.id));
  const matchClause = group.map(() => '(q.id = ? AND COALESCE(q.state_version, 0) = ? AND q.crop_id = ? AND COALESCE(q.giant_id, 0) = ? AND q.weather_destroyed = 0 AND q.dry_withered = 0 AND TRIM(COALESCE(q.stolen_by, \'\')) = \'\')').join(' OR ');
  const matchBinds: Array<number | string> = [];
  for (const p of group) matchBinds.push(Number(p.id), Math.max(0, Math.trunc(Number(p.state_version) || 0)), Number(p.crop_id), giantId);
  const stmts: D1PreparedStatement[] = [
    env.DB.prepare(`DELETE FROM farm_plots WHERE guild_id = ? AND user_id = ? AND giant_id = ? AND id IN (${ids.map(() => '?').join(',')})
      AND EXISTS (SELECT 1 FROM farm_giants WHERE id = ? AND guild_id = ? AND user_id = ?)
      AND (SELECT COUNT(*) FROM farm_plots q WHERE q.guild_id = ? AND q.user_id = ? AND q.giant_id = ? AND (${matchClause})) = ?
      RETURNING id`).bind(guildId, userId, giantId, ...ids, giantId, guildId, userId, guildId, userId, giantId, ...matchBinds, group.length),
    env.DB.prepare("INSERT INTO farm_inventory (guild_id, user_id, crop_id, quantity, updated_at) SELECT ?, ?, ?, ?, datetime('now') WHERE changes() = ? ON CONFLICT(guild_id, user_id, crop_id) DO UPDATE SET quantity = MAX(0, farm_inventory.quantity + excluded.quantity), updated_at = datetime('now')")
      .bind(guildId, userId, crop.id, amount, group.length),
  ];
  const goldDef = gold ? getGoldenExhibitByCropName(crop.name) : undefined;
  const gmaxDef = gigantamax ? getGigantamaxDefByCropName(crop.name) : undefined;
  if (goldDef) {
    stmts.push(env.DB.prepare("INSERT INTO farm_golden_statues (guild_id, user_id, statue_key, quantity, updated_at) SELECT ?, ?, ?, 1, datetime('now') WHERE changes() = 1 ON CONFLICT(guild_id, user_id, statue_key) DO UPDATE SET quantity = MAX(0, farm_golden_statues.quantity + excluded.quantity), updated_at = datetime('now')").bind(guildId, userId, goldDef.key));
  }
  if (gmaxDef) {
    stmts.push(env.DB.prepare("INSERT INTO farm_gigantamax_statues (guild_id, user_id, statue_key, quantity, updated_at) SELECT ?, ?, ?, 1, datetime('now') WHERE changes() = 1 ON CONFLICT(guild_id, user_id, statue_key) DO UPDATE SET quantity = MAX(0, farm_gigantamax_statues.quantity + excluded.quantity), updated_at = datetime('now')").bind(guildId, userId, gmaxDef.key));
  }
  stmts.push(env.DB.prepare('DELETE FROM farm_giants WHERE id = ? AND guild_id = ? AND user_id = ? AND changes() = 1').bind(giantId, guildId, userId));
  stmts.push(env.DB.prepare(`DELETE FROM farm_plot_buffs WHERE guild_id = ? AND user_id = ? AND slot IN (${slots.map(() => '?').join(',')}) AND changes() = 1`).bind(guildId, userId, ...slots));
  let results: D1Result[];
  try {
    results = await env.DB.batch(stmts);
  } catch (e) {
    console.error('[farm] giant harvest atomic batch error', e);
    return { ok: false, amount: 0, crop, error: '巨大化作物采收结算失败，请稍后重试' };
  }
  if (farmD1Changes(results[0]) < group.length) return { ok: false, amount: 0, crop, error: '这株巨大化作物已经被采收或状态已变化，请刷新后重试' };
  let goldStatue: { key: string; name: string; quantity: number } | null = null;
  if (goldDef) {
    const row = await env.DB.prepare('SELECT quantity FROM farm_golden_statues WHERE guild_id = ? AND user_id = ? AND statue_key = ?').bind(guildId, userId, goldDef.key).first<{ quantity: number }>();
    goldStatue = { key: goldDef.key, name: goldDef.statueName, quantity: Number(row?.quantity || 0) };
  }
  let gigantamaxStatue: { key: string; name: string; quantity: number } | null = null;
  if (gmaxDef) {
    const row = await env.DB.prepare('SELECT quantity FROM farm_gigantamax_statues WHERE guild_id = ? AND user_id = ? AND statue_key = ?').bind(guildId, userId, gmaxDef.key).first<{ quantity: number }>();
    gigantamaxStatue = { key: gmaxDef.key, name: gmaxDef.statueName, quantity: Number(row?.quantity || 0) };
  }
  return { ok: true, amount, crop, giant: true, clearedSlots: slots, gold, goldStatue, gigantamax, gigantamaxStatue };
}
