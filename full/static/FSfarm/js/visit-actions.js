/** FS农场网页 · 拜访创建、留言与互动动作。 */
import { $ } from './ui-base.js';
import { t } from './display.js';
import { openModal, toast } from './feedback.js';
import { api } from './http.js';
import { renderAll, renderTop, setBusy } from './render-shell.js';
import { renderVisit } from './render-visit.js';
import { activeVisitKey, getDisplay, state } from './state.js';
import { loadFarm, loadVisit, refreshBootstrapAndFarm } from './sync.js';
export async function startVisit() {
  if (state.busy) return;
  const ownerId = $('#visitTarget').value;
  if (!ownerId) { toast(t('visit.noTarget'), true); return; }
  const useSuperSteal = !!$('#visitUseSuperSteal')?.checked;
  const useStealTicket = !useSuperSteal && !!$('#visitUseTicket')?.checked;
  setBusy(true);
  try {
    const res = await api('/FSfarm/api/visit/start', { method: 'POST', body: { visitorId: state.userId, ownerId, ...(useSuperSteal ? { useSuperSteal: true } : useStealTicket ? { useStealTicket: true } : {}) } });
    if (state.bootstrap && res.stealTickets) state.bootstrap.stealTickets = res.stealTickets;
    localStorage.setItem(activeVisitKey(), String(res.visitId));
    await loadVisit(res.visitId);
    toast(res.message);
    renderVisit();
  } catch (e) { toast(e.message, true); }
  finally { setBusy(false); }
}

export function finishLeaveVisit() {
  state.visit = null;
  state.visitSelectedSlot = null;
  localStorage.removeItem(activeVisitKey());
  renderVisit();
}

export async function leaveVisit() {
  if (state.busy) return;
  const visit = state.visit?.visit;
  if (!visit || visit.canLeaveMessage !== true || visit.message) {
    finishLeaveVisit();
    return;
  }
  const maxChars = Number(getDisplay('visit.message.maxChars', 0)) || 0;
  setBusy(true);
  try {
    const raw = await openModal({
      title: t('visit.message.title'),
      text: '',
      input: true,
      placeholder: t('visit.message.placeholder'),
      confirmText: t('visit.message.confirm'),
      cancelText: t('visit.message.decline'),
      titleClass: 'modal-title-large',
      maxChars,
    });
    if (raw === null || raw === undefined) {
      finishLeaveVisit();
      return;
    }
    const message = String(raw).trim();
    if (!message) {
      finishLeaveVisit();
      return;
    }
    if (maxChars > 0 && Array.from(message).length > maxChars) {
      toast(t('visit.message.tooLong', { max: maxChars }), true);
      return;
    }
    const res = await api('/FSfarm/api/visit/message', {
      method: 'POST',
      body: { visitId: visit.id, message: String(raw) },
    });
    if (res.saved === false) {
      finishLeaveVisit();
      return;
    }
    visit.message = res.text || message;
    visit.canLeaveMessage = false;
    if (res.message) toast(res.message);
    finishLeaveVisit();
  } catch (e) { toast(e.message, true); }
  finally { setBusy(false); }
}

export async function visitRequest(slot, action, payload = {}) {
  if (state.busy || !state.visit) return;
  setBusy(true);
  try {
    const res = await api('/FSfarm/api/visit/action', {
      method: 'POST',
      body: { visitId: state.visit.visit.id, visitorId: state.userId, slot, action, ...payload },
    });
    if (res.stealTickets && state.bootstrap) state.bootstrap.stealTickets = res.stealTickets;
    if (res.mineTriggered === true) {
      const clickedSlot = Number(slot);
      const hostPlots = state.visit?.host?.plots || [];
      const clickedPlot = hostPlots.find((p) => Number(p.slot) === clickedSlot);
      const clickedRep = clickedPlot?.giantRep;
      const repSlot = clickedRep != null && Number.isFinite(Number(clickedRep)) ? Number(clickedRep) : clickedSlot;
      for (const p of hostPlots) {
        if (p && p.isGiant && Number(p.giantRep) === repSlot) p.mineExploded = true;
      }
      renderVisit();
      await openModal({
        title: t('visit.mineTitle'),
        text: t('visit.mineFee', { fee: Math.max(0, Number(res.mineFee) || 0) }),
        confirmText: t('visit.mineReturn'),
        hideCancel: true,
        titleClass: 'modal-title-large',
      });
      finishLeaveVisit();
      state.view = 'farm';
      await refreshBootstrapAndFarm().catch((e) => { toast(e.message, true); });
      renderAll();
      return;
    }
    state.visit = { visit: res.visit, host: res.host, visitor: res.visitor };
    state.visitSelectedSlot = slot;
    await loadFarm().catch(() => {});
    toast(res.message);
    renderTop();
    renderVisit();
  } catch (e) { toast(e.message, true); }
  finally { setBusy(false); }
}
