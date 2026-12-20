/* 综合管理前端 · FS大盘/板块/推送与股票参数保存（自 admin-stock-sections.js 拆出）。 */
// ---------- FS 大盘（重要人物指数） ----------
function fsSectorOf() {
  const list = (state.stock && state.stock.sectors) || [];
  for (let i = 0; i < list.length; i++) if (list[i].symbol === 'FS') return list[i];
  return null;
}
function fsPanelHtml() {
  const st = state.stock || {};
  const fs = st.fs || {};
  const sec = fsSectorOf();
  const price = fs.price != null ? fs.price : sec ? sec.price : 30;
  const base = fs.base != null ? fs.base : sec ? sec.base_price : 30;
  const seq = fs.seq != null ? fs.seq : 0;
  const lb = fs.last_bucket;
  const lbText = lb
    ? `最近一桶：新帖 ${lb.posts} · 说话 ${lb.messages} → 信息量 ${lb.info}`
    : '还没有收到过重要人物数据（等热度机器人推送 people 数组）';
  return `
    <div class="filters" style="align-items:center">
      <label style="font-size:12px;color:var(--text-dim)">重要人物 Discord ID（留空 = 用推送里的第一个）<br><input id="fs-person" value="${esc(fs.person_id || '')}" placeholder="纯数字用户 ID" style="min-width:230px"></label>
      <label style="font-size:12px;color:var(--text-dim)">波动窗口（小时，0.5-168）<br><input id="fs-window" type="number" min="0.5" max="168" step="0.5" value="${stockFmt(fs.window_hours ?? 6)}" style="width:160px"></label>
      <label style="font-size:12px;color:var(--text-dim)">敏感度（偏离 100% 时的涨跌比例）<br><input id="fs-factor" type="number" min="0.001" step="0.001" value="${stockFmt(sec ? sec.factor : 0.05)}" style="width:170px"></label>
      <label style="font-size:12px;color:var(--text-dim)">单次波动上限（%）<br><input id="fs-pct" type="number" min="0" max="100" step="0.1" value="${stockFmt(sec ? sec.max_step_pct : 5)}" style="width:170px"></label>
      <label style="font-size:12px;color:var(--text-dim)">FS手续费（%，空 = 跟随板块股默认）<br><input id="fs-fee" type="number" min="1" max="100" step="1" placeholder="跟随板块股" value="${sec && sec.fee_percent != null ? stockFmt(sec.fee_percent) : ''}" style="width:200px"></label>
      <label style="font-size:12px;color:var(--text-dim)">FS手续费门槛（资历，空 = 跟随板块股默认）<br><input id="fs-fee-th" type="number" min="0" step="1" placeholder="跟随板块股" value="${sec && sec.fee_threshold != null ? stockFmt(sec.fee_threshold) : ''}" style="width:230px"></label>
      <button class="btn btn-ghost" onclick="saveFsPerson()">保存人物与窗口</button>
      <button class="btn btn-ghost" onclick="saveFsConfig()">保存参数</button>
    </div>
    <div class="filters" style="align-items:center;margin-top:8px">
      <label style="font-size:12px;color:var(--text-dim)">手动推进（-/+数字）<br><input id="fs-delta" placeholder="+1.5 或 -0.8" style="width:170px"></label>
      <button class="btn" onclick="advanceFs()">推进FS</button>
      <button class="btn btn-ghost" onclick="rollbackFs()">回滚一次</button>
    </div>
    <div class="form-hint">当前 ${stockFmt(price)} 资历（第 ${seq} 个点）· 地平线（基准）${stockFmt(base)} 资历 · ${lbText}</div>
    <div class="form-hint">信息量 = 3 × 新帖数 + 说话次数（窗口内累加）；涨跌 = 现价 × 敏感度 ×（信息量 − 前 10 个窗口均值）÷ max(均值,1)，再按单次波动上限截断，窗口末才推一次价格。</div>
    <div class="form-hint">手续费两处都留空就用「板块股手续费」的值；只填比例或只填门槛时另一项仍跟随板块股。做空配置与敞口上限继承现有大盘。</div>
  `;
}
async function saveFsPerson() {
  const el = $('#fs-person');
  if (!el) return;
  const userId = el.value.trim();
  if (userId && !/^\d{5,25}$/.test(userId)) { toast('重要人物 ID 须为纯数字的 Discord 用户 ID', 'err'); return; }
  const wEl = $('#fs-window');
  const rawWindow = wEl ? String(wEl.value || '').trim() : '';
  const windowHours = rawWindow === '' ? undefined : Number(rawWindow);
  if (windowHours !== undefined && (!Number.isFinite(windowHours) || windowHours < 0.5 || windowHours > 168)) {
    toast('波动窗口须为 0.5-168 小时', 'err');
    return;
  }
  try {
    const d = await api('/api/stock/fs-person', { method: 'POST', body: JSON.stringify({ user_id: userId, window_hours: windowHours }) });
    await reloadStockTab();
    toast(d.changed ? '已保存（重要人物 / 波动窗口）' : '没有变化', 'ok');
  } catch (e) {
    toast('保存失败：' + e.message, 'err');
  }
}
async function saveFsConfig() {
  const sec = fsSectorOf();
  if (!sec) { toast('后台找不到 FS 板块，请先应用迁移 v49', 'err'); return; }
  const factor = Number($('#fs-factor').value);
  const pct = Number($('#fs-pct').value);
  if (!(factor > 0)) { toast('敏感度须大于 0', 'err'); return; }
  if (!(pct >= 0 && pct <= 100)) { toast('单次波动上限须为 0-100', 'err'); return; }
  const rawFee = String(($('#fs-fee') || {}).value || '').trim();
  const rawFeeTh = String(($('#fs-fee-th') || {}).value || '').trim();
  if (rawFee !== '') {
    const v = Number(rawFee);
    if (!Number.isInteger(v) || v < 1 || v > 100) { toast('FS 手续费须为 1-100 的整数（留空 = 跟随板块股默认）', 'err'); return; }
  }
  if (rawFeeTh !== '' && !/^\d+$/.test(rawFeeTh)) { toast('FS 手续费门槛须为 0 或正整数（留空 = 跟随板块股默认）', 'err'); return; }
  try {
    await api('/api/stock/sectors', {
      method: 'POST',
      body: JSON.stringify({
        id: sec.id,
        symbol: sec.symbol,
        name: sec.name,
        enabled: sec.enabled ? 1 : 0,
        base_price: sec.base_price,
        factor,
        window_minutes: sec.window_minutes,
        max_step_pct: pct,
        round_qty_limit: sec.round_qty_limit || 0,
        exposure_cap: sec.exposure_cap || 0,
        fee_percent: rawFee === '' ? null : Number(rawFee),
        fee_threshold: rawFeeTh === '' ? null : Number(rawFeeTh),
      }),
    });
    await reloadStockTab();
    toast('FS 参数已保存', 'ok');
  } catch (e) {
    toast('保存失败：' + e.message, 'err');
  }
}
async function advanceFs() {
  const el = $('#fs-delta');
  if (!el) return;
  const raw = el.value.trim();
  if (!/^[+-]?\d+(\.\d+)?$/.test(raw)) { toast('请输入形如 +1.5 或 -0.8 的数字', 'err'); return; }
  const newsEl = $('#stock-news');
  const news = newsEl ? newsEl.value.trim() : '';
  try {
    await api('/api/stock/advance', { method: 'POST', body: JSON.stringify({ delta: parseFloat(raw), news, symbol: 'FS' }) });
    await reloadStockTab();
    toast('FS 大盘已推进', 'ok');
  } catch (e) {
    toast('推进失败：' + e.message, 'err');
  }
}
async function rollbackFs() {
  if (!confirm('确认回滚 FS 大盘最近一次推进？')) return;
  try {
    await api('/api/stock/rollback', { method: 'POST', body: JSON.stringify({ symbol: 'FS' }) });
    await reloadStockTab();
    toast('FS 大盘已回滚一次', 'ok');
  } catch (e) {
    toast('回滚失败：' + e.message, 'err');
  }
}
async function reloadStockTab() {
  const d = await api('/api/stock');
  mergeStockState(d);
  state.stockBroadcastChannel = d.broadcast_channel_id || '';
  const box = $('#admin-content');
  if (box) box.innerHTML = stockTabHtml();
}

async function advanceStock() {
  const el = $('#stock-delta');
  if (!el) return;
  const raw = el.value.trim();
  if (!/^[+-]?\d+(\.\d+)?$/.test(raw)) { toast('请输入形如 +1.5 或 -0.8 的数字', 'err'); return; }
  const delta = parseFloat(raw);
  const newsEl = $('#stock-news');
  const news = newsEl ? newsEl.value.trim() : '';
  if (news.length > 200) { toast('新闻不超过 200 字', 'err'); return; }
  try {
    const d = await api('/api/stock/advance', { method: 'POST', body: JSON.stringify({ delta, news }) });
    mergeStockState(d);
    const content = $('#admin-content');
    if (content) content.innerHTML = stockTabHtml();
    toast(news ? '已推进并记录新闻' : '已推进', 'ok');
  } catch (e) {
    toast('推进失败：' + e.message, 'err');
  }
}
async function rollbackStock() {
  const st = state.stock || { base: 10, points: [] };
  if (!st.points || st.points.length <= 1) { toast('没有可回滚的推进记录', 'err'); return; }
  if (!confirm('确认回滚最近一次推进？将删除最新的一个走势点。')) return;
  try {
    const d = await api('/api/stock/rollback', { method: 'POST', body: JSON.stringify({}) });
    mergeStockState(d);
    const content = $('#admin-content');
    if (content) content.innerHTML = stockTabHtml();
    toast('已回滚一次', 'ok');
  } catch (e) {
    toast('回滚失败：' + e.message, 'err');
  }
}
function sectorRowsHtml() {
  const list = (state.stock && state.stock.sectors) || [];
  if (!list.length) return '<div class="table-wrap"><table><tbody><tr><td class="empty">暂无板块股</td></tr></tbody></table></div>';
  const rows = list.map((s) => `<tr class="sort-row" data-row-id="${s.id}">
    <td class="drag-cell"><span class="shop-drag-handle" draggable="true" title="拖动排序" aria-label="拖动排序"></span></td>
    <td class="mono">${esc(s.symbol)}</td>
    <td>${esc(s.name)}</td>
    <td>${stockFmt(s.base_price)}</td>
    <td>${stockFmt(s.factor)}</td>
    <td>${s.window_minutes} 分钟</td>
    <td>${stockFmt(s.max_step_pct)}%</td>
    <td>${s.round_qty_limit > 0 ? s.round_qty_limit + ' 张' : '继承'}</td>
    <td>${s.fee_percent == null ? '继承' : stockFmt(s.fee_percent) + '%'} / ${s.fee_threshold == null ? '继承' : stockFmt(s.fee_threshold)}</td>
    <td>${s.exposure_cap > 0 ? s.exposure_cap + ' 张' : '继承'}</td>
    <td>${stockFmt(s.price ?? s.base_price)}（${s.delta >= 0 ? '+' : ''}${stockFmt(s.delta ?? 0)}）</td>
    <td>${s.enabled ? '启用' : '停用'}</td>
    <td><div class="row-actions">
      <button class="btn btn-ghost btn-sm" onclick="editSector(${s.id})">编辑</button>
      <button class="btn btn-danger btn-sm" onclick="deleteSectorRow(${s.id})">删除</button>
    </div></td>
  </tr>`).join('');
  return `<div class="table-wrap"><table>
    <thead><tr><th style="width:36px"></th><th>代码</th><th>名称</th><th>基准价</th><th>敏感度</th><th>窗口</th><th>单次上限</th><th>每轮额度</th><th>手续费 / 门槛</th><th>敞口上限</th><th>现价</th><th>状态</th><th style="text-align:right">操作</th></tr></thead>
    <tbody id="sector-body">${rows}</tbody></table></div>`;
}
// ---------- 推送明细 ----------
const PUSH_SKIP_REASON = {
  unknown_key: '后台无此板块',
  disabled: '后台已停用',
  duplicate_bucket: '该时间桶已计过',
  accumulating: 'FS窗口累积中（未到窗口末）',
  missing_signature: '缺少签名头',
  stale_timestamp: '时间戳过期（本机时间偏差超过 5 分钟）',
  bad_signature: '签名不匹配（secret 与后台 HEAT_WEBHOOK_SECRET 不一致）',
  bad_json: '请求体不是合法 JSON',
  stalled: '热度推送断流（超过 45 分钟没收到数据）',
  empty_sectors: 'sectors 为空',
};
function pushLogTime(ts) {
  const d = new Date(Number(ts) * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
function stockPushRowsHtml() {
  const list = state.stockPushLog || [];
  if (!list.length) return '<div class="table-wrap"><table><tbody><tr><td class="empty">还没有推送记录</td></tr></tbody></table></div>';
  const rows = list.map((log) => {
    const items = (log.detail || []).map((it) => {
      const name = it.name ? `${esc(it.symbol)} ${esc(it.name)}` : esc(it.key);
      const num = `${it.posts} 帖 / ${it.replies} 回`;
      if (it.status === 'test') {
        const deltaText = `${it.delta >= 0 ? '+' : ''}${stockFmt(it.delta)}`;
        return `<div style="color:var(--accent)">${name}：${num} → 测试：若推送将 <b>${deltaText}</b>（现价 ${stockFmt(it.price)} 不变）</div>`;
      }
      if (it.status === 'applied') {
        const deltaText = `${it.delta >= 0 ? '+' : ''}${stockFmt(it.delta)}`;
        const fb = it.reason === 'fallback_random' || it.reason === 'fallback_missing' ? '（缺失数据·随机兜底）' : '';
        return `<div>${name}：${num} → <b>${deltaText}</b> 现价 ${stockFmt(it.price)}${fb}</div>`;
      }
      return `<div style="color:var(--text-skip)">${name}：${num} → 跳过（${PUSH_SKIP_REASON[it.reason] || esc(it.reason)}）</div>`;
    });
    return `<tr>
      <td class="mono" style="white-space:nowrap">${pushLogTime(log.bucket_start)}</td>
      <td>${log.received}</td>
      <td>${log.applied}</td>
      <td>${log.skipped}</td>
      <td>${log.fallback || 0}</td>
      <td>${log.liquidated || 0}</td>
      <td>${items.join('') || '<span class="mono">-</span>'}</td>
    </tr>`;
  }).join('');
  return `<div class="table-wrap"><table>
    <thead><tr><th>时间桶</th><th>收到</th><th>命中</th><th>跳过</th><th>兜底</th><th>爆仓</th><th>明细</th></tr></thead>
    <tbody>${rows}</tbody></table></div>`;
}
async function loadStockPushLog() {
  const sel = $('#push-log-limit');
  const limit = sel ? Number(sel.value) || 20 : 20;
  try {
    const d = await api('/api/stock/push-log?limit=' + limit);
    state.stockPushLog = d.logs || [];
    const box = $('#push-log-table');
    if (box) box.innerHTML = stockPushRowsHtml();
  } catch (e) {
    toast('加载推送明细失败：' + e.message, 'err');
  }
}
function resetSectorForm() {
  state.sectorEditId = null;
  ['sec-symbol', 'sec-name', 'sec-base', 'sec-factor', 'sec-window', 'sec-pct', 'sec-rq', 'sec-cap', 'sec-fee', 'sec-fee-th'].forEach((id) => { const el = $('#' + id); if (el) el.value = ''; });
  const en = $('#sec-enabled'); if (en) en.checked = true;
}
function editSector(id) {
  const s = ((state.stock && state.stock.sectors) || []).find((x) => x.id === id);
  if (!s) return;
  state.sectorEditId = id;
  $('#sec-symbol').value = s.symbol;
  $('#sec-name').value = s.name;
  $('#sec-base').value = s.base_price;
  $('#sec-factor').value = s.factor;
  $('#sec-window').value = s.window_minutes;
  $('#sec-pct').value = s.max_step_pct;
  $('#sec-rq').value = s.round_qty_limit || 0;
  $('#sec-cap').value = s.exposure_cap || 0;
  $('#sec-fee').value = s.fee_percent == null ? '' : s.fee_percent;
  $('#sec-fee-th').value = s.fee_threshold == null ? '' : s.fee_threshold;
  $('#sec-enabled').checked = !!s.enabled;
}
async function saveSectorForm() {
  const symbol = $('#sec-symbol').value.trim().toUpperCase();
  const name = $('#sec-name').value.trim();
  const base = parseFloat($('#sec-base').value);
  const factor = parseFloat($('#sec-factor').value);
  const windowMinutes = parseInt($('#sec-window').value, 10);
  const pct = parseFloat($('#sec-pct').value);
  const rawRq = String($('#sec-rq').value || '').trim();
  const rawCap = String($('#sec-cap').value || '').trim();
  const rawFee = String($('#sec-fee').value || '').trim();
  const rawFeeTh = String($('#sec-fee-th').value || '').trim();
  if (!/^[A-Z0-9_]{2,12}$/.test(symbol)) { toast('代码须为 2-12 位大写字母/数字/下划线', 'err'); return; }
  if (!name) { toast('请填写板块名称', 'err'); return; }
  if (!(base > 0)) { toast('基准价须大于 0', 'err'); return; }
  if (!(factor > 0)) { toast('敏感度须大于 0', 'err'); return; }
  if (!(windowMinutes >= 5)) { toast('窗口须 ≥ 5 分钟', 'err'); return; }
  if (!(pct >= 0)) { toast('单次上限须 ≥ 0', 'err'); return; }
  if (rawRq !== '' && !/^\d+$/.test(rawRq)) { toast('每轮额度须为 0 或正整数（0 = 继承板块全局值）', 'err'); return; }
  if (rawCap !== '' && !/^\d+$/.test(rawCap)) { toast('敞口上限须为 0 或正整数（0 = 继承敞口配置）', 'err'); return; }
  if (rawFee !== '') {
    const v = Number(rawFee);
    if (!Number.isInteger(v) || v < 1 || v > 100) { toast('该板块手续费须为 1-100 的整数（留空 = 继承全局）', 'err'); return; }
  }
  if (rawFeeTh !== '' && !/^\d+$/.test(rawFeeTh)) { toast('该板块手续费门槛须为 0 或正整数（留空 = 继承全局）', 'err'); return; }
  try {
    await api('/api/stock/sectors', { method: 'POST', body: JSON.stringify({ id: state.sectorEditId || undefined, symbol, name, base_price: base, factor, window_minutes: windowMinutes, max_step_pct: pct, round_qty_limit: rawRq === '' ? 0 : Number(rawRq), exposure_cap: rawCap === '' ? 0 : Number(rawCap), fee_percent: rawFee === '' ? null : Number(rawFee), fee_threshold: rawFeeTh === '' ? null : Number(rawFeeTh), enabled: $('#sec-enabled').checked ? 1 : 0 }) });
    toast('板块已保存', 'ok');
    resetSectorForm();
    await loadStockSectors();
  } catch (e) { toast('保存失败：' + e.message, 'err'); }
}
async function deleteSectorRow(id) {
  if (!confirm('确定删除该板块股？其走势点会保留但不再更新。')) return;
  try {
    const d = await api(`/api/stock/sectors/${id}`, { method: 'DELETE' });
    if (d && Array.isArray(d.sectors)) state.stock.sectors = d.sectors;
    const box = $('#sector-table'); if (box) box.innerHTML = sectorRowsHtml();
    setTimeout(() => { try { bindStockSortDrags(); } catch (e) { /* ignore */ } }, 0);
    toast('已删除', 'ok');
  } catch (e) { toast('删除失败：' + e.message, 'err'); }
}
async function loadStockSectors() {
  try {
    const d = await api('/api/stock');
    mergeStockState(d);
    state.stockBroadcastChannel = d.broadcast_channel_id || state.stockBroadcastChannel || '';
    const box = $('#sector-table'); if (box) box.innerHTML = sectorRowsHtml();
    setTimeout(() => { try { bindStockSortDrags(); } catch (e) { /* ignore */ } }, 0);
    const rq = $('#sec-round-qty');
    if (rq) rq.value = String(((state.stock.exposure || {}).sector_round_qty) ?? 0);
  } catch (e) { toast('加载板块失败：' + e.message, 'err'); }
}
async function saveStockBroadcastChannel() {
  const el = $('#bc-channel');
  if (!el) return;
  const channel = el.value.trim();
  if (channel && !/^\d{15,25}$/.test(channel)) { toast('频道 ID 须为纯数字（可留空解绑）', 'err'); return; }
  try {
    const d = await api('/api/stock/broadcast-config', { method: 'POST', body: JSON.stringify({ channel_id: channel }) });
    state.stockBroadcastChannel = d.broadcast_channel_id || '';
    const content = $('#admin-content');
    if (content) content.innerHTML = stockTabHtml();
    toast(channel ? '播报频道已绑定' : '已解绑播报频道', 'ok');
  } catch (e) {
    toast('保存失败：' + e.message, 'err');
  }
}
async function sendStockBroadcastNews() {
  const el = $('#stock-news');
  if (!el) return;
  const content = el.value.trim();
  if (!content) { toast('请先在新闻框里填写内容', 'err'); return; }
  if (content.length > 200) { toast('新闻不超过 200 字', 'err'); return; }
  try {
    await api('/api/stock/broadcast', { method: 'POST', body: JSON.stringify({ content }) });
    toast('新闻已播报', 'ok');
    const st = state.stock;
    if (st) {
      const d = await api('/api/stock');
      mergeStockState(d);
      state.stockBroadcastChannel = d.broadcast_channel_id || '';
      const box = $('#admin-content');
      if (box) box.innerHTML = stockTabHtml();
    }
  } catch (e) {
    toast('发送失败：' + e.message, 'err');
  }
}
async function saveStockBetConfig() {
  const g = (id) => { const el = $(id); return el ? parseInt(el.value, 10) : NaN; };
  const moves = g('#bet-moves');
  const mult = g('#bet-mult');
  const bmin = g('#bet-min');
  const bmax = g('#bet-max');
  if (!(moves >= 1 && moves <= 100)) { toast('结算等待波动次数须为 1-100 的整数', 'err'); return; }
  if (!(mult >= 1 && mult <= 100)) { toast('赔率倍数须为 1-100 的整数', 'err'); return; }
  if (!(bmin >= 0)) { toast('下注金额下限须为非负整数', 'err'); return; }
  if (!(bmax >= bmin)) { toast('下注金额上限须 ≥ 下限', 'err'); return; }
  try {
    const d = await api('/api/stock/bet-config', { method: 'POST', body: JSON.stringify({ settle_moves: moves, payout_multiplier: mult, bet_min: bmin, bet_max: bmax }) });
    const st = state.stock || { base: 10, points: [] };
    mergeStockState(d);
    const content = $('#admin-content');
    if (content) content.innerHTML = stockTabHtml();
    toast('观望设置已保存', 'ok');
  } catch (e) {
    toast('保存失败：' + e.message, 'err');
  }
}
async function saveStockRoundLimit() {
  const el = $('#stock-round-limit');
  if (!el) return;
  const raw = String(el.value || '').trim();
  if (!/^\d+$/.test(raw)) { toast('每轮额度须为 0 或正整数', 'err'); return; }
  const limit = Number(raw);
  if (limit > 100000) { toast('每轮额度不能超过 100000', 'err'); return; }
  try {
    const d = await api('/api/stock/round-limit', { method: 'POST', body: JSON.stringify({ main_round_qty_limit: limit }) });
    const st = state.stock || {};
    state.stock = { ...st, main_round_qty_limit: d.main_round_qty_limit ?? limit };
    const content = $('#admin-content');
    if (content) content.innerHTML = stockTabHtml();
    toast(d.changed ? `大盘每轮额度已设为 ${limit} 张` : `大盘每轮额度未变化（${limit} 张）`, 'ok');
  } catch (e) {
    toast(e.message || '保存失败', 'err');
  }
}
async function saveStockShortConfig() {
  const g = (id) => { const el = $(id); return el ? parseInt(el.value, 10) : NaN; };
  const margin = g('#short-margin');
  const levMin = (() => { const el = $('#lev-min'); return el ? Math.round(parseFloat(el.value) * 100) / 100 : NaN; })();
  const levMax = (() => { const el = $('#lev-max'); return el ? Math.round(parseFloat(el.value) * 100) / 100 : NaN; })();
  if (!(margin >= 10 && margin <= 100)) { toast('保证金比例须为 10-100 的整数', 'err'); return; }
  if (!(levMin >= 0.1 && levMin <= 100)) { toast('杠杆下限须为 0.1-100 的数值', 'err'); return; }
  if (!(levMax >= levMin && levMax <= 100)) { toast('杠杆上限须 ≥ 下限且 ≤ 100', 'err'); return; }
  try {
    const d = await api('/api/stock/short-config', { method: 'POST', body: JSON.stringify({ margin_percent: margin, lev_min: levMin, lev_max: levMax }) });
    mergeStockState(d);
    const content = $('#admin-content');
    if (content) content.innerHTML = stockTabHtml();
    toast('做空配置已保存', 'ok');
  } catch (e) {
    toast('保存失败：' + e.message, 'err');
  }
}
async function saveStockFee() {
  const el = $('#stock-fee');
  if (!el) return;
  const raw = el.value.trim();
  if (!/^\d+$/.test(raw)) { toast('手续费比例须为 1-100 的整数', 'err'); return; }
  const fee = parseInt(raw, 10);
  if (fee < 1 || fee > 100) { toast('手续费比例须为 1-100 的整数', 'err'); return; }
  const thresholdEl = $('#stock-fee-threshold');
  const rawThreshold = thresholdEl ? thresholdEl.value.trim() : '';
  if (rawThreshold !== '' && !/^\d+$/.test(rawThreshold)) { toast('手续费门槛须为 0 或正整数', 'err'); return; }
  const feeThreshold = rawThreshold === '' ? null : parseInt(rawThreshold, 10);
  const newsEl = $('#stock-news');
  const news = newsEl ? newsEl.value.trim() : '';
  if (news.length > 200) { toast('新闻不超过 200 字', 'err'); return; }
  try {
    const payload = { fee_percent: fee, news };
    if (feeThreshold !== null) payload.fee_threshold = feeThreshold;
    const d = await api('/api/stock/fee', { method: 'POST', body: JSON.stringify(payload) });
    const st = state.stock || { base: 10, points: [] };
    mergeStockState(d);
    const content = $('#admin-content');
    if (content) content.innerHTML = stockTabHtml();
    toast(d.changed ? `手续费已调整为 ${fee}%` : `手续费未变化（${fee}%）`, 'ok');
  } catch (e) {
    toast('保存失败：' + e.message, 'err');
  }
}

// 板块股默认手续费（只改板块股，不动大盘比例）
async function saveSectorFeeDefaults() {
  const feeEl = $('#sec-def-fee');
  const thEl = $('#sec-def-fee-th');
  if (!feeEl || !thEl) return;
  const rawFee = String(feeEl.value || '').trim();
  const rawTh = String(thEl.value || '').trim();
  if (rawFee !== '') {
    const v = Number(rawFee);
    if (!Number.isInteger(v) || v < 1 || v > 100) { toast('板块股手续费须为 1-100 的整数（留空 = 跟随大盘）', 'err'); return; }
  }
  if (rawTh !== '' && !/^\d+$/.test(rawTh)) { toast('板块股手续费门槛须为 0 或正整数（留空 = 跟随大盘）', 'err'); return; }
  try {
    // 大盘比例保持不变，只带板块股默认值
    const st = state.stock || {};
    const payload = {
      fee_percent: Number(st.fee_percent ?? 5),
      sector_fee_percent: rawFee === '' ? null : Number(rawFee),
      sector_fee_threshold: rawTh === '' ? null : Number(rawTh),
    };
    const d = await api('/api/stock/fee', { method: 'POST', body: JSON.stringify(payload) });
    mergeStockState(d);
    const content = $('#admin-content');
    if (content) content.innerHTML = stockTabHtml();
    toast(d.sector_changed ? '板块股手续费已保存' : '板块股手续费未变化', 'ok');
  } catch (e) {
    toast('保存失败：' + e.message, 'err');
  }
}


