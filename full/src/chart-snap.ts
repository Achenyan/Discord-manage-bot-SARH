/**
 * 走势图快照：价格每变动一次就重渲染一张 PNG 存进 D1，
 * 之后 /股票信息 与图片接口直接取 BLOB，不再读 stock_points。
 */
import { renderLineChartPng } from './chart';
import type { Env } from './types';

export const CHART_WIDTH = 480;
export const CHART_HEIGHT = 140;
export const CHART_POINTS = 10;

type PointRow = { seq: number; value: number; created_at: string };

/** 北京时间 MM-DD HH:mm */
function bjStamp(iso: string): string {
  const raw = String(iso || '').trim();
  if (!raw) return '';
  const d = new Date(raw.includes('T') ? raw : raw.replace(' ', 'T') + 'Z');
  if (Number.isNaN(d.getTime())) return '';
  const t = new Date(d.getTime() + 8 * 3600_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())} ${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}`;
}

/** 取某标的最近 N 个点（升序）+ 更早一个点（用于首点涨跌判断） */
async function loadPoints(db: D1Database, guildId: string, symbol: string, limit: number): Promise<{ pts: PointRow[]; prev: number | null }> {
  const rows = await db
    .prepare('SELECT seq, value, created_at FROM stock_points WHERE guild_id = ? AND symbol = ? ORDER BY seq DESC LIMIT ?')
    .bind(guildId, symbol, limit + 1)
    .all<PointRow>();
  const desc = rows.results ?? [];
  if (!desc.length) return { pts: [], prev: null };
  const prev = desc.length > limit ? Number(desc[limit].value) : null;
  const pts = desc.slice(0, limit).reverse().map((r) => ({ seq: Number(r.seq), value: Number(r.value), created_at: String(r.created_at || '') }));
  return { pts, prev };
}

/**
 * 重渲染并保存某标的的走势图快照。
 * basePrice 是地平线（基准价）；离数据太远时渲染器会自动隐藏虚线。
 */
export async function saveChartSnapshot(
  env: Env,
  guildId: string,
  symbol: string,
  basePrice: number | null
): Promise<{ ok: boolean; seq: number }> {
  if (!guildId) return { ok: false, seq: 0 };
  try {
    const { pts, prev } = await loadPoints(env.DB, guildId, symbol, CHART_POINTS);
    if (!pts.length) return { ok: false, seq: 0 };
    const last = pts[pts.length - 1];
    const png = await renderLineChartPng(
      pts.map((p) => ({ seq: p.seq, value: p.value })),
      {
        width: CHART_WIDTH,
        height: CHART_HEIGHT,
        horizon: basePrice ?? undefined,
        labels: 'all',
        labelScale: 1,
        pointDots: true,
        prevValue: prev ?? undefined,
        stamp: bjStamp(last.created_at),
      }
    );
    await env.DB
      .prepare(
        `INSERT INTO stock_chart_snaps (guild_id, symbol, seq, prev_value, png, width, height, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(guild_id, symbol) DO UPDATE SET
           seq = excluded.seq,
           prev_value = excluded.prev_value,
           png = excluded.png,
           width = excluded.width,
           height = excluded.height,
           updated_at = datetime('now')`
      )
      .bind(guildId, symbol, last.seq, prev, png, CHART_WIDTH, CHART_HEIGHT)
      .run();
    return { ok: true, seq: last.seq };
  } catch (e) {
    console.error('[chart] save snapshot error', symbol, e);
    return { ok: false, seq: 0 };
  }
}

/** 读取快照（图片接口用） */
export async function loadChartSnapshot(
  db: D1Database,
  guildId: string,
  symbol: string
): Promise<{ seq: number; png: Uint8Array } | null> {
  const row = await db
    .prepare('SELECT seq, png FROM stock_chart_snaps WHERE guild_id = ? AND symbol = ?')
    .bind(guildId, symbol)
    .first<{ seq: number; png: ArrayBuffer | Uint8Array }>();
  if (!row || !row.png) return null;
  const png = row.png instanceof Uint8Array ? row.png : new Uint8Array(row.png as ArrayBuffer);
  return { seq: Number(row.seq || 0), png };
}

/** 取快照的 seq（用于拼图片 URL，让缓存随价格变动失效） */
export async function getChartSnapshotSeq(db: D1Database, guildId: string, symbol: string): Promise<number> {
  const row = await db
    .prepare('SELECT seq FROM stock_chart_snaps WHERE guild_id = ? AND symbol = ?')
    .bind(guildId, symbol)
    .first<{ seq: number }>();
  return Number(row?.seq ?? 0);
}

/** 定时任务：给还没有走势图快照的标的补一张（首次上线/新增板块时自动补齐） */
export async function ensureChartSnapshots(env: Env): Promise<{ created: number }> {
  const gid = String(env.GUILD_ID || '').trim();
  if (!gid) return { created: 0 };
  try {
    const targets = await env.DB.prepare('SELECT symbol, base_price, enabled FROM stock_sectors').bind().all<{ symbol: string; base_price: number; enabled: number }>();
    const rows: { symbol: string; base: number }[] = [{ symbol: 'MAIN', base: 10 }];
    for (const t of targets.results ?? []) {
      if (Number(t.enabled) !== 1) continue;
      rows.push({ symbol: String(t.symbol), base: Number(t.base_price ?? 10) });
    }
    const have = await env.DB
      .prepare('SELECT symbol FROM stock_chart_snaps WHERE guild_id = ?')
      .bind(gid)
      .all<{ symbol: string }>();
    const has = new Set((have.results ?? []).map((r) => String(r.symbol)));
    let created = 0;
    for (const r of rows) {
      if (has.has(r.symbol)) continue;
      const res = await saveChartSnapshot(env, gid, r.symbol, r.base);
      if (res.ok) created++;
    }
    if (created) console.log(`[chart] snapshots created ${created}`);
    return { created };
  } catch (e) {
    console.error('[chart] ensure snapshots error', e);
    return { created: 0 };
  }
}
