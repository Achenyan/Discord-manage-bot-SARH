/** FS农场 · 极巨化：作物注册表派生的雕像定义、独立雕像仓库与九宫格常量 */
import { FARM_CROP_NAMES, FARM_CROP_REGISTRY, gmaxStatueImagePath } from './farm/crop-registry';
export const FARM_GIGANTAMAX_CHANCE_PCT = 50;
export const FARM_GIGANTAMAX_MULTIPLIER = 9;
export const FARM_GIGANTAMAX_CROP_NAMES = FARM_CROP_NAMES;
export const FARM_GIGANTAMAX_FERTILIZER_SEQUENCE = [28, 29, 30] as const;

export interface FarmGigantamaxRecipeProgress {
  /** 是否已经用普通肥料开启配方 */
  started: boolean;
  /** 已完成的配方步数（0~3） */
  progress: number;
  /** 下一步应使用的肥料商品 ID；已完成返回 null */
  nextId: number | null;
  /** 开始后曾插入错误肥料，本批配方已失效 */
  broken: boolean;
}

/**
 * 从中心格肥料事件读取极巨化三连进度。
 * - 尚未出现普通肥料时，之前的其他肥料视为普通催熟，不污染配方；
 * - 普通肥料开启后只接受高级肥料、金坷垃，插入其他肥料则本批配方失效；
 * - 兼容旧版一键施肥在换阶段后重复写入的已完成步骤（例如 28,28,29），重复项不再推进进度也不判失效。
 * 新操作会由单株/一键施肥入口在写入前拦截重复或错误肥料，不再产生这类日志。
 */
export function getFarmGigantamaxRecipeProgress(
  events: Array<{ itemId?: unknown; at?: unknown; gmaxPlotIds?: unknown; gmaxCropIds?: unknown }>,
  notBeforeMs = 0,
  binding?: { plotIds: readonly number[]; cropIds: readonly number[] } | null,
): FarmGigantamaxRecipeProgress {
  const seq = FARM_GIGANTAMAX_FERTILIZER_SEQUENCE;
  let started = false;
  let progress = 0;
  let broken = false;
  for (const event of events) {
    const boundPlotIds = Array.isArray(event?.gmaxPlotIds) ? (event.gmaxPlotIds as unknown[]).map(Number) : null;
    const boundCropIds = Array.isArray(event?.gmaxCropIds) ? (event.gmaxCropIds as unknown[]).map(Number) : null;
    const hasBinding = !!boundPlotIds && !!boundCropIds && boundPlotIds.length === 9 && boundCropIds.length === 9;
    if (binding && hasBinding && boundPlotIds && boundCropIds) {
      // 新配方事件按写入时的地块实例 ID + 作物组合精确绑定；同秒替换任一格后实例不同，旧进度立即失效。
      const sameBatch = binding.plotIds.length === 9 && binding.cropIds.length === 9
        && boundPlotIds.every((id, i) => id > 0 && id === Number(binding.plotIds[i]))
        && boundCropIds.every((id, i) => id === Number(binding.cropIds[i]));
      if (!sameBatch) continue;
    } else if (notBeforeMs > 0 && !(Number(event?.at) >= notBeforeMs)) {
      // 兼容历史未绑定事件（以及尚无绑定参数的旧调用）：仍按当前九格最晚种植时间过滤旧批次。
      continue;
    }
    const id = Number(event?.itemId || 0);
    if (!started) {
      if (id === seq[0]) {
        started = true;
        progress = 1;
      }
      continue;
    }
    if (progress >= seq.length) continue;
    if (id === seq[progress]) {
      progress++;
      continue;
    }
    // 旧机制允许在后续生长阶段继续普通施肥；同一已完成步骤的重复记录不破坏有效前缀。
    if (seq.slice(0, progress).includes(id as (typeof seq)[number])) continue;
    broken = true;
  }
  return {
    started,
    progress,
    nextId: progress < seq.length ? seq[progress] : null,
    broken,
  };
}
export const FARM_GIGANTAMAX_BLOCKS = [
  { key: 'gigantamax_left', centerSlot: 5, slots: [0, 1, 2, 4, 5, 6, 8, 9, 10] as const },
  { key: 'gigantamax_right', centerSlot: 6, slots: [1, 2, 3, 5, 6, 7, 9, 10, 11] as const },
  { key: 'gigantamax_bottom_left', centerSlot: 9, slots: [4, 5, 6, 8, 9, 10, 12, 13, 14] as const },
  { key: 'gigantamax_bottom_right', centerSlot: 10, slots: [5, 6, 7, 9, 10, 11, 13, 14, 15] as const },
];

export interface GigantamaxDef {
  key: string;
  cropName: string;
  statueName: string;
}

export const FARM_GIGANTAMAX_DEFS: GigantamaxDef[] = FARM_CROP_REGISTRY.map((c) => ({
  key: c.key,
  cropName: c.name,
  statueName: `极巨化${c.name}雕像`,
}));

export function getGigantamaxDefByCropName(name: unknown): GigantamaxDef | null {
  const key = String(name ?? '').trim();
  return FARM_GIGANTAMAX_DEFS.find((d) => d.cropName === key) || null;
}

export function getGigantamaxDefByKey(raw: unknown): GigantamaxDef | null {
  const key = String(raw ?? '').trim();
  return FARM_GIGANTAMAX_DEFS.find((d) => d.key === key) || null;
}

export function gigantamaxStatueImagePath(rawKey: unknown, base: 'yellow' | 'red' | 'black' = 'yellow'): string {
  const def = getGigantamaxDefByKey(rawKey);
  return gmaxStatueImagePath(base, def?.key || 'wheat');
}

/** 成就仓库：极巨化作物采收时 +1，不消耗；可配置为农场展品 */
export async function addGigantamaxStatue(db: D1Database, guildId: string, userId: string, statueKey: string, delta: number): Promise<number> {
  const d = Math.trunc(Number(delta) || 0);
  const row = await db
    .prepare("INSERT INTO farm_gigantamax_statues (guild_id, user_id, statue_key, quantity, updated_at) VALUES (?, ?, ?, MAX(0, ?), datetime('now')) ON CONFLICT(guild_id, user_id, statue_key) DO UPDATE SET quantity = MAX(0, quantity + ?), updated_at = datetime('now') RETURNING quantity")
    .bind(guildId, userId, statueKey, d, d)
    .first<{ quantity: number }>();
  return Number(row?.quantity ?? 0);
}

export async function listGigantamaxStatues(db: D1Database, guildId: string, userId: string): Promise<Array<GigantamaxDef & { quantity: number }>> {
  const res = await db.prepare('SELECT statue_key, quantity FROM farm_gigantamax_statues WHERE guild_id = ? AND user_id = ? AND quantity > 0').bind(guildId, userId).all<{ statue_key: string; quantity: number }>().catch(() => ({ results: [] as Array<{ statue_key: string; quantity: number }> }));
  const counts = new Map<string, number>();
  for (const r of res.results ?? []) counts.set(String(r.statue_key), Number(r.quantity) || 0);
  return FARM_GIGANTAMAX_DEFS.filter((d) => (counts.get(d.key) || 0) > 0).map((d) => ({ ...d, quantity: counts.get(d.key) || 0 }));
}
