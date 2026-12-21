/** FS农场网页 · 供销社分类商品视图。 */
import { shopItemIcon, t } from './display.js';
import { state } from './state.js';
import { $, $$, esc } from './ui-base.js';
export function renderShop() {
  const list = $('#shopList');
  if (!state.bootstrap) return;
  $$('#shopTabs .seg-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.category === state.shopCategory));
  const land = state.farm?.land || state.bootstrap.lands?.find((l) => l.key === state.farm?.player?.land) || null;
  const hintEl = $('#shopLandHint');
  if (hintEl) {
    const hint = land?.shopHint || '';
    hintEl.textContent = hint;
    hintEl.hidden = !hint;
  }
  const discountNote = (item) => {
    if (!item.discounted) return '';
    const orig = [];
    if (Number(item.originalPrice) > 0) orig.push(t('shop.priceSeniority', { price: item.originalPrice }));
    if (Number(item.originalJishiPrice) > 0) orig.push(t('shop.priceJishi', { price: item.originalJishiPrice }));
    const label = item.discountLabel || t('shop.discountGeneric', { pct: Number(item.discountPct) || 0 });
    return `<span class="shop-origin-price">${esc(t('shop.original', { prices: orig.join(t('shop.priceJoin')), label }))}</span>`;
  };
  const stockLimitText = (item) => {
    const stockText = item.stock == null ? t('shop.stockUnlimited') : t('shop.stockCount', { n: item.stock });
    const limitText = item.perUserLimit == null
      ? t('shop.limitUnlimited')
      : t('shop.limitPerUser', { n: item.perUserLimit, reset: item.limitResetHours > 0 ? t('shop.limitReset', { hours: item.limitResetHours }) : t('shop.limitPermanent') });
    return `${stockText}${t('shop.metaJoin')}${limitText}`;
  };
  const items = state.bootstrap.shopItems.filter((i) => i.category === state.shopCategory && i.enabled !== false);
  if (!items.length) { list.innerHTML = `<div class="panel">${esc(t('shop.emptyCategory'))}</div>`; return; }
  const p = state.farm?.player;
  list.innerHTML = items.map((item) => {
    let thumb = '';
    let sub = '';
    let desc = '';
    let meta = '';
    let action = '';
    if (item.category === 'SEED') {
      const crop = state.bootstrap.crops.find((c) => c.id === item.cropId);
      thumb = `<span class="tool-thumb"><img src="${shopItemIcon(item)}" alt="" /></span>`;
      sub = t('shop.seedSub');
      desc = t('shop.seedGrow', { crop: crop?.name || item.description || t('shop.unknownCrop') });
      const seedPrices = [];
      if (item.price > 0) seedPrices.push(t('shop.priceSeniority', { price: item.price }));
      if (item.jishiPrice > 0) seedPrices.push(t('shop.priceJishi', { price: item.jishiPrice }));
      meta = `<span class="shop-price">${item.techFree ? '免费' : seedPrices.length ? seedPrices.join(t('shop.priceJoin')) : t('shop.priceNone')}</span>${discountNote(item)}<span>${stockLimitText(item)}</span>`;
      if (item.techLocked === true) {
        desc = `${desc} <span class="shop-locked-note">${esc(item.techLockMessage || '需解锁「土地改造 · 园艺爱好者 Ⅰ」')}</span>`;
        action = `<button class="btn btn-primary" type="button" disabled data-tech-locked="true">${esc(item.techLockMessage || '需解锁「土地改造 · 园艺爱好者 Ⅰ」')}</button>`;
      } else {
        action = `<button class="btn btn-primary" type="button" data-shop-action="buy" data-item="${esc(item.id)}">${esc(t('shop.buy'))}</button>`;
      }
    } else if (item.category === 'FARM_TOOL') {
      const kindLabel = item.toolKindLabel || t('shop.kindFallback');
      thumb = `<span class="tool-thumb"><img src="${shopItemIcon(item)}" alt="" /></span>`;
      sub = t('shop.toolSub', { kind: kindLabel });
      desc = esc(item.description || '');
      const prices = [];
      if (item.price > 0) prices.push(t('shop.priceSeniority', { price: item.price }));
      if (item.jishiPrice > 0) prices.push(t('shop.priceJishi', { price: item.jishiPrice }));
      meta = `<span class="shop-price">${item.techFree ? '免费' : prices.length ? prices.join(t('shop.priceJoin')) : t('shop.priceNone')}</span>${discountNote(item)}<span>${stockLimitText(item)}</span>`;
      const landLocked = item.landLocked === true || (item.redLandOnly === true && land?.key !== 'red_land');
      action = landLocked
        ? `<button class="btn btn-primary" type="button" disabled data-land-locked="true">${esc(t('shop.redLandExclusive'))}</button>`
        : `<button class="btn btn-primary" type="button" data-shop-action="buy" data-item="${esc(item.id)}">${esc(t('shop.buy'))}</button>`;
    } else if (item.category === 'FARM_FOOD') {
      thumb = `<span class="tool-thumb"><img src="${shopItemIcon(item)}" alt="" /></span>`;
      sub = '食材采购';
      desc = esc(item.description || '可放入农场作坊工作站，效果等同于作物果实');
      const foodPrices = [];
      if (item.price > 0) foodPrices.push(t('shop.priceSeniority', { price: item.price }));
      if (item.jishiPrice > 0) foodPrices.push(t('shop.priceJishi', { price: item.jishiPrice }));
      meta = `<span class="shop-price">${item.techFree ? '免费' : foodPrices.length ? foodPrices.join(t('shop.priceJoin')) : t('shop.priceNone')}</span>${discountNote(item)}<span>${stockLimitText(item)}</span>`;
      action = `<button class="btn btn-primary" type="button" data-shop-action="buy" data-item="${esc(item.id)}">${esc(t('shop.buy'))}</button>`;
    } else if (item.category === 'FARM_RECYCLE') {
      thumb = `<span class="tool-thumb"><img src="${shopItemIcon(item)}" alt="" /></span>`;
      sub = t('shop.recycleSub');
      desc = esc(t('shop.demand', { cost: item.costText || t('shop.unconfiguredCost') }));
      const reward = Number(item.rewardSeniority) > 0
        ? t('shop.rewardSeniority', { seniority: item.rewardSeniority })
        : t('shop.rewardTitle', { title: item.rewardTitle || t('shop.permanentTitle') });
      meta = `<span class="shop-price">${esc(reward)}</span><span>${stockLimitText(item)}</span>`;
      action = `<button class="btn" type="button" data-shop-action="recycle" data-item="${esc(item.id)}">${esc(t('shop.recycle'))}</button>`;
    }
    return `<article class="shop-card">
      <div class="shop-card-head">${thumb}<div><div class="shop-card-title">${esc(item.name)}</div><div class="shop-card-sub">${sub}</div></div></div>
      <div class="shop-desc">${desc}</div>
      <div class="shop-meta">${meta}</div>
      <div class="btn-row">${action}</div>
    </article>`;
  }).join('');
}
