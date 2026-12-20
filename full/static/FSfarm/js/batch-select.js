/** FS农场网页 · 一键操作选格二次确认（收割 / 施肥 / 播种 / 清理 / 沤肥）。 */
import { batchEligibleSlots, batchUnavailableReason } from './batch-rules.js';
import { t } from './display.js';
import { runCareAction } from './farm-actions.js';
import { openModal, toast } from './feedback.js';
import { renderFarm } from './render-farm.js';
import { state } from './state.js';

/** 第一次点击一键按钮：进入选格模式，亮起所有可生效格。 */
export function beginBatchSelect(action, payload = {}) {
  if (state.busy) return false;
  const player = state.farm?.player;
  if (!player?.land || player.offlineMode) return false;
  const eligible = batchEligibleSlots(action);
  if (!eligible.length) {
    if (state.batchSelect) { state.batchSelect = null; renderFarm(); }
    const reason = batchUnavailableReason(action);
    if (action === 'compost_all') {
      // 沤肥常因“生效中需先采收/尚未到花期结果期”而暂无可选格：用持续弹窗明确说明，避免误以为按钮失效
      void openModal({
        title: t('batchSelect.noEligibleTitle') || '暂无可一键沤肥的地块',
        text: reason,
        confirmText: '知道了',
        hideCancel: true,
      });
    } else {
      toast(reason, true);
    }
    return false;
  }
  state.batchSelect = { action, payload: { ...payload }, eligible, selected: [] };
  toast(t('batchSelect.hint') || '请点击亮起的地块选择目标，选好后再次点击同一个一键按钮确认');
  renderFarm();
  return true;
}

/** 选格模式下点击地块：亮格变绿；再点绿格取消；未亮起的格子不响应。返回是否已处理本次点击。 */
export function toggleBatchSlot(targetSlot) {
  const mode = state.batchSelect;
  if (!mode) return false;
  const slot = Number(targetSlot);
  if (!mode.eligible.includes(slot)) return true;
  if (state.busy) return true;
  const idx = mode.selected.indexOf(slot);
  if (idx >= 0) mode.selected.splice(idx, 1);
  else mode.selected.push(slot);
  mode.selected.sort((a, b) => a - b);
  renderFarm();
  return true;
}

export function cancelBatchSelect() {
  if (!state.batchSelect) return;
  state.batchSelect = null;
  renderFarm();
}

/** 第二次点击同一个一键按钮：未选任何格只提示不提交；有绿格则只上报绿格 slots，由服务端重校验后原子结算。 */
export async function submitBatchSelect() {
  const mode = state.batchSelect;
  if (!mode || state.busy) return;
  if (!mode.selected.length) {
    toast(t('batchSelect.noneSelected') || '还没有选中任何地块：请先点击亮起的地块，选好后再点一次按钮确认', true);
    return;
  }
  const payload = { ...mode.payload, slots: mode.selected.slice().sort((a, b) => a - b) };
  await runCareAction(mode.action, payload);
  if (state.batchSelect === mode) state.batchSelect = null;
  if (state.view === 'farm') renderFarm();
}
