/** FS农场 Discord 交互 · 我的农场主按钮分发。 */
import { FARM_LANDS, FARM_SLOT_COUNT, buildFarmClaimView, buildFarmView, claimFarmLand, getFarmLand, getFarmPlayer } from '../../farm';
import { deferComponentTask, ephemeral, jsonResp } from '../../interaction-kit';
import { Env } from '../../types';
import { runDiamondCompostConfirm, runDiamondCompostExecute, runFarmAction, runFarmFertMenu, runFarmFertilize, runFarmGoldenBatchCare, runFarmPlant, runFarmPlotClick, runFarmRefresh, runFarmShovelClear, runFarmSupplyBatch, runFarmSupplyMenu } from './farm-actions';
import { handleFarmRelandButton } from './reland-buttons';
export async function handleFarmButton(env: Env, interaction: any, ctx: ExecutionContext): Promise<Response> {
  const cid = String(interaction.data?.custom_id || '');
  const gid = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id;
  if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
  if (cid.startsWith('farm_reland_')) return await handleFarmRelandButton(env, interaction, ctx);

  // 植物操作：先立即 ack（DEFERRED_UPDATE_MESSAGE，避免 3 秒超时），实际逻辑放到 waitUntil 里执行
  let am = /^farm_action:(\d+):(harvest|uproot|weed|water|compost|place_mine|mutation_herbicide|mutation_koujiao)$/.exec(cid);
  if (am) {
    const slot = Number(am[1]);
    if (!Number.isInteger(slot) || slot < 0 || slot >= FARM_SLOT_COUNT) return jsonResp(ephemeral('未知地块'));
    ctx.waitUntil(runFarmAction(env, interaction, gid, userId, slot, am[2]));
    return jsonResp({ type: 6 }); // DEFERRED_UPDATE_MESSAGE
  }

  // 使用肥料：同样先立即 ack，实际逻辑在 waitUntil 中执行
  let fertM = /^farm_fert:(\d+):(\d+)$/.exec(cid);
  if (fertM) {
    const slot = Number(fertM[1]);
    const itemId = Number(fertM[2]);
    if (!Number.isInteger(slot) || slot < 0 || slot >= FARM_SLOT_COUNT) return jsonResp(ephemeral('未知地块'));
    ctx.waitUntil(runFarmFertilize(env, interaction, gid, userId, slot, itemId));
    return jsonResp({ type: 6 }); // DEFERRED_UPDATE_MESSAGE
  }

  // 以下入口都先立即 ACK（DEFERRED_UPDATE_MESSAGE），实际 D1 查询/构建放到 waitUntil 后台执行，避免超过 3 秒无响应

  // 肥料选择界面：延迟响应
  let fmenu = /^farm_fert_menu:(\d+)$/.exec(cid);
  if (fmenu) {
    const slot = Number(fmenu[1]);
    if (!Number.isInteger(slot) || slot < 0 || slot >= FARM_SLOT_COUNT) return jsonResp(ephemeral('未知地块'));
    ctx.waitUntil(runFarmFertMenu(env, interaction, gid, userId, slot));
    return jsonResp({ type: 6 }); // DEFERRED_UPDATE_MESSAGE
  }

  // 刷新农场界面：延迟响应
  if (cid === 'farm_refresh') {
    ctx.waitUntil(runFarmRefresh(env, interaction, gid, userId));
    return jsonResp({ type: 6 }); // DEFERRED_UPDATE_MESSAGE
  }

  // 金水壶 / 金手套：一键给所有符合条件的自有作物浇水 / 除草（延迟响应）
  if (cid === 'farm_water_all' || cid === 'farm_weed_all') {
    ctx.waitUntil(runFarmGoldenBatchCare(env, interaction, gid, userId, cid === 'farm_water_all' ? 'water' : 'weed'));
    return jsonResp({ type: 6 }); // DEFERRED_UPDATE_MESSAGE
  }
  if (cid === 'farm_shovel_all') {
    ctx.waitUntil(runFarmShovelClear(env, interaction, gid, userId));
    return jsonResp({ type: 6 });
  }
  if (cid === 'farm_mower_all') {
    ctx.waitUntil(runFarmSupplyBatch(env, interaction, gid, userId, 'mower'));
    return jsonResp({ type: 6 });
  }
  if (cid === 'farm_seedbag_menu' || cid === 'farm_basin_menu') {
    ctx.waitUntil(runFarmSupplyMenu(env, interaction, gid, userId, cid === 'farm_basin_menu' ? 'basin' : 'seedbag'));
    return jsonResp({ type: 6 });
  }
  if (cid === 'farm_diamond_compost') {
    ctx.waitUntil(runDiamondCompostConfirm(env, interaction, gid, userId));
    return jsonResp({ type: 6 });
  }
  if (cid === 'farm_diamond_compost_confirm') {
    ctx.waitUntil(runDiamondCompostExecute(env, interaction, gid, userId));
    return jsonResp({ type: 6 });
  }
  const seedBagAll = /^farm_seedbag_all:(\d+)$/.exec(cid);
  if (seedBagAll) {
    const cropId = Number(seedBagAll[1]);
    if (!Number.isInteger(cropId) || cropId <= 0) return jsonResp(ephemeral('未知种子'));
    ctx.waitUntil(runFarmSupplyBatch(env, interaction, gid, userId, 'seedbag', cropId));
    return jsonResp({ type: 6 });
  }
  const basinAll = /^farm_basin_all:(\d+)$/.exec(cid);
  if (basinAll) {
    const itemId = Number(basinAll[1]);
    if (!Number.isInteger(itemId) || itemId <= 0) return jsonResp(ephemeral('未知肥料'));
    ctx.waitUntil(runFarmSupplyBatch(env, interaction, gid, userId, 'basin', itemId));
    return jsonResp({ type: 6 });
  }

  // 点地块：空 → 选作物；有作物 → 进入植物状态界面（延迟响应）
  let pm = /^farm_plot:(\d+)$/.exec(cid);
  if (pm) {
    const slot = Number(pm[1]);
    if (!Number.isInteger(slot) || slot < 0 || slot >= FARM_SLOT_COUNT) return jsonResp(ephemeral('未知地块'));
    ctx.waitUntil(runFarmPlotClick(env, interaction, gid, userId, slot));
    return jsonResp({ type: 6 }); // DEFERRED_UPDATE_MESSAGE
  }

  // 播种：farm_plant:<slot>:<cropId>（延迟响应）
  let plm = /^farm_plant:(\d+):(\d+)$/.exec(cid);
  if (plm) {
    const slot = Number(plm[1]);
    const cropId = Number(plm[2]);
    if (!Number.isInteger(slot) || slot < 0 || slot >= FARM_SLOT_COUNT) return jsonResp(ephemeral('未知地块'));
    ctx.waitUntil(runFarmPlant(env, interaction, gid, userId, slot, cropId));
    return jsonResp({ type: 6 }); // DEFERRED_UPDATE_MESSAGE
  }

  // 点土地按钮：已认领显示农场；未认领只切换预览。先 ACK，再后台读取/构建。
  let m = /^farm_pick:([a-z_]+)$/.exec(cid);
  if (m) {
    const previewLand = getFarmLand(m[1]);
    if (!previewLand) return jsonResp(ephemeral('未知土地'));
    return deferComponentTask(env, interaction, ctx, 'farm/pick-land', async () => {
      const player = await getFarmPlayer(env.DB, gid, userId);
      if (player) {
        const land = getFarmLand(player.land) || FARM_LANDS[0];
        const v = await buildFarmView(env, gid, userId, land);
        return { content: '', embeds: v.embeds, components: v.components };
      }
      const v = buildFarmClaimView(env, previewLand.key);
      return { content: '', embeds: v.embeds, components: v.components };
    }, '农场土地预览加载失败，请稍后重试');
  }

  // 确定认领：写入玩家土地（只能认领一次）
  m = /^farm_claim:([a-z_]+)$/.exec(cid);
  if (m) {
    const land = getFarmLand(m[1]);
    if (!land) return jsonResp(ephemeral('未知土地'));
    return deferComponentTask(env, interaction, ctx, 'farm/claim-land', async () => {
      const existing = await getFarmPlayer(env.DB, gid, userId).catch(() => null);
      if (existing) {
        const curLand = getFarmLand(existing.land) || FARM_LANDS[0];
        const v = await buildFarmView(env, gid, userId, curLand);
        return { content: '', embeds: v.embeds, components: v.components };
      }
      const ok = await claimFarmLand(env.DB, gid, userId, land.key).catch(() => false);
      if (!ok) {
        const cur = await getFarmPlayer(env.DB, gid, userId).catch(() => null);
        if (cur) {
          const ld = getFarmLand(cur.land) || FARM_LANDS[0];
          const v = await buildFarmView(env, gid, userId, ld);
          return { content: '', embeds: v.embeds, components: v.components };
        }
        return { content: '认领失败，请稍后再试', embeds: [], components: [] };
      }
      const v = await buildFarmView(env, gid, userId, land);
      return { content: '', embeds: v.embeds, components: v.components };
    }, '认领土地失败，请稍后重试');
  }

  // 我再想想：收起认领界面
  if (cid.startsWith('farm_think:')) {
    return jsonResp({ type: 7, data: { content: '好的，想好了再输入 /我的农场 来认领土地。', embeds: [], components: [] } });
  }

  return jsonResp(ephemeral('未知操作'));
}
