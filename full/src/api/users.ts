/** 用户查询 API：搜索 + 综合档案（管理员） */
import { getSession, json, jsonError } from '../auth';
import { getUserProfile, searchUsers } from '../db';
import type { Env } from '../types';

/** GET /api/users/search?q=&page= */
export async function handleSearch(request: Request, env: Env): Promise<Response> {
  const s = await getSession(request, env);
  if (!s.ok) return jsonError(s.reason === 'unauthorized' ? 403 : 401, s.reason === 'unauthorized' ? '无管理权限' : '未登录');

  const url = new URL(request.url);
  const q = url.searchParams.get('q')?.trim() ?? '';
  if (!q) return json({ items: [], total: 0 });
  const page = Math.max(1, parseInt(url.searchParams.get('page') ?? '1', 10) || 1);

  const result = await searchUsers(env.DB, q, page, 20);
  return json(result);
}

/** GET /api/users/:id → 综合档案 */
export async function handleProfile(request: Request, env: Env, userId: string): Promise<Response> {
  const s = await getSession(request, env);
  if (!s.ok) return jsonError(s.reason === 'unauthorized' ? 403 : 401, s.reason === 'unauthorized' ? '无管理权限' : '未登录');

  const profile = await getUserProfile(env.DB, userId);
  if (!profile.user && profile.punishments.length === 0) {
    return jsonError(404, '未找到该用户的任何记录');
  }
  return json(profile);
}
