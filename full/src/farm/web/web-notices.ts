/** FS农场网页 API · 拜访通知的成员名替换。 */
import { Env } from '../../types';
import { consumeFarmVisitNotices } from '../visit-core';
import { getDisplayNames } from './web-model';

export async function humanizeMentions(env: Env, gid: string, text: string): Promise<string> {
  if (!text) return '';
  const ids = Array.from(new Set(Array.from(text.matchAll(/<@!?(\d+)>/g)).map((m) => m[1])));
  if (!ids.length) return text;
  const names = await getDisplayNames(env, gid, ids).catch(() => new Map<string, string>());
  return text.replace(/<@!?(\d+)>/g, (_m, id) => `@${names.get(String(id)) || `成员${String(id).slice(-4)}`}`);
}

export async function consumeVisitNoticesSafe(env: Env, gid: string, uid: string): Promise<string> {
  const text = await consumeFarmVisitNotices(env, gid, uid).catch(() => '');
  return humanizeMentions(env, gid, text);
}
