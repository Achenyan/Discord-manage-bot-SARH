/** FS农场 Discord 交互 · 拜访农场按钮。 */
import { FARM_SLOT_COUNT } from '../../farm';
import { buildFarmVisitFertilizerMenu, buildFarmVisitPlantView, buildFarmVisitView, getFarmVisit, performFarmVisitAction, performFarmVisitFertilize, performFarmVisitSteal } from '../../farm-visit';
import { deferComponentTask, editOriginal, ephemeral, jsonResp, postFollowupMessage } from '../../interaction-kit';
import { Env } from '../../types';
export async function getOwnedFarmVisit(env: Env, gid: string, userId: string, visitId: number): Promise<any | null> {
  const v = await getFarmVisit(env.DB, visitId).catch(() => null);
  if (!v || String(v.guild_id) !== String(gid) || String(v.visitor_id) !== String(userId)) return null;
  return v;
}

export async function runFarmVisitViewUpdate(env: Env, interaction: any, gid: string, userId: string, visitId: number, mode: 'view' | 'plot' | 'fert', slot = 0): Promise<void> {
  try {
    const v = await getOwnedFarmVisit(env, gid, userId, visitId);
    if (!v) {
      await postFollowupMessage(env, interaction, { content: '拜访记录不存在或不属于你', flags: 64 });
      return;
    }
    let data: any = null;
    if (mode === 'view') data = await buildFarmVisitView(env, gid, visitId);
    else if (mode === 'plot') data = await buildFarmVisitPlantView(env, gid, visitId, slot);
    else data = await buildFarmVisitFertilizerMenu(env, gid, visitId, slot);
    if (!data) {
      await postFollowupMessage(env, interaction, { content: '土地或作物不存在，请重新使用 /拜访土地', flags: 64 });
      return;
    }
    await editOriginal(env, interaction, { content: '', embeds: data.embeds, components: data.components });
  } catch (e) {
    console.error('[farmvisit] view error', e);
    await editOriginal(env, interaction, { content: '拜访加载失败，请稍后重试', embeds: [], components: [] });
    await postFollowupMessage(env, interaction, { content: '拜访加载失败，请稍后重试', flags: 64 }).catch(() => null);
  }
}

export async function runFarmVisitAction(env: Env, interaction: any, gid: string, userId: string, visitId: number, slot: number, action: 'water' | 'weed'): Promise<void> {
  try {
    const res = await performFarmVisitAction(env, gid, visitId, userId, slot, action);
    const pv = await buildFarmVisitPlantView(env, gid, visitId, slot).catch(() => null);
    if (pv) await editOriginal(env, interaction, { content: '', embeds: pv.embeds, components: pv.components });
    else {
      const v = await buildFarmVisitView(env, gid, visitId).catch(() => null);
      if (v) await editOriginal(env, interaction, { content: '', embeds: v.embeds, components: v.components });
    }
    await postFollowupMessage(env, interaction, { content: res.message, flags: 64 });
  } catch (e) {
    console.error('[farmvisit] action error', e);
    await editOriginal(env, interaction, { content: '帮忙互动失败，请稍后重试', embeds: [], components: [] });
    await postFollowupMessage(env, interaction, { content: '帮忙互动失败，请稍后重试', flags: 64 }).catch(() => null);
  }
}

export async function runFarmVisitFertilize(env: Env, interaction: any, gid: string, userId: string, visitId: number, slot: number, itemId: number): Promise<void> {
  try {
    const res = await performFarmVisitFertilize(env, gid, visitId, userId, slot, itemId);
    const pv = await buildFarmVisitPlantView(env, gid, visitId, slot).catch(() => null);
    if (pv) await editOriginal(env, interaction, { content: '', embeds: pv.embeds, components: pv.components });
    else {
      const v = await buildFarmVisitView(env, gid, visitId).catch(() => null);
      if (v) await editOriginal(env, interaction, { content: '', embeds: v.embeds, components: v.components });
    }
    await postFollowupMessage(env, interaction, { content: res.message, flags: 64 });
  } catch (e) {
    console.error('[farmvisit] fertilizer error', e);
    await editOriginal(env, interaction, { content: '帮忙施肥失败，请稍后重试', embeds: [], components: [] });
    await postFollowupMessage(env, interaction, { content: '帮忙施肥失败，请稍后重试', flags: 64 }).catch(() => null);
  }
}

export async function runFarmVisitSteal(env: Env, interaction: any, gid: string, userId: string, visitId: number, slot: number): Promise<void> {
  try {
    const res = await performFarmVisitSteal(env, gid, visitId, userId, slot);
    if (res.mineTriggered) {
      const embed = {
        title: '你被伪装的土豆地雷骗了！',
        description: `医药费-${Math.max(0, Number(res.mineFee) || 0)}`,
        color: 0xed4245,
        footer: { text: '贪心不足蛇吞象' },
      };
      const components = [{ type: 1, components: [{ type: 2, style: 4, label: '退回我的农场', custom_id: 'farm_refresh' }] }];
      await editOriginal(env, interaction, { content: '', embeds: [embed], components });
      return;
    }
    const pv = await buildFarmVisitPlantView(env, gid, visitId, slot).catch(() => null);
    if (pv) await editOriginal(env, interaction, { content: '', embeds: pv.embeds, components: pv.components });
    else {
      const v = await buildFarmVisitView(env, gid, visitId).catch(() => null);
      if (v) await editOriginal(env, interaction, { content: '', embeds: v.embeds, components: v.components });
    }
    await postFollowupMessage(env, interaction, { content: res.message, flags: 64 });
  } catch (e) {
    console.error('[farmvisit] steal error', e);
    await editOriginal(env, interaction, { content: '偷菜失败，请稍后重试', embeds: [], components: [] });
    await postFollowupMessage(env, interaction, { content: '偷菜失败，请稍后重试', flags: 64 }).catch(() => null);
  }
}

export async function handleFarmVisitButton(env: Env, interaction: any, ctx: ExecutionContext): Promise<Response> {
  const cid = String(interaction.data?.custom_id || '');
  const gid = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id;
  if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
  let m = /^visitfarm_view:(\d+)$/.exec(cid);
  if (m) {
    const visitId = Number(m[1]);
    ctx.waitUntil(runFarmVisitViewUpdate(env, interaction, gid, userId, visitId, 'view'));
    return jsonResp({ type: 6 });
  }
  if (m = /^visitfarm_plot:(\d+):(\d+)$/.exec(cid)) {
    const visitId = Number(m[1]);
    const slot = Number(m[2]);
    if (!Number.isInteger(slot) || slot < 0 || slot >= FARM_SLOT_COUNT) return jsonResp(ephemeral('未知地块'));
    ctx.waitUntil(runFarmVisitViewUpdate(env, interaction, gid, userId, visitId, 'plot', slot));
    return jsonResp({ type: 6 });
  }
  if (m = /^visitfarm_fert_menu:(\d+):(\d+)$/.exec(cid)) {
    const visitId = Number(m[1]);
    const slot = Number(m[2]);
    if (!Number.isInteger(slot) || slot < 0 || slot >= FARM_SLOT_COUNT) return jsonResp(ephemeral('未知地块'));
    ctx.waitUntil(runFarmVisitViewUpdate(env, interaction, gid, userId, visitId, 'fert', slot));
    return jsonResp({ type: 6 });
  }
  if (m = /^visitfarm_action:(\d+):(\d+):(water|weed)$/.exec(cid)) {
    const visitId = Number(m[1]);
    const slot = Number(m[2]);
    if (!Number.isInteger(slot) || slot < 0 || slot >= FARM_SLOT_COUNT) return jsonResp(ephemeral('未知地块'));
    ctx.waitUntil(runFarmVisitAction(env, interaction, gid, userId, visitId, slot, m[3] as 'water' | 'weed'));
    return jsonResp({ type: 6 });
  }
  if (m = /^visitfarm_fert:(\d+):(\d+):(\d+)$/.exec(cid)) {
    const visitId = Number(m[1]);
    const slot = Number(m[2]);
    const itemId = Number(m[3]);
    if (!Number.isInteger(slot) || slot < 0 || slot >= FARM_SLOT_COUNT) return jsonResp(ephemeral('未知地块'));
    ctx.waitUntil(runFarmVisitFertilize(env, interaction, gid, userId, visitId, slot, itemId));
    return jsonResp({ type: 6 });
  }
  if (m = /^visitfarm_steal:(\d+):(\d+)$/.exec(cid)) {
    const visitId = Number(m[1]);
    const slot = Number(m[2]);
    if (!Number.isInteger(slot) || slot < 0 || slot >= FARM_SLOT_COUNT) return jsonResp(ephemeral('未知地块'));
    ctx.waitUntil(runFarmVisitSteal(env, interaction, gid, userId, visitId, slot));
    return jsonResp({ type: 6 });
  }
  if (m = /^visitfarm_leave:(\d+)$/.exec(cid)) {
    const visitId = Number(m[1]);
    return deferComponentTask(env, interaction, ctx, 'farmvisit/leave', async () => {
      const v = await getOwnedFarmVisit(env, gid, userId, visitId);
      if (!v) return { content: '拜访记录不存在或不属于你', embeds: [], components: [] };
      return { content: '已离开这块土地。', embeds: [], components: [] };
    }, '离开土地失败，请稍后重试');
  }
  return jsonResp(ephemeral('未知操作'));
}
