/* 综合管理前端 · 资历/抽奖/活动/任务/道具入口模块（拆分自 app.js） */
// ============ Tab: 资历（owner）============
// ---------- 抽奖奖品：高级模式（饼图 + 百分比 + 即时改权重） ----------
// 暖色系配色，循环使用；不使用蓝紫
const PIE_COLORS = ['#7d7838', '#a8622f', '#6d7a38', '#a89340', '#9c862f', '#b3a96b', '#8a5a3c', '#c27a4a', '#5f6b3a', '#d0b45a', '#7a4f2e', '#b98b4e'];

// ---------- 抽奖双奖池：资历奖池 / 鸡屎奖池 ----------
function currentPrizes() {
  return (state.prizePool === 'JISHI' ? state.jishiPrizes : state.seniorityPrizes) || [];
}
function setCurrentPrizes(list) {
  if (state.prizePool === 'JISHI') state.jishiPrizes = list; else state.seniorityPrizes = list;
}
function prizePoolName() {
  return state.prizePool === 'JISHI' ? '鸡屎奖池' : '资历奖池';
}
function renderPrizePoolArea() {
  const title = $('#pz-title'); if (title) title.textContent = '抽奖奖品（' + prizePoolName() + '）';
  const btn = $('#pz-pool-toggle'); if (btn) btn.textContent = state.prizePool === 'JISHI' ? '返回原有奖池' : '鸡屎奖池';
  const hint = $('#pz-pool-hint');
  if (hint) hint.textContent = state.prizePool === 'JISHI'
    ? '当前：鸡屎奖池 —— 每次抽奖消耗 1 斤鸡屎（用法：/抽奖 消耗:鸡屎 数量:N）；奖品配置与资历奖池相同。'
    : '当前：资历奖池 —— 每次抽奖消耗「每次抽奖消耗」里配置的资历（用法：/抽奖 消耗:资历 数量:N）。';
  const box = $('#pz-table'); if (box) box.innerHTML = prizeRowsHtml();
  renderPrizeAdvanced();
}
function togglePrizePool() {
  state.prizePool = state.prizePool === 'JISHI' ? 'ZILI' : 'JISHI';
  state.seniorityPrizeEditId = null;
  state.prizeAdvWeights = null;
  ['pz-name', 'pz-role', 'pz-weight', 'pz-duration', 'pz-jishi'].forEach((id) => { const el = document.getElementById(id); if (el) el.value = ''; });
  renderPrizePoolArea();
  toast(state.prizePool === 'JISHI' ? '已进入鸡屎奖池（每抽消耗 1 斤鸡屎）' : '已返回原有资历奖池', '');
}

function prizeAdvancedList() {
  return currentPrizes().filter((p) => !!p.enabled);
}

function prizeAdvancedWeights() {
  if (!state.prizeAdvWeights) state.prizeAdvWeights = {};
  for (const p of prizeAdvancedList()) {
    if (state.prizeAdvWeights[p.id] == null) state.prizeAdvWeights[p.id] = Math.max(0, parseInt(p.weight, 10) || 0);
  }
  return state.prizeAdvWeights;
}

function prizePieSvg(entries, size) {
  const r = size / 2;
  const total = entries.reduce((a, e) => a + e.value, 0);
  if (!entries.length) return '<div class="empty">暂无参与抽奖的奖品</div>';
  if (total <= 0) {
    // 权重全为 0：实际抽取为等概率
    const n = entries.length;
    const parts = [];
    let start = -Math.PI / 2;
    entries.forEach((e, i) => {
      const angle = (2 * Math.PI) / n;
      const end = start + angle;
      parts.push(pieSlicePath(r, r, r, start, end, PIE_COLORS[i % PIE_COLORS.length], e.pct));
      start = end;
    });
    return `<svg class="pz-pie" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="抽奖奖品概率饼图">${parts.join('')}</svg>`;
  }
  const visible = entries.filter((e) => e.value > 0);
  if (visible.length === 1) {
    const only = visible[0];
    return `<svg class="pz-pie" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="抽奖奖品概率饼图"><circle cx="${r}" cy="${r}" r="${r}" fill="${only.color}"><title>${esc(only.pct)}</title></circle></svg>`;
  }
  const parts = [];
  let start = -Math.PI / 2;
  for (const e of visible) {
    const angle = (e.value / total) * 2 * Math.PI;
    const end = start + angle;
    parts.push(pieSlicePath(r, r, r, start, end, e.color, e.pct));
    start = end;
  }
  return `<svg class="pz-pie" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="抽奖奖品概率饼图">${parts.join('')}</svg>`;
}

function pieSlicePath(cx, cy, r, start, end, color, pct) {
  const x1 = cx + r * Math.cos(start);
  const y1 = cy + r * Math.sin(start);
  const x2 = cx + r * Math.cos(end);
  const y2 = cy + r * Math.sin(end);
  const large = end - start > Math.PI ? 1 : 0;
  const d = `M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
  return `<path d="${d}" fill="${color}" stroke="#faf8ec" stroke-width="1"><title>${esc(pct)}</title></path>`;
}

function prizeAdvancedEntries() {
  const weights = prizeAdvancedWeights();
  const list = prizeAdvancedList();
  const total = list.reduce((a, p) => a + Math.max(0, weights[p.id] || 0), 0);
  return {
    total,
    entries: list.map((p, i) => {
      const value = Math.max(0, weights[p.id] || 0);
      const pct = total <= 0 ? (100 / Math.max(1, list.length)).toFixed(2) + '%' : ((value / total) * 100).toFixed(2) + '%';
      return { id: p.id, name: p.name || '（未命名）', value, pct, color: PIE_COLORS[i % PIE_COLORS.length] };
    }),
  };
}

function renderPrizeAdvanced() {
  const box = $('#pz-advanced');
  if (!box) return;
  if (!state.prizeAdvanced) { box.style.display = 'none'; box.innerHTML = ''; return; }
  box.style.display = 'block';
  const all = currentPrizes();
  const { entries } = prizeAdvancedEntries();
  const skipped = all.length - prizeAdvancedList().length;
  const rows = entries.map((e) => `
    <tr>
      <td><span class="pz-chip" style="background:${e.color}"></span>${esc(e.name)}</td>
      <td><input type="number" min="0" step="1" value="${e.value}" data-pz-weight="${e.id}" oninput="onPrizeWeightInput(${e.id}, this.value)" style="width:110px"></td>
      <td class="mono" id="pz-pct-${e.id}">${e.pct}</td>
    </tr>`).join('');
  box.innerHTML = `
    <div class="pz-adv">
      <div class="pz-adv-chart" id="pz-pie-box">${prizePieSvg(entries, 220)}</div>
      <div class="pz-adv-side">
        <div class="table-wrap"><table>
          <thead><tr><th>奖品</th><th style="width:120px">权重</th><th style="width:90px">概率</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="3" class="empty">暂无参与抽奖的奖品</td></tr>'}</tbody>
        </table></div>
        <div class="form-hint" style="margin-top:8px">仅统计「参与抽奖」的奖品${skipped > 0 ? `（已排除 ${skipped} 个未参与）` : ''}。直接改权重，左侧饼图与概率即时变化；确认后点「保存权重」生效。</div>
        <div class="form-hint">权重全为 0 时按等概率抽取；永久身份组若用户已拥有，抽中会自动重抽，饼图概率为未排除该情况前的理论值。</div>
        <div class="form-actions" style="margin-top:10px">
          <button class="btn" onclick="savePrizeWeights()">保存权重</button>
          <button class="btn btn-ghost" onclick="resetPrizeWeights()">还原</button>
        </div>
      </div>
    </div>`;
}

function updatePrizeAdvancedChart() {
  const { entries } = prizeAdvancedEntries();
  const pieBox = $('#pz-pie-box');
  if (pieBox) pieBox.innerHTML = prizePieSvg(entries, 220);
  for (const e of entries) {
    const cell = $('#pz-pct-' + e.id);
    if (cell) cell.textContent = e.pct;
  }
}

function togglePrizeAdvanced() {
  state.prizeAdvanced = !state.prizeAdvanced;
  if (state.prizeAdvanced) state.prizeAdvWeights = null;
  const btn = $('#pz-adv-toggle');
  if (btn) btn.textContent = state.prizeAdvanced ? '退出高级模式' : '高级模式';
  renderPrizeAdvanced();
}

function onPrizeWeightInput(id, raw) {
  const v = Math.max(0, Math.min(1000000, parseInt(raw, 10) || 0));
  prizeAdvancedWeights()[id] = v;
  updatePrizeAdvancedChart();
}

function resetPrizeWeights() {
  state.prizeAdvWeights = null;
  renderPrizeAdvanced();
  toast('已还原为当前保存的权重', 'ok');
}

async function savePrizeWeights() {
  const weights = prizeAdvancedWeights();
  const list = prizeAdvancedList().map((p) => ({ id: p.id, weight: Math.max(0, parseInt(weights[p.id], 10) || 0) }));
  if (!list.length) { toast('没有可保存的奖品', 'err'); return; }
  try {
    const r = await api('/api/seniority/prizes/weights', { method: 'PUT', body: JSON.stringify({ weights: list, pool: state.prizePool }) });
    if (r && Array.isArray(r.prizes)) setCurrentPrizes(r.prizes);
    const tbl = $('#pz-table');
    if (tbl) tbl.innerHTML = prizeRowsHtml();
    state.prizeAdvWeights = null;
    renderPrizeAdvanced();
    toast('权重已保存', 'ok');
  } catch (e) {
    toast('保存失败：' + e.message, 'err');
  }
}

function prizePropName(propId) {
  const prop = (state.propItems || []).find((x) => Number(x.id) === Number(propId));
  return prop ? prop.name : ('道具 #' + (propId == null ? '?' : propId));
}
function prizeRowsHtml() {
  const rows = currentPrizes().map((p) => {
    const isProp = p.prize_type === 'PROP';
    const reward = isProp ? ('道具：' + prizePropName(p.prop_id) + ' ×' + (p.prop_quantity || 1)) : (p.role_id ? p.role_id : '未中奖');
    return `
    <tr>
      <td>${esc(p.name)}</td>
      <td class="mono">${esc(reward)}</td>
      <td>${p.weight}</td>
      <td>${isProp ? '—' : (p.role_id ? fmtDurationHours(p.duration_minutes) : '—')}</td>
      <td>${(isProp || p.role_id) ? (p.announce ? '开启' : '关闭') : '—'}</td>
      <td>${p.enabled ? '参与' : '不参与'}</td>
      <td><div class="row-actions">
        <button class="btn btn-ghost btn-sm" onclick="editPrize(${p.id})">编辑</button>
        <button class="btn btn-danger btn-sm" onclick="delPrize(${p.id})">删除</button>
      </div></td>
    </tr>`;
  }).join('');
  return `<div class="table-wrap"><table>
    <thead><tr><th>名称</th><th>奖励</th><th>权重</th><th>时长</th><th>中奖公告</th><th>参与抽奖</th><th style="text-align:right">操作</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="7" class="empty">暂无奖品</td></tr>'}</tbody></table></div>`;
}
/** 商品末尾的身份组预览（仿 Discord 身份组提及胶囊；点击复制 <@&ID>） */
function rolePreviewHtml(roleId) {
  const id = roleId == null ? '' : String(roleId).trim();
  if (!id) return '<span class="mono">—</span>';
  return `<span class="shop-item-preview">预览：<button type="button" class="role-mention" data-role-id="${esc(id)}" title="身份组 ID：${esc(id)}（点击复制提及）">@身份组</button></span>`;
}
/** 分钟 → 小时显示（数据库仍存分钟） */
function fmtDurationHours(mins) {
  if (mins == null) return '永久';
  const h = mins / 60;
  const s = Number.isInteger(h) ? String(h) : h.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  return s + ' 小时';
}
function itemRowsHtml() {
  const rows = (state.seniorityItems || []).map((i) => {
    const isCard = i.item_type === 'INCOME_CARD';
    const isProp = i.item_type === 'PROP';
    return `
    <tr class="shop-item-row" data-item-id="${i.id}">
      <td class="drag-cell"><span class="shop-drag-handle" draggable="true" title="拖动排序" aria-label="拖动排序"></span></td>
      <td>${esc(i.name)}</td>
      <td>${isCard ? '延迟收益卡' : (isProp ? '道具' : '奖励身份组')}</td>
      <td>${i.price > 0 ? i.price + ' 资历' : ''}${i.price > 0 && i.jishi_price > 0 ? ' / ' : ''}${i.jishi_price > 0 ? stockFmt(i.jishi_price) + ' 斤鸡屎' : ''}${!(i.price > 0) && !(i.jishi_price > 0) ? '免费' : ''}</td>
      <td class="mono">${isCard ? '—' : (isProp ? ('道具：' + esc(prizePropName(i.prop_id)) + ' ×' + (i.prop_quantity || 1)) : (i.role_id ? esc(i.role_id) : '—'))}</td>
      <td>${isCard ? ('有效期 ' + (i.card_days > 0 ? i.card_days + ' 天' : '长期')) : (isProp ? '—' : fmtDurationHours(i.duration_minutes))}</td>
      <td>${i.per_user_limit == null ? '不限' : i.per_user_limit + (i.limit_reset_hours > 0 ? `（${i.limit_reset_hours}h刷新）` : '（终身）')}</td>
      <td>${i.stock == null ? '不限' : i.stock}</td>
      <td>${isCard ? (i.daily_income + ' / 天') : '—'}</td>
      <td>${i.announce ? '开启' : '关闭'}</td>
      <td>${i.enabled ? '已上架' : '已下架'}</td>
      <td>${(isCard || isProp) ? '—' : rolePreviewHtml(i.role_id)}</td>
      <td><div class="row-actions">
        <button class="btn btn-ghost btn-sm" onclick="restockItem(${i.id})">补货</button>
        <button class="btn btn-ghost btn-sm" onclick="editItem(${i.id})">编辑</button>
        <button class="btn btn-danger btn-sm" onclick="delItem(${i.id})">删除</button>
      </div></td>
    </tr>`;
  }).join('');
  return `<div class="table-wrap"><table>
    <thead><tr><th style="width:36px"></th><th>名称</th><th>类型</th><th>价格</th><th>身份组</th><th>时长</th><th>限购</th><th>库存</th><th>每日收益</th><th>购买公告</th><th>上架</th><th>预览</th><th style="text-align:right">操作</th></tr></thead>
    <tbody id="shop-items-body">${rows || '<tr><td colspan="13" class="empty">暂无商品</td></tr>'}</tbody></table></div>`;
}
/** 通用拖拽排序：只允许从 .shop-drag-handle 起拖，落位后自动保存
 *  cfg: { tbodyId, endpoint, idKey, onSaved(newList) }
 */
function bindSortDrag(cfg) {
  const tbody = document.getElementById(cfg.tbodyId);
  if (!tbody || tbody.dataset.dragBound === "1") return;
  tbody.dataset.dragBound = "1";
  let dragRow = null;
  let saving = false;
  const rowsSel = "tr.sort-row";
  const getOrder = () => Array.from(tbody.querySelectorAll(rowsSel)).map((tr) => Number(tr.dataset.rowId));
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  let originalOrder = getOrder();
  tbody.querySelectorAll(".shop-drag-handle").forEach((h) => {
    h.addEventListener("dragstart", (e) => {
      if (saving) { e.preventDefault(); return; }
      dragRow = h.closest(rowsSel);
      if (!dragRow) { e.preventDefault(); return; }
      dragRow.classList.add("dragging");
      try { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", dragRow.dataset.rowId); } catch { /* ignore */ }
    });
    h.addEventListener("dragend", async () => {
      if (!dragRow) return;
      dragRow.classList.remove("dragging");
      dragRow = null;
      const newOrder = getOrder();
      if (same(newOrder, originalOrder)) return;
      saving = true;
      document.body.style.cursor = "progress";
      try {
        const body = {};
        body[cfg.idKey || "ids"] = newOrder;
        const r = await api(cfg.endpoint, { method: "PUT", body: JSON.stringify(body) });
        originalOrder = newOrder.slice();
        if (cfg.onSaved) cfg.onSaved(r, newOrder);
        toast("排序已保存", "ok");
      } catch (e) {
        toast("排序保存失败：" + (e && e.message ? e.message : "未知错误"), "err");
        if (cfg.onFail) cfg.onFail();
      } finally {
        saving = false;
        document.body.style.cursor = "";
      }
    });
  });
  tbody.addEventListener("dragover", (e) => {
    if (!dragRow || saving) return;
    e.preventDefault();
    const target = e.target.closest(rowsSel);
    if (!target || target === dragRow) return;
    const rect = target.getBoundingClientRect();
    const after = (e.clientY - rect.top) > rect.height / 2;
    if (after) target.after(dragRow); else target.before(dragRow);
  });
  tbody.addEventListener("drop", (e) => { if (dragRow) e.preventDefault(); });
}

/** 板块股 / 股票商店 渲染后绑定拖拽（幂等，重复调用安全） */
function bindStockSortDrags() {
  bindSortDrag({
    tbodyId: "sector-body",
    endpoint: "/api/stock/sectors/reorder",
    idKey: "ids",
    onSaved: (r, ids) => {
      if (r && Array.isArray(r.sectors) && state.stock) {
        state.stock.sectors = r.sectors;
        state.stock.sectors = r.sectors.slice().sort((a, b) => (Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0)) || (Number(a.id) - Number(b.id)));
      }
    },
  });
  bindSortDrag({
    tbodyId: "stk-shop-body",
    endpoint: "/api/stock/shop/reorder",
    idKey: "ids",
    onSaved: (r) => { if (r && Array.isArray(r.items)) state.stockShopItems = r.items; },
    onFail: () => { const box = document.getElementById("stock-shop-box"); if (box) { box.innerHTML = stockShopHtml(); bindStockSortDrags(); } },
  });
}
/** 商店商品拖拽排序（原生 HTML5 DnD；仅从把手拖拽，拖放后自动保存） */
function bindShopDrag() {
  const tbody = document.getElementById('shop-items-body');
  if (!tbody) return;
  let dragRow = null;
  let saving = false;
  const getOrder = () => Array.from(tbody.querySelectorAll('tr.shop-item-row')).map((tr) => Number(tr.dataset.itemId));
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  let originalOrder = getOrder();
  tbody.querySelectorAll('.shop-drag-handle').forEach((h) => {
    h.addEventListener('dragstart', (e) => {
      if (saving) { e.preventDefault(); return; }
      dragRow = h.closest('tr.shop-item-row');
      if (!dragRow) { e.preventDefault(); return; }
      dragRow.classList.add('dragging');
      try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragRow.dataset.itemId); } catch { /* ignore */ }
    });
    h.addEventListener('dragend', async () => {
      if (!dragRow) return;
      dragRow.classList.remove('dragging');
      dragRow = null;
      const newOrder = getOrder();
      if (same(newOrder, originalOrder)) return;
      saving = true;
      document.body.style.cursor = 'progress';
      try {
        const r = await api('/api/seniority/shop/reorder', { method: 'PUT', body: JSON.stringify({ item_ids: newOrder }) });
        if (r && Array.isArray(r.items)) state.seniorityItems = r.items;
        originalOrder = newOrder.slice();
        toast('排序已保存', 'ok');
      } catch (e) {
        toast('排序保存失败：' + (e && e.message ? e.message : '未知错误'), 'err');
        renderSeniorityTab($('#admin-content'));
      } finally {
        saving = false;
        document.body.style.cursor = '';
      }
    });
  });
  tbody.addEventListener('dragover', (e) => {
    if (!dragRow || saving) return;
    e.preventDefault();
    const target = e.target.closest('tr.shop-item-row');
    if (!target || target === dragRow) return;
    const rect = target.getBoundingClientRect();
    const after = (e.clientY - rect.top) > rect.height / 2;
    if (after) target.after(dragRow); else target.before(dragRow);
  });
  tbody.addEventListener('drop', (e) => { if (dragRow) e.preventDefault(); });
}
/** UTC 毫秒 → 本地 datetime-local 字符串（YYYY-MM-DDTHH:mm）；空值返回 ''，避免显示 1970 */
function msToLocalInput(ms) {
  if (ms == null || ms === '') return '';
  const d = new Date(Number(ms));
  if (isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
/** 本地 datetime-local 字符串 → UTC 毫秒；空返回 null */
function localInputToMs(v) {
  if (!v) return null;
  const t = new Date(v).getTime();
  return Number.isFinite(t) ? t : null;
}
/** 活动状态：未配置/时间未设置/未开始/进行中/已结束 */
function checkinActivityStatus(cfg) {
  const reward = Number(cfg.activity_checkin_reward || 0);
  if (!reward) return '未配置（活动奖励为 0，不发放）';
  const s = cfg.activity_start, e = cfg.activity_end;
  if (s == null || e == null) return '时间未设置';
  const now = Date.now();
  if (now < Number(s)) return '未开始';
  if (now >= Number(e)) return '已结束';
  return '进行中';
}
/** 商品类型切换：延迟收益卡显示每日收益/有效期/结算文案，隐藏身份组/时长 */
function onItemTypeChangeShop() {
  const typeEl = $('#it-type');
  const type = typeEl ? typeEl.value : 'ROLE';
  const card = type === 'INCOME_CARD';
  const prop = type === 'PROP';
  const show = (id, v) => { const el = $('#' + id); if (el) el.style.display = v ? '' : 'none'; };
  show('it-role', !card && !prop);
  show('it-duration', !card && !prop);
  show('it-income', card);
  show('it-card-days', card);
  show('it-settle', card);
  show('it-card-hint', card);
  show('it-prop', prop);
  show('it-prop-qty', prop);
}
function onPrizeTypeChange() {
  const t = ($('#pz-type') && $('#pz-type').value) || 'ROLE';
  const prop = t === 'PROP';
  const show = (id, v) => { const el = $('#' + id); if (el) el.style.display = v ? '' : 'none'; };
  show('pz-role', !prop);
  show('pz-duration', !prop);
  show('pz-prop', prop);
  show('pz-prop-qty', prop);
}
function fmtMs(ms) {
  if (ms == null) return '-';
  const d = new Date(Number(ms));
  if (isNaN(d.getTime())) return '-';
  return d.toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
}
function activityStatusLabel(a) {
  if (a.status === 'ACTIVE') return '进行中';
  if (a.status === 'SETTLED') return '已结算';
  return a.status;
}
function renderActivities() {
  const box = $('#sen-activity-list');
  if (!box) return;
  const items = state.seniorityActivities || [];
  if (!items.length) { box.innerHTML = '<div class="empty">暂无活动</div>'; return; }
  box.innerHTML = `<div class="table-wrap"><table>
    <thead><tr><th>标题</th><th>目标身份组</th><th>奖励身份组</th><th>奖励时长</th><th>开始</th><th>结束</th><th>状态</th><th>获胜者</th><th style="text-align:right">操作</th></tr></thead>
    <tbody>${items.map((a) => `<tr>
      <td>${esc(a.title || '—')}</td>
      <td class="mono">${esc(a.target_role_id)}</td>
      <td class="mono">${esc(a.reward_role_id)}</td>
      <td>${a.reward_duration_minutes == null ? '永久' : fmtDurationHours(a.reward_duration_minutes)}</td>
      <td>${fmtMs(a.start_at)}</td>
      <td>${fmtMs(a.end_at)}</td>
      <td>${activityStatusLabel(a)}</td>
      <td>${a.winner_user_id ? (esc(a.winner_user_id) + (a.winner_minutes != null ? '（' + a.winner_minutes + ' 分钟）' : '')) : '—'}</td>
      <td><div class="row-actions">
        ${a.status === 'ACTIVE' ? `<button class="btn btn-ghost btn-sm" onclick="settleActivity(${a.id})">结算</button>` : ''}
        <button class="btn btn-danger btn-sm" onclick="deleteActivity(${a.id})">删除</button>
      </div></td>
    </tr>`).join('')}</tbody></table></div>`;
}
async function loadActivities() {
  const box = $('#sen-activity-list');
  if (!box) return;
  box.innerHTML = '<div class="empty">加载中…</div>';
  try {
    const d = await api('/api/seniority/activities');
    state.seniorityActivities = d.items || [];
    renderActivities();
  } catch (e) {
    box.innerHTML = '<div class="empty">' + esc(e.message) + '</div>';
  }
}
async function saveActivity() {
  const title = $('#act-title').value.trim();
  const target = $('#act-target').value.trim();
  const reward = $('#act-reward').value.trim();
  const hours = $('#act-duration').value.trim();
  const start = localInputToMs($('#act-start').value);
  const end = localInputToMs($('#act-end').value);
  if (!/^\d{6,25}$/.test(target)) { toast('目标身份组 ID 格式不正确', 'err'); return; }
  if (!/^\d{6,25}$/.test(reward)) { toast('奖励身份组 ID 格式不正确', 'err'); return; }
  if (start == null || end == null) { toast('请填写开始与结束时间', 'err'); return; }
  if (start >= end) { toast('结束时间必须晚于开始时间', 'err'); return; }
  const duration = hours === '' ? null : Math.round(parseFloat(hours) * 60);
  try {
    await api('/api/seniority/activities', { method: 'POST', body: JSON.stringify({ title, target_role_id: target, reward_role_id: reward, reward_duration_minutes: duration, start_at: start, end_at: end }) });
    toast('活动已添加', 'ok');
    loadActivities();
  } catch (e) { toast('添加失败：' + e.message, 'err'); }
}
async function settleActivity(id) {
  if (!confirm('确认立即结算该活动？累计时长最多者将获得奖励身份组。')) return;
  try {
    const r = await api(`/api/seniority/activities/${id}/settle`, { method: 'POST' });
    toast(r.message || '已结算', 'ok');
    loadActivities();
  } catch (e) { toast('结算失败：' + e.message, 'err'); }
}
async function deleteActivity(id) {
  if (!confirm('确定删除该活动？参与统计会一并删除。')) return;
  try { await api(`/api/seniority/activities/${id}`, { method: 'DELETE' }); toast('已删除', 'ok'); loadActivities(); } catch (e) { toast(e.message, 'err'); }
}
async function loadTasks() {
  const box = $('#sen-task-list');
  if (!box) return;
  box.innerHTML = '<div class="empty">加载中…</div>';
  try {
    const d = await api('/api/seniority/tasks');
    state.seniorityTasks = d.items || [];
    renderTasks();
  } catch (e) {
    box.innerHTML = '<div class="empty">' + esc(e.message) + '</div>';
  }
}
function renderTasks() {
  const box = $('#sen-task-list');
  if (!box) return;
  const items = state.seniorityTasks || [];
  if (!items.length) { box.innerHTML = '<div class="empty">暂无任务</div>'; return; }
  box.innerHTML = `<div class="table-wrap"><table>
    <thead><tr><th>任务名称</th><th>条件</th><th>奖励资历</th><th>状态</th><th style="text-align:right">操作</th></tr></thead>
    <tbody>${items.map((t) => `<tr>
      <td>${esc(t.title || '日榜前 ' + t.top_n)}</td>
      <td>日榜前 ${t.top_n} 名</td>
      <td>+${t.reward}</td>
      <td>${t.enabled ? '启用' : '停用'}</td>
      <td><div class="row-actions">
        <button class="btn btn-ghost btn-sm" onclick="toggleTask(${t.id})">${t.enabled ? '停用' : '启用'}</button>
        <button class="btn btn-danger btn-sm" onclick="deleteTaskRow(${t.id})">删除</button>
      </div></td>
    </tr>`).join('')}</tbody></table></div>`;
}
async function saveTaskForm() {
  const title = $('#task-title').value.trim();
  const topN = parseInt($('#task-topn').value, 10);
  const reward = parseInt($('#task-reward').value, 10);
  if (!Number.isInteger(topN) || topN < 1 || topN > 20) { toast('前 N 名须为 1-20 的整数', 'err'); return; }
  if (!Number.isInteger(reward) || reward < 1 || reward > 100000) { toast('奖励资历须为 1-100000 的整数', 'err'); return; }
  try {
    await api('/api/seniority/tasks', { method: 'POST', body: JSON.stringify({ title, top_n: topN, reward, enabled: 1 }) });
    toast('任务已添加', 'ok');
    $('#task-title').value = '';
    $('#task-topn').value = '';
    $('#task-reward').value = '';
    loadTasks();
  } catch (e) { toast('添加失败：' + e.message, 'err'); }
}
async function toggleTask(id) {
  const t = (state.seniorityTasks || []).find((x) => x.id === id);
  if (!t) return;
  try {
    await api('/api/seniority/tasks', { method: 'POST', body: JSON.stringify({ id: t.id, title: t.title, top_n: t.top_n, reward: t.reward, enabled: t.enabled ? 0 : 1 }) });
    toast(t.enabled ? '已停用' : '已启用', 'ok');
    loadTasks();
  } catch (e) { toast(e.message, 'err'); }
}
async function deleteTaskRow(id) {
  if (!confirm('确定删除该任务？已发放的奖励不受影响。')) return;
  try { await api(`/api/seniority/tasks/${id}`, { method: 'DELETE' }); toast('已删除', 'ok'); loadTasks(); } catch (e) { toast(e.message, 'err'); }
}
async function loadPushes() {
  const box = $('#sen-push-list');
  if (!box) return;
  box.innerHTML = '<div class="empty">加载中…</div>';
  try {
    const d = await api('/api/seniority/heat-pushes?status=PENDING');
    state.heatPushes = d.items || [];
    renderPushes();
  } catch (e) {
    box.innerHTML = '<div class="empty">' + esc(e.message) + '</div>';
  }
}
function pushEntries(row) {
  try { const arr = JSON.parse(row.entries); return Array.isArray(arr) ? arr : []; } catch { return []; }
}
function renderPushes() {
  const box = $('#sen-push-list');
  if (!box) return;
  const items = state.heatPushes || [];
  if (!items.length) { box.innerHTML = '<div class="empty">暂无待确认推送</div>'; return; }
  box.innerHTML = `<div class="table-wrap"><table>
    <thead><tr><th>日期</th><th>发起人</th><th>条数</th><th>含作者</th><th>提交时间</th><th style="text-align:right">操作</th></tr></thead>
    <tbody>${items.map((p) => {
      const arr = pushEntries(p);
      const withOwner = arr.filter((e) => (e.owner_id || '').trim()).length;
      return `<tr>
        <td>${esc(p.day || '')}</td>
        <td class="mono">${esc(p.requested_by || '—')}</td>
        <td>${arr.length}</td>
        <td>${withOwner}/${arr.length}</td>
        <td>${esc(p.created_at || '')}</td>
        <td><div class="row-actions">
          <button class="btn btn-ghost btn-sm" onclick="confirmPush(${p.id})">确认并结算</button>
          <button class="btn btn-danger btn-sm" onclick="rejectPush(${p.id})">否决</button>
        </div></td>
      </tr>`;
    }).join('')}</tbody></table></div>`;
}
async function confirmPush(id) {
  if (!confirm('确认结算这次推送？将按「日榜前 N 名」任务给对应作者发资历，重复确认不会重复发。')) return;
  try {
    const r = await api(`/api/seniority/heat-pushes/${id}/confirm`, { method: 'POST' });
    toast(r.message || '已结算', 'ok');
    loadPushes();
    loadSeniorityAccounts(1);
  } catch (e) { toast('结算失败：' + e.message, 'err'); }
}
async function rejectPush(id) {
  if (!confirm('确认否决这次推送？本次不会发放任何奖励。')) return;
  try {
    const r = await api(`/api/seniority/heat-pushes/${id}/reject`, { method: 'POST' });
    toast(r.message || '已否决', 'ok');
    loadPushes();
  } catch (e) { toast('否决失败：' + e.message, 'err'); }
}
