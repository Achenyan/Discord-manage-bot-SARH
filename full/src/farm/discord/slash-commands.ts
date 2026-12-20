/** FS农场 Discord slash 指令处理器：仅把指令参数转换为领域调用和延迟响应。 */
import { FARM_LANDS, buildFarmClaimView, buildFarmView, getFarmLand, getFarmPlayer } from '../../farm';
import { getFarmGameConfig } from '../../farm-config';
import { setGoldenExhibit } from '../../farm-exhibit';
import { calculateFarmOfflineRewards, formatFarmOfflineReward, getFarmOfflineStatus, toggleFarmOffline } from '../../farm-offline';
import { buildFarmRelandView } from '../../farm-reland';
import { buildFarmVisitView, consumeFarmVisitNotices, startFarmVisit } from '../../farm-visit';
import { buildFarmerFriendPage } from '../../farmer-friend';
import { parseFarmShopBulkQuery, purchaseFarmShopBulk, resolveFarmShopQuickItem } from '../../farmshop-bulk';
import { deferEphemeralTask, ephemeral, jsonResp } from '../../interaction-kit';
import { Env } from '../../types';
import { buildFarmShopMessage } from './shop-buttons';

/** 供销社 slash：快捷批量交易或打开交互商店 */
export async function handleFarmShopSlash(env: Env, interaction: any, ctx: ExecutionContext): Promise<Response> {
    const gid = interaction.guild_id || env.GUILD_ID || '';
    const userId = interaction.member?.user?.id || interaction.user?.id;
    if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
    return deferEphemeralTask(env, interaction, ctx, 'farmshop/open', async () => {
      const opts: any[] = Array.isArray(interaction.data?.options) ? interaction.data.options : [];
      const val = (name: string): string => {
        const o = opts.find((x: any) => x?.name === name);
        return o && o.value !== undefined && o.value !== null ? String(o.value).trim() : '';
      };
      const shortcut = val('快捷访问');
      const type = val('类型');
      const rawQty = val('数量');
      // 任一快捷参数出现即进入批量交易模式；完全不传参数仍打开交互式商店
      if (shortcut || type || rawQty) {
        if (!shortcut) return { content: '使用快捷批量交易时请先选择「快捷访问」：粮食回收 或 种子', embeds: [], components: [] };
        const resolved = await resolveFarmShopQuickItem(env, gid, shortcut, type);
        if (!resolved.ok || !resolved.itemId) return { content: resolved.error || '无法识别快捷交易类型', embeds: [], components: [] };
        if (!rawQty) return { content: `请填写「数量」：${shortcut === '种子' ? '要购买的种子粒数' : '要完成的回收订单数'}（正整数），或输入 all 自动取最大可成交数量。`, embeds: [], components: [] };
        const parsed = parseFarmShopBulkQuery(rawQty);
        if (!parsed.ok) return { content: parsed.error || '数量格式不正确', embeds: [], components: [] };
        const r = await purchaseFarmShopBulk(env, gid, userId, resolved.itemId, rawQty);
        return { content: r.message.slice(0, 2000), embeds: [], components: [] };
      }
      const msg = await buildFarmShopMessage(env, gid, userId, 0);
      return { embeds: msg.embeds, components: msg.components };
    }, '供销社加载失败，请稍后重试');
}

/** 农民之友 slash：打开知识页 */
export async function handleFarmerFriendSlash(env: Env, interaction: any, ctx: ExecutionContext): Promise<Response> {
    const gid = interaction.guild_id || env.GUILD_ID || '';
    if (!gid) return jsonResp(ephemeral('无法获取服务器信息'));
    return deferEphemeralTask(env, interaction, ctx, 'farmerfriend/open', async () => {
      const msg = await buildFarmerFriendPage(env, gid, 0);
      return { embeds: msg.embeds, components: msg.components };
    }, '农民之友加载失败，请稍后重试');
}

/** 拜访土地 slash：确认目标并创建拜访会话 */
export async function handleFarmVisitSlash(env: Env, interaction: any, ctx: ExecutionContext): Promise<Response> {
    const gid = interaction.guild_id || env.GUILD_ID || '';
    const userId = interaction.member?.user?.id || interaction.user?.id;
    if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
    const opts = Array.isArray(interaction.data?.options) ? interaction.data.options : [];
    const targetOpt = opts.find((o: any) => o?.name === '对象');
    const targetId = targetOpt && targetOpt.value != null ? String(targetOpt.value).trim() : '';
    if (!targetId) return jsonResp(ephemeral('请选择要拜访的服务器成员'));
    const ticketOpt = opts.find((o: any) => o?.name === '用偷菜券');
    const useStealTicket = ticketOpt?.value === true;
    return deferEphemeralTask(env, interaction, ctx, 'farmvisit/open', async () => {
      const started = await startFarmVisit(env, gid, userId, targetId, { useStealTicket });
      if (!started.ok || !started.visit) return { content: started.message || '无法发起拜访', embeds: [], components: [] };
      const v = await buildFarmVisitView(env, gid, started.visit.id);
      if (!v) return { content: '拜访土地加载失败，请稍后重试', embeds: [], components: [] };
      return { embeds: v.embeds, components: v.components };
    }, '拜访土地加载失败，请稍后重试');
}

/** 更换土地 slash：未认领引导认领，已认领打开换地预览 */
export async function handleFarmRelandSlash(env: Env, interaction: any, ctx: ExecutionContext): Promise<Response> {
    const gid = interaction.guild_id || env.GUILD_ID || '';
    const userId = interaction.member?.user?.id || interaction.user?.id;
    if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
    return deferEphemeralTask(env, interaction, ctx, 'farm/reland-open', async () => {
      const player = await getFarmPlayer(env.DB, gid, userId);
      if (!player) {
        const v = buildFarmClaimView(env, 'yellow_land');
        return { embeds: v.embeds, components: v.components };
      }
      const v = await buildFarmRelandView(env, gid, userId);
      if (!v) return { content: '更换土地页面加载失败，请稍后重试', embeds: [], components: [] };
      return { embeds: v.embeds, components: v.components };
    }, '更换土地页面加载失败，请稍后重试');
}

function offlineElapsedText(durationMs: number): string {
  const totalMinutes = Math.floor(Math.max(0, Number(durationMs) || 0) / 60000);
  if (totalMinutes < 1) return '不足1分钟';
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours > 0 ? `${hours}小时${minutes}分钟` : `${minutes}分钟`;
}

async function offlineStatusText(env: Env, guildId: string, userId: string): Promise<string> {
  const status = await getFarmOfflineStatus(env.DB, guildId, userId);
  if (!status.active || !status.startedAt) return '离线模式状态：未开启。当前作物正常生长，田地操作与访客互动正常。';
  const now = Date.now();
  const durationMs = Math.max(0, now - Number(status.startedAt));
  const player = await env.DB.prepare('SELECT offline_period_ms, offline_yield_pct FROM farm_players WHERE guild_id = ? AND user_id = ?').bind(guildId, userId).first<{ offline_period_ms?: number | null; offline_yield_pct?: number | null }>();
  let cfg: Awaited<ReturnType<typeof getFarmGameConfig>> | null = null;
  const rawPeriodMs = Number(player?.offline_period_ms);
  if (!(rawPeriodMs > 0) || player?.offline_yield_pct == null || !Number.isFinite(Number(player.offline_yield_pct))) cfg = await getFarmGameConfig(env.DB, guildId);
  const periodMs = rawPeriodMs > 0 ? rawPeriodMs : Math.max(1, Math.trunc(Number(cfg?.offlinePeriodMinutes) || 60)) * 60000;
  const yieldPct = player?.offline_yield_pct != null && Number.isFinite(Number(player.offline_yield_pct)) ? Number(player.offline_yield_pct) : Number(cfg?.offlineYieldPct ?? 75);
  const fullPeriods = Math.max(0, Math.floor(durationMs / periodMs));
  const rewards = fullPeriods > 0 ? await calculateFarmOfflineRewards(env, guildId, userId, fullPeriods, yieldPct) : [];
  const periodMinutes = periodMs / 60000;
  const periodText = periodMinutes >= 60 && periodMinutes % 60 === 0 ? `${periodMinutes / 60}小时` : `${Math.round(periodMinutes * 100) / 100}分钟`;
  const nextRemainMs = periodMs - (durationMs % periodMs);
  return [
    '离线模式状态：已开启',
    `已离线：${offlineElapsedText(durationMs)}（开启于 <t:${Math.floor(Number(status.startedAt) / 1000)}:f>）`,
    `离线快照：每满 ${periodText} 为一个结算周期，按有效在土作物的种子基础产量累计 ${yieldPct}%（巨大化、极巨化不计入）`,
    `已满完整周期：${fullPeriods} 个；预计关闭时离线收益：${formatFarmOfflineReward(rewards)}（实际以关闭结算为准）`,
    `距下一个完整周期约 ${offlineElapsedText(nextRemainMs)}；再次执行关闭操作才会结算并恢复作物生长。`,
  ].join('\n');
}

/** 离线模式 slash：可选查看只读状态、明确开启/关闭；不选操作仍按原逻辑自动切换并结算。 */
export async function handleFarmOfflineSlash(env: Env, interaction: any, ctx: ExecutionContext): Promise<Response> {
    const gid = interaction.guild_id || env.GUILD_ID || '';
    const userId = interaction.member?.user?.id || interaction.user?.id;
    if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
    const options = Array.isArray(interaction.data?.options) ? interaction.data.options : [];
    const action = String(options.find((item: any) => item?.name === '操作')?.value || '').trim();
    return deferEphemeralTask(env, interaction, ctx, 'farm/offline-toggle', async () => {
      if (action === '查看') return { content: (await offlineStatusText(env, gid, userId)).slice(0, 2000), embeds: [], components: [] };
      if (action === '开启') {
        const status = await getFarmOfflineStatus(env.DB, gid, userId);
        if (status.active) return { content: (await offlineStatusText(env, gid, userId)).slice(0, 2000), embeds: [], components: [] };
      }
      if (action === '关闭') {
        const status = await getFarmOfflineStatus(env.DB, gid, userId);
        if (!status.active) return { content: '离线模式状态：未开启，无需关闭。', embeds: [], components: [] };
      }
      const r = await toggleFarmOffline(env, gid, userId);
      const content = r.active && r.rewardRuleText
        ? `${r.message}\n\n离线收益规则：\n${r.rewardRuleText}`
        : r.message;
      return { content: content.slice(0, 2000), embeds: [], components: [] };
    }, '离线模式操作失败，请稍后重试');
}

/** 我的农场 slash：配置展品并打开农场或认领页 */
export async function handleFarmHomeSlash(env: Env, interaction: any, ctx: ExecutionContext): Promise<Response> {
    const gid = interaction.guild_id || env.GUILD_ID || '';
    const userId = interaction.member?.user?.id || interaction.user?.id;
    if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
    return deferEphemeralTask(env, interaction, ctx, 'farm/my-farm-open', async () => {
      const farmOpts = Array.isArray(interaction.data?.options) ? interaction.data.options : [];
      const exhibitOpt = farmOpts.find((o: any) => o?.name === '展品配置');
      let exhibitMsg = '';
      if (exhibitOpt && exhibitOpt.value != null && String(exhibitOpt.value) !== '') {
        const changed = await setGoldenExhibit(env, gid, userId, exhibitOpt.value);
        if (!changed.ok) return { content: changed.message, embeds: [], components: [] };
        exhibitMsg = changed.message;
      }
      const player = await getFarmPlayer(env.DB, gid, userId);
      if (player) {
        const land = getFarmLand(player.land) || FARM_LANDS[0];
        const [v, notices] = await Promise.all([
          buildFarmView(env, gid, userId, land),
          consumeFarmVisitNotices(env, gid, userId).catch(() => ''),
        ]);
        const content = [notices, exhibitMsg].filter(Boolean).join('\n');
        return { content, embeds: v.embeds, components: v.components };
      }
      const v = buildFarmClaimView(env, 'yellow_land');
      return { embeds: v.embeds, components: v.components };
    }, '农场加载失败，请稍后重试');
}
