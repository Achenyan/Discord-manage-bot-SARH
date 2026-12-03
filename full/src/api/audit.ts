/** 操作审计日志 API（管理员互通） */
import { getSession, json, jsonError } from '../auth';
import { listAudit } from '../db';
import type { Env } from '../types';

/** GET /api/audit?page=&pageSize= */
export async function handleList(request: Request, env: Env): Promise<Response> {
  const s = await getSession(request, env);
  if (!s.ok) return jsonError(s.reason === 'unauthorized' ? 403 : 401, s.reason === 'unauthorized' ? '无管理权限' : '未登录');

  const url = new URL(request.url);
  const page = Math.max(1, parseInt(url.searchParams.get('page') ?? '1', 10) || 1);
  const pageSize = Math.min(100, Math.max(1, parseInt(url.searchParams.get('pageSize') ?? '20', 10) || 20));
  return json(await listAudit(env.DB, page, pageSize));
}
