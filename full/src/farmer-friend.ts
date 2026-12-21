/** /农民之友：FS农场种植、多人互动、科技树、作坊与长期作物知识（主题色 embed，共 9 页，可翻页） */
import type { Env } from './types';
import { isTestMode } from './auth';
import { getFarmWeatherConfig, getFarmGiantProbability, FARM_WEATHERS } from './farm';
import { getEffectiveFarmVisitCooldownMinutes } from './farm/visit-effective-config';
import { FARM_VISIT_GIANT_STEAL_COST, FARM_VISIT_HELP_INTERACTIONS, FARM_VISIT_STEAL_INTERACTIONS, FARM_VISIT_SUPER_STEAL_INTERACTIONS, FARM_VISIT_SUPER_STEAL_TICKET_COST } from './farm/visit-core';
import { FARM_WORKSHOP_MAX_INPUT_ITEMS, FARM_WORKSHOP_BATCH_BREW_UNLOCK_COST, ensureFarmWorkshopDefaults, getFarmWorkshopSettings, listFarmWorkshopStations } from './farm/workshop';
import { FARM_VISIT_HISTORY_DAYS } from './farm/visit-history';
import { getFarmGameConfig, DEFAULT_FARM_GAME_CONFIG, type FarmGameConfig } from './farm-config';
import { FARM_CROP_NAMES } from './farm/crop-registry';

export const FARMER_FRIEND_THEME_COLOR = 0xd0c782;
export const FARMER_FRIEND_FOOTER = '《农民之友·种地从入门到入土》';
export const FARMER_FRIEND_TOTAL_PAGES = 9;
export const FARMER_FRIEND_TITLES = ['种地基础', '学会看天气', '作物介绍', '多人系统', '科技树', '农场作坊', '长期作物', '特殊作物/事件', '离线模式'];
const FARMER_FRIEND_ORDINALS = ['第一章', '第二章', '第三章', '第四章', '第五章', '第六章', '第七章', '第八章', '第九章'];
export const FARMER_FRIEND_WEB_TITLE = '《农民之友 · 种地从入门到入土》';

function basicPageText(cfg: FarmGameConfig): string {
  const pct = (v: number) => Math.round(v * 100) / 100;
  const signed = (v: number) => `${v >= 0 ? '+' : ''}${pct(v)}%`;
  const mult = (b: number) => Math.round((1 + b / 100) * 100) / 100;
  const y = cfg.lands.yellow_land, r = cfg.lands.red_land, b = cfg.lands.black_land;
  const discount = (v: number) => v <= 0 ? '原价无折扣' : v >= 100 ? '免费' : `享受 ${pct(v / 10)} 折优惠`;
  const fertRate = (v: number) => v === 0.25 ? '1/4' : v === 0.5 ? '1/2' : `${v} 倍`;
  const maxRelandCost = cfg.relandBaseCost * Math.pow(cfg.relandCostMultiplier, Math.max(0, cfg.relandMaxTimes - 1));
  return [
    '欢迎来到 FS农场！按下面的步骤就能从零开始种地：',
    '',
    '**1. 认领土地**',
    '首次使用 `/我的农场` 会进入土地认领界面，可预览并选择一块土地（黄土地 / 红土地 / 黑土地）。之后再次使用 `/我的农场` 即可进入自己的农场。农场共有 12 块地，每块地同一时间只能种一株作物。',
    `· 黄土地：生长速度 ×${y.growthSpeedMultiplier}（${signed((y.growthSpeedMultiplier - 1) * 100)}），${y.needsWater ? '每个阶段需要浇水' : '无需浇水'}，${y.autoWeed ? '自动获得满额除草加成' : '每阶段可手动除草一次'}；采收产量 ×${y.harvestMultiplier}（${signed((y.harvestMultiplier - 100 / 100) * 100)}）；供销社种子与农具${discount(y.shopDiscountPct)}（粮食回收不参与）。`,
    `· 红土地：生长速度 ×${r.growthSpeedMultiplier}（${signed((r.growthSpeedMultiplier - 1) * 100)}），${r.needsWater ? '每个阶段需要浇水' : '无需浇水'}，${r.autoWeed ? `自动获得满额除草加成（+${pct(cfg.weedBonusPct * 3)}%）` : '每阶段可手动除草一次'}；采收产量 ×${r.harvestMultiplier}（${signed((r.harvestMultiplier - 1) * 100)}）；每天自动发放普通肥料 ×${r.dailyFreeNormalFertilizer}、高级肥料 ×${r.dailyFreeAdvancedFertilizer}、史丹利复合肥 ×${r.dailyFreeStanleyFertilizer} 到农具背包（仅当天，不补发）。`,
    `· 黑土地：生长速度 ×${b.growthSpeedMultiplier}（${signed((b.growthSpeedMultiplier - 1) * 100)}），${b.needsWater ? '每个阶段需要浇水' : '无需浇水'}，${b.autoWeed ? '自动获得满额除草加成' : '每阶段可手动除草一次'}；采收产量 ×${b.harvestMultiplier}（${signed((b.harvestMultiplier - 1) * 100)}）；肥料加速生长效果为 ${fertRate(b.fertilizerGrowthMultiplier)}，产量提升不变。`,
    `· 如需更换土地，可使用 \`/更换土地\`：每个账号按成功次数阶梯收费，第1次${cfg.relandBaseCost}资历，每次×${cfg.relandCostMultiplier}递增，最高可成功更换${cfg.relandMaxTimes}次（第${cfg.relandMaxTimes}次费用为${Math.round(maxRelandCost)}资历）；达到上限后不能再换。只有成功换地才扣资历并增加次数，取消、余额不足、不能换成当前相同土地或离线失败都不计次数。成功后会清空原有全部在土作物、巨大化组合及翻地沤肥加成；已收获库存、种子和农具保留。`,
    '',
    '**2. 购买种子**',
    `使用 \`/供销社\`，在「显示种子」中用资历购买种子；常规商店按单次点击购买获得 1 粒。也可用快捷指令 \`/供销社 快捷访问:种子 类型:${FARM_CROP_NAMES.join('/')} 数量:粒数或all\` 批量购买，或在网页供销社点击购买后输入正整数粒数/all。指定数量必须全部买到，资源、库存或限购不足时整笔不买；all自动取当前最多可买的整数粒数。种子存进种子仓库，只能种一次，播种时会消耗 1 粒对应种子。`,
    '',
    '**3. 播种**',
    '打开 `/我的农场`，点击空地块进入选作物界面，选择拥有种子的作物即可种下。种下后从幼苗期开始成长：幼苗期 → 生长期 → 花期 → 结果期。',
    '',
    '**4. 日常照料**',
    `· 浇水：需要浇水的土地每个阶段开始时会干涸，干涸时生长速率 ×${cfg.dryGrowthRatePct / 100}（${cfg.dryGrowthRatePct}%）；若干涸一直持续到下一阶段仍未解除，该阶段会使最终产量 -${cfg.dryBreachPenaltyPct}%（每个阶段最多一次，可累计）。干涸减产只降低最终产量，不再会导致植物枯死。旧版本遗留的干涸枯死地块仍可能保留在地块上，点击该地块清理后可重新种植。在植物详情点「浇水」可解除当前阶段干涸，下一阶段会再次干涸。`,
    `· 除草：幼苗期、生长期、花期每阶段可用 1 次，每次最终产量 +${cfg.weedBonusPct}%，最多累计 3 次（结果期不可用）。自动除草的土地视为三阶段均已完成，直接获得最高 +${pct(cfg.weedBonusPct * 3)}% 加成。`,
    `· 使用肥料：在植物详情点「使用肥料」，每个生长阶段仅可使用一次任意肥料，结果期不可用（极巨化配方专用通道除外）；肥料可让作物生长增快或产量提升，具体效果以供销社商品说明为准。黑土地只把加速生长部分乘以 ${fertRate(b.fertilizerGrowthMultiplier)}，产量提升不变。长期番茄每次退回花期会补充新花期的1次施肥资格，详见第7页。`,
    `· 翻地沤肥：仅花期、结果期可用，会清掉当前作物。单格详情可明确选择档位：普通档下一棵作物产量 ×${mult(cfg.normalCompostBonusPct)}（+${cfg.normalCompostBonusPct}%），即使持有锄头也不会自动升档；持有金锄头或钻石锄头时还可选金档，下一棵作物产量 ×${mult(cfg.goldCompostBonusPct)}（+${cfg.goldCompostBonusPct}%）。只有金档会写入金档沤肥快照并计入金巨大化/极巨化配方；钻石锄头的一键沤肥仍按金档整体结算。加成按施放时快照保留到下一棵作物采收完成，生效期间不能再次翻地沤肥；长期番茄前5次退回花期不消耗沤肥，直到第6次结束清地才消耗。`,
    '',
    '**5. 采收**',
    '作物进入结果期后，在植物详情点「采收」即可收获，收成会放进农场仓库。普通作物采收后这块土地会恢复为空地，不返还种子，重新种植需要再购买对应种子。长期作物（当前为普通番茄）前5次收获会退回花期、保留植株继续结果，第6次收获后才清空地块，详见第7页。',
    '· 所有作物最终收成统一向下取整；向下取整后不足1的，按1计（例如1.99→1，0.8→1）。',
    '· 道具化作物：发生道具化变异的作物收获后不会进入农场仓库，而是变成对应道具直接放入 `/我的道具` 道具背包；道具数量在变异瞬间锁定，详细规则见第八页。长期番茄一旦道具化变异，就退出长期循环，按一次性变异作物处理。',
    '',
    '天气也会影响作物的生长速度与收成，详细机制请看下一页「学会看天气」。',
  ].join('\n');
}

async function weatherPageText(env: Env, guildId: string): Promise<string> {
  let rotationMinutes = 60;
  let tuning: FarmGameConfig = DEFAULT_FARM_GAME_CONFIG;
  try {
    const [cfg, tuned] = await Promise.all([getFarmWeatherConfig(env.DB, guildId), getFarmGameConfig(env.DB, guildId)]);
    rotationMinutes = Math.max(1, Math.trunc(Number(cfg?.rotation_minutes) || 60));
    tuning = tuned;
  } catch {
    rotationMinutes = 60;
  }
  const effectTexts: Record<string, string> = {
    sunny: `非结果期作物生长速度 +${tuning.sunnyGrowthBonusPct}%（切换时在场的植物按当次晴天效果永久乘以 ${Math.round((1 + tuning.sunnyGrowthBonusPct / 100) * 100) / 100}，可累计；已生效事件保留当时快照）`,
    cloudy: '无效果',
    light_rain: '植物无需浇水（当前阶段视为已浇水，立即解除干涸；下一阶段仍需照常浇水；红土地不受影响）',
    storm: `收成减少 ${tuning.stormYieldPenaltyPct}%（每株最多减一次，不叠加；已发生的暴雨保留当时快照）；若触发时预估收成 ≤1，植物会被暴雨摧毁，点击该地块清空后可重新种植`,
    manure_rain: `所有非结果期植物直接成长到结果期，同时收成提高 ${tuning.manureRainYieldBonusPct}%（×${Math.round((1 + tuning.manureRainYieldBonusPct / 100) * 100) / 100}；已发生事件保留当时快照）`,
  };
  const weatherLines = FARM_WEATHERS.map((w) => `· **${w.name}**：${effectTexts[w.key] || w.effectText}`);
  return [
    '天气是农场种植的重要一环，`/我的农场` 顶部会显示当前天气与下次轮换时间。',
    '',
    '**刷新规则**',
    `· 刷新时间：每 **${rotationMinutes} 分钟** 轮换一次。`,
    '· 刷新方式：到点后会**随机轮换**下一种天气，具体结果以游戏内实际天气为准。',
    '',
    '**生效规则**',
    '· 天气只在切换时对当时在土地上的非结果期植物生效一次；之后新种下的作物不会获得当轮天气效果。',
    '· 结果期植物不受天气影响。',
    '',
    '**天气效果**',
    ...weatherLines,
    '',
    '小提示：暴雨会减收甚至摧毁作物；大粪雨能催熟并大幅增产；晴天会留下永久生长加成，记得多留意当前天气。',
  ].join('\n');
}

function cropPageText(): string {
  return [
    '本页用于介绍 FS农场中的各种作物',
    '',
    '**目前收录作物**',
    '',
    '· 小麦<:wheat_sheaf:1582618190851342460>：主粮作物，最基础的主粮作物，好养好种，不吃肥料也能高产',
    '· 西瓜<:watermelon:1582618188615524393>：水果作物，最基础的水果作物，种瓜得瓜',
    '· 大白菜<:cabbage:1582618183645532292>：蔬菜作物，最基础的蔬菜作物，你会喜欢屯白菜的',
    '· 番茄<:tomato_stack:1582618186090684466>：水果/蔬菜作物，最基础的双属性/长期作物，你说得对，但是它真的很好吃',
    '· 葡萄<:grape_05_fruiting:1583211796372783255>：水果作物，可酿酒的水果作物，不是所有葡萄酒都叫拉菲',
    '· 柠檬<:lemon_05_fruiting:1583211880737017976>：水果作物，高收成的水果作物，熟柠檬不酸，柠檬熟了吗？',
    '· 南瓜<:pumpkin_fruit:1584219353564451039>：蔬菜作物，高收成的蔬菜作物，道具化后坚硬的外壳能庇护里面的人不受到伤害',
    '· 旱稻：主粮作物，生长周期20/20/20分钟，基础产量5，旱稻种子红土地购买半价',
    '',
    '更多作物请期待后续更新',
  ].join('\n');
}

async function multiPageText(env: Env, guildId: string): Promise<string> {
  let cooldownMinutes = 60;
  let tuning: FarmGameConfig = DEFAULT_FARM_GAME_CONFIG;
  try {
    const [cooldown, tuned] = await Promise.all([getEffectiveFarmVisitCooldownMinutes(env, guildId), getFarmGameConfig(env.DB, guildId)]);
    cooldownMinutes = Math.max(0, Math.trunc(Number(cooldown) || 0));
    tuning = tuned;
  } catch { cooldownMinutes = 60; }
  const weed3 = Math.round(tuning.weedBonusPct * 3 * 100) / 100;
  return [
    'FS农场支持多人互动：你可以拜访其他已认领土地的服务器成员，帮忙照料作物；拥有独轮手推车或金独轮车时，还可以偷取对方的结果期作物。',
    '',
    '**1. 如何拜访**',
    '在聊天框输入 `/拜访土地 对象:@服务器成员`；想偷菜时加选 `用偷菜券:是`（消耗 1 张偷菜券）。只能拜访已经认领土地的服务器成员，不能拜访自己。',
    '进入后会看到东道主的 12 块地、当前天气和本次剩余照料/偷菜额度；点击有作物的地块查看可进行的操作。',
    '',
    '**2. 每次拜访的互动次数**',
    `每次普通拜访有 **${FARM_VISIT_HELP_INTERACTIONS} 次照料额度**；使用 1 张偷菜券发起时有 **${FARM_VISIT_STEAL_INTERACTIONS} 次偷菜额度**，未使用偷菜券则只有照料、**没有偷菜次数**。两类额度相互独立。成功浇水、除草、施肥各消耗 1 次照料额度；成功偷取普通结果期作物消耗 1 次偷菜额度，金独轮车偷取普通巨大化作物消耗 ${FARM_VISIT_GIANT_STEAL_COST} 次偷菜额度；失败的操作不扣额度。同一株作物只要仍符合阶段规则，可以被多次互动。**网页版超级偷窃**：持有 ${FARM_VISIT_SUPER_STEAL_TICKET_COST} 张偷菜券时可勾选，发起时消耗 ${FARM_VISIT_SUPER_STEAL_TICKET_COST} 张，本次获得 **0 次照料 + ${FARM_VISIT_SUPER_STEAL_INTERACTIONS} 次偷菜额度**（巨大化仍消耗 ${FARM_VISIT_GIANT_STEAL_COST} 次偷菜额度）。**小偷科技额度加成**：所有本来有偷菜额度的拜访（普通用券、超级偷窃、复仇）都加成；入门Ⅱ+1次，进阶Ⅰ覆盖为+3次（不与入门叠加），普通无券照料仍为0次偷菜。`,
    '**偷菜券**：每累计 **6 个收获计数**换 1 张，余数保留、上限 10 张、永久有效。普通一次性作物和巨大化按实际清空格数计：普通 1 格=1 计数、普通/金巨大化 4 格=4 计数、极巨化 9 格=9 计数；长期普通番茄由主人单收或一键收割时每次只计 0.5 计数（前5次重置与第6次最后清地均为0.5，即使保留植株也照计）；只算自己主动收获含一键收割，被偷走不计给东道主、偷菜者也不获得偷菜券进度。每帮其他人照料一次菜（成功浇水、除草或施肥）计 0.5 计数，累计 12 次照料等于 1 张偷菜券。在 `/拜访土地` 选择 `用偷菜券:是` 或网页版勾选「用1张偷菜券拜访」时发起时立即扣 1 张，发起失败不扣；未用完偷菜次数不退券。',
    '',
    '**3. 帮忙照料作物**',
    '· 帮忙浇水：解除东道主作物当前阶段的干涸，不消耗访客资源。',
    `· 帮忙除草：东道主作物的最终产量 +${tuning.weedBonusPct}%，遵循每阶段一次的限制；自动除草的土地已满额，无需也不能手动帮忙除草。`,
    '· 帮忙施肥：从访客自己的肥料列表中选择，消耗访客自己的 1 个肥料，效果加到东道主作物上；每个生长阶段仍只能使用一次任意肥料。东道主是黑土地时，加速生长部分按 1/4 生效，产量提升不变。',
    '· 访客不能采收、铲除或翻地沤肥；普通独轮手推车不能偷巨大化作物，金独轮车可以偷普通巨大化但不能偷金巨大化或极巨化。结果期作物不能按常规规则浇水、除草或施肥（极巨化配方专用通道除外）。',
    '',
    '**4. 拜访冷却**',
    `拜访按访客全局冷却：只有本次拜访成功完成至少一次互动（浇水、除草、施肥或偷菜）后，才开始计算冷却；只打开拜访、未进行任何成功互动（包括只尝试失败的操作）不计入冷却，可直接重新发起拜访。冷却从首次成功互动起算，后续互动不会延后；冷却结束前不能再次发起新拜访，旧拜访消息里剩余的交互仍可继续使用。**冷却由首次成功互动的那次拜访类型决定并锁定**：${isTestMode(env) ? '当前为测试服（TEST_MODE）：拜访冷却强制关闭。' : `本服当前基础拜访冷却为 ${cooldownMinutes} 分钟（0 表示不启用冷却）。`} 普通无券拜访首次互动成功会产生基础冷却；普通用1张偷菜券或超级偷窃拜访首次互动成功才会按小偷科技缩减后产生全局冷却（入门Ⅰ-15分钟、进阶Ⅰ覆盖-30分钟，最低0）。该次冷却产生后，下一次新发起任何非复仇拜访（包括普通无券）都等待这次已产生的冷却，不会按新尝试的类型重新缩短。复仇拜访不检查也不产生普通冷却。详见第5页。`,
    `**复仇拜访**：可在网页版拜访历史中对最近 ${FARM_VISIT_HISTORY_DAYS} 天内偷过自己菜的玩家点击「复仇」，或在 Discord 使用 \`/拜访历史 复仇拜访:@玩家\` 发起。复仇拜访基础有 ${FARM_VISIT_STEAL_INTERACTIONS} 次偷菜额度、0 次照料额度，只能偷菜不能帮忙照料；小偷科技额度加成后为 ${FARM_VISIT_STEAL_INTERACTIONS + 1} 次（入门Ⅱ）或 ${FARM_VISIT_STEAL_INTERACTIONS + 3} 次（进阶覆盖），并同样享受偷窃最终收益和减产加成；不检查也不产生普通拜访冷却。`,
    '',
    '**5. 独轮手推车与金独轮车偷菜**',
    `在 \`/供销社\` 的农具类别购买对应手推车后，拜访他人土地时即可偷菜。**持有至少 1 个即可无限使用，不消耗手推车**。偷取普通结果期作物消耗 1 次偷菜额度，偷取普通巨大化作物消耗 ${FARM_VISIT_GIANT_STEAL_COST} 次偷菜额度。`,
    `· 普通独轮手推车 / 金独轮车：可偷普通结果期作物。访客获得“偷前预计最终产量 − 偷后东道主保留的预计最终产量”（至少 1 个；整株偷光则获得偷前预计产量），直接放入访客仓库。普通一次性作物偷后回退到花期并重新生长，最终产量按本次拜访减产比例下降：基础当前为 ${tuning.theftPenaltyPct}%，小偷科技入门Ⅳ再+25个百分点、进阶Ⅰ覆盖+50个百分点，封顶100%，复仇同享。若偷完后最终产量≤1，普通一次性作物会被偷光，土地标注「（被@访客偷走了）」，点击清理后可重新种植。**长期普通番茄例外**：偷取也算一次长期收获，当次收益先吃当前长期倍率，偷后退回花期并累计次数，第6次才结束，详见第7页。`,
    `· **偷窃最终收益**：普通作物到手果实与金独轮车偷取的普通巨大化果实会吃小偷科技加成：入门Ⅲ+25%，进阶Ⅰ覆盖+50%（不与入门相加），最终奖励向下取整，完整偷光时封顶于偷前预计产量；变异道具和变异巨大化的道具数量按原定量，不吃该收益倍率。复仇偷取同样生效，数值按发起拜访时快照锁定。`,
    `· 金独轮车：还可以偷取普通巨大化作物，不能偷金巨大化或极巨化。偷普通巨大化时访客额外获得四颗对应作物的基础产量总和（${tuning.giantStealBaseMultiplier} × 作物基础产量，不含土地/除草/肥料/天气增幅，直接进仓库）；偷取后巨大化消失，原四格变为四株花期的对应小作物，清空为基础状态（不保留翻地沤肥、除草、施肥、浇水及天气/干涸累计），不额外减产。`,
    '· 已枯死、被暴雨摧毁或已被偷光的作物不能偷；普通巨大化作物只能由金独轮车偷取，金巨大化与极巨化作物任何访客都不能偷取。',
    '',
    '**6. 东道主的来访消息**',
    '访客来过之后，东道主打开 `/我的农场`（或点击农场刷新）会看到未读拜访摘要：',
    '· 什么都没做：`@xxx来过你的土地，什么都没做`',
    '· 有帮忙：`@xxx来过你的土地，帮你...`',
    `· 有偷菜：\`@xxx来过你的土地，偷走了你的2号地番茄，拿走了番茄 ×3，番茄植物减产${tuning.theftPenaltyPct}%\`（新记录会显示拿走数量；偷完后产量大于 1 时减产；实际减产百分比以该次拜访快照为准，含小偷科技加成）`,
    '查看后标记已读；之后访客再次帮忙或偷菜，会再次提醒更新后的摘要。金独轮车偷普通巨大化也会记录为来访摘要。',
    `· 网页留言：成功帮忙或偷菜过的网页版访客，在点击「离开土地」时可以留一条最多${tuning.visitMessageMaxChars}个字的拜访留言，每次拜访仅一条，也可以不留。东道主下次查看农场时，会在未读来访消息的帮忙/偷菜摘要下方看到两行「@访客 访问了你的土地」「@访客 给你留言：…」；网页与Discord共用同一未读提醒，任一端的东道主查看后即标记已读。`,
    '',
  ].join('\n');
}

function specialPageText(cfg: FarmGameConfig, ordinaryPct: number): string {
  const gcdMult = Math.round((1 + cfg.goldCompostBonusPct / 100) * 100) / 100;
  return [
    '**巨大化**',
    `· 相邻2×2四格种同一种作物，成熟后按当前 ${ordinaryPct}% 概率判定。`,
    `· 成功合并四格；任意格采收一次清空四格，按触发格最终预估产量 ×${cfg.giantYieldMultiplier} 发一份。`,
    '',
    '**金巨大化**',
    '· 四格同种成熟，且都有金档沤肥快照（由金锄头或钻石锄头金档沤肥写入）。触发格本次还使用过金坷垃。',
    `· 当前沤肥加成 ×${gcdMult}（+${cfg.goldCompostBonusPct}%）；先保底普通巨大化，再按 ${cfg.goldGiantChancePct}% 独立判定金化。`,
    `· 金巨大化受保护、不可偷；采收仍按当前快照倍率 ×${cfg.giantYieldMultiplier}，并额外获得对应金巨大化雕像×1。`,
    '',
    '**极巨化 · 配方**',
    '· 连续3×3九格同种，全部结果，九格都有金档沤肥快照（由金锄头或钻石锄头金档沤肥写入）。',
    `· 中心必须依次使用：普通肥料 → 高级肥料 → 金坷垃，各一次，不能插入其他肥料。九格全结果时，只有该中心格可按此顺序施肥。`,
    '· 中心一旦使用普通肥料即开启三连配方，之后只能继续使用下一环肥料；重复使用普通/高级肥料或插入其他肥料会被拒绝且不扣库存。一键施肥会自动跳过不符合下一环的中心格，仍可给其他合格地块使用。',
    '· 外围未全部结果时，第三环暂不开放；等九格全部结果后再用金坷垃。',
    '',
    '**极巨化 · 判定**',
    `· 第三环使用后立即判定一次，当前成功率 ${cfg.gigantamaxChancePct}%。`,
    '· 成功：九格合并为一株极巨化。',
    '· 失败：本批极巨化不可重抽，释放九格继续按普通／金巨大化规则判定。等待判定期间，合格九格不会提前合并成普通巨大化。',
    '',
    '**极巨化 · 采收**',
    `· 仅东道主可采，任何访客都不能偷。任意格采收一次清空九格，只发一份中心最终预估产量 ×${cfg.gigantamaxYieldMultiplier}。`,
    '· 额外获得对应极巨化雕像×1，进入独立收藏，不消耗，可在展品配置中展示。',
    '',
    '**展品**',
    '· `/我的农场` 的「展品配置」可展示已有的金巨大化或极巨化雕像，不消耗，可随时切换或撤下；同一时间展示一座，极巨化雕像的基座会随展示者当前土地颜色变化（黄土地金砖、红土地赤陶、黑土地灰砖）。',
    '· 多余的金巨大化或极巨化作物雕像可在供销社的粮食回收中作为「展品」回收；电视机不参与回收，具体奖励以在售回收商品为准。',
    '',
    '**生产制品回收**',
    '· 所有通过农场作坊制作并领取的产物都会带「生产制品」标签，无论最终放在 `/我的道具` 道具背包还是作坊专用库存；具体产物与领取去向以作坊面板显示为准。尚未领取的已完成任务不算，领取入库存后才可回收。',
    '· 供销社粮食回收可像指定作物一样逐项选择具体生产制品及数量；不同最终产物不能互相替代，例如要求洗脚用红酒时不可用拉菲抵数。同一产物若同时存在于两类库存，先扣道具背包、不足再扣作坊专用库存。',
    '',
    '**道具化果实**',
    '· 当前可发生道具化变异的作物：番茄→烂番茄（基础概率 1%，使用除草剂必定变异）；西瓜→冰西瓜（基础概率 1%，暴雨时必定变异）。',
    '· 可变异形态仅普通结果期与四株普通巨大化；金巨大化、极巨化不参与。进入结果期判定一次；形成普通巨大化时整组再判定一次（整组共享一次判定）。已变异结果期作物不再参与任何巨大化判定，四格任有一株变异则整组不形成普通/金巨大化。',
    '· 番茄可在结果期详情页使用除草剂必定变异；普通结果期与普通巨大化均可使用，每次消耗 1 个除草剂，库存不足时禁用并拒绝。',
    '· 西瓜在进入结果期或形成普通巨大化当刻若正在下暴雨，会必定变异；暴雨按该时刻的全服天气判定，事后变天不追补；大粪雨强制结果期按对应天气事件判定。',
    '· 变异瞬间按最终产量锁定道具数量；普通巨大化按整组一次采收产量锁定。变异后的结果期/巨大化贴图会替换为对应道具作物贴图；收获后变成对应道具，直接进入 `/我的道具` 道具背包，不进入农场仓库；变异普通巨大化收获同样只给道具，具体道具效果可在 `/我的道具` 查看。',
    '· 长期普通番茄一旦发生道具化变异，就退出长期循环；按普通变异作物一次性收获并清地，不再回花期重收。',
    `· 偷取：普通变异作物按普通偷菜差值法，小偷获得等量对应道具，东道主剩余数量同步扣减并保持变异；变异普通巨大化被金独轮车偷取时，小偷按当前巨大化偷取倍率（默认 ${cfg.giantStealBaseMultiplier} 倍）× 基础产量获得对应道具，四格拆回四株花期小作物并清除变异。`,
  ].join('\n');
}

async function techTreePageText(env: Env, guildId: string): Promise<string> {
  let tuning: FarmGameConfig = DEFAULT_FARM_GAME_CONFIG;
  let cooldownMinutes = 60;
  try {
    const [tuned, cooldown] = await Promise.all([
      getFarmGameConfig(env.DB, guildId),
      getEffectiveFarmVisitCooldownMinutes(env, guildId),
    ]);
    tuning = tuned;
    cooldownMinutes = Math.max(0, Math.trunc(Number(cooldown) || 0));
  } catch {
    cooldownMinutes = 60;
  }
  const testMode = isTestMode(env);
  const normalTicketCooldown = Math.max(0, cooldownMinutes - 15);
  const advancedTicketCooldown = Math.max(0, cooldownMinutes - 30);
  const cooldownCurrent = testMode
    ? '当前为测试服（TEST_MODE），拜访冷却强制为0分钟；以下缩减规则按正式公式说明。'
    : `本服当前：普通无券拜访${cooldownMinutes}分钟；普通用1张偷菜券/超级偷窃在入门Ⅰ后${normalTicketCooldown}分钟、进阶覆盖后${advancedTicketCooldown}分钟。`;
  const cropTrees: Array<[string, string]> = [
    ['小麦', '小麦'], ['西瓜', '西瓜'], ['番茄', '番茄'],
    ['大白菜', '大白菜'], ['葡萄', '葡萄'], ['柠檬', '柠檬'], ['南瓜', '南瓜'], ['旱稻', '旱稻'],
  ];
  const lines: string[] = [
    '**科技树机制**',
    '· 入口：网页版农场主界面「科技树」页，与「农场作坊」同级；每棵科技树以一张卡片展示节点与前置连线。',
    '· 科技树布局由全服共用；每名玩家的解锁进度独立。点击节点可看名称、前置、果实消耗与效果。',
    '· 解锁：必须先解锁该节点的全部前置节点，并在自己的农场仓库备齐所需作物果实；点「解锁」成功后立即扣除果实并永久生效。前置不足或果实不足不能解锁；失败不扣果实。',
    '· 显示：前置未满足的节点整体灰置；可解锁但果实不足保持普通显示；已解锁并生效的节点为绿色边框。',
    '· 数值规则：产量提升与除草、肥料等产量加成按加算处理；生长速度=原速度倍率×(1+科技合计%/100)。种子与肥料价格按“原价应付百分比”计算，土地折扣先计算，再与科技价格百分比相乘（资历和鸡屎价都适用）。',
    '',
    '**各科技树大概效果**',
    '· 土地改造科技树：排在科技树第一棵的独立竖版树，以查看者当前所选土地的竖版地图为底图（黄土地/红土地/黑土地，未认领默认黄土地）；初始无节点，节点、消耗与效果说明由所有者编辑模式配置。',
    ...cropTrees.map(([name]) => `· ${name}科技树：降低${name}种子价、提高${name}产量和生长速度；逐步解锁种子批发渠道（×80%）、产量/生长指南Ⅰ（各+10%）、Ⅱ（各+30%）和种植指南王之篇（各+50%并让种子价取×50%）。全部解锁后，${name}种子价×50%，产量与生长速度各累计+90%。`),
    '· 肥料科技树：所有肥料价格×90%；肥料肥力最高+30个百分点、肥料加速最高+20分钟；同类效果只取已解锁的最高值，不累加。',
    `· 小偷科技树：四个入门节点无前置，进阶需要四个入门全部解锁；同类效果由进阶覆盖入门，不叠加。冷却：只降低普通用1张偷菜券/超级偷窃拜访产生的全局冷却，入门Ⅰ-15分钟、进阶覆盖-30分钟，最低0；普通无券拜访不变（首次成功互动产生基础冷却）。冷却由上次成功互动的那次拜访类型确定，之后新发起其他非复仇拜访仍等待该次已产生的冷却；复仇不检查也不产生普通冷却。${cooldownCurrent}`,
    '· 小偷偷菜额度：所有本来有偷菜额度的拜访（普通用券、超级偷窃、复仇）都加成；入门Ⅱ+1次，进阶覆盖+3次，普通无券仍0偷菜。',
    '· 小偷最终收益：普通作物到手果实和金独轮车偷取的普通巨大化果实+25%，进阶覆盖+50%；向下取整，完整偷光封顶偷前预计产量，变异道具/变异巨大化按原定量不放大。',
    `· 小偷减产：在当前基础减产上按百分点增加，入门Ⅳ+25个百分点、进阶覆盖+50个百分点，封顶100%（本服当前基础减产 ${tuning.theftPenaltyPct}%）。只影响该玩家发起的偷窃，复仇同样享受额度/收益/减产加成；小偷科技数值按发起拜访时快照锁定。`,
  ];
  return lines.join('\n');
}

function formatDurationMinutes(minutes: number): string {
  const n = Number(minutes);
  if (!Number.isFinite(n) || n <= 0) return '0 分钟';
  if (n < 1) return `${Math.max(1, Math.round(n * 60))} 秒`;
  return `${Math.round(n * 100) / 100} 分钟`;
}

async function workshopPageText(env: Env, guildId: string): Promise<string> {
  let workerDefault = 1, workerMax = 5, workerHireCost = 500, fallbackMinutes = 10;
  let stationName = '酿酒桶', stationUnlockCost = 100;
  try {
    await ensureFarmWorkshopDefaults(env.DB, guildId);
    const [settings, stations] = await Promise.all([
      getFarmWorkshopSettings(env.DB, guildId),
      listFarmWorkshopStations(env.DB, guildId),
    ]);
    workerDefault = settings.workerDefault;
    workerMax = settings.workerMax;
    workerHireCost = settings.workerHireCost;
    fallbackMinutes = settings.unknownFoodDurationMinutes;
    const station = stations.find((s) => s.enabled) || stations[0];
    if (station) {
      stationName = station.name;
      stationUnlockCost = station.unlockCostSeniority;
    }
  } catch {}
  return [
    '**农场作坊**',
    '· 入口：网页版农场主界面「农场作坊」页，在「科技树」同级页；工作站一行一个展示。',
    '· 每个工作站独立解锁，每名玩家永久有效一次。解锁后可投入作物果实开始加工；领取时已注册为道具的产物进入 `/我的道具` 道具背包，其余产物进入作坊专用库存，以领取提示为准。',
    '',
    '**解锁与投入**',
    `· 当前工作站：${stationName}，需要消耗 ${stationUnlockCost} 资历解锁。`,
    `· 每次加工最多放入 ${FARM_WORKSHOP_MAX_INPUT_ITEMS} 件作物果实，可以混放多种作物果实。`,
    '· 只有只放单一种类、且数量符合某个隐藏配方时才有机会命中；在不超过上限的前提下，投入数量越多，命中率越高。',
    '· 乱混多种或不符合任何配方时必定不会命中。命中后从该配方的多个产物中随机获得 1 种；配方与概率在首次成功前不公开。',
    '· 某个配方首次成功加工后，会永久揭示给这名玩家；未命中时产出保底食物，具体结果以作坊页面显示为准。',
    '',
    '**雇工与加工**',
    `· 每名玩家初始有 ${workerDefault} 名雇工，每名雇工同时只能负责 1 个加工；可用 ${workerHireCost} 资历再雇 1 名，最多 ${workerMax} 名。`,
    '· 加工完成后需要手动领取产物；无论是否已经领取，倒计时结束后该雇工都恢复空闲，可以接下一个加工。',
    '· 加工进行中可以取消，但已投入的原料不会退还，请谨慎操作。',
    `· 未命中/保底加工的当前耗时：${formatDurationMinutes(fallbackMinutes)}；命中配方后的加工耗时以发现配方后的页面说明为准。`,
    '',
    '**一键酿酒**',
    `· 需先解锁${stationName}，再花 ${FARM_WORKSHOP_BATCH_BREW_UNLOCK_COST} 资历一次性永久解锁（每玩家独立、不重复扣）；解锁后使用不再收资历，但仍消耗作物原料与雇工。网页版与 Discord 作坊面板均可使用。`,
    '· 只可选择已发现的启用配方。单一配方模式会自动对当前全部空闲雇工各派 1 次；自定义方案可混合多种已发现配方，任务总数至少 1 份、最多等于当前空闲人数，允许少于空闲人数。',
    '· 整套方案所需原料不足时整单拒绝，不派出任何任务、不扣任何原料、不占用雇工；原料足够时全部任务与全部扣料原子执行。每个任务独立按对应配方耗时、随机产物、独立领取或取消。',
  ].join('\n');
}

function longTermPageText(): string {
  return [
    '**长期作物机制**',
    '· 当前适配作物：番茄。只有普通番茄植株（未巨大化、未发生道具化变异）适用长期循环；普通巨大化、金巨大化、极巨化、变异番茄仍按一次性收获规则处理。',
    '',
    '**收获次数与减产**',
    '· 首次收获按原产量结算；每次收获后，下一次产量在“现有全部加成算完的最终产量”上乘 0.75，向下取整、最低为 1。',
    '· 总上限 6 次：首次收获 + 5 轮重收。产量比例约为 100% → 75% → 56.25% → 42.18% → 31.64% → 23.73%（每次实际产量都会向下取整）。',
    '· 第 1～5 次收获后退回花期，按番茄原花期时长重新成长到结果期；第 6 次收获后植株结束，地块恢复为空地。',
    '',
    '**花期资格重置**',
    '· 每次第 1～5 次收获后，重置新花期的浇水资格 1 次、除草资格 1 次、施肥资格 1 次，可再次完成浇水、除草和施肥。',
    '· 不存额外肥料次数池；玩家可选择是否在花期施肥，是否施肥不影响长期重收轮次和次数上限。',
    '· 前两个阶段（幼苗/生长期）的浇水、除草记录不重置，已累计的除草产量加成保留。',
    '',
    '**保留的其他状态**',
    '· 肥料累计产量提升、已记录的肥料加速成长事件、天气产量倍率、干涸记录、土地与科技加成均保留。',
    '· 翻地沤肥加成在退回花期时不消耗，持续参与各轮收获；直到第 6 次结束清地才消耗。',
    '',
    '**偷菜、变异与长期作物**',
    '· 偷取普通长期番茄也算一次长期收获：偷取当次收益先按该株当前长期产量倍率计算，再叠加偷窃减产与偷窃最终收益科技。',
    '· 偷后累计次数 +1 并退回花期，同时重置花期水/草/肥资格；第 6 次若由偷菜完成，植株结束并标记被该访客偷走。',
    '· 普通长期番茄一旦发生道具化变异，就退出长期循环，按普通变异作物一次性收获并给对应道具。',
    '',
    '**一键收割与偷菜券**',
    '· 一键收割与单株收获使用同一套长期规则：前 5 次保留植株并重置，第 6 次清地。',
    '· 每次长期收获（包括保持植株的退回花期与第6次最后清地）都只计 0.5 个收获计数；偷菜券每累计 6 计数换 1 张，因此长期番茄单独需要 12 次收获才换 1 张；被偷走不计给东道主，偷菜者也不获得偷菜券计数。',
  ].join('\n');
}

function offlinePageText(cfg: FarmGameConfig): string {
  const periodMinutes = Math.max(1, Math.trunc(Number(cfg.offlinePeriodMinutes) || DEFAULT_FARM_GAME_CONFIG.offlinePeriodMinutes));
  const periodText = periodMinutes % 60 === 0 ? `${periodMinutes / 60} 小时` : `${periodMinutes} 分钟`;
  const rawYield = Number(cfg.offlineYieldPct);
  const yieldPct = Number.isFinite(rawYield) && rawYield >= 0 ? Math.round(rawYield * 100) / 100 : DEFAULT_FARM_GAME_CONFIG.offlineYieldPct;
  const rawPopup = Number(cfg.offlinePopupMinMinutes);
  const popupMinutes = Number.isFinite(rawPopup) && rawPopup >= 0 ? Math.trunc(rawPopup) : DEFAULT_FARM_GAME_CONFIG.offlinePopupMinMinutes;
  return [
    '**离线模式**',
    '使用 `/离线模式` 可以开启或关闭离线模式；网页版农场也提供同一个开关。',
    '',
    '**开启后的效果**',
    '· 作物暂停生长：所有在土作物的生长进度冻结在开启时刻；',
    '· 天气轮换不再对田地生效，作物不会因离线期间经过的天气发生变化；',
    '· 田地操作暂停：不能播种、浇水、除草、施肥、翻地沤肥、采收、铲除植物、埋设土豆地雷或更换土地；',
    '· 访客互动暂停：东道主离线期间，拜访者只能查看，不能帮忙、偷菜或进行其他作物互动；',
    '· 离线期间农场只能查看，已有库存、种子和农具保留。',
    '',
    '**离线收益**',
    `· 每满 **${periodText}** 为一个离线结算周期，不足一个完整周期的部分不产出离线收益；`,
    `· 每个完整周期按有效在土作物的种子基础产量累计 **${yieldPct}%**：同种作物先汇总全部有效地块的基础产量，再乘以完整周期数与 ${yieldPct}%，最后向下取整；`,
    '· 巨大化、极巨化作物不计入产量；离线收益完全按种子的基础产量计算；',
    '· 被暴雨摧毁、因干涸枯死或被偷光的地块不产出离线收益；',
    '· 离线收益只按种子基础产量计算，不受当前生长阶段、土地倍率、除草、肥料、翻地沤肥或天气加成影响。',
    '',
    '**关闭离线模式**',
    '· 再次使用 `/离线模式`（或网页端关闭开关）即可结束离线，开启时不会立即发放收益；',
    '· 关闭时一次性结算全部完整周期的离线收益并放入农场仓库，同时把作物时间轴整体顺延离线时长，恢复到离线前的生长进度继续生长；',
    `· 网页端离线满 ${popupMinutes} 分钟时，关闭后会弹窗显示本次离线时长与收益明细。`,
  ].join('\n');
}

export function parseFarmerFriendPage(customId: string): number | null {
  const m = /^farmerfriend_page:(-?\d+)$/.exec(String(customId || ''));
  if (!m) return null;
  const p = Number(m[1]);
  if (!Number.isInteger(p)) return null;
  return Math.max(0, Math.min(FARMER_FRIEND_TOTAL_PAGES - 1, p));
}

/** 构建 /农民之友 的某一页 */
export async function buildFarmerFriendPage(env: Env, guildId: string, page: number): Promise<{ embeds: any[]; components: any[] }> {
  const totalPages = FARMER_FRIEND_TOTAL_PAGES;
  let p = Number.isInteger(page) ? page : 0;
  if (p < 0) p = 0;
  if (p > totalPages - 1) p = totalPages - 1;
  let rawBody: string;
  if (p === 0) rawBody = basicPageText(await getFarmGameConfig(env.DB, guildId));
  else if (p === 1) rawBody = await weatherPageText(env, guildId);
  else if (p === 2) rawBody = cropPageText();
  else if (p === 3) rawBody = await multiPageText(env, guildId);
  else if (p === 4) rawBody = await techTreePageText(env, guildId);
  else if (p === 5) rawBody = await workshopPageText(env, guildId);
  else if (p === 6) rawBody = longTermPageText();
  else if (p === 7) {
    const [cfg, ordinaryPct] = await Promise.all([getFarmGameConfig(env.DB, guildId), getFarmGiantProbability(env.DB, guildId).catch(() => 5)]);
    rawBody = specialPageText(cfg, ordinaryPct);
  } else rawBody = offlinePageText(await getFarmGameConfig(env.DB, guildId));
  const title = `第${p + 1}/${totalPages}页 · ${FARMER_FRIEND_TITLES[p]}`;
  const embeds = [{
    title,
    description: rawBody.slice(0, 4000),
    color: FARMER_FRIEND_THEME_COLOR,
    footer: { text: FARMER_FRIEND_FOOTER },
  }];
  const components = [{
    type: 1,
    components: [
      { type: 2, style: 2, label: '上一页', custom_id: `farmerfriend_page:${p - 1}`, disabled: p <= 0 },
      { type: 2, style: 2, label: '下一页', custom_id: `farmerfriend_page:${p + 1}`, disabled: p >= totalPages - 1 },
    ],
  }];
  return { embeds, components };
}

/** 网页端目录与章节：复用同一套服务端教程文本，并去掉 Discord Markdown 标记。 */
export async function buildFarmerFriendChapters(env: Env, guildId: string): Promise<{
  title: string;
  chapters: Array<{ number: number; ordinal: string; title: string; content: string }>;
}> {
  const chapters: Array<{ number: number; ordinal: string; title: string; content: string }> = [];
  for (let page = 0; page < FARMER_FRIEND_TOTAL_PAGES; page++) {
    const built = await buildFarmerFriendPage(env, guildId, page);
    const raw = String(built.embeds?.[0]?.description || '');
    const content = raw.replace(/\*\*/g, '').replace(/`/g, '').replace(/\r\n/g, '\n').trim();
    chapters.push({
      number: page + 1,
      ordinal: FARMER_FRIEND_ORDINALS[page],
      title: FARMER_FRIEND_TITLES[page],
      content,
    });
  }
  return { title: FARMER_FRIEND_WEB_TITLE, chapters };
}
