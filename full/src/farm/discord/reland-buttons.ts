/** FS农场 Discord 交互 · 农场换地按钮。 */
import { getFarmLand } from '../../farm';
import { buildFarmRelandCancelView, buildFarmRelandSuccessView, buildFarmRelandView, changeFarmLand } from '../../farm-reland';
import { claimInteraction, releaseInteraction } from '../../idempotency';
import { deferComponentTask, editOriginal, ephemeral, jsonResp, postFollowupMessage } from '../../interaction-kit';
import { Env } from '../../types';
export async function runFarmRelandConfirm(env: Env, interaction: any, gid: string, userId: string, targetKey: string): Promise<void> {
  try {
    if (!(await claimInteraction(env, interaction.id, 'farm_reland_confirm'))) return;
    const res = await changeFarmLand(env, gid, userId, targetKey);
    if (res.ok && res.land) {
      const v = buildFarmRelandSuccessView(res.land, res.cost, res.relandCount);
      await editOriginal(env, interaction, { content: '', embeds: v.embeds, components: v.components });
      return;
    }
    await releaseInteraction(env, interaction.id);
    await postFollowupMessage(env, interaction, { content: res.message, flags: 64 });
  } catch (e) {
    console.error('[farm reland] confirm error', e);
    await releaseInteraction(env, interaction.id).catch(() => null);
    await editOriginal(env, interaction, { content: '更换土地失败，请稍后重试', embeds: [], components: [] });
    await postFollowupMessage(env, interaction, { content: '更换土地失败，请稍后重试', flags: 64 }).catch(() => null);
  }
}

/** /更换土地 按钮：预览只切 embed，确认才扣款，取消清空按钮 */
export async function handleFarmRelandButton(env: Env, interaction: any, ctx: ExecutionContext): Promise<Response> {
  const cid = String(interaction.data?.custom_id || '');
  const gid = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id;
  if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
  if (cid === 'farm_reland_cancel') {
    return jsonResp({ type: 7, data: buildFarmRelandCancelView() });
  }
  let m = /^farm_reland_pick:([a-z_]+)$/.exec(cid);
  if (m) {
    const land = getFarmLand(m[1]);
    if (!land) return jsonResp(ephemeral('未知土地'));
    return deferComponentTask(env, interaction, ctx, 'farm/reland-pick', async () => {
      const v = await buildFarmRelandView(env, gid, userId, land.key);
      if (!v) return { content: '请先使用 /我的农场 认领土地', embeds: [], components: [] };
      return { content: '', embeds: v.embeds, components: v.components };
    }, '更换土地页面加载失败，请稍后重试');
  }
  m = /^farm_reland_confirm:([a-z_]+)$/.exec(cid);
  if (m) {
    const land = getFarmLand(m[1]);
    if (!land) return jsonResp(ephemeral('未知土地'));
    ctx.waitUntil(runFarmRelandConfirm(env, interaction, gid, userId, land.key));
    return jsonResp({ type: 6 }); // DEFERRED_UPDATE_MESSAGE
  }
  return jsonResp(ephemeral('未知操作'));
}
