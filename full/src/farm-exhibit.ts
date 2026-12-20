/** FS农场 · 金巨大化展品：雕像定义、仓库、农场展示配置与展示图 */
import type { Env } from './types';
import { FARM_GIGANTAMAX_DEFS, getGigantamaxDefByKey, listGigantamaxStatues } from './farm-gigantamax';
import { FARM_CROP_REGISTRY, goldenExhibitImagePath, gmaxStatueImagePath } from './farm/crop-registry';

export interface GoldenExhibitDef {
  key: string;
  cropName: string;
  statueName: string;
}
export const GIGANTAMAX_EXHIBIT_PREFIX = 'gmax:';
export const TV_EXHIBIT_KEY = 'tv:crt';
export const TV_EXHIBIT_IMAGE_PATH = '/FSfarm/assets/exhibits/exhibit_tv.png';
export const TV_EXHIBIT_DEF: GoldenExhibitDef = { key: TV_EXHIBIT_KEY, cropName: '电视机', statueName: '复古电视机' };
export interface AnyExhibitDef extends GoldenExhibitDef { kind: 'golden' | 'gigantamax' | 'tv'; }

/** 全部内置作物的金巨大化雕像；顺序与黄金巨大化雪碧图一致，由作物注册表派生 */
export const FARM_GOLDEN_EXHIBITS: GoldenExhibitDef[] = FARM_CROP_REGISTRY.map((c) => ({
  key: c.key,
  cropName: c.name,
  statueName: `金巨大化${c.name}雕像`,
}));

/** 特殊配方所用的金坷垃商店物品 ID（当前线上配置为 30 号） */
export const FARM_GOLD_FERTILIZER_ITEM_ID = 30;
/** 完整特殊配方保底普通巨大化后的金化概率（百分比） */
export const FARM_GOLD_GIANT_CHANCE_PCT = 10;
/** 金锄头沤肥快照的产量加成百分比（200 即下一棵 ×3） */
export const FARM_GOLD_HOE_COMPOST_PCT = 200;
/** 展品配置选项里用于撤下当前展品的保留值 */
export const FARM_EXHIBIT_CLEAR_VALUE = '__clear__';

export function getGoldenExhibitByCropName(name: unknown): GoldenExhibitDef | null {
  const n = String(name ?? '').trim();
  return FARM_GOLDEN_EXHIBITS.find((d) => d.cropName === n) || null;
}

export function getGoldenExhibitByKey(key: unknown): GoldenExhibitDef | null {
  const k = String(key ?? '').trim();
  return FARM_GOLDEN_EXHIBITS.find((d) => d.key === k) || null;
}
export function getAnyExhibitByKey(key: unknown): AnyExhibitDef | null {
  const k = String(key ?? '').trim();
  if (k === TV_EXHIBIT_KEY) return { ...TV_EXHIBIT_DEF, kind: 'tv' };
  if (k.startsWith(GIGANTAMAX_EXHIBIT_PREFIX)) {
    const d = getGigantamaxDefByKey(k.slice(GIGANTAMAX_EXHIBIT_PREFIX.length));
    return d ? { key: k, cropName: d.cropName, statueName: d.statueName, kind: 'gigantamax' } : null;
  }
  const g = getGoldenExhibitByKey(k);
  return g ? { ...g, kind: 'golden' } : null;
}

export type ExhibitBaseColor = 'yellow' | 'red' | 'black';
export function exhibitBaseColorForLand(landKey: unknown): ExhibitBaseColor {
  if (landKey === 'red_land') return 'red';
  if (landKey === 'black_land') return 'black';
  return 'yellow';
}

export function farmExhibitImagePath(landKey: unknown, exhibitKey: string): string {
  if (String(exhibitKey || '').trim() === TV_EXHIBIT_KEY) return TV_EXHIBIT_IMAGE_PATH;
  const base = exhibitBaseColorForLand(landKey);
  if (exhibitKey.startsWith(GIGANTAMAX_EXHIBIT_PREFIX)) {
    const g = getGigantamaxDefByKey(exhibitKey.slice(GIGANTAMAX_EXHIBIT_PREFIX.length));
    return gmaxStatueImagePath(base, g?.key || 'wheat');
  }
  return goldenExhibitImagePath(base, exhibitKey);
}

/** 查询某件展品当前归属数量：金/极巨化看雕像仓库，电视机看永久农具背包。 */
export async function getFarmExhibitOwnedQuantity(db: D1Database, guildId: string, userId: string, def: AnyExhibitDef): Promise<number> {
  if (def.kind === 'tv') {
    const row = await db
      .prepare(
        `SELECT COALESCE(SUM(inv.quantity), 0) AS n
           FROM farm_tool_inventory inv
           JOIN seniority_shop_items i ON i.id = inv.item_id
          WHERE inv.guild_id = ? AND inv.user_id = ? AND inv.quantity > 0
            AND i.guild_id = ? AND i.shop_key = 'farm' AND i.item_type = 'FARM_TOOL'
            AND UPPER(TRIM(i.tool_kind)) = 'TV'`
      )
      .bind(guildId, userId, guildId)
      .first<{ n: number }>()
      .catch(() => null);
    return Number(row?.n ?? 0) || 0;
  }
  const table = def.kind === 'gigantamax' ? 'farm_gigantamax_statues' : 'farm_golden_statues';
  const ownKey = def.kind === 'gigantamax' && def.key.startsWith(GIGANTAMAX_EXHIBIT_PREFIX)
    ? def.key.slice(GIGANTAMAX_EXHIBIT_PREFIX.length)
    : def.key;
  const own = await db.prepare(`SELECT quantity FROM ${table} WHERE guild_id = ? AND user_id = ? AND statue_key = ?`).bind(guildId, userId, ownKey).first<{ quantity: number }>().catch(() => null);
  return Number(own?.quantity ?? 0) || 0;
}

/** 展品自动补全用：金巨大化与极巨化两类独立仓库合并，值用前缀区分。 */
export async function listExhibitStatues(db: D1Database, guildId: string, userId: string): Promise<Array<AnyExhibitDef & { quantity: number }>> {
  const [gold, gmax] = await Promise.all([listGoldenStatues(db, guildId, userId), listGigantamaxStatues(db, guildId, userId)]);
  const tvQty = await getFarmExhibitOwnedQuantity(db, guildId, userId, { ...TV_EXHIBIT_DEF, kind: 'tv' });
  return [
    ...gold.map((d) => ({ key: d.key, cropName: d.cropName, statueName: d.statueName, quantity: d.quantity, kind: 'golden' as const })),
    ...gmax.map((d) => ({ key: `${GIGANTAMAX_EXHIBIT_PREFIX}${d.key}`, cropName: d.cropName, statueName: d.statueName, quantity: d.quantity, kind: 'gigantamax' as const })),
    ...(tvQty > 0 ? [{ ...TV_EXHIBIT_DEF, quantity: tvQty, kind: 'tv' as const }] : []),
  ];
}

/** 可回收的展品全集：所有金巨大化作物雕像与所有极巨化作物雕像，明确排除电视机。 */
export function listRecyclableExhibits(): AnyExhibitDef[] {
  return [
    ...FARM_GOLDEN_EXHIBITS.map((d) => ({ ...d, kind: 'golden' as const })),
    ...FARM_GIGANTAMAX_DEFS.map((d) => ({
      key: `${GIGANTAMAX_EXHIBIT_PREFIX}${d.key}`,
      cropName: d.cropName,
      statueName: d.statueName,
      kind: 'gigantamax' as const,
    })),
  ];
}

export interface RecyclableExhibitStorage {
  def: AnyExhibitDef;
  table: 'farm_golden_statues' | 'farm_gigantamax_statues';
  statueKey: string;
}

/** 将配置/需求中的展品 key 解析为雕像仓库位置；电视机和未知 key 返回 null，不参与回收。 */
export function resolveRecyclableExhibitStorage(rawKey: unknown): RecyclableExhibitStorage | null {
  const def = getAnyExhibitByKey(rawKey);
  if (!def || def.kind === 'tv') return null;
  if (def.kind === 'gigantamax') {
    return {
      def,
      table: 'farm_gigantamax_statues',
      statueKey: def.key.startsWith(GIGANTAMAX_EXHIBIT_PREFIX) ? def.key.slice(GIGANTAMAX_EXHIBIT_PREFIX.length) : def.key,
    };
  }
  return { def, table: 'farm_golden_statues', statueKey: def.key };
}

/** 回收结算用：读取所有可回收展品库存（金巨大化用原 key，极巨化统一加 gmax: 前缀）。查询失败直接抛出，不当成零库存。 */
export async function loadRecyclableExhibitInventory(db: D1Database, guildId: string, userId: string): Promise<Map<string, number>> {
  const [gold, gmax] = await Promise.all([
    db.prepare('SELECT statue_key, quantity FROM farm_golden_statues WHERE guild_id = ? AND user_id = ? AND quantity > 0').bind(guildId, userId).all<{ statue_key: string; quantity: number }>(),
    db.prepare('SELECT statue_key, quantity FROM farm_gigantamax_statues WHERE guild_id = ? AND user_id = ? AND quantity > 0').bind(guildId, userId).all<{ statue_key: string; quantity: number }>(),
  ]);
  const inventory = new Map<string, number>();
  for (const row of gold.results ?? []) inventory.set(String(row.statue_key), Math.max(0, Math.trunc(Number(row.quantity) || 0)));
  for (const row of gmax.results ?? []) inventory.set(`${GIGANTAMAX_EXHIBIT_PREFIX}${String(row.statue_key)}`, Math.max(0, Math.trunc(Number(row.quantity) || 0)));
  return inventory;
}

/** 给玩家仓库增加/减少某一种金巨大化雕像，返回改后数量 */
export async function addGoldenStatue(db: D1Database, guildId: string, userId: string, exhibitKey: string, delta: number): Promise<number> {
  const def = getGoldenExhibitByKey(exhibitKey);
  if (!def) return 0;
  const d = Math.trunc(Number(delta) || 0);
  const row = await db
    .prepare("INSERT INTO farm_golden_statues (guild_id, user_id, statue_key, quantity, updated_at) VALUES (?, ?, ?, MAX(0, ?), datetime('now')) ON CONFLICT(guild_id, user_id, statue_key) DO UPDATE SET quantity = MAX(0, quantity + ?), updated_at = datetime('now') RETURNING quantity")
    .bind(guildId, userId, def.key, d, d)
    .first<{ quantity: number }>();
  return Number(row?.quantity ?? 0);
}

export async function listGoldenStatues(db: D1Database, guildId: string, userId: string): Promise<Array<GoldenExhibitDef & { quantity: number }>> {
  const res = await db.prepare('SELECT statue_key, quantity FROM farm_golden_statues WHERE guild_id = ? AND user_id = ? AND quantity > 0').bind(guildId, userId).all<{ statue_key: string; quantity: number }>().catch(() => ({ results: [] as Array<{ statue_key: string; quantity: number }> }));
  const quantities = new Map<string, number>();
  for (const r of res.results ?? []) quantities.set(String(r.statue_key), Number(r.quantity) || 0);
  return FARM_GOLDEN_EXHIBITS.filter((d) => (quantities.get(d.key) || 0) > 0).map((d) => ({ ...d, quantity: quantities.get(d.key) || 0 }));
}

export async function getGoldenExhibitConfig(db: D1Database, guildId: string, userId: string): Promise<string> {
  const row = await db.prepare('SELECT exhibit_key FROM farm_players WHERE guild_id = ? AND user_id = ?').bind(guildId, userId).first<{ exhibit_key?: string }>().catch(() => null);
  return String(row?.exhibit_key || '');
}

/** 配置展品：传入空值/保留值撤下；否则必须已拥有至少 1 座，不消耗库存 */
export async function setGoldenExhibit(env: Env, guildId: string, userId: string, rawKey: unknown): Promise<{ ok: boolean; message: string; key?: string; def?: AnyExhibitDef | null }> {
  const player = await env.DB.prepare('SELECT user_id FROM farm_players WHERE guild_id = ? AND user_id = ?').bind(guildId, userId).first<{ user_id: string }>().catch(() => null);
  if (!player) return { ok: false, message: '请先认领土地，再配置展品' };
  const raw = String(rawKey ?? '').trim();
  if (!raw || raw === FARM_EXHIBIT_CLEAR_VALUE) {
    await env.DB.prepare("UPDATE farm_players SET exhibit_key = '', updated_at = datetime('now') WHERE guild_id = ? AND user_id = ?").bind(guildId, userId).run();
    return { ok: true, message: '已撤下当前展品。', key: '', def: null };
  }
  const def = getAnyExhibitByKey(raw);
  if (!def) return { ok: false, message: '未知的展品类型' };
  const owned = await getFarmExhibitOwnedQuantity(env.DB, guildId, userId, def);
  if (owned <= 0) {
    const lack = def.kind === 'tv' ? '你还没有拥有「电视机」，请先在 /供销社 农具类别购买。' : `你还没有拥有「${def.statueName}」，无法配置展示。`;
    return { ok: false, message: lack };
  }
  await env.DB.prepare("UPDATE farm_players SET exhibit_key = ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ?").bind(def.key, guildId, userId).run();
  return { ok: true, message: `展品配置成功：${def.statueName}。已摆上展台，可在 /我的农场 查看。`, key: def.key, def };
}

/** 生成带图展品 embed；未配置或已无库存则返回 null */
export async function buildGoldenExhibitEmbed(env: Env, guildId: string, userId: string, landKey: unknown, title: string): Promise<any | null> {
  const key = await getGoldenExhibitConfig(env.DB, guildId, userId).catch(() => '');
  const def = getAnyExhibitByKey(key);
  if (!def) return null;
  const owned = await getFarmExhibitOwnedQuantity(env.DB, guildId, userId, def).catch(() => 0);
  if (owned <= 0) return null;
  const origin = String(env.ORIGIN ?? 'https://fs.achenyan.xyz').replace(/\/$/, '');
  return { title, image: { url: `${origin}${farmExhibitImagePath(landKey, def.key)}` } };
}
