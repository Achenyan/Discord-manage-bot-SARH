/** FS农场 · 极巨化：四作物雕像定义、独立雕像仓库与九宫格常量 */
export const FARM_GIGANTAMAX_CHANCE_PCT = 50;
export const FARM_GIGANTAMAX_MULTIPLIER = 9;
export const FARM_GIGANTAMAX_CROP_NAMES = ['小麦', '西瓜', '番茄', '大白菜'] as const;
export const FARM_GIGANTAMAX_FERTILIZER_SEQUENCE = [28, 29, 30] as const;
export const FARM_GIGANTAMAX_BLOCKS = [
  { key: 'gigantamax_left', centerSlot: 5, slots: [0, 1, 2, 4, 5, 6, 8, 9, 10] as const },
  { key: 'gigantamax_right', centerSlot: 6, slots: [1, 2, 3, 5, 6, 7, 9, 10, 11] as const },
];

export interface GigantamaxDef {
  key: 'wheat' | 'watermelon' | 'tomato' | 'cabbage';
  cropName: string;
  statueName: string;
}

export const FARM_GIGANTAMAX_DEFS: GigantamaxDef[] = [
  { key: 'wheat', cropName: '小麦', statueName: '极巨化小麦雕像' },
  { key: 'watermelon', cropName: '西瓜', statueName: '极巨化西瓜雕像' },
  { key: 'tomato', cropName: '番茄', statueName: '极巨化番茄雕像' },
  { key: 'cabbage', cropName: '大白菜', statueName: '极巨化大白菜雕像' },
];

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
  const color = base === 'red' || base === 'black' ? base : 'yellow';
  return `/FSfarm/assets/gigantamax/statues/gigantamax_statue_${color}_${def?.key || 'wheat'}.png`;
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
