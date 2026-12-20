/** 公开接口：处罚公示栏 + 用户公开档案（无需登录） */
import { getUserProfileWithAux, listPunishments, modDb } from '../db';
import { json, jsonError } from '../auth';
import type { Env, Punishment } from '../types';

interface PublicUser {
  discord_id: string;
  username: string;
  global_name: string | null;
  avatar_hash: string | null;
}

/** 一条处罚记录 → 公开视图（隐去操作人 ID 等内部字段） */
function publicPunishmentView(p: Punishment) {
  return {
    id: p.id,
    user_name: p.user_name,
    user_id: p.user_id,
    items: p.items.map((i) => ({ type: i.type, label: i.label ?? null, duration: i.duration, unit: i.unit })),
    reason: p.reason,
    moderator_name: p.moderator_name,
    created_at: p.created_at,
    expires_at: p.expires_at,
    status: p.eff_status ?? p.status,
    ended_at: p.ended_at,
    ended_by_name: p.ended_by_name,
    revoked_at: p.revoked_at,
    revoked_reason: p.revoked_reason,
    avatar_hash: p.avatar_hash ?? null,
  };
}

export async function handlePublicBans(request: Request, env: Env): Promise<Response> {
  // 边缘缓存：同一完整 URL（含查询参数）缓存 20s，显著降低 D1 读压力
  const cache = (globalThis as any).caches?.default as Cache | undefined;
  if (cache) {
    try {
      const hit = await cache.match(request);
      if (hit) return hit;
    } catch { /* 本地/不支持时忽略 */ }
  }
  const url = new URL(request.url);
  const q = url.searchParams.get('q')?.trim() ?? '';
  const type = url.searchParams.get('type') ?? undefined;
  const page = Math.max(1, parseInt(url.searchParams.get('page') ?? '1', 10) || 1);
  const pageSize = Math.min(50, Math.max(1, parseInt(url.searchParams.get('pageSize') ?? '20', 10) || 20));

  const { items, total } = await listPunishments(
    modDb(env),
    {
      type,
      q: q || undefined,
      page,
      pageSize,
      excludeAutoWarn: true, // 已自动结束的过期警告不在公示栏显示
    },
    env.DB,
  );
  const payload = { items: items.map(publicPunishmentView), total, page, pageSize };
  const response = new Response(JSON.stringify(payload), {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=20' },
  });
  if (cache) {
    try { await cache.put(request, response.clone()); } catch { /* ignore */ }
  }
  return response;
}

/** GET /api/public/users/:id → 某用户的公开处罚历史（公示栏点击用户查看） */
export async function handlePublicUser(_request: Request, env: Env, userId: string): Promise<Response> {
  const profile = await getUserProfileWithAux(env.DB, modDb(env), userId);
  if (!profile.user && profile.punishments.length === 0) {
    return jsonError(404, '未找到该用户的任何记录');
  }
  const u = profile.user as PublicUser | null;
  const fallback = profile.punishments[0];
  const user: PublicUser = u
    ? { discord_id: u.discord_id, username: u.username, global_name: u.global_name ?? null, avatar_hash: u.avatar_hash ?? null }
    : {
        discord_id: userId,
        username: fallback?.user_name ?? '未知用户',
        global_name: null,
        avatar_hash: fallback?.avatar_hash ?? null,
      };
  return json({
    user,
    punishments: profile.punishments.map(publicPunishmentView),
    stats: profile.stats,
  });
}
