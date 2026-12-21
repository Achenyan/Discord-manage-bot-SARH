/** Bot 初始化：注册全部服务器指令 + 设置交互端点 URL（含回读校验） */
import { json } from './auth';
import { discordApi } from './discord';
import type { Env } from './types';
import { FARM_CROP_NAMES } from './farm/crop-registry';
import { USE_PROP_CONTEXT_COMMAND } from './props-command';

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

/** /抽奖 指令定义（消耗可选资历/鸡屎；鸡屎每抽 1 斤；可选抽奖次数 1-100，默认 1） */
export const LOTTERY_COMMAND = {
  name: '抽奖',
  description: '抽取奖励：资历抽或鸡屎抽（鸡屎每抽 1 斤），可选抽奖次数 1-100',
  options: [
    { name: '消耗', description: '用资历抽（默认）还是用鸡屎抽（每抽 1 斤）', type: 3, required: false, choices: [{ name: '资历', value: '资历' }, { name: '鸡屎', value: '鸡屎' }] },
    { name: '数量', description: '抽奖次数（1-100，不填默认为 1）', type: 4, required: false, min_value: 1, max_value: 100 },
  ],
};

/** /商店 指令定义（浏览并购买，购买按钮内嵌于商店消息） */
export const SHOP_COMMAND = {
  name: '商店',
  description: '浏览并购买资历商店商品（每页 5 个商品）',
  options: [],
};

/** /我的资产 指令定义（资历 + 鸡屎 + 最近明细） */
export const BALANCE_COMMAND = {
  name: '我的资产',
  description: '查看自己的资历与鸡屎余额、最近明细',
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
    { type: 4, name: 'count', description: '红包个数（1-99，服务器所有者不受限制）', required: true, min_value: 1, max_value: 999 },
    { type: 4, name: 'amount', description: '红包总金额（资历，1-1000）', required: true, min_value: 1, max_value: 1000 },
    { type: 3, name: 'remark', description: '红包备注（留空自动填充）', required: false, max_length: 50 },
    { type: 3, name: '塞鸡屎', description: '是否往红包里塞 1 斤鸡屎（中奖者不得资历，改拿鸡屎 + 限时身份组）', required: false, choices: [{ name: '是', value: '是' }, { name: '否', value: '否' }] },
  ],
};

/** /历史新闻 指令定义（分页查看股票新闻历史） */
export const NEWS_HISTORY_COMMAND = {
  name: '历史新闻',
  description: '查看最近的股票新闻历史（每页 10 条）',
  options: [],
};

/** /我的持仓 指令定义（查看自己全部持仓与购入价，并快捷算价差） */
export const MY_HOLDINGS_COMMAND = {
  name: '我的持仓',
  description: '查看自己全部持仓及购入价，快捷计算全仓结算盈亏',
  options: [],
};

/** /我的道具 指令定义（不带参数=查看持有道具；带参数=使用道具对目标施法） */
export const MY_PROPS_COMMAND = {
  name: '我的道具',
  description: '查看持有道具；选择「道具」与「对象」可直接使用（对象可多个；幻影坦克需另选伪装对象）',
  options: [
    { type: 3, name: '道具', description: '选择要使用的道具（输入可搜索已持有的道具）', required: false, autocomplete: true },
    { type: 3, name: '对象', description: '要施法的成员：可填多个 @提及 或 成员 ID，用空格分隔（最多 20 个）', required: false },
    { type: 6, name: '伪装对象', description: '仅「幻影坦克」需要且必填：消息会伪装成该成员的昵称和头像（名字后带「（伪装中）」）', required: false },
  ],
};
/** /关闭股市 指令定义（获得限定身份组 + 100 资历） */
export const CLOSE_STOCK_COMMAND = {
  name: '关闭股市',
  description: '关闭股市：获得专属身份组并立刻到账 100 资历',
  options: [],
};

/** /股票商店 指令定义（用股票份额兑换商品） */
export const STOCK_SHOP_COMMAND = {
  name: '股票商店',
  description: '用股票份额兑换奖励身份组或鸡屎（仅自己可见）',
  options: [],
};
/** /股票信息 指令定义（查看股票详情摘要，可选附带走势图） */
export const STOCK_COMMAND = {
  name: '股票信息',
  description: '查看资历证券行情摘要（可选附带走势图）',
  options: [
    { type: 3, name: 'k线1', description: '附带走势图：选择股票类型（输入即自动匹配）', required: false, autocomplete: true },
    { type: 3, name: 'k线2', description: '附带走势图：第二张（可留空）', required: false, autocomplete: true },
    { type: 3, name: 'k线3', description: '附带走势图：第三张（可留空）', required: false, autocomplete: true },
    { type: 3, name: 'k线4', description: '附带走势图：第四张（可留空）', required: false, autocomplete: true },
  ],
};

/** /股票建仓 指令定义（做多买入 / 保证金做空） */
export const STOCK_BUY_COMMAND = {
  name: '股票建仓',
  description: '按当前价格建仓（做多买入或做空）',
  options: [
    { type: 3, name: '股票类型', description: '选择要建仓的大盘或板块股（输入即自动匹配）', required: true, autocomplete: true },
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
    { type: 3, name: '数量', description: '建仓数量；填 all 表示用全部可用资历买入', required: true },
    { type: 10, name: '杠杆倍率', description: '做空时使用的杠杆倍数（做多忽略）', required: false, min_value: 0.1, max_value: 100 },
  ],
};

/** /股票结算 指令定义（做多卖出 / 做空平仓） */
export const STOCK_SELL_COMMAND = {
  name: '股票结算',
  description: '按当前价格结算（做多卖出或做空平仓）',
  options: [
    { type: 3, name: '股票类型', description: '选择要结算的大盘或板块股（输入即自动匹配）', required: true, autocomplete: true },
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
    { type: 3, name: '数量', description: '结算数量；填 all 表示全部卖出 / 全部平仓', required: true },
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
    { type: 3, name: '股票类型', description: '下注时的股票类型：资历证券 或 板块股名称/代码（留空为资历证券）', required: false },
    { type: 4, name: '下注金额', description: '下注金额（资历）', required: false, min_value: 1 },
  ],
};

/** /快速embed 指令定义：快速发送一个所有人可见的 embed（主题色） */
export const QUICK_EMBED_COMMAND = {
  name: '快速embed',
  description: '快速发送一个所有人可见的 embed（主题色）',
  options: [
    { type: 3, name: '标题', description: 'embed 标题（最多 256 字）', required: true, max_length: 256 },
    { type: 3, name: '正文', description: 'embed 正文内容（最多 4096 字）', required: true, max_length: 4096 },
    { type: 3, name: '引脚', description: 'embed 底部引脚文字（可选，最多 2048 字）', required: false, max_length: 2048 },
  ],
};

/** /这些指令都是什么意思 指令定义（指令目录，每页 4 个，可翻页并查看每个指令的用途与示例） */
export const COMMAND_HELP_COMMAND = {
  name: '这些指令都是什么意思',
  description: '打开指令目录，查看每个指令的用途和使用示例',
  options: [],
};

/** /我的农场 指令定义（FS农场：首次使用认领土地） */
export const MY_FARM_COMMAND = {
  name: '我的农场',
  description: '进入你的 FS 农场（首次使用可认领土地；可配置展品）',
  options: [
    { type: 3, name: '展品配置', description: '选择要展示的金巨大化雕像（仅列出已拥有的，可撤下当前展品）', required: false, autocomplete: true },
  ],
};

/** /更换土地 指令定义（首次1资历、每次×10递增，终身最多成功10次；原有作物及翻地沤肥加成清空） */
export const FARM_RELAND_COMMAND = {
  name: '更换土地',
  description: '更换土地：首次1资历、每次×10递增，终身最多10次；原有作物及沤肥加成清空',
  options: [],
};

/** /离线模式 指令定义（开关离线模式；关闭时一次性结算收益） */
export const FARM_OFFLINE_COMMAND = {
  name: '离线模式',
  description: '查看/开启/关闭 FS农场离线模式（不选操作时按原逻辑自动切换）',
  options: [
    {
      type: 3,
      name: '操作',
      description: '可选：查看状态、开启或关闭；不选则按原逻辑自动切换',
      required: false,
      choices: [
        { name: '查看', value: '查看' },
        { name: '开启', value: '开启' },
        { name: '关闭', value: '关闭' },
      ],
    },
  ],
};

/** /拜访土地 指令定义（多人交互：拜访已认领土地的服务器成员，帮其作物浇水/除草/施肥） */
export const VISIT_FARM_COMMAND = {
  name: '拜访土地',
  description: '拜访已认领土地的服务器成员，并帮其作物浇水、除草或施肥',
  options: [
    { type: 6, name: '对象', description: '要拜访的服务器成员', required: true },
    { type: 5, name: '用偷菜券', description: '使用1张偷菜券：本次拜访获得3次偷菜额度；不选则只有照料额度、无偷菜次数', required: false },
  ],
};

/** /拜访历史 指令定义（最近30天历史留言与偷菜者分页；可选复仇拜访） */
export const FARM_VISIT_HISTORY_COMMAND = {
  name: '拜访历史',
  description: '查看最近30天拜访历史；可选择偷菜者发起复仇拜访',
  options: [
    { type: 6, name: '复仇拜访', description: '可选：对最近30天偷过你菜的玩家发起复仇拜访', required: false },
  ],
};

/** /供销社 指令定义（FS生产大队供销社农资部：农场商店，仅资历支付） */
export const FARM_SHOP_COMMAND = {
  name: '供销社',
  description: '访问供销社农场商店，或快捷批量购买种子/回收粮食',
  options: [
    {
      type: 3,
      name: '快捷访问',
      description: '快捷批量交易：粮食回收或种子（不填则打开商店）',
      required: false,
      choices: [
        { name: '粮食回收', value: '粮食回收' },
        { name: '种子', value: '种子' },
      ],
    },
    {
      type: 3,
      name: '类型',
      description: `粮食回收：主粮/水果/蔬菜/展品/生产制品；种子：${FARM_CROP_NAMES.join('/')}`,
      required: false,
      autocomplete: true,
    },
    {
      type: 3,
      name: '数量',
      description: '正整数（种子粒数/回收完整订单数）或 all（自动取最大可成交数）',
      required: false,
    },
  ],
};

/** /农民之友 指令定义（FS农场种植知识，主题色分页 embed） */
export const FARMER_FRIEND_COMMAND = {
  name: '农民之友',
  description: '查看 FS农场知识（种地/天气/作物/多人/科技树/作坊/长期作物/特殊事件/离线）',
  options: [],
};

/** /科技树 指令定义（查看11棵树/节点与进度，按钮二次确认解锁） */
export const FARM_TECH_TREE_COMMAND = {
  name: '科技树',
  description: '查看十一棵科技树、节点效果与解锁进度，支持二次确认解锁',
  options: [
    {
      type: 3,
      name: '科技树',
      description: '可选：直接打开指定科技树，不选显示全部概览',
      required: false,
      choices: [
        { name: '土地改造', value: 'land_transform' },
        { name: '小麦', value: 'wheat' },
        { name: '西瓜', value: 'watermelon' },
        { name: '番茄', value: 'tomato' },
        { name: '大白菜', value: 'cabbage' },
        { name: '葡萄', value: 'grape' },
        { name: '柠檬', value: 'lemon' },
        { name: '南瓜', value: 'pumpkin' },
        { name: '旱稻', value: 'upland_rice' },
        { name: '肥料', value: 'fertilizer' },
        { name: '小偷', value: 'thief' },
      ],
    },
  ],
};

/** /农场作坊 指令定义（全按钮面板：解锁、雇工、选原料、加工、领取、取消） */
export const FARM_WORKSHOP_COMMAND = {
  name: '农场作坊',
  description: '打开农场作坊：解锁工作站/雇工/一键酿酒、选原料加工、领取产物、取消任务',
  options: [],
};

/** 统一的指令注册清单（Guild 级全量 PUT 使用；含斜杠命令与右键 USER 命令，勿在此清单外单独注册） */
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
  STOCK_SHOP_COMMAND,
  NEWS_HISTORY_COMMAND,
  MY_HOLDINGS_COMMAND,
  MY_PROPS_COMMAND,
  USE_PROP_CONTEXT_COMMAND,
  CLOSE_STOCK_COMMAND,
  STOCK_COMMAND,
  STOCK_BUY_COMMAND,
  STOCK_SELL_COMMAND,
  STOCK_GUIDE_COMMAND,
  STOCK_WATCH_COMMAND,
  QUICK_EMBED_COMMAND,
  MY_FARM_COMMAND,
  FARM_RELAND_COMMAND,
  FARM_OFFLINE_COMMAND,
  VISIT_FARM_COMMAND,
  FARM_VISIT_HISTORY_COMMAND,
  FARM_SHOP_COMMAND,
  FARMER_FRIEND_COMMAND,
  FARM_TECH_TREE_COMMAND,
  FARM_WORKSHOP_COMMAND,
  COMMAND_HELP_COMMAND,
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
