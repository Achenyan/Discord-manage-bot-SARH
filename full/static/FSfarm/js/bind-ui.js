/** FS农场网页 · DOM 事件绑定与按钮/弹窗流程接线。 */
import { t } from './display.js';
import { bindBatchMarquee } from './batch-marquee.js';
import { bindMarket } from './market.js';
import { beginBatchSelect, cancelBatchSelect, submitBatchSelect, toggleBatchSlot } from './batch-select.js';
import { chooseCareOption, claimLand, confirmReland, eatInventoryFood, exhibitRequest, runCareAction, runFarmAction, toggleOfflineMode } from './farm-actions.js';
import { askConfirm, closeModal, inputWrapVisible, modalCurrentValue, toast } from './feedback.js';
import { bindFarmerFriend } from './farmer-friend.js';
import { renderFarm } from './render-farm.js';
import { renderAll, renderPlayerSelect } from './render-shell.js';
import { renderShop } from './render-shop.js';
import { applyVisitTargetColor, renderVisit } from './render-visit.js';
import { forceWeather, saveConfig, toggleUserPreference } from './settings-actions.js';
import { handleShopAction } from './shop-actions.js';
import { closeInventoryModal, openInventoryModal, renderInventoryModal, selectInventoryItem } from './inventory-modal.js';
import { state } from './state.js';
import { loadFarm, refreshBootstrapAndFarm } from './sync.js';
import { bindTestLogin } from './test-account.js';
import { $, $$, fmtNum } from './ui-base.js';
import { leaveVisit, startVisit, visitRequest } from './visit-actions.js';
import { bindVisitHistory } from './visit-history.js';
import { drawTechTreeLines, handleTechTreeClick, handleTechTreeFieldInput, handleTechTreePointerDown, handleTechTreePointerOut, handleTechTreePointerOver, handleTechTreeSubmit } from './tech-tree.js';
import { handleWorkshopClick, handleWorkshopInput } from './workshop.js';
/** 框选类一键动作与个人设置开关的对应关系（浇水/除草不在此列，始终直接执行）。 */
const BATCH_SELECT_PREFERENCE = Object.freeze({
  plant_all: 'boxPlantSelect',
  fertilize_all: 'boxFertilizeSelect',
  harvest_all: 'boxHarvestSelect',
  clear_all: 'boxClearSelect',
  compost_all: 'boxCompostSelect',
});
export function bindUI() {
  bindTestLogin();
  bindFarmerFriend();
  bindVisitHistory();
  bindMarket();
  bindBatchMarquee();
  $('#view-techtree')?.addEventListener('click', (e) => { void handleTechTreeClick(e, refreshBootstrapAndFarm); });
  $('#view-techtree')?.addEventListener('input', handleTechTreeFieldInput);
  $('#view-techtree')?.addEventListener('change', handleTechTreeFieldInput);
  $('#view-techtree')?.addEventListener('submit', (e) => { void handleTechTreeSubmit(e); });
  $('#view-techtree')?.addEventListener('pointerdown', handleTechTreePointerDown);
  $('#view-techtree')?.addEventListener('pointerover', handleTechTreePointerOver);
  $('#view-techtree')?.addEventListener('pointerout', handleTechTreePointerOut);
  $('#view-techtree')?.addEventListener('toggle', (e) => {
    const target = e.target;
    if (target && target.classList && target.classList.contains('tech-tree-icon-picker')) state.techTreeIconPickerOpen = !!target.open;
  }, true);
  window.addEventListener('resize', () => {
    if (state.view === 'techtree') drawTechTreeLines();
    if (state.inventoryModalOpen) renderInventoryModal();
  });
  $('#view-workshop')?.addEventListener('click', (e) => { void handleWorkshopClick(e); });
  $('#view-workshop')?.addEventListener('input', handleWorkshopInput);
  $('#view-workshop')?.addEventListener('change', handleWorkshopInput);
  $$('#mainTabs .nav-tab').forEach((btn) => btn.addEventListener('click', () => {
  state.batchSelect = null;
  state.view = btn.dataset.view;
  if (state.view === 'market') state.market = null;
  if (state.view === 'reland') {
      state.relandPreviewKey = state.farm?.player?.land || '';
      state.relandMessage = '';
    }
    renderAll();
  }));
  $('#refreshFarmBtn').addEventListener('click', async () => {
    try { await loadFarm({ coalesce: true }); toast(t('common.refreshDone')); } catch (e) { toast(e.message, true); }
  });
  const offlineToggleBtn = $('#offlineToggleBtn');
  offlineToggleBtn.addEventListener('click', toggleOfflineMode);
  // 鼠标悬浮/键盘聚焦时重算已离线时长，长时间停留在农场页面也能看到最新值。
  const refreshOfflineTitle = () => {
    if (state.farm?.player?.offlineMode) renderPlayerSelect();
  };
  offlineToggleBtn.addEventListener('mouseenter', refreshOfflineTitle);
  offlineToggleBtn.addEventListener('focus', refreshOfflineTitle);
  $('#farmCareRail').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-care-action]');
    if (!btn) return;
    const action = btn.dataset.careAction;
    if (action === 'open_inventory') { openInventoryModal(); return; }
    if (state.busy) return;
    // 一键浇水 / 一键除草保持原行为：直接对所有可生效地块执行
    if (action === 'water_all' || action === 'weed_all') { runCareAction(action); return; }
    // 选格模式下再次点击同一个一键按钮 = 第二次确认，只提交已选绿格
    if (state.batchSelect && state.batchSelect.action === action) { await submitBatchSelect(); return; }
    if (action === 'fertilize_all' || action === 'plant_all') {
      // 先选择肥料/种子，再进入选格模式
      const picked = await chooseCareOption(action === 'fertilize_all' ? 'fertilizer' : 'seed');
      if (!picked) return;
      const prefKey = BATCH_SELECT_PREFERENCE[picked.action];
      // 个人设置关闭对应「框选...」后，选完肥料/种子直接对所有可生效地块结算，不再进入选格阶段
      if (prefKey && state.preferences?.[prefKey] === false) {
        state.batchSelect = null;
        await runCareAction(picked.action, picked.payload);
        return;
      }
      beginBatchSelect(picked.action, picked.payload);
      return;
    }
    if (action === 'harvest_all' || action === 'clear_all' || action === 'compost_all') {
      const prefKey = BATCH_SELECT_PREFERENCE[action];
      if (prefKey && state.preferences?.[prefKey] === false) {
        state.batchSelect = null;
        await runCareAction(action);
        return;
      }
      beginBatchSelect(action);
    }
  });
  $('#batchSelectBar').addEventListener('click', (e) => {
    if (e.target.closest('button[data-batch-cancel]')) cancelBatchSelect();
  });
  $('#relandArea').addEventListener('click', (e) => {
    const pick = e.target.closest('button[data-reland-pick]');
    if (pick) {
      if (state.busy) return;
      state.relandPreviewKey = pick.dataset.relandPick || '';
      state.relandMessage = '';
      renderAll();
      return;
    }
    const action = e.target.closest('button[data-reland-action]');
    if (!action) return;
    if (action.dataset.relandAction === 'confirm') {
      confirmReland();
      return;
    }
    if (action.dataset.relandAction === 'cancel') {
      if (state.busy) return;
      state.relandPreviewKey = state.farm?.player?.land || '';
      state.relandMessage = '';
      state.view = 'farm';
      state.selectedSlot = null;
      renderAll();
    }
  });
  $('#claimArea').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-land]');
    if (btn) claimLand(btn.dataset.land);
  });
  // 主土地与花坛是两个独立舞台，点击地块都要进入同一套详情/一键选格逻辑。
  for (const stageSelector of ['#farmStage', '#flowerbedStage']) {
    $(stageSelector)?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-slot]');
      if (!btn) return;
      const slot = Number(btn.dataset.slot);
      // 选格模式：点击亮起格变绿，再点绿格取消；不改变普通详情选中格
      if (state.batchSelect) { toggleBatchSlot(slot); return; }
      state.selectedSlot = slot;
      renderFarm();
    });
  }
  $('#farmDetail').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn || state.selectedSlot == null) return;
    const action = btn.dataset.action;
    if (action === 'back') {
      state.selectedSlot = null;
      renderFarm();
      return;
    }
    if (action === 'uproot') {
      const ok = await askConfirm(t('modal.uproot.title'), t('modal.uproot.text'), t('modal.uproot.confirm'));
      if (!ok) return;
    } else if (action === 'compost') {
      const player = state.farm?.player || {};
      const selectedPlot = (state.farm?.plots || []).find((p) => p && Number(p.slot) === Number(state.selectedSlot));
      const explicitTier = btn.dataset.tier === 'gold' || btn.dataset.tier === 'normal' ? btn.dataset.tier : '';
      // 旧页面/混合缓存缺少 data-tier 时与后端一致：按最高可用锄头自动选档，不再默认普通档。
      const tier = explicitTier || (player.hasGoldenHoe ? 'gold' : 'normal');
      const isGiantCompost = !!selectedPlot?.isGiant && !selectedPlot.isGold && !selectedPlot.isGigantamax;
      const basePct = tier === 'gold'
        ? Number(player.goldCompostPct ?? player.nextCompostPct) || 0
        : Number(player.normalCompostPct ?? player.nextCompostPct) || 0;
      const nextPct = Math.min(1000000, isGiantCompost ? basePct * 2 : basePct);
      const nextMult = Math.round((1 + nextPct / 100) * 100) / 100;
      const giantNote = isGiantCompost
        ? `（普通巨大化整组四株清除且不收获，四格均获得双倍基础沤肥增益：×${fmtNum(nextMult, 2)}）`
        : '';
      const tierLabel = tier === 'gold' ? '金档（金锄头/钻石锄头）' : '普通档';
      const text = `本次选择：${tierLabel}。` + t('modal.compost.text', { mult: fmtNum(nextMult, 2), pct: nextPct, golden: tier === 'gold' ? '（金档生效）' : '（不写入金档配方资格）' }) + giantNote;
      const ok = await askConfirm(t('modal.compost.title'), text, t('modal.compost.confirm'));
      if (!ok) return;
    } else if (action === 'mutation_herbicide') {
      const selectedPlot = (state.farm?.plots || []).find((p) => p && Number(p.slot) === Number(state.selectedSlot));
      const destination = selectedPlot?.isGiant ? '普通巨大化' : '该作物';
      const text = t('farm.detail.mutationHerbicideConfirmText', {
        destination,
        prop: selectedPlot?.mutationHerbicidePropName || '变异道具',
        qty: selectedPlot?.mutationHerbicideQuantity || 0,
      });
      const ok = await askConfirm(t('farm.detail.mutationHerbicideConfirmTitle'), text, t('common.confirm'));
      if (!ok) return;
    } else if (action === 'mutation_koujiao') {
      const selectedPlot = (state.farm?.plots || []).find((p) => p && Number(p.slot) === Number(state.selectedSlot));
      const destination = selectedPlot?.isGiant ? '普通巨大化' : '该作物';
      const text = t('farm.detail.mutationKoujiaoConfirmText', {
        destination,
        prop: selectedPlot?.mutationKoujiaoPropName || '变异道具',
        qty: selectedPlot?.mutationKoujiaoQuantity || 0,
      });
      const ok = await askConfirm(t('farm.detail.mutationKoujiaoConfirmTitle'), text, t('common.confirm'));
      if (!ok) return;
    }
    const explicitTier = btn.dataset.tier === 'gold' || btn.dataset.tier === 'normal' ? btn.dataset.tier : undefined;
    await runFarmAction(state.selectedSlot, action, { cropId: btn.dataset.crop, itemId: btn.dataset.item, tier: explicitTier });
  });
  $('#farmExhibit').addEventListener('click', (e) => {
    const show = e.target.closest('button[data-exhibit-show]');
    if (show) { exhibitRequest(show.dataset.exhibitShow); return; }
    const clear = e.target.closest('button[data-exhibit-clear]');
    if (clear) exhibitRequest('__clear__');
  });
  $('#shopTabs').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-category]');
    if (!btn) return;
    state.shopCategory = btn.dataset.category;
    renderShop();
  });
  $('#shopList').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-shop-action]');
    if (btn) handleShopAction(btn.dataset.shopAction, btn.dataset.item);
  });
  $('#visitTarget').addEventListener('change', (e) => { state.visitTargetId = e.target.value; applyVisitTargetColor(); });
  $('#visitUseTicket')?.addEventListener('change', (e) => { if (e.target.checked) { const superUse = $('#visitUseSuperSteal'); if (superUse) superUse.checked = false; } });
  $('#visitUseSuperSteal')?.addEventListener('change', (e) => { if (e.target.checked) { const ticketUse = $('#visitUseTicket'); if (ticketUse) ticketUse.checked = false; } });
  $('#startVisitBtn').addEventListener('click', startVisit);
  $('#leaveVisitBtn').addEventListener('click', leaveVisit);
  for (const stageSelector of ['#visitStage', '#visitFlowerbedStage']) {
    $(stageSelector)?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-slot]');
      if (!btn) return;
      state.visitSelectedSlot = Number(btn.dataset.slot);
      renderVisit();
    });
  }
  $('#visitDetail').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-vaction]');
    if (!btn || state.visitSelectedSlot == null) return;
    visitRequest(state.visitSelectedSlot, btn.dataset.vaction, { itemId: btn.dataset.item });
  });
  $('#saveConfigBtn').addEventListener('click', saveConfig);
  $('#forceWeatherBtn').addEventListener('click', forceWeather);
  $('#view-settings').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-setting-toggle]');
    if (btn) toggleUserPreference(btn.dataset.settingToggle);
  });
  $('#modalConfirmBtn').addEventListener('click', () => {
    closeModal(inputWrapVisible() ? modalCurrentValue() : true);
  });
  $('#modalCancelBtn').addEventListener('click', () => closeModal(null));
  $('#modalBackdrop').addEventListener('click', (e) => { if (e.target.id === 'modalBackdrop') closeModal(null); });
  $('#inventoryModalClose')?.addEventListener('click', closeInventoryModal);
  $('#inventoryModal')?.addEventListener('click', async (e) => {
    if (e.target?.id === 'inventoryModal') { closeInventoryModal(); return; }
    const eat = e.target?.closest?.('button[data-eat-inventory-item]');
    if (eat) { await eatInventoryFood(eat.dataset.eatInventoryItem, eat.dataset.eatInventoryQuality || 'normal'); return; }
    const slot = e.target?.closest?.('button[data-inventory-key]');
    if (slot) selectInventoryItem(slot.dataset.inventoryKey);
  });
  document.addEventListener('keydown', (e) => {
    if (!$('#modalBackdrop').hidden) return;
    if (e.key === 'Escape' && state.inventoryModalOpen) { closeInventoryModal(); return; }
    if (e.key === 'Escape' && state.batchSelect) { cancelBatchSelect(); return; }
  });
  document.addEventListener('keydown', (e) => {
    if ($('#modalBackdrop').hidden) return;
    if (e.key === 'Escape') closeModal(null);
    if (e.key === 'Enter' && inputWrapVisible()) closeModal(modalCurrentValue());
  });
}
