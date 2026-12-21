/** FS农场网页 · 单次与批量购买/回收动作。 */
import { t } from './display.js';
import { askConfirm, openModal, toast } from './feedback.js';
import { api } from './http.js';
import { setBusy } from './render-shell.js';
import { renderShop } from './render-shop.js';
import { renderVisit } from './render-visit.js';
import { state } from './state.js';
import { refreshActiveVisitKeepState, refreshBootstrapAndFarm } from './sync.js';
export async function shopRequest(action, itemId, quantity) {
  if (state.busy) return;
    setBusy(true);
  try {
    const endpoint = action === 'recycle' ? '/FSfarm/api/shop/recycle' : '/FSfarm/api/shop/buy';
    const body = { userId: state.userId, itemId };
    if (quantity !== undefined) body.quantity = quantity;
    const res = await api(endpoint, { method: 'POST', body });
    toast(res.message);
    // 单路刷新并合并并发刷新：先给后端单线程 D1 减负，再同步当前拜访。
    await refreshBootstrapAndFarm();
    // 先同步新购工具/肥料到同一活动拜访，再重绘；选中的地块与剩余额度保持不变（额度以服务端返回为准）。
    await refreshActiveVisitKeepState();
  } catch (e) { toast(e.message, true); }
  finally { setBusy(false); }
}

export async function handleShopAction(action, itemId) {
  if (state.busy) return;
  const item = state.bootstrap?.shopItems?.find((i) => String(i.id) === String(itemId));
  if (!item) return;
  const landKey = state.farm?.land?.key || state.farm?.player?.land || '';
  if (item.landLocked === true || (item.redLandOnly === true && landKey !== 'red_land')) return;
  if (item.techLocked === true) { toast(item.techLockMessage || '需解锁「土地改造 · 园艺爱好者 Ⅰ」', true); return; }
  const needsQuantity = item.category === 'SEED'
    || (item.category === 'FARM_TOOL' && item.toolKind === 'FERTILIZER')
    || item.category === 'FARM_RECYCLE'
    || item.category === 'FARM_FOOD';
  if (!needsQuantity) {
    await shopRequest(action, item.id);
    return;
  }
  setBusy(true);
  let quantity = null;
  try {
    const recycle = item.category === 'FARM_RECYCLE';
    const raw = await openModal({
      title: t(recycle ? 'shop.quantity.recycleTitle' : 'shop.quantity.buyTitle', { name: item.name }),
      text: t(recycle ? 'shop.quantity.recycleHint' : 'shop.quantity.buyHint'),
      input: true,
      placeholder: t('shop.quantity.placeholder'),
      confirmText: t(recycle ? 'shop.quantity.recycleConfirm' : 'shop.quantity.confirm'),
      cancelText: t('common.cancel'),
    });
    if (raw === null || raw === undefined) return;
    const value = String(raw).trim();
    if (!/^(all|[1-9]\d*)$/i.test(value)) {
      toast(t('shop.quantity.invalid'), true);
      return;
    }
    quantity = value;
  } finally {
    setBusy(false);
  }
  if (quantity !== null && String(quantity).toLowerCase() === 'all' && action !== 'recycle') {
    setBusy(true);
    let confirmed = false;
    try {
      confirmed = await askConfirm('确认全部购买', '数量为 all 时将按当前余额、库存和限购允许的最大数量成交，确定继续？', '确认购买');
    } finally {
      setBusy(false);
    }
    if (!confirmed) return;
    await shopRequest(action, item.id, quantity);
  } else if (quantity !== null) await shopRequest(action, item.id, quantity);
}
