/** Bot 初始化：注册全部服务器指令 + 设置交互端点 URL（含回读校验） */
import { json } from './auth';
import { discordApi } from './discord';
import type { Env } from './types';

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

/** /申诉 指令定义 */
export const APPEAL_COMMAND = {
  name: '申诉',
  description: '对「警告」或「拔除身份组」处罚发起申诉（每人每月一次）',
  options: [
    { name: 'record', description: '要申诉的处罚记录（输入选择）', type: 3, required: true, autocomplete: true },
    { name: 'reason', description: '申诉原因', type: 3, required: true },
    { name: 'evidence', description: '申诉证据 图1（可选）', type: 11, required: false },
    { name: 'evidence2', description: '申诉证据 图2（可选）', type: 11, required: false },
    { name: 'evidence3', description: '申诉证据 图3（可选）', type: 11, required: false },
    { name: 'evidence4', description: '申诉证据 图4（可选）', type: 11, required: false },
    { name: 'evidence5', description: '申诉证据 图5（可选）', type: 11, required: false },
  ],
};

/** /签到 指令定义 */
export const CHECKIN_COMMAND = {
  name: '签到',
  description: '每日签到领取资历（自然日刷新）',
  options: [],
};

/** /抽奖 指令定义（可选抽奖次数 1-100，默认 1） */
export const LOTTERY_COMMAND = {
  name: '抽奖',
  description: '消耗资历抽取奖励身份组（可选抽奖次数 1-100）',
  options: [
    { name: 'count', description: '抽奖次数（1-100，不填默认为 1）', type: 4, required: false, min_value: 1, max_value: 100 },
  ],
};

/** /商店 指令定义（浏览并购买，购买按钮内嵌于商店消息） */
export const SHOP_COMMAND = {
  name: '商店',
  description: '浏览并购买资历商店商品（每页 5 个商品）',
  options: [],
};

/** /资历 指令定义 */
export const BALANCE_COMMAND = {
  name: '资历',
  description: '查询自己的资历余额与最近明细',
  options: [],
};

/** 统一的指令注册清单（Guild 级全量 PUT 使用；勿在此清单外单独注册，否则会被全量覆盖） */
export const BOT_COMMANDS = [
  PUNISH_COMMAND,
  APPEAL_COMMAND,
  CHECKIN_COMMAND,
  LOTTERY_COMMAND,
  SHOP_COMMAND,
  BALANCE_COMMAND,
];

/** GET /api/bot/setup —— 注册 guild 指令并设置交互端点（幂等，可重复调用；PUT 后用回读结果校验） */
export async function handleBotSetup(env: Env): Promise<Response> {
  if (!env.BOT_TOKEN || !env.GUILD_ID) {
    return json({ ok: false, error: 'BOT_TOKEN 或 GUILD_ID 未配置' });
  }
  const appRes = await discordApi('GET', '/applications/@me', { botToken: env.BOT_TOKEN });
  if (!appRes.ok) return json({ ok: false, error: '获取应用信息失败 ' + appRes.status });
  const app = (await appRes.json()) as { id: string; verify_key?: string };
  const appId = app.id;
  const origin = env.ORIGIN ?? 'https://fs.achenyan.xyz';
  const endpoint = `${origin}/api/discord/interactions`;
  const expectedCommands = BOT_COMMANDS.map((c) => c.name);

  // 1) Guild 级全量 PUT 注册（会覆盖该应用在本服务器的指令集合，故清单必须完整）
  const putRes = await discordApi('PUT', `/applications/${appId}/guilds/${env.GUILD_ID}/commands`, {
    botToken: env.BOT_TOKEN,
    body: BOT_COMMANDS,
  });
  const putBody: unknown = putRes.ok ? await putRes.json().catch(() => null) : await putRes.text().catch(() => '');

  // 2) 以 Discord 回读为准，计算缺失与是否同步完成
  let commands: { id: string; name: string }[] | null = null;
  let missingCommands: string[] = expectedCommands.slice();
  let commandsSynced = false;
  let commandStatus = putRes.status;
  let commandVerifyError: string | null = null;
  try {
    const getRes = await discordApi('GET', `/applications/${appId}/guilds/${env.GUILD_ID}/commands`, { botToken: env.BOT_TOKEN });
    commandStatus = getRes.status;
    if (getRes.ok) {
      const list = (await getRes.json()) as { id: string; name: string }[];
      commands = list.map((c) => ({ id: c.id, name: c.name }));
      const names = new Set(list.map((c) => c.name));
      missingCommands = expectedCommands.filter((n) => !names.has(n));
      commandsSynced = putRes.ok && missingCommands.length === 0;
    } else {
      commandVerifyError = await getRes.text().catch(() => '');
    }
  } catch (e) {
    commandVerifyError = String(e);
  }

  // 3) 设置 interactions endpoint URL（Discord 会立刻发 PING 校验）
  const patchRes = await discordApi('PATCH', '/applications/@me', {
    botToken: env.BOT_TOKEN,
    body: { interactions_endpoint_url: endpoint },
  });
  const patchErr = patchRes.ok ? null : await patchRes.text().catch(() => '');

  return json({
    ok: putRes.ok && patchRes.ok,
    appId,
    endpoint,
    verifyKeyPresent: !!app.verify_key,
    commandOk: putRes.ok,
    commands,
    commandError: putRes.ok ? null : putBody,
    // 诊断字段（新增）：以回读结果判断是否真正同步
    commandsSynced,
    expectedCommands,
    missingCommands,
    commandStatus,
    commandVerifyError,
    endpointOk: patchRes.ok,
    endpointError: patchErr,
  });
}
