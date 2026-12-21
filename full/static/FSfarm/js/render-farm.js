/** FS农场网页 · 农场主页、天气与库存视图。 */
import { batchCompostStatus } from './batch-rules.js';
import { realDuration, t, uiIcons } from './display.js';
import { renderInventoryModal } from './inventory-modal.js';
import { renderFarmExhibitPanel } from './render-exhibit.js';
import { renderFarmDetail } from './render-farm-detail.js';
import { renderStage } from './render-stage.js';
import { state } from './state.js';
import { $, esc } from './ui-base.js';
export function renderWeatherBar() {
  const w = state.farm?.weather;
  if (!w) { const box = $('#weatherBar'); if (box) box.innerHTML = ''; return; }
  const remain = (Number(w.nextSwitchAt) || 0) - Date.now();
  $('#weatherBar').innerHTML = `
    <span class="weather-title">${esc(t('weather.current', { name: w.name }))}</span>
    <span class="weather-effect">${esc(w.effectText)}</span>
    ${w.forecastName ? `<span class="weather-forecast">${esc(t('weather.forecast', { name: w.forecastName }))}</span>` : ''}
    <span class="weather-timer">${esc(t('weather.timer', { remain: realDuration(remain) }))}</span>`;
}

export function renderClaim() {
  const area = $('#claimArea');
  const lands = state.bootstrap?.lands || [];
  area.hidden = false;
  area.innerHTML = `
    <div class="claim-area">
      <h2>${esc(t('claim.title'))}</h2>
      <p class="claim-sub">${esc(t('claim.subtitle'))}</p>
      <div class="claim-grid">
        ${lands.map((l) => `
          <article class="claim-card">
            <div class="claim-map" style="background-image:url('${esc(l.image)}')"></div>
            <div class="claim-body">
              <h3>${esc(l.name)}</h3>
              <p><strong>${esc(l.effectText)}</strong></p>
              <p>${esc(l.claimDescription || '')}</p>
              <button class="btn btn-primary" type="button" data-land="${esc(l.key)}">${esc(t('claim.button', { name: l.name }))}</button>
            </div>
          </article>`).join('')}
      </div>
    </div>`;
}

export function renderFarm() {
  if (!state.farm) return;
  const player = state.farm.player;
  const farmArea = $('#farmArea');
  const claimArea = $('#claimArea');
  const careRail = $('#farmCareRail');
  if (!player.land) {
    farmArea.hidden = true;
    const noLandBatchBar = $('#batchSelectBar');
    if (noLandBatchBar) { noLandBatchBar.hidden = true; noLandBatchBar.innerHTML = ''; }
    const exhibitPanel = $('#farmExhibit');
    if (exhibitPanel) { exhibitPanel.hidden = true; exhibitPanel.innerHTML = ''; }
    if (careRail) { careRail.hidden = true; careRail.innerHTML = ''; }
    const grid = careRail?.closest('.farm-grid');
    if (grid) grid.classList.remove('has-care-rail');
    renderClaim();
    return;
  }
  claimArea.hidden = true;
  farmArea.hidden = false;
  renderWeatherBar();
  const noticeBox = $('#noticeBox');
  if (state.notices) {
    noticeBox.hidden = false;
    noticeBox.innerHTML = `<div class="notice-title">${esc(t('farm.noticeTitle'))}</div><div class="notice-text">${esc(state.notices)}</div>`;
  } else {
    noticeBox.hidden = true;
    noticeBox.textContent = '';
  }
  const offlineNotice = $('#offlineNotice');
  if (offlineNotice) {
    if (player.offlineMode) {
      offlineNotice.hidden = false;
      offlineNotice.innerHTML = `<div class="offline-notice-title">${esc(t('farm.offline.noticeTitle'))}</div><div>${esc(t('farm.offline.notice'))}</div>`;
    } else {
      offlineNotice.hidden = true;
      offlineNotice.textContent = '';
    }
  }
  if (careRail) {
    const kinds = new Set(Array.isArray(player.ownedToolKinds) ? player.ownedToolKinds : []);
    const land = state.farm.land;
    const shopItems = state.bootstrap?.shopItems || [];
    const iconForKind = (kind, fallback) => shopItems.find((it) => it.toolKind === kind && it.icon)?.icon || fallback;
    const buttons = [];
    // 我的背包始终位于一键菜单最上方（离线、没有其他一键农具也显示）。
    buttons.push(`<button class="farm-care-btn farm-inventory-btn" type="button" data-care-action="open_inventory" title="${esc(t('farm.inventoryButtonTitle'))}"><img src="${esc(uiIcons().backpack)}" alt="" /><span>${esc(t('farm.inventoryButtonLabel'))}</span></button>`);
    // 正在选格的一键功能：对应按钮保持绿色亮边，提示当前正在使用哪个功能
    const activeBatchAction = state.batchSelect?.action || '';
    const batchActiveClass = (action) => (activeBatchAction === action ? ' is-batch-active' : '');
    const hasWaterablePlots = (state.farm.plots || []).some((p) => p && p.canWater === true);
    const hasWeedablePlots = (state.farm.plots || []).some((p) => p && p.canWeed === true);
    if (!player.offlineMode && kinds.has('GOLDEN_WATERING_CAN') && hasWaterablePlots) {
      buttons.push(`<button class="farm-care-btn" type="button" data-care-action="water_all" title="${esc(t('farm.careWaterTitle'))}"><img src="${esc(iconForKind('GOLDEN_WATERING_CAN', uiIcons().goldenWateringCan))}" alt="" /><span>${esc(t('farm.careWaterLabel'))}</span></button>`);
    }
    if (!player.offlineMode && kinds.has('GOLDEN_GLOVES') && hasWeedablePlots) {
      buttons.push(`<button class="farm-care-btn" type="button" data-care-action="weed_all" title="${esc(t('farm.careWeedTitle'))}"><img src="${esc(iconForKind('GOLDEN_GLOVES', uiIcons().goldenGloves))}" alt="" /><span>${esc(t('farm.careWeedLabel'))}</span></button>`);
    }
    if (state.view === 'farm' && !player.offlineMode && state.farm?.canBulkClear === true) {
      buttons.push(`<button class="farm-care-btn farm-care-btn-clear${batchActiveClass('clear_all')}" type="button" data-care-action="clear_all" title="${esc(t('farm.careClearTitle'))}" aria-label="${esc(t('farm.careClearAria'))}"><img src="${esc(uiIcons().goldenShovel)}" alt="" /><span>${esc(t('farm.careClearLabel'))}</span></button>`);
    }
    if (!player.offlineMode && kinds.has('DIAMOND_HOE')) {
      // 当前没有可沤肥地块时在按钮上标出原因（生效中需先采收 / 需花期结果期），点击时另有持续弹窗说明
      const compostStatus = batchCompostStatus();
      const unavailable = compostStatus.count === 0;
      const statusText = unavailable ? (compostStatus.text || '暂无可沤肥地块') : '';
      buttons.push(`<button class="farm-care-btn${unavailable ? ' is-care-unavailable' : ''}${batchActiveClass('compost_all')}" type="button" data-care-action="compost_all" title="${esc(t('farm.careDiamondTitle'))}${unavailable ? `（${esc(statusText)}）` : ''}"><img src="${esc(uiIcons().diamondHoe)}" alt="" /><span>${esc(t('farm.careDiamondLabel'))}</span>${unavailable ? `<span class="farm-care-status">${esc(statusText)}</span>` : ''}</button>`);
    }
    if (!player.offlineMode && kinds.has('MOWER')) {
      buttons.push(`<button class="farm-care-btn${batchActiveClass('harvest_all')}" type="button" data-care-action="harvest_all" title="${esc(t('farm.careMowerTitle'))}"><img src="${esc(uiIcons().mower)}" alt="" /><span>${esc(t('farm.careMowerLabel'))}</span></button>`);
    }
    if (!player.offlineMode && kinds.has('BASIN')) {
      buttons.push(`<button class="farm-care-btn${batchActiveClass('fertilize_all')}" type="button" data-care-action="fertilize_all" title="${esc(t('farm.careBasinTitle'))}"><img src="${esc(uiIcons().basin)}" alt="" /><span>${esc(t('farm.careBasinLabel'))}</span></button>`);
    }
    if (!player.offlineMode && kinds.has('SEED_BAG')) {
      buttons.push(`<button class="farm-care-btn${batchActiveClass('plant_all')}" type="button" data-care-action="plant_all" title="${esc(t('farm.careSeedBagTitle'))}"><img src="${esc(uiIcons().seedBag)}" alt="" /><span>${esc(t('farm.careSeedBagLabel'))}</span></button>`);
    }
    careRail.innerHTML = buttons.join('');
    careRail.hidden = buttons.length === 0;
    const grid = careRail.closest('.farm-grid');
    if (grid) grid.classList.toggle('has-care-rail', buttons.length > 0);
  }
  const batchBar = $('#batchSelectBar');
  if (batchBar) {
    const mode = state.batchSelect;
    if (mode) {
      const labels = { harvest_all: '一键收割', compost_all: '一键沤肥', clear_all: '一键清理', plant_all: '一键播种', fertilize_all: '一键施肥' };
      batchBar.hidden = false;
      batchBar.innerHTML = `<span><strong>${esc(labels[mode.action] || '一键操作')}</strong> · ${esc(t('batchSelect.selectedCount', { count: mode.selected.length }))} / ${esc(t('batchSelect.eligibleCount', { count: mode.eligible.length }))}</span><span class="batch-select-tip">${esc(t('batchSelect.hint'))}</span><button class="btn btn-ghost btn-sm" type="button" data-batch-cancel="1">${esc(t('batchSelect.cancel'))}</button>`;
    } else {
      batchBar.hidden = true;
      batchBar.innerHTML = '';
    }
  }
  const allPlots = state.farm.plots || [];
  renderStage($('#farmStage'), allPlots.filter((p) => Number(p?.slot) < 100), state.farm.land, 'farm');
  const flowerbedArea = $('#flowerbedArea');
  if (flowerbedArea) {
    const flowerbed = state.farm.flowerbed;
    const stageWrap = flowerbedArea.closest('.farm-stage-wrap');
    if (flowerbed?.enabled) {
      flowerbedArea.hidden = false;
      if (stageWrap) stageWrap.classList.add('has-flowerbed');
      renderStage($('#flowerbedStage'), allPlots.filter((p) => Number(p?.slot) >= 100), flowerbed, 'farm');
    } else {
      flowerbedArea.hidden = true;
      if (stageWrap) stageWrap.classList.remove('has-flowerbed');
      const fbStage = $('#flowerbedStage');
      if (fbStage) { fbStage.innerHTML = ''; fbStage.style.backgroundImage = ''; }
    }
  }
  renderFarmDetail();
  renderInventoryModal();
  renderFarmExhibitPanel();
}
