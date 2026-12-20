/** FS农场网页 · 农场作坊：工作站解锁、雇工、原料栏位与加工任务。 */
import { api } from './http.js';
import { askConfirm, toast } from './feedback.js';
import { state } from './state.js';
import { $, esc } from './ui-base.js';

let workshopReloadTimer = null;

function wsText(key, fallback) {
  const v = (state.display && state.display.workshop && state.display.workshop[key]) || '';
  return typeof v === 'string' && v ? v : fallback;
}

function cropName(key) {
  return (state.bootstrap?.crops || []).find((c) => c.id === key)?.name || key;
}

function fmtSeconds(sec) {
  const s = Math.max(0, Math.ceil(Number(sec) || 0));
  if (s <= 0) return '可领取';
  if (s < 60) return `${s} 秒`;
  return `${Math.floor(s / 60)} 分 ${s % 60} 秒`;
}

function getWorkshopInputs(stationKey) {
  if (!state.workshopInputs || typeof state.workshopInputs !== 'object') state.workshopInputs = {};
  if (!Array.isArray(state.workshopInputs[stationKey])) state.workshopInputs[stationKey] = [{ cropKey: '', quantity: 1 }];
  return state.workshopInputs[stationKey];
}

function cropOptionsHtml(selected) {
  const crops = state.bootstrap?.crops || [];
  const first = `<option value="">选择作物果实</option>`;
  return first + crops.map((c) => `<option value="${esc(c.id)}"${c.id === selected ? ' selected' : ''}>${esc(c.name)}</option>`).join('');
}

function inputRowsHtml(stationKey) {
  const rows = getWorkshopInputs(stationKey);
  return rows.map((r, i) => `<div class="workshop-input-row">
    <select data-workshop-crop="${esc(stationKey)}" data-index="${i}" aria-label="原料作物果实">${cropOptionsHtml(r.cropKey || '')}</select>
    <input type="number" min="1" max="${state.workshop?.maxInputItems || 10}" step="1" value="${esc(String(r.quantity ?? 1))}" data-workshop-qty="${esc(stationKey)}" data-index="${i}" aria-label="原料数量" />
    <button type="button" class="btn btn-ghost btn-sm" data-workshop-remove-input="${esc(stationKey)}" data-index="${i}">移除</button>
  </div>`).join('');
}

function inputTotal(stationKey) {
  return getWorkshopInputs(stationKey).reduce((sum, r) => sum + (r.cropKey ? Math.max(0, Number(r.quantity) || 0) : 0), 0);
}

function stationRecipesHtml(station) {
  const recipes = station.discoveredRecipes || [];
  if (!recipes.length) return `<p class="workshop-recipe-unknown">配方还没发现。把作物果实放进原料栏位试试看吧。</p>`;
  return recipes.map((r) => {
    const ing = (r.ingredients || []).map((i) => `${esc(i.cropName)}果实×${esc(String(i.quantity))}`).join(' + ');
    const outs = (r.outputs || []).map((o) => `${esc(o.productName)} ${esc(String(o.probabilityPct))}%`).join(' · ');
    return `<div class="workshop-recipe"><span class="workshop-recipe-formula">${ing}</span><span class="workshop-recipe-arrow">→</span><span class="workshop-recipe-output">${outs}</span></div>`;
  }).join('');
}

function jobsHtml(stationKey) {
  const jobs = (state.workshop?.jobs || []).filter((j) => j.stationKey === stationKey);
  if (!jobs.length) return '';
  return `<div class="workshop-jobs">${jobs.map((j) => {
    const inputs = (j.inputs || []).map((i) => `${esc(i.cropName)}×${esc(String(i.quantity))}`).join(' + ');
    if (j.status === 'ready') {
      return `<div class="workshop-job is-ready"><span>可领取：${esc(j.result?.name || '产物')} ×${esc(String(j.result?.quantity || 1))}</span><button type="button" class="btn btn-primary btn-sm" data-workshop-claim="${j.id}">领取</button></div>`;
    }
    return `<div class="workshop-job"><span>加工中：${inputs} · 还需 <span data-workshop-finish="${Number(j.finishAt)}">${esc(fmtSeconds(j.remainingSeconds))}</span></span><button type="button" class="btn btn-ghost btn-sm" data-workshop-cancel="${j.id}">取消（不退原料）</button></div>`;
  }).join('')}</div>`;
}

function stationHtml(station) {
  const icon = station.icon ? `<img class="workshop-station-art" src="${esc(station.icon)}" alt="">` : '<div class="workshop-station-art workshop-station-art-fallback">作坊</div>';
  if (!station.unlocked) {
    return `<article class="workshop-station-card is-locked" data-station="${esc(station.stationKey)}">
      <div class="workshop-station-media">${icon}</div>
      <div class="workshop-station-body">
        <div class="workshop-station-head"><h3>${esc(station.name)}</h3><span class="workshop-station-badge">未解锁</span></div>
        <p class="workshop-station-desc">${esc(station.description)}</p>
        <div class="workshop-unlock-row"><span>解锁需要资历：<strong>${esc(String(station.unlockCostSeniority))}</strong></span><button type="button" class="btn btn-primary" data-workshop-unlock="${esc(station.stationKey)}">解锁工作站</button></div>
      </div>
    </article>`;
  }
  const total = inputTotal(station.stationKey);
  return `<article class="workshop-station-card is-unlocked" data-station="${esc(station.stationKey)}">
    <div class="workshop-station-media">${icon}</div>
    <div class="workshop-station-body">
      <div class="workshop-station-head"><h3>${esc(station.name)}</h3><span class="workshop-station-badge is-unlocked">已解锁</span></div>
      <p class="workshop-station-desc">${esc(station.description)}</p>
      <div class="workshop-recipes">${stationRecipesHtml(station)}</div>
      ${jobsHtml(station.stationKey)}
      <div class="workshop-slot">
        <div class="workshop-slot-head"><strong>原料栏位</strong><span class="workshop-slot-total">已放 ${total} / ${state.workshop?.maxInputItems || 10} 件</span></div>
        <div class="workshop-input-rows">${inputRowsHtml(station.stationKey)}</div>
        <div class="workshop-slot-actions"><button type="button" class="btn btn-ghost btn-sm" data-workshop-add-input="${esc(station.stationKey)}">＋ 添加一种原料</button><button type="button" class="btn btn-primary" data-workshop-start="${esc(station.stationKey)}">开始加工</button></div>
        <p class="workshop-slot-hint">最多放 10 件作物果实，可以混放多种。</p>
      </div>
    </div>
  </article>`;
}

function inventoryHtml() {
  const inv = state.workshop?.inventory || [];
  if (!inv.length) return `<p class="hint-line">还没有作坊产物。</p>`;
  return `<div class="workshop-inventory-list">${inv.map((p) => `<div class="workshop-inventory-item">${p.icon ? `<img src="${esc(p.icon)}" alt="">` : `<span class="workshop-inventory-placeholder">${esc(String(p.name || '？').slice(0, 2))}</span>`}<span>${esc(p.name)} ×${esc(String(p.quantity))}</span>${Array.isArray(p.tags) && p.tags.includes('production_goods') ? '<span class="workshop-production-tag">生产制品</span>' : ''}</div>`).join('')}</div>`;
}

export function renderWorkshop() {
  const root = $('#workshopRoot');
  if (!root) return;
  if (!state.workshop) {
    root.innerHTML = state.workshopError
      ? `<div class="tech-tree-load-error"><p>${esc(wsText('loadingFailed', '农场作坊加载失败：{message}').replace('{message}', state.workshopError))}</p><button type="button" class="btn" data-workshop-refresh>重试</button></div>`
      : `<p class="hint-line">${esc(wsText('loading', '农场作坊加载中…'))}</p>`;
    if (!state.workshopLoading && !state.workshopError) void loadWorkshop();
    return;
  }
  const w = state.workshop.workers || {};
  const workerBar = `<section class="workshop-worker-bar panel">
    <div class="workshop-worker-copy"><strong>作坊雇工</strong><span>${esc(String(w.count ?? 0))} / ${esc(String(w.max ?? 0))} 名</span><span>空闲 ${esc(String(w.free ?? 0))} 名</span></div>
    <button type="button" class="btn ${w.canHire ? 'btn-primary' : 'btn-ghost'}" data-workshop-hire ${w.canHire ? '' : 'disabled'}>雇佣 1 名雇工（${esc(String(w.hireCost ?? 500))} 资历）</button>
    <p class="workshop-worker-hint">每名雇工同一时间只能做 1 次加工；最多 ${esc(String(w.max ?? 5))} 名。</p>
  </section>`;
  root.innerHTML = `<div class="workshop-page">
    ${workerBar}
    ${state.workshopError ? '<p role="alert">刷新失败，请点击刷新作坊核对任务状态。</p>' : ''}
    <p>不可描述的食物、洗脚用红酒、满山红葡萄酒和1944+82年拉菲领取后直接放入道具背包，其余酒类保存在作坊。</p>
    ${[...new Set((state.workshop.jobs || []).map(j => j.stationKey))]
      .filter(key => !state.workshop.stations.some(s => s.stationKey === key && s.unlocked))
      .map(key => '<section class="panel"><h3>已停用工作站的任务</h3>' + jobsHtml(key) + '</section>').join('')}
    <section class="workshop-inventory-panel panel"><h3>作坊产物库存</h3>${inventoryHtml()}</section>
    <div class="workshop-station-list">${(state.workshop.stations || []).map(stationHtml).join('')}</div>
    <div class="workshop-foot"><button type="button" class="btn btn-ghost btn-sm" data-workshop-refresh>刷新作坊</button></div>
  </div>`;
  scheduleWorkshopReload();
}

function scheduleWorkshopReload() {
  if (workshopReloadTimer) { clearTimeout(workshopReloadTimer); workshopReloadTimer = null; }
  if (state.view !== 'workshop' || !state.workshop) return;
  const tick = () => {
    if (state.view !== 'workshop' || !state.workshop || state.workshopError) return;
    const remaining = document.querySelectorAll('[data-workshop-finish]');
    if (!remaining.length) return;
    let done = false;
    for (const el of remaining) {
      const seconds = Math.ceil((Number(el.dataset.workshopFinish) - (Date.now() + workshopOffset)) / 1000);
      el.textContent = fmtSeconds(Math.max(0, seconds));
      if (seconds <= 0) done = true;
    }
    if (done && !workshopBusy && !state.workshopLoading) { void loadWorkshop(); return; }
    workshopReloadTimer = setTimeout(tick, 1000);
  };
  tick();
}

let workshopOffset = 0;
let workshopBusy = false;
function setWorkshop(data) {
  workshopOffset = (Number(data.now) || Date.now()) - Date.now();
  state.workshopError = '';
  state.workshop = data;
}

export async function loadWorkshop() {
  if (state.workshopLoading || workshopBusy) return;
  state.workshopLoading = true;
  state.workshopError = '';
  try { setWorkshop(await api('/FSfarm/api/workshop')); }
  catch (e) { state.workshopError = e.message || '加载失败'; }
  state.workshopLoading = false;
  if (state.view === 'workshop') renderWorkshop();
}

function acceptWorkshopResponse(res) {
  if (res?.state) setWorkshop(res.state);
  if (state.farm?.player && state.workshop) state.farm.player.seniority = state.workshop.seniority;
  if (res && res.message) toast(res.message);
}

async function afterWorkshopAction(path, body, beforeRender) {
  if (workshopBusy || state.workshopLoading) return;
  workshopBusy = true;
  try {
    const res = await api(path, { method: 'POST', body });
    acceptWorkshopResponse(res);
    if (beforeRender) beforeRender();
    if (state.view === 'workshop') renderWorkshop();
  } catch (e) { toast(e.message || '操作失败', true); } finally { workshopBusy = false; }
}

export async function handleWorkshopClick(e) {
  const target = e.target;
  if (!target) return;
  const unlock = target.closest('[data-workshop-unlock]');
  if (unlock) {
    const st = (state.workshop?.stations || []).find((s) => s.stationKey === unlock.getAttribute('data-workshop-unlock'));
    if (!st) return;
    if (!(await askConfirm('解锁工作站', `确定花 ${st.unlockCostSeniority} 资历解锁「${st.name}」吗？`, '解锁'))) return;
    await afterWorkshopAction('/FSfarm/api/workshop/unlock', { stationKey: st.stationKey });
    return;
  }
  if (target.closest('[data-workshop-hire]')) {
    const w = state.workshop?.workers || {};
    if (!w.canHire) return;
    if (!(await askConfirm('雇佣雇工', `雇佣 1 名雇工将消耗 ${w.hireCost} 资历，确定吗？`, '雇佣'))) return;
    await afterWorkshopAction('/FSfarm/api/workshop/hire', {});
    return;
  }
  const add = target.closest('[data-workshop-add-input]');
  if (add) {
    const key = add.getAttribute('data-workshop-add-input');
    const rows = getWorkshopInputs(key);
    if (rows.length >= 10) { toast('最多添加 10 行原料，已放总量也不能超过 10 件', true); return; }
    rows.push({ cropKey: '', quantity: 1 });
    renderWorkshop();
    return;
  }
  const rm = target.closest('[data-workshop-remove-input]');
  if (rm) {
    const key = rm.getAttribute('data-workshop-remove-input');
    const idx = Number(rm.getAttribute('data-index'));
    const rows = getWorkshopInputs(key);
    rows.splice(idx, 1);
    if (!rows.length) rows.push({ cropKey: '', quantity: 1 });
    renderWorkshop();
    return;
  }
  const start = target.closest('[data-workshop-start]');
  if (start) {
    const key = start.getAttribute('data-workshop-start');
    const inputs = getWorkshopInputs(key).filter(r => r.cropKey).map(r => ({cropKey:r.cropKey, quantity:Number(r.quantity)}));
    if (inputs.some(r => !Number.isSafeInteger(r.quantity) || r.quantity <= 0)) {
      toast('原料数量必须是正整数', true);
      return;
    }
    if (inputTotal(key) > (state.workshop?.maxInputItems || 10)) {
      toast('投入数量超过原料栏上限', true);
      return;
    }
    if (!inputs.length) { toast('请先在原料栏位选择作物果实并填写数量', true); return; }
    await afterWorkshopAction('/FSfarm/api/workshop/start', { stationKey: key, inputs }, () => { state.workshopInputs[key] = [{ cropKey: '', quantity: 1 }]; });
    return;
  }
  const claim = target.closest('[data-workshop-claim]');
  if (claim) {
    await afterWorkshopAction('/FSfarm/api/workshop/claim', { jobId: Number(claim.getAttribute('data-workshop-claim')) });
    return;
  }
  const cancel = target.closest('[data-workshop-cancel]');
  if (cancel) {
    if (!(await askConfirm('取消加工', '取消后本次投入的原料不退还，确定取消吗？', '取消加工'))) return;
    await afterWorkshopAction('/FSfarm/api/workshop/cancel', { jobId: Number(cancel.getAttribute('data-workshop-cancel')) });
    return;
  }
  if (target.closest('[data-workshop-refresh]')) void loadWorkshop();
}

export function handleWorkshopInput(e) {
  const target = e.target;
  if (!target || !target.dataset) return;
  if (target.dataset.workshopCrop !== undefined) {
    const key = target.dataset.workshopCrop;
    const idx = Number(target.dataset.index) || 0;
    const rows = getWorkshopInputs(key);
    if (rows[idx]) rows[idx].cropKey = target.value;
    const totalEl = target.closest('.workshop-slot')?.querySelector('.workshop-slot-total');
    if (totalEl) totalEl.textContent = `已放 ${inputTotal(key)} / ${state.workshop?.maxInputItems || 10} 件`;
    return;
  }
  if (target.dataset.workshopQty !== undefined) {
    const key = target.dataset.workshopQty;
    const idx = Number(target.dataset.index) || 0;
    const rows = getWorkshopInputs(key);
    if (rows[idx]) rows[idx].quantity = target.value;
    const totalEl = target.closest('.workshop-slot')?.querySelector('.workshop-slot-total');
    if (totalEl) totalEl.textContent = `已放 ${inputTotal(key)} / ${state.workshop?.maxInputItems || 10} 件`;
  }
}
