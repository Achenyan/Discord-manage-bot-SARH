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
  state.preferences = normalizePreferences(null);
  applyLandTheme('');
  applyCurrentBackground();
  const gate = $('#loginGate');
  if (gate) gate.hidden = false;
  const tabs = $('#mainTabs');
  if (tabs) tabs.hidden = true;
  for (const name of ['farm', 'shop', 'visit', 'techtree', 'workshop', 'reland', 'settings']) {
    const section = $(`#view-${name}`);
    if (section) section.hidden = true;
  }
  const top = $('#topStats');
  if (top) top.innerHTML = '';
  const nameEl = $('#accountName');
  if (nameEl) nameEl.textContent = '';
  const login = $('#discordLoginBtn');
  if (login) login.hidden = !!state.testMode;
  const testForm = $('#testLoginForm');
  if (testForm) testForm.hidden = !state.testMode;
  const testInput = $('#testUsernameInput');
  if (testInput && state.testMode) testInput.focus();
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
    applyStaticDisplay();
    applyLandTheme('');
  } catch (e) {
    console.error(e);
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
