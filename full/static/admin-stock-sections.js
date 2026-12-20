/* 综合管理前端 · 股票商店/FS大盘/板块/推送与参数保存（自 admin-stock.js 拆出）。 */
// ---------- 股票商店（用股票份额兑换） ----------
function stockShopItems() {
  return state.stockShopItems || [];
}
function stockOptionsHtml(current) {
  const list = [{ symbol: "MAIN", label: "资历证券" }];
  const sectors = (state.stock && state.stock.sectors) || [];
  for (const s of sectors) {
    if (!s.enabled) continue;
    const label = s.symbol === "FS" ? "FS股" : s.name.endsWith("股") ? s.name : s.name + "股";
    list.push({ symbol: s.symbol, label });
  }
  return list.map((o) => `<option value="${esc(o.symbol)}"${o.symbol === current ? " selected" : ""}>${esc(o.label)}（${esc(o.symbol)}）</option>`).join("");
}
function stkCostRowHtml(cost) {
  const c = cost || { symbol: "MAIN", quantity: 1 };
  return `<div class="stk-cost-row" style="display:flex;gap:8px;align-items:center;margin-bottom:6px"><select class="stk-cost-sym" style="width:220px">${stockOptionsHtml(c.symbol)}</select><input class="stk-cost-qty" type="number" min="1" step="1" value="${Number(c.quantity) || 1}" style="width:120px" placeholder="股数"><button class="btn btn-ghost btn-sm" onclick="removeStkCostRow(this)">删</button></div>`;
}
function stkCostRowsHtml(costs) {
  const list = costs && costs.length ? costs : [{ symbol: "MAIN", quantity: 1 }];
  return list.map((c) => stkCostRowHtml(c)).join("");
}
function addStkCostRow() {
  const box = document.getElementById("stk-cost-rows");
  if (!box) return;
  box.insertAdjacentHTML("beforeend", stkCostRowHtml({ symbol: "MAIN", quantity: 1 }));
}
function removeStkCostRow(btn) {
  const box = document.getElementById("stk-cost-rows");
  if (!box) return;
  if (box.querySelectorAll(".stk-cost-row").length <= 1) { toast("至少保留一种消耗股", "err"); return; }
  const row = btn.closest(".stk-cost-row");
  if (row) row.remove();
}
function stockShopHtml() {
  const items = stockShopItems();
  const rows = items.length
    ? items.map((i) => {
        const costs = (i.costs || []).map((c) => `${esc(c.symbol)}×${c.quantity}`).join(" + ");
        const kind = i.item_type === "JISHI" ? `换 ${stockFmt(i.jishi_amount)} 斤鸡屎` : i.item_type === "VIP" ? `VIP 卡：` + [i.vip_fee_cut > 0 ? `手续费-${stockFmt(i.vip_fee_cut)}百分点` : "", i.vip_tax_cut > 0 ? `税-${stockFmt(i.vip_tax_cut)}百分点` : "", i.vip_short_cap_add > 0 ? `做空上限+${stockFmt(i.vip_short_cap_add)}` : ""].filter(Boolean).join("、") + `（${i.vip_duration_hours > 0 ? stockFmt(i.vip_duration_hours) + "小时" : "不限时"}${i.vip_max_uses > 0 ? "·" + i.vip_max_uses + "次" : ""}）` : `身份组 ${esc(i.role_id || "—")}`;
        return `<tr class="sort-row" data-row-id="${i.id}">
          <td class="drag-cell"><span class="shop-drag-handle" draggable="true" title="拖动排序" aria-label="拖动排序"></span></td>
          <td>${esc(i.name)}</td>
          <td>${kind}</td>
          <td class="mono">${costs || "—"}</td>
          <td>${i.per_user_limit == null ? "不限" : i.per_user_limit + (i.limit_reset_hours > 0 ? `（${i.limit_reset_hours}h刷新）` : "（终身）")}</td>
          <td>${i.stock == null ? "不限" : i.stock}</td>
          <td>${i.enabled ? "已上架" : "已下架"}</td>
          <td><div class="row-actions">
            <button class="btn btn-ghost btn-sm" onclick="editStockShopItem(${i.id})">编辑</button>
            <button class="btn btn-danger btn-sm" onclick="delStockShopItem(${i.id})">删除</button>
          </div></td>
        </tr>`;
      }).join("")
    : `<tr><td colspan="8" class="empty">暂无商品</td></tr>`;
  return `
    <div class="table-wrap"><table>
      <thead><tr><th style="width:36px"></th><th>名称</th><th>类型</th><th>消耗股</th><th>限购</th><th>库存</th><th>状态</th><th style="text-align:right">操作</th></tr></thead>
      <tbody id="stk-shop-body">${rows}</tbody>
    </table></div>
    <div class="form-hint" style="margin-top:10px">新增商品：填好下方字段后点「保存商品」；修改已有商品：先点表格里的「编辑」载入。面额默认一种消耗股，点「加一种股」可以再叠加（多种同时收）。</div>
    <div class="filters" style="align-items:center;margin-top:8px">
      <input id="stk-name" placeholder="商品名称" style="width:170px">
      <select id="stk-type" onchange="onStkTypeChange()" style="width:150px">
        <option value="ROLE">奖励身份组</option>
        <option value="JISHI">鸡屎</option>
        <option value="VIP">VIP 卡</option>
      </select>
      <input id="stk-role" placeholder="奖励身份组 ID" style="width:200px">
      <input id="stk-duration" type="number" min="0" step="0.5" placeholder="时长(小时,空=永久)" style="width:180px">
      <input id="stk-jishi" type="number" min="0" step="0.5" placeholder="换取鸡屎(斤)" style="width:160px;display:none">
      <input id="stk-limit" type="number" min="0" placeholder="每人限购(空=不限)" style="width:170px">
      <input id="stk-limit-reset" type="number" min="0" placeholder="限购刷新(小时,空=终身)" style="width:210px">
      <input id="stk-stock" type="number" min="0" placeholder="库存(空=不限)" style="width:150px">
      <input id="stk-vip-fee" type="number" min="0" max="100" step="0.5" placeholder="手续费减免(百分点)" style="width:200px;display:none">
      <input id="stk-vip-tax" type="number" min="0" max="100" step="0.5" placeholder="积累税减免(百分点)" style="width:200px;display:none">
      <input id="stk-vip-cap" type="number" min="0" step="50" placeholder="做空上限增加(资历)" style="width:210px;display:none">
      <input id="stk-vip-hours" type="number" min="0" step="0.5" placeholder="有效期(小时,空=不限)" style="width:200px;display:none">
      <input id="stk-vip-uses" type="number" min="0" step="1" placeholder="可用次数(空=不限)" style="width:180px;display:none">
      <label class="check-opt"><input type="checkbox" id="stk-announce" checked> 兑换公告</label>
      <label class="check-opt"><input type="checkbox" id="stk-enabled" checked> 上架</label>
    </div>
    <div class="form-hint" style="margin-top:8px">消耗股：</div>
    <div id="stk-cost-rows">${stkCostRowsHtml([])}</div>
    <div class="filters" style="margin-top:6px">
      <button class="btn btn-ghost btn-sm" onclick="addStkCostRow()">加一种股</button>
      <button class="btn" onclick="saveStockShopItem()">保存商品</button>
      <button class="btn btn-ghost" onclick="resetStockShopForm()">清空</button>
    </div>
    <div class="form-hint">股票商店用「股」结算：扣的是对应股票的多头持仓，做空仓位不算。新加的板块股会自动出现在消耗股下拉框里；FS股即 FS 大盘。</div>
  `;
}
function onStkTypeChange() {
  const t = ($("#stk-type") || {}).value;
  const isJishi = t === "JISHI";
  const isVip = t === "VIP";
  const role = $("#stk-role"); const dur = $("#stk-duration"); const js = $("#stk-jishi");
  if (role) role.style.display = isJishi || isVip ? "none" : "";
  if (dur) dur.style.display = isJishi || isVip ? "none" : "";
  if (js) js.style.display = isJishi ? "" : "none";
  ["stk-vip-fee", "stk-vip-tax", "stk-vip-cap", "stk-vip-hours", "stk-vip-uses"].forEach((id) => { const el = document.getElementById(id); if (el) el.style.display = isVip ? "" : "none"; });
}
function resetStockShopForm() {
  state.stockShopEditId = null;
  ["stk-name", "stk-role", "stk-duration", "stk-jishi", "stk-limit", "stk-limit-reset", "stk-stock", "stk-vip-fee", "stk-vip-tax", "stk-vip-cap", "stk-vip-hours", "stk-vip-uses"].forEach((id) => { const el = document.getElementById(id); if (el) el.value = ""; });
  const rows = document.getElementById("stk-cost-rows");
  if (rows) rows.innerHTML = stkCostRowsHtml([]);
  const t = document.getElementById("stk-type"); if (t) t.value = "ROLE";
  const a = document.getElementById("stk-announce"); if (a) a.checked = true;
  const e = document.getElementById("stk-enabled"); if (e) e.checked = true;
  onStkTypeChange();
}
function editStockShopItem(id) {
  const it = stockShopItems().find((x) => x.id === id);
  if (!it) return;
  state.stockShopEditId = id;
  const set = (sid, v) => { const el = document.getElementById(sid); if (el) el.value = v; };
  set("stk-name", it.name);
  const t = document.getElementById("stk-type"); if (t) t.value = it.item_type === "JISHI" ? "JISHI" : it.item_type === "VIP" ? "VIP" : "ROLE";
  set("stk-role", it.role_id || "");
  set("stk-duration", it.duration_minutes == null ? "" : it.duration_minutes / 60);
  set("stk-jishi", it.jishi_amount > 0 ? it.jishi_amount : "");
  set("stk-limit", it.per_user_limit == null ? "" : it.per_user_limit);
  set("stk-limit-reset", it.limit_reset_hours > 0 ? it.limit_reset_hours : "");
  set("stk-stock", it.stock == null ? "" : it.stock);
  set("stk-vip-fee", it.vip_fee_cut > 0 ? it.vip_fee_cut : "");
  set("stk-vip-tax", it.vip_tax_cut > 0 ? it.vip_tax_cut : "");
  set("stk-vip-cap", it.vip_short_cap_add > 0 ? it.vip_short_cap_add : "");
  set("stk-vip-hours", it.vip_duration_hours > 0 ? it.vip_duration_hours : "");
  set("stk-vip-uses", it.vip_max_uses > 0 ? it.vip_max_uses : "");
  const rows = document.getElementById("stk-cost-rows");
  if (rows) rows.innerHTML = stkCostRowsHtml(it.costs || []);
  const a = document.getElementById("stk-announce"); if (a) a.checked = !!it.announce;
  const e = document.getElementById("stk-enabled"); if (e) e.checked = !!it.enabled;
  onStkTypeChange();
  toast("已载入商品，修改后点“保存商品”", "");
}
async function saveStockShopItem() {
  const name = ($("#stk-name").value || "").trim();
  const itemType = ($("#stk-type").value || "ROLE");
  const roleId = ($("#stk-role").value || "").trim();
  const durRaw = ($("#stk-duration").value || "").trim();
  const jishiAmount = Number(($("#stk-jishi").value || "0"));
  const limitRaw = ($("#stk-limit").value || "").trim();
  const resetRaw = ($("#stk-limit-reset").value || "").trim();
  const stockRaw = ($("#stk-stock").value || "").trim();
  const vipFee = parseFloat(($("#stk-vip-fee") || {}).value || "0") || 0;
  const vipTax = parseFloat(($("#stk-vip-tax") || {}).value || "0") || 0;
  const vipCap = parseFloat(($("#stk-vip-cap") || {}).value || "0") || 0;
  const vipHours = parseFloat(($("#stk-vip-hours") || {}).value || "0") || 0;
  const vipUses = parseInt(($("#stk-vip-uses") || {}).value || "0", 10) || 0;
  const costs = [...document.querySelectorAll("#stk-cost-rows .stk-cost-row")].map((row) => ({
    symbol: row.querySelector(".stk-cost-sym").value,
    quantity: parseInt(row.querySelector(".stk-cost-qty").value, 10),
  })).filter((c) => c.symbol && Number.isInteger(c.quantity) && c.quantity > 0);
  if (!name) { toast("请填写商品名称", "err"); return; }
  if (!costs.length) { toast("至少要配置一种消耗股（股数 ≥ 1）", "err"); return; }
  if (itemType === "ROLE" && !/^\d{5,25}$/.test(roleId)) { toast("请填写正确的身份组 ID", "err"); return; }
  if (itemType === "JISHI" && !(jishiAmount > 0)) { toast("请填写换取鸡屎的数量（斤）", "err"); return; }
  if (itemType === "VIP" && vipFee <= 0 && vipTax <= 0 && vipCap <= 0) { toast("VIP 卡至少填一种效果（手续费减免 / 积累税减免 / 做空上限增加）", "err"); return; }
  const body = {
    id: state.stockShopEditId || undefined,
    name,
    item_type: itemType,
    role_id: itemType === "ROLE" ? roleId : "",
    duration_minutes: itemType === "ROLE" && durRaw !== "" ? Math.round(parseFloat(durRaw) * 60) : null,
    jishi_amount: itemType === "JISHI" ? jishiAmount : 0,
    per_user_limit: limitRaw === "" ? null : parseInt(limitRaw, 10),
    limit_reset_hours: resetRaw === "" ? 0 : parseInt(resetRaw, 10),
    stock: stockRaw === "" ? null : parseInt(stockRaw, 10),
    announce: document.getElementById("stk-announce").checked ? 1 : 0,
    vip_fee_cut: itemType === "VIP" ? vipFee : 0,
    vip_tax_cut: itemType === "VIP" ? vipTax : 0,
    vip_short_cap_add: itemType === "VIP" ? vipCap : 0,
    vip_duration_hours: itemType === "VIP" ? vipHours : 0,
    vip_max_uses: itemType === "VIP" ? vipUses : 0,
    enabled: document.getElementById("stk-enabled").checked ? 1 : 0,
    costs,
  };
  try {
    const d = await api("/api/stock/shop", { method: "POST", body: JSON.stringify(body) });
    state.stockShopItems = d.items || [];
    toast("商品已保存", "ok");
    resetStockShopForm();
    const box = document.getElementById("stock-shop-box");
    if (box) box.innerHTML = stockShopHtml();
    setTimeout(() => { try { bindStockSortDrags(); } catch (e) { /* ignore */ } }, 0);
  } catch (e) { toast("保存失败：" + e.message, "err"); }
}
async function delStockShopItem(id) {
  if (!confirm("确定删除该商品？")) return;
  try {
    const d = await api("/api/stock/shop/" + id, { method: "DELETE" });
    state.stockShopItems = d.items || [];
    const box = document.getElementById("stock-shop-box");
    if (box) box.innerHTML = stockShopHtml();
    setTimeout(() => { try { bindStockSortDrags(); } catch (e) { /* ignore */ } }, 0);
    toast("已删除", "ok");
  } catch (e) { toast("删除失败：" + e.message, "err"); }
}
async function loadStockShop() {
  try {
    const d = await api("/api/stock/shop");
    state.stockShopItems = d.items || [];
    const box = document.getElementById("stock-shop-box");
    if (box) box.innerHTML = stockShopHtml();
    setTimeout(() => { try { bindStockSortDrags(); } catch (e) { /* ignore */ } }, 0);
  } catch (e) { toast("加载失败：" + e.message, "err"); }
}
