/** 道具效果类型的单一元数据真源：后端校验、随机池、管理端选项与贴图映射都从这里派生。 */

/** 1944+82年拉菲强制头衔（固定身份组，复用屎盆子10分钟强制头衔机制）。 */
export const LAFITE_TITLE_ROLE_ID = '1583961249870258307';

export const COUNT_PROP_EFFECT_TABLES = {
  GPTIFY: 'gptify_targets',
  CLAUDE: 'claude_targets',
  DEEPSEEK: 'deepseek_targets',
  DOUBAO: 'doubao_targets',
  CATGIRL: 'catgirl_targets',
  KOUQIU: 'kouqiu_targets',
  WINE_TRUNCATE: 'wine_truncate_targets',
  TEXT_REVERSE: 'wine_reverse_targets',
  HUOXINGWEN: 'huoxingwen_targets',
  WUSU_STUTTER: 'wusu_stutter_targets',
  TAISA_TRANSLATOR: 'taisa_translator_targets',
  PHANTOM: 'phantom_targets',
} as const;

export type CountPropEffectType = keyof typeof COUNT_PROP_EFFECT_TABLES;
export const COUNT_PROP_EFFECT_TYPES = Object.keys(COUNT_PROP_EFFECT_TABLES) as CountPropEffectType[];

export const ROTTEN_TOMATO_EFFECT_TYPES = ['GPTIFY', 'CLAUDE', 'DEEPSEEK', 'DOUBAO', 'CATGIRL', 'KOUQIU', 'TEXT_REVERSE', 'HUOXINGWEN', 'TAISA_TRANSLATOR'] as const;
export type RottenTomatoEffectType = (typeof ROTTEN_TOMATO_EFFECT_TYPES)[number];

export interface PropEffectMeta {
  code: string;
  label: string;
  adminLabel: string;
  countEffect: boolean;
  countTable?: string;
  inRottenPool: boolean;
  visualKey?: 'rotten_tomato' | 'ice_watermelon' | 'pumpkin_shell';
}

export const PROP_EFFECT_META: Record<string, PropEffectMeta> = {
  GPTIFY: { code: 'GPTIFY', label: 'GPT翻译器', adminLabel: 'GPT翻译器（目标下 5 次说话像 GPT）', countEffect: true, countTable: COUNT_PROP_EFFECT_TABLES.GPTIFY, inRottenPool: true },
  CLAUDE: { code: 'CLAUDE', label: 'Claude翻译器', adminLabel: 'Claude翻译器（目标发言含中文→替换为封号文案）', countEffect: true, countTable: COUNT_PROP_EFFECT_TABLES.CLAUDE, inRottenPool: true },
  DEEPSEEK: { code: 'DEEPSEEK', label: 'Deepseek翻译器', adminLabel: 'Deepseek翻译器（目标下 5 次说话像 DeepSeek·鱼八股）', countEffect: true, countTable: COUNT_PROP_EFFECT_TABLES.DEEPSEEK, inRottenPool: true },
  DOUBAO: { code: 'DOUBAO', label: '豆包翻译器', adminLabel: '豆包翻译器（目标下 5 次说话像豆包）', countEffect: true, countTable: COUNT_PROP_EFFECT_TABLES.DOUBAO, inRottenPool: true },
  BADTITLE: { code: 'BADTITLE', label: '屎盆子', adminLabel: '屎盆子（目标获得 10 分钟不可脱下的指定头衔）', countEffect: false, inRottenPool: false },
  MILKTITLE: { code: 'MILKTITLE', label: '牛奶碗', adminLabel: '牛奶碗（目标获得 10 分钟不可脱下的指定头衔）', countEffect: false, inRottenPool: false },
  LAFITE_TITLE: { code: 'LAFITE_TITLE', label: '1944+82年拉菲', adminLabel: '1944+82年拉菲（目标获得10分钟指定头衔，期间不可脱下，到期自动移除）', countEffect: false, inRottenPool: false },
  CATGIRL: { code: 'CATGIRL', label: '猫娘翻译器', adminLabel: '猫娘翻译器（目标下 5 次说话变成猫娘腔）', countEffect: true, countTable: COUNT_PROP_EFFECT_TABLES.CATGIRL, inRottenPool: true },
  KOUQIU: { code: 'KOUQIU', label: '口球', adminLabel: '口球（目标下 1 次说话变成「呜呜呜♥」）', countEffect: true, countTable: COUNT_PROP_EFFECT_TABLES.KOUQIU, inRottenPool: true },
  TEXT_REVERSE: { code: 'TEXT_REVERSE', label: '洗脚用红酒', adminLabel: '洗脚用红酒（目标下5次说话颠倒）', countEffect: true, countTable: COUNT_PROP_EFFECT_TABLES.TEXT_REVERSE, inRottenPool: true },
  HUOXINGWEN: { code: 'HUOXINGWEN', label: '满山红葡萄酒', adminLabel: '满山红葡萄酒（目标下5次说话变为火星文；参考DeerTools重度档；每次随机选一种写法）', countEffect: true, countTable: COUNT_PROP_EFFECT_TABLES.HUOXINGWEN, inRottenPool: true },
  WUSU_STUTTER: { code: 'WUSU_STUTTER', label: '夺命大乌苏', adminLabel: '对指定的一名群友使用，使其接下来5次成功改写的说话变成大舌头', countEffect: true, countTable: COUNT_PROP_EFFECT_TABLES.WUSU_STUTTER, inRottenPool: false },
  TAISA_TRANSLATOR: { code: 'TAISA_TRANSLATOR', label: '日式清酒', adminLabel: '使指定一个群友下5次说话像大佐', countEffect: true, countTable: COUNT_PROP_EFFECT_TABLES.TAISA_TRANSLATOR, inRottenPool: true },
  PHANTOM: { code: 'PHANTOM', label: '幻影坦克', adminLabel: '幻影坦克（目标下 5 次发言伪装成指定成员）', countEffect: true, countTable: COUNT_PROP_EFFECT_TABLES.PHANTOM, inRottenPool: false },
  ROTTEN_TOMATO: { code: 'ROTTEN_TOMATO', label: '烂番茄', adminLabel: '烂番茄（目标随机获得一种次数道具效果 1 次，不含幻影坦克；同时仅一个且被后续道具覆盖）', countEffect: false, inRottenPool: false, visualKey: 'rotten_tomato' },
  UNDESCRIBABLE_FOOD: { code: 'UNDESCRIBABLE_FOOD', label: '不可描述的食物', adminLabel: '不可描述的食物（目标随机获得一种次数道具效果 2 次，不含幻影坦克；共用烂番茄的覆盖与溯源）', countEffect: false, inRottenPool: false },
  ICE_WATERMELON: { code: 'ICE_WATERMELON', label: '冰西瓜', adminLabel: '冰西瓜（Discord Timeout 禁言 5 秒，可叠加，上限 60 秒）', countEffect: false, inRottenPool: false, visualKey: 'ice_watermelon' },
  PUMPKIN_SHELL: { code: 'PUMPKIN_SHELL', label: '南瓜壳', adminLabel: '对指定的一名群友使用，使其下一次受到的道具效果无效', countEffect: false, inRottenPool: false, visualKey: 'pumpkin_shell' },
  QINGNIAO_BEER: { code: 'QINGNIAO_BEER', label: '青鸟啤酒', adminLabel: '对指定的一名群友使用，使其下一次使用的道具变为随机效果', countEffect: false, inRottenPool: false },
  YONGCHUANG_BEER: { code: 'YONGCHUANG_BEER', label: '勇闯地府', adminLabel: '指定一个群友，使其发一张自己的讣告', countEffect: false, inRottenPool: false },
  ASCENDED_SAKE: { code: 'ASCENDED_SAKE', label: '升天·清酒', adminLabel: '指定一个群友，使其发一张自己的讣告', countEffect: false, inRottenPool: false },
};

export const USABLE_PROP_EFFECT_TYPES = Object.keys(PROP_EFFECT_META);

export function isUsablePropEffectType(value: unknown): value is keyof typeof PROP_EFFECT_META {
  return Object.prototype.hasOwnProperty.call(PROP_EFFECT_META, String(value || '').trim().toUpperCase());
}

export function getPropEffectMeta(value: unknown): PropEffectMeta | null {
  const code = String(value || '').trim().toUpperCase();
  return PROP_EFFECT_META[code] || null;
}

export function listPropEffectTypes(): Array<{ code: string; label: string; adminLabel: string }> {
  return USABLE_PROP_EFFECT_TYPES.map((code) => ({ code, label: PROP_EFFECT_META[code].label, adminLabel: PROP_EFFECT_META[code].adminLabel }));
}

export const ROTTEN_TOMATO_EFFECT_LABELS: Record<RottenTomatoEffectType, string> = {
  GPTIFY: 'GPT翻译器（下一次说话像 GPT）',
  CLAUDE: 'Claude翻译器（下一次命中检测的发言会被替换为封号文案）',
  DEEPSEEK: 'Deepseek翻译器（下一次说话像 DeepSeek·鱼八股）',
  DOUBAO: '豆包翻译器（下一次说话像豆包）',
  CATGIRL: '猫娘翻译器（下一次说话变成猫娘腔）',
  KOUQIU: '口球（下一次说话变成「呜呜呜♥」）',
  TEXT_REVERSE: '洗脚用红酒（下一次说话颠倒）',
  HUOXINGWEN: '满山红葡萄酒（下一次说话变成火星文）',
  TAISA_TRANSLATOR: '日式清酒（下一次说话被翻译成协和语，像大佐）',
};
