/* 游客端股票页：新闻滚动条（仅最近三条）+ 走势图（大盘 / 板块股）+ 当前价格/手续费（无框架） */
(function () {
  'use strict';

  var UP = '#e5534b';
  var DOWN = '#3fb950';
  var FLAT = '#9a9a9a';
  var BG = '#0f0f0f';
  var GRID = '#2b2b2b';
  var AXIS = '#5a5a5a';
  var TEXT = '#c9c9c9';
  var TEXT_DIM = '#8f8f8f';
  /* 迷你走势图画在卡片上，颜色走 CSS 变量，深色模式自动换值 */
  var UP_SOFT = 'var(--up)';
  var DOWN_SOFT = 'var(--down)';
  var FLAT_SOFT = 'var(--flat)';

  var NEWS_LIMIT = 3;

  var state = { data: null, selected: null };

  function $(id) { return document.getElementById(id); }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmt(v) {
    var n = Number(v);
    if (!isFinite(n)) return '-';
    return String(Math.round(n * 10000) / 10000);
  }

  function timeLabel(s) {
    if (!s) return '基准';
    var d = new Date(String(s).replace(' ', 'T') + 'Z');
    if (isNaN(d.getTime())) return String(s);
    try {
      var parts = new Intl.DateTimeFormat('zh-CN', {
        timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hour12: false
      }).formatToParts(d);
      var get = function (t) {
        var hit = parts.filter(function (p) { return p.type === t; })[0];
        return hit ? hit.value : '';
      };
      return get('month') + '-' + get('day') + ' ' + get('hour') + ':' + get('minute');
    } catch (e) {
      return String(s);
    }
  }

  function niceTicks(min, max, count) {
    var span = max - min;
    if (!(span > 0)) return [min];
    var raw = span / (count || 5);
    var mag = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10));
    var norm = raw / mag;
    var step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
    var out = [];
    for (var v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) {
      out.push(Math.round(v * 10000) / 10000);
    }
    return out;
  }

  function chartSvg(base, points) {
    var pts = points && points.length ? points : [{ seq: 0, value: base, delta: 0, created_at: null }];
    var W = 900, H = 320, padL = 64, padR = 24, padT = 26, padB = 46;
    var values = pts.map(function (p) { return Number(p.value); });
    var min = Math.min.apply(null, [base].concat(values));
    var max = Math.max.apply(null, [base].concat(values));
    if (max - min < 1e-6) { min -= 1; max += 1; }
    var span = max - min;
    min -= span * 0.1;
    max += span * 0.1;
    var plotW = W - padL - padR;
    var plotH = H - padT - padB;
    function yOf(v) { return padT + plotH - ((v - min) / (max - min)) * plotH; }
    function xOf(i) { return pts.length === 1 ? padL + plotW / 2 : padL + (i / (pts.length - 1)) * plotW; }
    var parts = [];
    parts.push('<rect x="0" y="0" width="' + W + '" height="' + H + '" fill="' + BG + '"></rect>');
    niceTicks(min, max, 5).forEach(function (t) {
      var y = yOf(t);
      parts.push('<line x1="' + padL + '" y1="' + y.toFixed(2) + '" x2="' + (W - padR) + '" y2="' + y.toFixed(2) + '" stroke="' + GRID + '" stroke-width="1"></line>');
      parts.push('<text x="' + (padL - 8) + '" y="' + (y + 4).toFixed(2) + '" text-anchor="end" font-size="11" fill="' + TEXT_DIM + '">' + fmt(t) + '</text>');
    });
    var baseY = yOf(base);
    parts.push('<line x1="' + padL + '" y1="' + baseY.toFixed(2) + '" x2="' + (W - padR) + '" y2="' + baseY.toFixed(2) + '" stroke="#b3a96b" stroke-width="1" stroke-dasharray="6 4"></line>');
    parts.push('<text x="' + (W - padR - 4) + '" y="' + (baseY - 6).toFixed(2) + '" text-anchor="end" font-size="11" fill="#b3a96b">地平线 ' + fmt(base) + '</text>');
    parts.push('<line x1="' + padL + '" y1="' + padT + '" x2="' + padL + '" y2="' + (H - padB) + '" stroke="' + AXIS + '" stroke-width="1.5"></line>');
    parts.push('<line x1="' + padL + '" y1="' + (H - padB) + '" x2="' + (W - padR) + '" y2="' + (H - padB) + '" stroke="' + AXIS + '" stroke-width="1.5"></line>');
    parts.push('<text x="' + (padL - 8) + '" y="' + (padT - 10) + '" text-anchor="end" font-size="11" fill="' + TEXT + '">点数</text>');
    parts.push('<text x="' + (W - padR) + '" y="' + (H - 8) + '" text-anchor="end" font-size="11" fill="' + TEXT + '">时间</text>');
    for (var i = 1; i < pts.length; i++) {
      var prev = pts[i - 1], cur = pts[i];
      var diff = Number(cur.value) - Number(prev.value);
      var color = diff > 0 ? UP : diff < 0 ? DOWN : FLAT;
      parts.push('<line x1="' + xOf(i - 1).toFixed(2) + '" y1="' + yOf(Number(prev.value)).toFixed(2) + '" x2="' + xOf(i).toFixed(2) + '" y2="' + yOf(Number(cur.value)).toFixed(2) + '" stroke="' + color + '" stroke-width="2.5" stroke-linecap="round"><title>' + fmt(prev.value) + ' → ' + fmt(cur.value) + '</title></line>');
    }
    pts.forEach(function (p, idx) {
      var v = Number(p.value);
      var d = idx === 0 ? 0 : v - Number(pts[idx - 1].value);
      var c = idx === 0 ? FLAT : d > 0 ? UP : d < 0 ? DOWN : FLAT;
      parts.push('<circle cx="' + xOf(idx).toFixed(2) + '" cy="' + yOf(v).toFixed(2) + '" r="3.5" fill="' + c + '" stroke="' + BG + '" stroke-width="1"><title>' + esc(timeLabel(p.created_at)) + '：' + fmt(v) + '</title></circle>');
    });
    var maxLabels = Math.max(2, Math.floor(plotW / 96));
    var step = Math.max(1, Math.ceil(pts.length / maxLabels));
    pts.forEach(function (p, idx) {
      if (idx % step !== 0 && idx !== pts.length - 1) return;
      var x = xOf(idx);
      parts.push('<line x1="' + x.toFixed(2) + '" y1="' + (H - padB) + '" x2="' + x.toFixed(2) + '" y2="' + (H - padB + 5) + '" stroke="' + AXIS + '" stroke-width="1"></line>');
      parts.push('<text x="' + x.toFixed(2) + '" y="' + (H - padB + 20) + '" text-anchor="middle" font-size="11" fill="' + TEXT_DIM + '">' + esc(timeLabel(p.created_at)) + '</text>');
    });
    var last = pts.length - 1;
    parts.push('<text x="' + xOf(last).toFixed(2) + '" y="' + (yOf(Number(pts[last].value)) - 10).toFixed(2) + '" text-anchor="middle" font-size="12" font-weight="600" fill="' + TEXT + '">' + fmt(pts[last].value) + '</text>');
    return '<svg class="stock-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="股票走势图">' + parts.join('') + '</svg>';
  }

  /* 迷你走势图（板块卡片内，画在浅色卡片上，无坐标轴） */
  function sparkSvg(points) {
    var pts = (points || []).filter(function (p) { return isFinite(Number(p.value)); });
    if (pts.length < 2) return '<span class="gp-spark-none">暂无走势</span>';
    var W = 140, H = 36, pad = 3;
    var vals = pts.map(function (p) { return Number(p.value); });
    var min = Math.min.apply(null, vals);
    var max = Math.max.apply(null, vals);
    if (max - min < 1e-6) { min -= 0.5; max += 0.5; }
    function x(i) { return pad + (i / (pts.length - 1)) * (W - pad * 2); }
    function y(v) { return H - pad - ((v - min) / (max - min)) * (H - pad * 2); }
    var parts = [];
    for (var i = 1; i < pts.length; i++) {
      var d = vals[i] - vals[i - 1];
      var color = d > 0 ? UP_SOFT : d < 0 ? DOWN_SOFT : FLAT_SOFT;
      parts.push('<line x1="' + x(i - 1).toFixed(2) + '" y1="' + y(vals[i - 1]).toFixed(2) + '" x2="' + x(i).toFixed(2) + '" y2="' + y(vals[i]).toFixed(2) + '" style="stroke:' + color + '" stroke-width="1.8" stroke-linecap="round"></line>');
    }
    var li = pts.length - 1;
    var lastColor = li > 0 ? (vals[li] > vals[li - 1] ? UP_SOFT : vals[li] < vals[li - 1] ? DOWN_SOFT : FLAT_SOFT) : FLAT_SOFT;
    parts.push('<circle cx="' + x(li).toFixed(2) + '" cy="' + y(vals[li]).toFixed(2) + '" r="2.4" style="fill:' + lastColor + '"></circle>');
    return '<svg class="gp-spark" viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" role="img" aria-label="板块走势缩略图">' + parts.join('') + '</svg>';
  }

  function newsItemHtml(n) {
    var kind = n.kind === 'FEE' ? '手续费' : '走势';
    var change = '';
    if (n.kind === 'FEE') {
      change = '<span class="gp-fee">' + esc(n.fee_before == null ? '-' : n.fee_before) + '% → ' + esc(n.fee_after == null ? '-' : n.fee_after) + '%</span>';
    } else if (n.delta != null) {
      var d = Number(n.delta);
      change = '<span class="' + (d > 0 ? 'gp-up' : d < 0 ? 'gp-down' : '') + '">' + (d >= 0 ? '+' : '') + fmt(d) + '</span>';
    }
    return '<span class="gp-ticker-item"><span class="gp-kind">' + esc(timeLabel(n.created_at)) + ' · ' + kind + '</span>' + change + '　' + esc(n.content || '') + '</span>';
  }

  function renderTicker(news) {
    var track = $('gp-ticker-track');
    if (!track) return;
    /* 只轮播最近三条 */
    var list = (news || []).slice(0, NEWS_LIMIT);
    if (!list.length) {
      track.className = 'gp-ticker-track';
      track.style.animation = 'none';
      track.innerHTML = '<span class="gp-ticker-empty">暂无新闻</span>';
      return;
    }
    var html = list.map(newsItemHtml).join('');
    track.className = 'gp-ticker-track';
    track.style.animation = '';
    track.innerHTML = html + html; // 复制一份用于无缝滚动
    /* 三条内容若不足一屏，就不滚动（否则会看到大片空白） */
    var box = $('gp-ticker');
    requestAnimationFrame(function () {
      var half = track.scrollWidth / 2;
      if (box && half <= box.clientWidth) {
        track.style.animation = 'none';
        track.innerHTML = html;
      }
    });
  }

  function findSector(symbol) {
    var list = (state.data && state.data.sectors) || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].symbol === symbol) return list[i];
    }
    return null;
  }

  function selectedData() {
    if (!state.selected) return null;
    return findSector(state.selected);
  }

  /* 主图标题：大盘也用「名称 + 小字代码」的样式，与板块股一致 */
  var MAIN_NAME = '资历证券';
  var MAIN_CODE = 'ZILIZHENGQUAN';

  function chartHeadHtml() {
    var s = selectedData();
    var name = s ? s.name : MAIN_NAME;
    var code = s ? s.symbol : MAIN_CODE;
    var back = s ? '<button type="button" class="gp-back" onclick="gpSelect(null)">返回大盘</button>' : '';
    return '<div class="gp-chart-head-inner"><span class="gp-chart-title">' + esc(name)
      + ' <span class="gp-sector-code">' + esc(code) + '</span></span>' + back + '</div>';
  }

  function renderChart() {
    var box = $('gp-chart');
    var head = $('gp-chart-head');
    if (!box || !state.data) return;
    var s = selectedData();
    if (state.selected && !s) {
      /* 选中的板块被删掉了，回退到大盘 */
      state.selected = null;
    }
    if (head) head.innerHTML = chartHeadHtml();
    if (s) {
      box.innerHTML = chartSvg(Number(s.base_price == null ? state.data.base : s.base_price), s.points || []);
    } else {
      box.innerHTML = chartSvg(Number(state.data.base == null ? 10 : state.data.base), state.data.points || []);
    }
  }

  function renderPrice() {
    var s = selectedData();
    var last = s
      ? { value: s.price }
      : (function () {
        var pts = (state.data && state.data.points) || [];
        return pts.length ? pts[pts.length - 1] : { value: state.data ? state.data.base : null };
      })();
    var price = $('gp-price');
    var label = $('gp-price-label');
    if (label) label.textContent = s ? '当前价格（' + s.name + '）' : '当前价格';
    if (price) price.textContent = fmt(last.value) + ' 资历';
    var hint = $('gp-hint');
    if (hint && state.data) {
      var base = s ? Number(s.base_price == null ? state.data.base : s.base_price) : Number(state.data.base == null ? 10 : state.data.base);
      var lastPt = s ? ((s.points && s.points.length) ? s.points[s.points.length - 1] : null) : (function () {
        var pts = state.data.points || [];
        return pts.length ? pts[pts.length - 1] : null;
      })();
      var seq = lastPt ? lastPt.seq : 0;
      var upd = lastPt && lastPt.created_at ? newsTimeText(lastPt.created_at) : '—';
      hint.textContent = (s ? s.name + ' · ' : '资历证券 · ')
        + '地平线（基准）= ' + fmt(base) + ' 资历 · 当前为第 ' + seq + ' 个点 · 数据更新 ' + upd;
    }
  }

  /* 板块股卡片：不显示 FS大盘（它固定在上方单独展示） */
  function renderSectors() {
    var box = $('gp-sectors');
    if (!box) return;
    var all = (state.data && state.data.sectors) || [];
    var list = [];
    for (var i = 0; i < all.length; i++) {
      if (all[i].symbol !== 'FS') list.push(all[i]);
    }
    if (!list.length) {
      box.innerHTML = '<div class="gp-loading">暂无板块股</div>';
      return;
    }
    box.innerHTML = list.map(function (s) {
      var d = Number(s.delta || 0);
      var cls = d > 0 ? 'gp-up' : d < 0 ? 'gp-down' : '';
      var sign = d > 0 ? '+' : '';
      var active = state.selected === s.symbol ? ' active' : '';
      var tip = active ? '再次点击返回大盘走势' : '查看 ' + esc(s.name) + ' 走势图';
      return '<button type="button" class="gp-sector' + active + '" onclick="gpSelect(\'' + esc(s.symbol) + '\')" aria-pressed="' + (active ? 'true' : 'false') + '" title="' + tip + '">'
        + '<div class="gp-sector-name">' + esc(s.name) + ' <span class="gp-sector-code">' + esc(s.symbol) + '</span></div>'
        + '<div class="gp-sector-price">' + fmt(s.price) + ' <span class="' + cls + '">' + sign + fmt(d) + '</span></div>'
        + '<div class="gp-sector-spark">' + sparkSvg(s.points) + '</div>'
        + '</button>';
    }).join('');
  }

  /* FS 大盘：固定展示在大盘下方，不参与板块切换 */
  function renderFsChart() {
    var box = $('gp-fs-chart');
    var head = $('gp-fs-head');
    if (!box) return;
    var fs = state.data && state.data.fs;
    if (!fs) {
      box.innerHTML = '<div class="gp-loading">FS 大盘数据加载中…</div>';
      if (head) head.innerHTML = '';
      return;
    }
    if (head) {
      head.innerHTML = '<div class="gp-chart-head-inner"><span class="gp-chart-title">' + esc(fs.name || 'FS大盘')
        + ' <span class="gp-sector-code">' + esc(fs.symbol || 'FS') + '</span></span></div>';
    }
    box.innerHTML = chartSvg(Number(fs.base_price == null ? 30 : fs.base_price), fs.points || []);
  }

  function renderFsStats() {
    var fs = state.data && state.data.fs;
    var price = $('gp-fs-price');
    var fee = $('gp-fs-fee');
    if (price) price.textContent = fs ? fmt(fs.price) + ' 资历' : '-';
    if (fee) fee.textContent = fs ? fmt(fs.fee_percent == null ? 5 : fs.fee_percent) + '%' : '-';
  }

  function render(data) {
    state.data = data;
    /* 后端降级（例如数据库读取额度用尽）：给一句人话，而不是空白图表 */
    if (data && data.ok === false) {
      var notice = '<div class="gp-loading">' + esc(data.message || '行情暂时不可用，请稍后再试') + '</div>';
      var c1 = $('gp-chart'); if (c1) c1.innerHTML = notice;
      var c2 = $('gp-fs-chart'); if (c2) c2.innerHTML = notice;
      var sec = $('gp-sectors'); if (sec) sec.innerHTML = notice;
      var price = $('gp-price'); if (price) price.textContent = '-';
      var fee = $('gp-fee'); if (fee) fee.textContent = '-';
      var fsp = $('gp-fs-price'); if (fsp) fsp.textContent = '-';
      var fsf = $('gp-fs-fee'); if (fsf) fsf.textContent = '-';
      renderTicker([]);
      return;
    }
    renderChart();
    renderFsChart();
    renderPrice();
    renderFsStats();
    renderSectors();
    var fee = $('gp-fee');
    if (fee) fee.textContent = fmt(data.fee_percent == null ? 5 : data.fee_percent) + '%';
    renderTicker(data.news || []);
    syncFsVisibility();
  }

  /* FS 大盘只在「查看大盘」时显示；选中某个板块股时整块隐藏 */
  function syncFsVisibility() {
    var col = $('gp-fs-col');
    if (!col) return;
    col.style.display = state.selected ? 'none' : '';
  }

  /* 点击板块卡片切换主图；再次点击已选中的板块回到大盘。FS 大盘固定在下方，不受影响 */
  window.gpSelect = function (symbol) {
    var next = symbol || null;
    var backToMain = !!next && state.selected === next;
    if (backToMain) next = null;
    state.selected = next;
    if (!state.data) return;
    renderChart();
    renderPrice();
    renderSectors();
    renderFsChart();
    renderFsStats();
    syncFsVisibility();
    if (next) {
      var head = $('gp-chart-head');
      if (head) head.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };


  /* 服务器生命值：长方形白底 + 空心圈 + 右边百分比（所有人可见） */
  function ensureUsageWidget() {
    var el = document.getElementById('usage-widget');
    if (!el) {
      el = document.createElement('div');
      el.id = 'usage-widget';
      el.className = 'usage-widget';
      document.body.appendChild(el);
    }
    return el;
  }
  function renderUsageWidget(health) {
    var el = ensureUsageWidget();
    var pct = (health == null ? 1 : Number(health)) * 100;
    el.innerHTML = '<span class="usage-ring-box">'
      + '<svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">'
      + '<circle cx="11" cy="11" r="9.5" fill="none" stroke="#000000" stroke-width="2.4"></circle>'
      + '</svg></span>'
      + '<span class="usage-widget-pct">' + pct.toFixed(2) + '%</span>';
    el.title = '服务器生命值：' + pct.toFixed(2) + '%/100%';
  }
  function loadUsage() {
    fetch('/api/public/usage', { headers: { 'Content-Type': 'application/json' } })
      .then(function (r) { return r.json(); })
      .then(function (d) { renderUsageWidget(d && d.health != null ? d.health : 1); })
      .catch(function () { renderUsageWidget(1); });
  }
  /* ---------- 历史新闻浮层（点击滚动条打开，10 条一页） ---------- */
  var newsState = { page: 0, totalPages: 1, loading: false };
  function newsKindText(k) { return k === "FEE" ? "手续费" : k === "NEWS" ? "预报" : "走势"; }
  function newsTimeText(iso) {
    var raw = String(iso || "").trim();
    if (!raw) return "";
    var d = new Date(raw.indexOf("T") >= 0 ? raw : raw.replace(" ", "T") + "Z");
    if (isNaN(d.getTime())) return raw;
    var bj = new Date(d.getTime() + 8 * 3600000);
    var pad = function (n) { return String(n).padStart(2, "0"); };
    return pad(bj.getUTCMonth() + 1) + "-" + pad(bj.getUTCDate()) + " " + pad(bj.getUTCHours()) + ":" + pad(bj.getUTCMinutes());
  }
  function renderNewsPage(data) {
    var body = $("gp-news-body");
    var pageEl = $("gp-news-page");
    var prev = $("gp-news-prev");
    var next = $("gp-news-next");
    if (!body) return;
    var items = data.items || [];
    if (!items.length) {
      body.innerHTML = '<div class="gp-loading">暂无新闻记录</div>';
    } else {
      body.innerHTML = items.map(function (n, idx) {
        var no = data.page * 10 + idx + 1;
        var extra = n.kind === "FEE"
          ? "（" + (n.fee_before == null ? "-" : n.fee_before) + "% → " + (n.fee_after == null ? "-" : n.fee_after) + "%）"
          : (n.delta == null ? "" : "（" + (Number(n.delta) >= 0 ? "+" : "") + fmt(Number(n.delta)) + "）");
        return '<div class="gp-news-item">'
          + '<div class="gp-news-meta">' + no + ". " + esc(newsTimeText(n.created_at)) + " · " + esc(newsKindText(n.kind)) + esc(extra) + "</div>"
          + '<div class="gp-news-text">' + esc(String(n.content || "（无内容）")) + "</div>"
          + "</div>";
      }).join("");
    }
    if (pageEl) pageEl.textContent = "第 " + (data.page + 1) + "/" + data.total_pages + " 页";
    if (prev) prev.disabled = data.page <= 0;
    if (next) next.disabled = data.page >= data.total_pages - 1;
    newsState.page = data.page;
    newsState.totalPages = data.total_pages;
  }
  function loadNewsPage(page) {
    var body = $("gp-news-body");
    if (body) body.innerHTML = '<div class="gp-loading">加载中…</div>';
    newsState.loading = true;
    fetch("/api/public/news?page=" + page, { headers: { "Content-Type": "application/json" } })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        newsState.loading = false;
        if (!d || d.ok === false) {
          if (body) body.innerHTML = '<div class="gp-loading">新闻暂时不可用</div>';
          return;
        }
        renderNewsPage(d);
      })
      .catch(function () {
        newsState.loading = false;
        if (body) body.innerHTML = '<div class="gp-loading">加载失败</div>';
      });
  }
  function openNewsHistory() {
    var mask = $("gp-news-mask");
    if (!mask) return;
    mask.hidden = false;
    loadNewsPage(0);
  }
  function closeNewsHistory() {
    var mask = $("gp-news-mask");
    if (mask) mask.hidden = true;
  }
  function bindNewsHistory() {
    var ticker = $("gp-ticker");
    if (ticker) {
      ticker.addEventListener("click", openNewsHistory);
      ticker.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openNewsHistory(); } });
    }
    var mask = $("gp-news-mask");
    if (mask) mask.addEventListener("click", function (e) { if (e.target === mask) closeNewsHistory(); });
    var close = $("gp-news-close"); if (close) close.addEventListener("click", closeNewsHistory);
    var prev = $("gp-news-prev"); if (prev) prev.addEventListener("click", function () { if (newsState.page > 0) loadNewsPage(newsState.page - 1); });
    var next = $("gp-news-next"); if (next) next.addEventListener("click", function () { if (newsState.page < newsState.totalPages - 1) loadNewsPage(newsState.page + 1); });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeNewsHistory(); });
  }

  function load() {
    fetch('/api/public/stock', { cache: 'no-store', headers: { 'Content-Type': 'application/json' } })
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
      .then(function (res) {
        // 后端降级（ok:false + degraded）也走 render，由 render 显示提示，不当成异常
        if (!res.data || (res.data.ok === false && !res.data.degraded)) {
          throw new Error((res.data && (res.data.error || res.data.message)) || '加载失败');
        }
        render(res.data);
      })
      .catch(function (e) {
        var chart = $('gp-chart');
        if (chart) chart.innerHTML = '<div class="gp-loading">加载失败：' + esc(e.message) + '</div>';
      });
  }

  bindNewsHistory();
  load();
  loadUsage();
  setInterval(load, 90000);
  setInterval(loadUsage, 300000);
})();
