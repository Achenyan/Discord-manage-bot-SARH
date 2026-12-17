/** GET /api/integrations/sector-map —— 给热度机器人拉取板块清单（HMAC 签名，只读）
 *
 * 约定与推送接口一致：``X-Heat-Timestamp`` + ``X-Heat-Signature``，
 * 签名内容为 ``"{ts}.{rawBody}"``；GET 请求没有 body，故签名为
 * ``hex(HMAC_SHA256(secret, f"{ts}."))``（点号后为空串）。
 *
 * 返回当前所有交易标的（大盘 + 板块股）及其算法参数，供机器人校验
 * 本地 ``stock.sectors`` 配置是否与后台一致。
 */
import { json, jsonError } from '../auth';
import { getStockSeries, listSectors, STOCK_BASE, MAIN_SYMBOL, MAIN_NAME } from '../stock';
import type { Env } from '../types';

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function handleSectorMap(request: Request, env: Env): Promise<Response> {
  const secret = env.HEAT_WEBHOOK_SECRET;
  if (!secret) return jsonError(503, '未配置 HEAT_WEBHOOK_SECRET');
  const ts = (request.headers.get('X-Heat-Timestamp') || '').trim();
  const sig = (request.headers.get('X-Heat-Signature') || '').trim().toLowerCase();
  if (!ts || !sig) return jsonError(401, '缺少签名头');
  const now = Math.floor(Date.now() / 1000);
  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum) || Math.abs(now - tsNum) > 300) return jsonError(401, '时间戳过期');
  // GET 没有请求体，签名体固定为 "{ts}."
  const expect = await hmacHex(secret, `${ts}.`);
  if (!safeEqual(expect, sig)) return jsonError(401, '签名不匹配');

  const gid = String(env.GUILD_ID || '').trim();
  if (!gid) return jsonError(400, '未配置 GUILD_ID');

  const sectors = await listSectors(env.DB, gid);
  const rows = [
    {
      symbol: MAIN_SYMBOL,
      name: MAIN_NAME,
      enabled: true,
      base_price: STOCK_BASE,
      factor: null as number | null,
      window_minutes: null as number | null,
      max_step_pct: null as number | null,
      price: 0,
      delta: 0,
    },
  ];
  const mainSeries = await getStockSeries(env.DB, gid, MAIN_SYMBOL, STOCK_BASE);
  const mainLast = mainSeries[mainSeries.length - 1];
  rows[0].price = Number(mainLast?.value ?? STOCK_BASE);
  rows[0].delta = Number(mainLast?.delta ?? 0);
  for (const s of sectors) {
    const series = await getStockSeries(env.DB, gid, s.symbol, s.base_price);
    const last = series[series.length - 1];
    rows.push({
      symbol: s.symbol,
      name: s.name,
      enabled: s.enabled === 1,
      base_price: s.base_price,
      factor: s.factor,
      window_minutes: s.window_minutes,
      max_step_pct: s.max_step_pct,
      price: Number(last?.value ?? s.base_price),
      delta: Number(last?.delta ?? 0),
    });
  }

  return json({
    ok: true,
    version: 1,
    guild_id: gid,
    unit: '资历',
    // 算法参数：让机器人校验本地 30 分钟分桶是否与后台一致
    algo: {
      interval_seconds: 1800,
      info: 'posts + 0.5 * replies',
      baseline_buckets: 10,
      delta: 'price * factor * (info - baseline) / max(baseline, 1)',
      factor_hint: '0.05 = 偏离 100% 时涨跌 5%（等于单次上限），0.01 更温和',
      clamp: 'price * max_step_pct%',
    },
    // 推送时应带的 key 集合（enabled=true 的板块），未启用板块服务端计入 skipped
    keys: rows.filter((r) => r.enabled).map((r) => r.symbol),
    sectors: rows,
  });
}
