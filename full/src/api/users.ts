/** 用户查询 API：搜索 + 综合档案（管理员） */
import { getSession, json, jsonError } from '../auth';
import { getUserProfileWithAux, modDb, searchUsersWithAux } from '../db';
import type { Env } from '../types';

/** GET /api/users/search?q=&page= */
export async function handleSearch(request: Request, env: Env): Promise<Response> {
  const s = await getSession(request, env);
  if (!s.ok) return jsonError(s.reason === 'unauthorized' ? 403 : 401, s.reason === 'unauthorized' ? '无管理权限' : '未登录');

  const url = new URL(request.url);
  const q = url.searchParams.get('q')?.trim() ?? '';
  if (!q) return json({ items: [], total: 0 });
  const page = Math.max(1, parseInt(url.searchParams.get('page') ?? '1', 10) || 1);

  const result = await searchUsersWithAux(env.DB, modDb(env), q, page, 20);
  return json(result);
}

/** GET /api/users/:id → 综合档案 */
export async function handleProfile(request: Request, env: Env, userId: string): Promise<Response> {
  const s = await getSession(request, env);
  if (!s.ok) return jsonError(s.reason === 'unauthorized' ? 403 : 401, s.reason === 'unauthorized' ? '无管理权限' : '未登录');

  const profile = await getUserProfileWithAux(env.DB, modDb(env), userId);
  if (!profile.user && profile.punishments.length === 0) {
    // 没有处罚/建档记录，但可能只是资历/股票玩家：给一个最小档案，别直接 404（否则前端会继续显示上一个人的资料）
    const gid = env.GUILD_ID || '';
    const acc = await env.DB.prepare('SELECT balance, total_earned FROM seniority_accounts WHERE guild_id = ? AND user_id = ?').bind(gid, userId).first<{ balance: number; total_earned: number }>();
    const hold = await env.DB.prepare('SELECT COUNT(*) AS n FROM stock_holdings WHERE guild_id = ? AND user_id = ? AND quantity > 0').bind(gid, userId).first<{ n: number }>();
    const short = await env.DB.prepare("SELECT COUNT(*) AS n FROM stock_shorts WHERE guild_id = ? AND user_id = ? AND status = 'OPEN'").bind(gid, userId).first<{ n: number }>();
    const hasAny = !!acc || Number(hold?.n ?? 0) > 0 || Number(short?.n ?? 0) > 0;
    if (!hasAny) return jsonError(404, '未找到该用户的任何记录');
    return json({
      user: { discord_id: userId, username: '', global_name: '', avatar_hash: null },
      punishments: [],
      stats: { total: 0, active: 0, by_type: [] },
      only_seniority: true,
      seniority: acc ? { balance: Number(acc.balance), total_earned: Number(acc.total_earned) } : null,
      stock: { holdings: Number(hold?.n ?? 0), shorts: Number(short?.n ?? 0) },
    });
  }
  return json(profile);
}
