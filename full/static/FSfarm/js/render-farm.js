/** FS农场网页 · 农场主页、天气与库存视图。 */
import { batchCompostStatus } from './batch-rules.js';
import { cropName, fruitIcon, realDuration, seedIcon, shopItemName, t, toolIcon, uiIcons } from './display.js';
import { renderFarmExhibitPanel } from './render-exhibit.js';
import { renderFarmDetail } from './render-farm-detail.js';
import { renderStage } from './render-stage.js';
import { getDisplay, state } from './state.js';
import { $, esc } from './ui-base.js';
export function renderWeatherBar() {
  const taxBox = $('#farmTaxBar');
  const tax = state.farm?.tax;
  if (taxBox) {
    if (!tax) {
      taxBox.innerHTML = '';
      taxBox.removeAttribute('title');
    } else if (!tax.configured) {
      taxBox.innerHTML = '<span class="farm-tax-title">积累税</span><span class="farm-tax-text">未启用</span>';
      taxBox.title = '农税仅对粮食回收产生的资历收益生效；当前未配置日/周税档。';
    } else {
      taxBox.innerHTML = `<span class="farm-tax-title">积累税</span><span class="farm-tax-text">日 下一元边际 ${Number(tax.dayRate) || 0}%（今日已回收 ${Number(tax.day) || 0} 资历）<br>周 下一元边际 ${Number(tax.weekRate) || 0}%（本周已回收 ${Number(tax.week) || 0} 资历）</span>`;
      taxBox.title = '农税仅对粮食回收产生的资历收益生效；累计区间分段计税：起征点以内0%，超过各档的部分按对应边际税率。日/周分别计算税额，取较高者执行，不叠加；历史交易不追溯。';
    }
  }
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
  renderStage($('#farmStage'), state.farm.plots, state.farm.land, 'farm');
  renderFarmDetail();
  renderInventory();
  renderFarmExhibitPanel();
}

export function renderInventory() {
  const p = state.farm?.player;
  if (!p) return;
  const items = [];
  const crops = state.bootstrap?.crops || [];
  const seeds = Object.entries(p.seeds || {}).filter(([, n]) => n > 0);
  for (const [cropId, qty] of seeds) items.push({ label: t('farm.inventorySeed', { crop: cropName(cropId) }), icon: seedIcon(cropId), qty, kind: 'seed' });
  const tools = Object.entries(p.tools || {}).filter(([, n]) => n > 0);
  for (const [itemId, qty] of tools) items.push({ label: shopItemName(itemId), icon: toolIcon(itemId), qty, kind: 'tool' });
  const harvests = Object.entries(p.crops || {}).filter(([, n]) => n > 0);
  for (const [cropId, qty] of harvests) items.push({ label: t('farm.inventoryWarehouse', { crop: cropName(cropId) }), icon: fruitIcon(cropId), qty, kind: 'harvest' });
  const totalQty = items.reduce((sum, item) => sum + Math.max(0, Number(item.qty) || 0), 0);
  const slotCount = Math.max(Number(getDisplay('farm.inventorySlotCount', 0)) || 0, items.length, 1);
  const slots = [];
  for (let i = 0; i < slotCount; i++) {
    const item = items[i];
    if (!item) {
      slots.push('<div class="mc-slot is-empty" aria-hidden="true"></div>');
      continue;
    }
    const title = `${item.label} ×${item.qty}`;
    slots.push(`<div class="mc-slot is-filled is-${item.kind}" title="${esc(title)}" aria-label="${esc(title)}">
      <img class="mc-slot-icon" src="${esc(item.icon)}" alt="" />
      <span class="mc-slot-count">${esc(item.qty)}</span>
    </div>`);
  }
  const emptyHint = items.length ? '' : `<div class="inv-empty-hint">${esc(t('farm.inventoryEmpty'))}</div>`;
  $('#farmInventory').innerHTML = `<div class="mc-inventory-panel">
    <div class="mc-inventory-title"><span>${esc(t('farm.inventoryTitle'))}</span><span class="mc-inventory-total">共 ${items.length} 种 / ${totalQty} 件</span></div>
    <div class="mc-inventory-grid">${slots.join('')}</div>
    ${emptyHint}
  </div>`;
}
