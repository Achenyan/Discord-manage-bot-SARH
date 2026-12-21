/** FS农场 Discord 交互 · 农场供销社消息、筛选、购买按钮。 */
import { formatJin } from '../../currency';
import { FARM_RED_LAND_EXCLUSIVE_BUTTON, FARM_RED_LAND_EXCLUSIVE_HINT, FARM_SOIL_COLOR, FarmCrop, describeFarmToolEffect, ensureDailyRedFertilizerGrant, farmDailyFertilizerGrantMessage, getFarmCropAttributeDef, getFarmFertilizerGrowthMinutes, getFarmFruitEmoji, getFarmLand, getFarmPlayer, getFarmToolKindLabel, isPermanentFarmToolKind, isRedLandExclusiveFarmItem, listFarmCrops, normalizeFarmToolKind } from '../../farm';
import { FarmShopPriceQuote, listFarmShopCosts, purchaseFarmShopItem, quoteFarmShopPrice } from '../../farmshop';
import { DUPLICATE_MSG, claimInteraction, releaseInteraction } from '../../idempotency';
import { API, SHOP_PAGE_ITEMS, commandMention, deferComponentTask, ephemeral, jsonResp, postAnnounce, splitNameEmoji, truncateComponentLabel } from '../../interaction-kit';
import { getBalance, getSeniorityConfig, listShopItems } from '../../seniority';
import { Env } from '../../types';
import { getAnyExhibitByKey } from '../../farm-exhibit';
import { getFarmGameConfig } from '../../farm-config';
import { getFarmCropRegistryByName } from '../crop-registry';
import { getFarmTechTreeEffectTotals } from '../tech-effects';
import { getFarmOrnamentalSeedLockMessage, isFarmOrnamentalSeedLocked } from '../ornamental';
import { getFarmWorkshopProductDef } from '../workshop-recipes';
export const FARM_SHOP_TITLE = 'FS生产大队供销社农资部';
export const FARM_SHOP_FOOTERS = [
  '庄稼一枝花，全靠肥当家',
  '积肥如积粮，肥足粮满仓',
  '有肥就有粮，粪土如黄金',
  '变冬闲为冬忙',
  '人有多大胆，地有多大产',
  '只怕想不到，不怕做不到',
  '南瓜塞大象，全社吃不完',
];
export function pickFarmShopFooter(): string {
  return FARM_SHOP_FOOTERS[Math.floor(Math.random() * FARM_SHOP_FOOTERS.length)];
}

export type FarmShopFilterKey = 'ALL' | 'SEED' | 'FARM_RECYCLE' | 'FARM_TOOL' | 'FARM_FOOD';
export function normalizeFarmShopFilterKey(v: unknown): FarmShopFilterKey {
  const k = String(v ?? '').toUpperCase();
  return k === 'SEED' || k === 'FARM_RECYCLE' || k === 'FARM_TOOL' || k === 'FARM_FOOD' ? k : 'ALL';
}
/** 农场商店筛选（固定正序）：种子 → 农具 → 食材采购 → 粮食回收 → 全部 */
export const FARM_SHOP_FILTER_BUTTONS: { key: FarmShopFilterKey; label: string }[] = [
  { key: 'SEED', label: '显示种子' },
  { key: 'FARM_TOOL', label: '显示农具' },
  { key: 'FARM_FOOD', label: '显示食材采购' },
  { key: 'FARM_RECYCLE', label: '显示粮食回收' },
  { key: 'ALL', label: '全部' },
];

export function farmShopPriceText(quote: FarmShopPriceQuote): string {
  if (quote.techFree) return '免费（科技减免）';
  const cash = Number(quote.price || 0);
  if (cash <= 0) return '免费';
  const original = quote.originalPrice > 0 && quote.originalPrice !== cash ? `（原价 ${quote.originalPrice} 资历）` : '';
  return `${cash} 资历${original}`;
}

export function farmToolPriceText(quote: FarmShopPriceQuote): string {
  if (quote.techFree) return '免费（科技减免）';
  const cash = Number(quote.price || 0);
  const jishi = Math.max(0, Number(quote.jishiPrice || 0));
  const parts: string[] = [];
  if (cash > 0) parts.push(`${cash} 资历`);
  if (jishi > 0) parts.push(`${formatJin(jishi)} 斤鸡屎`);
  if (!parts.length) return '未设价';
  const oldParts: string[] = [];
  if (quote.originalPrice > 0) oldParts.push(`${quote.originalPrice} 资历`);
  if (quote.originalJishiPrice > 0) oldParts.push(`${formatJin(quote.originalJishiPrice)} 斤鸡屎`);
  return `${parts.join(' / ')}${oldParts.length && quote.discounted ? `（原价 ${oldParts.join(' / ')}）` : ''}`;
}

/** 农场商店消息：泥土色、固定标题、页脚随机农谚；类别：种子 / 粮食回收 / 农具·肥料 */
export async function buildFarmShopMessage(env: Env, guildId: string, userId: string, page: number, filter: FarmShopFilterKey = 'ALL'): Promise<{ embeds: any[]; components: any[] }> {
  const dailyGrant = await ensureDailyRedFertilizerGrant(env, guildId, userId).catch(() => null);
  const [allItems, crops, costMap, player, gameCfg] = await Promise.all([
    listShopItems(env.DB, guildId, true, 'farm'),
    listFarmCrops(env.DB, guildId).catch(() => []),
    listFarmShopCosts(env.DB, guildId).catch(() => new Map()),
    getFarmPlayer(env.DB, guildId, userId).catch(() => null),
    getFarmGameConfig(env.DB, guildId).catch(() => null),
  ]);
  const land = player ? getFarmLand(player.land) : null;
  const all = filter === 'ALL' ? allItems : allItems.filter((i) => i.item_type === filter);
  const total = all.length;
  const totalPages = Math.max(1, Math.ceil(total / SHOP_PAGE_ITEMS));
  let p = Number.isInteger(page) ? page : 0;
  if (p < 0) p = 0;
  if (p > totalPages - 1) p = totalPages - 1;
  const start = p * SHOP_PAGE_ITEMS;
  const pageItems = all.slice(start, start + SHOP_PAGE_ITEMS);
  const balance = await getBalance(env.DB, guildId, userId);
  const cropMap = new Map<number, FarmCrop>();
  for (const c of crops) cropMap.set(Number(c.id), c);
  const techTotals = await getFarmTechTreeEffectTotals(env.DB, guildId, userId);
  const fertTech = techTotals?.byCrop.fertilizer;
  const seedUnlockNames = techTotals?.byCrop?.land_transform?.ornamentalSeedUnlockNames || [];

  const descLines = pageItems.map((i, idx) => {
    const n = start + idx + 1;
    const seedCrop = i.item_type === 'SEED' ? cropMap.get(Number(i.seed_crop_id)) : undefined;
    const seedPricePct = seedCrop ? (techTotals?.byCrop[getFarmCropRegistryByName(seedCrop.name)?.key || '']?.seedPricePct ?? null) : null;
    const quote = quoteFarmShopPrice(i, land, seedPricePct, fertTech?.fertilizerPricePct ?? null);
    const limit = i.per_user_limit == null ? '不限购' : `每人限购 ${i.per_user_limit}${i.limit_reset_hours && i.limit_reset_hours > 0 ? `（每 ${i.limit_reset_hours} 小时刷新）` : '（终身）'}`;
    const stock = i.stock == null ? '库存不限' : `库存 ${i.stock}`;
    if (i.item_type === 'SEED') {
      const crop = cropMap.get(Number(i.seed_crop_id));
      const seedEmoji = String(i.seed_emoji || crop?.emoji || '').trim();
      const seedName = `${seedEmoji ? seedEmoji + ' ' : ''}${i.name}`;
      const grownName = crop ? `${crop.name}${getFarmFruitEmoji(crop)}` : '未配置作物';
      const seedLocked = isFarmOrnamentalSeedLocked(crop?.name, seedUnlockNames);
      return [
        `**${i.name}**`,
        '',
        '　类型：种子',
        `　价格：${farmShopPriceText(quote)}`,
        `　种子：${seedName} → 长大后：${grownName}`,
        ...(seedLocked ? [`　状态：${getFarmOrnamentalSeedLockMessage()}`] : []),
        `　${stock} · ${limit}`,
      ].join('\n');
    }
    if (i.item_type === 'FARM_FOOD') {
      const em = String(i.seed_emoji || '').trim();
      return [
        `**${n}. ${em ? em + ' ' : ''}${i.name}**`,
        '　类型：食材采购',
        `　价格：${farmShopPriceText(quote)}`,
        '　用途：可放入农场工作站，效果等同于作物果实',
        `　${stock} · ${limit}`,
      ].join('\n');
    }
    if (i.item_type === 'FARM_RECYCLE') {
          const costs = costMap.get(Number(i.id)) || [];
          const costText = costs.length
            ? costs.map((c: { currency: string; crop_id?: number; exhibit_key?: string; product_key?: string; quantity: number }) => {
                if (c.product_key) return `生产制品「${getFarmWorkshopProductDef(c.product_key)?.name || c.product_key}」 ×${c.quantity}`;
                if (c.exhibit_key) return `${getAnyExhibitByKey(c.exhibit_key)?.statueName || c.exhibit_key} ×${c.quantity}`;
                const def = getFarmCropAttributeDef(c.currency);
                if (def) return `${c.quantity} ${def.name}`;
                const crop = cropMap.get(Number(c.crop_id));
                return crop ? `${getFarmFruitEmoji(crop) ? getFarmFruitEmoji(crop) + ' ' : ''}${crop.name} ×${c.quantity}` : `作物#${c.crop_id} ×${c.quantity}`;
              }).join(' + ')
            : '未配置';
      const rewardSeniority = Math.max(0, Math.trunc(Number(i.reward_seniority) || 0));
      const durText = i.duration_minutes == null ? '永久' : `${Math.round((i.duration_minutes / 60) * 10) / 10} 小时`;
      const lines = [
        `**${n}. ${i.name}**`,
        '　类型：粮食回收',
        `　需求：${costText}`,
        `　奖励：${rewardSeniority > 0 ? `${rewardSeniority} 资历` : `奖励身份组 ${durText}`}`,
        `　${stock} · ${limit}`,
      ];
      if (rewardSeniority <= 0 && i.role_id) lines.push(`　身份组预览 <@&${i.role_id}>`);
      return lines.join('\n');
    }
    // FARM_TOOL：肥料（消耗品）/ 独轮手推车 / 金农具（永久持有、不消耗）
    if (i.item_type === 'FARM_TOOL') {
      const em = String(i.tool_emoji || '').trim();
      const kind = normalizeFarmToolKind(i.tool_kind);
      const kindLabel = getFarmToolKindLabel(kind);
      const baseGm = Math.max(0, Math.trunc(Number(i.tool_growth_minutes) || 0));
      const gm = baseGm + (kind === 'FERTILIZER' ? Math.max(0, Math.trunc(Number(fertTech?.fertilizerGrowthMinutes) || 0)) : 0);
      const effectiveGm = kind === 'FERTILIZER' ? getFarmFertilizerGrowthMinutes(land, gm) : gm;
      const rawYp = Math.trunc(Number(i.tool_yield_pct) || 0);
      const yp = rawYp < 0 ? rawYp : rawYp + (kind === 'FERTILIZER' ? Math.max(0, Math.trunc(Number(fertTech?.fertilizerYieldPct) || 0)) : 0);
      const reusable = isPermanentFarmToolKind(kind);
      const redLandOnly = isRedLandExclusiveFarmItem(i);
      return [
        `**${n}. ${em ? em + ' ' : ''}${i.name}**`,
        `　类型：农具 · ${kindLabel}`,
        `　价格：${farmToolPriceText(quote)}${!quote.techFree && Number(i.jishi_price || 0) > 0 ? '（鸡屎足够时优先扣鸡屎）' : ''}`,
        `　效果：${describeFarmToolEffect(kind, effectiveGm, yp, gameCfg?.theftPenaltyPct)}`,
        ...(redLandOnly ? [`　地区：${FARM_RED_LAND_EXCLUSIVE_HINT}（仅红土地玩家可购买；红土地玩家每天免费获得3包，仅当天领取、不补发）`] : []),
        ...(reusable ? ['　持有：永久持有 · 不消耗'] : []),
        `　${stock} · ${limit}`,
      ].join('\n');
    }
    // 未知类别兜底
    return [
      `**${n}. ${i.name}**`,
      '　类型：农具',
      `　价格：${farmShopPriceText(quote)}`,
      `　${stock} · ${limit}`,
    ].join('\n');
  });
  const landNotes: string[] = [];
  const dailyGrantMsg = farmDailyFertilizerGrantMessage(dailyGrant);
  if (dailyGrantMsg) landNotes.push(dailyGrantMsg);
  if (land?.shopDiscountPct) landNotes.push(`你的土地：${land.name} · 供销社种子与农具的资历、鸡屎价格降低${land.shopDiscountPct}%（粮食回收按原需求）`);
  if (land?.autoWeed) landNotes.push('红土地福利：作物自动获得满额除草加成；每天自动发放普通肥料×5、高级肥料×1、史丹利复合肥×3到农具背包（仅当天，不补发）');
  if (land && land.fertilizerGrowthMultiplier !== 1) landNotes.push(`你的土地：${land.name} · 肥料加速生长效果为 1/4，下方肥料已按实际生效分钟显示；产量提升不变`);
  let description = total === 0 ? '暂无可用商品' : descLines.join('\n\n');
  if (landNotes.length) description = `${landNotes.join('\n')}\n\n${description}`;
  // 引脚留给随机农谚，页码/余额并入正文末尾（不含鸡屎）
  description += `\n\n第 ${p + 1}/${totalPages} 页 · 你的资历：${balance}`;

  const embeds = [{
    title: FARM_SHOP_TITLE,
    description: description.slice(0, 4000),
    color: FARM_SOIL_COLOR,
    footer: { text: pickFarmShopFooter() },
  }];

  const components: any[] = [];
  components.push({
    type: 1,
    components: FARM_SHOP_FILTER_BUTTONS.map((f) => ({
      type: 2,
      style: f.key === filter ? 3 : 2,
      label: f.label,
      custom_id: `farmshop_filter:${f.key}`,
    })),
  });
  if (total > 0) {
    pageItems.forEach((i, idx) => {
      const n = start + idx + 1;
      const nm = splitNameEmoji(i.name);
      const verb = i.item_type === 'FARM_RECYCLE' ? '兑换' : '购买';
      const redLandLocked = isRedLandExclusiveFarmItem(i) && String(land?.key || '') !== 'red_land';
      const seedLocked = i.item_type === 'SEED' && isFarmOrnamentalSeedLocked(cropMap.get(Number(i.seed_crop_id))?.name, seedUnlockNames);
      const label = redLandLocked ? FARM_RED_LAND_EXCLUSIVE_BUTTON : seedLocked ? truncateComponentLabel(`未解锁：${nm.text}`, 80) : truncateComponentLabel(`${verb} ${n}：${nm.text}`, 80);
      const disabled = redLandLocked || seedLocked || (i.stock != null && i.stock <= 0);
      const buyBtn: any = { type: 2, style: 3, label, custom_id: `farmshop_buy:${i.id}:${p}:${filter}`, disabled };
      const toolEmoji = i.item_type === 'FARM_TOOL' ? splitNameEmoji(String(i.tool_emoji || '')).emoji : null;
      if (toolEmoji) buyBtn.emoji = toolEmoji;
      else if (nm.emoji) buyBtn.emoji = nm.emoji;
      const row: any[] = [buyBtn];
      if (idx === pageItems.length - 1) {
        row.push({ type: 2, style: 2, label: '上一页', custom_id: `farmshop_page:${filter}:${p - 1}`, disabled: p <= 0 });
        row.push({ type: 2, style: 2, label: '下一页', custom_id: `farmshop_page:${filter}:${p + 1}`, disabled: p >= totalPages - 1 });
      }
      components.push({ type: 1, components: row });
    });
  }
  return { embeds, components };
}

export async function handleFarmShopPage(env: Env, interaction: any, ctx: ExecutionContext): Promise<Response> {
  const m = /^farmshop_page:(ALL|SEED|FARM_TOOL|FARM_FOOD|FARM_RECYCLE):(-?\d+)$/.exec(interaction.data?.custom_id || '');
  if (!m) return jsonResp(ephemeral('未知操作'));
  const guildId = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id;
  if (!userId) return jsonResp(ephemeral('无法获取你的用户信息'));
  const page = parseInt(m[2], 10);
  const filter = normalizeFarmShopFilterKey(m[1]);
  return deferComponentTask(env, interaction, ctx, 'farmshop/page', async () => {
    const msg = await buildFarmShopMessage(env, guildId, userId, page, filter);
    return { embeds: msg.embeds, components: msg.components };
  }, '供销社翻页失败，请稍后重试');
}

export async function handleFarmShopFilter(env: Env, interaction: any, ctx: ExecutionContext): Promise<Response> {
  const m = /^farmshop_filter:(ALL|SEED|FARM_TOOL|FARM_FOOD|FARM_RECYCLE)$/.exec(interaction.data?.custom_id || '');
  if (!m) return jsonResp(ephemeral('未知操作'));
  const guildId = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id;
  if (!userId) return jsonResp(ephemeral('无法获取你的用户信息'));
  const filter = normalizeFarmShopFilterKey(m[1]);
  return deferComponentTask(env, interaction, ctx, 'farmshop/filter', async () => {
    const msg = await buildFarmShopMessage(env, guildId, userId, 0, filter);
    return { embeds: msg.embeds, components: msg.components };
  }, '供销社分类加载失败，请稍后重试');
}

export async function handleFarmShopBuy(env: Env, interaction: any, ctx: ExecutionContext): Promise<Response> {
  const m = /^farmshop_buy:(\d+):(-?\d+)(?::(ALL|SEED|FARM_TOOL|FARM_FOOD|FARM_RECYCLE))?$/.exec(interaction.data?.custom_id || '');
  if (!m) return jsonResp(ephemeral('未知操作'));
  const itemId = parseInt(m[1], 10);
  const page = parseInt(m[2], 10);
  const filter = normalizeFarmShopFilterKey(m[3] || 'ALL');
  const guildId = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id;
  if (!userId) return jsonResp(ephemeral('无法获取你的用户信息'));
  const appId = interaction.application_id;
  const token = interaction.token;

  // 立即 ack（DEFERRED_UPDATE_MESSAGE），随后异步兑换并刷新原消息
  ctx.waitUntil(
    (async () => {
      let resultMsg = '';
      let announce: string | null = null;
      try {
        if (!(await claimInteraction(env, interaction.id, 'farmshop_buy'))) {
          resultMsg = DUPLICATE_MSG;
        } else {
          const res = await purchaseFarmShopItem(env, guildId, userId, itemId);
          resultMsg = res.message;
          announce = res.announce ?? null;
          if (res.wardrobeRole) {
            const mention = await commandMention(env, '荣誉柜');
            resultMsg += `\n已放入荣誉柜：<@&${res.wardrobeRole}> → ${mention}`;
          }
          if (!res.ok) await releaseInteraction(env, interaction.id);
        }
      } catch (e) {
        console.error('[farmshop] purchase error:', e);
        await releaseInteraction(env, interaction.id);
        resultMsg = '购买处理失败，请稍后重试';
      }
      try {
        const msg = await buildFarmShopMessage(env, guildId, userId, page, filter);
        await fetch(`${API}/webhooks/${appId}/${token}/messages/@original`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ embeds: msg.embeds, components: msg.components }),
        });
      } catch (e) {
        console.error('[farmshop] refresh error:', e);
      }
      try {
        await fetch(`${API}/webhooks/${appId}/${token}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ content: resultMsg.slice(0, 1900), flags: 64 }),
        });
      } catch (e) {
        console.error('[farmshop] followup error:', e);
      }
      if (announce) {
        try {
          const cfg = await getSeniorityConfig(env.DB, guildId);
          if (cfg.announce_channel_id) await postAnnounce(env, cfg.announce_channel_id, announce);
        } catch (e) {
          console.error('[farmshop] announce error:', e);
        }
      }
    })()
  );
  return jsonResp({ type: 6 }); // DEFERRED_UPDATE_MESSAGE
}
