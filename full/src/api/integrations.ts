/** 热度 bot → Worker 的日榜推送接口（HMAC 签名） */
import type { Env } from '../types';
import { processDailyTop, createHeatPush, type LeaderboardEntry } from '../tasks';
import { hmacHex, safeEqual } from './signature';

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

/** POST /api/integrations/heat */
export async function handleHeatPush(request: Request, env: Env): Promise<Response> {
  const secret = env.HEAT_WEBHOOK_SECRET;
  if (!secret) return json({ ok: false, error: '未配置 HEAT_WEBHOOK_SECRET' }, 503);
  const ts = (request.headers.get('X-Heat-Timestamp') || '').trim();
  const sig = (request.headers.get('X-Heat-Signature') || '').trim().toLowerCase();
  if (!ts || !sig) return json({ ok: false, error: '缺少签名头' }, 401);
  const now = Math.floor(Date.now() / 1000);
  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum) || Math.abs(now - tsNum) > 300) return json({ ok: false, error: '时间戳过期' }, 401);

  const raw = await request.text();
  const expect = await hmacHex(secret, `${ts}.${raw}`);
  if (!safeEqual(expect, sig)) return json({ ok: false, error: '签名不匹配' }, 401);

  let body: {
    version?: number;
    guild_id?: string;
    period?: string;
    day?: string;
    manual?: boolean;
    source?: string;
    requested_by?: string;
    entries?: LeaderboardEntry[];
  };
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ ok: false, error: '请求体不是 JSON' }, 400);
  }
  const guildId = String(body.guild_id || env.GUILD_ID || '').trim();
  if (!guildId) return json({ ok: false, error: '缺少 guild_id' }, 400);
  if ((body.period || 'day') !== 'day') return json({ ok: false, error: '仅支持日榜（period=day）' }, 400);
  const day = String(body.day || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return json({ ok: false, error: 'day 格式应为 YYYY-MM-DD' }, 400);
  const entries = Array.isArray(body.entries) ? body.entries.slice(0, 100) : [];
  if (!entries.length) return json({ ok: false, error: 'entries 为空' }, 400);

  // 手动推送：只登记为「待人工确认」，不立刻发奖
  const manual = body.manual === true || String(body.source || '').toLowerCase() === 'manual';
  const requestedBy = String(body.requested_by || '').trim();
  const pushId = await createHeatPush(env.DB, guildId, day, manual, requestedBy, entries);
  if (manual) {
    return json({ ok: true, pending: true, id: pushId, day, entries: entries.length, message: '已记录为待人工确认' });
  }

  const result = await processDailyTop(env.DB, guildId, day, entries);
  return json({ ok: true, day, id: pushId, ...result });
}
