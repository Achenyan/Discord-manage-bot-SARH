/** FS农场 Discord · /拜访历史 指令与历史留言/偷菜者分页卡片。 */
import { buildFarmVisitView } from '../../farm-visit';
import { deferComponentTask, deferEphemeralTask, ephemeral, jsonResp } from '../../interaction-kit';
import type { Env } from '../../types';
import { getDisplayNames } from '../web/web-model';
import { FARM_VISIT_HISTORY_DAYS, buildFarmVisitHistory, type FarmVisitHistoryMessage, type FarmVisitHistoryStealGroup } from '../visit-history';
import { startRevengeFarmVisit } from '../visit-session';

export type VisitHistoryTab = 'messages' | 'steals';
export const VISIT_HISTORY_EMBED_COLOR = 0x000000;
export const VISIT_HISTORY_FOOTER = '仅显示最近30天记录';
const VISIT_HISTORY_DESCRIPTION_BUDGET = 3900;

function pad2(n: number): string { return String(n).padStart(2, '0'); }
function formatTime(ms: number): string {
  const v = Number(ms) || 0;
  if (!v) return '';
  const d = new Date(v + 8 * 3600 * 1000);
  return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日 ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}
function formatRange(startAt: number, endAt: number): string {
  if (!startAt || startAt === endAt) return formatTime(endAt);
  return `${formatTime(startAt)} 至 ${formatTime(endAt)}`;
}

/** 按 embed description 长度预算分页；单个普通块不拆，异常超长块整体安全截断。 */
export function paginateVisitHistoryBlocks(blocks: string[], budget = VISIT_HISTORY_DESCRIPTION_BUDGET): string[] {
  const limit = Math.max(120, Math.floor(budget));
  const pages: string[] = [];
  let current = '';
  for (const raw of blocks) {
    const block = raw.length > limit ? `${raw.slice(0, limit - 1)}…` : raw;
    if (!block) continue;
    if (!current) current = block;
    else if (current.length + 2 + block.length <= limit) current += `\n\n${block}`;
    else { pages.push(current); current = block; }
  }
  if (current) pages.push(current);
  return pages.length ? pages : [''];
}

function formatMessageBlock(message: FarmVisitHistoryMessage, nameOf: (id: string) => string): string {
  return `**${nameOf(message.visitorId)}** · ${formatTime(message.at)}\n${message.text}`;
}

function formatStealItem(item: FarmVisitHistoryStealGroup['items'][number]): string {
  const slot = Number.isInteger(item.slot) && item.slot >= 0 ? `${item.slot + 1}号地` : '未知地块';
  const giant = item.giant ? '，巨大化' : '';
  return `${item.crop} ×${item.taken}（${slot}${giant}）`;
}

/** 一组 29 分钟合并偷菜记录尽量放在同一页；异常多明细时才拆为续块，避免超过 Discord 长度上限。 */
function formatStealBlocks(group: FarmVisitHistoryStealGroup, nameOf: (id: string) => string): string[] {
  const header = `**${nameOf(group.visitorId)}** · ${formatRange(group.startAt, group.endAt)}`;
  const summary = `共 ${group.count} 次偷取，共 ${group.totalTaken} 个`;
  const details = group.items.map(formatStealItem);
  const full = details.length ? `${header}\n${summary}\n${details.join('、')}` : `${header}\n${summary}`;
  if (full.length <= VISIT_HISTORY_DESCRIPTION_BUDGET) return [full];
  const blocks: string[] = [];
  let current = `${header}\n${summary}\n`;
  for (const detail of details) {
    const sep = current.endsWith('\n') ? '' : '、';
    if (current.length + sep.length + detail.length > VISIT_HISTORY_DESCRIPTION_BUDGET) {
      blocks.push(current.replace(/、$/, ''));
      current = `**${nameOf(group.visitorId)}** · ${formatRange(group.startAt, group.endAt)}（续）\n`;
    }
    current += `${current.endsWith('\n') ? '' : '、'}${detail}`;
  }
  if (current) blocks.push(current);
  return blocks;
}

function historyButton(label: string, customId: string, style: 2 | 3, disabled = false): Record<string, unknown> {
  return { type: 2, style, label, custom_id: customId, disabled };
}

export function visitHistoryCustomId(ownerId: string, tab: VisitHistoryTab, pageIndex: number): string {
  return `farm_visit_history:${ownerId}:${tab}:${Math.max(0, Math.trunc(pageIndex))}`;
}

/** 构建 /拜访历史 的一页卡片：数据源与网页版共用 buildFarmVisitHistory，权限始终绑定调用者本人。 */
export async function buildVisitHistoryMessage(
  env: Env,
  guildId: string,
  ownerId: string,
  tab: VisitHistoryTab = 'messages',
  pageIndex = 0,
  now = Date.now(),
): Promise<{ embed: Record<string, unknown>; components: any[]; pageIndex: number; totalPages: number }> {
  const history = await buildFarmVisitHistory(env.DB, guildId, ownerId, now);
  const ids = Array.from(new Set([
    ...history.messages.map((m) => m.visitorId),
    ...history.steals.map((s) => s.visitorId),
  ]));
  const names = ids.length ? await getDisplayNames(env, guildId, ids) : new Map<string, string>();
  const nameOf = (id: string) => names.get(id) || `成员${String(id).slice(-4)}`;
  let blocks: string[];
  let titleLabel: string;
  let emptyText: string;
  if (tab === 'steals') {
    titleLabel = '历史偷菜者';
    emptyText = `最近 ${FARM_VISIT_HISTORY_DAYS} 天没有被偷记录`;
    blocks = history.steals.flatMap((group) => formatStealBlocks(group, nameOf));
  } else {
    titleLabel = '历史留言';
    emptyText = `最近 ${FARM_VISIT_HISTORY_DAYS} 天没有收到留言`;
    blocks = history.messages.map((message) => formatMessageBlock(message, nameOf));
  }
  const pages = paginateVisitHistoryBlocks(blocks);
  const totalPages = Math.max(1, pages.length);
  const safeIndex = Math.max(0, Math.min(totalPages - 1, Math.trunc(Number(pageIndex) || 0)));
  const embed = {
    title: `${titleLabel} · 第${safeIndex + 1}/${totalPages}页`,
    description: pages[safeIndex] || emptyText,
    color: VISIT_HISTORY_EMBED_COLOR,
    footer: { text: VISIT_HISTORY_FOOTER },
  };
  const pageId = (targetTab: VisitHistoryTab, index: number) => visitHistoryCustomId(ownerId, targetTab, Math.max(0, Math.min(totalPages - 1, index)));
  const components = [
    { type: 1, components: [
      historyButton('查看历史留言', pageId('messages', 0), tab === 'messages' ? 3 : 2),
      historyButton('查看历史偷菜者', pageId('steals', 0), tab === 'steals' ? 3 : 2),
    ] },
    { type: 1, components: [
      historyButton('上一页', pageId(tab, safeIndex - 1), 2, safeIndex <= 0),
      historyButton('下一页', pageId(tab, safeIndex + 1), 2, safeIndex >= totalPages - 1),
    ] },
  ];
  return { embed, components, pageIndex: safeIndex, totalPages };
}

function slashOptions(interaction: any): any[] {
  return Array.isArray(interaction.data?.options) ? interaction.data.options : [];
}

/** /拜访历史 [复仇拜访:@xxx]：不填对象查看历史；填写对象则直接校验并创建复仇拜访会话。 */
export async function handleFarmVisitHistorySlash(env: Env, interaction: any, ctx: ExecutionContext): Promise<Response> {
  const gid = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id;
  if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
  const targetOpt = slashOptions(interaction).find((o: any) => o?.name === '复仇拜访');
  const targetId = targetOpt && targetOpt.value !== undefined && targetOpt.value !== null ? String(targetOpt.value).trim() : '';
  if (targetId) {
    return deferEphemeralTask(env, interaction, ctx, 'farmvisit/revenge', async () => {
      const started = await startRevengeFarmVisit(env, gid, userId, targetId, undefined, interaction.id);
      if (!started.ok || !started.visit) return { content: started.message || '无法发起复仇拜访', embeds: [], components: [] };
      const view = await buildFarmVisitView(env, gid, started.visit.id);
      if (!view) return { content: '复仇拜访加载失败，请稍后重试', embeds: [], components: [] };
      return { content: '', embeds: view.embeds, components: view.components };
    }, '复仇拜访发起失败，请稍后重试');
  }
  return deferEphemeralTask(env, interaction, ctx, 'farmvisit/history', async () => {
    const page = await buildVisitHistoryMessage(env, gid, userId, 'messages', 0);
    return { content: '', embeds: [page.embed], components: page.components };
  }, '拜访历史加载失败，请稍后重试');
}

/** 拜访历史卡片按钮：只允许历史所属玩家翻页/切换页签，每次点击读取最新 30 天数据。 */
export async function handleFarmVisitHistoryButton(env: Env, interaction: any, ctx: ExecutionContext): Promise<Response> {
  const gid = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id;
  if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
  const cid = String(interaction.data?.custom_id || '');
  const match = /^farm_visit_history:([^:]+):(messages|steals):(\d+)$/.exec(cid);
  if (!match) return jsonResp(ephemeral('拜访历史卡片已失效，请重新使用 /拜访历史'));
  const ownerId = match[1];
  if (ownerId !== String(userId)) return jsonResp(ephemeral('只能查看自己的拜访历史'));
  const tab = match[2] as VisitHistoryTab;
  const pageIndex = Math.max(0, Math.trunc(Number(match[3]) || 0));
  return deferComponentTask(env, interaction, ctx, 'farmvisit/history-page', async () => {
    const page = await buildVisitHistoryMessage(env, gid, ownerId, tab, pageIndex);
    return { content: '', embeds: [page.embed], components: page.components };
  }, '拜访历史加载失败，请稍后重试');
}
