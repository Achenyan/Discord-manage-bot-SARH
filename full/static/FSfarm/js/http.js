/** FS农场网页 · 同源 JSON 请求与错误归一化。 */
import { t } from './display.js';
export async function api(path, options = {}) {
  const init = { method: options.method || 'GET', headers: { 'Content-Type': 'application/json' } };
  if (options.body !== undefined) init.body = JSON.stringify(options.body);
  const res = await fetch(path, init);
  let data = null;
  try { data = await res.json(); } catch { /* ignore */ }
  if (!res.ok || (data && data.ok === false)) {
    const err = new Error((data && data.error) || t('common.requestFailed', { status: res.status }));
    err.status = res.status;
    throw err;
  }
  return data;
}
