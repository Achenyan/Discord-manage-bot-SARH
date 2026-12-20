/**
 * 临时运维访问门（可选）。
 * 仅当 ACCESS_GATE_UNTIL_MS 是有效的未来 Unix 毫秒时间戳时启用；
 * 启用后只允许 ACCESS_GATE_ALLOW_IPS 中的 Cloudflare 客户端 IP 访问，
 * 到达截止时间后自动失效，不需要再次部署恢复公网访问。
 */
export function accessGateResponse(
  request: Request,
  env: { ACCESS_GATE_UNTIL_MS?: string; ACCESS_GATE_ALLOW_IPS?: string },
  nowMs: number = Date.now()
): Response | null {
  const rawUntil = String(env.ACCESS_GATE_UNTIL_MS ?? '').trim();
  if (!rawUntil) return null;
  const untilMs = Number(rawUntil);
  if (!Number.isFinite(untilMs) || untilMs <= 0 || nowMs >= untilMs) return null;

  const allowed = new Set(
    String(env.ACCESS_GATE_ALLOW_IPS ?? '')
      .split(',')
      .map((ip) => ip.trim())
      .filter(Boolean)
  );
  const clientIp = String(request.headers.get('CF-Connecting-IP') ?? '').trim();
  if (clientIp && allowed.has(clientIp)) return null;

  return new Response('服务维护中，请稍后再试。', {
    status: 503,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'Retry-After': String(Math.max(1, Math.ceil((untilMs - nowMs) / 1000))),
    },
  });
}
