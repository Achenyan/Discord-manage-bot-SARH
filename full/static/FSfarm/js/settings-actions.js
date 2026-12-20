/** FS农场网页 · 个人偏好开关、管理员配置保存与天气切换动作。 */
import { t } from './display.js';
import { toast } from './feedback.js';
import { api } from './http.js';
import { renderPreferenceToggles, renderSettings, setBusy } from './render-shell.js';
import { PREFERENCE_KEYS, PREFERENCE_TITLE_UI, normalizePreferences, state } from './state.js';
import { loadVisit, refreshBootstrapAndFarm } from './sync.js';
import { applyCurrentTheme } from './theme.js';
import { $, $$ } from './ui-base.js';
import { finishLeaveVisit } from './visit-actions.js';
let preferenceBusy = false;

/** 个人设置开关：立即应用界面并保存到当前账号；失败时回滚并提示。 */
export async function toggleUserPreference(key) {
  if (preferenceBusy || !state.bootstrap) return;
  if (!PREFERENCE_KEYS.includes(key)) return;
  preferenceBusy = true;
  const previous = { ...state.preferences };
  const next = { ...previous, [key]: !previous[key] };
  state.preferences = next;
  applyCurrentTheme();
  renderPreferenceToggles();
  try {
    const res = await api('/FSfarm/api/preferences', { method: 'POST', body: { [key]: next[key] } });
    state.preferences = normalizePreferences(res.preferences || next);
    applyCurrentTheme();
    renderPreferenceToggles();
    toast(`${t(PREFERENCE_TITLE_UI[key])}设置已保存`);
  } catch (e) {
    state.preferences = previous;
    applyCurrentTheme();
    renderPreferenceToggles();
    toast(e.message, true);
  } finally {
    preferenceBusy = false;
  }
}

export async function saveConfig() {
  if (state.busy) return;
  setBusy(true);
  try {
    const weights = {};
    $$('#weatherWeights input[data-weather-weight]').forEach((el) => { weights[el.dataset.weatherWeight] = Number(el.value); });
    const body = {
      giantProbabilityPct: Number($('#setGiantPct').value),
      weatherRotationMinutes: Number($('#setWeatherRotation').value),
      weatherWeights: weights,
    };
    // 测试服固定关闭拜访冷却：不提交冷却字段，避免覆盖后台原冷却配置，正式服回归时直接沿用原值
    if (!state.testMode) body.visitCooldownMinutes = Number($('#setVisitCooldown').value);
    const res = await api('/FSfarm/api/admin/config', { method: 'POST', body });
    toast(res.message);
    await refreshBootstrapAndFarm();
    renderSettings();
  } catch (e) { toast(e.message, true); }
  finally { setBusy(false); }
}

export async function forceWeather() {
  if (state.busy) return;
  setBusy(true);
  try {
    const res = await api('/FSfarm/api/admin/weather', { method: 'POST', body: { weather: $('#forceWeatherSelect').value } });
    toast(res.message);
    await refreshBootstrapAndFarm();
    if (state.visit) { try { await loadVisit(state.visit.visit.id); } catch { finishLeaveVisit(); } }
    renderSettings();
  } catch (e) { toast(e.message, true); }
  finally { setBusy(false); }
}
