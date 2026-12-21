/** FS农场网页 · 认领、照料、种植、展品、离线与换地动作。 */
import { cropName, t } from './display.js';
import { openModal, toast } from './feedback.js';
import { api } from './http.js';
import { renderAll, renderPlayerSelect, setBusy } from './render-shell.js';
import { state } from './state.js';
import { applyFarmData, loadFarm, refreshBootstrapAndFarm } from './sync.js';
export async function confirmReland() {
  if (state.busy) return;
  const reland = state.bootstrap?.reland || {};
  const used = Math.max(0, Number(reland.used) || 0);
  const maxTimes = Math.max(0, Number(reland.maxTimes) || 0);
  const canChange = reland.canChange !== undefined ? !!reland.canChange : used < maxTimes;
  if (!canChange) return;
  const targetKey = state.relandPreviewKey || '';
  if (!targetKey) return;
  setBusy(true);
  state.relandMessage = '';
  try {
    const res = await api('/FSfarm/api/land/change', { method: 'POST', body: { landKey: targetKey } });
    state.relandPreviewKey = res.landKey || targetKey;
    state.relandMessage = res.message || t('reland.successFallback');
    toast(res.message || t('reland.successFallback'));
    await refreshBootstrapAndFarm();
    state.view = 'reland';
    renderAll();
  } catch (e) {
    state.relandMessage = '';
    toast(e.message, true);
    await refreshBootstrapAndFarm().catch(() => {});
    state.view = 'reland';
    renderAll();
  } finally {
  setBusy(false);
  }
}

export async function claimLand(landKey) {
  if (state.busy) return;
    setBusy(true);
  try {
    const res = await api('/FSfarm/api/player/claim', { method: 'POST', body: { userId: state.userId, landKey } });
    toast(res.message);
    await refreshBootstrapAndFarm();
  } catch (e) { toast(e.message, true); }
  finally { setBusy(false); }
}

export async function runFarmAction(slot, action, payload = {}) {
  if (state.busy) return;
  setBusy(true);
  try {
    const res = await api('/FSfarm/api/farm/action', { method: 'POST', body: { userId: state.userId, slot, action, ...payload } });
    toast(res.message);
    if (res.stealTicket && state.bootstrap) state.bootstrap.stealTickets = { ...(state.bootstrap.stealTickets || {}), tickets: res.stealTicket.tickets, harvestProgress: res.stealTicket.harvestProgress };
    if (res.farm) applyFarmData(res.farm);
    else await loadFarm();
  } catch (e) { toast(e.message, true); await loadFarm().catch(() => {}); }
  finally { setBusy(false); }
}

/** 我的背包详情页“食用”按钮：扣 1 个食物，覆盖为新的食物效果并刷新农场/背包。 */
export async function eatInventoryFood(itemId, qualityKey = 'normal') {
  if (state.busy) return;
  setBusy(true);
  try {
    const res = await api('/FSfarm/api/food/eat', { method: 'POST', body: { itemId: Number(itemId), quality: String(qualityKey || 'normal') } });
    toast(res.message);
    if (res.farm) applyFarmData(res.farm);
    else await loadFarm();
  } catch (e) {
    toast(e.message, true);
    await loadFarm().catch(() => {});
  } finally {
    setBusy(false);
  }
}

export async function runCareAction(action, payload = {}) {
  if (state.busy) return;
  setBusy(true);
  try {
    const res = await api('/FSfarm/api/farm/action', { method: 'POST', body: { action, ...payload } });
    toast(res.message);
    if (res.stealTicket && state.bootstrap) state.bootstrap.stealTickets = { ...(state.bootstrap.stealTickets || {}), tickets: res.stealTicket.tickets, harvestProgress: res.stealTicket.harvestProgress };
    if (res.farm) applyFarmData(res.farm);
    else await loadFarm();
  } catch (e) { toast(e.message, true); await loadFarm().catch(() => {}); }
  finally { setBusy(false); }
}

/**
 * 选择一键施肥的肥料或一键播种的种子，只返回选择结果，不直接提交。
 * 调用方拿到 { action, payload } 后进入选格模式，由选格二次确认再提交。
 */
export async function chooseCareOption(kind) {
  if (state.busy) return null;
  const player = state.farm?.player;
  if (!player?.land || player.offlineMode) return null;
  let choices = [];
  let titleKey = '';
  let hintKey = '';
  let noKey = '';
  if (kind === 'fertilizer') {
    choices = Object.entries(player.tools || {}).filter(([, n]) => Number(n) > 0).map(([id, qty]) => {
      const item = state.bootstrap?.shopItems?.find((i) => String(i.id) === String(id));
      return item && item.toolKind === 'FERTILIZER' ? { value: String(id), label: t('farm.careOption', { name: item.name, qty }) } : null;
    }).filter(Boolean);
    titleKey = 'farm.careFertilizerChoiceTitle';
    hintKey = state.preferences?.boxFertilizeSelect === false ? 'farm.careFertilizerChoiceHintDirect' : 'farm.careFertilizerChoiceHint';
    noKey = 'farm.careNoFertilizer';
  } else {
    choices = Object.entries(player.seeds || {}).filter(([, n]) => Number(n) > 0).map(([cropId, qty]) => ({
      value: String(cropId),
      label: t('farm.careOption', { name: state.bootstrap?.crops?.find((c) => c.id === cropId)?.name || cropName(cropId), qty }),
    }));
    titleKey = 'farm.careSeedChoiceTitle';
    hintKey = state.preferences?.boxPlantSelect === false ? 'farm.careSeedChoiceHintDirect' : 'farm.careSeedChoiceHint';
    noKey = 'farm.careNoSeed';
  }
  if (!choices.length) {
    toast(t(noKey), true);
    return null;
  }
  setBusy(true);
  let value = null;
  try {
    const raw = await openModal({
      title: t(titleKey),
      text: t(hintKey),
      choices,
      confirmText: t('common.confirm'),
      cancelText: t('common.cancel'),
    });
    if (raw !== null && raw !== undefined) value = String(raw);
  } finally {
    setBusy(false);
  }
  if (value === null) return null;
  return kind === 'fertilizer'
    ? { action: 'fertilize_all', payload: { itemId: Number(value) } }
    : { action: 'plant_all', payload: { cropId: value } };
}

export async function exhibitRequest(key) {
  if (state.busy) return;
  setBusy(true);
  try {
    const res = await api('/FSfarm/api/exhibit', { method: 'POST', body: { key } });
    if (res.farm) {
      state.farm = res.farm;
      state.notices = res.farm.notices || state.notices;
    } else {
      await loadFarm();
    }
    toast(res.message);
    renderAll();
  } catch (e) { toast(e.message, true); }
  finally { setBusy(false); }
}

export async function toggleOfflineMode() {
  if (state.busy || !state.bootstrap || !state.farm?.player?.land) return;
  setBusy(true);
  renderPlayerSelect();
  try {
    const res = await api('/FSfarm/api/offline/toggle', { method: 'POST', body: {} });
    const active = !!res.active;
    if (state.farm?.player) {
      state.farm.player.offlineMode = active;
      state.farm.player.offlineStartedAt = active ? Number(res.offlineStartedAt) || Date.now() : null;
    }
    await loadFarm({ silent: true }).catch(() => {});
    renderAll();
    if (active) {
      toast(res.message);
    } else if (res.showPopup === true) {
      await openModal({ title: t('farm.offline.closeTitle'), text: res.message || '', confirmText: t('common.confirm'), cancelText: t('common.close') });
    }
  } catch (e) { toast(e.message, true); }
  finally {
    setBusy(false);
    renderPlayerSelect();
  }
}
