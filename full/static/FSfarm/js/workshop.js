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
  const foods = (state.workshop?.materialInventory || []).filter((m) => m.usableAsInput);
  const first = `<option value="">选择作物果实或食材</option>`;
  const cropOptions = crops.map((c) => `<option value="${esc(c.id)}"${c.id === selected ? ' selected' : ''}>${esc(c.name)}</option>`).join('');
  const foodOptions = foods.map((f) => `<option value="${esc(f.productKey)}"${f.productKey === selected ? ' selected' : ''}>${esc(f.name)}（可用${esc(String(f.quantity))}）</option>`).join('');
  return first + cropOptions + foodOptions;
}

function inputRowsHtml(stationKey) {
  const rows = getWorkshopInputs(stationKey);
  return rows.map((r, i) => `<div class="workshop-input-row">
    <select data-workshop-crop="${esc(stationKey)}" data-index="${i}" aria-label="原料作物果实或食材">${cropOptionsHtml(r.cropKey || '')}</select>
    <input type="number" min="1" max="${state.workshop?.maxInputItems || 10}" step="1" value="${esc(String(r.quantity ?? 1))}" data-workshop-qty="${esc(stationKey)}" data-index="${i}" aria-label="原料数量" />
    <button type="button" class="btn btn-ghost btn-sm" data-workshop-remove-input="${esc(stationKey)}" data-index="${i}">移除</button>
  </div>`).join('');
}

function inputTotal(stationKey) {
  return getWorkshopInputs(stationKey).reduce((sum, r) => sum + (r.cropKey ? Math.max(0, Number(r.quantity) || 0) : 0), 0);
}

function stationRecipesHtml(station) {
  const recipes = station.discoveredRecipes || [];
  if (!recipes.length) return `<p class="workshop-recipe-unknown">配方还没发现。把作物果实或食材放进原料栏位试试看吧。</p>`;
  return recipes.map((r) => {
    const ing = (r.ingredients || []).map((i) => `${esc(i.cropName)}果实×${esc(String(i.quantity))}`).join(' + ');
    const outs = (r.outputs || []).map((o) => `${esc(o.productName)} ${esc(String(o.probabilityPct))}%`).join(' · ');
    return `<div class="workshop-recipe"><span class="workshop-recipe-formula">${ing}</span><span class="workshop-recipe-arrow">→</span><span class="workshop-recipe-output">${outs}</span></div>`;
  }).join('');
}

function batchRecipes(station) {
  return Array.isArray(station?.discoveredRecipes) ? station.discoveredRecipes : [];
}

function getBatchDraft(station) {
  const recipes = batchRecipes(station);
  if (!state.workshopBatchDrafts || typeof state.workshopBatchDrafts !== 'object') state.workshopBatchDrafts = {};
  const stationKey = String(station?.stationKey || '');
  if (!state.workshopBatchDrafts[stationKey] || typeof state.workshopBatchDrafts[stationKey] !== 'object') state.workshopBatchDrafts[stationKey] = { singleRecipeId: '', counts: {} };
  const draft = state.workshopBatchDrafts[stationKey];
  if (!draft.counts || typeof draft.counts !== 'object') draft.counts = {};
  const ids = new Set(recipes.map((r) => String(r.id)));
  for (const key of Object.keys(draft.counts)) if (!ids.has(key)) delete draft.counts[key];
  if (!recipes.some((r) => String(r.id) === String(draft.singleRecipeId))) draft.singleRecipeId = recipes.length ? String(recipes[0].id) : '';
  return draft;
}

function batchStationFromTarget(target) {
  const host = target?.closest ? target.closest('[data-station]') : null;
  const key = host ? host.getAttribute('data-station') : '';
  return (state.workshop?.stations || []).find((s) => s.stationKey === key) || (state.workshop?.stations || []).find((s) => s.stationKey === 'brew_barrel');
}

function batchWantedContinuous(stationKey) {
  return !!(state.workshopBatchContinuousByStation && state.workshopBatchContinuousByStation[stationKey]);
}

function setBatchWantedContinuous(stationKey, value) {
  if (!state.workshopBatchContinuousByStation || typeof state.workshopBatchContinuousByStation !== 'object') state.workshopBatchContinuousByStation = {};
  state.workshopBatchContinuousByStation[stationKey] = !!value;
}

function batchFormula(recipe) {
  return (recipe.ingredients || []).map((i) => `${esc(i.cropName || cropName(i.cropKey))}果实×${esc(String(i.quantity))}`).join(' + ');
}

function batchOutputs(recipe) {
  return (recipe.outputs || []).map((o) => `${esc(o.productName || o.productKey)} ${esc(String(o.probabilityPct))}%`).join(' · ');
}

function batchRequirementText(recipes, countOf) {
  const totals = new Map();
  const order = [];
  for (const recipe of recipes) {
    const count = Math.max(0, Number(countOf(recipe.id)) || 0);
    if (!count) continue;
    for (const ing of recipe.ingredients || []) {
      const key = ing.cropKey || String(ing.cropName || '');
      if (!totals.has(key)) { totals.set(key, { name: ing.cropName || cropName(ing.cropKey), quantity: 0 }); order.push(key); }
      totals.get(key).quantity += Math.max(0, Number(ing.quantity) || 0) * count;
    }
  }
  return order.map((key) => `${esc(totals.get(key).name)}果实×${esc(String(totals.get(key).quantity))}`).join(' + ');
}

function continuousActiveHtml(cont) {
  const chains = Array.isArray(cont?.chains) ? cont.chains : [];
  const groups = new Map();
  for (const chain of chains) {
    const name = String(chain.recipeName || '配方');
    if (!groups.has(name)) groups.set(name, { active: 0, exhausted: 0 });
    const g = groups.get(name);
    if (chain.status === 'active') g.active++; else g.exhausted++;
  }
  const lines = Array.from(groups.entries()).map(([name, g]) => `${esc(name)}：循环中 ${g.active} 名${g.exhausted ? `，已断料停止 ${g.exhausted} 名` : ''}`).join('；');
  const activeChains = chains.filter((c) => c.status === 'active');
  const nextFinish = activeChains.length ? Math.min(...activeChains.map((c) => Number(c.finishAt) || Infinity)) : 0;
  return `<div class="workshop-batch-continuous-active">
    <div class="workshop-batch-mode-head"><strong>持续酿酒进行中</strong><span>每个雇工固定循环自己的配方 · 每任务原耗时×3</span></div>
    <p class="workshop-batch-desc">${lines || '当前没有活跃的雇工链。'}</p>
    ${nextFinish && Number.isFinite(nextFinish) ? `<p class="workshop-slot-hint">最近一批预计完成：<span data-workshop-continuous-finish="${nextFinish}">${esc(fmtSeconds(Math.max(0, Math.ceil((nextFinish - (Date.now() + workshopOffset)) / 1000))))}</span> 后自动续做下一批。</p>` : ''}
    <div class="workshop-batch-actions"><button type="button" class="btn btn-ghost btn-sm" data-workshop-batch-continuous-stop>停止持续酿酒</button></div>
    <p class="workshop-slot-hint">停止后当前已开始的任务仍按3倍耗时做完可领取，不再自动续做。每次新任务真正开始时才扣原料，断料的雇工链永久停止；同时仅1个持续会话，不能另开第二个。</p>
  </div>`;
}

function batchBrewHtml(station) {
  if (station.stationKey !== 'brew_barrel' && station.stationKey !== 'big_pot') return '';
  const bb = (station.stationKey === 'big_pot' ? state.workshop?.batchCook : state.workshop?.batchBrew) || {};
  if (!bb.unlocked) {
    const balance = Number(state.workshop?.seniority) || 0;
    const cost = Number(bb.unlockCostSeniority) || 500;
    const canUnlock = !!bb.canUnlock;
    const hint = !canUnlock ? (balance < cost ? `资历不足，还差 ${cost - balance} 资历。` : '需要先解锁酿酒桶工作站。') : '解锁后可从已发现配方中选一套自动派满空闲雇工，或自行搭配多种配方次数。';
    return `<section class="workshop-batch is-locked">
      <div class="workshop-batch-head"><h4>一键酿酒</h4><span class="workshop-station-badge">未解锁</span></div>
      <p class="workshop-batch-desc">花 ${esc(String(cost))} 资历永久解锁，一键派出空闲雇工加工已发现配方，支持单一配方派满或葡萄酒、啤酒等自定义混合方案。</p>
      <div class="workshop-batch-actions"><button type="button" class="btn btn-primary btn-sm" data-workshop-batch-unlock ${canUnlock ? '' : 'disabled'}>解锁一键酿酒（${esc(String(cost))} 资历）</button></div>
      <p class="workshop-slot-hint">${esc(hint)}</p>
    </section>`;
  }
  const free = Math.max(0, Math.floor(Number(state.workshop?.workers?.free) || 0));
  const cont = state.workshop?.continuous || {};
  const contActive = !!cont.active && String(cont.stationKey || '') === station.stationKey;
  const otherActive = !!cont.active && !contActive;
  const wantContinuous = !cont.active && batchWantedContinuous(station.stationKey);
  const recipes = batchRecipes(station);
  if (!recipes.length) {
    return `<section class="workshop-batch"><div class="workshop-batch-head"><h4>一键酿酒</h4><span class="workshop-station-badge is-unlocked">已解锁</span></div><p class="workshop-batch-desc">还没有已发现的配方，无法选择一键酿酒方案。</p></section>`;
  }
  const draft = getBatchDraft(station);
  const singleId = String(draft.singleRecipeId || '');
  const single = recipes.find((r) => String(r.id) === singleId) || null;
  const singleNeed = single ? batchRequirementText([single], () => free) : '';
  const total = recipes.reduce((sum, r) => sum + Math.max(0, Math.trunc(Number(draft.counts[String(r.id)]) || 0)), 0);
  const over = total > free;
  const customNeed = batchRequirementText(recipes, (id) => draft.counts[String(id)] || 0);
  const singleOptions = recipes.map((r) => `<option value="${esc(String(r.id))}"${String(r.id) === singleId ? ' selected' : ''}>${esc(r.name)}（${batchFormula(r)}）</option>`).join('');
  const customRows = recipes.map((r) => {
    const count = Math.max(0, Math.trunc(Number(draft.counts[String(r.id)]) || 0));
    return `<div class="workshop-batch-item">
      <div class="workshop-batch-item-copy"><strong>${esc(r.name)}</strong><span>${batchFormula(r)} → ${batchOutputs(r)} · 每份 ${esc(fmtSeconds((Number(r.durationMinutes) || 0) * 60))}</span></div>
      <div class="workshop-batch-stepper">
        <button type="button" class="btn btn-ghost btn-sm" data-workshop-batch-dec="${esc(String(r.id))}" ${count <= 0 ? 'disabled' : ''}>-</button>
        <span class="workshop-batch-count">×${count}</span>
        <button type="button" class="btn btn-ghost btn-sm" data-workshop-batch-inc="${esc(String(r.id))}" ${free <= 0 || total >= free ? 'disabled' : ''}>+</button>
      </div>
    </div>`;
  }).join('');
  return `<section class="workshop-batch">
    <div class="workshop-batch-head"><h4>一键酿酒</h4><span class="workshop-station-badge is-unlocked">已解锁</span><span class="workshop-batch-free">当前空闲雇工 ${free} 名</span></div>
    <p class="workshop-batch-desc">${free > 0 ? '所有任务均为当前单个加工的独立完整任务：各自耗时、各自随机产物、各自领取或取消。' : '当前没有空闲雇工，等待加工完成或取消后再使用。'}</p>
    ${contActive ? continuousActiveHtml(cont) : (otherActive ? `<p class="workshop-slot-hint">当前已有其他工作站的持续会话；同时仅1个持续会话。</p>` : `<label class="workshop-batch-toggle"><input type="checkbox" data-workshop-batch-continuous-toggle ${wantContinuous ? 'checked' : ''} /><span><strong>持续酿酒</strong>：开启后以本次分配的配方为由每个雇工固定循环，首批及后续每任务原耗时×3；每次新任务开始才扣原料，原料不足时该雇工链停止，之后补货也不会自动恢复；同时仅1个持续会话。</span></label>`)}
    <div class="workshop-batch-mode">
      <div class="workshop-batch-mode-head"><strong>单一配方</strong><span>自动对全部空闲雇工各派 1 次</span></div>
      <div class="workshop-batch-row">
        <select data-workshop-batch-recipe aria-label="一键酿酒单一配方">${singleOptions}</select>
        <button type="button" class="btn btn-primary btn-sm" data-workshop-batch-single-start ${free <= 0 || !single ? 'disabled' : ''}>${wantContinuous ? '开启持续酿酒 · ' : ''}一键派满 ${free} 名雇工</button>
      </div>
      <p class="workshop-slot-hint">${single && free > 0 ? `${esc(single.name)}×${free}，预计首批消耗：${singleNeed}。${batchOutputs(single)}${wantContinuous ? `；持续模式下首批每份${esc(fmtSeconds((Number(single.durationMinutes) || 0) * 180))}` : ''}` : '请先解锁配方或等待空闲雇工。'}</p>
    </div>
    <div class="workshop-batch-mode">
      <div class="workshop-batch-mode-head"><strong>自定义方案</strong><span>可混合多种已发现配方，任务总数最多等于当前空闲人数</span></div>
      <div class="workshop-batch-items">${customRows}</div>
      <p class="workshop-slot-hint">已安排 ${total} / ${free} 份${total > 0 ? `，预计消耗：${customNeed}` : ''}${over ? '。超过当前空闲雇工数，请减少任务。' : '。可少于空闲人数。'}</p>
      <div class="workshop-batch-actions"><button type="button" class="btn btn-primary btn-sm" data-workshop-batch-custom-start ${free <= 0 || total <= 0 || over ? 'disabled' : ''}>${wantContinuous ? '开启持续酿酒 · ' : ''}一键派出 ${total} 份</button><button type="button" class="btn btn-ghost btn-sm" data-workshop-batch-clear ${total <= 0 ? 'disabled' : ''}>清空方案</button></div>
      <p class="workshop-slot-hint">整套方案原料不足时整单拒绝，不会只派出部分任务；所有原料会一次性扣除。</p>
    </div>
  </section>`;
}

function jobsHtml(stationKey) {
  const jobs = (state.workshop?.jobs || []).filter((j) => j.stationKey === stationKey);
  if (!jobs.length) return '';
  const readyJobs = jobs.filter((j) => j.status === 'ready');
  const runningJobs = jobs.filter((j) => j.status !== 'ready');
  let readyHtml = '';
  if (readyJobs.length > 2) {
    const groups = new Map();
    let totalQty = 0;
    for (const job of readyJobs) {
      const name = String(job.result?.name || '产物');
      const qty = Math.max(1, Math.trunc(Number(job.result?.quantity) || 1));
      groups.set(name, (groups.get(name) || 0) + qty);
      totalQty += qty;
    }
    const summary = Array.from(groups.entries()).map(([name, qty]) => `${esc(name)}×${esc(String(qty))}`).join('、');
    readyHtml = `<div class="workshop-job is-ready workshop-ready-summary">
      <span><strong>待领取成品 ${totalQty} 件</strong>（${readyJobs.length} 个任务）：${summary}</span>
      <button type="button" class="btn btn-primary btn-sm" data-workshop-claim-all>一键领取全部</button>
    </div>`;
  } else {
    readyHtml = readyJobs.map((j) => `<div class="workshop-job is-ready"><span>可领取：${esc(j.result?.name || '产物')} ×${esc(String(j.result?.quantity || 1))}</span><button type="button" class="btn btn-primary btn-sm" data-workshop-claim="${j.id}">领取</button></div>`).join('');
  }
  const runningHtml = runningJobs.map((j) => {
    const inputs = (j.inputs || []).map((i) => `${esc(i.cropName)}×${esc(String(i.quantity))}`).join(' + ');
    return `<div class="workshop-job"><span>加工中：${inputs} · 还需 <span data-workshop-finish="${Number(j.finishAt)}">${esc(fmtSeconds(j.remainingSeconds))}</span></span><button type="button" class="btn btn-ghost btn-sm" data-workshop-cancel="${j.id}">取消（不退原料）</button></div>`;
  }).join('');
  return `<div class="workshop-jobs">${readyHtml}${runningHtml}</div>`;
}

function stationHtml(station) {
  const working = (state.workshop?.jobs || []).some((j) => j.stationKey === station.stationKey && j.status === 'running');
  const stationIcon = working && station.workingIcon ? station.workingIcon : station.icon;
  const icon = stationIcon ? `<img class="workshop-station-art" src="${esc(stationIcon)}" alt="">` : '<div class="workshop-station-art workshop-station-art-fallback">作坊</div>';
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
      ${station.stationKey === 'big_pot' ? batchBrewHtml(station).replaceAll('酿酒', '烹饪') : batchBrewHtml(station)}
      ${jobsHtml(station.stationKey)}
      <div class="workshop-slot">
        <div class="workshop-slot-head"><strong>原料栏位</strong><span class="workshop-slot-total">已放 ${total} / ${state.workshop?.maxInputItems || 10} 件</span></div>
        <div class="workshop-input-rows">${inputRowsHtml(station.stationKey)}</div>
        <div class="workshop-slot-actions"><button type="button" class="btn btn-ghost btn-sm" data-workshop-add-input="${esc(station.stationKey)}">＋ 添加一种原料</button><button type="button" class="btn btn-primary" data-workshop-start="${esc(station.stationKey)}">开始加工</button></div>
  <p class="workshop-slot-hint">最多放 10 件作物果实/食材，可以混放多种。</p>
      </div>
    </div>
  </article>`;
}

function inventoryHtml() {
  const inv = state.workshop?.materialInventory || [];
  if (!inv.length) return `<p class="hint-line">还没有库存材料。</p>`;
  return `<div class="workshop-inventory-list">${inv.map((p) => `<div class="workshop-inventory-item">${p.icon ? `<img src="${esc(p.icon)}" alt="">` : `<span class="workshop-inventory-placeholder">${esc(String(p.name || '？').slice(0, 2))}</span>`}<span>${esc(p.name)} ×${esc(String(p.quantity))}</span>${Array.isArray(p.tags) && p.tags.includes('production_goods') ? '<span class="workshop-production-tag">生产制品</span>' : ''}</div>`).join('')}</div>`;
}

function foodInventoryHtml() {
  const inv = state.workshop?.foodInventory || [];
  return inv.length
    ? `<div class="workshop-inventory-list">${inv.map((f) => `<div class="workshop-inventory-item"><span>${esc(String(f.name || '食材'))} ×${esc(String(f.quantity))}</span></div>`).join('')}</div>`
    : '<p class="muted small">食材背包是空的。</p>';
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
    ${[...new Set((state.workshop.jobs || []).map(j => j.stationKey))]
      .filter(key => !state.workshop.stations.some(s => s.stationKey === key && s.unlocked))
      .map(key => '<section class="panel"><h3>已停用工作站的任务</h3>' + jobsHtml(key) + '</section>').join('')}
  <section class="workshop-inventory-panel panel"><h3>库存材料</h3>${inventoryHtml()}</section>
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
  if (target.closest('[data-workshop-batch-unlock]')) {
    const buStation = batchStationFromTarget(target);
    if (!buStation) return;
    const bb = (buStation.stationKey === 'big_pot' ? state.workshop?.batchCook : state.workshop?.batchBrew) || {};
    if (!bb.canUnlock) return;
    const buLabel = buStation.stationKey === 'big_pot' ? '一键烹饪' : '一键酿酒';
    if (!(await askConfirm(`解锁${buLabel}`, `确定花 ${bb.unlockCostSeniority || 500} 资历永久解锁「${buLabel}」吗？解锁后使用不再收资历，但仍正常消耗作物原料与雇工。`, '解锁'))) return;
    await afterWorkshopAction('/FSfarm/api/workshop/batch/unlock', { stationKey: buStation.stationKey });
    return;
  }
  const station = batchStationFromTarget(target);
  const batchInc = target.closest('[data-workshop-batch-inc]');
  const batchDec = target.closest('[data-workshop-batch-dec]');
  if (batchInc || batchDec) {
    if (!station) return;
    const draft = getBatchDraft(station);
    const id = String((batchInc || batchDec).getAttribute(batchInc ? 'data-workshop-batch-inc' : 'data-workshop-batch-dec'));
    if (!batchRecipes(station).some((r) => String(r.id) === id)) return;
    const free = Math.max(0, Math.floor(Number(state.workshop?.workers?.free) || 0));
    const total = batchRecipes(station).reduce((sum, r) => sum + Math.max(0, Math.trunc(Number(draft.counts[String(r.id)]) || 0)), 0);
    if (batchInc) {
      if (free <= 0 || total >= free) { toast('任务总数不能超过当前空闲雇工数', true); return; }
      draft.counts[id] = Math.max(0, Math.trunc(Number(draft.counts[id]) || 0)) + 1;
    } else {
      draft.counts[id] = Math.max(0, Math.max(0, Math.trunc(Number(draft.counts[id]) || 0)) - 1);
    }
    renderWorkshop();
    return;
  }
  if (target.closest('[data-workshop-batch-clear]')) {
    if (!station) return;
    getBatchDraft(station).counts = {};
    renderWorkshop();
    return;
  }
  if (target.closest('[data-workshop-batch-continuous-stop]')) {
    if (!(await askConfirm('停止持续酿酒', '停止后不会自动续做；当前已经开始的持续任务仍按3倍耗时正常完成并可领取。每次任务开始才扣原料，没有预留原料需要退款。确定停止吗？', '停止持续酿酒'))) return;
    await afterWorkshopAction('/FSfarm/api/workshop/batch/continuous/stop', {}, () => { state.workshopBatchContinuousByStation = {}; });
    return;
  }
  if (target.closest('[data-workshop-batch-single-start]')) {
    if (!station) return;
    const draft = getBatchDraft(station);
    const free = Math.max(0, Math.floor(Number(state.workshop?.workers?.free) || 0));
    if (free <= 0) { toast('当前没有空闲雇工', true); return; }
    if (!batchRecipes(station).some((r) => String(r.id) === String(draft.singleRecipeId))) { toast('请选择已发现配方', true); return; }
    const continuous = !state.workshop?.continuous?.active && batchWantedContinuous(station.stationKey);
    await afterWorkshopAction('/FSfarm/api/workshop/batch/start', { stationKey: station.stationKey, mode: 'single', recipeId: Number(draft.singleRecipeId), continuous }, () => { if (continuous) setBatchWantedContinuous(station.stationKey, false); });
    return;
  }
  if (target.closest('[data-workshop-batch-custom-start]')) {
    if (!station) return;
    const draft = getBatchDraft(station);
    const recipes = batchRecipes(station);
    const free = Math.max(0, Math.floor(Number(state.workshop?.workers?.free) || 0));
    const items = recipes.map((r) => ({ recipeId: Number(r.id), count: Math.max(0, Math.trunc(Number(draft.counts[String(r.id)]) || 0)) })).filter((x) => x.count > 0);
    const total = items.reduce((sum, x) => sum + x.count, 0);
    if (!total) { toast('请先为已发现配方分配加工次数', true); return; }
    if (total > free) { toast(`当前只有 ${free} 名空闲雇工，请减少任务数`, true); return; }
    const continuous = !state.workshop?.continuous?.active && batchWantedContinuous(station.stationKey);
    await afterWorkshopAction('/FSfarm/api/workshop/batch/start', { stationKey: station.stationKey, mode: 'custom', items, continuous }, () => { draft.counts = {}; if (continuous) setBatchWantedContinuous(station.stationKey, false); });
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
  const claimAll = target.closest('[data-workshop-claim-all]');
  if (claimAll) {
    await afterWorkshopAction('/FSfarm/api/workshop/claim-all', {});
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
  if (target.dataset.workshopBatchRecipe !== undefined) {
    const station = batchStationFromTarget(target);
    if (!station) return;
    const draft = getBatchDraft(station);
    if (batchRecipes(station).some((r) => String(r.id) === String(target.value))) draft.singleRecipeId = String(target.value);
    if (e.type === 'change') renderWorkshop();
    return;
  }
  if (target.dataset.workshopBatchContinuousToggle !== undefined) {
    const station = batchStationFromTarget(target);
    if (station) setBatchWantedContinuous(station.stationKey, !!target.checked);
    renderWorkshop();
    return;
  }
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
