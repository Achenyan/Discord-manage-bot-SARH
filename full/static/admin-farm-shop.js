/* 综合管理前端 · FS农场配置区块：农场商店。 */
// ============ FS农场 · 内置板块：农场商店 ============
async function loadFarmShopAdmin() {
  const box = document.getElementById('farm-shop-admin');
  if (!box) return;
  try {
    const [data, tuningRes] = await Promise.all([
      api('/api/farm/shop'),
      api('/api/farm/tuning').catch(() => null),
    ]);
    if (tuningRes && tuningRes.config) state.farmTuning = tuningRes.config;
    state.farmShopItems = data.items || [];
    state.farmShopCrops = data.crops || [];
    state.farmShopExhibits = data.exhibits || [];
    state.farmShopProducts = data.products || [];
    state.farmShopEditId = null;
    box.innerHTML = farmShopSectionHtml();
    bindSortDrag({
      tbodyId: 'farm-shop-items-body',
      endpoint: '/api/farm/shop/reorder',
      idKey: 'item_ids',
      onSaved: (r) => { if (r && Array.isArray(r.items)) state.farmShopItems = r.items; },
      onFail: () => { loadFarmShopAdmin(); },
    });
    onFarmShopTypeChange();
  } catch (e) {
    box.innerHTML = '<div class="empty">农场商店加载失败：' + esc(e.message) + '</div>';
  }
}

function fsCropName(cropId) {
  const c = (state.farmShopCrops || []).find((x) => Number(x.id) === Number(cropId));
  return c ? c.name : ('作物#' + cropId);
}
function fsCropOptionsHtml(current) {
  const list = state.farmShopCrops || [];
  if (!list.length) return '<option value="">（暂无作物）</option>';
  return list.map((c) => `<option value="${c.id}"${Number(c.id) === Number(current) ? ' selected' : ''}>${esc(c.name)}</option>`).join('');
}
function fsExhibitName(exhibitKey) {
  const key = String(exhibitKey || '').trim();
  const d = (state.farmShopExhibits || []).find((x) => String(x.key) === key);
  return d ? d.statueName : ('展品#' + key);
}
function fsCostTargetOptionsHtml(type, current) {
  if (type === 'attribute') {
    const cur = String(current || '').trim().toLowerCase();
    const selectedKey = FARM_ATTR_DEFS.some((a) => a.key === cur) ? cur : 'staple';
    return FARM_ATTR_DEFS.map((a) => `<option value="${a.key}"${a.key === selectedKey ? ' selected' : ''}>${a.name}</option>`).join('');
  }
  if (type === 'exhibit') {
    const list = state.farmShopExhibits || [];
    if (!list.length) return '<option value="">（暂无可回收展品）</option>';
    const selectedKey = String(current || '').trim();
    return list.map((d) => `<option value="${esc(d.key)}"${String(d.key) === selectedKey ? ' selected' : ''}>${esc(d.statueName)}</option>`).join('');
  }
  if (type === 'production') {
    const list = state.farmShopProducts || [];
    if (!list.length) return '<option value="">（暂无生产制品）</option>';
    const selectedKey = String(current || '').trim();
    return list.map((p) => `<option value="${esc(p.key)}"${String(p.key) === selectedKey ? ' selected' : ''}>${esc(p.name)}</option>`).join('');
  }
  const list = state.farmShopCrops || [];
  if (!list.length) return '<option value="">（暂无作物）</option>';
  return list.map((c) => `<option value="${c.id}"${Number(c.id) === Number(current) ? ' selected' : ''}>${esc(c.name)}</option>`).join('');
}
function fsCostRowHtml(cost) {
  const hasAttr = !!(cost && FARM_ATTR_DEFS.some((a) => a.key === String(cost.currency || '').trim().toLowerCase()));
  const hasExhibit = !!(cost && String(cost.exhibit_key || '').trim());
  const hasProduct = !!(cost && (String(cost.product_key || '').trim() || String(cost.currency || '').trim() === 'production_goods'));
  const type = cost ? (hasProduct ? 'production' : (hasExhibit ? 'exhibit' : (hasAttr ? 'attribute' : 'crop'))) : 'crop';
  const firstCrop = (state.farmShopCrops && state.farmShopCrops[0]) ? state.farmShopCrops[0].id : 0;
  const firstExhibit = (state.farmShopExhibits && state.farmShopExhibits[0]) ? state.farmShopExhibits[0].key : '';
  const firstProduct = (state.farmShopProducts && state.farmShopProducts[0]) ? state.farmShopProducts[0].key : '';
  const current = type === 'exhibit'
    ? String((cost && cost.exhibit_key) || firstExhibit)
    : (type === 'production' ? String((cost && cost.product_key) || firstProduct) : (type === 'attribute' ? String((cost && cost.currency) || '') : String((cost && cost.crop_id) || firstCrop)));
  return `<div class="fs-cost-row" style="display:flex;gap:8px;align-items:center;margin-bottom:6px"><select class="fs-cost-type" onchange="onFsCostTypeChange(this)" style="width:100px"><option value="crop"${type === 'crop' ? ' selected' : ''}>作物</option><option value="attribute"${type === 'attribute' ? ' selected' : ''}>属性</option><option value="exhibit"${type === 'exhibit' ? ' selected' : ''}>展品</option><option value="production"${type === 'production' ? ' selected' : ''}>生产制品</option></select><select class="fs-cost-target" style="width:240px">${fsCostTargetOptionsHtml(type, current)}</select><input class="fs-cost-qty" type="number" min="1" step="1" value="${Number(cost && cost.quantity) || 1}" style="width:120px" placeholder="数量"><button class="btn btn-ghost btn-sm" onclick="removeFsCostRow(this)">删</button></div>`;
}
function onFsCostTypeChange(sel) {
  const row = sel.closest('.fs-cost-row');
  if (!row) return;
  const target = row.querySelector('.fs-cost-target');
  if (!target) return;
  const type = sel.value;
  const firstCrop = (state.farmShopCrops && state.farmShopCrops[0]) ? state.farmShopCrops[0].id : 0;
  const firstExhibit = (state.farmShopExhibits && state.farmShopExhibits[0]) ? state.farmShopExhibits[0].key : '';
  const firstProduct = (state.farmShopProducts && state.farmShopProducts[0]) ? state.farmShopProducts[0].key : '';
  target.innerHTML = fsCostTargetOptionsHtml(type, type === 'production' ? firstProduct : (type === 'exhibit' ? firstExhibit : (type === 'attribute' ? 'staple' : firstCrop)));
}
function fsCostRowsHtml(costs) {
  const list = costs && costs.length ? costs : [null];
  return list.map((c) => fsCostRowHtml(c)).join('');
}
function addFsCostRow() {
  const box = document.getElementById('fs-cost-rows');
  if (box) box.insertAdjacentHTML('beforeend', fsCostRowHtml());
}
function removeFsCostRow(btn) {
  const box = document.getElementById('fs-cost-rows');
  if (!box) return;
  if (box.querySelectorAll('.fs-cost-row').length <= 1) { toast('至少保留一种作物/属性/展品/生产制品需求', 'err'); return; }
  const row = btn.closest('.fs-cost-row');
  if (row) row.remove();
}

const FARM_TOOL_KIND_META = {
  FERTILIZER: { label: '肥料', effect: '' },
  WHEELBARROW: { label: '独轮手推车', effect: '' },
  GOLDEN_HOE: { label: '金锄头', effect: '翻地沤肥自动生效：下一棵作物产量 ×3（+200%，普通为 ×2）；永久持有、不消耗' },
  GOLDEN_WATERING_CAN: { label: '金水壶', effect: '农场主页刷新旁可一键给所有可浇水的自有作物浇水；永久持有、不消耗' },
  GOLDEN_GLOVES: { label: '金手套', effect: '农场主页刷新旁可一键给所有可除草的自有作物除草（每块最终产量 +10%）；永久持有、不消耗' },
  GOLDEN_WHEELBARROW: { label: '金独轮车', effect: '可偷普通结果期作物；也可偷巨大化作物，偷后变为四株花期的对应小作物（四格清空为干净花期、不额外减产）；永久持有、不消耗' },
  GOLDEN_SHOVEL: { label: '金铲子', effect: '可一键清除枯死/被偷/被摧毁的作物；永久持有、不消耗' },
  RADIO: { label: '收音机', effect: '显示天气并减少恶劣天气影响；永久持有、不消耗' },
  MOWER: { label: '小推车', effect: '农场移动/经营辅助农具；永久持有、不消耗' },
  BASIN: { label: '屎盆子', effect: '农场经营辅助农具；永久持有、不消耗' },
  SEED_BAG: { label: '种子袋', effect: '农场播种辅助农具；永久持有、不消耗' },
  TV: { label: '电视机', effect: '农场展品/永久农具；可在展台展示复古电视机' },
  DIAMOND_HOE: { label: '钻石锄头', effect: '农场耕作辅助农具；永久持有、不消耗' },
  POTATO_MINE: { label: '土豆地雷', effect: '农场防御/惊吓辅助农具；永久持有、不消耗' },
  HERBICIDE_SPRAY: { label: '除草剂', effect: '农场除草辅助农具；消耗品/按实际库存使用' },
  KOUJIAO_SAKE: { label: '玖弦口嚼酒', effect: '对普通作物任意生长阶段或普通巨大化使用，直接道具化并使当刻预计产量提高50%' },
};

/** 当前偷菜减产比例（读后台实时数值，未加载时回退新默认值 25%） */
function farmTheftPenaltyPct() {
  const n = Number(state.farmTuning && state.farmTuning.theftPenaltyPct);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 25;
}

function farmToolKindMeta(kind) {
  const key = String(kind || '').trim().toUpperCase();
  if (key === 'WHEELBARROW') {
    return { label: '独轮手推车', effect: `拜访时可偷普通结果期作物，偷后回退花期并减产${farmTheftPenaltyPct()}%；持有即可、不消耗` };
  }
  return FARM_TOOL_KIND_META[key] || { label: '农具', effect: '未配置效果' };
}
function ensureFarmToolKindOption(kind) {
  const sel = $('#fs-tool-kind');
  if (!sel || !kind) return;
  if (![...sel.options].some((o) => o.value === kind)) {
    const opt = document.createElement('option');
    opt.value = kind;
    opt.textContent = `${kind}（当前值，未知农具）`;
    sel.appendChild(opt);
  }
  sel.value = kind;
}

function farmShopRowsHtml() {
  const items = state.farmShopItems || [];
  const rows = items.map((i) => {
    const isSeed = i.item_type === 'SEED';
    const isRec = i.item_type === 'FARM_RECYCLE';
    const isFood = i.item_type === 'FARM_FOOD';
    const toolKind = String(i.tool_kind || 'FERTILIZER').trim().toUpperCase();
    const toolMeta = farmToolKindMeta(toolKind);
    const typeLabel = isSeed ? '种子' : (isRec ? '粮食回收' : (isFood ? '食材采购' : `农具 · ${toolMeta.label}`));
    let priceText = '';
    let contentText = '';
    if (isSeed) {
      const crop = (state.farmShopCrops || []).find((x) => Number(x.id) === Number(i.seed_crop_id));
      priceText = i.price > 0 ? i.price + ' 资历' : '未设价';
      contentText = `${i.seed_emoji || (crop && crop.emoji) || ''} → ${crop ? esc(crop.name) : ('作物#' + i.seed_crop_id)}`;
    } else if (isFood) {
      priceText = i.price > 0 ? i.price + ' 资历' : '未设价';
      contentText = '可放入农场作坊工作站，效果等同于作物果实';
    } else if (isRec) {
      priceText = (i.costs && i.costs.length)
        ? i.costs.map((c) => {
            const isAttr = FARM_ATTR_DEFS.some((a) => a.key === String(c.currency || '').trim().toLowerCase());
            const name = c.exhibit_key ? fsExhibitName(c.exhibit_key) : (isAttr ? farmAttrName(c.currency) : fsCropName(c.crop_id));
            return `${esc(name)} ×${c.quantity}`;
          }).join(' + ')
        : '未配置';
      const rewardSeniority = Math.max(0, Math.trunc(Number(i.reward_seniority) || 0));
      contentText = rewardSeniority > 0
        ? `奖励 ${rewardSeniority} 资历`
        : `${i.role_id ? esc(i.role_id) : '未配置身份组'}（${i.duration_minutes == null ? '永久' : fmtDurationHours(i.duration_minutes)}）`;
    } else {
      const toolCash = Number(i.price || 0);
      const toolJishi = Math.max(0, Number(i.jishi_price || 0));
      const tp = [];
      if (toolCash > 0) tp.push(toolCash + ' 资历');
      if (toolJishi > 0) tp.push(toolJishi + ' 斤鸡屎');
      priceText = tp.length ? tp.join(' / ') : '未设价';
      const em = String(i.tool_emoji || '').trim();
      const gm = Math.max(0, Math.trunc(Number(i.tool_growth_minutes) || 0));
      const yp = Math.max(0, Math.trunc(Number(i.tool_yield_pct) || 0));
      if (toolKind === 'FERTILIZER') {
        const parts = [];
        if (gm > 0) parts.push('生长增快 ' + gm + ' 分钟');
        if (yp > 0) parts.push('产量提升 ' + yp + '%');
        contentText = `${em ? em + ' ' : ''}${parts.length ? parts.join(' · ') : '未配置效果'}`;
      } else {
        contentText = `${em ? em + ' ' : ''}${toolMeta.effect}`;
      }
    }
    return `
    <tr class="sort-row" data-row-id="${i.id}">
      <td class="drag-cell"><span class="shop-drag-handle" draggable="true" title="拖动排序" aria-label="拖动排序"></span></td>
      <td>${esc(i.name)}</td>
      <td>${typeLabel}</td>
      <td>${priceText}</td>
      <td>${contentText}</td>
      <td>${i.per_user_limit == null ? '不限' : i.per_user_limit + (i.limit_reset_hours > 0 ? `（${i.limit_reset_hours}h刷新）` : '（终身）')}</td>
      <td>${i.stock == null ? '不限' : i.stock}</td>
      <td>${i.enabled ? '已上架' : '已下架'}</td>
      <td><div class="row-actions">
        <button class="btn btn-ghost btn-sm" onclick="restockFarmShopItem(${i.id})">补货</button>
        <button class="btn btn-ghost btn-sm" onclick="editFarmShopItem(${i.id})">编辑</button>
        <button class="btn btn-danger btn-sm" onclick="delFarmShopItem(${i.id})">删除</button>
      </div></td>
    </tr>`;
  }).join('');
  return `<div class="table-wrap"><table>
    <thead><tr><th style="width:36px"></th><th>名称</th><th>类别</th><th>价格 / 消耗</th><th>奖励 / 内容</th><th>限购</th><th>库存</th><th>状态</th><th style="text-align:right">操作</th></tr></thead>
    <tbody id="farm-shop-items-body">${rows || '<tr><td colspan="9" class="empty">暂无商品</td></tr>'}</tbody></table></div>`;
}

function farmShopSectionHtml() {
  return `
    <div class="tab-head" style="margin-top:26px"><h3 style="font-size:15px">农场商店</h3><button class="btn btn-ghost btn-sm" onclick="loadFarmShopAdmin()">刷新</button></div>
    <div class="form-hint">上架商品会出现在 /供销社。类别：种子（资历购买，种下需消耗对应种子）/ 粮食回收（用指定作物、属性货币或展品需求兑换奖励）/ 农具（肥料在植物详情使用；独轮手推车与金农具为永久持有、不消耗，金农具效果见下方农具说明，可用资历或鸡屎代金购买）。</div>
    <div id="farm-shop-table">${farmShopRowsHtml()}</div>
    <div class="form-hint" style="margin-top:10px">新增商品：填写下方字段后点「保存商品」。修改已有商品：先点表格里的「编辑」载入，再改字段后保存。</div>
    <div class="filters" style="margin-top:8px;align-items:center;flex-wrap:wrap">
      <select id="fs-type" onchange="onFarmShopTypeChange()">
            <option value="SEED">种子</option>
            <option value="FARM_TOOL">农具（肥料 / 独轮手推车 / 金农具）</option>
            <option value="FARM_FOOD">食材采购</option>
            <option value="FARM_RECYCLE">粮食回收</option>
      </select>
      <input id="fs-name" placeholder="商品名称" style="flex:1.2;min-width:140px">
      <input id="fs-price" type="number" min="0" step="1" placeholder="价格(资历,0=不收)" style="width:170px">
      <input id="fs-tool-jishi" type="number" min="0" step="0.5" placeholder="鸡屎价格(斤,0=不收)" style="width:200px;display:none">
      <select id="fs-tool-kind" onchange="onFarmShopTypeChange()" style="width:220px;display:none"><option value="FERTILIZER">肥料</option><option value="WHEELBARROW">独轮手推车</option><option value="GOLDEN_HOE">金锄头</option><option value="GOLDEN_WATERING_CAN">金水壶</option><option value="GOLDEN_GLOVES">金手套</option><option value="GOLDEN_WHEELBARROW">金独轮车</option><option value="GOLDEN_SHOVEL">金铲子</option><option value="RADIO">收音机</option><option value="MOWER">小推车</option><option value="BASIN">屎盆子</option><option value="SEED_BAG">种子袋</option><option value="TV">电视机</option><option value="DIAMOND_HOE">钻石锄头</option><option value="POTATO_MINE">土豆地雷</option><option value="HERBICIDE_SPRAY">除草剂</option><option value="KOUJIAO_SAKE">玖弦口嚼酒</option></select>
      <input id="fs-tool-emoji" placeholder="农具符号表情" style="width:200px;display:none">
      <input id="fs-tool-growth" type="number" min="0" step="1" placeholder="生长增快(分钟,0=无)" style="width:210px;display:none">
      <input id="fs-tool-yield" type="number" min="0" step="1" placeholder="产量提升(%,0=无)" style="width:190px;display:none">
      <select id="fs-rec-reward" onchange="onFarmShopTypeChange()" style="width:150px;display:none"><option value="ROLE">奖励身份组</option><option value="SENIORITY">奖励资历</option></select>
      <input id="fs-rec-seniority" type="number" min="1" step="1" placeholder="奖励资历数量" style="width:160px;display:none">
      <input id="fs-role" placeholder="奖励身份组 ID" style="flex:1.1;min-width:150px">
      <input id="fs-duration" type="number" min="0" step="0.5" placeholder="奖励时长(小时,空=永久)" style="width:190px">
      <input id="fs-seed-emoji" placeholder="种子符号表情" style="width:180px">
      <select id="fs-seed-crop" style="min-width:170px">${fsCropOptionsHtml('')}</select>
      <input id="fs-limit" type="number" min="0" placeholder="每人限购(空=不限)" style="width:150px">
      <input id="fs-limit-reset" type="number" min="0" max="8760" placeholder="限购刷新(小时,空=终身)" style="width:200px">
      <input id="fs-stock" type="number" min="0" placeholder="库存(空=不限)" style="width:140px">
      <input id="fs-restock" type="number" min="0" placeholder="补货值(空=未设置)" style="width:170px">
    </div>
    <div class="form-hint" id="fs-seed-hint" style="display:none">种子：使用资历购买，每次购买获得 1 粒；种子符号表情可填 Unicode 表情或自定义表情（&lt;:名字:ID&gt;）；「长大变成的作物」从上面的作物列表中选择。</div>
    <div class="form-hint" id="fs-recycle-hint" style="display:none">粮食回收：不花资历，需求可混合配置「指定作物」「属性货币」（主粮 / 水果 / 蔬菜）和「展品」，各需求不冲突、需同时满足。指定作物必须用该作物；属性需求可用拥有对应属性的作物，一个多属性作物只能抵其中 1 种属性；展品需求必须用对应的金巨大化/极巨化作物雕像，所有可回收展品（不含电视机）都在「展品」类型中，同种展品按数量累加，不与其他展品互换。扣除时先满足指定作物，再用剩余库存分配属性需求，并同时扣除对应雕像。例：需求 1 水果 + 1 蔬菜 + 1 金巨大化小麦雕像，可用 1 个番茄 + 1 个大白菜 + 1 座该雕像完成。奖励可选「身份组」（时长留空表示永久）或「资历」（填写奖励资历数量）。</div>
    <div class="form-hint" id="fs-tool-hint" style="display:none">农具：可用资历购买，也可用鸡屎代金（资历价格与鸡屎价格至少填一个大于 0；两者都填且鸡屎足够时优先扣鸡屎，否则扣资历）。<br>· 肥料：在植物详情里点「使用肥料」消耗 1 个使用；可配置两种效果（至少填一种）：生长增快 x 分钟、产量提升 x%（多次使用加法叠加）；每个生长阶段仅可使用一次任意肥料，结果期不可用。<br>· 独轮手推车：无需配置效果；拜访他人土地时可偷取普通结果期作物，持有即可无限使用（不消耗），偷菜后植物回退花期并减产 ${farmTheftPenaltyPct()}%。<br>· 金锄头：无需配置效果；持有者翻地沤肥时自动生效，下一棵作物产量由 ×2 提升为 ×3（+200%），永久持有、不消耗。<br>· 金水壶 / 金手套：无需配置效果；持有者在农场主页刷新旁获得对应的一键浇水 / 一键除草按钮，按现有单株规则批量处理自有作物，永久持有、不消耗。<br>· 金独轮车：无需配置效果；可偷普通结果期作物，也可偷巨大化作物并拆成四株干净的花期小作物（不额外减产），永久持有、不消耗。</div>
    <div id="fs-cost-wrap" style="display:none;margin-top:8px">
      <div class="form-hint">需求（指定作物 / 属性货币 / 展品，可叠加多种，同时满足）：</div>
      <div id="fs-cost-rows">${fsCostRowsHtml([])}</div>
      <button class="btn btn-ghost btn-sm" onclick="addFsCostRow()">加一种需求</button>
    </div>
    <div class="check-grid">
      <div class="check-item">
        <label class="check-opt" for="fs-enabled"><input type="checkbox" id="fs-enabled" checked><span class="check-name">上架销售</span></label>
        <p class="check-hint">开启：该商品出现在 /供销社 的可选列表中，可以被购买/兑换。关闭：即下架，用户看不到也无法购买，后台列表仍保留。</p>
      </div>
      <div class="check-item">
        <label class="check-opt" for="fs-announce"><input type="checkbox" id="fs-announce"><span class="check-name">购买 / 兑换公开公告</span></label>
        <p class="check-hint">开启：用户购买或兑换该商品时，在资历配置的公告频道公开发一条消息并 @ 该用户（未填写公告频道则不发送）。关闭：结果只有本人可见。</p>
      </div>
    </div>
    <div class="form-actions"><button class="btn" onclick="saveFarmShopItem()">保存商品</button><button class="btn btn-ghost" onclick="resetFarmShopForm()">清空</button></div>`;
}

function onFarmShopTypeChange() {
  const typeEl = $('#fs-type');
  const type = typeEl ? typeEl.value : 'SEED';
  const seed = type === 'SEED';
  const rec = type === 'FARM_RECYCLE';
  const tool = type === 'FARM_TOOL';
  const food = type === 'FARM_FOOD';
  const toolKind = (($('#fs-tool-kind') || {}).value || 'FERTILIZER');
  const recReward = (($('#fs-rec-reward') || {}).value || 'ROLE');
  const show = (id, v) => { const el = $('#' + id); if (el) el.style.display = v ? '' : 'none'; };
  show('fs-price', seed || tool || food);
  show('fs-tool-kind', tool);
  show('fs-tool-jishi', tool);
  show('fs-tool-emoji', tool);
  show('fs-tool-growth', tool && toolKind === 'FERTILIZER');
  show('fs-tool-yield', tool && toolKind === 'FERTILIZER');
  show('fs-rec-reward', rec);
  show('fs-role', rec && recReward === 'ROLE');
  show('fs-duration', rec && recReward === 'ROLE');
  show('fs-rec-seniority', rec && recReward === 'SENIORITY');
  show('fs-seed-emoji', seed);
  show('fs-seed-crop', seed);
  show('fs-cost-wrap', rec);
  show('fs-seed-hint', seed);
  show('fs-recycle-hint', rec);
  show('fs-tool-hint', tool);
}

function editFarmShopItem(id) {
  const it = (state.farmShopItems || []).find((x) => x.id === id);
  if (!it) return;
  state.farmShopEditId = id;
  const set = (sid, v) => { const el = $('#' + sid); if (el) el.value = v; };
  set('fs-name', it.name || '');
  set('fs-price', it.price > 0 ? it.price : '');
  if ($('#fs-type')) $('#fs-type').value = (it.item_type === 'FARM_RECYCLE' || it.item_type === 'FARM_TOOL' || it.item_type === 'FARM_FOOD') ? it.item_type : 'SEED';
  set('fs-rec-reward', Number(it.reward_seniority) > 0 ? 'SENIORITY' : 'ROLE');
  set('fs-rec-seniority', Number(it.reward_seniority) > 0 ? it.reward_seniority : '');
  set('fs-role', it.role_id || '');
  ensureFarmToolKindOption(String(it.tool_kind || 'FERTILIZER').trim().toUpperCase());
  set('fs-tool-jishi', Number(it.jishi_price) > 0 ? it.jishi_price : '');
  set('fs-tool-emoji', it.tool_emoji || '');
  set('fs-tool-growth', Number(it.tool_growth_minutes) > 0 ? it.tool_growth_minutes : '');
  set('fs-tool-yield', Number(it.tool_yield_pct) > 0 ? it.tool_yield_pct : '');
  set('fs-duration', it.duration_minutes == null ? '' : it.duration_minutes / 60);
  set('fs-seed-emoji', it.seed_emoji || '');
  if ($('#fs-seed-crop')) {
    const sel = $('#fs-seed-crop');
    const want = it.seed_crop_id ? String(it.seed_crop_id) : '';
    if (want && !Array.from(sel.options).some((o) => o.value === want)) {
      const opt = document.createElement('option'); opt.value = want; opt.textContent = '作物 #' + want + '（可能已删除）'; sel.appendChild(opt);
    }
    sel.value = want || (sel.options[0] ? sel.options[0].value : '');
  }
  set('fs-limit', it.per_user_limit == null ? '' : it.per_user_limit);
  set('fs-limit-reset', it.limit_reset_hours > 0 ? it.limit_reset_hours : '');
  set('fs-stock', it.stock == null ? '' : it.stock);
  set('fs-restock', it.restock_to > 0 ? it.restock_to : '');
  $('#fs-announce').checked = !!it.announce;
  $('#fs-enabled').checked = !!it.enabled;
  const rows = document.getElementById('fs-cost-rows');
  if (rows) rows.innerHTML = fsCostRowsHtml(it.costs || []);
  onFarmShopTypeChange();
  toast('已载入商品，修改后点“保存商品”', '');
}

async function saveFarmShopItem() {
  const itemType = ($('#fs-type') && $('#fs-type').value) || 'SEED';
  const name = $('#fs-name').value.trim();
  const price = parseInt($('#fs-price').value, 10);
  const roleId = $('#fs-role').value.trim();
  const durRaw = $('#fs-duration').value.trim();
  const seedEmoji = $('#fs-seed-emoji').value.trim();
  const seedCropId = Number(($('#fs-seed-crop') || {}).value || 0);
  const toolEmoji = (($('#fs-tool-emoji') || {}).value || '').trim();
  const toolGrowthRaw = (($('#fs-tool-growth') || {}).value || '').trim();
  const toolYieldRaw = (($('#fs-tool-yield') || {}).value || '').trim();
  const toolGrowth = toolGrowthRaw === '' ? 0 : parseInt(toolGrowthRaw, 10);
  const toolYield = toolYieldRaw === '' ? 0 : parseInt(toolYieldRaw, 10);
  const toolKind = (($('#fs-tool-kind') || {}).value || 'FERTILIZER');
  const toolJishiRaw = (($('#fs-tool-jishi') || {}).value || '').trim();
  const toolJishi = toolJishiRaw === '' ? 0 : Number(toolJishiRaw);
  const recRewardType = (($('#fs-rec-reward') || {}).value || 'ROLE');
  const recSeniorityRaw = (($('#fs-rec-seniority') || {}).value || '').trim();
  const recSeniority = recSeniorityRaw === '' ? 0 : parseInt(recSeniorityRaw, 10);
  const limitRaw = $('#fs-limit').value.trim();
  const resetRaw = $('#fs-limit-reset').value.trim();
  const stockRaw = $('#fs-stock').value.trim();
  const restockRaw = $('#fs-restock').value.trim();
  const costs = [...document.querySelectorAll('#fs-cost-rows .fs-cost-row')].map((row) => ({
    type: String(row.querySelector('.fs-cost-type').value || 'crop'),
    target: String(row.querySelector('.fs-cost-target').value || ''),
    quantity: parseInt(row.querySelector('.fs-cost-qty').value, 10),
  })).filter((c) => ((c.type === 'attribute' && FARM_ATTR_DEFS.some((a) => a.key === c.target)) || (c.type === 'crop' && Number(c.target) > 0) || (c.type === 'exhibit' && c.target && (state.farmShopExhibits || []).some((e) => String(e.key) === c.target)) || (c.type === 'production' && c.target && (state.farmShopProducts || []).some((p) => String(p.key) === c.target))) && Number.isInteger(c.quantity) && c.quantity > 0)
    .map((c) => c.type === 'attribute' ? { currency: c.target, quantity: c.quantity } : (c.type === 'exhibit' ? { exhibit_key: c.target, quantity: c.quantity } : (c.type === 'production' ? { currency: 'production_goods', product_key: c.target, quantity: c.quantity } : { crop_id: Number(c.target), quantity: c.quantity })));
  if (!name) { toast('请填写商品名称', 'err'); return; }
  if (itemType === 'SEED') {
    if (!Number.isInteger(price) || price <= 0) { toast('种子价格须为正整数（资历）', 'err'); return; }
    if (!(seedCropId > 0)) { toast('种子请选择对应的作物', 'err'); return; }
  } else if (itemType === 'FARM_FOOD') {
    if (!Number.isInteger(price) || price <= 0) { toast('食材价格须为正整数（资历）', 'err'); return; }
  } else if (itemType === 'FARM_RECYCLE') {
    if (recRewardType === 'SENIORITY') {
      if (!Number.isInteger(recSeniority) || recSeniority <= 0) { toast('奖励资历数量须为正整数', 'err'); return; }
    } else if (!/^\d{5,25}$/.test(roleId)) { toast('请填写正确的奖励身份组 ID', 'err'); return; }
    if (!costs.length) { toast('至少要配置一种作物/属性/展品/生产制品需求（数量 ≥ 1）', 'err'); return; }
  } else if (itemType === 'FARM_TOOL') {
    const toolCash = Number.isInteger(price) && price > 0 ? price : 0;
    if (!Number.isNaN(price) && price < 0) { toast('资历价格不能为负数', 'err'); return; }
    if (!Number.isFinite(toolJishi) || toolJishi < 0 || toolJishi > 100000) { toast('鸡屎价格须为 0-100000 的数字（斤）', 'err'); return; }
    if (toolCash <= 0 && toolJishi <= 0) { toast('资历价格与鸡屎价格不能都为 0（可用鸡屎代金）', 'err'); return; }
    if (!Object.prototype.hasOwnProperty.call(FARM_TOOL_KIND_META, toolKind)) { toast('请选择正确的农具种类', 'err'); return; }
    if (toolKind === 'FERTILIZER') {
      if (!Number.isInteger(toolGrowth) || toolGrowth < 0) { toast('生长增快分钟数须为非负整数（0=无效果）', 'err'); return; }
      if (!Number.isInteger(toolYield) || toolYield < 0) { toast('产量提升百分比须为非负整数（0=无效果）', 'err'); return; }
      if (toolGrowth <= 0 && toolYield <= 0) { toast('肥料至少配置一种效果：生长增快分钟数 或 产量提升百分比', 'err'); return; }
    }
  }
  const body = {
    id: state.farmShopEditId || undefined,
    name,
    item_type: itemType,
    price: itemType === 'FARM_RECYCLE' ? 0 : (Number.isInteger(price) && price >= 0 ? price : 0),
    reward_type: itemType === 'FARM_RECYCLE' ? recRewardType : 'ROLE',
    reward_seniority: itemType === 'FARM_RECYCLE' && recRewardType === 'SENIORITY' ? recSeniority : 0,
    role_id: itemType === 'FARM_RECYCLE' && recRewardType === 'ROLE' ? roleId : '',
    duration_minutes: itemType === 'FARM_RECYCLE' && recRewardType === 'ROLE' && durRaw !== '' ? Math.round(parseFloat(durRaw) * 60) : null,
    seed_crop_id: itemType === 'SEED' ? seedCropId : 0,
    seed_emoji: itemType === 'SEED' ? seedEmoji : '',
    jishi_price: itemType === 'FARM_TOOL' ? (Number.isFinite(toolJishi) ? Math.round(toolJishi * 10000) / 10000 : 0) : 0,
    tool_kind: itemType === 'FARM_TOOL' ? toolKind : '',
    tool_emoji: itemType === 'FARM_TOOL' ? toolEmoji : '',
    tool_growth_minutes: itemType === 'FARM_TOOL' && toolKind === 'FERTILIZER' ? (Number.isInteger(toolGrowth) ? toolGrowth : 0) : 0,
    tool_yield_pct: itemType === 'FARM_TOOL' && toolKind === 'FERTILIZER' ? (Number.isInteger(toolYield) ? toolYield : 0) : 0,
    per_user_limit: limitRaw === '' ? null : parseInt(limitRaw, 10),
    limit_reset_hours: resetRaw === '' ? 0 : parseInt(resetRaw, 10),
    stock: stockRaw === '' ? null : parseInt(stockRaw, 10),
    restock_to: restockRaw === '' ? 0 : parseInt(restockRaw, 10),
    announce: $('#fs-announce').checked ? 1 : 0,
    enabled: $('#fs-enabled').checked ? 1 : 0,
    costs: itemType === 'FARM_RECYCLE' ? costs : [],
  };
  try {
    await api('/api/farm/shop', { method: 'POST', body: JSON.stringify(body) });
    toast('商品已保存', 'ok');
    loadFarmShopAdmin();
  } catch (e) { toast('保存失败：' + e.message, 'err'); }
}

function resetFarmShopForm() {
  state.farmShopEditId = null;
  ['fs-name','fs-price','fs-role','fs-duration','fs-rec-seniority','fs-seed-emoji','fs-tool-emoji','fs-tool-jishi','fs-tool-growth','fs-tool-yield','fs-limit','fs-limit-reset','fs-stock','fs-restock'].forEach((id) => { const el = $('#' + id); if (el) el.value = ''; });
  if ($('#fs-tool-kind')) $('#fs-tool-kind').value = 'FERTILIZER';
  if ($('#fs-rec-reward')) $('#fs-rec-reward').value = 'ROLE';
  if ($('#fs-announce')) $('#fs-announce').checked = false;
  if ($('#fs-enabled')) $('#fs-enabled').checked = true;
  if ($('#fs-type')) $('#fs-type').value = 'SEED';
  const sel = $('#fs-seed-crop'); if (sel && sel.options.length) sel.value = sel.options[0].value;
  const rows = document.getElementById('fs-cost-rows'); if (rows) rows.innerHTML = fsCostRowsHtml([]);
  onFarmShopTypeChange();
}

async function delFarmShopItem(id) {
  if (!confirm('确定删除该农场商店商品？')) return;
  try { await api('/api/farm/shop/' + id, { method: 'DELETE' }); toast('已删除', 'ok'); loadFarmShopAdmin(); } catch (e) { toast(e.message, 'err'); }
}

async function restockFarmShopItem(id) {
  const it = (state.farmShopItems || []).find((x) => x.id === id);
  const name = it ? it.name : '#' + id;
  const target = it ? (it.restock_to || 0) : 0;
  if (!target) { toast('该商品未设置补货值，请先点「编辑」填写「补货值」', 'err'); return; }
  if (!confirm(`确认把「${name}」库存补到 ${target}？`)) return;
  try {
    const r = await api(`/api/farm/shop/${id}/restock`, { method: 'POST' });
    toast(`已补货：「${r.name}」当前库存 ${r.stock}`, 'ok');
    loadFarmShopAdmin();
  } catch (e) { toast('补货失败：' + e.message, 'err'); }
}
