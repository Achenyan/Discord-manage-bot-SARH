
import { grantAppealRole, revokeAppealRole } from '../../appealrole';
import { getChartSnapshotSeq } from '../../chart-snap';
import { handleStockGuideButton, handleStockTargetAutocomplete, loadGuideVars, stockDisplayName, stockGuideData } from './stock-guide';
import { handleAppealAutocomplete, handleAppealCommand, handleAppealVote } from './appeals';
import { COMMAND_HELP } from '../../command-help';
import { formatJin, getChickenShit, listChickenShitLedger } from '../../currency';
import {
  addAppealVote,
  addAudit,
  deleteAppeal,
  getAppeal,
  getBotConfig,
  getOpenAppealForPunishment,
  getPunishment,
  hasAppealedThisMonth,
  insertAppeal,
  insertPunishment,
  listAppealablePunishments,
  modDb,
  setAppealMessage,
  tallyAppealVotes,
  upsertUser,
  type BotConfig,
} from '../../db';
import { addMemberRole, clearMemberTimeout, getMemberRoles, removeMemberRole, unbanMember } from '../../discord';
import { storeEvidence } from '../../evidence';
import { handleFarmExhibitAutocomplete, handleFarmShopBulkAutocomplete } from '../../farm/discord/autocomplete';
import { handleFarmerFriendButton } from '../../farm/discord/farm-actions';
import { handleFarmButton } from '../../farm/discord/farm-buttons';
import { handleFarmShopBuy, handleFarmShopFilter, handleFarmShopPage } from '../../farm/discord/shop-buttons';
import { handleFarmHomeSlash, handleFarmOfflineSlash, handleFarmRelandSlash, handleFarmShopSlash, handleFarmVisitSlash, handleFarmerFriendSlash } from '../../farm/discord/slash-commands';
import { handleFarmVisitButton } from '../../farm/discord/visit-buttons';
import { DUPLICATE_MSG, claimInteraction, releaseInteraction } from '../../idempotency';
import { API, SHOP_PAGE_ITEMS, commandMention, editOriginal, ephemeral, jsonResp, postAnnounce, postFollowupMessage, splitNameEmoji, truncateComponentLabel } from '../../interaction-kit';
import { listProps } from '../../props';
import { buildMyPropsMessage, handleMyPropsAutocomplete, handleMyPropsButton, useMyProp } from '../../props-command';
import {
  applyRoleGrant,
  buildNoticeContent,
  businessDate,
  createRedPacket,
  doCheckin,
  doLotteryBatch,
  doPurchase,
  earn,
  equipWardrobeItem,
  getBalance,
  getEquippedItem,
  getLedger,
  getRedPacket,
  getSeniorityConfig,
  grabRedPacket,
  hasSeniorityPermission,
  listRedPacketClaims,
  listShopItems,
  listWardrobe,
  pickDefaultRemark,
  setRedPacketMessage,
  syncWardrobeFromMember,
  type RedPacket,
  type SeniorityConfig,
  type WardrobeItem
} from '../../seniority';
import { FS_SYMBOL, MAIN_NAME, MAIN_SYMBOL, getBetConfig, getExposureConfig, getFeePercent, getFeeThreshold, getMainRoundQtyLimit, getShortConfig, getSymbolPriceMap, getTaxConfig, listSectors, listStockNews, listStockNewsPage, listStockTargets, resolveStockTarget, taxRateAt, taxTiersText } from '../../stock';
import { listShortSellers, placeBet, settleBetsOnSelfClose } from '../../stockbet';
import { listStockShopItems, purchaseStockShopItem, stockShopSymbolName } from '../../stockshop';
import { buySecurities, closeShort, getRealizedCumulative, getSymbolLimitStates, getUserStockPositions, maxAffordableBuy, maxAffordableShort, maxCloseQuantity, maxSellQuantity, openShort, sellSecurities, type SymbolLimitState } from '../../stocktrading';
import type { Env, PunishmentItem } from '../../types';
import { getActiveVip, listActiveVipCards, vipEffectParts, vipLimitText } from '../../vip';

// ---------- 红包 ----------
const guildOwnerCache = new Map<string, { id: string; ts: number }>();
export async function getGuildOwnerId(env: Env, gid: string): Promise<string> {
  const now = Date.now();
  const hit = guildOwnerCache.get(gid);
  if (hit && now - hit.ts < 10 * 60 * 1000) return hit.id;
  if (!env.BOT_TOKEN) return '';
  try {
    const res = await fetch(`${API}/guilds/${gid}`, { headers: { Authorization: `Bot ${env.BOT_TOKEN}` } });
    if (!res.ok) return '';
    const data = (await res.json()) as { owner_id?: string };
    const id = String(data.owner_id || '');
    if (id) guildOwnerCache.set(gid, { id, ts: now });
    return id;
  } catch {
    return '';
  }
}

async function disableRedPacketMessage(env: Env, packet: { channel_id: string | null; message_id: string | null }): Promise<void> {
  if (!env.BOT_TOKEN || !packet.channel_id || !packet.message_id) return;
  try {
    await fetch(`${API}/channels/${packet.channel_id}/messages/${packet.message_id}`, {
      method: 'PATCH',
      headers: { Authorization: `Bot ${env.BOT_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ components: [{ type: 1, components: [{ type: 2, style: 2, label: '已抢完', custom_id: 'rp_done', disabled: true }] }] }),
    });
  } catch (e) {
    console.error('[redpacket] disable buttons error', e);
  }
}

export function redPacketEmbed(p: RedPacket, extra?: { done?: boolean }): any {
  const head = `### <@${p.sender_id}> 发送了拼手气红包`;
  let desc = `${head}\n**${p.remark}**`;
  if (extra?.done) desc += '\n\n已抢完';
  return {
    description: desc.slice(0, 4000),
    color: 0xed4245,
  };
}

async function finalizeRedPacket(env: Env, gid: string, packetId: number): Promise<void> {
  const p = await getRedPacket(env.DB, gid, packetId);
  if (!p) return;
  const claims = await listRedPacketClaims(env.DB, packetId);
  const top = claims[0] || null;
  const cfg = await getSeniorityConfig(env.DB, gid);
  const luckyId: string | null = top ? top.user_id : null;
  if (top && cfg.red_packet_lucky_role_id && cfg.red_packet_lucky_duration_minutes > 0) {
    try {
      await applyRoleGrant(env, gid, top.user_id, cfg.red_packet_lucky_role_id, cfg.red_packet_lucky_duration_minutes, 'REDPACKET_LUCKY');
    } catch (e) {
      console.error('[redpacket] lucky role error', e);
    }
  }
  if (!env.BOT_TOKEN || !p.channel_id) return;
  if (p.message_id) {
    try {
      await fetch(`${API}/channels/${p.channel_id}/messages/${p.message_id}`, {
        method: 'PATCH',
        headers: { Authorization: `Bot ${env.BOT_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          embeds: [redPacketEmbed(p, { done: true })],
          components: [
            {
              type: 1,
              components: [
                { type: 2, style: 2, label: '已抢完', custom_id: 'rp_done', disabled: true },
                { type: 2, style: 2, label: '查看领取详情', custom_id: `rp_detail:${p.id}` },
              ],
            },
          ],
        }),
      });
    } catch (e) {
      console.error('[redpacket] patch done error', e);
    }
  }
  if (luckyId) {
    try {
      await fetch(`${API}/channels/${p.channel_id}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bot ${env.BOT_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: `<@${p.sender_id}> 发出的红包已抢完，<@${luckyId}> 是手气王`.slice(0, 1900), allowed_mentions: { parse: ['users'] } }),
      });
    } catch (e) {
      console.error('[redpacket] lucky notice error', e);
    }
  }
}

export async function handleRedPacketButton(env: Env, interaction: any, ctx: ExecutionContext): Promise<Response> {
  const cid = String(interaction.data?.custom_id || '');
  const gid = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id;
  if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
  const match = /^rp_(grab|detail):(\d+)$/.exec(cid);
  if (!match) return jsonResp(ephemeral('未知操作'));
  const packetId = parseInt(match[2], 10);

  if (match[1] === 'grab') {
    const r = await grabRedPacket(env, gid, userId, packetId);
    if (!r.ok) return jsonResp(ephemeral(r.message));
    if ((r.remaining ?? 0) <= 0) ctx.waitUntil(finalizeRedPacket(env, gid, packetId));
    if (r.jishi) {
      const parts: string[] = ['抽到 **鸡屎位**：本次没有资历'];
      if ((r.jishiTotal ?? 0) > 0) parts.push(`获得 ${formatJin(r.jishiTotal ?? 0)} 斤鸡屎`);
      if (r.roleId) parts.push(`获得限时身份组 <@&${r.roleId}>`);
      else parts.push('后台还没配置鸡屎身份组');
      return jsonResp(ephemeral(`${parts.join('，')}\n剩余 ${r.remaining} 个`));
    }
    return jsonResp(ephemeral(`手气不错，抢到 **${r.amount}** 资历（剩余 ${r.remaining} 个）`));
  }

  const p = await getRedPacket(env.DB, gid, packetId);
  if (!p) return jsonResp(ephemeral('红包不存在'));
  const claims = await listRedPacketClaims(env.DB, packetId);
  const hasJishi = Number(p.has_jishi ?? 0) === 1;
  // 领完之前不暴露里面有鸡屎
  const revealJishi = hasJishi && Number(p.remaining_count) <= 0;
  const lines = claims.length
    ? claims
        .map((c, i) => {
          const tag = revealJishi && Number(c.amount) === 0 ? '（鸡屎位·没拿到资历）' : i === 0 ? '（手气王）' : '';
          return `${i + 1}. <@${c.user_id}> +${c.amount}${tag}`;
        })
        .join('\n')
    : '暂无领取记录';
  return jsonResp({
    type: 4,
    data: {
      flags: 64,
      embeds: [
        {
          title: '红包领取详情',
          description: `**${p.remark}**\n个数 ${p.total_count} · 总金额 ${p.total_amount} · 已领 ${claims.length} · 剩余 ${p.remaining_count}`,
          color: 0xed4245,
          fields: [{ name: '领取记录（从多到少）', value: lines.slice(0, 1000) }],
        },
      ],
    },
  });
}
function fmtUtcTime(s: string): string {
  const d = new Date(String(s).replace(' ', 'T') + 'Z');
  if (isNaN(d.getTime())) return s;
  return d.toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
}
function wardrobeDur(item: WardrobeItem): string {
  return item.expires_at == null ? '永久' : `到期 ${fmtUtcTime(item.expires_at)}`;
}
// 荣誉柜视图：柜内身份组 + 特权指定身份组合并，每页 5 个，全场只能戴一个
const WARDROBE_PAGE_SIZE = 5;
export async function buildWardrobeData(env: Env, gid: string, userId: string, memberRoleIds: string[], page: number): Promise<{ embeds: any[]; components: any[]; flags: number }> {
  await syncWardrobeFromMember(env, gid, userId);
  const items = await listWardrobe(env.DB, gid, userId);
  const cfg = await getSeniorityConfig(env.DB, gid);
  const mention = await commandMention(env, '荣誉柜');
  const onBody = new Set(memberRoleIds);
  const isPriv = !!(cfg.wardrobe_priv_role_id && memberRoleIds.includes(cfg.wardrobe_priv_role_id));
  const freeIds = isPriv ? cfg.wardrobe_free_role_ids.split(/[,\s]+/).map((s) => s.trim()).filter(Boolean) : [];

  const entries: { kind: 'i' | 'p'; value: string; name: string; roleId: string; equipped: boolean; expires: string | null }[] = [];
  for (const it of items) entries.push({ kind: 'i', value: String(it.id), name: it.item_name || it.role_id, roleId: it.role_id, equipped: it.status === 'EQUIPPED', expires: it.expires_at });
  for (const rid of freeIds) entries.push({ kind: 'p', value: rid, name: '特权身份组', roleId: rid, equipped: onBody.has(rid), expires: null });

  const total = entries.length;
  const totalPages = Math.max(1, Math.ceil(total / WARDROBE_PAGE_SIZE));
  let p = Number.isInteger(page) ? page : 0;
  if (p < 0) p = 0;
  if (p > totalPages - 1) p = totalPages - 1;
  const pageEntries = entries.slice(p * WARDROBE_PAGE_SIZE, p * WARDROBE_PAGE_SIZE + WARDROBE_PAGE_SIZE);
  const lines = pageEntries.length
    ? pageEntries.map((e, idx) => {
        const n = p * WARDROBE_PAGE_SIZE + idx + 1;
        const dur = e.kind === 'i' ? (e.expires ? ` · 到期 ${fmtUtcTime(e.expires)}` : ' · 永久') : '';
        return `${n}. ${e.name}（<@&${e.roleId}>）${dur} · ${e.equipped ? '**穿戴中**' : '未穿戴'}`;
      })
    : ['荣誉柜空空如也。'];
  if (isPriv && !freeIds.length) lines.push('', '（你拥有特权，但管理员尚未配置可自由穿脱的身份组）');
  const embeds = [{ title: '荣誉柜', description: lines.join('\n').slice(0, 4000), color: 0xd0c782, footer: { text: `共 ${total} 个 · 第 ${p + 1}/${totalPages} 页 · 同时只能穿戴 1 个 · ${mention}` } }];
  const components: any[] = [];
  if (pageEntries.length) {
    components.push({
      type: 1,
      components: pageEntries.map((e, idx) => ({
        type: 2,
        style: e.equipped ? 4 : 1,
        label: `${e.equipped ? '脱下' : '穿戴'} ${p * WARDROBE_PAGE_SIZE + idx + 1}`,
        custom_id: `wardrobe_do:${p}:${e.kind}:${e.value}`,
      })),
    });
  }
  components.push({
    type: 1,
    components: [
      { type: 2, style: 2, label: '上一页', custom_id: `wardrobe_page:${p - 1}`, disabled: p <= 0 },
      { type: 2, style: 2, label: '下一页', custom_id: `wardrobe_page:${p + 1}`, disabled: p >= totalPages - 1 },
    ],
  });
  return { embeds, components: components.slice(0, 5), flags: 64 };
}
export async function handleWardrobeButton(env: Env, interaction: any): Promise<Response> {
  const cid = interaction.data?.custom_id || '';
  const gid = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id;
  if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
  const roleArr: string[] = interaction.member?.roles || [];
  if (cid.startsWith('wardrobe_page:')) {
    const page = parseInt(cid.split(':')[1], 10);
    const data = await buildWardrobeData(env, gid, userId, roleArr, page);
    return jsonResp({ type: 7, data: { content: '', embeds: data.embeds, components: data.components } });
  }
  const m = /^wardrobe_do:(-?\d+):([ip]):(\d+)$/.exec(cid);
  if (!m) return jsonResp(ephemeral('未知操作'));
  const page = parseInt(m[1], 10);
  const kind = m[2];
  const value = m[3];
  const cfg = await getSeniorityConfig(env.DB, gid);
  const isPriv = !!(cfg.wardrobe_priv_role_id && roleArr.includes(cfg.wardrobe_priv_role_id));
  const freeIds = cfg.wardrobe_free_role_ids.split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);
  let resultMsg = '';

  if (kind === 'i') {
    const itemId = parseInt(value, 10);
    const item = await env.DB.prepare('SELECT * FROM seniority_wardrobe WHERE id = ? AND guild_id = ? AND user_id = ?').bind(itemId, gid, userId).first<WardrobeItem>();
    if (!item) return jsonResp(ephemeral('该身份组不在你的荣誉柜里'));
    if (item.status === 'EQUIPPED') {
      if (env.BOT_TOKEN) await removeMemberRole(env.BOT_TOKEN, gid, userId, item.role_id);
      await env.DB.prepare("UPDATE seniority_wardrobe SET status = 'OWNED', updated_at = datetime('now') WHERE id = ?").bind(itemId).run();
      resultMsg = '已卸下';
    } else {
      const r = await equipWardrobeItem(env, gid, userId, itemId);
      resultMsg = r.message;
      // 穿上柜内身份组后，脱掉身上其它特权指定身份组（全场只留一个）
      if (r.ok && env.BOT_TOKEN) {
        const member = await getMemberRoles(env.BOT_TOKEN, gid, userId);
        for (const rid of freeIds) {
          if (rid !== item.role_id && member?.has(rid)) await removeMemberRole(env.BOT_TOKEN, gid, userId, rid);
        }
      }
    }
  } else {
    const roleId = value;
    if (!isPriv) return jsonResp(ephemeral('你没有荣誉柜特权身份组'));
    if (!freeIds.includes(roleId)) return jsonResp(ephemeral('该身份组不在特权可穿脱列表里'));
    if (!env.BOT_TOKEN) return jsonResp(ephemeral('Bot 未配置'));
    const member = await getMemberRoles(env.BOT_TOKEN, gid, userId);
    const has = !!member && member.has(roleId);
    if (has) {
      await removeMemberRole(env.BOT_TOKEN, gid, userId, roleId);
      resultMsg = '已脱下特权身份组';
    } else {
      // 全场只戴一个：先脱掉柜内穿戴中的，再脱掉其它特权指定身份组，最后穿上目标
      const cur = await getEquippedItem(env.DB, gid, userId);
      if (cur) {
        await removeMemberRole(env.BOT_TOKEN, gid, userId, cur.role_id);
        await env.DB.prepare("UPDATE seniority_wardrobe SET status = 'OWNED', updated_at = datetime('now') WHERE id = ?").bind(cur.id).run();
      }
      for (const rid of freeIds) {
        if (rid !== roleId && member?.has(rid)) await removeMemberRole(env.BOT_TOKEN, gid, userId, rid);
      }
      const r = await addMemberRole(env.BOT_TOKEN, gid, userId, roleId);
      if (!r.ok && r.status !== 404) return jsonResp(ephemeral(`操作失败（${r.status}）`));
      resultMsg = '已穿上特权身份组';
    }
  }
  let freshRoles = roleArr;
  if (env.BOT_TOKEN) {
    const fresh = await getMemberRoles(env.BOT_TOKEN, gid, userId);
    if (fresh) freshRoles = Array.from(fresh);
  }
  const data = await buildWardrobeData(env, gid, userId, freshRoles, page);
  if (resultMsg) data.embeds[0].description = `**${resultMsg}**\n\n` + (data.embeds[0].description || '');
  return jsonResp({ type: 7, data: { content: '', embeds: data.embeds, components: data.components } });
}


