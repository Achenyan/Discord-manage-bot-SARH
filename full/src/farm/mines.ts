/** FS农场 · 土豆地雷布局与埋设。 */
import { FARM_OFFLINE_BLOCK_MESSAGE, isFarmerOffline } from '../farm-offline';
import { Env } from '../types';
import { FarmCrop, listFarmCrops } from './crops';
import { FARM_GIANT_BLOCKS } from './giant-repository';
import { FARM_SLOT_COUNT, FarmPlot } from './growth';
import { FARM_MAIN_SLOT_COUNT_EXPANDED, getFarmLandTechEffects, isFlowerbedSlot } from './land-tech';
import { listFarmPlots } from './plot-repository';
import { FarmActionResult } from './plots';
import { hasFarmToolKind } from './tool-ownership';
import { farmD1Changes } from './foundation';
export interface FarmPotatoMineTrap {
  mineId: number;
  mineVersion: number;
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
  if (!Number.isInteger(n) || n < 0 || n >= FARM_MAIN_SLOT_COUNT_EXPANDED) return null;
  const block = FARM_GIANT_BLOCKS.find((b) => b.slots.includes(n));
  return block ? { key: block.key, slots: [...block.slots] } : null;
}

/** 从东道主地块列表提取所有已埋土豆地雷的伪装巨大化区域（供拜访者视图/踩雷判定复用）。 */
export function listFarmPotatoMineTraps(
  plots: Array<Pick<FarmPlot, 'id' | 'state_version' | 'slot' | 'crop_id' | 'potato_mine'>>,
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
      mineId: Number(p.id),
      mineVersion: Number(p.state_version) || 0,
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
  plots: Array<Pick<FarmPlot, 'id' | 'state_version' | 'slot' | 'crop_id' | 'potato_mine'>>,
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
  if (!Number.isInteger(n) || !((n >= 0 && n < 12) || (n >= 12 && n < FARM_MAIN_SLOT_COUNT_EXPANDED))) return { ok: false, message: isFlowerbedSlot(n) ? '花坛不可埋设土豆地雷' : '未知地块' };
  const [offline, hasMine, crops, plots, landTech] = await Promise.all([
    isFarmerOffline(env.DB, guildId, userId),
    hasFarmToolKind(env, guildId, userId, 'POTATO_MINE').catch(() => false),
    listFarmCrops(env.DB, guildId).catch(() => [] as FarmCrop[]),
    listFarmPlots(env.DB, guildId, userId).catch(() => [] as FarmPlot[]),
    getFarmLandTechEffects(env.DB, guildId, userId),
  ]);
  if (n >= 12 && n >= 12 + landTech.extraLandSlots) return { ok: false, message: '该地块尚未解锁（需要土地改造·土地扩展）' };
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
  const overlapping = Array.from({ length: FARM_MAIN_SLOT_COUNT_EXPANDED }, (_, s) => s)
    .filter(s => getFarmPotatoMineBlock(s)?.slots.some(candidate => block.slots.includes(candidate)));
  const tool = await findMineTool(env, guildId, userId, 'POTATO_MINE');
  if (!tool) return { ok: false, message: '背包里没有土豆地雷了，请先到 /供销社 购买。' };
  const results = await env.DB.batch([
    env.DB.prepare(`UPDATE farm_plots SET potato_mine = 1, state_version = state_version + 1, updated_at = datetime('now')
      WHERE id = ? AND guild_id = ? AND user_id = ? AND state_version = ? AND giant_id = 0
        AND weather_destroyed = 0 AND dry_withered = 0 AND stolen_by = '' AND potato_mine = 0
        AND EXISTS (SELECT 1 FROM farm_players WHERE guild_id = ? AND user_id = ? AND offline_mode = 0)
        AND NOT EXISTS (SELECT 1 FROM farm_plots WHERE guild_id = ? AND user_id = ? AND potato_mine = 1
          AND slot IN (SELECT value FROM json_each(?)))
        AND EXISTS (SELECT 1 FROM farm_tool_inventory WHERE guild_id = ? AND user_id = ? AND item_id = ? AND quantity > 0)`)
      .bind(plot.id,guildId,userId,Number(plot.state_version)||0,guildId,userId,guildId,userId,JSON.stringify(overlapping),guildId,userId,tool.item_id),
    env.DB.prepare("UPDATE farm_tool_inventory SET quantity=quantity-1,updated_at=datetime('now') WHERE guild_id=? AND user_id=? AND item_id=? AND changes()=1 RETURNING quantity")
      .bind(guildId,userId,tool.item_id),
  ]);
  if (!farmD1Changes(results[0])) return { ok: false, message: '埋雷失败：地块状态或道具库存有变化，本次未扣道具' };
  const left = Number((results[1]?.results?.[0] as { quantity?: number })?.quantity ?? 0);
  return { ok: true, message: `已在第 ${n + 1} 号地埋下土豆地雷（消耗 1 个，背包剩余 ×${left}）。拜访者会看到埋雷格所在2×2方格伪装成巨大化果实，尝试偷取时触发地雷。` };
}


/** 同类农具存在多个商品时只消耗一条库存。 */
export async function findMineTool(env: Env, guildId: string, userId: string, kind: 'POTATO_MINE' | 'HERBICIDE_SPRAY') {
  return env.DB.prepare(`SELECT inv.item_id FROM farm_tool_inventory inv JOIN seniority_shop_items i
    ON i.id=inv.item_id AND i.guild_id=inv.guild_id
    WHERE inv.guild_id=? AND inv.user_id=? AND inv.quantity>0 AND i.shop_key='farm'
      AND i.item_type='FARM_TOOL' AND UPPER(TRIM(i.tool_kind))=?
    ORDER BY inv.item_id LIMIT 1`).bind(guildId,userId,kind).first<{item_id:number}>();
}
