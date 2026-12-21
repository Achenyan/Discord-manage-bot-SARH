/** FS农场网页 · 顶栏、玩家切换、主视图导航、换地与设置视图。 */
import { t } from './display.js';
import { renderFarm } from './render-farm.js';
import { renderShop } from './render-shop.js';
import { renderVisit } from './render-visit.js';
import { renderTechTree } from './tech-tree.js';
import { renderWorkshop } from './workshop.js';
import { renderMarket } from './market.js';
import { PREFERENCE_KEYS, PREFERENCE_TITLE_UI, state } from './state.js';
import { applyCurrentBackground, applyCurrentTheme } from './theme.js';
import { $, $$, esc } from './ui-base.js';

/** 已离线时长（按完整分钟显示）：不足1分钟显示“不足1分钟”，超过1小时显示x小时y分钟。 */
export function formatFarmOfflineElapsed(durationMs) {
  const totalMinutes = Math.floor(Math.max(0, Number(durationMs) || 0) / 60000);
  if (totalMinutes < 1) return '不足1分钟';
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours > 0 ? `${hours}小时${minutes}分钟` : `${minutes}分钟`;
}

export function setBusy(value) {
  state.busy = !!value;
  // busy 变化会切换离线开关的 disabled，无论在单项、批量还是购物 finally 中都必须同步 DOM。
  if (typeof renderPlayerSelect === 'function') renderPlayerSelect();
}

export function renderTop() {
  const p = state.farm?.player;
  const chips = [];
  if (p) {
    chips.push(`<span class="stat-chip">${esc(t('top.seniority'))} <strong>${esc(p.seniority)}</strong></span>`);
    chips.push(`<span class="stat-chip">${esc(t('top.chickenShit'))} <strong>${esc(p.chickenShit)}</strong> ${esc(t('top.jin'))}</span>`);
    const renderTaxChip = (shortLabel, tooltipTitle, tax) => {
      const day = Number(tax?.day) || 0;
      const week = Number(tax?.week) || 0;
      const dayRate = Math.round((Number(tax?.dayRate) || 0) * 100) / 100;
      const weekRate = Math.round((Number(tax?.weekRate) || 0) * 100) / 100;
      const currentRate = tax?.configured ? Math.round((Number(tax?.effectiveRate) || 0) * 100) / 100 : 0;
      const tip = `${tooltipTitle}：\n当前累计日/周收益：${day}/${week}，下一日/周收益边际：${dayRate}%/${weekRate}%`;
      return `<span class="stat-chip tax-chip" title="${esc(tip)}"><strong>${esc(shortLabel)}/${currentRate}%</strong></span>`;
    };
    chips.push(renderTaxChip('农', '农业', state.farm?.tax));
    chips.push(renderTaxChip('工', '工业', state.farm?.vatTax));
  }
  if (p?.titles?.length) chips.push(`<span class="stat-chip">${esc(t('top.title'))} <strong>${esc(p.titles[p.titles.length - 1])}</strong></span>`);
  $('#topStats').innerHTML = chips.join('');
}

export function renderPlayerSelect() {
  const p = state.farm?.player || state.bootstrap?.currentUser || {};
  const nameEl = $('#accountName');
  if (nameEl) nameEl.textContent = state.bootstrap?.currentUser?.name || p.name || '';
  const login = $('#discordLoginBtn');
  const logout = $('#logoutLink');
  if (login) login.hidden = !!state.bootstrap;
  if (logout) logout.hidden = !state.bootstrap;
  const settingsBtn = $('#settingsTabBtn');
  if (settingsBtn) settingsBtn.hidden = !state.bootstrap;
  const offlineBtn = $('#offlineToggleBtn');
  if (offlineBtn) {
    const active = !!state.farm?.player?.offlineMode;
    const startedAt = Number(state.farm?.player?.offlineStartedAt) || 0;
    const elapsedText = formatFarmOfflineElapsed(active && startedAt > 0 ? Date.now() - startedAt : 0);
    offlineBtn.hidden = !state.bootstrap || !state.farm?.player?.land;
    offlineBtn.textContent = t(active ? 'farm.offline.buttonActive' : 'farm.offline.buttonIdle');
    offlineBtn.title = t(active ? 'farm.offline.buttonTitleActive' : 'farm.offline.buttonTitleIdle', { duration: elapsedText });
    offlineBtn.setAttribute('aria-label', t(active ? 'farm.offline.buttonAriaActive' : 'farm.offline.buttonAriaIdle'));
    offlineBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
    offlineBtn.classList.toggle('is-active', active);
    offlineBtn.disabled = state.busy;
  }
}

export function renderViewVisibility() {
  for (const name of ['farm', 'shop', 'visit', 'techtree', 'workshop', 'market', 'reland', 'settings']) {
    const section = $(`#view-${name}`);
    if (section) section.hidden = state.view !== name;
  }
  $$('#mainTabs .nav-tab').forEach((b) => b.classList.toggle('is-active', b.dataset.view === state.view));
}

export function renderAll() {
  if (state.view === 'reland' && !state.farm?.player?.land) {
    state.view = 'farm';
    state.relandPreviewKey = '';
  }
  renderTop();
  renderPlayerSelect();
  renderViewVisibility();
  applyCurrentTheme();
  applyCurrentBackground();
  if (state.view === 'farm') renderFarm();
  else if (state.view === 'shop') renderShop();
  else if (state.view === 'visit') renderVisit();
  else if (state.view === 'techtree') renderTechTree();
  else if (state.view === 'workshop') renderWorkshop();
  else if (state.view === 'market') renderMarket();
  else if (state.view === 'reland') renderReland();
  else if (state.view === 'settings') renderSettings();
}

export function renderReland() {
  const area = $('#relandArea');
  if (!area || !state.farm || !state.bootstrap) return;
  const lands = state.bootstrap.lands || [];
  const currentKey = state.farm.player?.land || '';
  const current = lands.find((l) => l.key === currentKey) || null;
  if (!current) {
    state.view = 'farm';
    state.relandPreviewKey = '';
    renderAll();
    return;
  }
  let preview = lands.find((l) => l.key === state.relandPreviewKey) || null;
  if (!preview) {
    preview = current;
    state.relandPreviewKey = preview.key;
  }
  const reland = state.bootstrap?.reland || {};
  const cost = Math.max(0, Number(reland.cost) || 0);
  const used = Math.max(0, Number(reland.used) || 0);
  const maxTimes = Math.max(0, Number(reland.maxTimes) || 0);
  const canChange = reland.canChange !== undefined ? !!reland.canChange : used < maxTimes;
  const colors = state.bootstrap?.reland?.colors || {};
  const accent = colors[preview.key] || '';
  const same = preview.key === currentKey;
  const landButtons = lands.map((land) => {
    const active = land.key === preview.key;
    const color = colors[land.key] || '';
    return `<button class="reland-land-btn${active ? ' is-active' : ''}" type="button" data-reland-pick="${esc(land.key)}" style="--reland-accent:${esc(color)}" aria-pressed="${active ? 'true' : 'false'}">${esc(land.name)}</button>`;
  }).join('');
  area.innerHTML = `<div class="reland-page" style="--reland-accent:${esc(accent)}">
    <div class="reland-head">
      <div>
        <h2>${esc(t('reland.title'))}</h2>
        <p class="section-sub">${esc(canChange ? t('reland.subtitle', { attempt: used + 1, max: maxTimes, cost }) : t('reland.subtitleLimit', { max: maxTimes }))}</p>
      </div>
      <div class="reland-cost">${esc(t('reland.costLabel'))}<strong>${esc(canChange ? t('reland.costValue', { cost }) : t('reland.limitValue'))}</strong></div>
    </div>
    ${canChange ? '' : `<div class="reland-warning reland-limit">${esc(t('reland.limitHint', { max: maxTimes }))}</div>`}
    <div class="reland-current">${esc(t('reland.current'))}<strong>${esc(current.name)}</strong> <span class="reland-used"><strong>${esc(t('reland.usedLabel'))}</strong> <span>${esc(t('reland.usedValue', { used, max: maxTimes }))}</span></span></div>
    <div class="reland-preview-card">
      <div class="reland-preview-kicker">${esc(t('reland.previewKicker'))}</div>
      <h3>${esc(preview.name)}</h3>
      <p class="reland-effect"><strong>${esc(t('reland.effectPrefix'))}</strong>${esc(preview.effectText)}</p>
    </div>
    <div class="reland-picker" role="group" aria-label="${esc(t('reland.pickerAria'))}">${landButtons}</div>
    <div class="reland-warning"><strong>${esc(t('reland.warningPrefix'))}</strong>${esc(t('reland.warning'))}</div>
    <div class="reland-clear-list">
      <p>${esc(t('reland.clearScope'))}</p>
      <p>${esc(t('reland.retain', { max: maxTimes }))}</p>
    </div>
    ${same ? `<div class="reland-same">${esc(t('reland.same', { name: preview.name }))}</div>` : ''}
    ${state.relandMessage ? `<div class="reland-success">${esc(state.relandMessage)}</div>` : ''}
    <div class="btn-row reland-actions">
      <button class="btn btn-primary" type="button" data-reland-action="confirm" ${canChange ? '' : 'disabled'}>${esc(canChange ? t('reland.confirm', { cost }) : t('reland.disabledConfirm'))}</button>
      <button class="btn btn-ghost" type="button" data-reland-action="cancel">${esc(t('reland.cancel'))}</button>
    </div>
  </div>`;
}

export function renderPreferenceToggles() {
  const prefs = state.preferences || {};
  for (const key of PREFERENCE_KEYS) {
    const btn = $(`[data-setting-toggle="${key}"]`);
    if (!btn) continue;
    const on = key === 'darkMode' ? !!prefs.darkMode : prefs[key] !== false;
    const label = t(on ? 'settings.toggleOn' : 'settings.toggleOff');
    btn.setAttribute('aria-checked', on ? 'true' : 'false');
    const labelEl = btn.querySelector('.setting-toggle-label');
    if (labelEl) labelEl.textContent = label;
    const title = t(PREFERENCE_TITLE_UI[key]);
    btn.setAttribute('aria-label', `${title}：${label}`);
  }
}

export function renderSettings() {
  if (!state.bootstrap) return;
  const isOwner = !!state.bootstrap.isOwner && !!state.bootstrap.config;
  // 非所有者只能看到个人设置面板；所有者运行参数与天气控制面板不渲染、不读取
  $$('[data-owner-only]').forEach((el) => { el.hidden = !isOwner; });
  const grid = $('#settingsGrid');
  if (grid) grid.classList.toggle('is-personal-only', !isOwner);
  renderPreferenceToggles();
  if (!isOwner) return;
  const c = state.bootstrap.config;
  $('#setGiantPct').value = c.giantProbabilityPct;
  const cooldownInput = $('#setVisitCooldown');
  if (cooldownInput) {
    cooldownInput.value = c.visitCooldownMinutes;
    // 测试服拜访冷却固定关闭：输入框禁用且保存时不提交，避免误改原冷却配置；正式服恢复可编辑
    cooldownInput.disabled = !!state.testMode;
    cooldownInput.title = state.testMode ? '测试服固定不启用拜访冷却；正式服将恢复后台原配置' : '';
  }
  $('#setWeatherRotation').value = c.weatherRotationMinutes;
  const defs = state.bootstrap.weatherDefs || {};
  const keys = Object.keys(defs);
  $('#weatherWeights').innerHTML = keys.map((k) => `
    <div class="weather-weight-row">
      <label>${esc(defs[k]?.name || k)}</label>
      <input type="number" min="0" max="1000000" step="1" data-weather-weight="${esc(k)}" value="${esc(c.weatherWeights?.[k] ?? 0)}" />
    </div>`).join('');
  $('#forceWeatherSelect').innerHTML = keys.map((k) => `<option value="${esc(k)}">${esc(defs[k]?.name || k)}</option>`).join('');
}
