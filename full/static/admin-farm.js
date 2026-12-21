/* 综合管理前端 · FS农场配置模块（拆分自 app.js） */
// ============ Tab: FS农场（仅所有者） ============
const FARM_ATTR_DEFS = [
  { key: 'staple', name: '主粮' },
  { key: 'fruit', name: '水果' },
  { key: 'vegetable', name: '蔬菜' },
];
function farmAttrName(key) {
  const d = FARM_ATTR_DEFS.find((a) => a.key === String(key || '').trim().toLowerCase());
  return d ? d.name : String(key || '未配置');
}
function parseFarmAttrsClient(raw) {
  let arr = raw;
  if (typeof raw === 'string') { try { arr = JSON.parse(raw || '[]'); } catch { arr = []; } }
  if (!Array.isArray(arr)) return [];
  return FARM_ATTR_DEFS.filter((a) => arr.some((x) => String(x || '').trim().toLowerCase() === a.key)).map((a) => a.key);
}

async function renderFarmTab(content) {
  if (!state.me || state.me.moderator.role !== 'owner') { content.innerHTML = '<div class="empty">仅所有者可配置 FS农场</div>'; return; }
  content.innerHTML = '<div class="empty">加载中…</div>';
  try {
    const data = await api('/api/farm/crops');
    state.cropItems = data.items || [];
    state.cropEditId = null;
    content.innerHTML = `
      <div class="tab-head"><h2 class="tab-title">FS农场</h2></div>
      <div id="farm-tuning-admin"><div class="empty">加载中…</div></div>
      <div id="farm-weather-admin"><div class="empty">加载中…</div></div>
      <div id="farm-tax-admin"><div class="empty">加载中…</div></div>
      <div id="farm-vat-admin"><div class="empty">加载中…</div></div>
      <div id="farm-giant-admin"><div class="empty">加载中…</div></div>
      <div id="farm-prop-crop-admin"><div class="empty">加载中…</div></div>
      <div id="farm-visit-admin"><div class="empty">加载中…</div></div>
      <div class="tab-head" style="margin-top:22px"><h3 style="font-size:15px">作物</h3></div>
      <div id="crop-table">${cropRowsHtml()}</div>
      <div class="form-hint" style="margin-top:10px">新增作物：填好下面字段后点「保存作物」；修改已有作物：先点表格里的「编辑」再改。表情填 Unicode 表情或自定义表情（&lt;:名字:ID&gt;）。<br>生长时间按顺序填：幼苗→生长期、生长期→花期、花期→结果期，单位分钟（0 = 不生长，停在当前阶段）；「结果期采收数量」是结果期采收的基础数量（后续会受农场道具 / 环境影响）。</div>
      <div class="filters" style="margin-top:8px;align-items:center;flex-wrap:wrap">
        <input id="crop-name" placeholder="作物名称" style="min-width:120px">
        <input id="crop-emoji" placeholder="种子表情（主表情）" style="min-width:200px">
        <input id="crop-emoji-seedling" placeholder="幼苗表情" style="min-width:170px">
        <input id="crop-emoji-growing" placeholder="生长期表情" style="min-width:170px">
        <input id="crop-emoji-flowering" placeholder="花期表情" style="min-width:170px">
        <input id="crop-emoji-fruiting" placeholder="结果期表情" style="min-width:170px">
        <input id="crop-grow-seedling" type="number" min="0" step="1" placeholder="幼苗→生长期（分钟）" style="width:170px">
        <input id="crop-grow-growing" type="number" min="0" step="1" placeholder="生长期→花期（分钟）" style="width:170px">
        <input id="crop-grow-flowering" type="number" min="0" step="1" placeholder="花期→结果期（分钟）" style="width:170px">
        <input id="crop-harvest-amount" type="number" min="0" step="1" placeholder="结果期采收数量" style="width:150px">
        <input id="crop-effect" placeholder="效果说明（可留空）" style="flex:1;min-width:160px">
        <label class="check-opt"><input type="checkbox" id="crop-attr-staple"> 主粮</label>
        <label class="check-opt"><input type="checkbox" id="crop-attr-fruit"> 水果</label>
        <label class="check-opt"><input type="checkbox" id="crop-attr-vegetable"> 蔬菜</label>
        <label class="check-opt"><input type="checkbox" id="crop-long-term"> 长期作物（可重复收获）</label>
        <label class="check-opt"><input type="checkbox" id="crop-enabled" checked> 启用</label>
      </div>
      <div class="form-actions"><button class="btn" onclick="saveCrop()">保存作物</button></div>
      <div id="farm-shop-admin"><div class="empty">加载中…</div></div>
      <div id="farm-workshop-admin"><div class="empty">加载中…</div></div>`;
    loadFarmWeatherAdmin();
    loadFarmTuningAdmin();
    loadFarmTaxAdmin();
    loadFarmVatAdmin();
    loadFarmGiantAdmin();
    loadFarmPropCropAdmin();
    loadFarmVisitAdmin();
    loadFarmShopAdmin();
    loadFarmWorkshopAdmin();
  } catch (e) {
    content.innerHTML = '<div class="empty">加载失败：' + esc(e.message) + '</div>';
  }
}
function cropRowsHtml() {
  const rows = (state.cropItems || []).map((c) => {
    const attrs = parseFarmAttrsClient(c.attributes);
    const attrText = attrs.length ? attrs.map(farmAttrName).join(' / ') : '未配置';
    return `
    <tr>
      <td>${esc(c.name)}</td>
      <td>${esc(attrText)}</td>
      <td>${esc(c.effect || '—')}</td>
      <td>${c.enabled ? '启用' : '停用'}</td>
      <td><div class="row-actions">
        <button class="btn btn-ghost btn-sm" onclick="editCrop(${c.id})">编辑</button>
        <button class="btn btn-danger btn-sm" onclick="delCrop(${c.id})">删除</button>
      </div></td>
    </tr>`;
  }).join('');
  return `<div class="table-wrap"><table>
    <thead><tr><th>名称</th><th>属性</th><th>效果</th><th>状态</th><th style="text-align:right">操作</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="5" class="empty">暂无作物</td></tr>'}</tbody></table></div>`;
}
function editCrop(id) {
  const c = (state.cropItems || []).find((x) => x.id === id);
  if (!c) return;
  state.cropEditId = id;
  $('#crop-name').value = c.name || '';
  $('#crop-emoji').value = c.emoji || '';
  $('#crop-emoji-seedling').value = c.emoji_seedling || '';
  $('#crop-emoji-growing').value = c.emoji_growing || '';
  $('#crop-emoji-flowering').value = c.emoji_flowering || '';
  $('#crop-emoji-fruiting').value = c.emoji_fruiting || '';
  $('#crop-effect').value = c.effect || '';
  const attrs = parseFarmAttrsClient(c.attributes);
  for (const a of FARM_ATTR_DEFS) {
    const el = $('#crop-attr-' + a.key);
    if (el) el.checked = attrs.includes(a.key);
  }
  $('#crop-grow-seedling').value = c.grow_seedling_minutes ?? 0;
  $('#crop-grow-growing').value = c.grow_growing_minutes ?? 0;
  $('#crop-grow-flowering').value = c.grow_flowering_minutes ?? 0;
  $('#crop-harvest-amount').value = c.harvest_amount ?? 1;
  $('#crop-long-term').checked = Number(c.long_term) === 1;
  $('#crop-enabled').checked = !!c.enabled;
  toast('已载入作物，修改后点“保存作物”', '');
}
async function saveCrop() {
  const body = {
    id: state.cropEditId || undefined,
    name: $('#crop-name').value.trim(),
    emoji: $('#crop-emoji').value.trim(),
    emoji_seedling: $('#crop-emoji-seedling').value.trim(),
    emoji_growing: $('#crop-emoji-growing').value.trim(),
    emoji_flowering: $('#crop-emoji-flowering').value.trim(),
    emoji_fruiting: $('#crop-emoji-fruiting').value.trim(),
    effect: $('#crop-effect').value.trim(),
    attributes: FARM_ATTR_DEFS.filter((a) => { const el = $('#crop-attr-' + a.key); return !!(el && el.checked); }).map((a) => a.key),
    grow_seedling_minutes: Number($('#crop-grow-seedling').value || 0),
    grow_growing_minutes: Number($('#crop-grow-growing').value || 0),
    grow_flowering_minutes: Number($('#crop-grow-flowering').value || 0),
    harvest_amount: Number($('#crop-harvest-amount').value || 1),
    long_term: $('#crop-long-term').checked ? 1 : 0,
    enabled: $('#crop-enabled').checked ? 1 : 0,
  };
  if (!body.name) { toast('请填写作物名称', 'err'); return; }
  try {
    await api('/api/farm/crops', { method: 'POST', body: JSON.stringify(body) });
    toast('作物已保存', 'ok');
    renderFarmTab($('#admin-content'));
  } catch (e) { toast('保存失败：' + e.message, 'err'); }
}
async function delCrop(id) {
  if (!confirm('确定删除该作物？')) return;
  try { await api(`/api/farm/crops/${id}`, { method: 'DELETE' }); toast('已删除', 'ok'); renderFarmTab($('#admin-content')); } catch (e) { toast(e.message, 'err'); }
}
