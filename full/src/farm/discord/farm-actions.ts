/** FS农场 Discord 交互 · 农场动作按钮与延迟任务。 */
import { FARM_GIANT_MULTIPLIER, FARM_LANDS, buildDiamondCompostConfirmView, buildFarmBasinMenu, buildFarmCropPicker, buildFarmFertilizerMenu, buildFarmPlantView, buildFarmSeedBagMenu, buildFarmView, clearAllDamagedFarmPlots, compostAllEligibleFarmPlots, compostFarmPlot, ensureFarmWeather, fertilizeAllFarmPlots, getFarmCrop, getFarmFruitEmoji, getFarmLand, getFarmPlayer, getFarmPlot, getFarmPlotBuff, harvestAllFruitingFarmPlots, harvestFarmPlot, listFarmCrops, listFarmSeeds, placePotatoMine, plantAllEmptyFarmPlots, plantFarmCropWithSeed, processFarmGiantCandidates, uprootFarmPlot, useFarmFertilizer, useFarmMutationHerbicide, useFarmMutationKoujiao, waterAllFarmPlots, waterFarmPlot, weedAllFarmPlots, weedFarmPlot } from '../../farm';
import { consumeFarmVisitNotices } from '../../farm-visit';
import { buildFarmerFriendPage, parseFarmerFriendPage } from '../../farmer-friend';
import { deferComponentTask, editOriginal, ephemeral, jsonResp, postFollowupMessage } from '../../interaction-kit';
import { Env } from '../../types';
import { FARM_STEAL_TICKET_UNITS_PER_TICKET } from '../steal-tickets';
export async function handleFarmerFriendButton(env: Env, interaction: any, ctx: ExecutionContext): Promise<Response> {
  const gid = interaction.guild_id || env.GUILD_ID || '';
  const page = parseFarmerFriendPage(String(interaction.data?.custom_id || ''));
  if (page === null || !gid) return jsonResp(ephemeral('未知操作'));
  return deferComponentTask(env, interaction, ctx, 'farmerfriend/page', async () => {
    const msg = await buildFarmerFriendPage(env, gid, page);
    return { embeds: msg.embeds, components: msg.components };
  }, '农民之友加载失败，请稍后重试');
}


/** 植物操作（已 defer）：后台执行实际逻辑，完成后编辑原消息 / 发私有提示；避免 3 秒 ACK 超时 */
export async function runFarmAction(env: Env, interaction: any, gid: string, userId: string, slot: number, action: string): Promise<void> {
  try {
    const player = await getFarmPlayer(env.DB, gid, userId);
    if (!player) {
      await postFollowupMessage(env, interaction, { content: '请先使用 /我的农场 认领土地', flags: 64 });
      return;
    }
    const land = getFarmLand(player.land) || FARM_LANDS[0];
    const now = Date.now();
    const offlineActive = Number(player.offline_mode) === 1 && Number(player.offline_started_at) > 0;

    // 先把到点的天气切换处理掉，再对当前地块执行操作
    const weatherInfo = await ensureFarmWeather(env, gid, now);
    // 结算干涸扣产/枯死并检测巨大化（四格可能在本次操作前刚好满足条件）
    await processFarmGiantCandidates(env, gid, userId, land, now, undefined, undefined, offlineActive);
    const prePlot = await getFarmPlot(env.DB, gid, userId, slot);
    if (prePlot && String(prePlot.stolen_by || '').trim()) {
      await postFollowupMessage(env, interaction, { content: '植物已经被偷走了，请返回农场点击该地块清理后重新种植', flags: 64 });
      const v = await buildFarmView(env, gid, userId, land, { skipProcess: true, skipDailyGrant: true, weatherInfo, player, nowMs: now });
      await editOriginal(env, interaction, { content: '', embeds: v.embeds, components: v.components });
      return;
    }
    if (prePlot && Number(prePlot.weather_destroyed) === 1) {
      await postFollowupMessage(env, interaction, { content: '植物已被暴雨摧毁，请返回农场点击该地块清理后重新种植', flags: 64 });
      const v = await buildFarmView(env, gid, userId, land, { skipProcess: true, skipDailyGrant: true, weatherInfo, player, nowMs: now });
      await editOriginal(env, interaction, { content: '', embeds: v.embeds, components: v.components });
      return;
    }
    if (prePlot && Number(prePlot.dry_withered) === 1) {
      await postFollowupMessage(env, interaction, { content: '植物因持续干涸而枯死，请返回农场点击该地块清理后重新种植', flags: 64 });
      const v = await buildFarmView(env, gid, userId, land, { skipProcess: true, skipDailyGrant: true, weatherInfo, player, nowMs: now });
      await editOriginal(env, interaction, { content: '', embeds: v.embeds, components: v.components });
      return;
    }

    const showStatusOrFarm = async (preferStatus: boolean): Promise<void> => {
      if (preferStatus) {
        const pv = await buildFarmPlantView(env, gid, userId, slot, land, { skipRefresh: true, skipDailyGrant: true, player, nowMs: now });
        if (pv) { await editOriginal(env, interaction, { content: '', embeds: pv.embeds, components: pv.components }); return; }
      }
      const v = await buildFarmView(env, gid, userId, land, { skipProcess: true, skipDailyGrant: true, weatherInfo, player, nowMs: now });
      await editOriginal(env, interaction, { content: '', embeds: v.embeds, components: v.components });
    };

    if (action === 'place_mine') {
      const res = await placePotatoMine(env, gid, userId, slot);
      await showStatusOrFarm(true);
      await postFollowupMessage(env, interaction, { content: res.message, flags: 64 });
      return;
    }

    if (action === 'harvest') {
      const res = await harvestFarmPlot(env, gid, userId, slot, { skipProcess: true });
      await showStatusOrFarm(false);
      if (!res.ok) {
        await postFollowupMessage(env, interaction, { content: res.error || '采收失败', flags: 64 });
        return;
      }
      if (res.ornamental) {
        const where = res.ornamental.kind === 'bouquet' ? '（已放入你的农场仓库）' : res.ornamental.kind === 'seeds' ? '（已放入你的种子背包）' : '（已放入你的农具背包）';
        const ticketNote = res.stealTicket ? ` 偷菜券：${res.stealTicket.tickets}/10（进度 ${res.stealTicket.harvestProgress}/${FARM_STEAL_TICKET_UNITS_PER_TICKET}）。` : '';
        await postFollowupMessage(env, interaction, { content: `已采收：${res.ornamental.name} ×${res.ornamental.amount}${where}。这块土地已恢复为空地，可重新种植。${ticketNote}`, flags: 64 });
        return;
      }
      const fe = getFarmFruitEmoji(res.crop);
      const fruitText = `${fe ? fe + ' ' : ''}${res.crop?.name || '作物'} ×${res.amount}`;
      const ticketNote = res.stealTicket ? ` 偷菜券：${res.stealTicket.tickets}/10（进度 ${res.stealTicket.harvestProgress}/${FARM_STEAL_TICKET_UNITS_PER_TICKET}）。` : '';
      const longTermNote = res.longTerm
        ? (res.longTerm.exhausted
          ? ` 长期作物第 ${res.longTerm.harvestsDone} 次收获后已结束生长，地块恢复为空地。`
          : ` 长期作物第 ${res.longTerm.harvestsDone} 次收获：已退回花期并重置花期浇水/除草/施肥资格，下次产量按 ${res.longTerm.nextYieldPct}%（剩余可收 ${res.longTerm.remaining} 次）。`)
        : '';
      if (res.prop) {
        const cleared = (res.clearedSlots || []).map((s) => `${s + 1}号地`).join('、');
        const giantNote = res.giant ? `${cleared || '四格'}已同时恢复为空地，可重新种植。` : '这块土地已恢复为空地，可重新种植。';
        await postFollowupMessage(env, interaction, { content: `已采收${res.giant ? '变异巨大化' : '变异'}作物：获得 道具「${res.prop.name}」×${res.prop.quantity}（已放入你的道具背包，可用 /我的道具 查看）。${giantNote}${ticketNote}`, flags: 64 });
      } else if (res.giant && res.gigantamax) {
        const cleared = (res.clearedSlots || []).map((s) => `${s + 1}号地`).join('、');
        const statue = res.gigantamaxStatue ? `；额外获得「${res.gigantamaxStatue.name}」×1（已进入极巨化雕像仓库，当前持有×${res.gigantamaxStatue.quantity}）` : '';
        await postFollowupMessage(env, interaction, { content: `已采收极巨化作物：${fruitText}${statue}。收成与雕像均已入仓；${cleared || '九格'}已同时恢复为空地，可重新种植。${ticketNote}`, flags: 64 });
      } else if (res.giant && res.gold) {
        const cleared = (res.clearedSlots || []).map((s) => `${s + 1}号地`).join('、');
        const statue = res.goldStatue ? `；额外获得「${res.goldStatue.name}」×1（已进入雕像仓库，当前持有×${res.goldStatue.quantity}）` : '';
        await postFollowupMessage(env, interaction, { content: `已采收金巨大化作物：${fruitText}${statue}。两份收成均已入仓；${cleared || '四格'}已同时恢复为空地。可在 /我的农场 的「展品配置」选择展示。${ticketNote}`, flags: 64 });
      } else if (res.giant) {
        const cleared = (res.clearedSlots || []).map((s) => `${s + 1}号地`).join('、');
        await postFollowupMessage(env, interaction, { content: `已采收巨大化作物：${fruitText}（触发巨大化的那一格最终产量 ×${FARM_GIANT_MULTIPLIER}，已放入你的农场仓库）。${cleared || '四格'}已同时恢复为空地，可重新种植。${ticketNote}`, flags: 64 });
      } else {
        await postFollowupMessage(env, interaction, { content: res.longTerm ? `已采收：${fruitText}（已放入你的农场仓库）。${longTermNote}${ticketNote}` : `已采收：${fruitText}（已放入你的农场仓库）。这块土地已恢复为空地，可重新种植。${ticketNote}`, flags: 64 });
      }
      return;
    }

    if (action === 'mutation_herbicide' || action === 'mutation_koujiao') {
      const res = action === 'mutation_koujiao'
        ? await useFarmMutationKoujiao(env, gid, userId, slot)
        : await useFarmMutationHerbicide(env, gid, userId, slot);
      await showStatusOrFarm(true);
      await postFollowupMessage(env, interaction, { content: res.message, flags: 64 });
      return;
    }

    let res: { ok: boolean; message: string };
    if (action === 'uproot') res = await uprootFarmPlot(env, gid, userId, slot);
    else if (action === 'weed') res = await weedFarmPlot(env, gid, userId, slot);
    else if (action === 'water') res = await waterFarmPlot(env, gid, userId, slot);
    else res = await compostFarmPlot(env, gid, userId, slot);

    const isStatusAction = action === 'weed' || action === 'water';
    await showStatusOrFarm(isStatusAction);
    if (!res.ok) {
      await postFollowupMessage(env, interaction, { content: res.message || '操作失败', flags: 64 });
    } else if (!isStatusAction) {
      await postFollowupMessage(env, interaction, { content: res.message, flags: 64 });
    }
  } catch (e) {
    console.error('[farm] action error', action, e);
    await editOriginal(env, interaction, { content: '操作失败，请稍后重试', embeds: [], components: [] });
    await postFollowupMessage(env, interaction, { content: '操作失败，请稍后重试', flags: 64 }).catch(() => null);
  }
}

/** 使用肥料（已 defer）：扣背包 1 个肥料并应用效果，然后刷新植物详情 / 私有提示 */
export async function runFarmFertilize(env: Env, interaction: any, gid: string, userId: string, slot: number, itemId: number): Promise<void> {
  try {
    const player = await getFarmPlayer(env.DB, gid, userId);
    if (!player) {
      await postFollowupMessage(env, interaction, { content: '请先使用 /我的农场 认领土地', flags: 64 });
      return;
    }
    const land = getFarmLand(player.land) || FARM_LANDS[0];
    const res = await useFarmFertilizer(env, gid, userId, slot, itemId);
    const now = Date.now();
    const pv = await buildFarmPlantView(env, gid, userId, slot, land, { skipRefresh: true, skipDailyGrant: true, player, nowMs: now });
    if (pv) await editOriginal(env, interaction, { content: '', embeds: pv.embeds, components: pv.components });
    else {
      const v = await buildFarmView(env, gid, userId, land, { skipProcess: true, skipDailyGrant: true, player, nowMs: now });
      await editOriginal(env, interaction, { content: '', embeds: v.embeds, components: v.components });
    }
    await postFollowupMessage(env, interaction, { content: res.message, flags: 64 });
  } catch (e) {
    console.error('[farm] fertilize error', e);
    await editOriginal(env, interaction, { content: '使用肥料失败，请稍后重试', embeds: [], components: [] });
    await postFollowupMessage(env, interaction, { content: '使用肥料失败，请稍后重试', flags: 64 }).catch(() => null);
  }
}


/** 刷新农场（已 defer）：后台构建总览后编辑原消息 */
export async function runFarmRefresh(env: Env, interaction: any, gid: string, userId: string): Promise<void> {
  try {
    const player = await getFarmPlayer(env.DB, gid, userId).catch(() => null);
    if (!player) {
      await postFollowupMessage(env, interaction, { content: '请先使用 /我的农场 认领土地', flags: 64 });
      return;
    }
    const land = getFarmLand(player.land) || FARM_LANDS[0];
    const [v, notices] = await Promise.all([
      buildFarmView(env, gid, userId, land, { player }),
      consumeFarmVisitNotices(env, gid, userId).catch(() => ''),
    ]);
    await editOriginal(env, interaction, { content: notices || '', embeds: v.embeds, components: v.components });
  } catch (e) {
    console.error('[farm] refresh error', e);
    await editOriginal(env, interaction, { content: '农场加载失败，请稍后重试', embeds: [], components: [] });
    await postFollowupMessage(env, interaction, { content: '农场加载失败，请稍后重试', flags: 64 }).catch(() => null);
  }
}

/** 金水壶 / 金手套：一键照料（已 defer），完成后刷新农场并用私有消息报告处理数量 */
export async function runFarmGoldenBatchCare(env: Env, interaction: any, gid: string, userId: string, action: 'water' | 'weed'): Promise<void> {
  try {
    const player = await getFarmPlayer(env.DB, gid, userId).catch(() => null);
    if (!player) {
      await postFollowupMessage(env, interaction, { content: '请先使用 /我的农场 认领土地', flags: 64 });
      return;
    }
    const land = getFarmLand(player.land) || FARM_LANDS[0];
    const res = action === 'water'
      ? await waterAllFarmPlots(env, gid, userId)
      : await weedAllFarmPlots(env, gid, userId);
    const v = await buildFarmView(env, gid, userId, land, { skipProcess: true, skipDailyGrant: true, player });
    await editOriginal(env, interaction, { content: '', embeds: v.embeds, components: v.components });
    await postFollowupMessage(env, interaction, { content: res.message, flags: 64 });
  } catch (e) {
    console.error('[farm] golden batch care error', action, e);
    await editOriginal(env, interaction, { content: '一键照料失败，请稍后重试', embeds: [], components: [] });
    await postFollowupMessage(env, interaction, { content: '一键照料失败，请稍后重试', flags: 64 }).catch(() => null);
  }
}

/** 金铲子：已 defer，一键清理被偷光/暴雨摧毁/干涸枯死的地块，完成后刷新农场并报告结果 */
export async function runFarmShovelClear(env: Env, interaction: any, gid: string, userId: string): Promise<void> {
  try {
    const player = await getFarmPlayer(env.DB, gid, userId).catch(() => null);
    if (!player) {
      await editOriginal(env, interaction, { content: '请先使用 /我的农场 认领土地', embeds: [], components: [] });
      return;
    }
    const land = getFarmLand(player.land) || FARM_LANDS[0];
    const res = await clearAllDamagedFarmPlots(env, gid, userId);
    const v = await buildFarmView(env, gid, userId, land, { skipProcess: true, skipDailyGrant: true, player });
    await editOriginal(env, interaction, { content: res.message, embeds: v.embeds, components: v.components });
  } catch (e) {
    console.error('[farm] golden shovel clear error', e);
    await editOriginal(env, interaction, { content: '一键清理失败，请稍后重试', embeds: [], components: [] });
  }
}

/** 小推车 / 屎盆子 / 种子袋：一键批量操作（已 defer），完成后刷新农场并反馈结果。targetId 为肥料商品 ID 或作物 ID。 */
export async function runFarmSupplyBatch(env: Env, interaction: any, gid: string, userId: string, kind: 'mower' | 'basin' | 'seedbag', targetId = 0): Promise<void> {
  try {
    const player = await getFarmPlayer(env.DB, gid, userId).catch(() => null);
    if (!player) {
      await postFollowupMessage(env, interaction, { content: '请先使用 /我的农场 认领土地', flags: 64 });
      return;
    }
    const land = getFarmLand(player.land) || FARM_LANDS[0];
    const res = kind === 'mower'
      ? await harvestAllFruitingFarmPlots(env, gid, userId)
      : kind === 'basin'
        ? await fertilizeAllFarmPlots(env, gid, userId, targetId)
        : await plantAllEmptyFarmPlots(env, gid, userId, targetId);
    const v = await buildFarmView(env, gid, userId, land, { skipProcess: kind !== 'seedbag', skipDailyGrant: true, player });
    await editOriginal(env, interaction, { content: res.message, embeds: v.embeds, components: v.components });
  } catch (e) {
    console.error('[farm] supply batch error', kind, e);
    await editOriginal(env, interaction, { content: '一键操作失败，请稍后重试', embeds: [], components: [] }).catch(() => null);
    await postFollowupMessage(env, interaction, { content: '一键操作失败，请稍后重试', flags: 64 }).catch(() => null);
  }
}

/** 屎盆子 / 种子袋：打开选择肥料或种子的界面（已 defer）。 */
export async function runFarmSupplyMenu(env: Env, interaction: any, gid: string, userId: string, kind: 'basin' | 'seedbag'): Promise<void> {
  try {
    const player = await getFarmPlayer(env.DB, gid, userId).catch(() => null);
    if (!player) {
      await postFollowupMessage(env, interaction, { content: '请先使用 /我的农场 认领土地', flags: 64 });
      return;
    }
    const v = kind === 'basin'
      ? await buildFarmBasinMenu(env, gid, userId)
      : await buildFarmSeedBagMenu(env, gid, userId);
    await editOriginal(env, interaction, { content: '', embeds: v.embeds, components: v.components });
  } catch (e) {
    console.error('[farm] supply menu error', kind, e);
    await editOriginal(env, interaction, { content: '一键操作选择界面加载失败，请稍后重试', embeds: [], components: [] }).catch(() => null);
    await postFollowupMessage(env, interaction, { content: '一键操作选择界面加载失败，请稍后重试', flags: 64 }).catch(() => null);
  }
}

/** 钻石锄头：打开一键沤肥二次确认界面（已 defer；此时不修改任何地块）。 */
export async function runDiamondCompostConfirm(env: Env, interaction: any, gid: string, userId: string): Promise<void> {
  try {
    const v = await buildDiamondCompostConfirmView(env, gid, userId);
    await editOriginal(env, interaction, { content: '', embeds: v.embeds, components: v.components });
  } catch (e) {
    console.error('[farm] diamond compost confirm view error', e);
    await editOriginal(env, interaction, { content: '一键沤肥确认界面加载失败，请稍后重试', embeds: [], components: [] }).catch(() => null);
    await postFollowupMessage(env, interaction, { content: '一键沤肥确认界面加载失败，请稍后重试', flags: 64 }).catch(() => null);
  }
}

/** 钻石锄头：用户点击确认后才执行一键沤肥，随后刷新农场并反馈结果。 */
export async function runDiamondCompostExecute(env: Env, interaction: any, gid: string, userId: string): Promise<void> {
  try {
    const player = await getFarmPlayer(env.DB, gid, userId).catch(() => null);
    if (!player?.land) {
      await postFollowupMessage(env, interaction, { content: '请先使用 /我的农场 认领土地', flags: 64 });
      return;
    }
    const res = await compostAllEligibleFarmPlots(env, gid, userId);
    const land = getFarmLand(player.land) || FARM_LANDS[0];
    const v = await buildFarmView(env, gid, userId, land, { skipProcess: true, skipDailyGrant: true, player });
    await editOriginal(env, interaction, { content: res.message, embeds: v.embeds, components: v.components });
    if (!res.ok) await postFollowupMessage(env, interaction, { content: res.message, flags: 64 });
  } catch (e) {
    console.error('[farm] diamond compost execute error', e);
    await editOriginal(env, interaction, { content: '一键沤肥失败，请稍后重试', embeds: [], components: [] }).catch(() => null);
    await postFollowupMessage(env, interaction, { content: '一键沤肥失败，请稍后重试', flags: 64 }).catch(() => null);
  }
}

/** 打开肥料选择界面（已 defer） */
export async function runFarmFertMenu(env: Env, interaction: any, gid: string, userId: string, slot: number): Promise<void> {
  try {
    const player = await getFarmPlayer(env.DB, gid, userId).catch(() => null);
    if (!player) {
      await postFollowupMessage(env, interaction, { content: '请先使用 /我的农场 认领土地', flags: 64 });
      return;
    }
    const land = getFarmLand(player.land) || FARM_LANDS[0];
    const v = await buildFarmFertilizerMenu(env, gid, userId, slot, land);
    if (!v) {
      await postFollowupMessage(env, interaction, { content: '这块地没有作物，或植物已枯死 / 被暴雨摧毁 / 已巨大化', flags: 64 });
      return;
    }
    await editOriginal(env, interaction, { content: '', embeds: v.embeds, components: v.components });
  } catch (e) {
    console.error('[farm] fert menu error', e);
    await editOriginal(env, interaction, { content: '使用肥料界面加载失败，请稍后重试', embeds: [], components: [] });
    await postFollowupMessage(env, interaction, { content: '使用肥料界面加载失败，请稍后重试', flags: 64 }).catch(() => null);
  }
}

/** 播种（已 defer）：扣种子并占用地块，然后刷新农场总览 */
export async function runFarmPlant(env: Env, interaction: any, gid: string, userId: string, slot: number, cropId: number): Promise<void> {
  try {
    const player = await getFarmPlayer(env.DB, gid, userId).catch(() => null);
    if (!player) {
      await postFollowupMessage(env, interaction, { content: '请先使用 /我的农场 认领土地', flags: 64 });
      return;
    }
    const crop = await getFarmCrop(env.DB, gid, cropId).catch(() => null);
    if (!crop || Number(crop.enabled) !== 1) {
      await postFollowupMessage(env, interaction, { content: '作物不存在或已停用', flags: 64 });
      return;
    }
    const planted = await plantFarmCropWithSeed(env, gid, userId, slot, crop.id);
    if (!planted.ok) {
      await postFollowupMessage(env, interaction, { content: planted.error || '种植失败', flags: 64 });
      return;
    }
    const land = getFarmLand(player.land) || FARM_LANDS[0];
    const v = await buildFarmView(env, gid, userId, land, { skipDailyGrant: true, player });
    await editOriginal(env, interaction, { content: '', embeds: v.embeds, components: v.components });
  } catch (e) {
    console.error('[farm] plant error', e);
    await editOriginal(env, interaction, { content: '种植失败，请稍后重试', embeds: [], components: [] });
    await postFollowupMessage(env, interaction, { content: '种植失败，请稍后重试', flags: 64 }).catch(() => null);
  }
}

/** 点地块（已 defer）：空 → 选作物；有作物 → 植物详情；枯死/摧毁 → 清空后选作物 */
export async function runFarmPlotClick(env: Env, interaction: any, gid: string, userId: string, slot: number): Promise<void> {
  try {
    const player = await getFarmPlayer(env.DB, gid, userId).catch(() => null);
    if (!player) {
      await postFollowupMessage(env, interaction, { content: '请先使用 /我的农场 认领土地', flags: 64 });
      return;
    }
    const land = getFarmLand(player.land) || FARM_LANDS[0];
    const now = Date.now();
    // 统一只做一次：天气切换 + 干涸/枯死结算 + 巨大化检测
    await ensureFarmWeather(env, gid);
    await processFarmGiantCandidates(env, gid, userId, land, now);
    let plot = await getFarmPlot(env.DB, gid, userId, slot).catch(() => null);
    if (plot && (Number(plot.weather_destroyed) === 1 || Number(plot.dry_withered) === 1)) {
      // 被暴雨摧毁 / 因持续干涸枯死：变空土地，保留翻地沤肥 buff
      await env.DB.prepare('DELETE FROM farm_plots WHERE id = ? AND guild_id = ? AND user_id = ? AND (weather_destroyed = 1 OR dry_withered = 1)').bind(plot.id, gid, userId).run();
      plot = null;
    }
    if (!plot) {
      const [crops, buff] = await Promise.all([listFarmCrops(env.DB, gid), getFarmPlotBuff(env.DB, gid, userId, slot)]);
      const seedRows = await listFarmSeeds(env.DB, gid, userId).catch(() => []);
      const seedMap = new Map<number, number>();
      for (const r of seedRows) seedMap.set(Number(r.crop_id), Number(r.quantity) || 0);
      const v = await buildFarmCropPicker(env, slot, crops, land, buff, seedMap, userId);
      await editOriginal(env, interaction, { content: '', embeds: v.embeds, components: v.components });
      return;
    }
    // skipRefresh=true：天气/干涸/巨大化刚刚已在上面统一处理过，这里不再重复查询和结算
    const v = await buildFarmPlantView(env, gid, userId, slot, land, { skipRefresh: true, player, nowMs: now });
    if (!v) {
      await postFollowupMessage(env, interaction, { content: '这个作物当前无法查看（可能已枯死、被摧毁或配置已被删除），请返回农场刷新', flags: 64 });
      return;
    }
    await editOriginal(env, interaction, { content: '', embeds: v.embeds, components: v.components });
  } catch (e) {
    console.error('[farm] plot click error', e);
    await editOriginal(env, interaction, { content: '这个作物加载失败，请稍后重试', embeds: [], components: [] });
    await postFollowupMessage(env, interaction, { content: '这个作物加载失败，请稍后重试', flags: 64 }).catch(() => null);
  }
}
