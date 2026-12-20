/* Discord 综合管理系统 - 前端逻辑（无框架） */
'use strict';

// ---------- 全局状态 ----------
const state = {
  me: null,          // 当前管理员
  view: 'public',    // public | admin
  tab: 'records',    // 管理面板当前 tab
  publicPage: 1,
  publicTotal: 0,
  publicQ: '',
  publicType: '',
  publicTimer: null,
  recordsPage: 1,
  recordsTotal: 0,
  recordsFilter: { type: '', status: '', q: '' },
  usersPage: 1,
  usersTotal: 0,
  usersQ: '',
  profile: null,     // 当前查看的档案
  auditPage: 1,
  auditTotal: 0,
  // 分页累积与请求序号（防竞态/追加加载）
  publicItems: [],
  publicReq: 0,
  usersItems: [],
  usersReq: 0,
  recordsItems: [],
  recordsReq: 0,
  auditItems: [],
  auditReq: 0,
  modalReq: 0,
  profileReq: 0,
  busy: false,
  prizePool: 'ZILI', // 当前正在配置的奖池：ZILI=资历奖池，JISHI=鸡屎奖池
};

const TYPE_META = {
  KICK: { label: '踢出', cls: 'type-KICK' },
  WARN: { label: '警告', cls: 'type-WARN' },
  MUTE: { label: '禁言', cls: 'type-MUTE' },
  UNROLE: { label: '拔除身份组', cls: 'type-UNROLE' },
  CUSTOM: { label: '自定义', cls: 'type-CUSTOM' },
};
const UNIT_LABEL = { MINUTE: '分钟', HOUR: '小时', DAY: '天', PERMANENT: '永久' };
const ROLE_META = {
  owner: { label: '所有者', cls: 'role-owner' },
  admin: { label: '管理员', cls: 'role-admin' },
};
const ACTION_LABEL = {
  PUNISHMENT_CREATE: '新增处罚',
  PUNISHMENT_END: '确认结束',
  PUNISHMENT_REVOKE: '撤销处罚',
  PUNISHMENT_DELETE: '删除处罚',
  MODERATOR_ADD: '添加管理员',
  MODERATOR_REMOVE: '移除管理员',
  UNROLE_ROLE_APPLY: '身份组操作',
  UNROLE_ROLE_SKIP: '身份组跳过',
  SETTINGS_UPDATE: '更新配置',
};

const $ = (sel) => document.querySelector(sel);
const appEl = () => $('#app');
const headerRightEl = () => $('#header-right');

// ---------- 工具 ----------
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function fmtTime(utc) {
  if (!utc) return '-';
  const d = new Date(String(utc).replace(' ', 'T') + 'Z');
  if (isNaN(d)) return utc;
  return d.toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
}
function avatarHtml(user) {
  const hash = user?.avatar_hash ?? user?.avatar;
  const id = user?.user_id ?? user?.discord_id;
  const name = user?.user_name ?? user?.username ?? '?';
  if (hash && id) {
    const ext = hash.startsWith('a_') ? 'gif' : 'png';
    return `<img src="https://cdn.discordapp.com/avatars/${id}/${hash}.${ext}?size=64" alt="" loading="lazy">`;
  }
  return esc((name[0] || '?').toUpperCase());
}
function typeBadge(type) {
  const m = TYPE_META[type] ?? { label: type, cls: '' };
  return `<span class="type-badge ${m.cls}">${m.label}</span>`;
}
/** 单个处罚项文本（无 emoji） */
function fmtItem(item) {
  const m = TYPE_META[item.type] ?? { label: item.type };
  const name = item.type === 'CUSTOM' && item.label ? esc(item.label) : m.label;
  let d = '';
  if (item.unit === 'PERMANENT') d = '（永久）';
  else if (item.duration && item.unit) d = ` ${item.duration}${UNIT_LABEL[item.unit] ?? item.unit}`;
  return `${name}${d}`;
}
/** 一组处罚项徽章（无 emoji） */
function itemsBadges(items) {
  return (items || []).map((i) => `<span class="type-badge ${TYPE_META[i.type]?.cls ?? ''}">${fmtItem(i)}</span>`).join(' ');
}
/** 记录状态徽章（纯文字） */
function statusBadge(status) {
  const map = {
    ACTIVE: ['status-ACTIVE', '生效中'],
    EXPIRED: ['status-EXPIRED', '已到期·待确认'],
    AUTO_ENDED: ['status-AUTO', '已自动结束'],
    ENDED: ['status-ENDED', '已结束'],
    REVOKED: ['status-REVOKED', '已撤销'],
  };
  const row = map[status] ?? ['status-REVOKED', '已撤销'];
  return `<span class="status-badge ${row[0]}">${row[1]}</span>`;
}
async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) {
      // 会话失效：清理管理态并回到公示栏，提示重新登录
      state.me = null;
      state.view = 'public';
      try { render(); } catch { /* ignore */ }
      toast('登录已过期，请重新登录', 'err');
    }
    const err = new Error(data.error || `请求失败 (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}
function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  $('#toast-root').appendChild(el);
  setTimeout(() => el.remove(), 3500);
}
function openModal(html) {
  const root = $('#modal-root');
  root.innerHTML = `<div class="modal-mask"><div class="modal">${html}</div></div>`;
  root.querySelector('.modal-mask').addEventListener('click', (e) => {
    if (e.target === e.currentTarget) closeModal();
  });
}
function closeModal() { state.modalReq++; $('#modal-root').innerHTML = ''; }


// ---------- 用量自检（D1） ----------
function usageFmt(n) {
  const v = Number(n) || 0;
  if (v >= 1e8) return (v / 1e8).toFixed(2) + " 亿";
  if (v >= 1e4) return (v / 1e4).toFixed(1) + " 万";
  return String(v);
}
function usagePct(row) {
  const q = state.usageQuota || {};
  const r = (Number(row && row.rows_read) || 0) / (Number(q.rows_read_per_day) || 1);
  const w = (Number(row && row.rows_written) || 0) / (Number(q.rows_written_per_day) || 1);
  return Math.max(0, Math.min(1, Math.max(r, w)));
}
/* 空心圈：只描边不填充 */
function usageRingSvg(size) {
  const rr = size / 2 - 1.5;
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">` +
    `<circle cx="${size / 2}" cy="${size / 2}" r="${rr}" fill="none" stroke="#000000" stroke-width="2.4"></circle></svg>`;
}
/* 右上角：长方形白底 + 空心圈 + 右边百分比 */
function usageWidgetHtml(health) {
  return `<span class="usage-ring-box">${usageRingSvg(22)}</span>` +
    `<span class="usage-widget-pct">${(health * 100).toFixed(2)}%</span>`;
}
async function loadUsage() {
  /* 生命值：所有人可看 */
  try {
    const pub = await api("/api/public/usage");
    if (pub && pub.health != null) state.usageHealth = Number(pub.health);
  } catch (e) {
    if (state.usageHealth == null) state.usageHealth = 1;
  }
  /* 明细：仅 owner */
  if (state.me && state.me.moderator.role === "owner") {
    try {
      const d = await api("/api/usage");
      state.usageQuota = d.quota || {};
      state.usageDays = d.days || [];
    } catch (e) {
      state.usageQuota = null;
      state.usageDays = null;
    }
  }
  renderUsageWidget();
  renderUsageBox();
}
function mountUsageWidget() {
  if (!document.getElementById("usage-widget")) {
    const el = document.createElement("div");
    el.id = "usage-widget";
    el.className = "usage-widget";
    el.onclick = () => { if (state.me) switchTab("settings"); };
    document.body.appendChild(el);
  }
  if (state.usageHealth == null) loadUsage();
  else renderUsageWidget();
  if (!state.usageTimer) {
    state.usageTimer = setInterval(() => loadUsage(), 300000);
  }
}
function removeUsageWidget() {
  const el = document.getElementById("usage-widget");
  if (el) el.remove();
}
function renderUsageWidget() {
  const el = document.getElementById("usage-widget");
  if (!el) return;
  const health = state.usageHealth == null ? 1 : Number(state.usageHealth);
  el.innerHTML = usageWidgetHtml(health);
  el.title = `服务器生命值：${(health * 100).toFixed(2)}%/100%`;
}
function renderUsageBox() {
  const box = document.getElementById("usage-box");
  if (!box) return;
  if (!state.usageDays) { box.innerHTML = ""; return; }
  const q = state.usageQuota || {};
  const today = state.usageDays[0] || { day: "", rows_read: 0, rows_written: 0, queries: 0 };
  const used = usagePct(today);
  const health = Math.max(0, 1 - used);
  const rows = state.usageDays.map((d) => `<tr>` +
    `<td class="mono">${esc(d.day)}</td>` +
    `<td class="mono">${usageFmt(d.rows_read)}</td>` +
    `<td class="mono">${usageFmt(d.rows_written)}</td>` +
    `<td class="mono">${usageFmt(d.queries)}</td>` +
    `<td class="mono">${(usagePct(d) * 100).toFixed(2)}%</td>` +
    `</tr>`).join("");
  box.innerHTML = `
    <div class="tab-head" style="margin-top:22px"><h3 style="font-size:15px">用量自检（D1）</h3></div>
    <div class="usage-panel">
      <span class="usage-ring-box">${usageRingSvg(36)}</span>
      <span class="usage-panel-pct">${(health * 100).toFixed(2)}%</span>
      <div class="form-hint" style="margin:0 0 0 14px;line-height:1.9">
        服务器生命值 <b>${(health * 100).toFixed(2)}%/100%</b><br>
        今日读取 <b>${usageFmt(today.rows_read)}</b> 行（日预算 ${usageFmt(q.rows_read_per_day)}）· 写入 <b>${usageFmt(today.rows_written)}</b> 行（日预算 ${usageFmt(q.rows_written_per_day)}）<br>
        查询 <b>${usageFmt(today.queries)}</b> 次 · 用多少扣多少，剩余就是生命值
      </div>
    </div>
    <div class="table-wrap" style="margin-top:10px"><table>
      <thead><tr><th>日期</th><th>读取行数</th><th>写入行数</th><th>查询次数</th><th>当日占用</th></tr></thead>
      <tbody>${rows || `<tr><td colspan="5" class="empty">暂无记录</td></tr>`}</tbody>
    </table></div>
    <div class="form-hint">统计方式：每次请求与定时任务的 D1 访问都计量（meta.rows_read / rows_written），按北京时间累计；日预算按月度额度 ÷ 30 折算。</div>
  `;
}
// ---------- 顶栏 ----------
function renderHeader() {
  const el = headerRightEl();
  if (!state.me) {
    el.innerHTML = `<a class="btn" href="/api/auth/login">管理员登录</a>`;
  } else {
    const m = state.me.moderator;
    const role = ROLE_META[m.role] ?? { label: m.role, cls: 'role-moderator' };
    el.innerHTML = `
      <div class="user-chip"><b>${esc(m.username)}</b> <span class="role-badge ${role.cls}">${role.label}</span></div>
      <button class="btn btn-ghost btn-sm" onclick="logout()">退出</button>`;
  }
}

// ---------- 主视图 ----------
function render() {
  renderHeader();
  if (state.me) renderAdmin();
  else renderPublic();
  mountUsageWidget();
}

function renderPublic() {
  const el = appEl();
  el.innerHTML = `
    <h1 class="page-title">处罚公示栏</h1>
    <p class="page-sub">本服务器公开的处罚记录（踢出 / 警告 / 禁言 / 拔除身份组 / 自定义）· 每 30 秒自动刷新 · 点击用户查看历史</p>
    <div class="search-bar">
      <input id="pub-q" type="text" placeholder="搜索用户名或用户 ID…" value="${esc(state.publicQ)}">
      <select id="pub-type" onchange="searchPublic()">
        <option value="">全部类型</option>
        <option value="KICK">踢出</option>
        <option value="WARN">警告</option>
        <option value="MUTE">禁言</option>
        <option value="UNROLE">拔除身份组</option>
        <option value="CUSTOM">自定义</option>
      </select>
      <button class="btn" onclick="searchPublic()">搜索</button>
    </div>
    <div id="pub-list"><div class="empty">加载中…</div></div>`;
  $('#pub-q').addEventListener('keydown', (e) => { if (e.key === 'Enter') searchPublic(); });
  loadPublic();
  startPublicTimer();
}
function startPublicTimer() {
  clearInterval(state.publicTimer);
  state.publicTimer = setInterval(() => {
    if (state.me || !$('#pub-list')) return; // 已切到管理端或页面离开则不轮询
    if (document.hidden) return; // 页面不可见时暂停轮询，降低请求量
    state.publicPage = 1;
    loadPublic(false);
  }, 60000);
}
function renderPublicList(listEl, pageSize, total) {
  const items = state.publicItems || [];
  if (items.length === 0) {
    listEl.innerHTML = `<div class="empty">${state.publicQ || state.publicType ? '没有匹配的处罚记录' : '目前没有任何处罚记录'}</div>`;
    return;
  }
  listEl.innerHTML = items.map(banCard).join('') +
    (state.publicPage * pageSize < total
      ? `<button class="btn load-more" onclick="loadMorePublic()">加载更多（${total - state.publicPage * pageSize} 条）</button>`
      : '');
  listEl.querySelectorAll('.ban-card.clickable').forEach((card) => {
    card.addEventListener('click', () => openPublicHistory(card.dataset.userId));
  });
}
async function loadPublic(append = false) {
  const listEl = $('#pub-list');
  if (!listEl) return;
  const seq = ++state.publicReq;
  if (!append) listEl.innerHTML = '<div class="empty">加载中…</div>';
  try {
    const qs = new URLSearchParams({ q: state.publicQ, page: String(state.publicPage) });
    if (state.publicType) qs.set('type', state.publicType);
    const data = await api(`/api/public/bans?${qs}`);
    if (seq !== state.publicReq) return; // 过期响应丢弃
    state.publicTotal = data.total;
    state.publicItems = append ? (state.publicItems || []).concat(data.items) : data.items;
    renderPublicList(listEl, data.pageSize, data.total);
  } catch (e) {
    if (seq === state.publicReq) listEl.innerHTML = `<div class="empty">加载失败：${esc(e.message)}</div>`;
  }
}
function reasonCell(reason) {
  return esc(String(reason ?? ''));
}
function openPunishDetail(id) {
  const pool = [];
  if (state.recordsItems) pool.push(...state.recordsItems);
  if (state.profile && state.profile.punishments) pool.push(...state.profile.punishments);
  const x = pool.find((p) => p.id === id);
  if (!x) { toast('未找到该处罚记录', 'err'); return; }
  const st = x.eff_status ?? x.status;
  const row = (k, v) => `<div class="detail-row"><span class="detail-k">${k}</span><span class="detail-v">${v}</span></div>`;
  openModal(`
    <h3>处罚详情 #${x.id}</h3>
    <div class="detail-list">
      ${row('被处罚人', `${esc(x.user_name)}（${esc(x.user_id)}）`)}
      ${row('处罚种类', itemsBadges(x.items))}
      ${row('原因', esc(x.reason))}
      ${row('状态', statusBadge(st))}
      ${row('操作人', esc(x.moderator_name))}
      ${row('记录时间', fmtTime(x.created_at))}
      ${row('到期时间', x.expires_at ? fmtTime(x.expires_at) : '永久 / 无')}
      ${x.ended_at ? row('结束', `${fmtTime(x.ended_at)} 由 ${esc(x.ended_by_name ?? '未知')}`) : ''}
      ${x.revoked_at ? row('撤销', `${fmtTime(x.revoked_at)} 由 ${esc(x.revoked_by_name ?? '未知')}${x.revoked_reason ? '（' + esc(x.revoked_reason) + '）' : ''}`) : ''}
    </div>
    <div class="modal-actions"><button class="btn" onclick="closeModal()">关闭</button></div>`);
}
function banCard(p) {
  const st = p.status;
  let timeLine;
  if (st === 'AUTO_ENDED') {
    timeLine = `已于 ${fmtTime(p.expires_at)} 自动结束`;
  } else if (st === 'EXPIRED') {
    timeLine = `已到期于 ${fmtTime(p.expires_at)}，等待管理员确认结束`;
  } else if (st === 'ENDED') {
    timeLine = `已结束（${fmtTime(p.ended_at)}${p.ended_by_name ? '，确认人：' + esc(p.ended_by_name) : ''}）`;
  } else if (st === 'REVOKED') {
    timeLine = `已撤销于 ${fmtTime(p.revoked_at)}${p.revoked_reason ? '，理由：' + esc(p.revoked_reason) : ''}`;
  } else {
    timeLine = `记录于 ${fmtTime(p.created_at)}${p.expires_at ? ' · 到期：' + fmtTime(p.expires_at) : ''}`;
  }
  return `
    <div class="ban-card clickable" data-user-id="${esc(p.user_id)}" title="点击查看该用户全部处罚记录">
      <div class="avatar">${avatarHtml(p)}</div>
      <div class="ban-main">
        <div class="ban-head">
          <span class="ban-name">${esc(p.user_name)}</span>
          <span class="ban-id">${esc(p.user_id)}</span>
        </div>
        <div class="ban-items">${itemsBadges(p.items)}</div>
        <div class="ban-reason reason-clamp" data-tip="${esc(p.reason)}">原因：${esc(p.reason)}</div>
        <div class="ban-meta">${timeLine}</div>
      </div>
      <div class="ban-right">
        ${statusBadge(st)}
        <div class="ban-mod" title="操作人：${esc(p.moderator_name)}">操作人：${esc(p.moderator_name)}</div>
      </div>
    </div>`;
}
function searchPublic() {
  state.publicPage = 1;
  state.publicQ = $('#pub-q').value.trim();
  state.publicType = $('#pub-type').value;
  state.publicItems = [];
  loadPublic(false);
}
function loadMorePublic() {
  state.publicPage++;
  loadPublic(true);
}

// ---------- 公示栏：用户历史弹窗（功能1） ----------
function publicTimelineItem(x) {
  const st = x.status;
  let extra = '';
  if (st === 'AUTO_ENDED') {
    extra = `<div class="tl-revoke" style="color:var(--orange)">${fmtTime(x.expires_at)} 到期自动结束</div>`;
  } else if (st === 'EXPIRED') {
    extra = `<div class="tl-revoke" style="color:var(--orange)">${fmtTime(x.expires_at)} 已到期，等待管理员确认结束</div>`;
  } else if (st === 'ENDED') {
    extra = `<div class="tl-revoke">${fmtTime(x.ended_at)}${x.ended_by_name ? ' 由 ' + esc(x.ended_by_name) : ''} 确认结束</div>`;
  } else if (st === 'REVOKED') {
    extra = `<div class="tl-revoke">${fmtTime(x.revoked_at)} 已撤销${x.revoked_reason ? '，理由：' + esc(x.revoked_reason) : ''}</div>`;
  } else if (x.expires_at) {
    extra = `<div class="tl-revoke" style="color:var(--text-dim)">到期时间：${fmtTime(x.expires_at)}</div>`;
  }
  return `
    <div class="tl-item">
      <div class="tl-card">
        <div class="tl-top">
          ${itemsBadges(x.items)} ${statusBadge(st)}
          <span class="tl-time">${fmtTime(x.created_at)} · 操作人 ${esc(x.moderator_name)}</span>
        </div>
        <div class="tl-reason">原因：${esc(x.reason)}</div>
        ${extra}
      </div>
    </div>`;
}
async function openPublicHistory(userId) {
  const seq = ++state.modalReq;
  openModal('<div class="empty">加载中…</div>');
  try {
    const data = await api(`/api/public/users/${encodeURIComponent(userId)}`);
    if (seq !== state.modalReq) return; // 已被关闭/替换，丢弃
    const u = data.user || {};
    const s = data.stats || {};
    const list = (data.punishments || []).map(publicTimelineItem).join('') || '<div class="empty">该用户暂无处罚记录</div>';
    openModal(`
      <h3>${esc(u.username ?? '用户')} 的处罚历史</h3>
      <div class="profile-id" style="margin-bottom:12px">${esc(u.discord_id ?? userId)}</div>
      <div class="profile-stats" style="margin-bottom:14px">
        <span class="stat-chip">记录总数<b>${s.total ?? 0}</b></span>
        <span class="stat-chip">生效中<b style="color:var(--red)">${s.active ?? 0}</b></span>
        <span class="stat-chip">踢出<b>${s.kick ?? 0}</b></span>
        <span class="stat-chip">警告<b>${s.warn ?? 0}</b></span>
        <span class="stat-chip">禁言<b>${s.mute ?? 0}</b></span>
        <span class="stat-chip">拔除身份组<b>${s.unrole ?? 0}</b></span>
        <span class="stat-chip">自定义<b>${s.custom ?? 0}</b></span>
      </div>
      <div class="timeline">${list}</div>
      <div class="modal-actions"><button class="btn" onclick="closeModal()">关闭</button></div>`);
  } catch (e) {
    if (seq !== state.modalReq) return;
    openModal(`<h3>加载失败</h3><p>${esc(e.message)}</p><div class="modal-actions"><button class="btn" onclick="closeModal()">关闭</button></div>`);
  }
}

