/** FS农场网页 · 农贸市场：资历购买/以物换物/我的挂单，发布与接受挂单。 */
import { t } from './display.js';
import { toast } from './feedback.js';
import { api } from './http.js';
import { state } from './state.js';
import { $, esc } from './ui-base.js';

let marketLoadSeq = 0;
const KINDS = [['', '全部分类'], ['harvest', '仓库果实'], ['workshop', '作坊产品'], ['food', '食物'], ['ingredient', '食材'], ['prop', '道具'], ['tool', '隐藏农具'], ['golden_statue', '金巨大化雕像'], ['gigantamax_statue', '极巨化雕像']];
const STATUS_LABEL = { active: '挂单中', sold: '已售出/已成交', cancelled: '已下架', expired: '已过期' };

/** 宣传语安全基础Markdown：仅粗体/**、斜体/*、删除线/~~、行内代码/`；HTML先转义，其余原样文本。 */
function renderSloganInline(escapedLine) {
  const tokens = [];
  let out = String(escapedLine || '').replace(/`([^`\n]+)`/g, (_, code) => {
    tokens.push(`<code>${code}</code>`);
    return `\u0000${tokens.length - 1}\u0000`;
  });
  out = out.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
  out = out.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
  out = out.replace(/\u0000(\d+)\u0000/g, (_, i) => tokens[Number(i)] || '');
  return out;
}
export function renderSloganMarkdown(text) {
  return String(text || '').replace(/\r\n?/g, '\n').split('\n').map((line) => renderSloganInline(esc(line))).join('<br>');
}
function sloganCharCount(text) { return Array.from(String(text || '').replace(/\r\n?/g, '\n').trim()).length; }

export function renderMarket() {
  const root = $('#view-market');
  if (!root) return;
  if (!state.market && !state.marketLoading && !state.marketError) { void loadMarket(); }
  const title = t('nav.market') || '农贸市场';
  if (!state.market) {
    root.innerHTML = `<div class="section-head"><div><h2>${esc(title)}</h2><p class="section-sub">玩家自由上架供销社未出售的物品：资历购买或以物换物。</p></div></div>
      <div class="panel market-state-panel">${state.marketError ? `<p class="market-error">${esc(state.marketError)}</p><button class="btn btn-sm" type="button" data-market-refresh>重新加载</button>` : '<p class="muted">市场加载中…</p>'}</div>`;
    return;
  }
  const data = state.market;
  const tab = state.marketTab;
  const sellable = Array.isArray(data.sellableItems) ? data.sellableItems : [];
  const catalog = Array.isArray(data.catalog) ? data.catalog : [];
  if (!sellable.some((i) => i.key === state.marketOfferKey)) state.marketOfferKey = sellable[0]?.key || '';
  if (!catalog.some((i) => i.key === state.marketWantKey)) state.marketWantKey = catalog[0]?.key || '';
  const mode = state.marketFormMode === 'barter' ? 'barter' : 'seniority';
  const optionLabel = (i) => `[${i.category}] ${i.name}${i.kind === 'food' && i.qualityName ? `·${i.qualityName}（${i.qualityColorName}）` : ''}`;
  const offerOptions = sellable.length ? sellable.map((i) => `<option value="${esc(i.key)}"${i.key === state.marketOfferKey ? ' selected' : ''}>${esc(optionLabel(i))} · 库存${esc(i.quantity)}</option>`).join('') : '<option value="">没有可上架的库存物品</option>';
  const wantOptions = catalog.map((i) => `<option value="${esc(i.key)}"${i.key === state.marketWantKey ? ' selected' : ''}>${esc(optionLabel(i))}</option>`).join('');
  const formHtml = state.marketFormOpen ? `<div class="market-publish-form">
      <label>交易模式<select data-market-field="mode"><option value="seniority"${mode === 'seniority' ? ' selected' : ''}>资历出售</option><option value="barter"${mode === 'barter' ? ' selected' : ''}>以物换物</option></select></label>
      <label>上架物品<select data-market-field="offer">${offerOptions}</select></label>
      <label>上架数量<input data-market-field="quantity" type="number" min="1" max="999" step="1" value="${esc(state.marketQuantity)}" /></label>
      ${mode === 'seniority'
        ? `<label>资历单价/个<input data-market-field="price" type="number" min="1" max="1000000" step="1" value="${esc(state.marketUnitPrice)}" /></label>`
        : `<label>想换物品<select data-market-field="want">${wantOptions}</select></label>
           <label>想换数量<input data-market-field="wantQuantity" type="number" min="1" max="999" step="1" value="${esc(state.marketWantQuantity)}" /></label>`}
      <button class="btn btn-primary" type="button" data-market-submit ${state.marketSubmitting || !sellable.length ? 'disabled' : ''}>${state.marketSubmitting ? '提交中…' : '发布挂单'}</button>
    </div>
    <p class="market-fee-hint">资历挂单：上架时向卖家收整单标价1%（最低1资历），成交时再收本次成交额5%（最低1资历）；买家只支付标价。以物换物：发布时向卖家收5资历，成交不再收费、整单交换。所有挂单24小时到期自动下架退回托管物；取消/到期不退上架费。</p>` : '';
  const kindOptions = KINDS.map(([v, label]) => `<option value="${esc(v)}"${String(state.marketKind || '') === v ? ' selected' : ''}>${esc(label)}</option>`).join('');
  const sloganDraft = String(state.marketSloganDraft || '');
  const sloganCount = sloganCharCount(sloganDraft);
  const sloganTooLong = sloganCount > 200;
  const sloganEditor = state.marketSloganOpen ? `<div class="panel market-slogan-editor">
      <div class="market-publish-head"><div><h3>编辑我的宣传语</h3><p class="section-sub">宣传语会显示在农贸市场你的每个挂单卖家信息旁；为空时隐藏。支持 **粗体**、*斜体*、~~删除线~~、行内代码（反引号包裹）、换行；不支持链接/图片/HTML。</p></div><button class="btn btn-ghost btn-sm" type="button" data-market-slogan-toggle>关闭</button></div>
      <div class="market-slogan-editor-grid">
        <div class="market-slogan-editor-col"><label class="market-slogan-label">我的宣传语（最多200字符）<textarea data-market-slogan-input rows="4" placeholder="支持 **粗体**、*斜体*、~~删除线~~、行内代码（反引号包裹）；换行保留">${esc(sloganDraft)}</textarea></label><div class="market-slogan-editor-foot"><span data-market-slogan-count class="market-slogan-count${sloganTooLong ? ' is-over' : ''}">${esc(sloganCount)}/200</span><button class="btn btn-primary btn-sm" type="button" data-market-slogan-save ${state.marketSloganSaving || sloganTooLong ? 'disabled' : ''}>${state.marketSloganSaving ? '保存中…' : '保存宣传语'}</button></div></div>
        <div class="market-slogan-preview"><div class="market-slogan-preview-label">实时预览</div><div class="market-slogan-preview-body" data-market-slogan-preview>${sloganDraft.trim() ? renderSloganMarkdown(sloganDraft) : '<span class="muted">（空宣传语不会显示）</span>'}</div></div>
      </div>
    </div>` : '';
  const listings = Array.isArray(data.listings) ? data.listings : [];
  const cards = listings.length ? listings.map(renderListingCard).join('') : `<div class="market-empty panel">${tab === 'mine' ? '还没有挂单' : '当前没有符合条件的挂单'}</div>`;
  root.innerHTML = `<div class="market-page">
    <div class="section-head market-head">
      <div><h2>${esc(title)}</h2><p class="section-sub">玩家自由上架供销社未出售的物品：资历购买或以物换物。</p></div>
      <div class="market-head-side"><span class="stat-chip">当前资历 <strong>${esc(data.balance)}</strong></span><button class="btn btn-sm" type="button" data-market-slogan-toggle>编辑我的宣传语</button><button class="btn btn-ghost btn-sm" type="button" data-market-refresh>${state.marketLoading ? '刷新中…' : '刷新'}</button></div>
    </div>
    ${sloganEditor}
    <div class="panel market-publish">
      <div class="market-publish-head"><div><h3>发布挂单</h3><p class="section-sub">上架即从背包扣入市场托管；每人最多20个活跃挂单，数量1~999，资历单价1~1,000,000整数。</p></div><button class="btn btn-sm ${state.marketFormOpen ? 'btn-ghost' : 'btn-primary'}" type="button" data-market-toggle>${state.marketFormOpen ? '收起' : '发布挂单'}</button></div>
      ${formHtml}
    </div>
    <div class="market-toolbar">
      <div class="market-tabs" role="tablist">
        <button class="seg-btn${tab === 'seniority' ? ' is-active' : ''}" type="button" data-market-tab="seniority">资历购买</button>
        <button class="seg-btn${tab === 'barter' ? ' is-active' : ''}" type="button" data-market-tab="barter">以物换物</button>
        <button class="seg-btn${tab === 'mine' ? ' is-active' : ''}" type="button" data-market-tab="mine">我的挂单（${Number(data.settings?.maxActive || 20)}单上限）</button>
      </div>
      <div class="market-filters"><select data-market-filter-kind aria-label="分类">${kindOptions}</select><input data-market-search type="search" placeholder="搜索物品名/想换物品" value="${esc(state.marketQuery || '')}" /><button class="btn btn-sm" type="button" data-market-search-submit>搜索</button></div>
    </div>
    <div class="market-listings" data-market-results>${cards}</div>
  </div>`;
}

function safeColor(color) { return /^#[0-9a-fA-F]{3,8}$/.test(String(color || '')) ? String(color) : ''; }
function qualityBadge(obj) {
  if (!obj || !obj.qualityName) return '';
  const c = safeColor(obj.qualityColor);
  return `<span class="market-quality"${c ? ` style="color:${c};border-color:${c}"` : ''}>${esc(obj.qualityName)}（${esc(obj.qualityColorName || '')}）</span>`;
}
function itemVisual(item) {
  const c = item.kind === 'food' ? safeColor(item.qualityColor) : '';
  return `<div class="market-item-icon"${c ? ` style="border-color:${c}"` : ''}><img src="${esc(item.icon || '/FSfarm/assets/tools/backpack_pixel.png')}" alt="" /></div><div class="market-item-info"><h4>${esc(item.name || '')}</h4>${qualityBadge(item)}<div class="market-item-sub">${esc(item.category || '')}${item.quality ? '' : ''}</div></div>`;
}
function formatRemain(ms) {
  const mins = Math.max(0, Math.ceil((Number(ms) || 0) / 60000));
  if (!mins) return '已到期';
  if (mins >= 60) return `${Math.floor(mins / 60)}小时${mins % 60 ? `${mins % 60}分钟` : ''}`;
  return `${mins}分钟`;
}
function renderListingCard(l) {
  const mine = !!l.isMine;
  const status = l.status || 'active';
  const active = status === 'active' && (Number(l.remainingMs) > 0 || mine);
  const actions = [];
  if (l.mode === 'seniority' && active && !mine) {
    actions.push(`<div class="market-buy-row"><input type="number" min="1" max="${esc(l.remainingQuantity)}" step="1" value="1" data-market-buy-qty="${esc(l.id)}" aria-label="购买数量" /><button class="btn btn-primary btn-sm" type="button" data-market-buy="${esc(l.id)}">购买</button></div>`);
  } else if (l.mode === 'barter' && active && !mine) {
    actions.push(`<button class="btn btn-primary btn-sm" type="button" data-market-barter="${esc(l.id)}">接受交换</button>`);
  }
  if (mine && active) actions.push(`<button class="btn btn-ghost btn-sm" type="button" data-market-cancel="${esc(l.id)}">下架退回</button>`);
  const price = l.mode === 'seniority'
    ? `<div class="market-price"><strong>${esc(l.unitPrice)}</strong> 资历 / 个</div><div class="market-sub">剩余 ${esc(l.remainingQuantity)} / ${esc(l.quantity)} 个</div>`
    : `<div class="market-barter-offer"><span>给出 ${esc(l.name)}${l.qualityName ? `（${esc(l.qualityName)}）` : ''} ×${esc(l.remainingQuantity)}</span><span class="market-want">想换 ${esc(l.want?.name || '')}${l.want?.qualityName ? `（${esc(l.want.qualityName)}）` : ''} ×${esc(l.want?.quantity || 0)}</span></div>`;
  const sellerSlogan = l.sellerSlogan ? `<div class="market-slogan"><span class="market-slogan-label-inline">宣传语</span><span class="market-slogan-rendered">${renderSloganMarkdown(l.sellerSlogan)}</span></div>` : '';
  return `<article class="market-listing${mine ? ' is-mine' : ''}${active ? '' : ' is-ended'}">
    <div class="market-listing-main">${itemVisual(l)}${price}</div>
    <div class="market-listing-meta"><div class="market-seller-col"><span class="market-seller">卖家 ${esc(l.sellerName || l.sellerId)}</span>${sellerSlogan}</div><span class="market-status">${mine ? esc(STATUS_LABEL[status] || status) : `剩余 ${formatRemain(l.remainingMs)}`}</span></div>
    ${actions.length ? `<div class="market-listing-actions">${actions.join('')}</div>` : ''}
  </article>`;
}

export async function loadMarket(clear = false) {
  const token = ++marketLoadSeq;
  if (clear) state.market = null;
  state.marketLoading = true;
  state.marketError = '';
  renderMarket();
  try {
    const qs = new URLSearchParams({ tab: state.marketTab, kind: state.marketKind || '', q: state.marketQuery || '' });
    const data = await api(`/FSfarm/api/market?${qs.toString()}`);
    if (token !== marketLoadSeq) return;
    state.market = data;
    const sellable = data.sellableItems || [];
    const catalog = data.catalog || [];
    if (!sellable.some((i) => i.key === state.marketOfferKey)) state.marketOfferKey = sellable[0]?.key || '';
    if (!catalog.some((i) => i.key === state.marketWantKey)) state.marketWantKey = catalog[0]?.key || '';
  } catch (e) {
    if (token !== marketLoadSeq) return;
    state.marketError = e?.message || '市场加载失败';
    state.market = null;
  } finally {
    if (token === marketLoadSeq) { state.marketLoading = false; renderMarket(); }
  }
}

function syncMarketField(target) {
  const field = target?.dataset?.marketField;
  if (!field) return;
  if (field === 'mode') state.marketFormMode = target.value === 'barter' ? 'barter' : 'seniority';
  else if (field === 'offer') state.marketOfferKey = target.value || '';
  else if (field === 'want') state.marketWantKey = target.value || '';
  else if (field === 'quantity') state.marketQuantity = target.value;
  else if (field === 'price') state.marketUnitPrice = target.value;
  else if (field === 'wantQuantity') state.marketWantQuantity = target.value;
}

async function postMarket(path, body, onSuccess) {
  if (state.marketSubmitting) return false;
  state.marketSubmitting = true;
  renderMarket();
  try {
    const res = await api(path, { method: 'POST', body });
    toast(res.message || '操作成功');
    if (onSuccess) onSuccess();
    await loadMarket(false);
    return true;
  } catch (e) {
    toast(e?.message || '操作失败', true);
    return false;
  } finally {
    state.marketSubmitting = false;
    renderMarket();
  }
}

async function submitMarketListing(root) {
  const mode = root.querySelector('[data-market-field="mode"]')?.value === 'barter' ? 'barter' : 'seniority';
  const offerKey = root.querySelector('[data-market-field="offer"]')?.value || '';
  const offer = (state.market?.sellableItems || []).find((i) => i.key === offerKey);
  if (!offer) { toast('请选择要上架且库存充足的物品', true); return; }
  const quantity = Number(root.querySelector('[data-market-field="quantity"]')?.value);
  const body = { mode, itemKind: offer.kind, itemRef: offer.ref, itemQuality: offer.quality || '', quantity };
  if (mode === 'seniority') {
    body.unitPrice = Number(root.querySelector('[data-market-field="price"]')?.value);
  } else {
    const wantKey = root.querySelector('[data-market-field="want"]')?.value || '';
    const want = (state.market?.catalog || []).find((i) => i.key === wantKey);
    if (!want) { toast('请选择想换的物品', true); return; }
    body.wantKind = want.kind; body.wantRef = want.ref; body.wantQuality = want.quality || ''; body.wantQuantity = Number(root.querySelector('[data-market-field="wantQuantity"]')?.value);
  }
  await postMarket('/FSfarm/api/market/create', body, () => { state.marketFormOpen = false; state.marketQuantity = '1'; state.marketWantQuantity = '1'; });
}

function updateSloganPreview(root, rawValue) {
  state.marketSloganDraft = rawValue;
  const count = sloganCharCount(rawValue);
  const counter = root.querySelector('[data-market-slogan-count]');
  if (counter) { counter.textContent = `${count}/200`; counter.classList.toggle('is-over', count > 200); }
  const preview = root.querySelector('[data-market-slogan-preview]');
  if (preview) preview.innerHTML = String(rawValue || '').trim() ? renderSloganMarkdown(rawValue) : '<span class="muted">（空宣传语不会显示）</span>';
  const save = root.querySelector('[data-market-slogan-save]');
  if (save) save.disabled = !!state.marketSloganSaving || count > 200;
}

async function saveMarketSlogan(root) {
  if (state.marketSloganSaving) return;
  const raw = String(root.querySelector('[data-market-slogan-input]')?.value ?? state.marketSloganDraft ?? '');
  const count = sloganCharCount(raw);
  if (count > 200) { toast('宣传语最多 200 个字符', true); return; }
  state.marketSloganDraft = raw;
  state.marketSloganSaving = true;
  renderMarket();
  try {
    const res = await api('/FSfarm/api/market/slogan', { method: 'POST', body: { slogan: raw } });
    toast(res.message || '宣传语已保存');
    if (state.market) state.market.mySlogan = String(res.slogan || '');
    state.marketSloganDraft = String(res.slogan || '');
    state.marketSloganOpen = false;
    await loadMarket(false);
  } catch (e) {
    toast(e?.message || '宣传语保存失败', true);
  } finally {
    state.marketSloganSaving = false;
    renderMarket();
  }
}

export function bindMarket() {
  const root = $('#view-market');
  if (!root) return;
  root.addEventListener('click', async (e) => {
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;
    const tab = target.closest('[data-market-tab]');
    if (tab) { state.marketTab = tab.dataset.marketTab || 'seniority'; state.marketKind = ''; state.marketQuery = ''; await loadMarket(true); return; }
    if (target.closest('[data-market-refresh]')) { await loadMarket(false); return; }
    if (target.closest('[data-market-slogan-toggle]')) { state.marketSloganOpen = !state.marketSloganOpen; if (state.marketSloganOpen) state.marketSloganDraft = String(state.market?.mySlogan || ''); renderMarket(); return; }
    if (target.closest('[data-market-slogan-save]')) { await saveMarketSlogan(root); return; }
    if (target.closest('[data-market-toggle]')) { state.marketFormOpen = !state.marketFormOpen; renderMarket(); return; }
    if (target.closest('[data-market-submit]')) { await submitMarketListing(root); return; }
    if (target.closest('[data-market-search-submit]')) { state.marketQuery = String(root.querySelector('[data-market-search]')?.value || '').trim(); await loadMarket(true); return; }
    const buy = target.closest('[data-market-buy]');
    if (buy) {
      const id = buy.dataset.marketBuy || '';
      const input = root.querySelector(`[data-market-buy-qty="${id}"]`);
      await postMarket('/FSfarm/api/market/buy', { listingId: Number(id), quantity: Number(input?.value || 0) });
      return;
    }
    const barter = target.closest('[data-market-barter]');
    if (barter) { await postMarket('/FSfarm/api/market/barter', { listingId: Number(barter.dataset.marketBarter) }); return; }
    const cancel = target.closest('[data-market-cancel]');
    if (cancel) { await postMarket('/FSfarm/api/market/cancel', { listingId: Number(cancel.dataset.marketCancel) }); return; }
  });
  root.addEventListener('input', (e) => {
    const target = e.target;
    if (!(target instanceof Element)) return;
    if (target.matches('[data-market-slogan-input]')) { updateSloganPreview(root, target.value); return; }
    syncMarketField(target);
  });
  root.addEventListener('change', async (e) => {
    const target = e.target;
    if (!(target instanceof Element)) return;
    if (target.matches('[data-market-filter-kind]')) { state.marketKind = target.value || ''; await loadMarket(true); return; }
    if (target.matches('[data-market-search]')) { state.marketQuery = String(target.value || '').trim(); await loadMarket(true); return; }
    if (target.matches('[data-market-field="mode"]')) { syncMarketField(target); renderMarket(); return; }
    syncMarketField(target);
  });
  root.addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter') return;
    const target = e.target;
    if (!(target instanceof Element)) return;
    if (target.matches('[data-market-search]')) { e.preventDefault(); state.marketQuery = String(target.value || '').trim(); await loadMarket(true); }
    else if (target.matches('[data-market-field="quantity"], [data-market-field="price"], [data-market-field="wantQuantity"]')) { e.preventDefault(); await submitMarketListing(root); }
  });
}
