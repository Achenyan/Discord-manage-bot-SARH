/* 游客端股票页：新闻滚动条 + 走势图 + 当前价格/手续费（无框架） */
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
    if (!news || !news.length) {
      track.className = 'gp-ticker-track';
      track.style.animation = 'none';
      track.innerHTML = '<span class="gp-ticker-empty">暂无新闻</span>';
      return;
    }
    var html = news.map(newsItemHtml).join('');
    track.style.animation = '';
    track.innerHTML = html + html; // 复制一份用于无缝滚动
  }

  function render(data) {
    var base = Number(data.base == null ? 10 : data.base);
    var points = data.points || [];
    var chart = $('gp-chart');
    if (chart) chart.innerHTML = chartSvg(base, points);
    var last = points.length ? points[points.length - 1] : { value: base, seq: 0 };
    var price = $('gp-price');
    if (price) price.textContent = fmt(last.value) + ' 资历';
    var fee = $('gp-fee');
    if (fee) fee.textContent = fmt(data.fee_percent == null ? 5 : data.fee_percent) + '%';
    var hint = $('gp-hint');
    if (hint) {
      hint.textContent = '地平线（基准）= ' + fmt(base) + ' 资历 · 红色线段为上涨，绿色线段为下跌 · 当前为第 ' + last.seq + ' 个点';
    }
    renderTicker(data.news || []);
  }

  function load() {
    fetch('/api/public/stock', { headers: { 'Content-Type': 'application/json' } })
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
      .then(function (res) {
        if (!res.ok || !res.data || res.data.ok === false) throw new Error((res.data && res.data.error) || '加载失败');
        render(res.data);
      })
      .catch(function (e) {
        var chart = $('gp-chart');
        if (chart) chart.innerHTML = '<div class="gp-loading">加载失败：' + esc(e.message) + '</div>';
      });
  }

  load();
  setInterval(load, 30000);
})();
