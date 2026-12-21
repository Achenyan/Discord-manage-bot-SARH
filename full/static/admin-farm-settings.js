/* 综合管理前端 · FS农场配置区块：数值/农税/天气/巨大化/道具化/拜访。 */
// ============ FS农场 · 内置板块：数值参数 ============
async function loadFarmTuningAdmin() {
  const box = document.getElementById('farm-tuning-admin');
  if (!box) return;
  try {
    const data = await api('/api/farm/tuning');
    const c = data.config || {};
    state.farmTuning = c;
    const fields = [
      ['giantYieldMultiplier', '普通/金巨大化采收倍率', '倍', '只影响之后新形成的巨大化；已有巨大化保留形成时快照'],
      ['goldGiantChancePct', '金巨大化概率', '%', '四格金化配方合格时独立判定；新判定使用'],
      ['normalCompostBonusPct', '普通锄头沤肥加成', '%', '+100%即下一棵最终产量×2；只影响之后新做的沤肥'],
      ['goldCompostBonusPct', '金锄头沤肥加成', '%', '+200%即下一棵最终产量×3；只影响之后新做的沤肥'],
      ['gigantamaxChancePct', '极巨化概率', '%', '中心第三环金坷垃使用后一次性判定'],
      ['gigantamaxYieldMultiplier', '极巨化采收倍率', '倍', '只影响之后新形成的极巨化；已有极巨化保留形成时快照'],
      ['weedBonusPct', '每次除草产量加成', '%', '只影响之后新种下的作物快照'],
      ['theftPenaltyPct', '偷菜减产比例', '%', '普通作物被偷后回退花期并按此比例减产；只影响之后新发起的拜访（已有拜访保留创建时快照）'],
      ['dryGrowthRatePct', '干旱时生长速率', '%', '正常速度的百分比；只影响之后新种下的作物快照'],
      ['sunnyGrowthBonusPct', '每次晴天生长加成', '%', '只影响之后新发生的晴天事件；旧事件保留旧快照'],
      ['stormYieldPenaltyPct', '暴雨减产比例', '%', '只影响之后新发生的暴雨'],
      ['manureRainYieldBonusPct', '大粪雨增产比例', '%', '+1000%即天气产量倍率×11；只影响之后新发生的大粪雨'],
    ];
    const scalarHtml = fields.map(([key, label, unit, note]) => `<label style="font-size:12px;color:var(--text-dim);min-width:210px">${esc(label)}（${unit}）<br><input id="tuning-${key}" type="number" step="any" value="${esc(c[key])}" style="width:180px"><span style="display:block;max-width:210px;color:var(--text-faint)">${esc(note)}</span></label>`).join('');
    const lands = [['yellow_land','黄土地'],['red_land','红土地'],['black_land','黑土地']].map(([key,name]) => {
      const l = (c.lands || {})[key] || {};
      return `<div style="margin-top:8px;padding:8px;border:1px solid var(--border);border-radius:6px"><b>${name}</b>
        <label style="margin-left:10px">生长速度倍率 <input id="tuning-land-${key}-growth" type="number" step="any" value="${esc(l.growthSpeedMultiplier)}" style="width:100px"></label>
        <label style="margin-left:10px">采收产量倍率 <input id="tuning-land-${key}-harvest" type="number" step="any" value="${esc(l.harvestMultiplier)}" style="width:100px"></label>
        <label style="margin-left:10px"><input id="tuning-land-${key}-water" type="checkbox"${l.needsWater ? ' checked' : ''}> 需要浇水</label>
        <label style="margin-left:10px"><input id="tuning-land-${key}-autoWeed" type="checkbox"${l.autoWeed ? ' checked' : ''}> 自动满额除草</label>
        <div class="form-hint" style="margin-top:4px">地块数值只影响之后新种下的作物；已有作物保留种下时快照。</div></div>`;
    }).join('');
    box.innerHTML = `<div class="tab-head" style="margin-top:22px"><h3 style="font-size:15px">数值参数</h3><button class="btn btn-ghost btn-sm" onclick="loadFarmTuningAdmin()">刷新</button></div>
      <div class="form-hint">保存立即写入后台审计，新计算/新产生的状态使用新值；已存在的巨大化、极巨化、沤肥、作物与已发生天气事件保留原快照。地形、四格/九格位置、配方顺序等结构性规则不在此处修改。</div>
      <div class="filters" style="margin-top:10px;align-items:flex-start;flex-wrap:wrap;gap:10px">${scalarHtml}</div>
      <div style="margin-top:10px"><b>土地数值</b>${lands}</div>
      <div class="form-actions"><button class="btn" onclick="saveFarmTuning()">保存数值参数</button></div>
      <div class="form-hint">统计/会话类未接通项不在此显示；当前仅提供已经实际生效的参数入口。</div>`;
  } catch (e) { box.innerHTML = '<div class="empty">数值参数加载失败：' + esc(e.message) + '</div>'; }
}
async function saveFarmTuning() {
  const c = state.farmTuning || {};
  const body = {};
  const keys = ['giantYieldMultiplier','goldGiantChancePct','normalCompostBonusPct','goldCompostBonusPct','gigantamaxChancePct','gigantamaxYieldMultiplier','weedBonusPct','theftPenaltyPct','dryGrowthRatePct','sunnyGrowthBonusPct','stormYieldPenaltyPct','manureRainYieldBonusPct'];
  for (const k of keys) {
    const el = document.getElementById('tuning-' + k);
    if (!el) continue;
    if (String(el.value).trim() === '' || !Number.isFinite(Number(el.value))) { toast('数值参数不能为空或非数字', 'err'); return; }
    body[k] = Number(el.value);
  }
  body.lands = {};
  for (const key of ['yellow_land','red_land','black_land']) {
    const g = document.getElementById(`tuning-land-${key}-growth`), h = document.getElementById(`tuning-land-${key}-harvest`);
    body.lands[key] = { growthSpeedMultiplier: Number(g.value), harvestMultiplier: Number(h.value), needsWater: !!document.getElementById(`tuning-land-${key}-water`).checked, autoWeed: !!document.getElementById(`tuning-land-${key}-autoWeed`).checked };
  }
  try {
    const r = await api('/api/farm/tuning', { method: 'POST', body: JSON.stringify(body) });
    state.farmTuning = r.config;
    toast('数值参数已保存；只影响之后新产生的状态', 'ok');
    loadFarmTuningAdmin();
  } catch (e) { toast('保存失败：' + e.message, 'err'); }
}

// ============ FS农场 · 内置板块：农税 ============
let farmTaxDraftState = null;
function farmTaxDraft() {
  if (!farmTaxDraftState) farmTaxDraftState = { day: [], week: [] };
  return farmTaxDraftState;
}
function farmTaxTiersToText(list) {
  return TaxTierEditor.tiersToText(list);
}
function farmTaxRowsHtml(kind) {
  return TaxTierEditor.rowsHtml(farmTaxDraft(), kind, 'farm-tax', 'removeFarmTaxTier');
}
function farmTaxSummaryText() {
  return TaxTierEditor.summaryText(farmTaxDraft());
}
function readFarmTaxDom() {
  TaxTierEditor.readDom(farmTaxDraft(), 'farm-tax');
}
function renderFarmTaxRows() {
  TaxTierEditor.renderAll(farmTaxDraft(), 'farm-tax', 'removeFarmTaxTier');
}
function addFarmTaxTier(kind) {
  TaxTierEditor.addTier(farmTaxDraft(), kind, 'farm-tax', 'removeFarmTaxTier');
}
function removeFarmTaxTier(kind, index) {
  TaxTierEditor.removeTier(farmTaxDraft(), kind, index, 'farm-tax', 'removeFarmTaxTier');
}
async function loadFarmTaxAdmin() {
  const box = document.getElementById('farm-tax-admin');
  if (!box) return;
  try {
    const data = await api('/api/farm/tax');
    const tax = data.tax || { day: [], week: [] };
    farmTaxDraftState = {
      day: (tax.day || []).map((x) => ({ upto: x.upto, rate: x.rate })),
      week: (tax.week || []).map((x) => ({ upto: x.upto, rate: x.rate })),
    };
    box.innerHTML = `<div class="tab-head" style="margin-top:22px"><h3 style="font-size:15px">农税</h3><button class="btn btn-ghost btn-sm" onclick="loadFarmTaxAdmin()">刷新</button></div>
      <div class="form-hint">农税对除纯生产制品回收以外的粮食回收资历收益生效：混合回收订单整笔计农税；纯生产制品回收改由生产制品增值税征收且不再计入农税。种子/农具购买、身份组/服饰回收奖励及其他资历来源不征税，角色奖励不征税。</div>
      <div class="form-hint">与股票积累税共用分段机制：日档按当天（UTC+8 自然日）、周档按本周（周一 00:00 起，UTC+8）累计的粮食回收资历毛收益分段（不含纯生产制品回收）。填写的数值是每档<b>累计起征值</b>：未超过第一档的部分 0%；超过一档后，仅超过该档的区间按对应税率计。每笔只对本次新增的累计区间分段计算，日/周各算一份税额，<b>取较高税额</b>执行，不叠加。</div>
      <div class="form-hint">例：周档填 1000 收 20%、2000 收 50%，则累计 0～1000 不税，1000～2000 的部分按 20%，超过 2000 的部分按 50%。分段原始税额相加后四舍五入为整数资历，并从本次回收资历中扣除后入账；历史交易不追溯。档位最多 12 档，起征值为 1～1000000000 的整数，税率为 0～100 的整数（%）；留空/无档位表示不启用。</div>
      <div style="display:flex;gap:28px;flex-wrap:wrap;margin-top:8px">
        <div style="min-width:360px">
          <div class="form-hint" style="margin-bottom:4px">日额度</div>
          <div id="farm-tax-day-rows">${farmTaxRowsHtml('day')}</div>
          <button class="btn btn-ghost btn-sm" style="margin-top:6px" onclick="addFarmTaxTier('day')">加一档</button>
        </div>
        <div style="min-width:360px">
          <div class="form-hint" style="margin-bottom:4px">周额度</div>
          <div id="farm-tax-week-rows">${farmTaxRowsHtml('week')}</div>
          <button class="btn btn-ghost btn-sm" style="margin-top:6px" onclick="addFarmTaxTier('week')">加一档</button>
        </div>
      </div>
      <div class="filters" style="align-items:center;margin-top:8px">
        <button class="btn" onclick="saveFarmTax()">保存农税</button>
        <span class="form-hint" id="farm-tax-summary">${esc(farmTaxSummaryText())}</span>
      </div>`;
  } catch (e) {
    box.innerHTML = '<div class="empty">农税加载失败：' + esc(e.message) + '</div>';
  }
}

// ============ FS农场 · 内置板块：生产制品增值税（独立税档/独立累计） ============
let farmVatDraftState = null;
function farmVatDraft() {
  if (!farmVatDraftState) farmVatDraftState = { day: [], week: [] };
  return farmVatDraftState;
}
function farmVatRowsHtml(kind) {
  return TaxTierEditor.rowsHtml(farmVatDraft(), kind, 'farm-vat', 'removeFarmVatTier');
}
function farmVatSummaryText() {
  return TaxTierEditor.summaryText(farmVatDraft());
}
function readFarmVatDom() {
  TaxTierEditor.readDom(farmVatDraft(), 'farm-vat');
}
function renderFarmVatRows() {
  TaxTierEditor.renderAll(farmVatDraft(), 'farm-vat', 'removeFarmVatTier');
}
function addFarmVatTier(kind) {
  TaxTierEditor.addTier(farmVatDraft(), kind, 'farm-vat', 'removeFarmVatTier');
}
function removeFarmVatTier(kind, index) {
  TaxTierEditor.removeTier(farmVatDraft(), kind, index, 'farm-vat', 'removeFarmVatTier');
}
async function loadFarmVatAdmin() {
  const box = document.getElementById('farm-vat-admin');
  if (!box) return;
  try {
    const data = await api('/api/farm/vat');
    const tax = data.tax || { day: [], week: [] };
    farmVatDraftState = {
      day: (tax.day || []).map((x) => ({ upto: x.upto, rate: x.rate })),
      week: (tax.week || []).map((x) => ({ upto: x.upto, rate: x.rate })),
    };
    box.innerHTML = `<div class="tab-head" style="margin-top:22px"><h3 style="font-size:15px">生产制品增值税</h3><button class="btn btn-ghost btn-sm" onclick="loadFarmVatAdmin()">刷新</button></div>
      <div class="form-hint">仅对“纯生产制品回收”产生的资历收益生效：回收订单整单所有正数需求行均为生产制品（指定具体最终产物）才属于纯生产制品回收；含作物/属性/展品的混合订单仍整笔计农税。纯生产制品回收不再计入农税，也不征收农税；角色奖励不征此税。</div>
      <div class="form-hint">与股票积累税/农税共用分段机制，但日/周累计独立：仅累计本人在纯生产制品回收中获得的资历毛收益（UTC+8 自然日；周一 00:00 起为本周），不并入农税、股票税基。填写的数值是每档<b>累计起征值</b>：未超过第一档的部分 0%；超过一档后，仅超过该档的区间按对应税率计。每笔只对本次新增累计区间分段计算，日/周各算一份税额，<b>取较高税额</b>执行，不叠加。</div>
      <div class="form-hint">例：周档填 1000 收 20%、2000 收 50%，则本周累计纯生产制品回收收益 0～1000 不税，1000～2000 的部分按 20%，超过 2000 的部分按 50%。分段原始税额相加后四舍五入为整数资历，并从本次回收资历中扣除后入账；历史交易不追溯。档位最多 12 档，起征值为 1～1000000000 的整数，税率为 0～100 的整数（%）；留空/无档位表示不启用。</div>
      <div style="display:flex;gap:28px;flex-wrap:wrap;margin-top:8px">
        <div style="min-width:360px">
          <div class="form-hint" style="margin-bottom:4px">日额度</div>
          <div id="farm-vat-day-rows">${farmVatRowsHtml('day')}</div>
          <button class="btn btn-ghost btn-sm" style="margin-top:6px" onclick="addFarmVatTier('day')">加一档</button>
        </div>
        <div style="min-width:360px">
          <div class="form-hint" style="margin-bottom:4px">周额度</div>
          <div id="farm-vat-week-rows">${farmVatRowsHtml('week')}</div>
          <button class="btn btn-ghost btn-sm" style="margin-top:6px" onclick="addFarmVatTier('week')">加一档</button>
        </div>
      </div>
      <div class="filters" style="align-items:center;margin-top:8px">
        <button class="btn" onclick="saveFarmVat()">保存生产制品增值税</button>
        <span class="form-hint" id="farm-vat-summary">${esc(farmVatSummaryText())}</span>
      </div>`;
  } catch (e) {
    box.innerHTML = '<div class="empty">生产制品增值税加载失败：' + esc(e.message) + '</div>';
  }
}
async function saveFarmVat() {
  readFarmVatDom();
  const payload = TaxTierEditor.buildPayload(farmVatDraft());
  if (payload.err) { toast(payload.err, 'err'); return; }
  try {
    const d = await api('/api/farm/vat', { method: 'POST', body: JSON.stringify({ day: payload.day, week: payload.week }) });
    farmVatDraftState = null;
    await loadFarmVatAdmin();
    toast(d.changed ? '生产制品增值税梯度已保存' : '生产制品增值税梯度未变化', 'ok');
  } catch (e) {
    toast('保存失败：' + e.message, 'err');
  }
}
async function saveFarmTax() {
  readFarmTaxDom();
  const payload = TaxTierEditor.buildPayload(farmTaxDraft());
  if (payload.err) { toast(payload.err, 'err'); return; }
  try {
    const d = await api('/api/farm/tax', { method: 'POST', body: JSON.stringify({ day: payload.day, week: payload.week }) });
    farmTaxDraftState = null;
    await loadFarmTaxAdmin();
    toast(d.changed ? '农税梯度已保存' : '农税梯度未变化', 'ok');
  } catch (e) {
    toast('保存失败：' + e.message, 'err');
  }
}

// ============ FS农场 · 内置板块：天气 ============
async function loadFarmWeatherAdmin() {
  const box = document.getElementById('farm-weather-admin');
  if (!box) return;
  try {
    const data = await api('/api/farm/weather');
    state.farmWeather = data;
    const weights = data.weights || {};
    const inputs = (data.weathers || []).map((w) => `<label style="font-size:12px;color:var(--text-dim)">${esc(w.name)}权重<br><input id="weather-w-${w.key}" type="number" min="0" max="1000000" step="1" value="${Number(weights[w.key]) || 0}" style="width:120px"></label>`).join('');
    box.innerHTML = `
      <div class="tab-head" style="margin-top:22px"><h3 style="font-size:15px">天气</h3><button class="btn btn-ghost btn-sm" onclick="loadFarmWeatherAdmin()">刷新</button></div>
      <div class="form-hint">当前天气：<b>${esc(data.current_name || '多云')}</b>（${esc(data.current_effect || '无效果')}） · 下次轮换：${esc(fmtMs(data.next_switch_at))} · 每 ${Number(data.rotation_minutes) || 60} 分钟按权重随机切换下一次天气。</div>
      <div class="filters" style="margin-top:8px;align-items:center;flex-wrap:wrap">
        <label style="font-size:12px;color:var(--text-dim)">轮换时间（分钟）<br><input id="weather-rotation" type="number" min="1" max="43200" step="1" value="${Number(data.rotation_minutes) || 60}" style="width:150px"></label>
        ${inputs}
        <button class="btn" onclick="saveFarmWeatherConfig()">保存天气配置</button>
      </div>
      <div class="form-hint">权重越大越容易被抽到（均等就都填一样的数；填 0 表示不会被抽到）。每次保存会从现在重新计时，当前天气保持不变。</div>
      <div class="form-hint">天气只在切换时对当时在土地上的非结果期植物生效一次，结果期植物无效：<br>
      晴天：植物生长速度加50%（该株以后永久 ×1.5，可累计）<br>
      多云：无效果<br>
      小雨：植物无需浇水（把当前阶段视为已浇水，解除当前干涸；下一阶段仍照常）<br>
      暴雨：植物收成减少50%（每株最多一次）；若当前预估收成为1，则标记为“被暴雨摧毁”，点击该地块会清空并进入种植选择<br>
      大粪雨：直接成长到结果期，同时收成提高1000%（×11）</div>`;
  } catch (e) {
    box.innerHTML = '<div class="empty">天气配置加载失败：' + esc(e.message) + '</div>';
  }
}

async function saveFarmWeatherConfig() {
  const rotation = parseInt(($('#weather-rotation') || {}).value, 10);
  if (!Number.isInteger(rotation) || rotation < 1 || rotation > 43200) { toast('轮换时间须为 1-43200 的整数分钟', 'err'); return; }
  const weathers = (state.farmWeather && state.farmWeather.weathers) || [];
  const weights = {};
  for (const w of weathers) {
    const el = $('#weather-w-' + w.key);
    const n = el ? Number(el.value) : NaN;
    if (!Number.isInteger(n) || n < 0 || n > 1000000) { toast(`「${w.name}」权重须为 0-1000000 的整数`, 'err'); return; }
    weights[w.key] = n;
  }
  const total = Object.values(weights).reduce((a, b) => a + b, 0);
  if (!(total > 0)) { toast('至少一种天气的权重要大于 0', 'err'); return; }
  try {
    await api('/api/farm/weather', { method: 'POST', body: JSON.stringify({ rotation_minutes: rotation, weights }) });
    toast('天气配置已保存', 'ok');
    loadFarmWeatherAdmin();
  } catch (e) { toast('保存失败：' + e.message, 'err'); }
}

// ============ FS农场 · 内置板块：巨大化作物 ============
async function loadFarmGiantAdmin() {
  const box = document.getElementById('farm-giant-admin');
  if (!box) return;
  try {
    const data = await api('/api/farm/giant');
    const pct = Number(data.probability_pct);
    box.innerHTML = `
      <div class="tab-head" style="margin-top:22px"><h3 style="font-size:15px">巨大化作物</h3><button class="btn btn-ghost btn-sm" onclick="loadFarmGiantAdmin()">刷新</button></div>
      <div class="filters" style="margin-top:8px;align-items:center;flex-wrap:wrap">
        <label style="font-size:12px;color:var(--text-dim)">触发概率（%）<br><input id="farm-giant-probability" type="number" min="0" max="100" step="0.1" value="${Number.isFinite(pct) ? pct : 5}" style="width:150px"></label>
        <button class="btn" onclick="saveFarmGiantProbability()">保存巨大化概率</button>
      </div>
      <div class="form-hint">相邻 2×2 四格种同一种作物时，四格中任意一格达到结果期会按概率判定巨大化（每个组合中每一格最多判定一次）。成功则四格合并为一株，对应四格都显示为“作物(巨大化)”；在任意一格采收会一次清空四格，按形成时快照的采收倍率发放一份收成。概率填 0 表示关闭，默认 5%。采收倍率、金化概率等请在上方「数值参数」配置。</div>`;
  } catch (e) {
    box.innerHTML = '<div class="empty">巨大化配置加载失败：' + esc(e.message) + '</div>';
  }
}

async function saveFarmGiantProbability() {
  const raw = (($('#farm-giant-probability') || {}).value || '').trim();
  const n = Number(raw);
  if (raw === '' || !Number.isFinite(n) || n < 0 || n > 100) { toast('巨大化概率须为 0-100 的数字（%）', 'err'); return; }
  try {
    const r = await api('/api/farm/giant', { method: 'POST', body: JSON.stringify({ probability_pct: n }) });
    toast(`巨大化概率已保存：${r.probability_pct}%`, 'ok');
    loadFarmGiantAdmin();
  } catch (e) { toast('保存失败：' + e.message, 'err'); }
}

// ============ FS农场 · 内置板块：道具化果实 ============
async function loadFarmPropCropAdmin() {
  const box = document.getElementById('farm-prop-crop-admin');
  if (!box) return;
  try {
    const data = await api('/api/farm/prop-crops');
    state.farmPropCropAdmin = data;
    const cropOptions = (data.crops || []).map((c) => `<option value="${c.id}">${esc(c.name)}${c.enabled ? '' : '（停用）'}</option>`).join('');
    const propOptions = (data.props || []).map((p) => `<option value="${p.id}">${esc(p.name)}${p.enabled ? '' : '（停用）'}</option>`).join('');
    const triggerOptions = [
      '<option value="">无（仅按基础概率）</option>',
      ...(data.weather_triggers || []).map((w) => `<option value="weather:${esc(w.value)}">天气：${esc(w.label)}（进入当刻 100%）</option>`),
      ...(data.tool_triggers || []).map((t) => `<option value="tool:${esc(t.value)}">农具：${esc(t.label)}（详情页手动消耗 1 个，100%）</option>`),
    ].join('');
    const cropName = (id) => (data.crops || []).find((c) => Number(c.id) === Number(id))?.name || `#${id}`;
    const propName = (id) => (data.props || []).find((p) => Number(p.id) === Number(id))?.name || `#${id}`;
    const triggerText = (item) => {
      if (item.trigger_type === 'weather') {
        const w = (data.weather_triggers || []).find((x) => x.value === item.trigger_value);
        return `天气：${w?.label || item.trigger_value}（进入结果期/普通巨大化当刻 100%）`;
      }
      if (item.trigger_type === 'tool') {
        const t = (data.tool_triggers || []).find((x) => x.value === item.trigger_value);
        return `农具：${t?.label || item.trigger_value}（结果期/普通巨大化详情页手动使用 1 个，100%）`;
      }
      return '无';
    };
    const rows = (data.items || []).map((item) => `<tr>
      <td>${esc(cropName(item.crop_id))}</td>
      <td>${esc(propName(item.prop_id))}</td>
      <td>${esc(item.mutation_pct)}%</td>
      <td>${esc(triggerText(item))}</td>
      <td><div class="row-actions">
        <button class="btn btn-ghost btn-sm" onclick="editFarmPropCrop(${Number(item.crop_id)})">编辑</button>
        <button class="btn btn-danger btn-sm" onclick="deleteFarmPropCrop(${Number(item.crop_id)})">移除</button>
      </div></td>
    </tr>`).join('');
    box.innerHTML = `
      <div class="tab-head" style="margin-top:22px"><h3 style="font-size:15px">道具化果实</h3><button class="btn btn-ghost btn-sm" onclick="loadFarmPropCropAdmin()">刷新</button></div>
      <div class="form-hint">可变道具作物白名单，默认为空。进入白名单的作物在<b>进入结果期</b>时按基础概率判定一次；失败后若形成<b>普通巨大化</b>，整组再判定一次。天气条件看进入结果期/形成普通巨大化当刻的全服天气；农具“除草剂”条件只解锁详情页按钮（消耗 1 个除草剂，100% 变异，普通结果期与普通巨大化均可用）。已变异的结果期作物不再参与巨大化；金巨大化与极巨化不参与道具化。变异瞬间按最终产量锁定道具数量（普通巨大化按整组一次采收产量）；收获道具进入玩家 /我的道具 背包，偷取按普通偷菜差值/巨大化偷取规则折算道具。修改配置不影响已经变异的快照。</div>
      <div class="filters" style="margin-top:8px;align-items:center;flex-wrap:wrap">
        <label style="font-size:12px;color:var(--text-dim)">白名单作物<br><select id="farm-prop-crop-crop" style="min-width:160px"><option value="">请选择作物</option>${cropOptions}</select></label>
        <label style="font-size:12px;color:var(--text-dim)">变异产物（现有 /我的道具）<br><select id="farm-prop-crop-prop" style="min-width:190px"><option value="">请选择道具</option>${propOptions}</select></label>
        <label style="font-size:12px;color:var(--text-dim)">基础变异概率（%）<br><input id="farm-prop-crop-pct" type="number" min="0" max="100" step="0.01" value="0" style="width:150px"></label>
        <label style="font-size:12px;color:var(--text-dim)">100%必变异条件（天气/农具二选一）<br><select id="farm-prop-crop-trigger" style="min-width:280px">${triggerOptions}</select></label>
        <button class="btn" onclick="saveFarmPropCrop()">保存作物配置</button>
      </div>
      <div class="table-wrap" style="margin-top:12px"><table>
        <thead><tr><th>白名单作物</th><th>变异产物道具</th><th>基础概率</th><th>100%必变异条件</th><th style="text-align:right">操作</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="5" class="empty">暂无可变道具作物（白名单为空，现有农场不受影响）</td></tr>'}</tbody>
      </table></div>
      <div class="form-hint">没有合适的现有道具？请先在上方「道具」管理中创建（例如“变异番茄”），再回到这里选择。每种作物只能绑定一个现有道具。</div>`;
  } catch (e) {
    box.innerHTML = '<div class="empty">道具化果实配置加载失败：' + esc(e.message) + '</div>';
  }
}

function editFarmPropCrop(cropId) {
  const data = state.farmPropCropAdmin || {};
  const item = (data.items || []).find((x) => Number(x.crop_id) === Number(cropId));
  if (!item) return;
  const setVal = (id, value) => { const el = document.getElementById(id); if (el) el.value = value; };
  setVal('farm-prop-crop-crop', String(item.crop_id));
  setVal('farm-prop-crop-prop', String(item.prop_id));
  setVal('farm-prop-crop-pct', String(item.mutation_pct));
  setVal('farm-prop-crop-trigger', item.trigger_type ? `${item.trigger_type}:${item.trigger_value}` : '');
  toast('已载入该作物配置，修改后点“保存作物配置”', '');
}

async function saveFarmPropCrop() {
  const cropId = Number((($('#farm-prop-crop-crop') || {}).value || '').trim());
  const propId = Number((($('#farm-prop-crop-prop') || {}).value || '').trim());
  const rawPct = (($('#farm-prop-crop-pct') || {}).value || '').trim();
  const pct = Number(rawPct);
  const trigger = String((($('#farm-prop-crop-trigger') || {}).value || '')).trim();
  if (!Number.isInteger(cropId) || cropId <= 0) { toast('请选择要加入白名单的作物', 'err'); return; }
  if (!Number.isInteger(propId) || propId <= 0) { toast('请选择变异产出的现有道具', 'err'); return; }
  if (rawPct === '' || !Number.isFinite(pct) || pct < 0 || pct > 100) { toast('变异概率须为 0-100 的数字（%）', 'err'); return; }
  let trigger_type = '';
  let trigger_value = '';
  if (trigger) {
    const idx = trigger.indexOf(':');
    trigger_type = idx >= 0 ? trigger.slice(0, idx) : trigger;
    trigger_value = idx >= 0 ? trigger.slice(idx + 1) : '';
  }
  try {
    await api('/api/farm/prop-crops', { method: 'POST', body: JSON.stringify({ crop_id: cropId, prop_id: propId, mutation_pct: pct, trigger_type, trigger_value }) });
    toast('道具化果实配置已保存', 'ok');
    loadFarmPropCropAdmin();
  } catch (e) { toast('保存失败：' + e.message, 'err'); }
}

async function deleteFarmPropCrop(cropId) {
  if (!confirm('确定将该作物从道具化果实白名单移除？已存在的变异快照不会改变。')) return;
  try {
    await api(`/api/farm/prop-crops/${cropId}`, { method: 'DELETE' });
    toast('已从白名单移除', 'ok');
    loadFarmPropCropAdmin();
  } catch (e) { toast('移除失败：' + e.message, 'err'); }
}

// ============ FS农场 · 内置板块：拜访土地 ============
async function loadFarmVisitAdmin() {
  const box = document.getElementById('farm-visit-admin');
  if (!box) return;
  try {
    const data = await api('/api/farm/visit');
    const cooldown = Number(data.cooldown_minutes);
    box.innerHTML = `
      <div class="tab-head" style="margin-top:22px"><h3 style="font-size:15px">拜访土地</h3><button class="btn btn-ghost btn-sm" onclick="loadFarmVisitAdmin()">刷新</button></div>
      <div class="filters" style="margin-top:8px;align-items:center;flex-wrap:wrap">
        <label style="font-size:12px;color:var(--text-dim)">拜访冷却（分钟）<br><input id="farm-visit-cooldown" type="number" min="0" max="525600" step="1" value="${Number.isFinite(cooldown) ? cooldown : 60}" style="width:180px"></label>
        <button class="btn" onclick="saveFarmVisitCooldown()">保存拜访冷却</button>
      </div>
      <div class="form-hint">访客使用 /拜访土地 进入他人土地后，每次拜访最多可互动 4 次（帮忙浇水 / 除草 / 施肥，施肥消耗访客自己的 1 个肥料）。拜访按访客全局冷却：从发起拜访起，在冷却结束前不能再次拜访任何人；0 表示不启用冷却，默认 60 分钟。</div>`;
  } catch (e) {
    box.innerHTML = '<div class="empty">拜访土地配置加载失败：' + esc(e.message) + '</div>';
  }
}

async function saveFarmVisitCooldown() {
  const raw = (($('#farm-visit-cooldown') || {}).value || '').trim();
  const n = Number(raw);
  if (raw === '' || !Number.isInteger(n) || n < 0 || n > 525600) { toast('拜访冷却须为 0-525600 的整数分钟（0=不启用冷却）', 'err'); return; }
  try {
    const r = await api('/api/farm/visit', { method: 'POST', body: JSON.stringify({ cooldown_minutes: n }) });
    toast(`拜访冷却已保存：${r.cooldown_minutes} 分钟`, 'ok');
    loadFarmVisitAdmin();
  } catch (e) { toast('保存失败：' + e.message, 'err'); }
}
