/* 综合管理前端 · 道具管理模块（拆分自 app.js） */
// ---------- 道具管理 ----------
function propEffectOptionsHtml() {
  const list = state.propEffectTypes || [];
  return '<option value="">效果类型：仅展示</option>' + list.map((t) => `<option value="${esc(t.code)}">${esc(t.adminLabel || t.label || t.code)}</option>`).join('');
}
function propEffectLabel(code) {
  const item = (state.propEffectTypes || []).find((t) => t.code === code);
  return item ? (item.label || code) : '仅展示';
}
function propRowsHtml() {
  const rows = (state.propItems || []).map((p) => `
    <tr>
      <td>${esc(p.emoji || '')}</td>
      <td>${esc(p.name)}</td>
      <td>${esc(p.effect || '—')}</td>
      <td>${esc(propEffectLabel(p.effect_type))}</td>
      <td>${p.enabled ? '启用' : '停用'}</td>
      <td><div class="row-actions">
        <button class="btn btn-ghost btn-sm" onclick="editProp(${p.id})">编辑</button>
        <button class="btn btn-danger btn-sm" onclick="delProp(${p.id})">删除</button>
      </div></td>
    </tr>`).join('');
  return `<div class="table-wrap"><table>
    <thead><tr><th>表情</th><th>名称</th><th>效果</th><th>类型</th><th>状态</th><th style="text-align:right">操作</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="6" class="empty">暂无道具</td></tr>'}</tbody></table></div>`;
}
function editProp(id) {
  const p = (state.propItems || []).find((x) => x.id === id);
  if (!p) return;
  state.propEditId = id;
  $('#prop-name').value = p.name;
  $('#prop-emoji').value = p.emoji || '';
  $('#prop-effect').value = p.effect || '';
  if ($('#prop-effect-type')) {
    const known = (state.propEffectTypes || []).some((t) => t.code === p.effect_type);
    $('#prop-effect-type').value = known ? p.effect_type : '';
  }
  $('#prop-enabled').checked = !!p.enabled;
  toast('已载入道具，修改后点“保存道具”', '');
}
async function saveProp() {
  const body = {
    id: state.propEditId || undefined,
    name: $('#prop-name').value.trim(),
    emoji: $('#prop-emoji').value.trim(),
    effect: $('#prop-effect').value.trim(),
    effect_type: $('#prop-effect-type') ? $('#prop-effect-type').value : '',
    enabled: $('#prop-enabled').checked ? 1 : 0,
  };
  if (!body.name) { toast('请填写道具名称', 'err'); return; }
  try {
    await api('/api/props', { method: 'POST', body: JSON.stringify(body) });
    toast('道具已保存', 'ok');
    renderSeniorityTab($('#admin-content'));
  } catch (e) { toast('保存失败：' + e.message, 'err'); }
}
async function delProp(id) {
  if (!confirm('确定删除该道具？删除后所有用户持有的该道具记录也会一并删除。')) return;
  try { await api(`/api/props/${id}`, { method: 'DELETE' }); toast('已删除', 'ok'); renderSeniorityTab($('#admin-content')); } catch (e) { toast(e.message, 'err'); }
}
async function giveProp() {
  const userId = ($('#prop-give-user').value || '').trim();
  const propId = Number(($('#prop-give-item') || {}).value || 0);
  const quantity = parseInt(($('#prop-give-qty').value || ''), 10);
  if (!/^\d{5,25}$/.test(userId)) { toast('用户 ID 须为纯数字', 'err'); return; }
  if (!propId) { toast('请选择道具', 'err'); return; }
  if (!Number.isInteger(quantity) || quantity < 1) { toast('数量须为正整数', 'err'); return; }
  try {
    const r = await api('/api/props/give', { method: 'POST', body: JSON.stringify({ user_id: userId, prop_id: propId, quantity }) });
    toast(`已发放，该用户现持有 ${r.quantity} 个`, 'ok');
  } catch (e) { toast('发放失败：' + e.message, 'err'); }
}

function editItem(id) {
  const it = (state.seniorityItems || []).find((x) => x.id === id);
  if (!it) return;
  state.seniorityItemEditId = id;
  $('#it-name').value = it.name;
  $('#it-price').value = it.price;
  if ($('#it-jishi')) $('#it-jishi').value = it.jishi_price > 0 ? it.jishi_price : '';
  if ($('#it-type')) $('#it-type').value = it.item_type === 'INCOME_CARD' ? 'INCOME_CARD' : (it.item_type === 'PROP' ? 'PROP' : 'ROLE');
  if ($('#it-prop')) {
    const sel = $('#it-prop');
    const want = it.prop_id ? String(it.prop_id) : '';
    if (want && !Array.from(sel.options).some((o) => o.value === want)) {
      const opt = document.createElement('option'); opt.value = want; opt.textContent = '道具 #' + want + '（可能已删除）'; sel.appendChild(opt);
    }
    sel.value = want || (sel.options[0] ? sel.options[0].value : '');
  }
  if ($('#it-prop-qty')) $('#it-prop-qty').value = it.prop_quantity > 0 ? it.prop_quantity : 1;
  $('#it-role').value = it.role_id || '';
  $('#it-duration').value = it.duration_minutes == null ? '' : (it.duration_minutes / 60);
  if ($('#it-income')) $('#it-income').value = it.daily_income ?? 0;
  if ($('#it-card-days')) $('#it-card-days').value = it.card_days ?? 0;
  if ($('#it-settle')) $('#it-settle').value = it.settle_text || '';
  $('#it-limit').value = it.per_user_limit == null ? '' : it.per_user_limit;
  if ($('#it-limit-reset')) $('#it-limit-reset').value = it.limit_reset_hours > 0 ? it.limit_reset_hours : '';
  $('#it-stock').value = it.stock == null ? '' : it.stock;
  if ($('#it-restock')) $('#it-restock').value = it.restock_to > 0 ? it.restock_to : '';
  $('#it-announce').checked = !!it.announce;
  $('#it-enabled').checked = !!it.enabled;
  onItemTypeChangeShop();
  toast('已载入商品，修改后点“保存商品”', '');
}
async function saveItem() {
  const itemType = ($('#it-type') && $('#it-type').value) || 'ROLE';
  const dailyIncome = $('#it-income') ? parseInt($('#it-income').value, 10) : 0;
  const cardDays = $('#it-card-days') ? parseInt($('#it-card-days').value, 10) : 0;
  const body = {
    id: state.seniorityItemEditId || undefined,
    name: $('#it-name').value.trim(),
    price: String($('#it-price').value || '').trim() === '' ? 0 : parseInt($('#it-price').value, 10),
    jishi_price: $('#it-jishi') && $('#it-jishi').value.trim() !== '' ? Number($('#it-jishi').value) : 0,
    item_type: itemType,
    prop_id: itemType === 'PROP' && $('#it-prop') ? Number($('#it-prop').value || 0) : 0,
    prop_quantity: itemType === 'PROP' && $('#it-prop-qty') && $('#it-prop-qty').value.trim() !== '' ? parseInt($('#it-prop-qty').value, 10) : 1,
    role_id: $('#it-role').value.trim(),
    duration_minutes: $('#it-duration').value.trim() === '' ? null : Math.round(parseFloat($('#it-duration').value) * 60),
    per_user_limit: $('#it-limit').value.trim() === '' ? null : parseInt($('#it-limit').value, 10),
    limit_reset_hours: $('#it-limit-reset') && $('#it-limit-reset').value.trim() !== '' ? parseInt($('#it-limit-reset').value, 10) : 0,
    stock: $('#it-stock').value.trim() === '' ? null : parseInt($('#it-stock').value, 10),
    daily_income: Number.isInteger(dailyIncome) ? dailyIncome : 0,
    card_days: Number.isInteger(cardDays) ? cardDays : 0,
    settle_text: $('#it-settle') ? $('#it-settle').value.trim() : '',
    restock_to: $('#it-restock') && $('#it-restock').value.trim() !== '' ? parseInt($('#it-restock').value, 10) : 0,
    announce: $('#it-announce').checked ? 1 : 0,
    enabled: $('#it-enabled').checked ? 1 : 0,
  };
  if (!body.name) { toast('请填写商品名称', 'err'); return; }
  if (itemType === 'ROLE' && !body.role_id) { toast('奖励身份组商品必须填写身份组 ID', 'err'); return; }
  if (itemType === 'PROP' && !body.prop_id) { toast('道具商品请选择道具', 'err'); return; }
  if (!Number.isInteger(body.price) || body.price < 0) { toast('资历价格须为非负整数（只收鸡屎就填 0 或留空）', 'err'); return; }
  const jishiPriceVal = Number(body.jishi_price || 0);
  if (!Number.isFinite(jishiPriceVal) || jishiPriceVal < 0) { toast('鸡屎价格须为非负数', 'err'); return; }
  if (body.price <= 0 && jishiPriceVal <= 0) { toast('资历价格与鸡屎价格至少要填一个（都为 0 等于免费）', 'err'); return; }
  if (!Number.isInteger(body.restock_to) || body.restock_to < 0) { toast('补货值需为非负整数（0=未设置）', 'err'); return; }
  if (itemType === 'INCOME_CARD') {
    if (!Number.isInteger(dailyIncome) || dailyIncome < 0) { toast('每日收益需为非负整数', 'err'); return; }
    if (!Number.isInteger(cardDays) || cardDays < 0) { toast('有效期天数需为非负整数（0=长期）', 'err'); return; }
  }
  try {
    await api('/api/seniority/items', { method: 'POST', body: JSON.stringify(body) });
    toast('商品已保存', 'ok');
    renderSeniorityTab($('#admin-content'));
  } catch (e) { toast('保存失败：' + e.message, 'err'); }
}
async function delItem(id) {
  if (!confirm('确定删除该商品？')) return;
  try { await api(`/api/seniority/items/${id}`, { method: 'DELETE' }); toast('已删除', 'ok'); renderSeniorityTab($('#admin-content')); } catch (e) { toast(e.message, 'err'); }
}
async function restockItem(id) {
  const it = (state.seniorityItems || []).find((x) => x.id === id);
  const name = it ? it.name : '#' + id;
  const target = it ? (it.restock_to || 0) : 0;
  if (!target) { toast('该商品未设置补货值，请先点「编辑」填写「补货值」', 'err'); return; }
  if (!confirm(`确认把「${name}」库存补到 ${target}？`)) return;
  try {
    const r = await api(`/api/seniority/items/${id}/restock`, { method: 'POST' });
    toast(`已补货：「${r.name}」当前库存 ${r.stock}`, 'ok');
    renderSeniorityTab($('#admin-content'));
  } catch (e) { toast('补货失败：' + e.message, 'err'); }
}
