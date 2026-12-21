/** FS农场网页 · 「我的背包」弹窗：现有背包与仓库栏位、槽位选择和常驻物品详情。 */
import { cropFruitName, cropName, fruitIcon, seedIcon, shopItemName, t, toolIcon, uiIcons } from './display.js';
import { getDisplay, state } from './state.js';
import { $, esc } from './ui-base.js';

const ATTRIBUTE_LABEL_KEYS = Object.freeze({
  staple: 'farm.inventoryAttributeStaple',
  fruit: 'farm.inventoryAttributeFruit',
  vegetable: 'farm.inventoryAttributeVegetable',
});

/** 由现有 farm.player/state.bootstrap 组装背包条目，不新增后端字段。 */
export function buildInventoryItems() {
  const p = state.farm?.player;
  if (!p) return [];
  const crops = state.bootstrap?.crops || [];
  const shopItems = state.bootstrap?.shopItems || [];
  const items = [];
  for (const [cropId, qty] of Object.entries(p.seeds || {})) {
    if (!(Number(qty) > 0)) continue;
    const crop = crops.find((c) => String(c.id) === String(cropId));
    const name = cropName(cropId);
    const minutes = (Array.isArray(crop?.growMinutes) ? crop.growMinutes : []).reduce((sum, n) => sum + Math.max(0, Number(n) || 0), 0);
    const description = [t('farm.inventoryDetailGrowsTo', { crop: name })];
    if (minutes > 0) description.push(t('farm.inventoryDetailGrowTime', { minutes }));
    items.push({ key: `seed:${cropId}`, kind: 'seed', label: t('farm.inventorySeed', { crop: name }), icon: seedIcon(cropId), qty: Number(qty) || 0, category: t('farm.inventoryCategorySeed'), description });
  }
  for (const food of Array.isArray(p.foodInventory) ? p.foodInventory : []) {
    const qty = Number(food.quantity) || 0;
    if (qty <= 0) continue;
    const qualityKey = String(food.qualityKey || 'normal');
    items.push({
      key: `food:${food.itemId}:${qualityKey}`, kind: 'food', label: String(food.name || ''), icon: String(food.icon || '') || uiIcons().fruitFallback || '', qty,
      category: t(food.edible ? 'farm.inventoryCategoryFood' : 'farm.inventoryCategoryIngredient'),
      description: [String(food.description || '')].filter(Boolean),
      edible: !!food.edible, itemId: String(food.itemId || ''),
      qualityKey, qualityName: String(food.qualityName || ''), qualityColorName: String(food.qualityColorName || ''), qualityColor: String(food.qualityColor || ''),
    });
  }
  for (const [itemId, qty] of Object.entries(p.tools || {})) {
    if (!(Number(qty) > 0)) continue;
    const shopItem = shopItems.find((it) => String(it.id) === String(itemId));
    const name = shopItem?.name || shopItemName(itemId);
    items.push({ key: `tool:${itemId}`, kind: 'tool', label: name, icon: toolIcon(itemId), qty: Number(qty) || 0, category: t('farm.inventoryCategoryTool'), description: [String(shopItem?.description || '')].filter(Boolean) });
  }
  for (const [cropId, qty] of Object.entries(p.crops || {})) {
    if (!(Number(qty) > 0)) continue;
    const crop = crops.find((c) => String(c.id) === String(cropId));
    const name = cropFruitName(cropId);
    const attrs = (Array.isArray(crop?.attributes) ? crop.attributes : []).map((a) => t(ATTRIBUTE_LABEL_KEYS[a] || '', '') || String(a));
    const description = [t('farm.inventoryDetailAttributes', { attributes: attrs.length ? attrs.join('、') : t('farm.inventoryAttributeNone') })];
    if (Number(crop?.harvestAmount) > 0) description.push(t('farm.inventoryDetailHarvestAmount', { quantity: Math.max(0, Math.trunc(Number(crop.harvestAmount))) }));
    items.push({ key: `harvest:${cropId}`, kind: 'harvest', label: t('farm.inventoryWarehouse', { crop: name }), icon: fruitIcon(cropId), qty: Number(qty) || 0, category: t('farm.inventoryCategoryHarvest'), description });
  }
  return items;
}

function inventoryDetailHtml(item) {
  if (!item) return `<h4>${esc(t('farm.inventoryDetailTitle'))}</h4><p class="inventory-detail-empty">${esc(t('farm.inventoryUnselected'))}</p>`;
  const desc = (item.description || []).length
    ? item.description.map((line) => `<p>${esc(line)}</p>`).join('')
    : '<p class="muted">—</p>';
  const qualityColor = /^#[0-9a-fA-F]{3,8}$/.test(item.qualityColor || '') ? item.qualityColor : '';
  const nameStyle = qualityColor ? ` style="color:${qualityColor}"` : '';
  const qualityLine = item.edible && item.qualityName
    ? `<div class="inventory-detail-quality">品质：<strong class="has-quality-text"${nameStyle}>${esc(item.qualityName)}（${esc(item.qualityColorName)}）</strong></div>`
    : '';
  return `<h4>${esc(t('farm.inventoryDetailTitle'))}</h4>
    <div class="inventory-detail-head">
      <div class="inventory-detail-icon"><img src="${esc(item.icon)}" alt="" /></div>
      <div class="inventory-detail-name${qualityColor ? ' has-quality-text' : ''}"${nameStyle}>${esc(item.label)}</div>
    </div>
    ${qualityLine}
    <dl class="inventory-detail-meta">
      <div><dt>${esc(t('farm.inventoryDetailCategory'))}</dt><dd>${esc(item.category)}</dd></div>
      <div><dt>${esc(t('farm.inventoryDetailQty'))}</dt><dd>×${esc(item.qty)}</dd></div>
    </dl>
    <div class="inventory-detail-desc"><h5>${esc(t('farm.inventoryDetailDescription'))}</h5>${desc}</div>
    ${item.edible ? `<div class="inventory-detail-actions"><button class="btn btn-primary btn-sm" type="button" data-eat-inventory-item="${esc(item.itemId)}" data-eat-inventory-quality="${esc(item.qualityKey)}">${esc(t('farm.foodEatButton'))}</button></div>` : ''}`;
}

/** 按弹窗左栏实际可用宽高铺满完整行列：宽度决定列数，剩余高度决定行数；物品超过容量时按完整行扩展（左栏可滚动）。 */
function fittingInventorySlots(grid, itemCount) {
  const fallbackCols = 11;
  if (!grid || typeof getComputedStyle !== 'function' || !(Number(grid.clientWidth) > 0) || !(Number(grid.clientHeight) > 0)) {
    return { cols: fallbackCols, slotCount: Math.max(Number(getDisplay('farm.inventorySlotCount', 0)) || 0, itemCount, 1) };
  }
  const style = getComputedStyle(grid);
  const columnGap = Math.max(0, parseFloat(style.columnGap || style.gap) || 0);
  const rowGap = Math.max(0, parseFloat(style.rowGap || style.gap) || 0);
  const padX = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
  const padY = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
  const contentWidth = Math.max(0, Number(grid.clientWidth) - padX);
  const contentHeight = Math.max(0, Number(grid.clientHeight) - padY);
  const minSlot = 46;
  const cols = Math.max(1, Math.floor((contentWidth + columnGap) / (minSlot + columnGap)));
  const slotSize = Math.max(1, (contentWidth - columnGap * (cols - 1)) / cols);
  const fitRows = Math.max(1, Math.floor((contentHeight + rowGap) / (slotSize + rowGap)));
  const itemRows = Math.max(1, Math.ceil(Math.max(0, itemCount) / cols));
  const rows = Math.max(fitRows, itemRows);
  return { cols, slotCount: cols * rows };
}

export function renderInventoryModal() {
  const modal = $('#inventoryModal');
  if (!modal) return;
  modal.hidden = !state.inventoryModalOpen;
  if (!state.inventoryModalOpen) return;
  const items = buildInventoryItems();
  if (state.inventorySelectedKey && !items.some((item) => item.key === state.inventorySelectedKey)) state.inventorySelectedKey = '';
  const selected = items.find((item) => item.key === state.inventorySelectedKey) || null;
  const totalQty = items.reduce((sum, item) => sum + item.qty, 0);
  const grid = $('#inventoryModalGrid');
  const layout = fittingInventorySlots(grid, items.length);
  const slotCount = layout.slotCount;
  if (grid?.style) grid.style.gridTemplateColumns = `repeat(${layout.cols}, minmax(0, 1fr))`;
  const slots = [];
  for (let i = 0; i < slotCount; i++) {
    const item = items[i];
    if (!item) { slots.push('<div class="mc-slot is-empty" aria-hidden="true"></div>'); continue; }
    const active = item.key === state.inventorySelectedKey;
    const title = `${item.label} ×${item.qty}`;
    const qualityColor = item.edible && /^#[0-9a-fA-F]{3,8}$/.test(item.qualityColor || '') ? item.qualityColor : '';
    const qualityStyle = qualityColor ? ` style="--quality-color:${qualityColor}"` : '';
    slots.push(`<button class="mc-slot is-filled is-${item.kind}${qualityColor ? ' has-quality' : ''}${active ? ' is-selected' : ''}" type="button" data-inventory-key="${esc(item.key)}" title="${esc(title)}" aria-label="${esc(title)}" aria-pressed="${active ? 'true' : 'false'}"${qualityStyle}>
      <img class="mc-slot-icon" src="${esc(item.icon)}" alt="" />
      <span class="mc-slot-count">${esc(item.qty)}</span>
    </button>`);
  }
  const stats = $('#inventoryModalStats');
  if (stats) stats.textContent = `共 ${items.length} 种 / ${totalQty} 件`;
  if (grid) grid.innerHTML = slots.join('');
  const empty = $('#inventoryModalEmpty');
  if (empty) { empty.hidden = items.length > 0; empty.textContent = items.length ? '' : t('farm.inventoryEmpty'); }
  const detail = $('#inventoryModalDetail');
  if (detail) detail.innerHTML = inventoryDetailHtml(selected);
}

export function openInventoryModal() {
  if (!state.farm?.player) return;
  if (!state.inventoryModalOpen) state.inventorySelectedKey = '';
  state.inventoryModalOpen = true;
  renderInventoryModal();
}

export function closeInventoryModal() {
  state.inventoryModalOpen = false;
  state.inventorySelectedKey = '';
  const modal = $('#inventoryModal');
  if (modal) modal.hidden = true;
}

export function selectInventoryItem(key) {
  state.inventorySelectedKey = String(key || '');
  renderInventoryModal();
}
