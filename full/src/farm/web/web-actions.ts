/** FS农场网页 API · 网页动作分派。 */
import { FARM_OFFLINE_BLOCK_MESSAGE } from '../../farm-offline';
import { getFarmGameConfig } from '../../farm-config';
import { Env } from '../../types';
import { clearAllDamagedFarmPlots, compostAllEligibleFarmPlots, fertilizeAllFarmPlots, harvestAllFruitingFarmPlots, plantAllEmptyFarmPlots, waterAllFarmPlots, weedAllFarmPlots, type FarmBatchContext } from '../batch';
import { FarmCrop, listFarmCrops } from '../crops';
import { useFarmFertilizer } from '../fertilizer';
import { getFarmPlayer } from '../foundation';
import { placePotatoMine } from '../mines';
import { getFarmPlot } from '../plot-repository';
import { useFarmMutationHerbicide, useFarmMutationKoujiao } from '../prop-mutations';
import { FARM_STEAL_TICKET_UNITS_PER_TICKET } from '../steal-tickets';
import { DEFAULT_FARM_USER_PREFERENCES, FarmUserPreferenceKey, getFarmUserPreferences } from '../user-preferences';
import { compostFarmPlot, harvestFarmPlot, plantFarmCropWithSeed, uprootFarmPlot, waterFarmPlot, weedFarmPlot } from '../plots';
import { ensureFarmWeather } from '../weather';
import { buildWebFarmView } from './web-farm';
import { errResp, getDisplayNames, okResp, webCropKey } from './web-model';
import { consumeVisitNoticesSafe } from './web-notices';
import { getFarmLandTechEffects, isFarmSlotAllowed, type FarmLandTechEffects } from '../land-tech';
async function resolveCropId(env: Env, gid: string, webCropId: unknown): Promise<number | null> {
  const crops = await listFarmCrops(env.DB, gid).catch(() => [] as FarmCrop[]);
  const want = String(webCropId || '');
  for (const c of crops) if (webCropKey(c) === want) return Number(c.id);
  const n = Number(want);
  if (Number.isInteger(n) && crops.some((c) => Number(c.id) === n)) return n;
  return null;
}

/** 一键操作选格：仅接受当前玩家可用槽位（主土地0..11/15与花坛100..103）；服务端会重新校验资格并原子结算。 */
function selectedSlotsOf(b: Record<string, unknown>, landTech: FarmLandTechEffects): { ok: boolean; slots: number[] } {
  const raw = b.slots;
  if (!Array.isArray(raw) || raw.length === 0) return { ok: false, slots: [] };
  const set = new Set<number>();
  for (const v of raw) {
    const n = Number(v);
    if (!isFarmSlotAllowed(n, landTech)) return { ok: false, slots: [] };
    set.add(n);
  }
  const slots = Array.from(set).sort((a, b) => a - b);
  return { ok: slots.length > 0, slots };
}

/**
 * 一键操作选格开关：对应个人偏好开启时，必须提交明确的选中槽位；
 * 关闭时无需选格，返回 slots=undefined，由批量函数直接处理全部可生效地块。
 */
async function resolveBatchSlots(
  env: Env, gid: string, userId: string, b: Record<string, unknown>,
  preferenceKey: FarmUserPreferenceKey, requireMessage: string,
  landTech: FarmLandTechEffects,
): Promise<{ ok: true; slots?: number[] } | { ok: false; message: string }> {
  const preferences = await getFarmUserPreferences(env.DB, gid, userId).catch(() => ({ ...DEFAULT_FARM_USER_PREFERENCES }));
  if (!preferences[preferenceKey]) return { ok: true, slots: undefined };
  const selection = selectedSlotsOf(b, landTech);
  if (!selection.ok) return { ok: false, message: requireMessage };
  return { ok: true, slots: selection.slots };
}

export async function handleFarmAction(env: Env, gid: string, userId: string, b: Record<string, unknown>, sessionName = ''): Promise<Response> {
  const actionNow = Date.now();
  const player = await getFarmPlayer(env.DB, gid, userId).catch(() => null);
  if (!player?.land) return errResp('请先认领土地', 400);
  const landTech = await getFarmLandTechEffects(env.DB, gid, userId);
  const offlineActive = Number(player.offline_mode) === 1 && Number(player.offline_started_at) > 0;
  if (offlineActive) return errResp(FARM_OFFLINE_BLOCK_MESSAGE);
  let actorName = String(sessionName || '').trim();
  let actionWeatherInfo: any = undefined;
  let batchContext: FarmBatchContext | undefined;
  const getBatchContext = async (): Promise<FarmBatchContext> => {
    if (batchContext) return batchContext;
    const tuning = await getFarmGameConfig(env.DB, gid);
    const weatherInfo = await ensureFarmWeather(env, gid, actionNow, tuning).catch(() => undefined);
    batchContext = {
      owner: player,
      now: actionNow,
      tuning,
      ...(weatherInfo ? { weatherInfo } : {}),
      giantSettled: false,
    };
    return batchContext;
  };
  const finish = async (payload: Record<string, unknown>): Promise<Response> => {
    const freshPlayerPromise = getFarmPlayer(env.DB, gid, userId).catch(() => null);
    if (!actorName) {
      const names = await getDisplayNames(env, gid, [userId]).catch(() => new Map<string, string>());
      actorName = names.get(userId) || sessionName || `成员${userId.slice(-4)}`;
    }
    // 动作可能由共享规则触发 onFarmCropPlanted/onFarmGiantFormed 并更新 background_key，不能复用动作前的玩家快照。
    const freshPlayer = await freshPlayerPromise;
    const viewOpts: Parameters<typeof buildWebFarmView>[4] = { farmPlayer: freshPlayer };
    if (batchContext) {
      viewOpts.now = batchContext.now;
      if (batchContext.tuning) viewOpts.tuning = batchContext.tuning;
      if (batchContext.weatherInfo) viewOpts.weatherInfo = batchContext.weatherInfo;
      viewOpts.giantSettled = batchContext.giantSettled === true;
    } else if (actionWeatherInfo !== undefined) {
      viewOpts.weatherInfo = actionWeatherInfo;
    }
    const [farmView, notices] = await Promise.all([
      buildWebFarmView(env, gid, userId, actorName, viewOpts),
      consumeVisitNoticesSafe(env, gid, userId).catch(() => ''),
    ]);
    return okResp({ ...payload, farm: { ...farmView, notices } });
  };
  const action = String(b.action || '');
  // 金水壶 / 金手套：复用指令版批量照料（逐块按单株规则，持有不消耗）
  if (action === 'water_all' || action === 'weed_all') {
    const context = await getBatchContext();
    const r = action === 'water_all'
      ? await waterAllFarmPlots(env, gid, userId, context)
      : await weedAllFarmPlots(env, gid, userId, context);
    return r.ok ? await finish({ message: r.message }) : errResp(r.message);
  }
  if (action === 'clear_all') {
    const selection = await resolveBatchSlots(env, gid, userId, b, 'boxClearSelect', '请先点选要清理的地块：第一次点击亮起可清理地块，点亮绿格后再次点击一键清理确认', landTech);
    if (!selection.ok) return errResp(selection.message);
    const context = await getBatchContext();
    const r = await clearAllDamagedFarmPlots(env, gid, userId, selection.slots, context);
    return r.ok ? await finish({ message: r.message, cleared: r.cleared ?? 0, slots: r.slots ?? [] }) : errResp(r.message);
  }
  if (action === 'compost_all') {
    const selection = await resolveBatchSlots(env, gid, userId, b, 'boxCompostSelect', '请先点选要沤肥的地块：第一次点击亮起可沤肥地块，点亮绿格后再次点击一键沤肥确认', landTech);
    if (!selection.ok) return errResp(selection.message);
    const context = await getBatchContext();
    const r = await compostAllEligibleFarmPlots(env, gid, userId, selection.slots, context);
    return r.ok ? await finish({ message: r.message, composted: r.composted ?? 0 }) : errResp(r.message);
  }
  if (action === 'harvest_all') {
    const selection = await resolveBatchSlots(env, gid, userId, b, 'boxHarvestSelect', '请先点选要收割的地块：第一次点击亮起可收割地块，点亮绿格后再次点击一键收割确认', landTech);
    if (!selection.ok) return errResp(selection.message);
    const context = await getBatchContext();
    const r = await harvestAllFruitingFarmPlots(env, gid, userId, selection.slots, context);
    return r.ok ? await finish({ message: r.message, harvested: r.harvested ?? 0, ...(r.stealTicket ? { stealTicket: r.stealTicket } : {}) }) : errResp(r.message);
  }
  if (action === 'fertilize_all') {
    const itemId = Number(b.itemId);
    if (!Number.isInteger(itemId) || itemId <= 0) return errResp('肥料不存在');
    const selection = await resolveBatchSlots(env, gid, userId, b, 'boxFertilizeSelect', '请先点选要施肥的地块：第一次点击亮起可施肥地块，点亮绿格后再次点击一键施肥确认', landTech);
    if (!selection.ok) return errResp(selection.message);
    const context = await getBatchContext();
    const r = await fertilizeAllFarmPlots(env, gid, userId, itemId, selection.slots, context);
    return r.ok ? await finish({ message: r.message, applied: r.applied ?? 0 }) : errResp(r.message);
  }
  if (action === 'plant_all') {
    const cropId = await resolveCropId(env, gid, b.cropId);
    if (!cropId) return errResp('作物不存在');
    const selection = await resolveBatchSlots(env, gid, userId, b, 'boxPlantSelect', '请先点选要播种的地块：第一次点击亮起空地地块，点亮绿格后再次点击一键播种确认', landTech);
    if (!selection.ok) return errResp(selection.message);
    const context = await getBatchContext();
    const r = await plantAllEmptyFarmPlots(env, gid, userId, cropId, selection.slots, context);
    return r.ok ? await finish({ message: r.message, planted: r.planted ?? 0 }) : errResp(r.message);
  }
  const slot = Number(b.slot);
  if (!isFarmSlotAllowed(slot, landTech)) return errResp('未知地块');
  const now = Date.now();
  actionWeatherInfo = await ensureFarmWeather(env, gid, now).catch(() => null);
  // 各操作在内部只结算其需要的规则（采收/施肥会自行判定巨大化）；这里不再对每个动作重复全田扫描。
  if (action === 'place_mine') {
    const r = await placePotatoMine(env, gid, userId, slot);
    return r.ok ? await finish({ message: r.message }) : errResp(r.message);
  }
  if (action === 'plant') {
    const cropId = await resolveCropId(env, gid, b.cropId);
    if (!cropId) return errResp('作物不存在');
    const r = await plantFarmCropWithSeed(env, gid, userId, slot, cropId);
    if (!r.ok) return errResp(r.error || '播种失败');
    const crop = await env.DB.prepare('SELECT name FROM farm_crops WHERE id = ? AND guild_id = ?').bind(cropId, gid).first<{ name: string }>().catch(() => null);
    return await finish({ message: `播种成功：${crop?.name || '作物'}，已消耗 1 粒对应种子` });
  }
  if (action === 'clear') {
    const plot = await getFarmPlot(env.DB, gid, userId, slot).catch(() => null);
    if (!plot) return errResp('这块地没有作物');
    const blocked = Number(plot.weather_destroyed) === 1 || Number(plot.dry_withered) === 1 || !!String(plot.stolen_by || '').trim();
    if (!blocked) return errResp('当前地块不需要清理');
    await env.DB.prepare('DELETE FROM farm_plots WHERE id = ? AND guild_id = ? AND user_id = ? AND (weather_destroyed = 1 OR dry_withered = 1 OR stolen_by <> ?)').bind(plot.id, gid, userId, '').run();
    return await finish({ message: '已清理地块，可以重新播种；翻地沤肥加成保留' });
  }
  if (action === 'harvest') {
    const r = await harvestFarmPlot(env, gid, userId, slot);
    if (!r.ok) return errResp(r.error || '采收失败');
    const ticketNote = r.stealTicket ? ` 偷菜券：${r.stealTicket.tickets}/10（进度 ${r.stealTicket.harvestProgress}/${FARM_STEAL_TICKET_UNITS_PER_TICKET}）。` : '';
    if (r.ornamental) {
      const where = r.ornamental.kind === 'bouquet' ? '（已放入你的农场仓库）' : r.ornamental.kind === 'seeds' ? '（已放入你的种子背包）' : '（已放入你的农具背包）';
      return await finish({ message: `采收成功：${r.ornamental.name} ×${r.ornamental.amount}${where}${ticketNote}`, ornamental: r.ornamental, ...(r.stealTicket ? { stealTicket: r.stealTicket } : {}) });
    }
    const retainedSeedNote = r.seedRetained ? '；土地改造留存对应作物种子 ×1（已进入种子背包）' : '';
    const longTermNote = r.longTerm
      ? (r.longTerm.exhausted
        ? ` 长期作物第 ${r.longTerm.harvestsDone} 次收获后已结束生长，地块恢复为空地。`
        : ` 长期作物第 ${r.longTerm.harvestsDone} 次收获：已退回花期并重置花期浇水/除草/施肥资格，下次产量按 ${r.longTerm.nextYieldPct}%（剩余可收 ${r.longTerm.remaining} 次）。`)
      : '';
    const ticketField = r.stealTicket ? { stealTicket: r.stealTicket } : {};
    if (r.prop) {
      return await finish({
        message: `${r.giant ? '采收变异巨大化作物成功' : '采收变异作物成功'}：${r.crop?.name || '作物'} 已道具化，获得 道具「${r.prop.name}」×${r.prop.quantity}（已放入 /我的道具 道具背包）${ticketNote}`,
        prop: r.prop,
        ...ticketField,
      });
    }
    if (r.gigantamax) {
      const statue = r.gigantamaxStatue ? `；额外获得「${r.gigantamaxStatue.name}」×1（已放入极巨化雕像仓库，当前持有×${r.gigantamaxStatue.quantity}）` : '';
      return await finish({ message: `采收极巨化作物成功：${r.crop?.name || '作物'} ×${r.amount}，已放入仓库${statue}${ticketNote}${retainedSeedNote}`, gigantamax: true, gigantamaxStatue: r.gigantamaxStatue || null, ...ticketField });
    }
    if (r.gold) {
      const statue = r.goldStatue ? `；额外获得「${r.goldStatue.name}」×1（已放入雕像仓库，当前持有×${r.goldStatue.quantity}）` : '';
      return await finish({ message: `采收金巨大化作物成功：${r.crop?.name || '作物'} ×${r.amount}，已放入仓库${statue}${ticketNote}${retainedSeedNote}`, gold: true, goldStatue: r.goldStatue || null, ...ticketField });
    }
    return await finish({ message: `采收成功：${r.crop?.name || '作物'} ×${r.amount}，已放入仓库${r.giant ? '（巨大化作物）' : ''}${longTermNote}${ticketNote}${retainedSeedNote}`, ...ticketField });
  }
  if (action === 'mutation_herbicide') {
    const r = await useFarmMutationHerbicide(env, gid, userId, slot);
    return r.ok
      ? await finish({ message: r.message, mutation: { propId: r.propId, propName: r.propName, quantity: r.quantity } })
      : errResp(r.message);
  }
  if (action === 'mutation_koujiao') {
    const r = await useFarmMutationKoujiao(env, gid, userId, slot);
    return r.ok
      ? await finish({ message: r.message, mutation: { propId: r.propId, propName: r.propName, quantity: r.quantity } })
      : errResp(r.message);
  }
  if (action === 'water') {
    const r = await waterFarmPlot(env, gid, userId, slot);
    return r.ok ? await finish({ message: r.message }) : errResp(r.message);
  }
  if (action === 'weed') {
    const r = await weedFarmPlot(env, gid, userId, slot);
    return r.ok ? await finish({ message: r.message }) : errResp(r.message);
  }
  if (action === 'compost') {
    const tierRaw = String(b.tier ?? '').trim().toLowerCase();
    if (tierRaw && tierRaw !== 'normal' && tierRaw !== 'gold') return errResp('未知沤肥档位');
    // 新网页两个按钮始终显式传 normal/gold；只有旧缓存页面不传 tier。
    // 旧页面原本就是按最高可用锄头自动选档（金锄头/钻石锄头为金档），缺省必须沿用旧行为，不能把用户点的金锄头降成普通档。
    const requestedTier = tierRaw === 'normal' || tierRaw === 'gold' ? tierRaw : undefined;
    const r = await compostFarmPlot(env, gid, userId, slot, requestedTier);
    return r.ok ? await finish({ message: r.message }) : errResp(r.message);
  }
  if (action === 'uproot') {
    const r = await uprootFarmPlot(env, gid, userId, slot);
    return r.ok ? await finish({ message: r.message }) : errResp(r.message);
  }
  if (action === 'fertilize') {
    const itemId = Number(b.itemId);
    if (!Number.isFinite(itemId)) return errResp('未知肥料');
    const r = await useFarmFertilizer(env, gid, userId, slot, itemId);
    return r.ok ? await finish({ message: r.message }) : errResp(r.message);
  }
  return errResp('未知操作');
}
