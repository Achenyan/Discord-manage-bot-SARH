/* 综合管理前端 · 股票累计税 / FS农场农税共用的日-周税档编辑器。 */
(function (global) {
  'use strict';
  function escHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function tiersToText(list) {
    const tiers = (list || []).map((t) => ({ upto: Number(t.upto), rate: Number(t.rate) })).filter((t) => Number.isInteger(t.upto) && t.upto > 0 && Number.isInteger(t.rate));
    if (!tiers.length) return '未启用';
    const sorted = tiers.sort((a, b) => a.upto - b.upto);
    const parts = [`累计不超过 ${sorted[0].upto} 的部分 0%`];
    sorted.forEach((t, i) => {
      if (i + 1 < sorted.length) parts.push(`超过 ${t.upto} 至 ${sorted[i + 1].upto} 的部分 ${t.rate}%`);
      else parts.push(`超过 ${t.upto} 的部分 ${t.rate}%`);
    });
    return parts.join('；');
  }
  function rowsHtml(draft, kind, prefix, removeFn) {
    const rows = draft[kind] || [];
    if (!rows.length) return '<div class="form-hint">当前没有档位（该项不征税）</div>';
    return rows.map((r, i) => `<div class="tax-row" style="display:flex;gap:6px;align-items:center;margin-bottom:4px">
        <span class="mono" style="width:22px;color:var(--text-dim)">${i + 1}</span>
        <input class="tax-upto" type="number" min="1" max="1000000000" step="1" placeholder="起征累计(资历)" value="${escHtml(String(r.upto ?? ''))}" style="width:180px">
        <input class="tax-rate" type="number" min="0" max="100" step="1" placeholder="税率%" value="${escHtml(String(r.rate ?? ''))}" style="width:100px">
        <button class="btn btn-ghost btn-sm" onclick="${removeFn}('${kind}',${i})">删除</button>
      </div>`).join('');
  }
  function readDom(draft, prefix) {
    ['day', 'week'].forEach((k) => {
      const box = document.getElementById(prefix + '-' + k + '-rows');
      if (!box) return;
      draft[k] = Array.from(box.querySelectorAll('.tax-row')).map((r) => {
        const u = r.querySelector('.tax-upto');
        const t = r.querySelector('.tax-rate');
        return { upto: u ? u.value : '', rate: t ? t.value : '' };
      });
    });
  }
  function summaryText(draft) {
    return `当前：日 ${tiersToText(draft.day)}；周 ${tiersToText(draft.week)}`;
  }
  function renderAll(draft, prefix, removeFn) {
    ['day', 'week'].forEach((k) => {
      const box = document.getElementById(prefix + '-' + k + '-rows');
      if (box) box.innerHTML = rowsHtml(draft, k, prefix, removeFn);
    });
    const sum = document.getElementById(prefix + '-summary');
    if (sum) sum.textContent = summaryText(draft);
  }
  function addTier(draft, kind, prefix, removeFn) {
    readDom(draft, prefix);
    draft[kind].push({ upto: '', rate: '' });
    renderAll(draft, prefix, removeFn);
  }
  function removeTier(draft, kind, index, prefix, removeFn) {
    readDom(draft, prefix);
    draft[kind].splice(index, 1);
    renderAll(draft, prefix, removeFn);
  }
  function pickList(list, label) {
    const out = [];
    for (const t of list || []) {
      const uptoRaw = String(t.upto ?? '').trim();
      const rateRaw = String(t.rate ?? '').trim();
      if (uptoRaw === '' && rateRaw === '') continue;
      if (!/^[1-9]\d*$/.test(uptoRaw)) return { err: `${label}的起征累计值须为正整数（累计超过该值后，超出部分按此档税率）` };
      if (!/^\d+$/.test(rateRaw)) return { err: `${label}的税率须为 0-100 的整数` };
      const upto = Number(uptoRaw);
      const rate = Number(rateRaw);
      if (upto > 1000000000) return { err: `${label}的累计起征值不能超过 1000000000` };
      if (rate > 100) return { err: `${label}的税率不能超过 100%` };
      out.push({ upto, rate });
    }
    if (new Set(out.map((x) => x.upto)).size !== out.length) return { err: `${label}的累计起征值不能重复` };
    return { list: out };
  }
  function buildPayload(draft) {
    const day = pickList(draft.day, '日额度');
    if (day.err) return { err: day.err };
    const week = pickList(draft.week, '周额度');
    if (week.err) return { err: week.err };
    return { day: day.list, week: week.list };
  }
  global.TaxTierEditor = { tiersToText, rowsHtml, readDom, summaryText, renderAll, addTier, removeTier, pickList, buildPayload };
})(window);
