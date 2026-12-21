/** FS农场网页 · 页面初始化、登录门与启动流程。 */
import { $ } from './ui-base.js';
import { bindUI } from './bind-ui.js';
import { applyStaticDisplay, syncDisplayFromBootstrap, t } from './display.js';
import { toast } from './feedback.js';
import { api } from './http.js';
import { renderAll, renderPlayerSelect } from './render-shell.js';
import { normalizePreferences, state } from './state.js';
import { loadFarm, restoreVisit } from './sync.js';
import { applyCurrentBackground, applyLandTheme } from './theme.js';
export async function initData() {
  state.bootstrap = await api('/FSfarm/api/bootstrap');
  syncDisplayFromBootstrap(state.bootstrap);
  state.userId = state.bootstrap.currentUserId || '';
  state.preferences = normalizePreferences(state.bootstrap.preferences);
  renderPlayerSelect();
  await loadFarm();
  await restoreVisit();
  renderAll();
}

export function showLoginGate() {
  state.bootstrap = null;
  state.userId = '';
  state.farm = null;
  state.visit = null;
  state.techTree = null;
  state.techTreeEditMode = false;
  state.techTreeSelectedNodeId = '';
  state.techTreeEditor = null;
  state.workshop = null;
  state.workshopLoading = false;
  state.workshopError = '';
  state.workshopInputs = {};
  state.inventoryModalOpen = false;
  state.inventorySelectedKey = '';
  state.market = null;
  state.marketLoading = false;
  state.marketSubmitting = false;
  state.marketSloganOpen = false;
  state.marketSloganDraft = '';
  state.marketSloganSaving = false;
  const inventoryModal = $('#inventoryModal');
  if (inventoryModal) inventoryModal.hidden = true;
  state.preferences = normalizePreferences(null);
  applyLandTheme('');
  applyCurrentBackground();
  const gate = $('#loginGate');
  if (gate) gate.hidden = false;
  const tabs = $('#mainTabs');
  if (tabs) tabs.hidden = true;
  for (const name of ['farm', 'shop', 'visit', 'techtree', 'workshop', 'market', 'reland', 'settings']) {
    const section = $(`#view-${name}`);
    if (section) section.hidden = true;
  }
  const top = $('#topStats');
  if (top) top.innerHTML = '';
  const nameEl = $('#accountName');
  if (nameEl) nameEl.textContent = '';
  const login = $('#discordLoginBtn');
  if (login) login.hidden = !!state.testMode || !!state.bootstrap;
  const gateLogin = $('#gateDiscordLoginBtn');
  if (gateLogin) gateLogin.hidden = !!state.testMode && !state.uiFailed;
  const testForm = $('#testLoginForm');
  if (testForm) testForm.hidden = !(state.testMode || state.uiFailed);
  const testInput = $('#testUsernameInput');
  if (testInput && (state.testMode || state.uiFailed)) testInput.focus();
  const logout = $('#logoutLink');
  if (logout) logout.hidden = true;
  const offlineBtn = $('#offlineToggleBtn');
  if (offlineBtn) offlineBtn.hidden = true;
}

export async function init() {
  try {
    const ui = await api('/FSfarm/api/ui');
    state.display = ui.display || null;
    state.testMode = !!ui.testMode;
    state.uiFailed = false;
    applyStaticDisplay();
    applyLandTheme('');
  } catch (e) {
    console.error(e);
    state.uiFailed = true;
    // /ui 加载失败时按域名做最小安全降级：acy 域名仍显示测试玩家入口，并同时保留正式登录按钮。
    if (location.hostname === 'acy.achenyan.xyz' && !state.testMode) {
      state.testMode = true;
      document.title = 'FS农场';
      const setText = (sel, text) => { const el = document.querySelector(sel); if (el && !el.textContent.trim()) el.textContent = text; };
      setText('#loginGate h2', '创建或进入测试农场');
      setText('#loginGate .section-sub', '输入用户名即可开始测试；首次创建赠送 100000 资历。');
      setText('#loginGate .detail-line', '账号身份保存在此浏览器的签名 Cookie 中，不使用 Discord 登录。');
      const testBtn = $('#testLoginBtn'); if (testBtn) testBtn.textContent = '进入测试农场';
    }
  }
  bindUI();
  try {
    await initData();
  } catch (e) {
    console.error(e);
    if (Number(e.status) === 401) {
      showLoginGate();
      return;
    }
    toast(t('common.initializeFailed', { message: e.message }) || e.message, true);
  }
}
