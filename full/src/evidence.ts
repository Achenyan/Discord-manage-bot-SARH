/** 证据持久化（可选 R2）。未绑定 R2 时退回原始 URL，行为不变。 */
import type { Env } from './types';

const MAX_BYTES = 900 * 1024; // 单文件上限约 900KB

/** 将证据图片转存到 R2（若已绑定），返回可长期访问的 URL；否则返回原 URL */
export async function storeEvidence(env: Env, sourceUrl: string | null | undefined): Promise<string | null> {
  if (!sourceUrl) return sourceUrl ?? null;
  if (!env.EVIDENCE) return sourceUrl;
  try {
    const res = await fetch(sourceUrl);
    if (!res.ok) return sourceUrl;
    const len = Number(res.headers.get('content-length') || '0');
    if (len && len > MAX_BYTES) return sourceUrl;
    const buf = await res.arrayBuffer();
    if (buf.byteLength > MAX_BYTES) return sourceUrl;
    const ct = res.headers.get('content-type') || 'application/octet-stream';
    const key = `ev/${Date.now()}-${Math.random().toString(36).slice(2)}`;
    await env.EVIDENCE.put(key, buf, { httpMetadata: { contentType: ct } });
    const base = (env.ORIGIN ?? 'https://fs.achenyan.xyz').replace(/\/$/, '');
    return `${base}/api/evidence/${key}`;
  } catch (e) {
    console.error('[evidence] store failed:', e);
    return sourceUrl;
  }
}

/** 读取证据（GET /api/evidence/:key） */
export async function serveEvidence(env: Env, key: string): Promise<Response> {
  if (!env.EVIDENCE) return new Response('not found', { status: 404 });
  const obj = await env.EVIDENCE.get(key);
  if (!obj) return new Response('not found', { status: 404 });
  const h = new Headers();
  try { obj.writeHttpMetadata(h); } catch { /* ignore */ }
  h.set('Cache-Control', 'public, max-age=31536000, immutable');
  return new Response(obj.body, { headers: h });
}
