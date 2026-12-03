/** Bot 初始化：注册 /处罚 指令 + 设置交互端点 URL */
import { json } from './auth';
import type { Env } from './types';

const API = 'https://discord.com/api/v10';

/** /处罚 指令定义 */
export const PUNISH_COMMAND = {
  name: '处罚',
  description: '对用户执行处罚并公示留档',
  options: [
    { name: 'user', description: '目标用户', type: 6, required: true },
    {
      name: 'type',
      description: '处罚类型',
      type: 3,
      required: true,
      choices: [
        { name: '封禁', value: '封禁' },
        { name: '踢出', value: '踢出' },
        { name: '禁言', value: '禁言' },
        { name: '拔除身份组', value: '拔除身份组' },
        { name: '警告', value: '警告' },
      ],
    },
    { name: 'duration', description: '处罚持续时间（单位：天；封禁填 0）', type: 4, required: true, min_value: 0 },
    { name: 'reason', description: '处罚原因', type: 3, required: true },
    { name: 'image', description: '处罚附图（必填）', type: 11, required: true },
  ],
};

/** GET /api/bot/setup —— 注册 guild 指令并设置交互端点（幂等，可重复调用） */
export async function handleBotSetup(env: Env): Promise<Response> {
  if (!env.BOT_TOKEN || !env.GUILD_ID) {
    return json({ ok: false, error: 'BOT_TOKEN 或 GUILD_ID 未配置' });
  }
  const auth = { Authorization: `Bot ${env.BOT_TOKEN}` };
  const appRes = await fetch(`${API}/applications/@me`, { headers: auth });
  if (!appRes.ok) return json({ ok: false, error: '获取应用信息失败 ' + appRes.status });
  const app = (await appRes.json()) as { id: string; verify_key?: string };
  const appId = app.id;
  const origin = env.ORIGIN ?? 'https://fs.achenyan.xyz';
  const endpoint = `${origin}/api/discord/interactions`;

  // 1) 注册 guild 指令（即时生效）
  const putRes = await fetch(`${API}/applications/${appId}/guilds/${env.GUILD_ID}/commands`, {
    method: 'PUT',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify([PUNISH_COMMAND]),
  });
  const putBody = putRes.ok ? await putRes.json().catch(() => null) : await putRes.text().catch(() => '');
  const commandIds = Array.isArray(putBody) ? (putBody as any[]).map((c) => ({ id: c.id, name: c.name })) : null;

  // 2) 设置 interactions endpoint URL（Discord 会立刻发 PING 校验）
  const patchRes = await fetch(`${API}/applications/@me`, {
    method: 'PATCH',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ interactions_endpoint_url: endpoint }),
  });
  const patchErr = patchRes.ok ? null : await patchRes.text().catch(() => '');

  return json({
    ok: putRes.ok && patchRes.ok,
    appId,
    endpoint,
    verifyKeyPresent: !!app.verify_key,
    commandOk: putRes.ok,
    commands: commandIds,
    commandError: putRes.ok ? null : putBody,
    endpointOk: patchRes.ok,
    endpointError: patchErr,
  });
}
