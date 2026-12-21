/** FS农场网页 · bootstrap/农场/拜访快照同步与恢复。 */
import { syncDisplayFromBootstrap } from './display.js';
import { toast } from './feedback.js';
import { api } from './http.js';
import { renderFarm } from './render-farm.js';
import { renderPlayerSelect, renderSettings, renderTop } from './render-shell.js';
import { renderShop } from './render-shop.js';
import { renderVisit } from './render-visit.js';
import { activeVisitKey, normalizePreferences, state } from './state.js';
import { applyCurrentBackground, applyCurrentTheme } from './theme.js';
export function applyFarmData(data) {
  if (!data) return;
  state.farm = data;
  if (Object.prototype.hasOwnProperty.call(data, 'notices')) state.notices = data.notices || '';
  if (state.selectedSlot != null) {
    const p = (data.plots || []).find((x) => Number(x?.slot) === Number(state.selectedSlot));
    if (p && p.isGiant) state.selectedSlot = p.giantRep; // keep giant representative slot
    else if (String(p?.area || '') === 'flowerbed') state.selectedSlot = Number(p.slot);
  }
  renderTop();
  renderPlayerSelect();
  applyCurrentTheme();
  applyCurrentBackground();
  if (state.view === 'farm') renderFarm();
}

let farmSequence = 0;
let bootstrapSequence = 0;
let farmInFlight = null;
let bootstrapInFlight = null;

export async function loadFarm({ silent = false, coalesce = false } = {}) {
  if (coalesce && farmInFlight) return farmInFlight;
  const sequence = ++farmSequence;
  const request = (async () => {
    const data = await api(`/FSfarm/api/farm?userId=${encodeURIComponent(state.userId)}`);
    // 旧响应只丢弃，不覆盖较新的地块/余额快照。
    if (sequence !== farmSequence) return data;
    applyFarmData(data);
    if (data.dailyGrant && !silent) toast(data.dailyGrant);
    return data;
  })();
  if (coalesce) farmInFlight = request;
  try { return await request; } finally { if (farmInFlight === request) farmInFlight = null; }
}

export function refreshBootstrapAndFarm() {
  if (bootstrapInFlight) return bootstrapInFlight;
  const sequence = ++bootstrapSequence;
  const request = (async () => {
    const bootstrap = await api(`/FSfarm/api/bootstrap?userId=${encodeURIComponent(state.userId)}`);
    if (sequence !== bootstrapSequence) return;
    state.bootstrap = bootstrap;
    syncDisplayFromBootstrap(bootstrap);
    state.userId = bootstrap.currentUserId || state.userId;
    state.preferences = normalizePreferences(bootstrap.preferences);
    renderPlayerSelect();
    await loadFarm({ coalesce: true });
    if (state.view === 'shop') renderShop();
    if (state.view === 'settings') renderSettings();
    if (state.view === 'visit') renderVisit();
  })();
  bootstrapInFlight = request;
  return request.finally(() => { if (bootstrapInFlight === request) bootstrapInFlight = null; });
}

let visitSequence = 0;
export async function loadVisit(visitId, { preserveSelection = false } = {}) {
  const sequence = ++visitSequence;
  const data = await api(`/FSfarm/api/visit?visitId=${encodeURIComponent(visitId)}&visitorId=${encodeURIComponent(state.userId)}`);
  if (sequence !== visitSequence) return;
  const previousSlot = state.visitSelectedSlot;
  state.visit = data;
  state.visitSelectedSlot = preserveSelection && previousSlot != null ? previousSlot : null;
  state.visitTargetId = data?.visit?.ownerId || state.visitTargetId;
  localStorage.setItem(activeVisitKey(), String(visitId));
  applyCurrentTheme();
  applyCurrentBackground();
}

export async function refreshActiveVisitKeepState() {
  const visitId = state.visit?.visit?.id;
  if (!visitId) return;
  const selected = state.visitSelectedSlot;
  const sequence = ++visitSequence;
  try {
    const data = await api(`/FSfarm/api/visit?visitId=${encodeURIComponent(visitId)}&visitorId=${encodeURIComponent(state.userId)}`);
    if (sequence !== visitSequence) return;
    state.visit = data;
    state.visitSelectedSlot = selected;
    state.visitTargetId = data?.visit?.ownerId || state.visitTargetId;
  } catch { /* 购物已成功，活动拜访刷新失败不反向报错；下次打开时重新加载 */ }
}

export async function restoreVisit() {
  state.visit = null;
  state.visitSelectedSlot = null;
  const saved = localStorage.getItem(activeVisitKey());
  if (!saved) return;
  try { await loadVisit(Number(saved)); } catch { localStorage.removeItem(activeVisitKey()); }
}
