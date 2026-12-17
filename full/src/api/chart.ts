/** 走势图快照图片接口（公开，Discord 抓图用） */
import { loadChartSnapshot } from '../chart-snap';
import type { Env } from '../types';

export async function handleChartImage(request: Request, env: Env, symbol: string): Promise<Response> {
  const gid = String(env.GUILD_ID || '').trim();
  if (!gid) return new Response('guild not configured', { status: 400 });
  const sym = String(symbol || '').replace(/\.png$/i, '').toUpperCase();
  if (!/^[A-Z0-9_]{1,20}$/.test(sym)) return new Response('bad symbol', { status: 400 });
  try {
    const snap = await loadChartSnapshot(env.DB, gid, sym);
    if (!snap) {
      return new Response('chart not ready', { status: 404, headers: { 'Cache-Control': 'no-store' } });
    }
    return new Response(snap.png, {
      status: 200,
      headers: {
        'Content-Type': 'image/png',
        'Content-Length': String(snap.png.byteLength),
        // URL 带 ?v=<seq>，价格不变就一直命中缓存
        'Cache-Control': 'public, max-age=31536000, immutable',
      },
    });
  } catch (e) {
    console.error('[chart] image error', e);
    return new Response('chart error', { status: 500, headers: { 'Cache-Control': 'no-store' } });
  }
}
