/* 综合管理前端 · 股票管理模块（拆分自 app.js） */
// ============ Tab: 股票（仅所有者） ============
const STOCK_UP = '#e5534b';
const STOCK_DOWN = '#3fb950';
const STOCK_FLAT = '#9a9a9a';
const STOCK_BG = '#0f0f0f';
const STOCK_GRID = '#2b2b2b';
const STOCK_AXIS = '#5a5a5a';
const STOCK_TEXT = '#c9c9c9';
const STOCK_TEXT_DIM = '#8f8f8f';
function stockFmt(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '-';
  return String(Math.round(n * 10000) / 10000);
}
function stockTimeLabel(s) {
  if (!s) return '基准';
  const d = new Date(String(s).replace(' ', 'T') + 'Z');
  if (isNaN(d.getTime())) return String(s);
  try {
    const parts = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d);
    const get = (t) => (parts.find((p) => p.type === t) || {}).value || '';
    return `${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`;
  } catch (e) {
    return String(s);
  }
}
function stockNiceTicks(min, max, count) {
  const span = max - min;
  if (!(span > 0)) return [min];
  const rawStep = span / (count || 5);
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
  const out = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(Math.round(v * 10000) / 10000);
  return out;
}
function stockChartSvg(baseArg, pointsArg) {
  const st = state.stock || { base: 10, points: [] };
  const pts = pointsArg && pointsArg.length
    ? pointsArg
    : st.points && st.points.length
      ? st.points
      : [{ seq: 0, value: st.base, delta: 0, created_at: null }];
  const base = baseArg != null ? Number(baseArg) : Number(st.base);
  const W = 900;
  const H = 320;
  const padL = 64;
  const padR = 24;
  const padT = 26;
  const padB = 46;
  const values = pts.map((p) => Number(p.value));
  let min = Math.min(base, ...values);
  let max = Math.max(base, ...values);
  if (max - min < 1e-6) { min -= 1; max += 1; }
  const span = max - min;
  min -= span * 0.1;
  max += span * 0.1;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const yOf = (v) => padT + plotH - ((v - min) / (max - min)) * plotH;
  const xOf = (i) => (pts.length === 1 ? padL + plotW / 2 : padL + (i / (pts.length - 1)) * plotW);
  const parts = [];
  parts.push(`<rect x="0" y="0" width="${W}" height="${H}" fill="${STOCK_BG}"></rect>`);
  // 横向网格 + 左侧价值刻度
  for (const t of stockNiceTicks(min, max, 5)) {
    const y = yOf(t);
    parts.push(`<line x1="${padL}" y1="${y.toFixed(2)}" x2="${W - padR}" y2="${y.toFixed(2)}" stroke="${STOCK_GRID}" stroke-width="1"></line>`);
    parts.push(`<text x="${padL - 8}" y="${(y + 4).toFixed(2)}" text-anchor="end" font-size="11" fill="${STOCK_TEXT_DIM}">${stockFmt(t)}</text>`);
  }
  // 地平线
  const baseY = yOf(base);
  parts.push(`<line x1="${padL}" y1="${baseY.toFixed(2)}" x2="${W - padR}" y2="${baseY.toFixed(2)}" stroke="#b3a96b" stroke-width="1" stroke-dasharray="6 4"></line>`);
  parts.push(`<text x="${W - padR - 4}" y="${(baseY - 6).toFixed(2)}" text-anchor="end" font-size="11" fill="#b3a96b">地平线 ${stockFmt(base)}</text>`);
  // 坐标轴
  parts.push(`<line x1="${padL}" y1="${padT}" x2="${padL}" y2="${H - padB}" stroke="${STOCK_AXIS}" stroke-width="1.5"></line>`);
  parts.push(`<line x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}" stroke="${STOCK_AXIS}" stroke-width="1.5"></line>`);
  parts.push(`<text x="${padL - 8}" y="${padT - 10}" text-anchor="end" font-size="11" fill="${STOCK_TEXT}">点数</text>`);
  parts.push(`<text x="${W - padR}" y="${H - 8}" text-anchor="end" font-size="11" fill="${STOCK_TEXT}">时间</text>`);
  // 走势线段：上涨红、下跌绿
  for (let i = 1; i < pts.length; i++) {
    const prev = pts[i - 1];
    const cur = pts[i];
    const diff = Number(cur.value) - Number(prev.value);
    const color = diff > 0 ? STOCK_UP : diff < 0 ? STOCK_DOWN : STOCK_FLAT;
    parts.push(`<line x1="${xOf(i - 1).toFixed(2)}" y1="${yOf(Number(prev.value)).toFixed(2)}" x2="${xOf(i).toFixed(2)}" y2="${yOf(Number(cur.value)).toFixed(2)}" stroke="${color}" stroke-width="2.5" stroke-linecap="round"><title>${stockFmt(prev.value)} → ${stockFmt(cur.value)}</title></line>`);
  }
  // 点
  pts.forEach((p, i) => {
    const v = Number(p.value);
    const diff = i === 0 ? 0 : v - Number(pts[i - 1].value);
    const color = i === 0 ? STOCK_FLAT : diff > 0 ? STOCK_UP : diff < 0 ? STOCK_DOWN : STOCK_FLAT;
    parts.push(`<circle cx="${xOf(i).toFixed(2)}" cy="${yOf(v).toFixed(2)}" r="3.5" fill="${color}" stroke="${STOCK_BG}" stroke-width="1"><title>${stockTimeLabel(p.created_at)}：${stockFmt(v)}</title></circle>`);
  });
  // 下方时间刻度（点多时自动抽稀，始终保留最后一个点）
  const maxLabels = Math.max(2, Math.floor(plotW / 96));
  const step = Math.max(1, Math.ceil(pts.length / maxLabels));
  pts.forEach((p, i) => {
    if (i % step !== 0 && i !== pts.length - 1) return;
    const x = xOf(i);
    parts.push(`<line x1="${x.toFixed(2)}" y1="${H - padB}" x2="${x.toFixed(2)}" y2="${H - padB + 5}" stroke="${STOCK_AXIS}" stroke-width="1"></line>`);
    parts.push(`<text x="${x.toFixed(2)}" y="${H - padB + 20}" text-anchor="middle" font-size="11" fill="${STOCK_TEXT_DIM}">${esc(stockTimeLabel(p.created_at))}</text>`);
  });
  // 最新点数值
  const lastIdx = pts.length - 1;
  parts.push(`<text x="${xOf(lastIdx).toFixed(2)}" y="${(yOf(Number(pts[lastIdx].value)) - 10).toFixed(2)}" text-anchor="middle" font-size="12" font-weight="600" fill="${STOCK_TEXT}">${stockFmt(pts[lastIdx].value)}</text>`);
  return `<svg class="stock-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="股票走势图">${parts.join('')}</svg>`;
}
/** 合并 /api/stock 返回的字段，未返回的保留原值（推进、回滚等接口只返回部分字段） */
function mergeStockState(d) {
  const st = state.stock || {};
  const next = { ...st };
  if (d.base != null) next.base = d.base;
  if (d.points) next.points = d.points;
  if (d.fee_percent != null) next.fee_percent = d.fee_percent;
  if (d.fee_threshold != null) next.fee_threshold = d.fee_threshold;
  if (d.sector_fee_percent !== undefined) next.sector_fee_percent = d.sector_fee_percent;
  if (d.sector_fee_threshold !== undefined) next.sector_fee_threshold = d.sector_fee_threshold;
  if (d.short) next.short = d.short;
  if (d.bet) next.bet = d.bet;
  if (d.news) next.news = d.news;
  if (d.sectors) next.sectors = d.sectors;
  if (d.main_round_qty_limit != null) next.main_round_qty_limit = d.main_round_qty_limit;
  if (d.exposure) next.exposure = d.exposure;
  if (d.tax) next.tax = d.tax;
  if (d.fs) next.fs = d.fs;
  state.stock = next;
  return next;
}

// ---------- 累计税档位编辑器 ----------
function taxDraft() {
  if (!state.taxDraft) {
    const t = (state.stock && state.stock.tax) || { day: [], week: [] };
    state.taxDraft = {
      day: (t.day || []).map((x) => ({ upto: x.upto, rate: x.rate })),
      week: (t.week || []).map((x) => ({ upto: x.upto, rate: x.rate })),
    };
  }
  return state.taxDraft;
}
function readTaxDom() {
  TaxTierEditor.readDom(taxDraft(), 'tax');
}
function taxTiersToText(list) {
  return TaxTierEditor.tiersToText(list);
}
function taxRowsHtml(kind) {
  return TaxTierEditor.rowsHtml(taxDraft(), kind, 'tax', 'removeTaxTier');
}
function taxSummaryText() {
  return TaxTierEditor.summaryText(taxDraft());
}
function renderTaxRows() {
  TaxTierEditor.renderAll(taxDraft(), 'tax', 'removeTaxTier');
}
function addTaxTier(kind) {
  TaxTierEditor.addTier(taxDraft(), kind, 'tax', 'removeTaxTier');
}
function removeTaxTier(kind, index) {
  TaxTierEditor.removeTier(taxDraft(), kind, index, 'tax', 'removeTaxTier');
}
async function saveStockTax() {
  readTaxDom();
  const payload = TaxTierEditor.buildPayload(taxDraft());
  if (payload.err) { toast(payload.err, 'err'); return; }
  try {
    const d = await api('/api/stock/tax', { method: 'POST', body: JSON.stringify({ day: payload.day, week: payload.week }) });
    state.taxDraft = null;
    mergeStockState(d);
    const content = $('#admin-content');
    if (content) content.innerHTML = stockTabHtml();
    toast(d.changed ? '累计税梯度已保存' : '累计税梯度未变化', 'ok');
  } catch (e) {
    toast('保存失败：' + e.message, 'err');
  }
}
async function saveStockExposure() {
  const num = (id) => { const el = $(id); return el ? parseInt(String(el.value || '').trim(), 10) : NaN; };
  const main = num('#ex-main');
  const sector = num('#ex-sector');
  const ratio = num('#ex-ratio');
  const floatBase = num('#ex-float');
  const shortCap = num('#ex-short');
  if (!(main >= 0)) { toast('大盘敞口上限须为 0 或正整数（张）', 'err'); return; }
  if (!(sector >= 0)) { toast('板块股敞口上限须为 0 或正整数（张）', 'err'); return; }
  if (!(ratio >= 0 && ratio <= 100)) { toast('占流通比例上限须为 0-100 的整数', 'err'); return; }
  if (!(floatBase >= 0)) { toast('流通量基数须为 0 或正整数（张）', 'err'); return; }
  if (!(shortCap >= 0)) { toast('做空敞口上限须为 0 或正整数（资历）', 'err'); return; }
  const st = state.stock || {};
  const keepSectorRoundQty = Number((st.exposure && st.exposure.sector_round_qty) ?? 0);
  try {
    const d = await api('/api/stock/exposure', { method: 'POST', body: JSON.stringify({ main, sector, ratio, float_base: floatBase, short_cap: shortCap, sector_round_qty: keepSectorRoundQty }) });
    mergeStockState(d);
    const content = $('#admin-content');
    if (content) content.innerHTML = stockTabHtml();
    toast(d.changed ? '敞口上限已保存' : '敞口上限未变化', 'ok');
  } catch (e) {
    toast('保存失败：' + e.message, 'err');
  }
}
async function saveSectorRoundQty() {
  const el = $('#sec-round-qty');
  if (!el) return;
  const raw = String(el.value || '').trim();
  if (!/^\d+$/.test(raw)) { toast('板块每轮额度须为 0 或正整数（0 = 不限制）', 'err'); return; }
  const sectorRoundQty = Number(raw);
  const ex = (state.stock && state.stock.exposure) || {};
  try {
    const d = await api('/api/stock/exposure', {
      method: 'POST',
      body: JSON.stringify({
        main: Number(ex.main ?? 0),
        sector: Number(ex.sector ?? 0),
        ratio: Number(ex.ratio ?? 0),
        float_base: Number(ex.float_base ?? 0),
        short_cap: Number(ex.short_cap ?? 0),
        sector_round_qty: sectorRoundQty,
      }),
    });
    mergeStockState(d);
    const content = $('#admin-content');
    if (content) content.innerHTML = stockTabHtml();
    toast(`板块股每轮额度已设为 ${sectorRoundQty} 张（0 = 不限制）`, 'ok');
  } catch (e) {
    toast('保存失败：' + e.message, 'err');
  }
}
function stockTabHtml() {
  const st = state.stock || { base: 10, points: [] };
  const last = st.points && st.points.length ? st.points[st.points.length - 1] : { value: st.base, seq: 0 };
  return `
    <div class="tab-head"><h2 class="tab-title">股票</h2></div>
    <div class="tab-head" style="margin-top:6px"><h3 style="font-size:15px">新闻与播报</h3></div>
    <div class="filters" style="align-items:center">
      <label style="font-size:12px;color:var(--text-dim)">播报频道 ID（留空解绑）<br><input id="bc-channel" value="${esc(state.stockBroadcastChannel || '')}" placeholder="纯数字频道 ID" style="min-width:220px"></label>
      <button class="btn btn-ghost" onclick="saveStockBroadcastChannel()">保存频道</button>
      <button class="btn" onclick="sendStockBroadcastNews()">播报新闻</button>
    </div>
    <div class="form-group" style="max-width:680px;margin-top:8px">
      <textarea id="stock-news" style="min-height:80px" maxlength="200" placeholder="新闻 / 预报新闻（同一份内容）：点「推进」会作为本次涨跌的附带新闻，点「保存手续费」会作为本次手续费调整的附带新闻，点「播报新闻」会按这份内容单独播报"></textarea>
      <div class="form-hint">最多 200 字。播报为 Embed 消息，需要 Bot 在该频道有发送消息与嵌入链接权限。</div>
    </div>
    <div class="filters" style="align-items:center;margin-top:10px">
      <select id="news-limit" onchange="setNewsLimit(this.value)" style="width:150px">
        <option value="1"${(state.newsLimit || 5) === 1 ? ' selected' : ''}>最近 1 条</option>
        <option value="5"${(state.newsLimit || 5) === 5 ? ' selected' : ''}>最近 5 条</option>
        <option value="10"${(state.newsLimit || 5) === 10 ? ' selected' : ''}>最近 10 条</option>
      </select>
      <span class="form-hint">新闻历史显示条数</span>
    </div>
    <div class="table-wrap" style="margin-top:10px"><table>
      <thead><tr><th style="width:150px">时间</th><th style="width:90px">类型</th><th style="width:150px">变化</th><th>新闻</th></tr></thead>
      <tbody>${stockNewsRows()}</tbody>
    </table></div>

    <div class="tab-head" style="margin-top:22px"><h3 style="font-size:15px">大盘走势图</h3></div>
    <div class="stock-chart-box" id="stock-chart">${stockChartSvg()}</div>
    <div class="form-hint">地平线（基准）= ${stockFmt(st.base)} 资历 · 红色线段为上涨，绿色线段为下跌 · 当前价值 ${stockFmt(last.value)}（第 ${last.seq} 个点）</div>

    <div class="tab-head" style="margin-top:22px"><h3 style="font-size:15px">控制面板</h3></div>
    <div class="filters" style="align-items:center">
      <label style="font-size:12px;color:var(--text-dim)">下一次走势（-/+数字）<br><input id="stock-delta" placeholder="+1.5 或 -0.8" style="width:170px" oninput="updateStockPreview()"></label>
      <button class="btn" onclick="advanceStock()">推进</button>
      <button class="btn btn-ghost" onclick="rollbackStock()">回滚一次</button>
      <label style="font-size:12px;color:var(--text-dim)">手续费比例（%，1-100）<br><input id="stock-fee" type="number" min="1" max="100" step="1" value="${stockFmt(st.fee_percent ?? 5)}" style="width:130px"></label>
      <label style="font-size:12px;color:var(--text-dim)">手续费门槛（资历，0 = 不设）<br><input id="stock-fee-threshold" type="number" min="0" step="1" value="${stockFmt(st.fee_threshold ?? 0)}" style="width:170px"></label>
      <button class="btn btn-ghost" onclick="saveStockFee()">保存手续费</button>
      <label style="font-size:12px;color:var(--text-dim)">大盘每轮额度（张，0 = 不限制）<br><input id="stock-round-limit" type="number" min="0" max="100000" step="1" value="${stockFmt(st.main_round_qty_limit ?? 5)}" style="width:200px"></label>
      <button class="btn btn-ghost" onclick="saveStockRoundLimit()">保存额度</button>
    </div>
    <div class="form-hint" id="stock-preview">在上一个点的基础上累加后同步到服务器；价值单位为资历，可有小数。</div>
    <div class="form-hint">手续费比例单位为百分比，默认 5，下限 1、上限 100；门槛为交易额下限，低于它不收手续费（填 0 表示不设门槛）。改动后点「保存手续费」生效，供后续买入卖出使用。</div>
    <div class="form-hint">大盘每轮额度：每次价格推进之间，单个用户对「资历证券」的建仓 + 结算合计最多这么多张，默认 5，填 0 表示不限制；板块股不受此限制。点「保存额度」生效。</div>

    <div class="tab-head" style="margin-top:22px"><h3 style="font-size:15px">FS大盘走势图</h3></div>
    <div class="stock-chart-box" id="fs-chart">${fsChartSvg()}</div>
    <div class="form-hint">地平线（基准）= ${stockFmt((st.fs && st.fs.base) ?? 30)} 资历 · 由重要人物的发帖与说话变化驱动 · 当前价值 ${stockFmt((st.fs && st.fs.price) ?? 30)}（第 ${(st.fs && st.fs.seq) ?? 0} 个点）</div>

    <div class="tab-head" style="margin-top:22px"><h3 style="font-size:15px">FS大盘控制面板</h3></div>
    ${fsPanelHtml()}

    <div class="tab-head" style="margin-top:18px"><h3 style="font-size:15px">做空配置</h3></div>
    <div class="filters" style="align-items:center">
      <label style="font-size:12px;color:var(--text-dim)">保证金比例（%，10-100）<br><input id="short-margin" type="number" min="10" max="100" step="1" value="${stockFmt((st.short && st.short.margin_percent) ?? 100)}" style="width:150px"></label>
      <label style="font-size:12px;color:var(--text-dim)">杠杆下限（倍，可小数）<br><input id="lev-min" type="number" min="0.1" max="100" step="0.1" value="${stockFmt((st.short && st.short.lev_min) ?? 1)}" style="width:150px"></label>
      <label style="font-size:12px;color:var(--text-dim)">杠杆上限（倍，可小数）<br><input id="lev-max" type="number" min="0.1" max="100" step="0.1" value="${stockFmt((st.short && st.short.lev_max) ?? 10)}" style="width:150px"></label>
      <button class="btn btn-ghost" onclick="saveStockShortConfig()">保存做空配置</button>
    </div>
    <div class="form-hint">做空为保证金模式：最低保证金 = 1 倍杠杆保证金（数量 × 现价）× 杠杆倍数（2 倍就是 1 倍的两倍），不足 1 按 1 算；保证金不可自设；爆仓点 = 开仓价 + 1 倍保证金 ÷ (数量 × 杠杆) = 开仓价 ×（1 + 1 ÷ 杠杆），杠杆越高爆得越快；开空与平仓都按上面「手续费比例」收取（平仓不再分数量档，全部平仓同样收）；价格上升使浮亏≥1 倍保证金时自动强平、退还 0。</div>

    <div class="tab-head" style="margin-top:18px"><h3 style="font-size:15px">敞口上限</h3></div>
    <div class="filters" style="align-items:center">
      <label style="font-size:12px;color:var(--text-dim)">大盘单账户上限（张，0 = 不限制）<br><input id="ex-main" type="number" min="0" max="1000000" step="1" value="${stockFmt((st.exposure && st.exposure.main) ?? 0)}" style="width:190px"></label>
      <label style="font-size:12px;color:var(--text-dim)">板块股单账户上限（张，0 = 不限制）<br><input id="ex-sector" type="number" min="0" max="1000000" step="1" value="${stockFmt((st.exposure && st.exposure.sector) ?? 0)}" style="width:200px"></label>
      <label style="font-size:12px;color:var(--text-dim)">占流通比例上限（%，0 = 关闭）<br><input id="ex-ratio" type="number" min="0" max="100" step="1" value="${stockFmt((st.exposure && st.exposure.ratio) ?? 0)}" style="width:190px"></label>
      <label style="font-size:12px;color:var(--text-dim)">流通量基数（张，0 = 只用实际持仓）<br><input id="ex-float" type="number" min="0" max="1000000" step="1" value="${stockFmt((st.exposure && st.exposure.float_base) ?? 0)}" style="width:210px"></label>
      <label style="font-size:12px;color:var(--text-dim)">做空敞口上限（资历名义额，0 = 不限制）<br><input id="ex-short" type="number" min="0" max="100000000" step="1" value="${stockFmt((st.exposure && st.exposure.short_cap) ?? 0)}" style="width:230px"></label>
      <button class="btn btn-ghost" onclick="saveStockExposure()">保存敞口上限</button>
    </div>
    <div class="form-hint">敞口上限 = 单个用户在一支股票上最多能持有多少张，建仓时校验；撞上限后只能减仓、不能加仓，已超标的账户不会被强制卖出。</div>
    <div class="form-hint">有效上限 = min(绝对张数上限, ceil(流通量 × 占比上限))；流通量 = max(该股当前全服持仓总量, 流通量基数)。占比填 0 表示只看绝对张数；两个都填 0 表示这支股票不限制。</div>
    <div class="form-hint">做空敞口按名义额（张数 × 现价）计算，与杠杆无关：10 倍杠杆开 100 张也是按 100 × 现价 计入。单个板块可在下方「板块股」里单独覆盖上限，填 0 则用这里的板块股值。</div>

    <div class="tab-head" style="margin-top:18px"><h3 style="font-size:15px">累计税</h3></div>
    <div class="form-hint">对「结算（做多）」与「平仓（做空）」的<b>已实现盈利</b>分段征税，亏损不征、也不倒扣。填写的是每档的<b>累计起征值</b>：未超过第一档的部分 0%；累计超过一档后，仅超过该档的区间按对应税率计。例：周档填 1000 收 20%、2000 收 50%，则累计 0～1000 不税，1000～2000 的部分按 20%，超过 2000 的部分按 50%。</div>
    <div class="form-hint">税基 = 价差利润 − 手续费（<b>手续费可抵税</b>）：赚 10、手续费交 11 的单子净利润 −1，不征税，负的累计净利润还会抵扣后续累计。每笔只对本次新增的累计区间分段计算，已结算的历史交易不追溯补税。</div>
    <div class="form-hint">日档按当天（UTC+8）累计净利润、周档按本周（周一起算）累计净利润分别分段计算税额，<b>取较高税额</b>执行，不叠加。例如日段算出 10、周段算出 15，则本次收 15。</div>
    <div style="display:flex;gap:28px;flex-wrap:wrap;margin-top:8px">
      <div style="min-width:360px">
        <div class="form-hint" style="margin-bottom:4px">日额度</div>
        <div id="tax-day-rows">${taxRowsHtml('day')}</div>
        <button class="btn btn-ghost btn-sm" style="margin-top:6px" onclick="addTaxTier('day')">加一档</button>
      </div>
      <div style="min-width:360px">
        <div class="form-hint" style="margin-bottom:4px">周额度</div>
        <div id="tax-week-rows">${taxRowsHtml('week')}</div>
        <button class="btn btn-ghost btn-sm" style="margin-top:6px" onclick="addTaxTier('week')">加一档</button>
      </div>
    </div>
    <div class="filters" style="align-items:center;margin-top:8px">
      <button class="btn" onclick="saveStockTax()">保存累计税</button>
      <span class="form-hint" id="tax-summary">${esc(taxSummaryText())}</span>
    </div>
    <div class="tab-head" style="margin-top:22px"><h3 style="font-size:15px">观望设置</h3></div>
    <div class="filters" style="align-items:center">
      <label style="font-size:12px;color:var(--text-dim)">结算等待波动次数 x<br><input id="bet-moves" type="number" min="1" max="100" step="1" value="${stockFmt((st.bet && st.bet.settle_moves) ?? 3)}" style="width:150px"></label>
      <label style="font-size:12px;color:var(--text-dim)">赔率倍数（赢赔几倍注金）<br><input id="bet-mult" type="number" min="1" max="100" step="1" value="${stockFmt((st.bet && st.bet.payout_multiplier) ?? 2)}" style="width:150px"></label>
      <label style="font-size:12px;color:var(--text-dim)">下注金额下限<br><input id="bet-min" type="number" min="0" step="1" value="${stockFmt((st.bet && st.bet.bet_min) ?? 10)}" style="width:130px"></label>
      <label style="font-size:12px;color:var(--text-dim)">下注金额上限<br><input id="bet-max" type="number" min="0" step="1" value="${stockFmt((st.bet && st.bet.bet_max) ?? 1000)}" style="width:130px"></label>
      <button class="btn btn-ghost" onclick="saveStockBetConfig()">保存观望设置</button>
    </div>
    <div class="form-hint">观望下注：玩家对某个做空者下注；经过 x 次价格波动后，若做空者整体浮亏则下注者得「赔率倍数 × 注金」，浮盈则失去注金（转给做空者）；做空者爆仓则其下注者按下注人数瓜分保证金；做空者自行全部平仓则按即时盈亏结算。每人最多同时对 2 个做空者下注，每个做空者限 1 注。</div>

    <div class="tab-head" style="margin-top:22px"><h3 style="font-size:15px">板块股</h3><button class="btn btn-ghost btn-sm" onclick="loadStockSectors()">刷新</button></div>
    <div class="filters" style="align-items:center;margin-top:8px">
      <label style="font-size:12px;color:var(--text-dim)">板块股每轮额度（张，0 = 不限制）<br><input id="sec-round-qty" type="number" min="0" max="1000000" step="1" value="${stockFmt((st.exposure && st.exposure.sector_round_qty) ?? 0)}" style="width:220px"></label>
      <label style="font-size:12px;color:var(--text-dim)">板块股手续费（%，空 = 跟随大盘）<br><input id="sec-def-fee" type="number" min="1" max="100" step="1" placeholder="跟随大盘" value="${st.sector_fee_percent == null ? '' : stockFmt(st.sector_fee_percent)}" style="width:200px"></label>
      <label style="font-size:12px;color:var(--text-dim)">板块股手续费门槛（资历，空 = 跟随大盘）<br><input id="sec-def-fee-th" type="number" min="0" step="1" placeholder="跟随大盘" value="${st.sector_fee_threshold == null ? '' : stockFmt(st.sector_fee_threshold)}" style="width:230px"></label>
      <button class="btn btn-ghost" onclick="saveSectorFeeDefaults()">保存板块手续费</button>
      <button class="btn btn-ghost" onclick="saveSectorRoundQty()">保存板块额度</button>
    </div>
    <div class="form-hint">板块股每轮额度：每次该板块价格推进之间，单个用户「建仓 + 结算」合计最多这么多张，推进后重置。单个板块可在下面表单里单独覆盖，填 0 就用这里的值；填 0 又没覆盖 = 不限制。<br>
      板块股手续费：这里是所有板块股的默认值（不影响大盘），单个板块还能在下表里再单独覆盖；两处都留空就用大盘的「手续费比例 / 门槛」。</div>
    <div id="sector-table">${sectorRowsHtml()}</div>
    <div class="filters" style="align-items:center;margin-top:8px">
      <input id="sec-symbol" placeholder="代码(如 GUIDE)" style="width:150px">
      <input id="sec-name" placeholder="板块名称" style="width:140px">
      <input id="sec-base" type="number" min="0.1" step="0.1" placeholder="基准价" style="width:120px">
      <input id="sec-factor" type="number" min="0.001" step="0.01" placeholder="敏感度 0.05" style="width:140px">
      <input id="sec-window" type="number" min="5" max="1440" placeholder="窗口(分钟)" style="width:130px">
      <input id="sec-pct" type="number" min="0" max="100" step="0.1" placeholder="单次上限%" style="width:130px">
      <input id="sec-rq" type="number" min="0" max="1000000" step="1" placeholder="每轮额度(0=继承)" style="width:160px">
      <input id="sec-fee" type="number" min="1" max="100" step="1" placeholder="手续费%(空=继承)" style="width:170px">
      <input id="sec-fee-th" type="number" min="0" step="1" placeholder="手续费门槛(空=继承)" style="width:190px">
      <input id="sec-cap" type="number" min="0" max="1000000" step="1" placeholder="敞口上限(0=继承)" style="width:170px">
      <label class="check-opt"><input type="checkbox" id="sec-enabled" checked> 启用</label>
      <button class="btn" onclick="saveSectorForm()">保存板块</button>
      <button class="btn btn-ghost" onclick="resetSectorForm()">清空</button>
    </div>
    <div class="form-hint">代码须为 2-12 位大写字母/数字/下划线，热度机器人推送时用它对应板块；基准价为该股起始价。涨跌 = 现价 × 敏感度 ×（信息量相对近 10 桶均值的偏离比例），再按单次上限截断：敏感度 0.05 表示偏离 100% 时涨跌 5%（正好等于上限），0.01 更温和。</div>

    <div class="tab-head" style="margin-top:22px"><h3 style="font-size:15px">股票商店</h3><button class="btn btn-ghost btn-sm" onclick="loadStockShop()">刷新</button></div>
    <div id="stock-shop-box">${stockShopHtml()}</div>

    <div class="tab-head" style="margin-top:22px"><h3 style="font-size:15px">推送明细</h3>
      <div style="display:flex;gap:8px;align-items:center">
        <select id="push-log-limit" onchange="loadStockPushLog()" style="width:130px">
          <option value="10">最近 10 条</option>
          <option value="20" selected>最近 20 条</option>
          <option value="50">最近 50 条</option>
        </select>
        <button class="btn btn-ghost btn-sm" onclick="loadStockPushLog()">刷新</button>
      </div>
    </div>
    <div id="push-log-table">${stockPushRowsHtml()}</div>
    <div class="form-hint">热度机器人每次推送都在此留痕：收到了哪些板块、哪些被跳过（后台没有该板块 / 已停用 / 同一时间桶已计过），以及算出的涨跌。<br>
      帖子归到哪个板块完全由机器人的 <span class="mono">sectors.match</span> 决定，这里只显示结果——归类写错时只能靠这张表反查。</div>`;
}
function setNewsLimit(v) {
  const n = Number(v);
  state.newsLimit = n === 1 || n === 10 ? n : 5;
  const sel = $('#news-limit');
  if (!sel) return;
  const wrap = sel.closest('.filters');
  const table = wrap && wrap.nextElementSibling;
  const tbody = table && table.querySelector('tbody');
  if (tbody) tbody.innerHTML = stockNewsRows();
}
function stockNewsRows() {
  const all = (state.stock && state.stock.news) || [];
  const limit = state.newsLimit || 5;
  const list = all.slice(0, limit);
  if (!list.length) return '<tr><td colspan="4" class="empty">暂无新闻</td></tr>';
  return list.map((n) => {
    const kind = n.kind === 'FEE' ? '手续费' : n.kind === 'NEWS' ? '预报' : '走势';
    let change = '-';
    if (n.kind === 'FEE') change = `${n.fee_before ?? '-'}% → ${n.fee_after ?? '-'}%`;
    else if (n.delta != null) change = (Number(n.delta) >= 0 ? '+' : '') + stockFmt(n.delta);
    return `<tr>
      <td class="mono">${esc(stockTimeLabel(n.created_at))}</td>
      <td>${kind}</td>
      <td class="mono">${esc(change)}</td>
      <td>${esc(n.content || '')}</td>
    </tr>`;
  }).join('');
}
/** FS 大盘走势图（与大盘同样的绘制，只是数据源不同） */
function fsChartSvg() {
  const fs = (state.stock && state.stock.fs) || {};
  const pts = fs.points && fs.points.length ? fs.points : null;
  if (!pts) return '<div class="empty" style="padding:24px 0;text-align:center">FS 大盘还没有走势数据</div>';
  return stockChartSvg(fs.base == null ? 30 : fs.base, pts);
}
function updateStockPreview() {
  const el = $('#stock-delta');
  const box = $('#stock-preview');
  if (!el || !box) return;
  const raw = el.value.trim();
  const st = state.stock || { base: 10, points: [] };
  const last = st.points && st.points.length ? Number(st.points[st.points.length - 1].value) : Number(st.base);
  if (!raw) { box.textContent = '在上一个点的基础上累加后同步到服务器；价值单位为资历，可有小数。'; return; }
  if (!/^[+-]?\d+(\.\d+)?$/.test(raw)) { box.textContent = '格式不正确，请输入形如 +2 或 -0.5 的数值。'; return; }
  const delta = parseFloat(raw);
  const next = Math.round((last + delta) * 10000) / 10000;
  const dir = delta > 0 ? '上涨' : delta < 0 ? '下跌' : '持平';
  box.textContent = `当前 ${stockFmt(last)} → 推进后 ${stockFmt(next)}（${dir}）` + (next < 0 ? '；推进后价值不能小于 0' : '');
}
async function renderStockTab(content) {
  if (!state.me || state.me.moderator.role !== 'owner') { content.innerHTML = '<div class="empty">仅所有者可使用股票系统</div>'; return; }
  content.innerHTML = '<div class="empty">加载中…</div>';
  try {
    const d = await api('/api/stock');
    state.taxDraft = null;
    mergeStockState(d);
    state.stockBroadcastChannel = d.broadcast_channel_id || '';
    content.innerHTML = stockTabHtml();
    renderTaxRows();
    loadStockPushLog();
    loadStockShop();
  } catch (e) {
    content.innerHTML = '<div class="empty">加载失败：' + esc(e.message) + '</div>';
  }

  setTimeout(() => { try { bindStockSortDrags(); } catch (e) { /* ignore */ } }, 0);
}
