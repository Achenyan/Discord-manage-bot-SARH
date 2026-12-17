/** /农民之友：FS农场种植与多人互动知识（主题色 embed，共 6 页，可翻页） */
import type { Env } from './types';
import { getFarmWeatherConfig, getFarmGiantProbability, FARM_WEATHERS } from './farm';
import { getFarmVisitConfig } from './farm-visit';
import { getFarmGameConfig, DEFAULT_FARM_GAME_CONFIG, type FarmGameConfig } from './farm-config';

export const FARMER_FRIEND_THEME_COLOR = 0xd0c782;
export const FARMER_FRIEND_FOOTER = '《农民之友·种地从入门到入土》';
export const FARMER_FRIEND_TOTAL_PAGES = 6;
const FARMER_FRIEND_TITLES = ['种地基础', '学会看天气', '作物介绍', '多人系统', '特殊作物/事件', '离线模式'];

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
    '使用 `/供销社`，在「显示种子」中用资历购买种子；常规商店按单次点击购买获得 1 粒。也可用快捷指令 `/供销社 快捷访问:种子 类型:小麦/西瓜/番茄/白菜 数量:粒数或all` 批量购买，或在网页供销社点击购买后输入正整数粒数/all。指定数量必须全部买到，资源、库存或限购不足时整笔不买；all自动取当前最多可买的整数粒数。种子存进种子仓库，只能种一次，播种时会消耗 1 粒对应种子。',
    '',
    '**3. 播种**',
    '打开 `/我的农场`，点击空地块进入选作物界面，选择拥有种子的作物即可种下。种下后从幼苗期开始成长：幼苗期 → 生长期 → 花期 → 结果期。',
    '',
    '**4. 日常照料**',
    `· 浇水：需要浇水的土地每个阶段开始时会干涸，干涸时生长速率 ×${cfg.dryGrowthRatePct / 100}（${cfg.dryGrowthRatePct}%）；若干涸一直持续到下一阶段仍未解除，该阶段会使最终产量 -${cfg.dryBreachPenaltyPct}%（每个阶段最多一次，可累计）。干涸减产只降低最终产量，不再会导致植物枯死。在植物详情点「浇水」可解除当前阶段干涸，下一阶段会再次干涸。`,
    `· 除草：幼苗期、生长期、花期每阶段可用 1 次，每次最终产量 +${cfg.weedBonusPct}%，最多累计 3 次（结果期不可用）。自动除草的土地视为三阶段均已完成，直接获得最高 +${pct(cfg.weedBonusPct * 3)}% 加成。`,
    `· 使用肥料：在植物详情点「使用肥料」，每个生长阶段仅可使用一次任意肥料，结果期不可用（极巨化配方专用通道除外）；肥料可让作物生长增快或产量提升，具体效果以供销社商品当前配置为准。黑土地只把加速生长部分乘以 ${fertRate(b.fertilizerGrowthMultiplier)}，产量提升不变。`,
    `· 翻地沤肥：仅花期、结果期可用。会清掉当前作物，让该地块下一棵作物产量 ×${mult(cfg.normalCompostBonusPct)}（+${cfg.normalCompostBonusPct}%）；若施放时持有金锄头，则下一棵作物产量为 ×${mult(cfg.goldCompostBonusPct)}（+${cfg.goldCompostBonusPct}%）。加成按施放时快照保留到下一棵作物采收完成，生效期间不能再次翻地沤肥。`,
    '',
    '**5. 采收**',
    '作物进入结果期后，在植物详情点「采收」即可收获，收成会放进农场仓库。采收后这块土地会恢复为空地，不返还种子，重新种植需要再购买对应种子。',
    '· 所有作物最终收成统一向下取整；向下取整后不足1的，按1计（例如1.99→1，0.8→1）。',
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
    sunny: `非结果期作物生长速度 +${tuning.sunnyGrowthBonusPct}%（切换时在场的植物按当次配置永久乘以 ${Math.round((1 + tuning.sunnyGrowthBonusPct / 100) * 100) / 100}，可累计；已生效事件保留当时快照）`,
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
    `· 刷新时间：每 **${rotationMinutes} 分钟** 轮换一次（按后台当前配置，管理员可能会调整）。`,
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
    '· 番茄<:tomato_stack:1582618186090684466>：水果/蔬菜作物，最基础的双属性作物，你说得对，但是它真的很好吃',
    '',
    '更多作物请期待后续更新',
  ].join('\n');
}

async function multiPageText(env: Env, guildId: string): Promise<string> {
  let cooldownMinutes = 60;
  let tuning: FarmGameConfig = DEFAULT_FARM_GAME_CONFIG;
  try {
    const [cfg, tuned] = await Promise.all([getFarmVisitConfig(env.DB, guildId), getFarmGameConfig(env.DB, guildId)]);
    cooldownMinutes = Math.max(0, Math.trunc(Number(cfg.cooldown_minutes) || 0));
    tuning = tuned;
  } catch { cooldownMinutes = 60; }
  const mult = (b: number) => Math.round((1 + b / 100) * 100) / 100;
  const weed3 = Math.round(tuning.weedBonusPct * 3 * 100) / 100;
  return [
    'FS农场支持多人互动：你可以拜访其他已认领土地的服务器成员，帮忙照料作物；拥有独轮手推车或金独轮车时，还可以偷取对方的结果期作物。',
    '',
    '**1. 如何拜访**',
    '在聊天框输入 `/拜访土地 对象:@服务器成员`。只能拜访已经认领土地的服务器成员，不能拜访自己。',
    '进入后会看到东道主的 12 块地、当前天气和本次剩余互动次数；点击有作物的地块查看可进行的操作。',
    '',
    '**2. 每次拜访的互动次数**',
    `每次拜访共有 **${tuning.visitInteractions} 次互动额度**。成功浇水、除草、施肥或偷菜各消耗 1 次；失败的操作不扣次数。同一株作物只要仍符合阶段规则，可以被多次互动。`,
    '',
    '**3. 帮忙照料作物**',
    '· 帮忙浇水：解除东道主作物当前阶段的干涸，不消耗访客资源。',
    `· 帮忙除草：东道主作物的最终产量 +${tuning.weedBonusPct}%，遵循每阶段一次的限制；自动除草的土地已满额，无需也不能手动帮忙除草。`,
    '· 帮忙施肥：从访客自己的肥料列表中选择，消耗访客自己的 1 个肥料，效果加到东道主作物上；每个生长阶段仍只能使用一次任意肥料。东道主是黑土地时，加速生长部分按 1/4 生效，产量提升不变。',
    '· 访客不能采收、铲除或翻地沤肥；普通独轮手推车不能偷巨大化作物，金独轮车可以偷普通巨大化但不能偷金巨大化或极巨化。结果期作物不能按常规规则浇水、除草或施肥（极巨化配方专用通道除外）。',
    '',
    '**4. 拜访冷却**',
    `拜访按访客全局冷却：只有本次拜访成功完成至少一次互动（浇水、除草、施肥或偷菜）后，才开始计算冷却；只打开拜访、未进行任何成功互动（包括只尝试失败的操作）不计入冷却，可直接重新发起拜访。冷却从首次成功互动起算，后续互动不会延后；冷却结束前不能再次发起新拜访，旧拜访消息里剩余的互动仍可继续使用。后台当前配置为 ${cooldownMinutes} 分钟（0 表示不启用冷却），可在「FS农场 → 拜访土地」调整。`,
    '',
    '**5. 独轮手推车与金独轮车偷菜**',
    '在 `/供销社` 的农具类别购买对应手推车后，拜访他人土地时即可偷菜。**持有至少 1 个即可无限使用，不消耗手推车**。每次成功偷菜消耗本次拜访的 1 次互动额度。',
    `· 普通独轮手推车 / 金独轮车：可偷普通结果期作物。访客获得“偷前预计最终产量 − 偷后东道主保留的预计最终产量”（至少 1 个；整株偷光则获得偷前预计产量），直接放入访客仓库。偷后东道主作物回退到花期并重新生长，最终产量减产 ${tuning.theftPenaltyPct}%；若偷完后最终产量 ≤1，植物会被偷光，土地标注「（被@访客偷走了）」，点击清理后可重新种植。`,
    `· 金独轮车：还可以偷取普通巨大化作物，不能偷金巨大化或极巨化。偷普通巨大化时访客额外获得四颗对应作物的基础产量总和（${tuning.giantStealBaseMultiplier} × 作物配置的基础产量，不含土地/除草/肥料/天气增幅，直接进仓库）；偷取后巨大化消失，原四格变为四株花期的对应小作物，清空为基础状态（不保留翻地沤肥、除草、施肥、浇水及天气/干涸累计），不额外减产。`,
    '· 已枯死、被暴雨摧毁或已被偷光的作物不能偷；普通巨大化作物只能由金独轮车偷取，金巨大化与极巨化作物任何访客都不能偷取。',
    '',
    '**6. 东道主的来访消息**',
    '访客来过之后，东道主打开 `/我的农场`（或点击农场刷新）会看到未读拜访摘要：',
    '· 什么都没做：`@xxx来过你的土地，什么都没做`',
    '· 有帮忙：`@xxx来过你的土地，帮你...`',
    `· 有偷菜：\`@xxx来过你的土地，偷走了你的2号地番茄，拿走了番茄 ×3，番茄植物减产${tuning.theftPenaltyPct}%\`（新记录会显示拿走数量；偷完后产量大于 1 时减产）`,
    '查看后标记已读；之后访客再次帮忙或偷菜，会再次提醒更新后的摘要。金独轮车偷普通巨大化也会记录为来访摘要。',
    `· 网页留言：成功帮忙或偷菜过的网页版访客，在点击「离开土地」时可以留一条最多${tuning.visitMessageMaxChars}个字的拜访留言，每次拜访仅一条，也可以不留。东道主下次查看农场时，会在未读来访消息的帮忙/偷菜摘要下方看到两行「@访客 访问了你的土地」「@访客 给你留言：…」；网页与Discord共用同一未读提醒，任一端的东道主查看后即标记已读。`,
    '',
    '**7. 金农具**',
    '以下金农具在 `/供销社` 上架后可购买，统一**售价100资历、每人限购1、购买后永久持有、不消耗**，持有多件不叠加效果；黄土地购买按农具规则享5折：',
    `· 金锄头：翻地沤肥时自动生效，下一棵作物产量由 ×${mult(tuning.normalCompostBonusPct)} 提升为 ×${mult(tuning.goldCompostBonusPct)}（+${tuning.goldCompostBonusPct}%）。`,
    '· 金水壶：`/我的农场` 主页刷新按钮旁出现「一键浇水」，按现有浇水规则处理所有可浇水的自有作物；红土地无需浇水，不显示该按钮。',
    `· 金手套：\`/我的农场\` 主页刷新按钮旁出现「一键除草」，处理所有可除草的自有作物（每块最终产量 +${tuning.weedBonusPct}%）；自动满额除草的土地不显示该按钮。`,
    '· 金独轮车：可偷普通结果期作物，也可偷普通巨大化作物并拆回四株花期小作物；不能偷金巨大化或极巨化。',
    '· 金铲子：`/我的农场` 主页刷新按钮旁出现「一键清理」，持有且在土有被偷光、被暴雨摧毁或因干涸枯死的地块时可点击，一次将所有这类受损地块恢复为空地；翻地沤肥等加成保留，不消耗工具。离线模式中禁用。',
    '',
    '**8. 复古家电、补给农具与钻石锄头**',
    '以下六件农具在 `/供销社` 农具类别购买，**永久持有、不消耗、每人终身限购1、库存不限**；黄土地购买按农具规则享5折：',
    '· 收音机（售价100资历）：拥有后，`/我的农场` 与拜访土地的天气详情末尾会用括号附上下一次天气预报，预报有10%的概率出错。',
    '· 小推车（售价100资历）：`/我的农场` 主页出现「一键收割」，一次采收所有已到结果期的自有作物（可采收的巨大化/极巨化作物同样适用）；按实际采收正常入仓。',
    '· 屎盆子（售价100资历）：`/我的农场` 主页出现「一键施肥」，选择一种自有肥料后给所有符合条件的自有作物各施用1份并消耗对应数量肥料；仍遵守每阶段限一次、结果期不可用、极巨化配方专用通道等单株规则。',
    '· 种子袋（售价100资历）：`/我的农场` 主页出现「一键播种」，选择已拥有且已启用的种子后，在所有空地上播种直到空地或种子用尽；每块空地消耗1粒对应种子。',
    '· 电视机（售价300资历）：可通过 `/我的农场` 的「展品配置」选择「复古电视机」摆上展台，可随时展示或撤下，不消耗。',
    '· 钻石锄头（售价200资历）：`/我的农场` 出现「一键沤肥」，点击后必须二次确认；确认后将所有处于花期或结果期、未巨大化、未受损且尚未沤肥的自有作物一并翻地沤肥，下一棵作物产量与金锄头一致；永久持有、不消耗。',
    '· 网页版与Discord效果一致，网页可直接选择一键施肥的肥料类型和一键播种的种子类型；离线模式中禁用田间批量操作。',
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
    '· 四格同种成熟，且都有金锄头沤肥快照。触发格本次还使用过金坷垃。',
    `· 当前沤肥加成 ×${gcdMult}（+${cfg.goldCompostBonusPct}%）；先保底普通巨大化，再按 ${cfg.goldGiantChancePct}% 独立判定金化。`,
    `· 金巨大化受保护、不可偷；采收仍按当前快照倍率 ×${cfg.giantYieldMultiplier}，并额外获得对应金巨大化雕像×1。`,
    '',
    '**极巨化 · 配方**',
    '· 连续3×3九格同种，全部结果，九格都有金锄头沤肥快照。',
    `· 中心必须依次使用：普通肥料 → 高级肥料 → 金坷垃，各一次，不能插入其他肥料。九格全结果时，只有该中心格可按此顺序施肥。`,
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
    `· 每个完整周期按有效在土作物的基础产量累计 **${yieldPct}%**：同种作物先汇总全部有效地块的基础产量，再乘以完整周期数与 ${yieldPct}%，最后向下取整；`,
    '· 巨大化、极巨化作物按实际占用的格数计入（例如普通巨大化占 4 格、极巨化占 9 格）；',
    '· 被暴雨摧毁、因干涸枯死或被偷光的地块不产出离线收益；',
    '· 离线收益只按作物基础产量计算，不受当前生长阶段、土地倍率、除草、肥料、翻地沤肥或天气加成影响。',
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
  else if (p === 4) {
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
