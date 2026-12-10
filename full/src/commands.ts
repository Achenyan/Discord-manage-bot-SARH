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

/** /公示 指令定义（任何成员可用，回复仅自己可见） */
export const NOTICE_COMMAND = {
  name: '公示',
  description: '查看奖池/商店活动通知与卡池概率（仅自己可见）',
  options: [],
};

/** /荣誉柜 指令定义（查看并穿戴获得的身份组，同时只能穿一个） */
export const WARDROBE_COMMAND = {
  name: '荣誉柜',
  description: '查看并穿戴你获得的身份组（同时只能穿一个）',
  options: [],
};

/** /发红包 指令定义（拼手气红包，公开可见） */
export const RED_PACKET_COMMAND = {
  name: '发红包',
  description: '发一个拼手气红包（所有人可见）',
  options: [
    { type: 4, name: 'count', description: '红包个数（1-99）', required: true, min_value: 1, max_value: 99 },
    { type: 4, name: 'amount', description: '红包总金额（资历，1-1000）', required: true, min_value: 1, max_value: 1000 },
    { type: 3, name: 'remark', description: '红包备注（留空自动填充）', required: false, max_length: 50 },
  ],
};

/** /股票信息 指令定义（查看股票详情摘要） */
export const STOCK_COMMAND = {
  name: '股票信息',
  description: '查看资历证券行情摘要',
  options: [],
};

/** /股票建仓 指令定义（做多买入 / 保证金做空） */
export const STOCK_BUY_COMMAND = {
  name: '股票建仓',
  description: '按当前价格建仓（做多买入或做空）',
  options: [
    {
      type: 3,
      name: '方向',
      description: '选择做多或做空',
      required: true,
      choices: [
        { name: '做多', value: '做多' },
        { name: '做空', value: '做空' },
      ],
    },
    { type: 4, name: '数量', description: '建仓数量（证券）', required: true, min_value: 1 },
  ],
};

/** /股票结算 指令定义（做多卖出 / 做空平仓） */
export const STOCK_SELL_COMMAND = {
  name: '股票结算',
  description: '按当前价格结算（做多卖出或做空平仓）',
  options: [
    {
      type: 3,
      name: '方向',
      description: '选择做多或做空',
      required: true,
      choices: [
        { name: '做多', value: '做多' },
        { name: '做空', value: '做空' },
      ],
    },
    { type: 4, name: '数量', description: '结算数量（证券）', required: true, min_value: 1 },
  ],
};

/** /股票做空 指令定义（保证金空头） */
export const STOCK_SHORT_COMMAND = {
  name: '股票做空',
  description: '按当前价格开空资历证券（保证金模式）',
  options: [{ type: 4, name: '数量', description: '做空数量（证券）', required: true, min_value: 1 }],
};

/** /股票平仓 指令定义（平空头仓位） */
export const STOCK_COVER_COMMAND = {
  name: '股票平仓',
  description: '平掉空头仓位（按当前价格结算）',
  options: [{ type: 4, name: '数量', description: '平仓数量（证券）', required: true, min_value: 1 }],
};

/** /股票攻略 指令定义（分页玩法说明） */
export const STOCK_GUIDE_COMMAND = {
  name: '股票攻略',
  description: '查看资历证券股票系统全攻略（分页）',
  options: [],
};

/** /股票观望 指令定义（查看做空者 / 对做空者下注） */
export const STOCK_WATCH_COMMAND = {
  name: '股票观望',
  description: '查看做空者名单，或对某个做空者下注',
  options: [
    {
      type: 3,
      name: '模式',
      description: '查看做空者 / 观望下注',
      required: true,
      choices: [
        { name: '查看做空者', value: '查看做空者' },
        { name: '观望下注', value: '观望下注' },
      ],
    },
    { type: 3, name: '被下注对象', description: '下注时填做空者的用户 ID 或 @提及', required: false },
    { type: 4, name: '下注金额', description: '下注金额（资历）', required: false, min_value: 1 },
  ],
};

/** 统一的指令注册清单（Guild 级全量 PUT 使用；勿在此清单外单独注册，否则会被全量覆盖） */
export const BOT_COMMANDS = [
  PUNISH_COMMAND,
  APPEAL_COMMAND,
  CHECKIN_COMMAND,
  LOTTERY_COMMAND,
  SHOP_COMMAND,
  BALANCE_COMMAND,
  NOTICE_COMMAND,
  WARDROBE_COMMAND,
  RED_PACKET_COMMAND,
  STOCK_COMMAND,
  STOCK_BUY_COMMAND,
  STOCK_SELL_COMMAND,
  STOCK_GUIDE_COMMAND,
  STOCK_WATCH_COMMAND,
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

  // 保存指令 ID（用于“去更换”的命令提及 </荣誉柜:ID>）
  if (commands) {
    const map: Record<string, string> = {};
    for (const c of commands) map[c.name] = c.id;
    try {
      await env.DB.prepare("INSERT INTO bot_config (key, value, updated_at) VALUES ('command_ids', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')").bind(JSON.stringify(map)).run();
    } catch (e) {
      console.error('[setup] save command ids error', e);
    }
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
