/* 综合管理前端 · FS农场配置区块：农场作坊（工作站/配方/概率/耗时/玩家雇工数量）。 */
function fwOptions(list, value) {
  const rows = [...(list || [])];
  // 当前值不在后端枚举里时保留原值，避免浏览器自动回退到第一项后保存把配方原料静默改掉。
  if (value && !rows.some((x) => String(x.key) === String(value))) rows.unshift({ key: String(value), name: `${String(value)}（当前值，未在选项列表）` });
  return rows.map((x) => `<option value="${esc(x.key)}"${String(x.key) === String(value) ? ' selected' : ''}>${esc(x.name)}</option>`).join('');
}
async function loadFarmWorkshopAdmin(useCurrent = false) {
  const box = document.getElementById('farm-workshop-admin');
  if (!box) return;
  box.innerHTML = '<div class="empty">加载中…</div>';
  try {
    const data = useCurrent && state.farmWorkshopAdmin ? state.farmWorkshopAdmin : await api('/api/farm/workshop');
    state.farmWorkshopAdmin = data;
    for (const recipe of data.recipes || []) {
      const total = recipe.outputs.reduce((sum, o) => sum + Number(o.weight), 0);
      for (const output of recipe.outputs) output.probabilityPct = total > 0 ? Math.round(output.weight / total * 10000) / 100 : 0;
    }
    const s = data.settings || {};
    const products = data.products || [];
    const cropKeys = data.cropKeys || [];
    const wsHtml = (data.workstations || []).map((w, i) => `<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:8px 0;padding:8px;border:1px solid #d1c6a8;border-radius:6px">
      <strong>${esc(w.name)}</strong>
      <label>解锁价（资历） <input type="number" min="0" step="1" data-fw-ws="${i}" data-fw-field="unlockCostSeniority" value="${Number(w.unlockCostSeniority) || 0}" style="width:100px"></label>
      <label>排序 <input type="number" step="1" data-fw-ws="${i}" data-fw-field="sortOrder" value="${Number(w.sortOrder) || 0}" style="width:70px"></label>
      <label><input type="checkbox" data-fw-ws="${i}" data-fw-field="enabled" ${w.enabled ? 'checked' : ''}> 启用</label>
      <input type="text" data-fw-ws="${i}" data-fw-field="description" value="${esc(w.description || '')}" style="flex:1;min-width:200px" placeholder="工作站描述">
    </div>`).join('');
    const recHtml = (data.recipes || []).map((r, ri) => {
      const ings = (r.ingredients || []).map((ing, ii) => `<span class="fw-ing-row" style="display:inline-flex;gap:4px;align-items:center;margin-right:6px"><select data-fw-ing-recipe="${ri}" data-fw-ing-index="${ii}" data-fw-ing-field="cropKey">${fwOptions(cropKeys, ing.cropKey)}</select><input type="number" min="1" max="10" step="1" data-fw-ing-recipe="${ri}" data-fw-ing-index="${ii}" data-fw-ing-field="quantity" value="${Number(ing.quantity) || 0}" style="width:70px"><button class="btn btn-ghost btn-sm" type="button" onclick="removeFarmWorkshopIngredient(${ri},${ii})">删除</button></span>`).join('');
      const outs = (r.outputs || []).map((o, oi) => `<span class="fw-out-row" style="display:inline-flex;gap:4px;align-items:center;margin-right:6px"><select data-fw-out-recipe="${ri}" data-fw-out-index="${oi}" data-fw-out-field="productKey">${fwOptions(products.filter((p) => p.key !== 'undescribable_food'), o.productKey)}</select><input type="number" min="0.01" step="0.01" data-fw-out-recipe="${ri}" data-fw-out-index="${oi}" data-fw-out-field="weight" value="${Number(o.weight) || 0}" style="width:75px"><span>权重 ${Number(o.probabilityPct) || 0}%</span><button class="btn btn-ghost btn-sm" type="button" onclick="removeFarmWorkshopOutput(${ri},${oi})">删除</button></span>`).join('');
      return `<div style="margin:10px 0;padding:8px;border:1px solid #d1c6a8;border-radius:6px">
        <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center"><strong>${esc(r.name)}</strong> <input type="text" data-fw-recipe="${ri}" data-fw-field="name" value="${esc(r.name || '')}" style="width:150px"><label>耗时（分钟，1秒=0.0167） <input type="number" min="0.0003" step="any" data-fw-recipe="${ri}" data-fw-field="durationMinutes" value="${Number(r.durationMinutes) || 10}" style="width:80px"></label><label><input type="checkbox" data-fw-recipe="${ri}" data-fw-field="enabled" ${r.enabled ? 'checked' : ''}> 启用</label></div>
        <div style="margin-top:6px"><strong>原料（合计≤10 件）</strong> ${ings} <button class="btn btn-ghost btn-sm" type="button" onclick="addFarmWorkshopIngredient(${ri})">＋添加原料</button></div>
        <div style="margin-top:6px"><strong>产出权重（自动归一成概率）</strong> ${outs} <button class="btn btn-ghost btn-sm" type="button" onclick="addFarmWorkshopOutput(${ri})">＋添加产出</button></div>
      </div>`;
    }).join('');
    const playerRows = (data.players || []).slice(0, 30).map((p, i) => `<div style="display:flex;gap:6px;align-items:center;margin:4px 0"><code>${esc(p.userId)}</code><input type="number" min="0" max="${Number(s.workerMax) || 5}" step="1" data-fw-player="${i}" value="${Number(p.workerCount) || 0}" style="width:70px"><button class="btn btn-ghost btn-sm" type="button" onclick="saveFarmWorkshopPlayerWorker(${i})">保存</button></div>`).join('');
    box.innerHTML = `<div class="tab-head" style="margin-top:26px"><h3 style="font-size:15px">农场作坊</h3><button class="btn btn-ghost btn-sm" onclick="loadFarmWorkshopAdmin()">刷新</button></div>
      <p class="form-hint">工作站一行一个。解锁价、配方原料与数量、产出权重、每种加工耗时、玩家雇工数量都在这里编辑；保存后全服即时生效。</p>
      <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:8px 0;padding:8px;border:1px solid #d1c6a8;border-radius:6px">
        <strong>全局设置</strong>
        <label>雇工价格 <input id="fw-worker-cost" type="number" min="0" step="1" value="${Number(s.workerHireCost) || 0}" style="width:90px"></label>
        <label>雇工上限 <input id="fw-worker-max" type="number" min="1" max="100" step="1" value="${Number(s.workerMax) || 5}" style="width:70px"></label>
        <label>初始雇工 <input id="fw-worker-default" type="number" min="0" step="1" value="${Number(s.workerDefault ?? 1)}" style="width:70px"></label>
        <label>未知产物耗时 <input id="fw-unknown-duration" type="number" min="0.0003" step="any" value="${Number(s.unknownFoodDurationMinutes) || 10}" style="width:80px"> 分钟</label>
      </div>
      <h4>工作站</h4>${wsHtml || '<div class="empty">暂无</div>'}
      <h4>配方</h4>${recHtml || '<div class="empty">暂无</div>'}
      <div style="margin-top:8px"><button class="btn btn-primary" onclick="saveFarmWorkshopAdmin()">保存农场作坊配置</button></div>
      <h4 style="margin-top:18px">玩家雇工数量</h4>
      <div style="display:flex;gap:6px;align-items:center;margin-bottom:6px"><input id="fw-player-input" placeholder="玩家 user_id" style="width:240px"><input id="fw-player-count" type="number" min="0" step="1" style="width:70px"><button class="btn btn-ghost btn-sm" onclick="saveFarmWorkshopPlayerWorkerByInput()">按user_id保存</button></div>
      <div>${playerRows || '<div class="empty">暂无玩家</div>'}</div>`;
  } catch (e) { box.innerHTML = '<div class="empty">加载失败：' + esc(e.message) + '</div>'; }
}
function farmWorkshopAdminReadConfig() {
  const d = state.farmWorkshopAdmin || {};
  const settings = {
    workerHireCost: Number(document.getElementById('fw-worker-cost')?.value || 0),
    workerMax: Number(document.getElementById('fw-worker-max')?.value || 5),
    workerDefault: Number(document.getElementById('fw-worker-default')?.value || 1),
    unknownFoodDurationMinutes: Number(document.getElementById('fw-unknown-duration')?.value || 10),
  };
  const workstations = (d.workstations || []).map((w, i) => ({
    stationKey: w.stationKey,
    name: w.name,
    description: document.querySelector(`[data-fw-ws="${i}"][data-fw-field="description"]`)?.value || '',
    icon: w.icon,
    unlockCostSeniority: Number(document.querySelector(`[data-fw-ws="${i}"][data-fw-field="unlockCostSeniority"]`)?.value || 0),
    sortOrder: Number(document.querySelector(`[data-fw-ws="${i}"][data-fw-field="sortOrder"]`)?.value || 0),
    enabled: !!document.querySelector(`[data-fw-ws="${i}"][data-fw-field="enabled"]`)?.checked,
  }));
  const recipes = (d.recipes || []).map((r, ri) => {
    const ingredients = [...document.querySelectorAll(`[data-fw-ing-recipe="${ri}"][data-fw-ing-field="cropKey"]`)].map((el, ii) => ({
      cropKey: el.value,
      quantity: Number(document.querySelector(`[data-fw-ing-recipe="${ri}"][data-fw-ing-index="${ii}"][data-fw-ing-field="quantity"]`)?.value || 0),
    }));
    const outputs = [...document.querySelectorAll(`[data-fw-out-recipe="${ri}"][data-fw-out-field="productKey"]`)].map((el, oi) => ({
      productKey: el.value,
      weight: Number(document.querySelector(`[data-fw-out-recipe="${ri}"][data-fw-out-index="${oi}"][data-fw-out-field="weight"]`)?.value || 0),
    }));
    return {
      ...r,
      name: document.querySelector(`[data-fw-recipe="${ri}"][data-fw-field="name"]`)?.value || '',
      durationMinutes: Number(document.querySelector(`[data-fw-recipe="${ri}"][data-fw-field="durationMinutes"]`)?.value || 10),
      enabled: !!document.querySelector(`[data-fw-recipe="${ri}"][data-fw-field="enabled"]`)?.checked,
      ingredients,
      outputs,
    };
  });
  return { settings, workstations, recipes };
}
async function saveFarmWorkshopAdmin() {
  try {
    const body = farmWorkshopAdminReadConfig();
    await api('/api/farm/workshop', { method: 'POST', body: JSON.stringify(body) });
    toast('农场作坊配置已保存', 'ok');
    await loadFarmWorkshopAdmin();
  } catch (e) { toast('保存失败：' + e.message, 'err'); }
}
function addFarmWorkshopIngredient(ri) {
  const d = state.farmWorkshopAdmin; if (!d?.recipes?.[ri]) return;
  Object.assign(d, farmWorkshopAdminReadConfig());
  d.recipes[ri].ingredients = d.recipes[ri].ingredients || [];
  d.recipes[ri].ingredients.push({ cropKey: (d.cropKeys?.[0]?.key) || 'wheat', quantity: 1 });
  state.farmWorkshopAdmin = d; loadFarmWorkshopAdmin(true);
}
function removeFarmWorkshopIngredient(ri, ii) {
  const d = state.farmWorkshopAdmin; if (!d?.recipes?.[ri]) return;
  Object.assign(d, farmWorkshopAdminReadConfig());
  d.recipes[ri].ingredients.splice(ii, 1); loadFarmWorkshopAdmin(true);
}
function addFarmWorkshopOutput(ri) {
  const d = state.farmWorkshopAdmin; if (!d?.recipes?.[ri]) return;
  Object.assign(d, farmWorkshopAdminReadConfig());
  d.recipes[ri].outputs = d.recipes[ri].outputs || [];
  d.recipes[ri].outputs.push({ productKey: (d.products?.find((p) => p.key !== 'undescribable_food')?.key) || 'wine_bottle_foot_soak', weight: 1 });
  loadFarmWorkshopAdmin(true);
}
function removeFarmWorkshopOutput(ri, oi) {
  const d = state.farmWorkshopAdmin; if (!d?.recipes?.[ri]) return;
  Object.assign(d, farmWorkshopAdminReadConfig());
  d.recipes[ri].outputs.splice(oi, 1); loadFarmWorkshopAdmin(true);
}
async function saveFarmWorkshopPlayerWorker(i) {
  const d = state.farmWorkshopAdmin; const p = d?.players?.[i]; if (!p) return;
  const count = Number(document.querySelector(`[data-fw-player="${i}"]`)?.value || 0);
  try {
    await api('/api/farm/workshop/player-workers', { method: 'POST', body: JSON.stringify({ userId: p.userId, workerCount: count }) });
    toast('玩家雇工数量已保存', 'ok'); p.workerCount = count;
  } catch (e) { toast('保存失败：' + e.message, 'err'); }
}
async function saveFarmWorkshopPlayerWorkerByInput() {
  const userId = document.getElementById('fw-player-input')?.value?.trim() || '';
  const count = Number(document.getElementById('fw-player-count')?.value || 0);
  if (!userId) { toast('请填写玩家 user_id', 'err'); return; }
  try {
    await api('/api/farm/workshop/player-workers', { method: 'POST', body: JSON.stringify({ userId, workerCount: count }) });
    toast('玩家雇工数量已保存', 'ok'); await loadFarmWorkshopAdmin();
  } catch (e) { toast('保存失败：' + e.message, 'err'); }
}
