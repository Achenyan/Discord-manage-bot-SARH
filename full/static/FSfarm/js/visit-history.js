/** FS农场网页 · 拜访历史弹窗：最近 30 天历史留言 + 29 分钟合并的历史偷菜者 + 有限复仇券一键复仇。 */
import { t } from './display.js';
import { askConfirm, toast } from './feedback.js';
import { api } from './http.js';
import { renderAll, setBusy } from './render-shell.js';
import { activeVisitKey, state } from './state.js';
import { loadVisit } from './sync.js';
import { $, esc } from './ui-base.js';

let historyData = null;
let loading = false;
let loadingMore = false;
let revenging = false;
const pendingRevengeRequestIds = new Map();

function pad2(n) { return String(n).padStart(2, '0'); }
function fmtTime(ms) {
  const v = Number(ms) || 0;
  if (!v) return '';
  const d = new Date(v);
  return `${d.getMonth() + 1}月${d.getDate()}日 ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
function fmtRange(startAt, endAt) {
  if (!startAt || startAt === endAt) return fmtTime(endAt);
  return `${fmtTime(startAt)} 至 ${fmtTime(endAt)}`;
}

function normalizeNextCursor(data) {
  const raw = data?.nextCursor ?? data?.next_cursor ?? '';
  return typeof raw === 'string' ? raw.trim() : '';
}

function mergeHistoryPage(base, data) {
  const messages = Array.isArray(base?.messages) ? base.messages.slice() : [];
  const steals = Array.isArray(base?.steals) ? base.steals.slice() : [];
  const messageKeys = new Set(messages.map((m) => `${m.visitId}:${m.at}`));
  for (const m of Array.isArray(data?.messages) ? data.messages : []) {
    const key = `${m.visitId}:${m.at}`;
    if (messageKeys.has(key)) continue;
    messageKeys.add(key);
    messages.push(m);
  }
  const stealIndexes = new Map(steals.map((s, index) => [`${s.visitorId}:${s.startAt}:${s.endAt}`, index]));
  for (const s of Array.isArray(data?.steals) ? data.steals : []) {
    const key = `${s.visitorId}:${s.startAt}:${s.endAt}`;
    if (stealIndexes.has(key)) {
      steals[stealIndexes.get(key)] = s;
      continue;
    }
    stealIndexes.set(key, steals.length);
    steals.push(s);
  }
  const nextCursor = normalizeNextCursor(data);
  return {
    from: Number.isFinite(Number(data?.from)) ? Number(data.from) : Number(base?.from) || 0,
    to: Number.isFinite(Number(data?.to)) ? Number(data.to) : Number(base?.to) || 0,
    messages,
    steals,
    nextCursor,
    hasMore: data?.hasMore === true || !!nextCursor,
  };
}

function revengeButtonState(rec) {
  const credits = Math.max(0, Math.trunc(Number(rec?.availableRevengeCredits) || 0));
  const offline = rec?.targetOffline === true;
  const unavailableReason = offline
    ? t('visit.history.revengeTargetOffline') || '对方离线中，暂时无法复仇'
    : credits <= 0
      ? t('visit.history.revengeNoCredits') || '暂无有效复仇券'
      : '';
  return {
    credits,
    offline,
    disabled: state.busy || revenging || offline || credits <= 0,
    reasonText: unavailableReason,
  };
}

function renderHistoryBody() {
  const box = $('#visitHistoryBody');
  if (!box) return;
  if (!historyData) {
    box.innerHTML = `<p class="visit-history-empty">${esc(t('visit.history.loadError') || '拜访历史加载失败，请稍后重试')}</p>`;
    return;
  }
  const messages = Array.isArray(historyData.messages) ? historyData.messages : [];
  const steals = Array.isArray(historyData.steals) ? historyData.steals : [];
  const msgHtml = messages.length
    ? messages.map((m) => `<li class="visit-history-item">
        <div class="visit-history-meta"><strong class="visit-history-name">${esc(m.visitorName || '成员')}</strong><span class="visit-history-time">${esc(fmtTime(m.at))}</span></div>
        <p class="visit-history-text">${esc(m.text || '')}</p>
      </li>`).join('')
    : `<li class="visit-history-empty">${esc(t('visit.history.messagesEmpty') || '最近 30 天没有收到留言')}</li>`;
  const stealHtml = steals.length
    ? steals.map((s, idx) => {
      const items = Array.isArray(s.items) ? s.items : [];
      const detail = items.map((it) => `${esc(it.crop || '作物')} ×${esc(it.taken || 0)}${it.slot >= 0 ? `（${esc(Number(it.slot) + 1)}号地）` : ''}${it.giant ? `（${esc(t('visit.history.giantTag') || '巨大化')}）` : ''}`).join('、');
      const summary = t('visit.history.stealSummary', { count: s.count || items.length, taken: s.totalTaken || 0 });
      const btnState = revengeButtonState(s);
      const creditText = t('visit.history.revengeCredits', { n: btnState.credits }) || `有效复仇券：${btnState.credits} 张`;
      const btnText = revenging ? (t('visit.history.revenging') || '发起复仇…') : (t('visit.history.revenge') || '复仇');
      return `<li class="visit-history-item visit-history-steal">
        <div class="visit-history-meta">
          <strong class="visit-history-name">${esc(s.visitorName || '成员')}</strong>
          <span class="visit-history-time">${esc(fmtRange(s.startAt, s.endAt))}</span>
        </div>
        <p class="visit-history-text">${esc(summary)}</p>
        <p class="visit-history-detail">${detail}</p>
        <div class="visit-history-actions">
          <span class="visit-history-credit${btnState.credits > 0 && !btnState.offline ? '' : ' is-unavailable'}">${esc(creditText)}${btnState.reasonText ? ` · ${esc(btnState.reasonText)}` : ''}</span>
          <button type="button" class="btn btn-sm visit-revenge-btn" data-visit-revenge="${idx}"${btnState.disabled ? ' disabled' : ''} title="${esc(btnState.reasonText)}">${esc(btnText)}</button>
        </div>
      </li>`;
    }).join('')
    : `<li class="visit-history-empty">${esc(t('visit.history.stealsEmpty') || '最近 30 天没有被偷记录')}</li>`;
  const moreHtml = historyData.hasMore && historyData.nextCursor
    ? `<div class="visit-history-more"><button type="button" class="btn btn-ghost btn-sm" data-visit-history-more${loadingMore ? ' disabled' : ''}>${esc(loadingMore ? (t('visit.history.loadingMore') || '加载中…') : (t('visit.history.loadMore') || '加载更多'))}</button></div>`
    : '';
  box.innerHTML = `
    <section class="visit-history-section">
      <h4>${esc(t('visit.history.messagesTitle') || '历史留言')}</h4>
      <ul class="visit-history-list">${msgHtml}</ul>
    </section>
    <section class="visit-history-section">
      <h4>${esc(t('visit.history.stealsTitle') || '历史偷菜者')}</h4>
      <p class="visit-history-note">${esc(t('visit.history.groupNote') || '同一人 29 分钟内的多次偷菜合并为一条；仅展示最近 30 天的记录。')}</p>
      <ul class="visit-history-list">${stealHtml}</ul>
    </section>
    ${moreHtml}`;
}

async function loadHistoryPage(cursor, reset = false) {
  const modal = $('#visitHistoryModal');
  if (!modal || loading || loadingMore) return;
  if (reset) {
    loading = true;
    historyData = null;
    $('#visitHistoryBody').innerHTML = '<p class="visit-history-empty">加载中…</p>';
  } else {
    loadingMore = true;
    renderHistoryBody();
  }
  try {
    const suffix = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    const data = await api('/FSfarm/api/visit/history' + suffix);
    historyData = mergeHistoryPage(reset ? null : historyData, data);
  } catch (e) {
    if (reset) historyData = null;
    toast(e.message || t('visit.history.loadError') || '拜访历史加载失败，请稍后重试', true);
  } finally {
    loading = false;
    loadingMore = false;
    renderHistoryBody();
  }
}

export function closeVisitHistory() {
  const modal = $('#visitHistoryModal');
  if (modal) modal.hidden = true;
}

export async function openVisitHistory() {
  const modal = $('#visitHistoryModal');
  if (!modal || loading) return;
  const title = $('#visitHistoryTitle');
  if (title) title.textContent = t('visit.history.title') || '拜访历史（最近 30 天）';
  const closeBtn = $('#visitHistoryClose');
  if (closeBtn) closeBtn.textContent = t('visit.history.close') || '关闭';
  modal.hidden = false;
  await loadHistoryPage('', true);
}

function safeSessionGet(key) {
  try { return sessionStorage.getItem(key) || ''; } catch { return ''; }
}
function safeSessionSet(key, value) {
  try { sessionStorage.setItem(key, value); } catch { /* 隐私模式不可用会话存储时仍保持当前页面内稳定 */ }
}
function safeSessionRemove(key) {
  try { sessionStorage.removeItem(key); } catch { /* ignore */ }
}
function revengeStorageKey(rec) {
  return `fsfarm_revenge_request:${state.userId}:${rec.visitorId}:${rec.startAt}:${rec.endAt}`;
}
function newRequestId() {
  try {
    if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') return `web-revenge:${globalThis.crypto.randomUUID()}`;
  } catch { /* fall through */ }
  return `web-revenge:r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
/** 同一条历史偷菜分组的同一次复仇操作：网络失败/刷新后再次点击复用 requestId；成功后清除。 */
function stableRevengeRequestId(rec) {
  const key = revengeStorageKey(rec);
  let id = safeSessionGet(key) || pendingRevengeRequestIds.get(key) || '';
  if (!id || !/^[\w:-]{1,128}$/.test(id)) {
    id = newRequestId();
    safeSessionSet(key, id);
  }
  pendingRevengeRequestIds.set(key, id);
  return id;
}
function clearRevengeRequestId(rec) {
  const key = revengeStorageKey(rec);
  pendingRevengeRequestIds.delete(key);
  safeSessionRemove(key);
}

async function revengeFromHistory(idx) {
  if (state.busy || revenging) return;
  const rec = Array.isArray(historyData?.steals) ? historyData.steals[idx] : null;
  if (!rec) return;
  const btnState = revengeButtonState(rec);
  if (btnState.offline || btnState.credits <= 0) {
    toast(btnState.reasonText, true);
    return;
  }
  const name = rec.visitorName || '该玩家';
  setBusy(true);
  let ok = false;
  try {
    ok = await askConfirm(
      t('visit.history.revengeConfirmTitle') || '确认复仇',
      t('visit.history.revengeConfirmText', { name }) || `将对 ${name} 发起复仇拜访：0 次照料额度、3 次偷菜额度、无冷却。确定吗？`,
      t('visit.history.confirm') || '复仇',
    );
  } finally {
    setBusy(false);
  }
  if (!ok) return;
  let refreshAfterError = false;
  revenging = true;
  setBusy(true);
  renderHistoryBody();
  try {
    const requestId = stableRevengeRequestId(rec);
    const res = await api('/FSfarm/api/visit/history/revenge', {
      method: 'POST',
      body: { visitorId: rec.visitorId, startAt: rec.startAt, endAt: rec.endAt, requestId },
    });
    localStorage.setItem(activeVisitKey(), String(res.visitId));
    closeVisitHistory();
    state.batchSelect = null;
    state.view = 'visit';
    state.visitSelectedSlot = null;
    await loadVisit(res.visitId);
    clearRevengeRequestId(rec);
    toast(res.message || '已发起复仇拜访');
    renderAll();
  } catch (e) {
    const status = Number(e.status);
    // 明确的业务拒绝说明本次操作已失败；网络异常/5xx 则保留 requestId，重试同一操作继续复用。
    if (Number.isFinite(status) && status >= 400 && status < 500) {
      clearRevengeRequestId(rec);
      refreshAfterError = true;
    }
    toast(e.message || t('visit.history.loadError') || '复仇拜访发起失败', true);
  } finally {
    revenging = false;
    setBusy(false);
    const modal = $('#visitHistoryModal');
    if (refreshAfterError && modal && !modal.hidden) await loadHistoryPage('', true);
    else renderHistoryBody();
  }
}

export function bindVisitHistory() {
  $('#visitHistoryBtn')?.addEventListener('click', openVisitHistory);
  $('#visitHistoryClose')?.addEventListener('click', closeVisitHistory);
  $('#visitHistoryModal')?.addEventListener('click', (e) => {
    if (e.target.id === 'visitHistoryModal') { closeVisitHistory(); return; }
    const more = e.target.closest('button[data-visit-history-more]');
    if (more) {
      if (!historyData?.nextCursor) return;
      loadHistoryPage(historyData.nextCursor, false);
      return;
    }
    const btn = e.target.closest('button[data-visit-revenge]');
    if (btn) revengeFromHistory(Number(btn.dataset.visitRevenge));
  });
  document.addEventListener('keydown', (e) => {
    const modal = $('#visitHistoryModal');
    if (e.key === 'Escape' && modal && !modal.hidden) closeVisitHistory();
  });
}
