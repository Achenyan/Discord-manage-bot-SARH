import { FARM_CROP_REGISTRY } from './crop-registry';
import { FARM_ORNAMENTAL_COST_KEYS } from './ornamental';

export const FARM_TECH_TREE_MAX_NODES = 200;
export const FARM_TECH_TREE_NAME_MAX = 40;
export const FARM_TECH_TREE_DESC_MAX = 300;
export const FARM_TECH_TREE_EFFECT_DESC_MAX = 500;
export const FARM_TECH_TREE_EFFECT_NAME_MAX = 40;
export const FARM_TECH_TREE_UNIT_MAX = 20;
export const FARM_TECH_TREE_COSTS_MAX = 20;
export const FARM_TECH_TREE_EFFECTS_MAX = 20;
export const FARM_TECH_TREE_NODE_SIZE_DEFAULT = 72;
export const FARM_TECH_TREE_NODE_SIZE_MIN = 32;
export const FARM_TECH_TREE_NODE_SIZE_MAX = 200;
export const FARM_TECH_TREE_CROP_KEYS = FARM_CROP_REGISTRY.map((c) => c.key);
/** 科技树消耗品允许的 cropKey：8种内置作物 + 3种观赏作物果实（red_rose/blue_hyacinth/pink_hydrangea）。 */
export const FARM_TECH_TREE_COST_KEYS = [...FARM_TECH_TREE_CROP_KEYS, ...FARM_ORNAMENTAL_COST_KEYS];
export const FARM_TECH_TREE_FERTILIZER_KEY = 'fertilizer';
export const FARM_TECH_TREE_THIEF_KEY = 'thief';
export const FARM_TECH_TREE_LAND_KEY = 'land_transform';
export const FARM_TECH_TREE_LAND_BACKGROUNDS: Record<string, string> = {
  yellow_land: '/FSfarm/assets/tech-tree/land/yellow_land_vertical.png',
  red_land: '/FSfarm/assets/tech-tree/land/red_land_vertical.png',
  black_land: '/FSfarm/assets/tech-tree/land/black_land_vertical.png',
};
export const FARM_TECH_TREE_TREE_KEYS = [FARM_TECH_TREE_LAND_KEY, ...FARM_TECH_TREE_CROP_KEYS, FARM_TECH_TREE_FERTILIZER_KEY, FARM_TECH_TREE_THIEF_KEY];
export const FARM_TECH_TREE_EXTRA_TREES = [
  { key: FARM_TECH_TREE_LAND_KEY, name: '土地改造', row: -1, backgroundImage: FARM_TECH_TREE_LAND_BACKGROUNDS.yellow_land },
  { key: FARM_TECH_TREE_FERTILIZER_KEY, name: '肥料', row: 8, backgroundImage: '/FSfarm/assets/icons/jinkela.png' },
  { key: FARM_TECH_TREE_THIEF_KEY, name: '小偷', row: 9, backgroundImage: '/FSfarm/assets/tech-tree/bungee_zombie.png' },
] as const;

export interface FarmTechTreeCost {
  /** 作物果实对应的作物 key（wheat / watermelon / ...）。 */
  cropKey: string;
  quantity: number;
}

export interface FarmTechTreeEffect {
  name: string;
  value: number;
  unit: string;
}

export interface FarmTechTreeNode {
  id: string;
  name: string;
  description: string;
  effectDesc: string;
  costs: FarmTechTreeCost[];
  effects: FarmTechTreeEffect[];
  prereqIds: string[];
  /** 可选节点图标（静态资源路径）；为空时节点显示名字前两个字。 */
  icon: string;
  /** 节点圆形直径（像素，32–200，默认 72）。 */
  size: number;
  /** 科技树面板内的百分比坐标（0–100）。 */
  x: number;
  y: number;
}

export interface FarmTechTreeCropView {
  cropKey: string;
  cropName: string;
  row: number;
  nodes: FarmTechTreeNode[];
  revision: number;
  updatedAt: string;
  /** 非作物树的独立底图；作物树为空，使用作物结果期雪碧图。 */
  backgroundImage?: string;
}

export interface FarmTechTreePayload {
  canEdit: boolean;
  trees: FarmTechTreeCropView[];
  /** 当前查看者农场所选土地（未认领默认黄土地）；仅用于“土地改造”树的底图选择。 */
  viewerLandKey?: 'yellow_land' | 'red_land' | 'black_land';
  landBackgrounds?: Record<string, string>;
}

export interface FarmTechTreeCropEffects {
  yieldPct: number;
  growthPct: number;
  /** 原价应付百分比；null=没有解锁任何种子价格效果。 */
  seedPricePct: number | null;
  /** 肥料树「肥料肥力增加」百分点（同类只取最高值）。 */
  fertilizerYieldPct: number;
  /** 肥料树「肥料加速增加」分钟数（同类只取最高值；先加到肥料原配置再乘土地倍率）。 */
  fertilizerGrowthMinutes: number;
  /** 肥料树「所有肥料价格」原价应付百分比；null=无。 */
  fertilizerPricePct: number | null;
  /** 小偷树：用券/超级偷窃拜访的冷却缩减分钟数（同类取最高，进阶覆盖入门）。 */
  theftCooldownReductionMinutes: number;
  /** 小偷树：有偷菜额度的拜访增加的偷菜次数（同类取最高，进阶覆盖入门）。 */
  stealQuotaBonus: number;
  /** 小偷树：普通作物/巨大化果实最终到手收益加成百分比（同类取最高，进阶覆盖入门）。 */
  theftYieldBonusPct: number;
  /** 小偷树：造成的东道主减产加成百分点（同类取最高，进阶覆盖入门）。 */
  theftPenaltyBonusPct: number;
  /** 土地改造树：每个需水阶段开始时无需浇水的概率（同类取最高，单位%）。 */
  noWaterChancePct: number;
  /** 土地改造树：完整收获时留存1颗种子的概率（同类取最高，单位%）。 */
  seedRetentionChancePct: number;
  /** 土地改造树：访客踩中地雷后地雷保留可再次触发的概率（单位%）。 */
  mineReuseChancePct: number;
  /** 土地改造树：收音机天气出错率降低的百分点（基础10%）。 */
  radioErrorReductionPct: number;
  /** 土地改造树：进入新阶段时自动除草的概率（单位%，配置值为负数按绝对值计）。 */
  autoWeedChancePct: number;
  /** 土地改造树：土地自身收获倍率加成百分点（同类只取最高阶）。 */
  landHarvestBonusPct: number;
  /** 土地改造树：是否获得1×4花坛（0/1）。 */
  flowerbedCount: number;
  /** 土地改造树：主土地新增地块数（最高4，达到4启用4×4规格）。 */
  extraLandSlots: number;
  /** 土地改造树：已解锁的观赏作物种子名（按「解锁…种子」效果名解析，去重）。 */
  ornamentalSeedUnlockNames: string[];
}

export interface FarmTechTreeEffectTotals {
  unlockedNodeIds: string[];
  byCrop: Record<string, FarmTechTreeCropEffects>;
}

export type FarmTechTreeValidation = { ok: true; nodes: FarmTechTreeNode[] } | { ok: false; error: string };

function fail(error: string): { ok: false; error: string } {
  return { ok: false, error };
}

function textOf(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim() : '';
}

function charCount(value: string): number {
  return Array.from(value).length;
}

function finiteNumber(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw.trim() !== '' && Number.isFinite(Number(raw))) return Number(raw);
  return null;
}

/**
 * 校验一次整棵作物科技树的节点列表（保存时使用）。节点内嵌消耗品、效果和前置关系，
 * 前置必须全部存在于同一棵树、不能自引用、不能成环。返回规范化后的节点（去掉多余空白）。
 */
export function normalizeFarmTechTreeNodes(cropKey: string, raw: unknown): FarmTechTreeValidation {
  if (!FARM_TECH_TREE_TREE_KEYS.includes(cropKey)) return fail('未知的作物科技树');
  if (!Array.isArray(raw)) return fail('节点列表格式错误');
  if (raw.length > FARM_TECH_TREE_MAX_NODES) return fail(`每棵科技树最多 ${FARM_TECH_TREE_MAX_NODES} 个节点`);

  const out: FarmTechTreeNode[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i] as Record<string, unknown> | null;
    const prefix = `第 ${i + 1} 个节点：`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) return fail(prefix + '格式错误');

    const id = textOf(item.id);
    if (!id) return fail(prefix + '缺少节点标识');
    if (id.length > 64 || !/^[A-Za-z0-9_-]+$/.test(id)) return fail(prefix + '节点标识只能包含字母、数字、下划线和短横线');
    if (seen.has(id)) return fail(prefix + '节点标识重复');
    seen.add(id);

    const name = textOf(item.name);
    if (!name) return fail(prefix + '节点名字不能为空');
    if (charCount(name) > FARM_TECH_TREE_NAME_MAX) return fail(prefix + `节点名字最多 ${FARM_TECH_TREE_NAME_MAX} 个字`);
    const description = textOf(item.description);
    if (charCount(description) > FARM_TECH_TREE_DESC_MAX) return fail(prefix + `简介最多 ${FARM_TECH_TREE_DESC_MAX} 个字`);
    const effectDesc = textOf(item.effectDesc);
    if (charCount(effectDesc) > FARM_TECH_TREE_EFFECT_DESC_MAX) return fail(prefix + `效果说明最多 ${FARM_TECH_TREE_EFFECT_DESC_MAX} 个字`);
    const icon = textOf(item.icon);
    if (icon && (icon.length > 300 || icon.includes('..') || !/^\/FSfarm\/assets\/[A-Za-z0-9_./-]+\.(?:png|jpe?g|webp)$/.test(icon))) {
      return fail(prefix + '节点图标路径无效');
    }
    const sizeRaw = item.size === undefined || item.size === null || item.size === '' ? FARM_TECH_TREE_NODE_SIZE_DEFAULT : finiteNumber(item.size);
    if (sizeRaw === null || !Number.isInteger(sizeRaw) || sizeRaw < FARM_TECH_TREE_NODE_SIZE_MIN || sizeRaw > FARM_TECH_TREE_NODE_SIZE_MAX) {
      return fail(prefix + `节点大小必须是 ${FARM_TECH_TREE_NODE_SIZE_MIN}–${FARM_TECH_TREE_NODE_SIZE_MAX} 的整数像素`);
    }

    const x = finiteNumber(item.x);
    const y = finiteNumber(item.y);
    if (x === null || y === null) return fail(prefix + '坐标必须是数字');
    if (x < 0 || x > 100 || y < 0 || y > 100) return fail(prefix + '坐标必须在 0 到 100 之间');

    if (item.costs !== undefined && !Array.isArray(item.costs)) return fail(prefix + '消耗品格式错误');
    const rawCosts = (item.costs as unknown[] | undefined) ?? [];
    if (rawCosts.length > FARM_TECH_TREE_COSTS_MAX) return fail(prefix + `消耗品最多 ${FARM_TECH_TREE_COSTS_MAX} 条`);
    const costs: FarmTechTreeCost[] = [];
    const costCrops = new Set<string>();
    for (const c of rawCosts) {
      if (!c || typeof c !== 'object' || Array.isArray(c)) return fail(prefix + '消耗品格式错误');
      const cc = c as Record<string, unknown>;
      const ccKey = textOf(cc.cropKey);
      if (!FARM_TECH_TREE_COST_KEYS.includes(ccKey)) return fail(prefix + '消耗品包含未知作物');
      if (costCrops.has(ccKey)) return fail(prefix + '同一作物的消耗品只能填一条');
      costCrops.add(ccKey);
      const qty = finiteNumber(cc.quantity);
      if (qty === null || !Number.isInteger(qty) || qty < 1 || qty > 1000000000) return fail(prefix + '消耗品数量必须是正整数');
      costs.push({ cropKey: ccKey, quantity: qty });
    }

    if (item.effects !== undefined && !Array.isArray(item.effects)) return fail(prefix + '效果数值格式错误');
    const rawEffects = (item.effects as unknown[] | undefined) ?? [];
    if (rawEffects.length > FARM_TECH_TREE_EFFECTS_MAX) return fail(prefix + `效果数值最多 ${FARM_TECH_TREE_EFFECTS_MAX} 条`);
    const effects: FarmTechTreeEffect[] = [];
    for (const e of rawEffects) {
      if (!e || typeof e !== 'object' || Array.isArray(e)) return fail(prefix + '效果数值格式错误');
      const ee = e as Record<string, unknown>;
      const ename = textOf(ee.name);
      if (!ename) return fail(prefix + '效果数值缺少名称');
      if (charCount(ename) > FARM_TECH_TREE_EFFECT_NAME_MAX) return fail(prefix + `效果名称最多 ${FARM_TECH_TREE_EFFECT_NAME_MAX} 个字`);
      const value = finiteNumber(ee.value);
      if (value === null || Math.abs(value) > 1000000000) return fail(prefix + '效果数值必须是数字');
      if ((ename.includes('种子价格') || ename.includes('肥料价格')) && (value < 0 || value > 100)) return fail(prefix + '价格百分比需在 0–100 之间');
      const unit = textOf(ee.unit);
      if (charCount(unit) > FARM_TECH_TREE_UNIT_MAX) return fail(prefix + `效果单位最多 ${FARM_TECH_TREE_UNIT_MAX} 个字`);
      effects.push({ name: ename, value, unit });
    }

    if (item.prereqIds !== undefined && !Array.isArray(item.prereqIds)) return fail(prefix + '前置节点格式错误');
    const rawPre = (item.prereqIds as unknown[] | undefined) ?? [];
    const prereqIds: string[] = [];
    for (const p of rawPre) {
      const pId = textOf(p);
      if (!pId) return fail(prefix + '前置节点标识不能为空');
      if (pId === id) return fail(prefix + '节点不能把自己设为前置');
      if (!prereqIds.includes(pId)) prereqIds.push(pId);
    }

    out.push({ id, name, description, effectDesc, costs, effects, prereqIds, icon, size: sizeRaw, x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 });
  }

  const byId = new Map(out.map((n) => [n.id, n]));
  for (const n of out) {
    for (const p of n.prereqIds) {
      if (!byId.has(p)) return fail(`第「${n.name}」个节点的前置节点不存在`);
    }
  }
  // 0 未访问 / 1 正在访问 / 2 已完成；有回边即有环。
  const state = new Map<string, number>();
  const hasCycle = (id: string): boolean => {
    const s = state.get(id) || 0;
    if (s === 1) return true;
    if (s === 2) return false;
    state.set(id, 1);
    for (const p of byId.get(id)?.prereqIds || []) if (hasCycle(p)) return true;
    state.set(id, 2);
    return false;
  };
  for (const n of out) if (hasCycle(n.id)) return fail('前置节点存在循环依赖');

  return { ok: true, nodes: out };
}

/** 由前置关系反推后置节点（同一棵树的节点 id → 它的后置 id 列表）。 */
export function listFarmTechTreeSuccessors(nodes: FarmTechTreeNode[]): Record<string, string[]> {
  const result: Record<string, string[]> = Object.create(null);
  for (const node of nodes) {
    for (const pre of node.prereqIds || []) {
      if (!result[pre]) result[pre] = [];
      if (!result[pre].includes(node.id)) result[pre].push(node.id);
    }
  }
  return result;
}
