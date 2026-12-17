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

// ---------- 管理面板 ----------
function renderAdmin() {
  const el = appEl();
  const isOwner = state.me.moderator.role === 'owner';
  const canSeniority = state.seniorityAccess ? !!state.seniorityAccess.can_view : isOwner;
  el.innerHTML = `
    <div class="admin-layout">
      <aside class="admin-sidebar">
        <div class="admin-nav-item ${state.tab === 'users' ? 'active' : ''}" onclick="switchTab('users')">用户查询</div>
        <div class="admin-nav-item ${state.tab === 'records' ? 'active' : ''}" onclick="switchTab('records')">处罚记录</div>
        <div class="admin-nav-item ${state.tab === 'mods' ? 'active' : ''}" onclick="switchTab('mods')">管理员</div>
        <div class="admin-nav-item ${state.tab === 'audit' ? 'active' : ''}" onclick="switchTab('audit')">操作日志</div>
        ${isOwner ? `<div class="admin-nav-item ${state.tab === 'settings' ? 'active' : ''}" onclick="switchTab('settings')">设置</div>` : ''}
        ${canSeniority ? `<div class="admin-nav-item ${state.tab === 'seniority' ? 'active' : ''}" onclick="switchTab('seniority')">资历</div>` : ''}
        ${isOwner ? `<div class="admin-nav-item ${state.tab === 'stock' ? 'active' : ''}" onclick="switchTab('stock')">股票</div>` : ''}
        ${isOwner ? `<div class="admin-nav-item ${state.tab === 'farm' ? 'active' : ''}" onclick="switchTab('farm')">FS农场</div>` : ''}
      </aside>
      <div class="admin-content" id="admin-content"></div>
    </div>`;
  switchTab(state.tab, true);
}
function switchTab(tab, skipRender = false) {
  state.tab = tab;
  state.profile = null;
  const navs = document.querySelectorAll('.admin-nav-item');
  navs.forEach((n) => n.classList.remove('active'));
  navs.forEach((n) => { if (n.textContent.includes({ users: '用户查询', records: '处罚记录', mods: '管理员', audit: '操作日志', settings: '设置', seniority: '资历', stock: '股票', farm: 'FS农场' }[tab])) n.classList.add('active'); });
  const content = $('#admin-content');
  if (!content) return;
  if (tab === 'users') renderUsersTab(content);
  else if (tab === 'records') renderRecordsTab(content);
  else if (tab === 'mods') renderModsTab(content);
  else if (tab === 'audit') renderAuditTab(content);
  else if (tab === 'settings') renderSettingsTab(content);
  else if (tab === 'seniority') renderSeniorityTab(content);
  else if (tab === 'stock') renderStockTab(content);
  else if (tab === 'farm') renderFarmTab(content);
}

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
      <div id="farm-giant-admin"><div class="empty">加载中…</div></div>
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
        <label class="check-opt"><input type="checkbox" id="crop-enabled" checked> 启用</label>
      </div>
      <div class="form-actions"><button class="btn" onclick="saveCrop()">保存作物</button></div>
      <div id="farm-shop-admin"><div class="empty">加载中…</div></div>`;
    loadFarmWeatherAdmin();
    loadFarmTuningAdmin();
    loadFarmGiantAdmin();
    loadFarmVisitAdmin();
    loadFarmShopAdmin();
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
  const keys = ['giantYieldMultiplier','goldGiantChancePct','normalCompostBonusPct','goldCompostBonusPct','gigantamaxChancePct','gigantamaxYieldMultiplier','weedBonusPct','dryGrowthRatePct','sunnyGrowthBonusPct','stormYieldPenaltyPct','manureRainYieldBonusPct'];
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

// ============ FS农场 · 内置板块：农场商店 ============
async function loadFarmShopAdmin() {
  const box = document.getElementById('farm-shop-admin');
  if (!box) return;
  try {
    const data = await api('/api/farm/shop');
    state.farmShopItems = data.items || [];
    state.farmShopCrops = data.crops || [];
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
function fsCostTargetOptionsHtml(type, current) {
  if (type === 'attribute') {
    const cur = String(current || '').trim().toLowerCase();
    const selectedKey = FARM_ATTR_DEFS.some((a) => a.key === cur) ? cur : 'staple';
    return FARM_ATTR_DEFS.map((a) => `<option value="${a.key}"${a.key === selectedKey ? ' selected' : ''}>${a.name}</option>`).join('');
  }
  const list = state.farmShopCrops || [];
  if (!list.length) return '<option value="">（暂无作物）</option>';
  return list.map((c) => `<option value="${c.id}"${Number(c.id) === Number(current) ? ' selected' : ''}>${esc(c.name)}</option>`).join('');
}
function fsCostRowHtml(cost) {
  const hasAttr = !!(cost && FARM_ATTR_DEFS.some((a) => a.key === String(cost.currency || '').trim().toLowerCase()));
  const type = cost ? (hasAttr ? 'attribute' : 'crop') : 'crop';
  const firstCrop = (state.farmShopCrops && state.farmShopCrops[0]) ? state.farmShopCrops[0].id : 0;
  const current = type === 'attribute' ? String((cost && cost.currency) || '') : String((cost && cost.crop_id) || firstCrop);
  return `<div class="fs-cost-row" style="display:flex;gap:8px;align-items:center;margin-bottom:6px"><select class="fs-cost-type" onchange="onFsCostTypeChange(this)" style="width:100px"><option value="crop"${type === 'crop' ? ' selected' : ''}>作物</option><option value="attribute"${type === 'attribute' ? ' selected' : ''}>属性</option></select><select class="fs-cost-target" style="width:220px">${fsCostTargetOptionsHtml(type, current)}</select><input class="fs-cost-qty" type="number" min="1" step="1" value="${Number(cost && cost.quantity) || 1}" style="width:120px" placeholder="数量"><button class="btn btn-ghost btn-sm" onclick="removeFsCostRow(this)">删</button></div>`;
}
function onFsCostTypeChange(sel) {
  const row = sel.closest('.fs-cost-row');
  if (!row) return;
  const target = row.querySelector('.fs-cost-target');
  if (!target) return;
  const type = sel.value;
  const firstCrop = (state.farmShopCrops && state.farmShopCrops[0]) ? state.farmShopCrops[0].id : 0;
  target.innerHTML = fsCostTargetOptionsHtml(type, type === 'attribute' ? 'staple' : firstCrop);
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
  if (box.querySelectorAll('.fs-cost-row').length <= 1) { toast('至少保留一种作物/属性需求', 'err'); return; }
  const row = btn.closest('.fs-cost-row');
  if (row) row.remove();
}

const FARM_TOOL_KIND_META = {
  FERTILIZER: { label: '肥料', effect: '' },
  WHEELBARROW: { label: '独轮手推车', effect: '拜访时可偷普通结果期作物，偷后回退花期并减产50%；持有即可、不消耗' },
  GOLDEN_HOE: { label: '金锄头', effect: '翻地沤肥自动生效：下一棵作物产量 ×3（+200%，普通为 ×2）；永久持有、不消耗' },
  GOLDEN_WATERING_CAN: { label: '金水壶', effect: '农场主页刷新旁可一键给所有可浇水的自有作物浇水；永久持有、不消耗' },
  GOLDEN_GLOVES: { label: '金手套', effect: '农场主页刷新旁可一键给所有可除草的自有作物除草（每块最终产量 +10%）；永久持有、不消耗' },
  GOLDEN_WHEELBARROW: { label: '金独轮车', effect: '可偷普通结果期作物；也可偷巨大化作物，偷后变为四株花期的对应小作物（四格清空为干净花期、不额外减产）；永久持有、不消耗' },
};

function farmToolKindMeta(kind) {
  const key = String(kind || '').trim().toUpperCase();
  return FARM_TOOL_KIND_META[key] || { label: '农具', effect: '未配置效果' };
}

function farmShopRowsHtml() {
  const items = state.farmShopItems || [];
  const rows = items.map((i) => {
    const isSeed = i.item_type === 'SEED';
    const isRec = i.item_type === 'FARM_RECYCLE';
    const toolKind = String(i.tool_kind || 'FERTILIZER').trim().toUpperCase();
    const toolMeta = farmToolKindMeta(toolKind);
    const typeLabel = isSeed ? '种子' : (isRec ? '粮食回收' : `农具 · ${toolMeta.label}`);
    let priceText = '';
    let contentText = '';
    if (isSeed) {
      const crop = (state.farmShopCrops || []).find((x) => Number(x.id) === Number(i.seed_crop_id));
      priceText = i.price > 0 ? i.price + ' 资历' : '未设价';
      contentText = `${i.seed_emoji || (crop && crop.emoji) || ''} → ${crop ? esc(crop.name) : ('作物#' + i.seed_crop_id)}`;
    } else if (isRec) {
      priceText = (i.costs && i.costs.length)
        ? i.costs.map((c) => {
            const isAttr = FARM_ATTR_DEFS.some((a) => a.key === String(c.currency || '').trim().toLowerCase());
            return `${esc(isAttr ? farmAttrName(c.currency) : fsCropName(c.crop_id))} ×${c.quantity}`;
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
    <div class="form-hint">上架商品会出现在 /供销社。类别：种子（资历购买，种下需消耗对应种子）/ 粮食回收（用指定作物或属性货币需求兑换奖励）/ 农具（肥料在植物详情使用；独轮手推车与金农具为永久持有、不消耗，金农具效果见下方农具说明，可用资历或鸡屎代金购买）。</div>
    <div id="farm-shop-table">${farmShopRowsHtml()}</div>
    <div class="form-hint" style="margin-top:10px">新增商品：填写下方字段后点「保存商品」。修改已有商品：先点表格里的「编辑」载入，再改字段后保存。</div>
    <div class="filters" style="margin-top:8px;align-items:center;flex-wrap:wrap">
      <select id="fs-type" onchange="onFarmShopTypeChange()">
        <option value="SEED">种子</option>
        <option value="FARM_TOOL">农具（肥料 / 独轮手推车 / 金农具）</option>
        <option value="FARM_RECYCLE">粮食回收</option>
      </select>
      <input id="fs-name" placeholder="商品名称" style="flex:1.2;min-width:140px">
      <input id="fs-price" type="number" min="0" step="1" placeholder="价格(资历,0=不收)" style="width:170px">
      <input id="fs-tool-jishi" type="number" min="0" step="0.5" placeholder="鸡屎价格(斤,0=不收)" style="width:200px;display:none">
      <select id="fs-tool-kind" onchange="onFarmShopTypeChange()" style="width:180px;display:none"><option value="FERTILIZER">肥料</option><option value="WHEELBARROW">独轮手推车</option><option value="GOLDEN_HOE">金锄头</option><option value="GOLDEN_WATERING_CAN">金水壶</option><option value="GOLDEN_GLOVES">金手套</option><option value="GOLDEN_WHEELBARROW">金独轮车</option></select>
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
    <div class="form-hint" id="fs-recycle-hint" style="display:none">粮食回收：不花资历，需求可混合配置「指定作物」和「属性货币」（主粮 / 水果 / 蔬菜），两者不冲突、需同时满足。指定作物必须用该作物；属性需求可用拥有对应属性的作物，一个多属性作物只能抵其中 1 种属性。扣除时先满足指定作物，再用剩余库存分配属性需求。例：需求 1 水果 + 1 蔬菜，可用 1 个番茄 + 1 个大白菜，或 2 个番茄。奖励可选「身份组」（时长留空表示永久）或「资历」（填写奖励资历数量）。</div>
    <div class="form-hint" id="fs-tool-hint" style="display:none">农具：可用资历购买，也可用鸡屎代金（资历价格与鸡屎价格至少填一个大于 0；两者都填且鸡屎足够时优先扣鸡屎，否则扣资历）。<br>· 肥料：在植物详情里点「使用肥料」消耗 1 个使用；可配置两种效果（至少填一种）：生长增快 x 分钟、产量提升 x%（多次使用加法叠加）；每个生长阶段仅可使用一次任意肥料，结果期不可用。<br>· 独轮手推车：无需配置效果；拜访他人土地时可偷取普通结果期作物，持有即可无限使用（不消耗），偷菜后植物回退花期并减产 50%。<br>· 金锄头：无需配置效果；持有者翻地沤肥时自动生效，下一棵作物产量由 ×2 提升为 ×3（+200%），永久持有、不消耗。<br>· 金水壶 / 金手套：无需配置效果；持有者在农场主页刷新旁获得对应的一键浇水 / 一键除草按钮，按现有单株规则批量处理自有作物，永久持有、不消耗。<br>· 金独轮车：无需配置效果；可偷普通结果期作物，也可偷巨大化作物并拆成四株干净的花期小作物（不额外减产），永久持有、不消耗。</div>
    <div id="fs-cost-wrap" style="display:none;margin-top:8px">
      <div class="form-hint">需求（指定作物 / 属性货币，可叠加多种，同时满足）：</div>
      <div id="fs-cost-rows">${fsCostRowsHtml([])}</div>
      <button class="btn btn-ghost btn-sm" onclick="addFsCostRow()">加一种粮食</button>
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
  const toolKind = (($('#fs-tool-kind') || {}).value || 'FERTILIZER');
  const recReward = (($('#fs-rec-reward') || {}).value || 'ROLE');
  const show = (id, v) => { const el = $('#' + id); if (el) el.style.display = v ? '' : 'none'; };
  show('fs-price', seed || tool);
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
  if ($('#fs-type')) $('#fs-type').value = (it.item_type === 'FARM_RECYCLE' || it.item_type === 'FARM_TOOL') ? it.item_type : 'SEED';
  set('fs-rec-reward', Number(it.reward_seniority) > 0 ? 'SENIORITY' : 'ROLE');
  set('fs-rec-seniority', Number(it.reward_seniority) > 0 ? it.reward_seniority : '');
  set('fs-role', it.role_id || '');
  set('fs-tool-kind', it.tool_kind || 'FERTILIZER');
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
  })).filter((c) => ((c.type === 'attribute' && FARM_ATTR_DEFS.some((a) => a.key === c.target)) || (c.type === 'crop' && Number(c.target) > 0)) && Number.isInteger(c.quantity) && c.quantity > 0)
    .map((c) => c.type === 'attribute' ? { currency: c.target, quantity: c.quantity } : { crop_id: Number(c.target), quantity: c.quantity });
  if (!name) { toast('请填写商品名称', 'err'); return; }
  if (itemType === 'SEED') {
    if (!Number.isInteger(price) || price <= 0) { toast('种子价格须为正整数（资历）', 'err'); return; }
    if (!(seedCropId > 0)) { toast('种子请选择对应的作物', 'err'); return; }
  } else if (itemType === 'FARM_RECYCLE') {
    if (recRewardType === 'SENIORITY') {
      if (!Number.isInteger(recSeniority) || recSeniority <= 0) { toast('奖励资历数量须为正整数', 'err'); return; }
    } else if (!/^\d{5,25}$/.test(roleId)) { toast('请填写正确的奖励身份组 ID', 'err'); return; }
    if (!costs.length) { toast('至少要配置一种作物/属性需求（数量 ≥ 1）', 'err'); return; }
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
  ['day', 'week'].forEach((k) => {
    const box = $('#tax-' + k + '-rows');
    if (!box) return;
    const rows = Array.from(box.querySelectorAll('.tax-row'));
    if (!rows.length) return;
    taxDraft()[k] = rows.map((r) => {
      const u = r.querySelector('.tax-upto');
      const t = r.querySelector('.tax-rate');
      return { upto: u ? u.value : '', rate: t ? t.value : '' };
    });
  });
}
function taxTiersToText(list) {
  const tiers = (list || []).map((t) => ({ upto: Number(t.upto), rate: Number(t.rate) })).filter((t) => Number.isInteger(t.upto) && t.upto > 0 && Number.isInteger(t.rate));
  if (!tiers.length) return '未启用';
  const sorted = tiers.sort((a, b) => a.upto - b.upto);
  return `未达最低档不征税；${sorted.map((t) => `累计达到 ${t.upto} 收 ${t.rate}%`).join('、')}`;
}
function taxRowsHtml(kind) {
  const rows = taxDraft()[kind] || [];
  if (!rows.length) return '<div class="form-hint">当前没有档位（该项不征税）</div>';
  return rows
    .map(
      (r, i) => `<div class="tax-row" style="display:flex;gap:6px;align-items:center;margin-bottom:4px">
        <span class="mono" style="width:22px;color:var(--text-dim)">${i + 1}</span>
        <input class="tax-upto" type="number" min="1" step="1" placeholder="累计达到(资历)" value="${esc(String(r.upto ?? ''))}" style="width:180px">
        <input class="tax-rate" type="number" min="0" max="100" step="1" placeholder="税率%" value="${esc(String(r.rate ?? ''))}" style="width:100px">
        <button class="btn btn-ghost btn-sm" onclick="removeTaxTier('${kind}',${i})">删除</button>
      </div>`
    )
    .join('');
}
function taxSummaryText() {
  return `当前：日 ${taxTiersToText(taxDraft().day)}；周 ${taxTiersToText(taxDraft().week)}`;
}
function renderTaxRows() {
  ['day', 'week'].forEach((k) => {
    const box = $('#tax-' + k + '-rows');
    if (box) box.innerHTML = taxRowsHtml(k);
  });
  const sum = $('#tax-summary');
  if (sum) sum.textContent = taxSummaryText();
}
function addTaxTier(kind) {
  readTaxDom();
  taxDraft()[kind].push({ upto: '', rate: '' });
  renderTaxRows();
}
function removeTaxTier(kind, index) {
  readTaxDom();
  taxDraft()[kind].splice(index, 1);
  renderTaxRows();
}
async function saveStockTax() {
  readTaxDom();
  const pick = (list, label) => {
    const out = [];
    for (const t of list || []) {
      const uptoRaw = String(t.upto ?? '').trim();
      const rateRaw = String(t.rate ?? '').trim();
      if (uptoRaw === '' && rateRaw === '') continue;
      if (!/^[1-9]\d*$/.test(uptoRaw)) return { err: `${label}的累计达到值须为正整数（达到该值后适用此档税率）` };
      if (!/^\d+$/.test(rateRaw)) return { err: `${label}的税率须为 0-100 的整数` };
      const upto = Number(uptoRaw);
      const rate = Number(rateRaw);
      if (upto > 1000000000) return { err: `${label}的累计达到值不能超过 1000000000` };
      if (rate > 100) return { err: `${label}的税率不能超过 100%` };
      out.push({ upto, rate });
    }
    if (new Set(out.map((x) => x.upto)).size !== out.length) return { err: `${label}的累计达到值不能重复` };
    return { list: out };
  };
  const day = pick(taxDraft().day, '日额度');
  if (day.err) { toast(day.err, 'err'); return; }
  const week = pick(taxDraft().week, '周额度');
  if (week.err) { toast(week.err, 'err'); return; }
  try {
    const d = await api('/api/stock/tax', { method: 'POST', body: JSON.stringify({ day: day.list, week: week.list }) });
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
    <div class="form-hint">对「结算（做多）」与「平仓（做空）」的<b>已实现盈利</b>征税，亏损不征、也不倒扣。档位按「累计已实现盈利」判定，档位数量随意增减：填写的数值是<b>起征档位</b>，累计达到该值（≥）后适用该档税率；未达到最低档不征税。例：周档填累计达到 1000 收 20%、累计达到 2000 收 50%，则本周累计 1300 按 20%、达到 2000 才按 50%。</div>
    <div class="form-hint">税基 = 价差利润 − 手续费（<b>手续费可抵税</b>）：赚 10、手续费交 11 的单子净利润 −1，不征税，还会拉低后续累计档位。所以小额或刚够本的卖出不会被抽到。</div>
    <div class="form-hint">日额度按当天（UTC+8）累计盈利判档，周额度按本周（周一起算）累计盈利判档；两套各算一个税率，<b>取较高者</b>执行，不叠加。所以日额度管高频、周额度管滚雪球，两边都能压住才会生效。</div>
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
// ---------- FS 大盘（重要人物指数） ----------
function fsSectorOf() {
  const list = (state.stock && state.stock.sectors) || [];
  for (let i = 0; i < list.length; i++) if (list[i].symbol === 'FS') return list[i];
  return null;
}
function fsPanelHtml() {
  const st = state.stock || {};
  const fs = st.fs || {};
  const sec = fsSectorOf();
  const price = fs.price != null ? fs.price : sec ? sec.price : 30;
  const base = fs.base != null ? fs.base : sec ? sec.base_price : 30;
  const seq = fs.seq != null ? fs.seq : 0;
  const lb = fs.last_bucket;
  const lbText = lb
    ? `最近一桶：新帖 ${lb.posts} · 说话 ${lb.messages} → 信息量 ${lb.info}`
    : '还没有收到过重要人物数据（等热度机器人推送 people 数组）';
  return `
    <div class="filters" style="align-items:center">
      <label style="font-size:12px;color:var(--text-dim)">重要人物 Discord ID（留空 = 用推送里的第一个）<br><input id="fs-person" value="${esc(fs.person_id || '')}" placeholder="纯数字用户 ID" style="min-width:230px"></label>
      <label style="font-size:12px;color:var(--text-dim)">波动窗口（小时，0.5-168）<br><input id="fs-window" type="number" min="0.5" max="168" step="0.5" value="${stockFmt(fs.window_hours ?? 6)}" style="width:160px"></label>
      <label style="font-size:12px;color:var(--text-dim)">敏感度（偏离 100% 时的涨跌比例）<br><input id="fs-factor" type="number" min="0.001" step="0.001" value="${stockFmt(sec ? sec.factor : 0.05)}" style="width:170px"></label>
      <label style="font-size:12px;color:var(--text-dim)">单次波动上限（%）<br><input id="fs-pct" type="number" min="0" max="100" step="0.1" value="${stockFmt(sec ? sec.max_step_pct : 5)}" style="width:170px"></label>
      <label style="font-size:12px;color:var(--text-dim)">FS手续费（%，空 = 跟随板块股默认）<br><input id="fs-fee" type="number" min="1" max="100" step="1" placeholder="跟随板块股" value="${sec && sec.fee_percent != null ? stockFmt(sec.fee_percent) : ''}" style="width:200px"></label>
      <label style="font-size:12px;color:var(--text-dim)">FS手续费门槛（资历，空 = 跟随板块股默认）<br><input id="fs-fee-th" type="number" min="0" step="1" placeholder="跟随板块股" value="${sec && sec.fee_threshold != null ? stockFmt(sec.fee_threshold) : ''}" style="width:230px"></label>
      <button class="btn btn-ghost" onclick="saveFsPerson()">保存人物与窗口</button>
      <button class="btn btn-ghost" onclick="saveFsConfig()">保存参数</button>
    </div>
    <div class="filters" style="align-items:center;margin-top:8px">
      <label style="font-size:12px;color:var(--text-dim)">手动推进（-/+数字）<br><input id="fs-delta" placeholder="+1.5 或 -0.8" style="width:170px"></label>
      <button class="btn" onclick="advanceFs()">推进FS</button>
      <button class="btn btn-ghost" onclick="rollbackFs()">回滚一次</button>
    </div>
    <div class="form-hint">当前 ${stockFmt(price)} 资历（第 ${seq} 个点）· 地平线（基准）${stockFmt(base)} 资历 · ${lbText}</div>
    <div class="form-hint">信息量 = 3 × 新帖数 + 说话次数（窗口内累加）；涨跌 = 现价 × 敏感度 ×（信息量 − 前 10 个窗口均值）÷ max(均值,1)，再按单次波动上限截断，窗口末才推一次价格。</div>
    <div class="form-hint">手续费两处都留空就用「板块股手续费」的值；只填比例或只填门槛时另一项仍跟随板块股。做空配置与敞口上限继承现有大盘。</div>
  `;
}
async function saveFsPerson() {
  const el = $('#fs-person');
  if (!el) return;
  const userId = el.value.trim();
  if (userId && !/^\d{5,25}$/.test(userId)) { toast('重要人物 ID 须为纯数字的 Discord 用户 ID', 'err'); return; }
  const wEl = $('#fs-window');
  const rawWindow = wEl ? String(wEl.value || '').trim() : '';
  const windowHours = rawWindow === '' ? undefined : Number(rawWindow);
  if (windowHours !== undefined && (!Number.isFinite(windowHours) || windowHours < 0.5 || windowHours > 168)) {
    toast('波动窗口须为 0.5-168 小时', 'err');
    return;
  }
  try {
    const d = await api('/api/stock/fs-person', { method: 'POST', body: JSON.stringify({ user_id: userId, window_hours: windowHours }) });
    await reloadStockTab();
    toast(d.changed ? '已保存（重要人物 / 波动窗口）' : '没有变化', 'ok');
  } catch (e) {
    toast('保存失败：' + e.message, 'err');
  }
}
async function saveFsConfig() {
  const sec = fsSectorOf();
  if (!sec) { toast('后台找不到 FS 板块，请先应用迁移 v49', 'err'); return; }
  const factor = Number($('#fs-factor').value);
  const pct = Number($('#fs-pct').value);
  if (!(factor > 0)) { toast('敏感度须大于 0', 'err'); return; }
  if (!(pct >= 0 && pct <= 100)) { toast('单次波动上限须为 0-100', 'err'); return; }
  const rawFee = String(($('#fs-fee') || {}).value || '').trim();
  const rawFeeTh = String(($('#fs-fee-th') || {}).value || '').trim();
  if (rawFee !== '') {
    const v = Number(rawFee);
    if (!Number.isInteger(v) || v < 1 || v > 100) { toast('FS 手续费须为 1-100 的整数（留空 = 跟随板块股默认）', 'err'); return; }
  }
  if (rawFeeTh !== '' && !/^\d+$/.test(rawFeeTh)) { toast('FS 手续费门槛须为 0 或正整数（留空 = 跟随板块股默认）', 'err'); return; }
  try {
    await api('/api/stock/sectors', {
      method: 'POST',
      body: JSON.stringify({
        id: sec.id,
        symbol: sec.symbol,
        name: sec.name,
        enabled: sec.enabled ? 1 : 0,
        base_price: sec.base_price,
        factor,
        window_minutes: sec.window_minutes,
        max_step_pct: pct,
        round_qty_limit: sec.round_qty_limit || 0,
        exposure_cap: sec.exposure_cap || 0,
        fee_percent: rawFee === '' ? null : Number(rawFee),
        fee_threshold: rawFeeTh === '' ? null : Number(rawFeeTh),
      }),
    });
    await reloadStockTab();
    toast('FS 参数已保存', 'ok');
  } catch (e) {
    toast('保存失败：' + e.message, 'err');
  }
}
async function advanceFs() {
  const el = $('#fs-delta');
  if (!el) return;
  const raw = el.value.trim();
  if (!/^[+-]?\d+(\.\d+)?$/.test(raw)) { toast('请输入形如 +1.5 或 -0.8 的数字', 'err'); return; }
  const newsEl = $('#stock-news');
  const news = newsEl ? newsEl.value.trim() : '';
  try {
    await api('/api/stock/advance', { method: 'POST', body: JSON.stringify({ delta: parseFloat(raw), news, symbol: 'FS' }) });
    await reloadStockTab();
    toast('FS 大盘已推进', 'ok');
  } catch (e) {
    toast('推进失败：' + e.message, 'err');
  }
}
async function rollbackFs() {
  if (!confirm('确认回滚 FS 大盘最近一次推进？')) return;
  try {
    await api('/api/stock/rollback', { method: 'POST', body: JSON.stringify({ symbol: 'FS' }) });
    await reloadStockTab();
    toast('FS 大盘已回滚一次', 'ok');
  } catch (e) {
    toast('回滚失败：' + e.message, 'err');
  }
}
async function reloadStockTab() {
  const d = await api('/api/stock');
  mergeStockState(d);
  state.stockBroadcastChannel = d.broadcast_channel_id || '';
  const box = $('#admin-content');
  if (box) box.innerHTML = stockTabHtml();
}

async function advanceStock() {
  const el = $('#stock-delta');
  if (!el) return;
  const raw = el.value.trim();
  if (!/^[+-]?\d+(\.\d+)?$/.test(raw)) { toast('请输入形如 +1.5 或 -0.8 的数字', 'err'); return; }
  const delta = parseFloat(raw);
  const newsEl = $('#stock-news');
  const news = newsEl ? newsEl.value.trim() : '';
  if (news.length > 200) { toast('新闻不超过 200 字', 'err'); return; }
  try {
    const d = await api('/api/stock/advance', { method: 'POST', body: JSON.stringify({ delta, news }) });
    mergeStockState(d);
    const content = $('#admin-content');
    if (content) content.innerHTML = stockTabHtml();
    toast(news ? '已推进并记录新闻' : '已推进', 'ok');
  } catch (e) {
    toast('推进失败：' + e.message, 'err');
  }
}
async function rollbackStock() {
  const st = state.stock || { base: 10, points: [] };
  if (!st.points || st.points.length <= 1) { toast('没有可回滚的推进记录', 'err'); return; }
  if (!confirm('确认回滚最近一次推进？将删除最新的一个走势点。')) return;
  try {
    const d = await api('/api/stock/rollback', { method: 'POST', body: JSON.stringify({}) });
    mergeStockState(d);
    const content = $('#admin-content');
    if (content) content.innerHTML = stockTabHtml();
    toast('已回滚一次', 'ok');
  } catch (e) {
    toast('回滚失败：' + e.message, 'err');
  }
}
function sectorRowsHtml() {
  const list = (state.stock && state.stock.sectors) || [];
  if (!list.length) return '<div class="table-wrap"><table><tbody><tr><td class="empty">暂无板块股</td></tr></tbody></table></div>';
  const rows = list.map((s) => `<tr class="sort-row" data-row-id="${s.id}">
    <td class="drag-cell"><span class="shop-drag-handle" draggable="true" title="拖动排序" aria-label="拖动排序"></span></td>
    <td class="mono">${esc(s.symbol)}</td>
    <td>${esc(s.name)}</td>
    <td>${stockFmt(s.base_price)}</td>
    <td>${stockFmt(s.factor)}</td>
    <td>${s.window_minutes} 分钟</td>
    <td>${stockFmt(s.max_step_pct)}%</td>
    <td>${s.round_qty_limit > 0 ? s.round_qty_limit + ' 张' : '继承'}</td>
    <td>${s.fee_percent == null ? '继承' : stockFmt(s.fee_percent) + '%'} / ${s.fee_threshold == null ? '继承' : stockFmt(s.fee_threshold)}</td>
    <td>${s.exposure_cap > 0 ? s.exposure_cap + ' 张' : '继承'}</td>
    <td>${stockFmt(s.price ?? s.base_price)}（${s.delta >= 0 ? '+' : ''}${stockFmt(s.delta ?? 0)}）</td>
    <td>${s.enabled ? '启用' : '停用'}</td>
    <td><div class="row-actions">
      <button class="btn btn-ghost btn-sm" onclick="editSector(${s.id})">编辑</button>
      <button class="btn btn-danger btn-sm" onclick="deleteSectorRow(${s.id})">删除</button>
    </div></td>
  </tr>`).join('');
  return `<div class="table-wrap"><table>
    <thead><tr><th style="width:36px"></th><th>代码</th><th>名称</th><th>基准价</th><th>敏感度</th><th>窗口</th><th>单次上限</th><th>每轮额度</th><th>手续费 / 门槛</th><th>敞口上限</th><th>现价</th><th>状态</th><th style="text-align:right">操作</th></tr></thead>
    <tbody id="sector-body">${rows}</tbody></table></div>`;
}
// ---------- 推送明细 ----------
const PUSH_SKIP_REASON = {
  unknown_key: '后台无此板块',
  disabled: '后台已停用',
  duplicate_bucket: '该时间桶已计过',
  accumulating: 'FS窗口累积中（未到窗口末）',
  missing_signature: '缺少签名头',
  stale_timestamp: '时间戳过期（本机时间偏差超过 5 分钟）',
  bad_signature: '签名不匹配（secret 与后台 HEAT_WEBHOOK_SECRET 不一致）',
  bad_json: '请求体不是合法 JSON',
  stalled: '热度推送断流（超过 45 分钟没收到数据）',
  empty_sectors: 'sectors 为空',
};
function pushLogTime(ts) {
  const d = new Date(Number(ts) * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
function stockPushRowsHtml() {
  const list = state.stockPushLog || [];
  if (!list.length) return '<div class="table-wrap"><table><tbody><tr><td class="empty">还没有推送记录</td></tr></tbody></table></div>';
  const rows = list.map((log) => {
    const items = (log.detail || []).map((it) => {
      const name = it.name ? `${esc(it.symbol)} ${esc(it.name)}` : esc(it.key);
      const num = `${it.posts} 帖 / ${it.replies} 回`;
      if (it.status === 'test') {
        const deltaText = `${it.delta >= 0 ? '+' : ''}${stockFmt(it.delta)}`;
        return `<div style="color:var(--accent)">${name}：${num} → 测试：若推送将 <b>${deltaText}</b>（现价 ${stockFmt(it.price)} 不变）</div>`;
      }
      if (it.status === 'applied') {
        const deltaText = `${it.delta >= 0 ? '+' : ''}${stockFmt(it.delta)}`;
        const fb = it.reason === 'fallback_random' || it.reason === 'fallback_missing' ? '（缺失数据·随机兜底）' : '';
        return `<div>${name}：${num} → <b>${deltaText}</b> 现价 ${stockFmt(it.price)}${fb}</div>`;
      }
      return `<div style="color:var(--text-skip)">${name}：${num} → 跳过（${PUSH_SKIP_REASON[it.reason] || esc(it.reason)}）</div>`;
    });
    return `<tr>
      <td class="mono" style="white-space:nowrap">${pushLogTime(log.bucket_start)}</td>
      <td>${log.received}</td>
      <td>${log.applied}</td>
      <td>${log.skipped}</td>
      <td>${log.fallback || 0}</td>
      <td>${log.liquidated || 0}</td>
      <td>${items.join('') || '<span class="mono">-</span>'}</td>
    </tr>`;
  }).join('');
  return `<div class="table-wrap"><table>
    <thead><tr><th>时间桶</th><th>收到</th><th>命中</th><th>跳过</th><th>兜底</th><th>爆仓</th><th>明细</th></tr></thead>
    <tbody>${rows}</tbody></table></div>`;
}
async function loadStockPushLog() {
  const sel = $('#push-log-limit');
  const limit = sel ? Number(sel.value) || 20 : 20;
  try {
    const d = await api('/api/stock/push-log?limit=' + limit);
    state.stockPushLog = d.logs || [];
    const box = $('#push-log-table');
    if (box) box.innerHTML = stockPushRowsHtml();
  } catch (e) {
    toast('加载推送明细失败：' + e.message, 'err');
  }
}
function resetSectorForm() {
  state.sectorEditId = null;
  ['sec-symbol', 'sec-name', 'sec-base', 'sec-factor', 'sec-window', 'sec-pct', 'sec-rq', 'sec-cap', 'sec-fee', 'sec-fee-th'].forEach((id) => { const el = $('#' + id); if (el) el.value = ''; });
  const en = $('#sec-enabled'); if (en) en.checked = true;
}
function editSector(id) {
  const s = ((state.stock && state.stock.sectors) || []).find((x) => x.id === id);
  if (!s) return;
  state.sectorEditId = id;
  $('#sec-symbol').value = s.symbol;
  $('#sec-name').value = s.name;
  $('#sec-base').value = s.base_price;
  $('#sec-factor').value = s.factor;
  $('#sec-window').value = s.window_minutes;
  $('#sec-pct').value = s.max_step_pct;
  $('#sec-rq').value = s.round_qty_limit || 0;
  $('#sec-cap').value = s.exposure_cap || 0;
  $('#sec-fee').value = s.fee_percent == null ? '' : s.fee_percent;
  $('#sec-fee-th').value = s.fee_threshold == null ? '' : s.fee_threshold;
  $('#sec-enabled').checked = !!s.enabled;
}
async function saveSectorForm() {
  const symbol = $('#sec-symbol').value.trim().toUpperCase();
  const name = $('#sec-name').value.trim();
  const base = parseFloat($('#sec-base').value);
  const factor = parseFloat($('#sec-factor').value);
  const windowMinutes = parseInt($('#sec-window').value, 10);
  const pct = parseFloat($('#sec-pct').value);
  const rawRq = String($('#sec-rq').value || '').trim();
  const rawCap = String($('#sec-cap').value || '').trim();
  const rawFee = String($('#sec-fee').value || '').trim();
  const rawFeeTh = String($('#sec-fee-th').value || '').trim();
  if (!/^[A-Z0-9_]{2,12}$/.test(symbol)) { toast('代码须为 2-12 位大写字母/数字/下划线', 'err'); return; }
  if (!name) { toast('请填写板块名称', 'err'); return; }
  if (!(base > 0)) { toast('基准价须大于 0', 'err'); return; }
  if (!(factor > 0)) { toast('敏感度须大于 0', 'err'); return; }
  if (!(windowMinutes >= 5)) { toast('窗口须 ≥ 5 分钟', 'err'); return; }
  if (!(pct >= 0)) { toast('单次上限须 ≥ 0', 'err'); return; }
  if (rawRq !== '' && !/^\d+$/.test(rawRq)) { toast('每轮额度须为 0 或正整数（0 = 继承板块全局值）', 'err'); return; }
  if (rawCap !== '' && !/^\d+$/.test(rawCap)) { toast('敞口上限须为 0 或正整数（0 = 继承敞口配置）', 'err'); return; }
  if (rawFee !== '') {
    const v = Number(rawFee);
    if (!Number.isInteger(v) || v < 1 || v > 100) { toast('该板块手续费须为 1-100 的整数（留空 = 继承全局）', 'err'); return; }
  }
  if (rawFeeTh !== '' && !/^\d+$/.test(rawFeeTh)) { toast('该板块手续费门槛须为 0 或正整数（留空 = 继承全局）', 'err'); return; }
  try {
    await api('/api/stock/sectors', { method: 'POST', body: JSON.stringify({ id: state.sectorEditId || undefined, symbol, name, base_price: base, factor, window_minutes: windowMinutes, max_step_pct: pct, round_qty_limit: rawRq === '' ? 0 : Number(rawRq), exposure_cap: rawCap === '' ? 0 : Number(rawCap), fee_percent: rawFee === '' ? null : Number(rawFee), fee_threshold: rawFeeTh === '' ? null : Number(rawFeeTh), enabled: $('#sec-enabled').checked ? 1 : 0 }) });
    toast('板块已保存', 'ok');
    resetSectorForm();
    await loadStockSectors();
  } catch (e) { toast('保存失败：' + e.message, 'err'); }
}
async function deleteSectorRow(id) {
  if (!confirm('确定删除该板块股？其走势点会保留但不再更新。')) return;
  try {
    const d = await api(`/api/stock/sectors/${id}`, { method: 'DELETE' });
    if (d && Array.isArray(d.sectors)) state.stock.sectors = d.sectors;
    const box = $('#sector-table'); if (box) box.innerHTML = sectorRowsHtml();
    setTimeout(() => { try { bindStockSortDrags(); } catch (e) { /* ignore */ } }, 0);
    toast('已删除', 'ok');
  } catch (e) { toast('删除失败：' + e.message, 'err'); }
}
async function loadStockSectors() {
  try {
    const d = await api('/api/stock');
    mergeStockState(d);
    state.stockBroadcastChannel = d.broadcast_channel_id || state.stockBroadcastChannel || '';
    const box = $('#sector-table'); if (box) box.innerHTML = sectorRowsHtml();
    setTimeout(() => { try { bindStockSortDrags(); } catch (e) { /* ignore */ } }, 0);
    const rq = $('#sec-round-qty');
    if (rq) rq.value = String(((state.stock.exposure || {}).sector_round_qty) ?? 0);
  } catch (e) { toast('加载板块失败：' + e.message, 'err'); }
}
async function saveStockBroadcastChannel() {
  const el = $('#bc-channel');
  if (!el) return;
  const channel = el.value.trim();
  if (channel && !/^\d{15,25}$/.test(channel)) { toast('频道 ID 须为纯数字（可留空解绑）', 'err'); return; }
  try {
    const d = await api('/api/stock/broadcast-config', { method: 'POST', body: JSON.stringify({ channel_id: channel }) });
    state.stockBroadcastChannel = d.broadcast_channel_id || '';
    const content = $('#admin-content');
    if (content) content.innerHTML = stockTabHtml();
    toast(channel ? '播报频道已绑定' : '已解绑播报频道', 'ok');
  } catch (e) {
    toast('保存失败：' + e.message, 'err');
  }
}
async function sendStockBroadcastNews() {
  const el = $('#stock-news');
  if (!el) return;
  const content = el.value.trim();
  if (!content) { toast('请先在新闻框里填写内容', 'err'); return; }
  if (content.length > 200) { toast('新闻不超过 200 字', 'err'); return; }
  try {
    await api('/api/stock/broadcast', { method: 'POST', body: JSON.stringify({ content }) });
    toast('新闻已播报', 'ok');
    const st = state.stock;
    if (st) {
      const d = await api('/api/stock');
      mergeStockState(d);
      state.stockBroadcastChannel = d.broadcast_channel_id || '';
      const box = $('#admin-content');
      if (box) box.innerHTML = stockTabHtml();
    }
  } catch (e) {
    toast('发送失败：' + e.message, 'err');
  }
}
async function saveStockBetConfig() {
  const g = (id) => { const el = $(id); return el ? parseInt(el.value, 10) : NaN; };
  const moves = g('#bet-moves');
  const mult = g('#bet-mult');
  const bmin = g('#bet-min');
  const bmax = g('#bet-max');
  if (!(moves >= 1 && moves <= 100)) { toast('结算等待波动次数须为 1-100 的整数', 'err'); return; }
  if (!(mult >= 1 && mult <= 100)) { toast('赔率倍数须为 1-100 的整数', 'err'); return; }
  if (!(bmin >= 0)) { toast('下注金额下限须为非负整数', 'err'); return; }
  if (!(bmax >= bmin)) { toast('下注金额上限须 ≥ 下限', 'err'); return; }
  try {
    const d = await api('/api/stock/bet-config', { method: 'POST', body: JSON.stringify({ settle_moves: moves, payout_multiplier: mult, bet_min: bmin, bet_max: bmax }) });
    const st = state.stock || { base: 10, points: [] };
    mergeStockState(d);
    const content = $('#admin-content');
    if (content) content.innerHTML = stockTabHtml();
    toast('观望设置已保存', 'ok');
  } catch (e) {
    toast('保存失败：' + e.message, 'err');
  }
}
async function saveStockRoundLimit() {
  const el = $('#stock-round-limit');
  if (!el) return;
  const raw = String(el.value || '').trim();
  if (!/^\d+$/.test(raw)) { toast('每轮额度须为 0 或正整数', 'err'); return; }
  const limit = Number(raw);
  if (limit > 100000) { toast('每轮额度不能超过 100000', 'err'); return; }
  try {
    const d = await api('/api/stock/round-limit', { method: 'POST', body: JSON.stringify({ main_round_qty_limit: limit }) });
    const st = state.stock || {};
    state.stock = { ...st, main_round_qty_limit: d.main_round_qty_limit ?? limit };
    const content = $('#admin-content');
    if (content) content.innerHTML = stockTabHtml();
    toast(d.changed ? `大盘每轮额度已设为 ${limit} 张` : `大盘每轮额度未变化（${limit} 张）`, 'ok');
  } catch (e) {
    toast(e.message || '保存失败', 'err');
  }
}
async function saveStockShortConfig() {
  const g = (id) => { const el = $(id); return el ? parseInt(el.value, 10) : NaN; };
  const margin = g('#short-margin');
  const levMin = (() => { const el = $('#lev-min'); return el ? Math.round(parseFloat(el.value) * 100) / 100 : NaN; })();
  const levMax = (() => { const el = $('#lev-max'); return el ? Math.round(parseFloat(el.value) * 100) / 100 : NaN; })();
  if (!(margin >= 10 && margin <= 100)) { toast('保证金比例须为 10-100 的整数', 'err'); return; }
  if (!(levMin >= 0.1 && levMin <= 100)) { toast('杠杆下限须为 0.1-100 的数值', 'err'); return; }
  if (!(levMax >= levMin && levMax <= 100)) { toast('杠杆上限须 ≥ 下限且 ≤ 100', 'err'); return; }
  try {
    const d = await api('/api/stock/short-config', { method: 'POST', body: JSON.stringify({ margin_percent: margin, lev_min: levMin, lev_max: levMax }) });
    mergeStockState(d);
    const content = $('#admin-content');
    if (content) content.innerHTML = stockTabHtml();
    toast('做空配置已保存', 'ok');
  } catch (e) {
    toast('保存失败：' + e.message, 'err');
  }
}
async function saveStockFee() {
  const el = $('#stock-fee');
  if (!el) return;
  const raw = el.value.trim();
  if (!/^\d+$/.test(raw)) { toast('手续费比例须为 1-100 的整数', 'err'); return; }
  const fee = parseInt(raw, 10);
  if (fee < 1 || fee > 100) { toast('手续费比例须为 1-100 的整数', 'err'); return; }
  const thresholdEl = $('#stock-fee-threshold');
  const rawThreshold = thresholdEl ? thresholdEl.value.trim() : '';
  if (rawThreshold !== '' && !/^\d+$/.test(rawThreshold)) { toast('手续费门槛须为 0 或正整数', 'err'); return; }
  const feeThreshold = rawThreshold === '' ? null : parseInt(rawThreshold, 10);
  const newsEl = $('#stock-news');
  const news = newsEl ? newsEl.value.trim() : '';
  if (news.length > 200) { toast('新闻不超过 200 字', 'err'); return; }
  try {
    const payload = { fee_percent: fee, news };
    if (feeThreshold !== null) payload.fee_threshold = feeThreshold;
    const d = await api('/api/stock/fee', { method: 'POST', body: JSON.stringify(payload) });
    const st = state.stock || { base: 10, points: [] };
    mergeStockState(d);
    const content = $('#admin-content');
    if (content) content.innerHTML = stockTabHtml();
    toast(d.changed ? `手续费已调整为 ${fee}%` : `手续费未变化（${fee}%）`, 'ok');
  } catch (e) {
    toast('保存失败：' + e.message, 'err');
  }
}

// 板块股默认手续费（只改板块股，不动大盘比例）
async function saveSectorFeeDefaults() {
  const feeEl = $('#sec-def-fee');
  const thEl = $('#sec-def-fee-th');
  if (!feeEl || !thEl) return;
  const rawFee = String(feeEl.value || '').trim();
  const rawTh = String(thEl.value || '').trim();
  if (rawFee !== '') {
    const v = Number(rawFee);
    if (!Number.isInteger(v) || v < 1 || v > 100) { toast('板块股手续费须为 1-100 的整数（留空 = 跟随大盘）', 'err'); return; }
  }
  if (rawTh !== '' && !/^\d+$/.test(rawTh)) { toast('板块股手续费门槛须为 0 或正整数（留空 = 跟随大盘）', 'err'); return; }
  try {
    // 大盘比例保持不变，只带板块股默认值
    const st = state.stock || {};
    const payload = {
      fee_percent: Number(st.fee_percent ?? 5),
      sector_fee_percent: rawFee === '' ? null : Number(rawFee),
      sector_fee_threshold: rawTh === '' ? null : Number(rawTh),
    };
    const d = await api('/api/stock/fee', { method: 'POST', body: JSON.stringify(payload) });
    mergeStockState(d);
    const content = $('#admin-content');
    if (content) content.innerHTML = stockTabHtml();
    toast(d.sector_changed ? '板块股手续费已保存' : '板块股手续费未变化', 'ok');
  } catch (e) {
    toast('保存失败：' + e.message, 'err');
  }
}

// ============ Tab: 用户查询 ============
function renderUsersTab(content) {
  if (state.profile) { renderProfile(content); return; }
  content.innerHTML = `
    <div class="tab-head"><h2 class="tab-title">用户查询</h2></div>
    <div class="search-bar">
      <input id="usr-q" type="text" placeholder="输入用户名或用户 ID 搜索…">
      <button class="btn" onclick="searchUsers()">搜索</button>
    </div>
    <div id="usr-result"><div class="empty">输入关键词搜索，查看用户的完整处罚档案</div></div>`;
  $('#usr-q').addEventListener('keydown', (e) => { if (e.key === 'Enter') searchUsers(); });
  if (state.usersQ) { $('#usr-q').value = state.usersQ; searchUsers(); }
}
function renderUsersTable(box, total) {
  const items = state.usersItems || [];
  if (items.length === 0) { box.innerHTML = '<div class="empty">未找到相关用户（只搜索有处罚记录的用户）</div>'; return; }
  box.innerHTML = `
    <div class="table-wrap"><table>
      <thead><tr><th>用户</th><th>ID</th><th>处罚总数</th><th>生效中</th><th>最近记录</th></tr></thead>
      <tbody>${items.map((u) => `
        <tr style="cursor:pointer" onclick="openProfile('${esc(u.discord_id)}')">
          <td><span class="avatar">${avatarHtml(u)}</span>${esc(u.user_name)}</td>
          <td class="mono">${esc(u.discord_id)}</td>
          <td>${u.punishment_count}</td>
          <td>${u.active_count ? `<span style="color:var(--red)">${u.active_count}</span>` : 0}</td>
          <td>${fmtTime(u.last_seen_at)}</td>
        </tr>`).join('')}
      </tbody>
    </table></div>
    ${state.usersPage * 20 < total ? `<button class="btn load-more" onclick="moreUsers()">加载更多</button>` : ''}`;
}
async function searchUsers(resetPage = true) {
  state.usersQ = $('#usr-q').value.trim();
  if (resetPage) { state.usersPage = 1; state.usersItems = []; }
  const box = $('#usr-result');
  if (!state.usersQ) return;
  const seq = ++state.usersReq;
  if (resetPage) box.innerHTML = '<div class="empty">搜索中…</div>';
  try {
    const data = await api(`/api/users/search?q=${encodeURIComponent(state.usersQ)}&page=${state.usersPage}`);
    if (seq !== state.usersReq) return;
    state.usersTotal = data.total;
    state.usersItems = resetPage ? data.items : (state.usersItems || []).concat(data.items);
    renderUsersTable(box, data.total);
  } catch (e) {
    if (seq === state.usersReq) box.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}
function moreUsers() {
  state.usersPage++;
  searchUsers(false);
}
async function openProfile(id) {
  const seq = ++state.profileReq;
  try {
    const p = await api(`/api/users/${encodeURIComponent(id)}`);
    if (seq !== state.profileReq || state.tab !== 'users') return;
    state.profile = p;
    renderProfile($('#admin-content'));
  } catch (e) {
    if (seq !== state.profileReq) return;
    // 查不到就清空，别让上一个人的档案留在屏幕上（否则会误以为是同一个人）
    state.profile = null;
    const box = $('#admin-content');
    if (box) {
      box.innerHTML = `<a class="back-link" onclick="switchTab('users')">← 返回搜索结果</a>` +
        `<div class="empty">未找到 ${esc(id)} 的任何记录（该 ID 没有处罚、资历或股票数据）</div>`;
    }
    toast(e.message, 'err');
  }
}
function renderProfile(content) {
  const p = state.profile;
  const u = p.user || {};
  const s = p.stats || {};
  content.innerHTML = `
    <a class="back-link" onclick="switchTab('users')">← 返回搜索结果</a>
    <div class="profile-head">
      <div class="profile-avatar">${avatarHtml(u)}</div>
      <div>
        <div class="profile-name">${esc(u.username || (p.only_seniority ? '（该用户无处罚记录）' : '未知用户'))}</div>
        <div class="profile-id">${esc(u.discord_id ?? '')}</div>
        <div class="profile-stats">
          <span class="stat-chip">记录总数<b>${s.total ?? 0}</b></span>
          <span class="stat-chip">生效中<b style="color:var(--red)">${s.active ?? 0}</b></span>
          <span class="stat-chip">踢出<b>${s.kick ?? 0}</b></span>
          <span class="stat-chip">警告<b>${s.warn ?? 0}</b></span>
          <span class="stat-chip">禁言<b>${s.mute ?? 0}</b></span>
          <span class="stat-chip">拔除身份组<b>${s.unrole ?? 0}</b></span>
          <span class="stat-chip">自定义<b>${s.custom ?? 0}</b></span>
          ${u.first_seen_at ? `<span class="stat-chip">首次记录<b>${fmtTime(u.first_seen_at)}</b></span>` : ''}
        </div>
      </div>
    </div>
    <div class="timeline" id="profile-timeline"></div>`;
  const tl = $('#profile-timeline');
  if (!p.punishments.length) {
    tl.innerHTML = '<div class="empty">该用户没有任何处罚记录</div>';
    return;
  }
  tl.innerHTML = p.punishments.map((x) => {
    const st = x.eff_status ?? x.status;
    const extraInfo = st === 'ENDED'
      ? `<div class="tl-revoke">${fmtTime(x.ended_at)} 由 ${esc(x.ended_by_name ?? '未知')} 确认结束</div>`
      : st === 'AUTO_ENDED'
        ? `<div class="tl-revoke" style="color:var(--orange)">${fmtTime(x.expires_at)} 到期自动结束（无需确认）</div>`
        : st === 'EXPIRED'
          ? `<div class="tl-revoke" style="color:var(--orange)">${fmtTime(x.expires_at)} 已到期，等待管理员确认结束</div>`
          : st === 'REVOKED'
            ? `<div class="tl-revoke">${fmtTime(x.revoked_at)} 由 ${esc(x.revoked_by_name ?? '未知')} 撤销${x.revoked_reason ? '，理由：' + esc(x.revoked_reason) : ''}</div>`
            : (x.expires_at ? `<div class="tl-revoke" style="color:var(--text-dim)">到期时间：${fmtTime(x.expires_at)}</div>` : '');
    return `
      <div class="tl-item">
        <div class="tl-card">
          <div class="tl-top">
            ${itemsBadges(x.items)} ${statusBadge(st)}
            <span class="tl-time">${fmtTime(x.created_at)} · 由 ${esc(x.moderator_name)} 记录</span>
          </div>
          <div class="tl-reason reason-clamp" data-tip="${esc(x.reason)}" onclick="openPunishDetail(${x.id})" style="cursor:pointer">原因：${esc(x.reason)}</div>
          ${extraInfo}
        </div>
      </div>`;
  }).join('');
}

// ============ Tab: 处罚记录 ============
function renderRecordsTab(content) {
  content.innerHTML = `
    <div class="tab-head">
      <h2 class="tab-title">处罚记录</h2>
      <button class="btn" onclick="openAddModal()">+ 新增处罚</button>
    </div>
    <div class="filters">
      <select id="f-type" onchange="applyRecordsFilter()">
        <option value="">全部类型</option>
        <option value="KICK">踢出</option>
        <option value="WARN">警告</option>
        <option value="MUTE">禁言</option>
        <option value="UNROLE">拔除身份组</option>
        <option value="CUSTOM">自定义</option>
      </select>
      <select id="f-status" onchange="applyRecordsFilter()">
        <option value="">全部状态</option>
        <option value="ACTIVE">生效中</option>
        <option value="AUTO_ENDED">已自动结束</option>
        <option value="ENDED">已结束</option>
        <option value="REVOKED">已撤销</option>
      </select>
      <input id="f-q" type="text" placeholder="搜索用户名 / ID…" value="${esc(state.recordsFilter.q)}">
      <button class="btn btn-ghost" onclick="applyRecordsFilter()">筛选</button>
    </div>
    <div id="records-list"><div class="empty">加载中…</div></div>`;
  $('#f-q').addEventListener('keydown', (e) => { if (e.key === 'Enter') applyRecordsFilter(); });
  loadRecords();
}
function applyRecordsFilter() {
  state.recordsPage = 1;
  state.recordsItems = [];
  state.recordsFilter = {
    type: $('#f-type').value,
    status: $('#f-status').value,
    q: $('#f-q').value.trim(),
  };
  loadRecords(false);
}
function renderRecordsTable(box, total) {
  const items = state.recordsItems || [];
  if (items.length === 0) { box.innerHTML = '<div class="empty">暂无处罚记录</div>'; return; }
  const isOwner = state.me.moderator.role === 'owner';
  box.innerHTML = `
    <div class="table-wrap"><table class="records-table">
      <colgroup>
        <col style="width:120px"><col style="width:150px"><col style="width:130px"><col><col style="width:92px"><col style="width:92px"><col style="width:160px">
      </colgroup>
      <thead><tr>
        <th>时间</th><th>用户</th><th>类型</th><th>原因</th><th>操作人</th><th>状态</th><th style="text-align:right">操作</th>
      </tr></thead>
      <tbody>${items.map((x) => `
        <tr>
          <td style="white-space:nowrap">${fmtTime(x.created_at)}</td>
          <td><span class="avatar">${avatarHtml(x)}</span>${esc(x.user_name)}<div class="mono">${esc(x.user_id)}</div></td>
          <td>${itemsBadges(x.items)}</td>
          <td><div class="reason-clamp" data-tip="${esc(x.reason)}" onclick="event.stopPropagation();openPunishDetail(${x.id})" style="cursor:pointer">${esc(x.reason)}</div>${x.status === 'REVOKED' ? `<div class="mono" style="color:var(--green)">撤销：${esc(x.revoked_reason ?? '')}</div>` : ''}</td>
          <td>${esc(x.moderator_name)}</td>
          <td style="white-space:nowrap">${statusBadge(x.eff_status ?? x.status)}<div class="mono">${x.expires_at ? '到期 ' + fmtTime(x.expires_at) : ''}</div></td>
          <td>
            <div class="row-actions">
              ${x.eff_status === 'ACTIVE' && !x.expires_at ? `<button class="btn btn-success btn-sm" onclick="submitEnd(${x.id})" title="确认永久处罚已结束">确认结束</button>` : ''}
              ${x.eff_status === 'ACTIVE' ? `<button class="btn btn-success btn-sm" onclick="openRevokeModal(${x.id})">撤销</button>` : ''}
              ${isOwner ? `<button class="btn btn-danger btn-sm" onclick="delRecord(${x.id})">删除</button>` : ''}
            </div>
          </td>
        </tr>`).join('')}
      </tbody>
    </table></div>
    ${state.recordsPage * 20 < total ? `<button class="btn load-more" onclick="moreRecords()">加载更多（${total - state.recordsPage * 20} 条）</button>` : ''}`;
}
async function loadRecords(append = false) {
  const box = $('#records-list');
  if (!box) return;
  const seq = ++state.recordsReq;
  if (!append) box.innerHTML = '<div class="empty">加载中…</div>';
  try {
    const f = state.recordsFilter;
    const qs = new URLSearchParams({
      page: String(state.recordsPage),
      ...(f.type && { type: f.type }),
      ...(f.status && { status: f.status }),
      ...(f.q && { q: f.q }),
    });
    const data = await api(`/api/punishments?${qs}`);
    if (seq !== state.recordsReq) return;
    state.recordsTotal = data.total;
    state.recordsItems = append ? (state.recordsItems || []).concat(data.items) : data.items;
    renderRecordsTable(box, data.total);
  } catch (e) {
    if (seq === state.recordsReq) box.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}
function moreRecords() { state.recordsPage++; loadRecords(true); }

function openAddModal() {
  openModal(`
    <h3>+ 新增处罚</h3>
    <div class="form-hint" style="margin-bottom:10px">提示：网页端新增仅做记录登记，不会实际在 Discord 执行；如需真实处罚（封禁/踢出/禁言等）请使用 /处罚 指令。</div>
    <div class="form-group"><label>用户标识 *（Discord 数字 ID 或用户名均可）</label>
      <input id="m-user-id" placeholder="如 123456789012345678 或 xiaoming">
    </div>
    <div class="form-group"><label>用户名 *</label>
      <input id="m-user-name" placeholder="记录时的用户名（快照保存）">
    </div>
    <div class="form-group"><label>处罚项 *（可多选叠加，每项填时长）</label>
      <div id="m-items"></div>
      <button class="btn btn-ghost btn-sm" onclick="addItemRow()" style="margin-top:8px">+ 添加处罚项</button>
    </div>
    <div class="form-group"><label>原因 *</label>
      <textarea id="m-reason" placeholder="详细说明处罚原因…"></textarea>
    </div>
    <div class="modal-actions">
      <button class="btn btn-ghost" onclick="closeModal()">取消</button>
      <button class="btn" onclick="submitAdd()">提交</button>
    </div>`);
  addItemRow();
}
function addItemRow() {
  const wrap = $('#m-items');
  const row = document.createElement('div');
  row.className = 'item-row';
  row.innerHTML = `
    <select class="i-type" onchange="onItemTypeChange(this)">
      <option value="KICK">踢出</option>
      <option value="WARN">警告</option>
      <option value="MUTE">禁言</option>
      <option value="UNROLE">拔除身份组</option>
      <option value="CUSTOM">自定义</option>
    </select>
    <input class="i-label" type="text" placeholder="自定义类型名称" style="display:none;flex:1.2">
    <input class="i-duration" type="number" min="1" placeholder="时长">
    <select class="i-unit">
      <option value="">时长单位</option>
      <option value="MINUTE">分钟</option>
      <option value="HOUR">小时</option>
      <option value="DAY">天</option>
      <option value="PERMANENT">永久</option>
    </select>
    <button class="btn btn-danger btn-sm" onclick="removeItemRow(this)">×</button>
    <div class="i-unrole-fields" style="display:none;flex-basis:100%;gap:6px;margin-top:6px">
      <input class="i-role" type="text" placeholder="要拔除的身份组 ID（可留空用默认）">
      <input class="i-grant-role" type="text" placeholder="违例者身份组 ID（可留空用默认）">
    </div>`;
  wrap.appendChild(row);
}
/** 选择自定义/拔除身份组时显示对应输入框 */
function onItemTypeChange(select) {
  const row = select.closest('.item-row');
  const val = select.value;
  row.querySelector('.i-label').style.display = val === 'CUSTOM' ? '' : 'none';
  row.querySelector('.i-unrole-fields').style.display = val === 'UNROLE' ? 'flex' : 'none';
}
function removeItemRow(btn) {
  const rows = document.querySelectorAll('#m-items .item-row');
  if (rows.length <= 1) { toast('至少保留一个处罚项', 'err'); return; }
  btn.closest('.item-row').remove();
}
async function submitAdd() {
  const userId = $('#m-user-id').value.trim();
  const userName = $('#m-user-name').value.trim();
  const reason = $('#m-reason').value.trim();
  if (!userId || !userName || !reason) { toast('请填写完整（ID、用户名、原因）', 'err'); return; }

  const items = [];
  for (const row of document.querySelectorAll('#m-items .item-row')) {
    const type = row.querySelector('.i-type').value;
    const durationRaw = row.querySelector('.i-duration').value;
    const unit = row.querySelector('.i-unit').value;
    const label = row.querySelector('.i-label').value.trim();
    if (type === 'CUSTOM' && !label) { toast('请填写自定义处罚类型的名称', 'err'); return; }
    const item = { type, label: label || null, duration: null, unit: null };
    if (unit === 'PERMANENT') {
      item.unit = 'PERMANENT';
    } else if (unit) {
      const duration = parseInt(durationRaw, 10);
      if (!Number.isInteger(duration) || duration <= 0) { toast('时长必须为正整数', 'err'); return; }
      item.duration = duration;
      item.unit = unit;
    } else if (type === 'MUTE' || type === 'UNROLE') {
      toast(`${TYPE_META[type].label}必须填写时长或选择"永久"`, 'err');
      return;
    }
    if (type === 'UNROLE') {
      item.role_id = row.querySelector('.i-role').value.trim() || null;
      item.grant_role_id = row.querySelector('.i-grant-role').value.trim() || null;
    }
    items.push(item);
  }
  if (state.busy) return;
  state.busy = true;
  try {
    await api('/api/punishments', { method: 'POST', body: JSON.stringify({ user_id: userId, user_name: userName, reason, items }) });
    closeModal();
    toast('处罚记录已创建（仅登记），管理频道已通知', 'ok');
    state.recordsPage = 1;
    state.recordsItems = [];
    loadRecords(false);
  } catch (e) { toast(e.message, 'err'); } finally { state.busy = false; }
}

/** 确认处罚结束（任意管理员） */
async function submitEnd(id) {
  if (!confirm(`确认这条处罚记录 #${id} 已结束（权限已恢复）？`)) return;
  if (state.busy) return; state.busy = true;
  try {
    await api(`/api/punishments/${id}/end`, { method: 'POST' });
    toast('已确认结束，管理频道已通知', 'ok');
    state.recordsPage = 1; state.recordsItems = [];
    loadRecords(false);
    if (state.profile) openProfile(state.profile.user?.discord_id);
  } catch (e) { toast(e.message, 'err'); } finally { state.busy = false; }
}

function openRevokeModal(id) {
  openModal(`
    <h3>撤销处罚 #${id}</h3>
    <div class="form-group"><label>撤销理由 *</label>
      <textarea id="m-rev-reason" placeholder="如：误判 / 已沟通和解…"></textarea>
    </div>
    <div class="modal-actions">
      <button class="btn btn-ghost" onclick="closeModal()">取消</button>
      <button class="btn btn-success" onclick="submitRevoke(${id})">确认撤销</button>
    </div>`);
}
async function submitRevoke(id) {
  const reason = $('#m-rev-reason').value.trim();
  if (!reason) { toast('请填写撤销理由', 'err'); return; }
  if (state.busy) return; state.busy = true;
  try {
    await api(`/api/punishments/${id}/revoke`, { method: 'POST', body: JSON.stringify({ reason }) });
    closeModal();
    toast('已撤销，管理频道已通知', 'ok');
    state.recordsPage = 1; state.recordsItems = [];
    loadRecords(false);
    if (state.profile) openProfile(state.profile.user?.discord_id);
  } catch (e) { toast(e.message, 'err'); } finally { state.busy = false; }
}
async function delRecord(id) {
  if (!confirm(`确定物理删除处罚记录 #${id}？此操作不可恢复。`)) return;
  if (state.busy) return; state.busy = true;
  try {
    await api(`/api/punishments/${id}`, { method: 'DELETE' });
    toast('已删除', 'ok');
    state.recordsPage = 1; state.recordsItems = [];
    loadRecords(false);
  } catch (e) { toast(e.message, 'err'); } finally { state.busy = false; }
}

// ============ Tab: 管理员 ============
async function renderModsTab(content) {
  const isOwner = state.me.moderator.role === 'owner';
  content.innerHTML = `
    <div class="tab-head"><h2 class="tab-title">管理员白名单</h2></div>
    ${isOwner
      ? `<div class="table-wrap" style="margin-bottom:16px"><table>
           <thead><tr><th>用户名</th><th>ID</th><th>角色</th><th>添加时间</th><th style="text-align:right">操作</th></tr></thead>
           <tbody id="mods-body"><tr><td colspan="5" class="empty">加载中…</td></tr></tbody>
         </table></div>
         <div class="tab-head"><h3 style="font-size:15px">添加管理员</h3></div>
         <div class="filters">
           <input id="m-add-id" placeholder="Discord ID *" style="flex:2">
           <input id="m-add-name" placeholder="用户名（可选）" style="flex:2">
           <button class="btn" onclick="submitAddMod()">添加</button>
         </div>`
      : `<div class="empty">仅 owner 可管理白名单（当前登录角色：${ROLE_META[state.me.moderator.role]?.label ?? state.me.moderator.role}）</div>`}`;
  if (!isOwner) return;
  try {
    const data = await api('/api/moderators');
    const me = state.me.moderator;
    $('#mods-body').innerHTML = data.items.map((m) => {
      const role = ROLE_META[m.role] ?? { label: m.role, cls: '' };
      return `
        <tr>
          <td>${esc(m.username)}${m.discord_id === me.discord_id ? ' <span class="mono">(你)</span>' : ''}</td>
          <td class="mono">${esc(m.discord_id)}</td>
          <td><span class="role-badge ${role.cls}">${role.label}</span></td>
          <td>${fmtTime(m.created_at)}</td>
          <td>
            <div class="row-actions">
              ${m.discord_id !== me.discord_id && m.role !== 'owner'
                ? `<button class="btn btn-danger btn-sm" data-mod-id="${esc(m.discord_id)}" data-mod-name="${esc(m.username)}">移除</button>`
                : '<span class="mono">—</span>'}
            </div>
          </td>
        </tr>`;
    }).join('');
    const modsBody = $('#mods-body');
    modsBody.querySelectorAll('button[data-mod-id]').forEach((btn) => {
      btn.addEventListener('click', () => removeMod(btn.dataset.modId, btn.dataset.modName));
    });
  } catch (e) {
    $('#mods-body').innerHTML = `<tr><td colspan="5" class="empty">${esc(e.message)}</td></tr>`;
  }
}
async function submitAddMod() {
  const body = {
    discord_id: $('#m-add-id').value.trim(),
    username: $('#m-add-name').value.trim(),
    role: 'admin',
  };
  if (!body.discord_id) { toast('请填写 Discord ID', 'err'); return; }
  if (state.busy) return; state.busy = true;
  try {
    await api('/api/moderators', { method: 'POST', body: JSON.stringify(body) });
    toast('已添加管理员', 'ok');
    renderModsTab($('#admin-content'));
  } catch (e) { toast(e.message, 'err'); } finally { state.busy = false; }
}
async function removeMod(id, name) {
  if (!confirm(`确定移除管理员 ${name}？其会话将立即失效。`)) return;
  try {
    await api(`/api/moderators/${id}`, { method: 'DELETE' });
    toast('已移除', 'ok');
    renderModsTab($('#admin-content'));
  } catch (e) { toast(e.message, 'err'); }
}

// ============ Tab: 操作日志 ============
async function renderAuditTab(content) {
  content.innerHTML = `
    <div class="tab-head"><h2 class="tab-title">操作日志</h2>
      <button class="btn btn-ghost btn-sm" onclick="loadAudit()">刷新</button>
    </div>
    <div id="audit-list"><div class="empty">加载中…</div></div>`;
  loadAudit();
}
function renderAuditList(box, total) {
  const items = state.auditItems || [];
  if (items.length === 0) { box.innerHTML = '<div class="empty">暂无操作记录</div>'; return; }
  box.innerHTML = items.map((a) => `
      <div class="ban-card" style="padding:12px 16px">
        <div class="avatar" style="width:36px;height:36px;font-size:15px">·</div>
        <div class="ban-main">
          <div><span class="ban-name" style="font-size:14px">${ACTION_LABEL[a.action] ?? esc(a.action)}</span>
            <span class="mono" style="margin-left:8px">${fmtTime(a.created_at)}</span></div>
          <div class="ban-reason">${esc(a.detail ?? '')}</div>
        </div>
        <div class="ban-right"><span class="ban-meta" style="font-size:12px">操作人：${esc(a.actor_name)}</span></div>
      </div>`).join('');
  if (state.auditPage * 20 < total) {
    box.innerHTML += `<button class="btn load-more" onclick="moreAudit()">加载更多（${total - state.auditPage * 20} 条）</button>`;
  }
}
async function loadAudit(append = false) {
  const box = $('#audit-list');
  if (!box) return;
  if (!append) { state.auditPage = 1; state.auditItems = []; }
  const seq = ++state.auditReq;
  if (!append) box.innerHTML = '<div class="empty">加载中…</div>';
  try {
    const data = await api(`/api/audit?page=${state.auditPage}`);
    if (seq !== state.auditReq) return;
    state.auditTotal = data.total;
    state.auditItems = append ? (state.auditItems || []).concat(data.items) : data.items;
    renderAuditList(box, data.total);
  } catch (e) {
    if (seq === state.auditReq) box.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}
function moreAudit() { state.auditPage++; loadAudit(true); }

// ============ Tab: 设置（owner）============
async function renderSettingsTab(content) {
  setTimeout(() => loadUsage(), 0);
  if (state.me.moderator.role !== 'owner') { content.innerHTML = '<div class="empty">仅所有者可配置</div>'; return; }
  content.innerHTML = `
    <div class="tab-head"><h2 class="tab-title">设置 · Bot 身份组配置</h2></div>
    <div class="empty" id="settings-loading">加载中…</div>
    <form id="settings-form" style="display:none; max-width:560px" onsubmit="return false"></form>
    <div class="sync-block">
      <div class="sync-title">Discord 指令同步</div>
      <div class="form-hint">把当前指令清单全量覆盖写入本服务器的 Discord 指令定义，并回读校验。改动指令参数或新增指令后点一次即可。</div>
      <div class="modal-actions" style="justify-content:flex-start">
        <button type="button" class="btn" id="cmd-sync-btn" onclick="syncBotCommands()">同步 Discord 指令</button>
      </div>
      <pre id="cmd-sync-out" class="sync-out" style="display:none"></pre>
    </div>
    <div id="usage-box"></div>
    <div id="llm-box"></div>
    <div id="claude-box"></div>`;
  try {
    const cfg = await api('/api/settings');
    renderLlmBox(cfg.llm || {});
    renderClaudeBox(cfg.claude || {});
    const form = $('#settings-form');
    form.innerHTML = `
      <div class="form-group"><label>管理身份组 ID（拥有者可执行 /处罚）</label>
        <input id="s-admin" placeholder="如 123456789012345678" value="${esc(cfg.admin_role_id ?? '')}"></div>
      <div class="form-group"><label>版主身份组 ID（拥有者可执行 /处罚）</label>
        <input id="s-mod" placeholder="如 123456789012345678" value="${esc(cfg.mod_role_id ?? '')}"></div>
      <div class="form-group"><label>要移除的身份组 ID（第 1 个，拔除身份组处罚默认移除）</label>
        <input id="s-unrole" placeholder="如 123456789012345678" value="${esc(cfg.unrole_role_id ?? '')}"></div>
      <div class="form-group"><label>要移除的身份组 ID（第 2 个，可留空）</label>
        <input id="s-unrole2" placeholder="如 123456789012345678（可留空）" value="${esc(cfg.unrole_role_id2 ?? '')}"></div>
      <div class="form-group"><label>违例者身份组 ID（拔除身份组处罚时自动添加）</label>
        <input id="s-violator" placeholder="如 123456789012345678" value="${esc(cfg.violator_role_id ?? '')}"></div>
      <div class="form-group"><label>申诉频道 ID（仅此频道可发起 /申诉）</label>
        <input id="s-appeal" placeholder="如 123456789012345678" value="${esc(cfg.appeal_channel_id ?? '')}"></div>
      <div class="form-group"><label>申诉资格身份组 ID（处罚时自动授予，申诉后/处罚失效时移除）</label>
        <input id="s-appeal-role" placeholder="如 123456789012345678" value="${esc(cfg.appeal_role_id ?? '')}"></div>
      <div class="form-group"><label>答疑区版主身份组 ID（可用 /处罚，但仅限 禁言 / 拔除身份组 / 警告）</label>
  <input id="s-qa" placeholder="如 123456789012345678（可留空）" value="${esc(cfg.qa_role_id ?? '')}"></div>
      <div class="form-group"><label>关闭股市身份组 ID（/关闭股市 成功后直发；配合 Discord 整合里限制该身份组不能用指令）</label>
  <input id="s-stock-close" placeholder="如 123456789012345678（可留空）" value="${esc(cfg.stock_close_role_id ?? '')}"></div>
  <div class="form-group"><label>屎盆子头衔身份组 ID（屎盆子道具：给目标扣上该头衔身份组 10 分钟，期间不可脱下）</label>
        <input id="s-bad-title" placeholder="如 123456789012345678（可留空）" value="${esc(cfg.bad_title_role_id ?? '')}"></div>
      <div class="form-group"><label>牛奶碗头衔身份组 ID（牛奶碗道具：给目标扣上该头衔身份组 10 分钟，期间不可脱下）</label>
        <input id="s-milk-title" placeholder="如 123456789012345678（可留空）" value="${esc(cfg.milk_title_role_id ?? '')}"></div>
      <div class="form-group"><label>留档频道 ID（处罚公示消息统一发到此频道）</label>
        <input id="s-archive" placeholder="如 123456789012345678（不填则发到指令所在频道）" value="${esc(cfg.archive_channel_id ?? '')}"></div>
      <div class="form-group"><label>建仓 / 结算限速带：时段（分钟）与次数（每人，两指令共享额度）</label>
        <div style="display:flex;gap:8px;align-items:center">
          <input id="s-trade-window" type="number" min="1" max="1440" step="1" placeholder="时段（分钟）" value="${esc(cfg.stock_trade_rate_window ?? '10')}" style="width:180px">
          <span>分钟内最多</span>
          <input id="s-trade-limit" type="number" min="0" max="100000" step="1" placeholder="次数" value="${esc(cfg.stock_trade_rate_limit ?? '6')}" style="width:150px">
          <span>次</span>
        </div>
      </div>
      <div class="form-hint">限速带只作用于 /股票建仓 与 /股票结算（两条指令共享额度，管理员和所有者不受影响）；时段 1-1440 分钟，次数填 0 表示关闭限速。仅在达到上限时提示。</div>
      <div class="form-hint">填写 Discord 身份组 ID（纯数字），留空表示不设置。保存后 Bot 立即同步生效。</div>
      <div class="modal-actions"><button type="button" class="btn" onclick="saveSettings()">保存配置</button></div>`;
    $('#settings-loading').style.display = 'none';
    form.style.display = 'block';
  } catch (e) {
    $('#settings-loading').textContent = '加载失败：' + e.message;
  }
}
async function saveSettings() {
  const body = {
    admin_role_id: $('#s-admin').value.trim(),
    mod_role_id: $('#s-mod').value.trim(),
    unrole_role_id: $('#s-unrole').value.trim(),
    unrole_role_id2: $('#s-unrole2').value.trim(),
    violator_role_id: $('#s-violator').value.trim(),
    appeal_channel_id: $('#s-appeal').value.trim(),
    appeal_role_id: $('#s-appeal-role').value.trim(),
    archive_channel_id: $('#s-archive').value.trim(),
    qa_role_id: $('#s-qa').value.trim(),
    stock_close_role_id: $('#s-stock-close').value.trim(),
    bad_title_role_id: ($('#s-bad-title') ? $('#s-bad-title').value.trim() : ''),
    milk_title_role_id: ($('#s-milk-title') ? $('#s-milk-title').value.trim() : ''),
    stock_trade_rate_window: (($('#s-trade-window') || {}).value || '').trim(),
    stock_trade_rate_limit: (($('#s-trade-limit') || {}).value || '').trim(),
  };
  try {
    await api('/api/settings', { method: 'PUT', body: JSON.stringify(body) });
    toast('配置已保存，Bot 已同步生效', 'ok');
  } catch (e) { toast('保存失败：' + e.message, 'err'); }
}

// ---------- AI改写（大模型）设置：位于「用量自检（D1）」下方 ----------
function renderLlmBox(llm) {
  const box = document.getElementById('llm-box');
  if (!box) return;
  const cfg = llm || {};
  const keyHint = cfg.api_key_set ? '已保存（' + esc(cfg.api_key_hint || '') + '），留空不修改' : 'DeepSeek API Key（sk-...）';
  box.innerHTML = `
    <div class="tab-head" style="margin-top:22px"><h3 style="font-size:15px">AI改写（大模型）</h3></div>
    <div class="filters" style="align-items:center;gap:8px;flex-wrap:wrap">
      <label class="check-opt"><input type="checkbox" id="llm-longyu-enabled" ${cfg.longyu_enabled ? 'checked' : ''}> 启用龙语改写</label>
      <label class="check-opt"><input type="checkbox" id="llm-yubagu-enabled" ${cfg.yubagu_enabled ? 'checked' : ''}> 启用鱼八股改写</label>
      <label class="check-opt"><input type="checkbox" id="llm-doubao-enabled" ${cfg.doubao_enabled ? 'checked' : ''}> 启用豆包腔改写</label>
      <input id="llm-base" placeholder="API Base URL" value="${esc(cfg.base_url || 'https://api.deepseek.com/v1')}" style="min-width:230px">
      <input id="llm-model" placeholder="模型名" value="${esc(cfg.model || 'deepseek-chat')}" style="width:160px">
    </div>
    <div class="filters" style="align-items:center;gap:8px;margin-top:8px">
      <input id="llm-key" type="password" autocomplete="off" placeholder="${keyHint}" style="min-width:320px">
    </div>
    <div class="form-hint">开启后，被转发的成员消息会调用大模型（OpenAI 兼容接口）。GPT翻译器 走「龙语」提示词，Deepseek翻译器 走「鱼八股」提示词，豆包翻译器 走「豆包腔」提示词，可分别开关；原文超过 200 字直接替换为「[原文太长]」。未配置 API Key 或对应风格关闭时后台不会改写消息，也不会删除原消息。</div>
    <div class="form-group" style="margin-top:10px"><label>GPT 改写提示词（龙语改写）</label>
      <textarea id="llm-longyu-prompt" rows="10" style="width:100%;font-family:monospace;font-size:12px">${esc(cfg.longyu_prompt || '')}</textarea></div>
    <div class="form-group" style="margin-top:10px"><label>DeepSeek 改写提示词（鱼八股改写）</label>
      <textarea id="llm-yubagu-prompt" rows="10" style="width:100%;font-family:monospace;font-size:12px">${esc(cfg.yubagu_prompt || '')}</textarea></div>
    <div class="form-group" style="margin-top:10px"><label>豆包 改写提示词（豆包腔改写）</label>
      <textarea id="llm-doubao-prompt" rows="10" style="width:100%;font-family:monospace;font-size:12px">${esc(cfg.doubao_prompt || '')}</textarea></div>
    <div class="form-actions"><button type="button" class="btn" onclick="saveLlmConfig()">保存 AI改写设置</button></div>
  `;
}
async function saveLlmConfig() {
  const body = {
    llm_longyu_enabled: ($('#llm-longyu-enabled') && $('#llm-longyu-enabled').checked) ? 1 : 0,
    llm_yubagu_enabled: ($('#llm-yubagu-enabled') && $('#llm-yubagu-enabled').checked) ? 1 : 0,
    llm_doubao_enabled: ($('#llm-doubao-enabled') && $('#llm-doubao-enabled').checked) ? 1 : 0,
    llm_base_url: $('#llm-base').value.trim(),
    llm_model: $('#llm-model').value.trim(),
    llm_longyu_prompt: ($('#llm-longyu-prompt') && $('#llm-longyu-prompt').value) || '',
    llm_yubagu_prompt: ($('#llm-yubagu-prompt') && $('#llm-yubagu-prompt').value) || '',
    llm_doubao_prompt: ($('#llm-doubao-prompt') && $('#llm-doubao-prompt').value) || '',
  };
  const key = ($('#llm-key').value || '').trim();
  if (key) body.llm_api_key = key;   // 留空 = 不修改已有 Key
  try {
    await api('/api/settings', { method: 'PUT', body: JSON.stringify(body) });
    toast('AI改写设置已保存', 'ok');
    const cfg = await api('/api/settings');
    renderLlmBox(cfg.llm || {});
  } catch (e) { toast('保存失败：' + e.message, 'err'); }
}

// ---------- Claude翻译器：中文检测规则（位于 AI改写 设置下方） ----------
function renderClaudeBox(cfg) {
  const box = document.getElementById('claude-box');
  if (!box) return;
  const c = cfg || {};
  box.innerHTML = `
    <div class="tab-head" style="margin-top:22px"><h3 style="font-size:15px">Claude翻译器（中文检测规则）</h3></div>
    <div class="filters" style="align-items:center;gap:14px;flex-wrap:wrap">
      <label class="check-opt"><input type="checkbox" id="claude-simp" ${c.simp !== false ? 'checked' : ''}> 简体中文</label>
      <label class="check-opt"><input type="checkbox" id="claude-trad" ${c.trad !== false ? 'checked' : ''}> 繁体中文</label>
      <label class="check-opt"><input type="checkbox" id="claude-punct" ${c.punct !== false ? 'checked' : ''}> 中文标点</label>
    </div>
    <div class="form-hint" style="margin-top:6px">被施法者发言命中任意一个已开启的检测（或下面自定义正则）时，这条消息会被替换为「Your account has been suspended」。</div>
    <div class="form-group" style="margin-top:8px"><label>自定义关键词正则（一行一条，留空 = 不启用）</label>
      <textarea id="claude-regex" rows="3" placeholder="例如：抽象|热梗|哈哈" style="width:100%;font-family:monospace">${esc(c.regex || '')}</textarea></div>
    <div class="form-actions"><button type="button" class="btn" onclick="saveClaudeConfig()">保存 Claude 检测规则</button></div>
    <div class="form-hint">简体中文：常用简体专用字；繁体中文：常用繁体专用字；中文标点：，。！？；：、（）【】《》「」等。只含共用字（如「你好」）且不含繁体专用字时按简体处理。</div>
  `;
}
async function saveClaudeConfig() {
  const body = {
    claude_simp: ($('#claude-simp') && $('#claude-simp').checked) ? 1 : 0,
    claude_trad: ($('#claude-trad') && $('#claude-trad').checked) ? 1 : 0,
    claude_punct: ($('#claude-punct') && $('#claude-punct').checked) ? 1 : 0,
    claude_regex: ($('#claude-regex') && $('#claude-regex').value) || '',
  };
  try {
    await api('/api/settings', { method: 'PUT', body: JSON.stringify(body) });
    toast('Claude 检测规则已保存', 'ok');
    const cfg = await api('/api/settings');
    renderClaudeBox(cfg.claude || {});
  } catch (e) { toast('保存失败：' + e.message, 'err'); }
}

// 设置页：同步 Discord 指令（等价于访问 /api/bot/setup）
async function syncBotCommands() {
  const btn = $('#cmd-sync-btn');
  const out = $('#cmd-sync-out');
  if (!btn || !out) return;
  btn.disabled = true;
  btn.textContent = '同步中…';
  out.style.display = 'none';
  try {
    const r = await api('/api/bot/setup');
    const ok = !!(r.ok && r.commandOk && r.commandsSynced && r.endpointOk);
    const lines = [];
    lines.push(ok ? '结果：同步成功' : '结果：同步失败');
    lines.push(`写入指令：${r.commandOk ? '成功' : '失败'}`);
    lines.push(`回读校验：${r.commandsSynced ? '已同步' : '未同步'}`);
    lines.push(`交互端点：${r.endpointOk ? '已设置' : '设置失败'}`);
    if ((r.missingCommands || []).length) lines.push(`缺少指令：${r.missingCommands.join('、')}`);
    if ((r.commands || []).length) lines.push(`Discord 现有指令（${r.commands.length}）：${r.commands.map((c) => c.name).join('、')}`);
    if (r.commandError) lines.push('写入错误：' + (typeof r.commandError === 'string' ? r.commandError : JSON.stringify(r.commandError)));
    if (r.commandVerifyError) lines.push('校验错误：' + r.commandVerifyError);
    if (r.endpointError) lines.push('端点错误：' + r.endpointError);
    out.textContent = lines.join('\n');
    out.className = 'sync-out ' + (ok ? 'ok' : 'err');
    out.style.display = 'block';
    toast(ok ? '指令已同步到 Discord' : '指令同步失败，详情见下方', ok ? 'ok' : 'err');
  } catch (e) {
    out.textContent = '同步失败：' + e.message;
    out.className = 'sync-out err';
    out.style.display = 'block';
    toast('同步失败：' + e.message, 'err');
  } finally {
    btn.disabled = false;
    btn.textContent = '同步 Discord 指令';
  }
}

// ============ Tab: 资历（owner）============
// ---------- 抽奖奖品：高级模式（饼图 + 百分比 + 即时改权重） ----------
// 暖色系配色，循环使用；不使用蓝紫
const PIE_COLORS = ['#7d7838', '#a8622f', '#6d7a38', '#a89340', '#9c862f', '#b3a96b', '#8a5a3c', '#c27a4a', '#5f6b3a', '#d0b45a', '#7a4f2e', '#b98b4e'];

// ---------- 抽奖双奖池：资历奖池 / 鸡屎奖池 ----------
function currentPrizes() {
  return (state.prizePool === 'JISHI' ? state.jishiPrizes : state.seniorityPrizes) || [];
}
function setCurrentPrizes(list) {
  if (state.prizePool === 'JISHI') state.jishiPrizes = list; else state.seniorityPrizes = list;
}
function prizePoolName() {
  return state.prizePool === 'JISHI' ? '鸡屎奖池' : '资历奖池';
}
function renderPrizePoolArea() {
  const title = $('#pz-title'); if (title) title.textContent = '抽奖奖品（' + prizePoolName() + '）';
  const btn = $('#pz-pool-toggle'); if (btn) btn.textContent = state.prizePool === 'JISHI' ? '返回原有奖池' : '鸡屎奖池';
  const hint = $('#pz-pool-hint');
  if (hint) hint.textContent = state.prizePool === 'JISHI'
    ? '当前：鸡屎奖池 —— 每次抽奖消耗 1 斤鸡屎（用法：/抽奖 消耗:鸡屎 数量:N）；奖品配置与资历奖池相同。'
    : '当前：资历奖池 —— 每次抽奖消耗「每次抽奖消耗」里配置的资历（用法：/抽奖 消耗:资历 数量:N）。';
  const box = $('#pz-table'); if (box) box.innerHTML = prizeRowsHtml();
  renderPrizeAdvanced();
}
function togglePrizePool() {
  state.prizePool = state.prizePool === 'JISHI' ? 'ZILI' : 'JISHI';
  state.seniorityPrizeEditId = null;
  state.prizeAdvWeights = null;
  ['pz-name', 'pz-role', 'pz-weight', 'pz-duration', 'pz-jishi'].forEach((id) => { const el = document.getElementById(id); if (el) el.value = ''; });
  renderPrizePoolArea();
  toast(state.prizePool === 'JISHI' ? '已进入鸡屎奖池（每抽消耗 1 斤鸡屎）' : '已返回原有资历奖池', '');
}

function prizeAdvancedList() {
  return currentPrizes().filter((p) => !!p.enabled);
}

function prizeAdvancedWeights() {
  if (!state.prizeAdvWeights) state.prizeAdvWeights = {};
  for (const p of prizeAdvancedList()) {
    if (state.prizeAdvWeights[p.id] == null) state.prizeAdvWeights[p.id] = Math.max(0, parseInt(p.weight, 10) || 0);
  }
  return state.prizeAdvWeights;
}

function prizePieSvg(entries, size) {
  const r = size / 2;
  const total = entries.reduce((a, e) => a + e.value, 0);
  if (!entries.length) return '<div class="empty">暂无参与抽奖的奖品</div>';
  if (total <= 0) {
    // 权重全为 0：实际抽取为等概率
    const n = entries.length;
    const parts = [];
    let start = -Math.PI / 2;
    entries.forEach((e, i) => {
      const angle = (2 * Math.PI) / n;
      const end = start + angle;
      parts.push(pieSlicePath(r, r, r, start, end, PIE_COLORS[i % PIE_COLORS.length], e.pct));
      start = end;
    });
    return `<svg class="pz-pie" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="抽奖奖品概率饼图">${parts.join('')}</svg>`;
  }
  const visible = entries.filter((e) => e.value > 0);
  if (visible.length === 1) {
    const only = visible[0];
    return `<svg class="pz-pie" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="抽奖奖品概率饼图"><circle cx="${r}" cy="${r}" r="${r}" fill="${only.color}"><title>${esc(only.pct)}</title></circle></svg>`;
  }
  const parts = [];
  let start = -Math.PI / 2;
  for (const e of visible) {
    const angle = (e.value / total) * 2 * Math.PI;
    const end = start + angle;
    parts.push(pieSlicePath(r, r, r, start, end, e.color, e.pct));
    start = end;
  }
  return `<svg class="pz-pie" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="抽奖奖品概率饼图">${parts.join('')}</svg>`;
}

function pieSlicePath(cx, cy, r, start, end, color, pct) {
  const x1 = cx + r * Math.cos(start);
  const y1 = cy + r * Math.sin(start);
  const x2 = cx + r * Math.cos(end);
  const y2 = cy + r * Math.sin(end);
  const large = end - start > Math.PI ? 1 : 0;
  const d = `M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
  return `<path d="${d}" fill="${color}" stroke="#faf8ec" stroke-width="1"><title>${esc(pct)}</title></path>`;
}

function prizeAdvancedEntries() {
  const weights = prizeAdvancedWeights();
  const list = prizeAdvancedList();
  const total = list.reduce((a, p) => a + Math.max(0, weights[p.id] || 0), 0);
  return {
    total,
    entries: list.map((p, i) => {
      const value = Math.max(0, weights[p.id] || 0);
      const pct = total <= 0 ? (100 / Math.max(1, list.length)).toFixed(2) + '%' : ((value / total) * 100).toFixed(2) + '%';
      return { id: p.id, name: p.name || '（未命名）', value, pct, color: PIE_COLORS[i % PIE_COLORS.length] };
    }),
  };
}

function renderPrizeAdvanced() {
  const box = $('#pz-advanced');
  if (!box) return;
  if (!state.prizeAdvanced) { box.style.display = 'none'; box.innerHTML = ''; return; }
  box.style.display = 'block';
  const all = currentPrizes();
  const { entries } = prizeAdvancedEntries();
  const skipped = all.length - prizeAdvancedList().length;
  const rows = entries.map((e) => `
    <tr>
      <td><span class="pz-chip" style="background:${e.color}"></span>${esc(e.name)}</td>
      <td><input type="number" min="0" step="1" value="${e.value}" data-pz-weight="${e.id}" oninput="onPrizeWeightInput(${e.id}, this.value)" style="width:110px"></td>
      <td class="mono" id="pz-pct-${e.id}">${e.pct}</td>
    </tr>`).join('');
  box.innerHTML = `
    <div class="pz-adv">
      <div class="pz-adv-chart" id="pz-pie-box">${prizePieSvg(entries, 220)}</div>
      <div class="pz-adv-side">
        <div class="table-wrap"><table>
          <thead><tr><th>奖品</th><th style="width:120px">权重</th><th style="width:90px">概率</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="3" class="empty">暂无参与抽奖的奖品</td></tr>'}</tbody>
        </table></div>
        <div class="form-hint" style="margin-top:8px">仅统计「参与抽奖」的奖品${skipped > 0 ? `（已排除 ${skipped} 个未参与）` : ''}。直接改权重，左侧饼图与概率即时变化；确认后点「保存权重」生效。</div>
        <div class="form-hint">权重全为 0 时按等概率抽取；永久身份组若用户已拥有，抽中会自动重抽，饼图概率为未排除该情况前的理论值。</div>
        <div class="form-actions" style="margin-top:10px">
          <button class="btn" onclick="savePrizeWeights()">保存权重</button>
          <button class="btn btn-ghost" onclick="resetPrizeWeights()">还原</button>
        </div>
      </div>
    </div>`;
}

function updatePrizeAdvancedChart() {
  const { entries } = prizeAdvancedEntries();
  const pieBox = $('#pz-pie-box');
  if (pieBox) pieBox.innerHTML = prizePieSvg(entries, 220);
  for (const e of entries) {
    const cell = $('#pz-pct-' + e.id);
    if (cell) cell.textContent = e.pct;
  }
}

function togglePrizeAdvanced() {
  state.prizeAdvanced = !state.prizeAdvanced;
  if (state.prizeAdvanced) state.prizeAdvWeights = null;
  const btn = $('#pz-adv-toggle');
  if (btn) btn.textContent = state.prizeAdvanced ? '退出高级模式' : '高级模式';
  renderPrizeAdvanced();
}

function onPrizeWeightInput(id, raw) {
  const v = Math.max(0, Math.min(1000000, parseInt(raw, 10) || 0));
  prizeAdvancedWeights()[id] = v;
  updatePrizeAdvancedChart();
}

function resetPrizeWeights() {
  state.prizeAdvWeights = null;
  renderPrizeAdvanced();
  toast('已还原为当前保存的权重', 'ok');
}

async function savePrizeWeights() {
  const weights = prizeAdvancedWeights();
  const list = prizeAdvancedList().map((p) => ({ id: p.id, weight: Math.max(0, parseInt(weights[p.id], 10) || 0) }));
  if (!list.length) { toast('没有可保存的奖品', 'err'); return; }
  try {
    const r = await api('/api/seniority/prizes/weights', { method: 'PUT', body: JSON.stringify({ weights: list, pool: state.prizePool }) });
    if (r && Array.isArray(r.prizes)) setCurrentPrizes(r.prizes);
    const tbl = $('#pz-table');
    if (tbl) tbl.innerHTML = prizeRowsHtml();
    state.prizeAdvWeights = null;
    renderPrizeAdvanced();
    toast('权重已保存', 'ok');
  } catch (e) {
    toast('保存失败：' + e.message, 'err');
  }
}

function prizePropName(propId) {
  const prop = (state.propItems || []).find((x) => Number(x.id) === Number(propId));
  return prop ? prop.name : ('道具 #' + (propId == null ? '?' : propId));
}
function prizeRowsHtml() {
  const rows = currentPrizes().map((p) => {
    const isProp = p.prize_type === 'PROP';
    const reward = isProp ? ('道具：' + prizePropName(p.prop_id) + ' ×' + (p.prop_quantity || 1)) : (p.role_id ? p.role_id : '未中奖');
    return `
    <tr>
      <td>${esc(p.name)}</td>
      <td class="mono">${esc(reward)}</td>
      <td>${p.weight}</td>
      <td>${isProp ? '—' : (p.role_id ? fmtDurationHours(p.duration_minutes) : '—')}</td>
      <td>${(isProp || p.role_id) ? (p.announce ? '开启' : '关闭') : '—'}</td>
      <td>${p.enabled ? '参与' : '不参与'}</td>
      <td><div class="row-actions">
        <button class="btn btn-ghost btn-sm" onclick="editPrize(${p.id})">编辑</button>
        <button class="btn btn-danger btn-sm" onclick="delPrize(${p.id})">删除</button>
      </div></td>
    </tr>`;
  }).join('');
  return `<div class="table-wrap"><table>
    <thead><tr><th>名称</th><th>奖励</th><th>权重</th><th>时长</th><th>中奖公告</th><th>参与抽奖</th><th style="text-align:right">操作</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="7" class="empty">暂无奖品</td></tr>'}</tbody></table></div>`;
}
/** 商品末尾的身份组预览（仿 Discord 身份组提及胶囊；点击复制 <@&ID>） */
function rolePreviewHtml(roleId) {
  const id = roleId == null ? '' : String(roleId).trim();
  if (!id) return '<span class="mono">—</span>';
  return `<span class="shop-item-preview">预览：<button type="button" class="role-mention" data-role-id="${esc(id)}" title="身份组 ID：${esc(id)}（点击复制提及）">@身份组</button></span>`;
}
/** 分钟 → 小时显示（数据库仍存分钟） */
function fmtDurationHours(mins) {
  if (mins == null) return '永久';
  const h = mins / 60;
  const s = Number.isInteger(h) ? String(h) : h.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  return s + ' 小时';
}
function itemRowsHtml() {
  const rows = (state.seniorityItems || []).map((i) => {
    const isCard = i.item_type === 'INCOME_CARD';
    const isProp = i.item_type === 'PROP';
    return `
    <tr class="shop-item-row" data-item-id="${i.id}">
      <td class="drag-cell"><span class="shop-drag-handle" draggable="true" title="拖动排序" aria-label="拖动排序"></span></td>
      <td>${esc(i.name)}</td>
      <td>${isCard ? '延迟收益卡' : (isProp ? '道具' : '奖励身份组')}</td>
      <td>${i.price > 0 ? i.price + ' 资历' : ''}${i.price > 0 && i.jishi_price > 0 ? ' / ' : ''}${i.jishi_price > 0 ? stockFmt(i.jishi_price) + ' 斤鸡屎' : ''}${!(i.price > 0) && !(i.jishi_price > 0) ? '免费' : ''}</td>
      <td class="mono">${isCard ? '—' : (isProp ? ('道具：' + esc(prizePropName(i.prop_id)) + ' ×' + (i.prop_quantity || 1)) : (i.role_id ? esc(i.role_id) : '—'))}</td>
      <td>${isCard ? ('有效期 ' + (i.card_days > 0 ? i.card_days + ' 天' : '长期')) : (isProp ? '—' : fmtDurationHours(i.duration_minutes))}</td>
      <td>${i.per_user_limit == null ? '不限' : i.per_user_limit + (i.limit_reset_hours > 0 ? `（${i.limit_reset_hours}h刷新）` : '（终身）')}</td>
      <td>${i.stock == null ? '不限' : i.stock}</td>
      <td>${isCard ? (i.daily_income + ' / 天') : '—'}</td>
      <td>${i.announce ? '开启' : '关闭'}</td>
      <td>${i.enabled ? '已上架' : '已下架'}</td>
      <td>${(isCard || isProp) ? '—' : rolePreviewHtml(i.role_id)}</td>
      <td><div class="row-actions">
        <button class="btn btn-ghost btn-sm" onclick="restockItem(${i.id})">补货</button>
        <button class="btn btn-ghost btn-sm" onclick="editItem(${i.id})">编辑</button>
        <button class="btn btn-danger btn-sm" onclick="delItem(${i.id})">删除</button>
      </div></td>
    </tr>`;
  }).join('');
  return `<div class="table-wrap"><table>
    <thead><tr><th style="width:36px"></th><th>名称</th><th>类型</th><th>价格</th><th>身份组</th><th>时长</th><th>限购</th><th>库存</th><th>每日收益</th><th>购买公告</th><th>上架</th><th>预览</th><th style="text-align:right">操作</th></tr></thead>
    <tbody id="shop-items-body">${rows || '<tr><td colspan="13" class="empty">暂无商品</td></tr>'}</tbody></table></div>`;
}
/** 通用拖拽排序：只允许从 .shop-drag-handle 起拖，落位后自动保存
 *  cfg: { tbodyId, endpoint, idKey, onSaved(newList) }
 */
function bindSortDrag(cfg) {
  const tbody = document.getElementById(cfg.tbodyId);
  if (!tbody || tbody.dataset.dragBound === "1") return;
  tbody.dataset.dragBound = "1";
  let dragRow = null;
  let saving = false;
  const rowsSel = "tr.sort-row";
  const getOrder = () => Array.from(tbody.querySelectorAll(rowsSel)).map((tr) => Number(tr.dataset.rowId));
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  let originalOrder = getOrder();
  tbody.querySelectorAll(".shop-drag-handle").forEach((h) => {
    h.addEventListener("dragstart", (e) => {
      if (saving) { e.preventDefault(); return; }
      dragRow = h.closest(rowsSel);
      if (!dragRow) { e.preventDefault(); return; }
      dragRow.classList.add("dragging");
      try { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", dragRow.dataset.rowId); } catch { /* ignore */ }
    });
    h.addEventListener("dragend", async () => {
      if (!dragRow) return;
      dragRow.classList.remove("dragging");
      dragRow = null;
      const newOrder = getOrder();
      if (same(newOrder, originalOrder)) return;
      saving = true;
      document.body.style.cursor = "progress";
      try {
        const body = {};
        body[cfg.idKey || "ids"] = newOrder;
        const r = await api(cfg.endpoint, { method: "PUT", body: JSON.stringify(body) });
        originalOrder = newOrder.slice();
        if (cfg.onSaved) cfg.onSaved(r, newOrder);
        toast("排序已保存", "ok");
      } catch (e) {
        toast("排序保存失败：" + (e && e.message ? e.message : "未知错误"), "err");
        if (cfg.onFail) cfg.onFail();
      } finally {
        saving = false;
        document.body.style.cursor = "";
      }
    });
  });
  tbody.addEventListener("dragover", (e) => {
    if (!dragRow || saving) return;
    e.preventDefault();
    const target = e.target.closest(rowsSel);
    if (!target || target === dragRow) return;
    const rect = target.getBoundingClientRect();
    const after = (e.clientY - rect.top) > rect.height / 2;
    if (after) target.after(dragRow); else target.before(dragRow);
  });
  tbody.addEventListener("drop", (e) => { if (dragRow) e.preventDefault(); });
}

/** 板块股 / 股票商店 渲染后绑定拖拽（幂等，重复调用安全） */
function bindStockSortDrags() {
  bindSortDrag({
    tbodyId: "sector-body",
    endpoint: "/api/stock/sectors/reorder",
    idKey: "ids",
    onSaved: (r, ids) => {
      if (r && Array.isArray(r.sectors) && state.stock) {
        state.stock.sectors = r.sectors;
        state.stock.sectors = r.sectors.slice().sort((a, b) => (Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0)) || (Number(a.id) - Number(b.id)));
      }
    },
  });
  bindSortDrag({
    tbodyId: "stk-shop-body",
    endpoint: "/api/stock/shop/reorder",
    idKey: "ids",
    onSaved: (r) => { if (r && Array.isArray(r.items)) state.stockShopItems = r.items; },
    onFail: () => { const box = document.getElementById("stock-shop-box"); if (box) { box.innerHTML = stockShopHtml(); bindStockSortDrags(); } },
  });
}
/** 商店商品拖拽排序（原生 HTML5 DnD；仅从把手拖拽，拖放后自动保存） */
function bindShopDrag() {
  const tbody = document.getElementById('shop-items-body');
  if (!tbody) return;
  let dragRow = null;
  let saving = false;
  const getOrder = () => Array.from(tbody.querySelectorAll('tr.shop-item-row')).map((tr) => Number(tr.dataset.itemId));
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  let originalOrder = getOrder();
  tbody.querySelectorAll('.shop-drag-handle').forEach((h) => {
    h.addEventListener('dragstart', (e) => {
      if (saving) { e.preventDefault(); return; }
      dragRow = h.closest('tr.shop-item-row');
      if (!dragRow) { e.preventDefault(); return; }
      dragRow.classList.add('dragging');
      try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragRow.dataset.itemId); } catch { /* ignore */ }
    });
    h.addEventListener('dragend', async () => {
      if (!dragRow) return;
      dragRow.classList.remove('dragging');
      dragRow = null;
      const newOrder = getOrder();
      if (same(newOrder, originalOrder)) return;
      saving = true;
      document.body.style.cursor = 'progress';
      try {
        const r = await api('/api/seniority/shop/reorder', { method: 'PUT', body: JSON.stringify({ item_ids: newOrder }) });
        if (r && Array.isArray(r.items)) state.seniorityItems = r.items;
        originalOrder = newOrder.slice();
        toast('排序已保存', 'ok');
      } catch (e) {
        toast('排序保存失败：' + (e && e.message ? e.message : '未知错误'), 'err');
        renderSeniorityTab($('#admin-content'));
      } finally {
        saving = false;
        document.body.style.cursor = '';
      }
    });
  });
  tbody.addEventListener('dragover', (e) => {
    if (!dragRow || saving) return;
    e.preventDefault();
    const target = e.target.closest('tr.shop-item-row');
    if (!target || target === dragRow) return;
    const rect = target.getBoundingClientRect();
    const after = (e.clientY - rect.top) > rect.height / 2;
    if (after) target.after(dragRow); else target.before(dragRow);
  });
  tbody.addEventListener('drop', (e) => { if (dragRow) e.preventDefault(); });
}
/** UTC 毫秒 → 本地 datetime-local 字符串（YYYY-MM-DDTHH:mm）；空值返回 ''，避免显示 1970 */
function msToLocalInput(ms) {
  if (ms == null || ms === '') return '';
  const d = new Date(Number(ms));
  if (isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
/** 本地 datetime-local 字符串 → UTC 毫秒；空返回 null */
function localInputToMs(v) {
  if (!v) return null;
  const t = new Date(v).getTime();
  return Number.isFinite(t) ? t : null;
}
/** 活动状态：未配置/时间未设置/未开始/进行中/已结束 */
function checkinActivityStatus(cfg) {
  const reward = Number(cfg.activity_checkin_reward || 0);
  if (!reward) return '未配置（活动奖励为 0，不发放）';
  const s = cfg.activity_start, e = cfg.activity_end;
  if (s == null || e == null) return '时间未设置';
  const now = Date.now();
  if (now < Number(s)) return '未开始';
  if (now >= Number(e)) return '已结束';
  return '进行中';
}
/** 商品类型切换：延迟收益卡显示每日收益/有效期/结算文案，隐藏身份组/时长 */
function onItemTypeChangeShop() {
  const typeEl = $('#it-type');
  const type = typeEl ? typeEl.value : 'ROLE';
  const card = type === 'INCOME_CARD';
  const prop = type === 'PROP';
  const show = (id, v) => { const el = $('#' + id); if (el) el.style.display = v ? '' : 'none'; };
  show('it-role', !card && !prop);
  show('it-duration', !card && !prop);
  show('it-income', card);
  show('it-card-days', card);
  show('it-settle', card);
  show('it-card-hint', card);
  show('it-prop', prop);
  show('it-prop-qty', prop);
}
function onPrizeTypeChange() {
  const t = ($('#pz-type') && $('#pz-type').value) || 'ROLE';
  const prop = t === 'PROP';
  const show = (id, v) => { const el = $('#' + id); if (el) el.style.display = v ? '' : 'none'; };
  show('pz-role', !prop);
  show('pz-duration', !prop);
  show('pz-prop', prop);
  show('pz-prop-qty', prop);
}
function fmtMs(ms) {
  if (ms == null) return '-';
  const d = new Date(Number(ms));
  if (isNaN(d.getTime())) return '-';
  return d.toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
}
function activityStatusLabel(a) {
  if (a.status === 'ACTIVE') return '进行中';
  if (a.status === 'SETTLED') return '已结算';
  return a.status;
}
function renderActivities() {
  const box = $('#sen-activity-list');
  if (!box) return;
  const items = state.seniorityActivities || [];
  if (!items.length) { box.innerHTML = '<div class="empty">暂无活动</div>'; return; }
  box.innerHTML = `<div class="table-wrap"><table>
    <thead><tr><th>标题</th><th>目标身份组</th><th>奖励身份组</th><th>奖励时长</th><th>开始</th><th>结束</th><th>状态</th><th>获胜者</th><th style="text-align:right">操作</th></tr></thead>
    <tbody>${items.map((a) => `<tr>
      <td>${esc(a.title || '—')}</td>
      <td class="mono">${esc(a.target_role_id)}</td>
      <td class="mono">${esc(a.reward_role_id)}</td>
      <td>${a.reward_duration_minutes == null ? '永久' : fmtDurationHours(a.reward_duration_minutes)}</td>
      <td>${fmtMs(a.start_at)}</td>
      <td>${fmtMs(a.end_at)}</td>
      <td>${activityStatusLabel(a)}</td>
      <td>${a.winner_user_id ? (esc(a.winner_user_id) + (a.winner_minutes != null ? '（' + a.winner_minutes + ' 分钟）' : '')) : '—'}</td>
      <td><div class="row-actions">
        ${a.status === 'ACTIVE' ? `<button class="btn btn-ghost btn-sm" onclick="settleActivity(${a.id})">结算</button>` : ''}
        <button class="btn btn-danger btn-sm" onclick="deleteActivity(${a.id})">删除</button>
      </div></td>
    </tr>`).join('')}</tbody></table></div>`;
}
async function loadActivities() {
  const box = $('#sen-activity-list');
  if (!box) return;
  box.innerHTML = '<div class="empty">加载中…</div>';
  try {
    const d = await api('/api/seniority/activities');
    state.seniorityActivities = d.items || [];
    renderActivities();
  } catch (e) {
    box.innerHTML = '<div class="empty">' + esc(e.message) + '</div>';
  }
}
async function saveActivity() {
  const title = $('#act-title').value.trim();
  const target = $('#act-target').value.trim();
  const reward = $('#act-reward').value.trim();
  const hours = $('#act-duration').value.trim();
  const start = localInputToMs($('#act-start').value);
  const end = localInputToMs($('#act-end').value);
  if (!/^\d{6,25}$/.test(target)) { toast('目标身份组 ID 格式不正确', 'err'); return; }
  if (!/^\d{6,25}$/.test(reward)) { toast('奖励身份组 ID 格式不正确', 'err'); return; }
  if (start == null || end == null) { toast('请填写开始与结束时间', 'err'); return; }
  if (start >= end) { toast('结束时间必须晚于开始时间', 'err'); return; }
  const duration = hours === '' ? null : Math.round(parseFloat(hours) * 60);
  try {
    await api('/api/seniority/activities', { method: 'POST', body: JSON.stringify({ title, target_role_id: target, reward_role_id: reward, reward_duration_minutes: duration, start_at: start, end_at: end }) });
    toast('活动已添加', 'ok');
    loadActivities();
  } catch (e) { toast('添加失败：' + e.message, 'err'); }
}
async function settleActivity(id) {
  if (!confirm('确认立即结算该活动？累计时长最多者将获得奖励身份组。')) return;
  try {
    const r = await api(`/api/seniority/activities/${id}/settle`, { method: 'POST' });
    toast(r.message || '已结算', 'ok');
    loadActivities();
  } catch (e) { toast('结算失败：' + e.message, 'err'); }
}
async function deleteActivity(id) {
  if (!confirm('确定删除该活动？参与统计会一并删除。')) return;
  try { await api(`/api/seniority/activities/${id}`, { method: 'DELETE' }); toast('已删除', 'ok'); loadActivities(); } catch (e) { toast(e.message, 'err'); }
}
async function loadTasks() {
  const box = $('#sen-task-list');
  if (!box) return;
  box.innerHTML = '<div class="empty">加载中…</div>';
  try {
    const d = await api('/api/seniority/tasks');
    state.seniorityTasks = d.items || [];
    renderTasks();
  } catch (e) {
    box.innerHTML = '<div class="empty">' + esc(e.message) + '</div>';
  }
}
function renderTasks() {
  const box = $('#sen-task-list');
  if (!box) return;
  const items = state.seniorityTasks || [];
  if (!items.length) { box.innerHTML = '<div class="empty">暂无任务</div>'; return; }
  box.innerHTML = `<div class="table-wrap"><table>
    <thead><tr><th>任务名称</th><th>条件</th><th>奖励资历</th><th>状态</th><th style="text-align:right">操作</th></tr></thead>
    <tbody>${items.map((t) => `<tr>
      <td>${esc(t.title || '日榜前 ' + t.top_n)}</td>
      <td>日榜前 ${t.top_n} 名</td>
      <td>+${t.reward}</td>
      <td>${t.enabled ? '启用' : '停用'}</td>
      <td><div class="row-actions">
        <button class="btn btn-ghost btn-sm" onclick="toggleTask(${t.id})">${t.enabled ? '停用' : '启用'}</button>
        <button class="btn btn-danger btn-sm" onclick="deleteTaskRow(${t.id})">删除</button>
      </div></td>
    </tr>`).join('')}</tbody></table></div>`;
}
async function saveTaskForm() {
  const title = $('#task-title').value.trim();
  const topN = parseInt($('#task-topn').value, 10);
  const reward = parseInt($('#task-reward').value, 10);
  if (!Number.isInteger(topN) || topN < 1 || topN > 20) { toast('前 N 名须为 1-20 的整数', 'err'); return; }
  if (!Number.isInteger(reward) || reward < 1 || reward > 100000) { toast('奖励资历须为 1-100000 的整数', 'err'); return; }
  try {
    await api('/api/seniority/tasks', { method: 'POST', body: JSON.stringify({ title, top_n: topN, reward, enabled: 1 }) });
    toast('任务已添加', 'ok');
    $('#task-title').value = '';
    $('#task-topn').value = '';
    $('#task-reward').value = '';
    loadTasks();
  } catch (e) { toast('添加失败：' + e.message, 'err'); }
}
async function toggleTask(id) {
  const t = (state.seniorityTasks || []).find((x) => x.id === id);
  if (!t) return;
  try {
    await api('/api/seniority/tasks', { method: 'POST', body: JSON.stringify({ id: t.id, title: t.title, top_n: t.top_n, reward: t.reward, enabled: t.enabled ? 0 : 1 }) });
    toast(t.enabled ? '已停用' : '已启用', 'ok');
    loadTasks();
  } catch (e) { toast(e.message, 'err'); }
}
async function deleteTaskRow(id) {
  if (!confirm('确定删除该任务？已发放的奖励不受影响。')) return;
  try { await api(`/api/seniority/tasks/${id}`, { method: 'DELETE' }); toast('已删除', 'ok'); loadTasks(); } catch (e) { toast(e.message, 'err'); }
}
async function loadPushes() {
  const box = $('#sen-push-list');
  if (!box) return;
  box.innerHTML = '<div class="empty">加载中…</div>';
  try {
    const d = await api('/api/seniority/heat-pushes?status=PENDING');
    state.heatPushes = d.items || [];
    renderPushes();
  } catch (e) {
    box.innerHTML = '<div class="empty">' + esc(e.message) + '</div>';
  }
}
function pushEntries(row) {
  try { const arr = JSON.parse(row.entries); return Array.isArray(arr) ? arr : []; } catch { return []; }
}
function renderPushes() {
  const box = $('#sen-push-list');
  if (!box) return;
  const items = state.heatPushes || [];
  if (!items.length) { box.innerHTML = '<div class="empty">暂无待确认推送</div>'; return; }
  box.innerHTML = `<div class="table-wrap"><table>
    <thead><tr><th>日期</th><th>发起人</th><th>条数</th><th>含作者</th><th>提交时间</th><th style="text-align:right">操作</th></tr></thead>
    <tbody>${items.map((p) => {
      const arr = pushEntries(p);
      const withOwner = arr.filter((e) => (e.owner_id || '').trim()).length;
      return `<tr>
        <td>${esc(p.day || '')}</td>
        <td class="mono">${esc(p.requested_by || '—')}</td>
        <td>${arr.length}</td>
        <td>${withOwner}/${arr.length}</td>
        <td>${esc(p.created_at || '')}</td>
        <td><div class="row-actions">
          <button class="btn btn-ghost btn-sm" onclick="confirmPush(${p.id})">确认并结算</button>
          <button class="btn btn-danger btn-sm" onclick="rejectPush(${p.id})">否决</button>
        </div></td>
      </tr>`;
    }).join('')}</tbody></table></div>`;
}
async function confirmPush(id) {
  if (!confirm('确认结算这次推送？将按「日榜前 N 名」任务给对应作者发资历，重复确认不会重复发。')) return;
  try {
    const r = await api(`/api/seniority/heat-pushes/${id}/confirm`, { method: 'POST' });
    toast(r.message || '已结算', 'ok');
    loadPushes();
    loadSeniorityAccounts(1);
  } catch (e) { toast('结算失败：' + e.message, 'err'); }
}
async function rejectPush(id) {
  if (!confirm('确认否决这次推送？本次不会发放任何奖励。')) return;
  try {
    const r = await api(`/api/seniority/heat-pushes/${id}/reject`, { method: 'POST' });
    toast(r.message || '已否决', 'ok');
    loadPushes();
  } catch (e) { toast('否决失败：' + e.message, 'err'); }
}
async function renderSeniorityReadOnly(content) {
  content.innerHTML = '<div class="empty">加载中…</div>';
  try {
    const [c, t, p, a] = await Promise.all([
      api('/api/seniority/config'),
      api('/api/seniority/tasks'),
      api('/api/seniority/heat-pushes?status=PENDING'),
      api('/api/seniority/accounts?page=1'),
    ]);
    const cfg = c.config || {};
    state.seniorityItems = c.items || [];
    const acc = state.seniorityAccess || {};
    const shopRows = (c.items || []).length
      ? c.items.map((i) => `<tr><td>${esc(i.name)}</td><td>${i.price}</td><td>${i.stock == null ? '不限' : i.stock}</td><td>${esc(i.item_type === 'INCOME_CARD' ? '延迟收益卡' : (i.item_type === 'PROP' ? '道具' : '身份组'))}</td><td><button class="btn btn-ghost btn-sm" onclick="restockItem(${i.id})">补货</button></td></tr>`).join('')
      : '<tr><td colspan="5" class="empty">暂无商品</td></tr>';
    const tasks = t.items || [];
    const pushes = p.items || [];
    const accounts = a.items || [];
    const taskRows = tasks.length
      ? tasks.map((x) => `<tr><td>${esc(x.title || '日榜前 ' + x.top_n)}</td><td>日榜前 ${x.top_n} 名</td><td>+${x.reward}</td><td>${x.enabled ? '启用' : '停用'}</td></tr>`).join('')
      : '<tr><td colspan="4" class="empty">暂无任务</td></tr>';
    const pushRows = pushes.length
      ? pushes.map((x) => `<tr><td>${esc(x.day || '')}</td><td class="mono">${esc(x.requested_by || '—')}</td><td>${pushEntries(x).length}</td><td>${esc(x.created_at || '')}</td></tr>`).join('')
      : '<tr><td colspan="4" class="empty">暂无待确认推送</td></tr>';
    const accRows = accounts.length
      ? accounts.map((x) => `<tr><td class="mono">${esc(x.user_id)}</td><td>${x.balance ?? 0}</td><td>${x.total_earned ?? 0}</td></tr>`).join('')
      : '<tr><td colspan="3" class="empty">暂无账户</td></tr>';
    content.innerHTML = `
      <div class="tab-head"><h2 class="tab-title">资历系统（只读）</h2></div>
      <div class="form-hint">你拥有查看权限；修改配置仅限所有者。</div>
      <div class="table-wrap" style="margin-top:14px"><table><tbody>
        <tr><th style="text-align:left">每次签到资历</th><td>${cfg.checkin_amount ?? 0}</td></tr>
        <tr><th style="text-align:left">抽奖消耗</th><td>${cfg.lottery_cost ?? 0}</td></tr>
        <tr><th style="text-align:left">时区</th><td>${esc(cfg.timezone || '')}</td></tr>
        <tr><th style="text-align:left">测试模式</th><td>${cfg.test_mode ? '开启' : '关闭'}</td></tr>
        <tr><th style="text-align:left">可访问权限</th><td>${cfg.seniority_access === 'ADMIN' ? '所有者 + 管理员（只读）' : '仅所有者'}</td></tr>
      </tbody></table></div>
      <div class="tab-head" style="margin-top:22px"><h3 style="font-size:15px">任务</h3></div>
      <div class="table-wrap"><table><thead><tr><th>任务名称</th><th>条件</th><th>奖励资历</th><th>状态</th></tr></thead><tbody>${taskRows}</tbody></table></div>
      <div class="tab-head" style="margin-top:22px"><h3 style="font-size:15px">待确认的热度推送</h3></div>
      <div class="table-wrap"><table><thead><tr><th>日期</th><th>发起人</th><th>条数</th><th>提交时间</th></tr></thead><tbody>${pushRows}</tbody></table></div>
      <div class="tab-head" style="margin-top:22px"><h3 style="font-size:15px">用户资历账户（前 ${accounts.length} 条）</h3></div>
      <div class="table-wrap"><table><thead><tr><th>用户 ID</th><th>余额</th><th>累计获得</th></tr></thead><tbody>${accRows}</tbody></table></div>
      ${acc.can_test ? `<div class="tab-head" style="margin-top:22px"><h3 style="font-size:15px">测试发放</h3></div>
        <div class="filters" style="margin-top:8px;align-items:center">
          <input id="sen-test-target" placeholder="目标用户 ID（纯数字）" style="min-width:220px">
          <select id="sen-test-currency" style="width:130px">
            <option value="ZILI">发资历</option>
            <option value="JISHI">发鸡屎（斤）</option>
          </select>
          <input id="sen-test-amount" type="number" min="1" max="100000" placeholder="发放数量" style="width:150px">
          <button class="btn" onclick="testGrantToUser()">向指定用户发放</button>
        </div>
        <div class="form-hint">仅在你被勾选「使用测试模式」时可用；会实际写入余额与流水。</div>` : ''}
      ${acc.can_shop ? `<div class="tab-head" style="margin-top:22px"><h3 style="font-size:15px">商店商品</h3></div>
        <div class="table-wrap"><table><thead><tr><th>名称</th><th>价格</th><th>库存</th><th>类型</th><th style="text-align:right">操作</th></tr></thead><tbody>${shopRows}</tbody></table></div>
        <div class="form-hint">仅在你被勾选「管理商店」时可补货；编辑/删除/排序仍属所有者。</div>` : ''}`;
  } catch (e) {
    content.innerHTML = '<div class="empty">加载失败：' + esc(e.message) + '</div>';
  }
}
async function loadSeniorityPerms() {
  try {
    const d = await api('/api/seniority/perms');
    state.seniorityPermList = d.items || [];
    const sel = $('#sen-mod');
    if (!sel) return;
    sel.innerHTML = state.seniorityPermList.length
      ? state.seniorityPermList.map((m) => `<option value="${esc(m.discord_id)}">${esc(m.username || m.discord_id)}（${esc(m.discord_id)}）</option>`).join('')
      : '<option value="">暂无管理员</option>';
    onSeniorityModChange();
  } catch (e) {
    const sel = $('#sen-mod');
    if (sel) sel.innerHTML = '<option value="">加载失败</option>';
  }
}
const MOD_PERM_IDS = [
  ['view', 'sen-perm-view'],
  ['test', 'sen-perm-test'],
  ['shop', 'sen-perm-shop'],
  ['prize', 'sen-perm-prize'],
  ['activity', 'sen-perm-activity'],
  ['task', 'sen-perm-task'],
  ['push', 'sen-perm-push'],
  ['pending', 'sen-perm-pending'],
  ['config', 'sen-perm-config'],
];
function onSeniorityModChange() {
  const sel = $('#sen-mod');
  if (!sel) return;
  const id = sel.value;
  const item = (state.seniorityPermList || []).find((m) => m.discord_id === id);
  const perms = item ? item.perms || [] : [];
  for (const [key, domId] of MOD_PERM_IDS) {
    const el = $('#' + domId);
    if (el) el.checked = perms.includes(key);
  }
}
async function saveSeniorityPerms() {
  const sel = $('#sen-mod');
  const id = sel ? sel.value : '';
  if (!id) { toast('请先选择管理员', 'err'); return; }
  const perms = [];
  for (const [key, domId] of MOD_PERM_IDS) {
    const el = $('#' + domId);
    if (el && el.checked) perms.push(key);
  }
  try {
    await api('/api/seniority/perms', { method: 'POST', body: JSON.stringify({ discord_id: id, perms }) });
    toast('已保存该管理员权限', 'ok');
    loadSeniorityPerms();
  } catch (e) { toast('保存失败：' + e.message, 'err'); }
}
function applySeniorityPermSections(content) {
  const isOwner = state.me && state.me.moderator.role === 'owner';
  const perms = (state.seniorityAccess && state.seniorityAccess.perms) || [];
  const can = (p) => isOwner || perms.includes(p);
  const map = {
    '公示 · 奖池/商店活动通知': 'config',
    '签到奖励': 'config',
    '测试模式': 'test',
    '红包系统': 'config',
    '限时活动': 'activity',
    '任务': 'task',
    '待确认的热度推送': 'push',
    '抽奖奖品': 'prize',
    '商店商品': 'shop',
    '道具': 'shop',
    '用户资历账户': 'view',
    '发放失败待办': 'pending',
  };
  const heads = Array.from(content.querySelectorAll('.tab-head'));
  for (const head of heads) {
    const text = (head.textContent || '').trim();
    const key = Object.keys(map).find((k) => text.includes(k));
    if (!key || can(map[key])) continue;
    let node = head;
    while (node) {
      const next = node.nextElementSibling;
      node.style.display = 'none';
      node = next;
      if (node && node.classList.contains('tab-head')) break;
    }
  }
  if (!can('config')) {
    content.querySelectorAll('.filters input, .filters textarea, .filters select, textarea').forEach((el) => { el.disabled = true; });
    content.querySelectorAll('button').forEach((b) => {
      const t = b.textContent || '';
      if (t.includes('保存配置') || t.includes('保存公示') || t.includes('保存红包配置')) b.style.display = 'none';
    });
  }
  if (!isOwner) {
    const mod = content.querySelector('#sen-mod');
    if (mod && mod.closest('label')) mod.closest('label').style.display = 'none';
    const pv = content.querySelector('#sen-perm-view');
    if (pv && pv.closest('label')) pv.closest('label').style.display = 'none';
    content.querySelectorAll('button').forEach((b) => { if ((b.textContent || '').includes('保存该管理员权限')) b.style.display = 'none'; });
  }
}
async function renderSeniorityTab(content) {
  if (!state.me) { content.innerHTML = '<div class="empty">请先登录</div>'; return; }
  const isOwner = state.me.moderator.role === 'owner';
  const perms = (state.seniorityAccess && state.seniorityAccess.perms) || [];
  const can = (p) => isOwner || perms.includes(p);
  if (!can('view')) { content.innerHTML = '<div class="empty">无资历板块查看权限</div>'; return; }
  content.innerHTML = '<div class="empty">加载中…</div>';
  try {
    const data = await api('/api/seniority/config');
    const cfg = data.config || {};
    state.seniorityPrizes = data.prizes || [];
    state.jishiPrizes = data.jishi_prizes || [];
    state.seniorityItems = data.items || [];
    state.propItems = data.props || [];
    state.seniorityRecipientCount = data.test_recipient_count ?? 0;
    content.innerHTML = `
      <div class="tab-head"><h2 class="tab-title">资历系统配置</h2></div>
      <div class="filters" style="align-items:flex-end">
        <label style="font-size:12px;color:var(--text-dim)">使用身份组 ID<br><input id="sen-perm" value="${esc(cfg.permission_role_id || '')}" placeholder="纯数字 ID" style="min-width:180px"></label>
        <label style="font-size:12px;color:var(--text-dim)">每次签到资历<br><input id="sen-checkin" type="number" min="0" value="${cfg.checkin_amount ?? 1}" style="width:110px"></label>
        <label style="font-size:12px;color:var(--text-dim)">每次抽奖消耗<br><input id="sen-cost" type="number" min="0" value="${cfg.lottery_cost ?? 2}" style="width:110px"></label>
        <label style="font-size:12px;color:var(--text-dim)">时区<br><input id="sen-tz" value="${esc(cfg.timezone || 'Asia/Shanghai')}" style="width:150px"></label>
        <label style="font-size:12px;color:var(--text-dim)">公告频道 ID（可留空）<br><input id="sen-announce" value="${esc(cfg.announce_channel_id || '')}" placeholder="纯数字 ID" style="min-width:170px"></label>
        <label style="font-size:12px;color:var(--text-dim)">荣誉柜特权身份组 ID（可留空）<br><input id="sen-wpriv" value="${esc(cfg.wardrobe_priv_role_id || '')}" placeholder="纯数字 ID" style="min-width:190px"></label>
        <label style="font-size:12px;color:var(--text-dim)">特权可自由穿脱的身份组 ID（逗号分隔）<br><input id="sen-wfree" value="${esc(cfg.wardrobe_free_role_ids || '')}" placeholder="id1,id2,..." style="min-width:260px"></label>
        <label style="font-size:12px;color:var(--text-dim)">授权管理员<br><select id="sen-mod" onchange="onSeniorityModChange()"></select></label>
        <label style="font-size:12px;color:var(--text-dim)">该管理员权限<br><span class="check-opt"><input type="checkbox" id="sen-perm-view"> 查看板块</span> <span class="check-opt"><input type="checkbox" id="sen-perm-test"> 使用测试模式</span> <span class="check-opt"><input type="checkbox" id="sen-perm-shop"> 管理商店</span> <span class="check-opt"><input type="checkbox" id="sen-perm-prize"> 管理抽奖奖品</span> <span class="check-opt"><input type="checkbox" id="sen-perm-activity"> 管理限时活动</span> <span class="check-opt"><input type="checkbox" id="sen-perm-task"> 管理任务</span> <span class="check-opt"><input type="checkbox" id="sen-perm-push"> 处理热度推送</span> <span class="check-opt"><input type="checkbox" id="sen-perm-pending"> 处理失败待办</span> <span class="check-opt"><input type="checkbox" id="sen-perm-config"> 修改资历配置</span></label>
        <button class="btn btn-ghost btn-sm" onclick="saveSeniorityPerms()">保存该管理员权限</button>
        <button class="btn" onclick="saveSeniorityConfig()">保存配置</button>
      </div>
      <div class="form-hint">所有数值、身份组、频道均由本页配置；留空的身份组/频道表示不启用。</div>

      <div class="tab-head" style="margin-top:26px"><h3 style="font-size:15px">公示 · 奖池/商店活动通知</h3></div>
      <div class="form-group" style="max-width:680px">
        <textarea id="sen-notice" style="min-height:90px" placeholder="用于 /公示 第一板块，可留空；支持多行">${esc(cfg.notice_announcement || '')}</textarea>
        <div class="form-hint">用于 /公示 第一板块；卡池概率由奖品权重自动生成，无需填写。最多 1500 字。公告里写 <b>@[身份组ID]</b> 或 <b>@身份组ID</b> 会渲染成对应身份组提及。</div>
      </div>
      <div class="form-actions"><button class="btn" onclick="saveSeniorityConfig()">保存公示</button></div>

      <div class="tab-head" style="margin-top:26px"><h3 style="font-size:15px">签到奖励</h3></div>
      <div class="filters" style="align-items:flex-end">
        <label style="font-size:12px;color:var(--text-dim)">首次签到奖励（资历）<br><input id="sen-first-reward" type="number" min="0" value="${cfg.first_checkin_reward ?? 0}" style="width:140px"></label>
        <label style="font-size:12px;color:var(--text-dim)">活动签到奖励（资历）<br><input id="sen-act-reward" type="number" min="0" value="${cfg.activity_checkin_reward ?? 0}" style="width:140px"></label>
        <label style="font-size:12px;color:var(--text-dim)">活动名称<br><input id="sen-act-name" value="${esc(cfg.activity_name || '')}" placeholder="如 新年活动" style="min-width:160px"></label>
        <label style="font-size:12px;color:var(--text-dim)">活动祝福文案<br><input id="sen-act-blessing" value="${esc(cfg.activity_blessing || '')}" placeholder="如 新年快乐，" style="min-width:200px"></label>
        <label style="font-size:12px;color:var(--text-dim)">活动开始<br><input id="sen-act-start" type="datetime-local" value="${msToLocalInput(cfg.activity_start)}" style="min-width:190px"></label>
        <label style="font-size:12px;color:var(--text-dim)">活动结束<br><input id="sen-act-end" type="datetime-local" value="${msToLocalInput(cfg.activity_end)}" style="min-width:190px"></label>
        <button class="btn" onclick="saveSeniorityConfig()">保存签到奖励</button>
      </div>
      <div class="form-hint">活动状态：<b>${checkinActivityStatus(cfg)}</b>（结束时间到达后不再发放）。活动奖励 &gt; 0 时，活动名称/祝福文案/开始/结束均必填；祝福文案会原样拼在「活动签到奖励+X」之前，例如「新年快乐，活动签到奖励+20」。首次签到奖励仅每人历史第一次成功签到时发放。</div>

      <div class="tab-head" style="margin-top:26px"><h3 style="font-size:15px">测试模式</h3></div>
      <div class="check-grid">
        <div class="check-item">
          <label class="check-opt" for="sen-test"><input type="checkbox" id="sen-test" ${cfg.test_mode === 1 ? 'checked' : ''} aria-describedby="sen-test-tip"><span class="check-name">开启测试模式</span></label>
          <p class="check-hint" id="sen-test-tip">开启后，可向指定用户发放测试资历。发放会真实写入该账户余额与流水，关闭测试模式不会撤回已发资历。</p>
        </div>
      </div>
      <div class="form-hint">切换开关后请点上方「保存配置」生效。</div>
      <div id="sen-test-grant-area" style="${cfg.test_mode === 1 ? '' : 'display:none'}">
        <div class="filters" style="margin-top:8px;align-items:center">
          <input id="sen-test-target" placeholder="目标用户 ID（Discord 纯数字 ID）" style="flex:1.4;min-width:200px">
          <input id="sen-test-target-name" placeholder="用户名/昵称（可选，便于核对）" style="flex:1;min-width:160px">
          <input id="sen-test-search" placeholder="搜索已建档用户…" style="flex:1;min-width:150px">
          <button class="btn btn-ghost" onclick="searchGrantUsers()">搜索用户</button>
        </div>
        <div class="form-hint" id="sen-test-search-result" style="min-height:18px">可直接填写完整 Discord 用户 ID，或搜索后点选（搜索仅覆盖已建档用户）。</div>
        <div class="filters" style="margin-top:8px;align-items:center">
          <select id="sen-test-currency" style="width:130px">
            <option value="ZILI">发资历</option>
            <option value="JISHI">发鸡屎（斤）</option>
          </select>
          <input id="sen-test-amount" type="number" min="1" max="100000" placeholder="发放数量" style="width:150px">
          <button class="btn" id="sen-test-grant-btn" onclick="testGrantToUser()">向指定用户发放</button>
        </div>
        <div class="form-hint">发放对象为上面填写的目标用户；未填写有效用户 ID 不会发放；单次上限 100000；该操作会实际增加资历并生成流水，不可撤销。</div>
      </div>

      <div class="tab-head" style="margin-top:26px"><h3 style="font-size:15px">红包系统</h3></div>
      <div class="filters" style="align-items:center">
        <label class="check-opt"><input type="checkbox" id="rp-enabled" ${cfg.red_packet_enabled ? 'checked' : ''}> 启用发红包</label>
        <label style="font-size:12px;color:var(--text-dim)">每人每天最多发<br><input id="rp-daily" type="number" min="0" max="99" value="${cfg.red_packet_daily_limit ?? 3}" style="width:90px"></label>
        <label style="font-size:12px;color:var(--text-dim)">单个红包个数上限<br><input id="rp-max-count" type="number" min="1" max="99" value="${cfg.red_packet_max_count ?? 99}" style="width:100px"></label>
        <label style="font-size:12px;color:var(--text-dim)">单个红包金额上限<br><input id="rp-max-amount" type="number" min="1" max="1000" value="${cfg.red_packet_max_amount ?? 1000}" style="width:110px"></label>
        <label style="font-size:12px;color:var(--text-dim)">默认备注（用 | 分隔候选）<br><input id="rp-remarks" value="${esc(cfg.red_packet_default_remarks || '')}" placeholder="来取我资历|是兄弟就来领我" style="min-width:280px"></label>
        <label style="font-size:12px;color:var(--text-dim)">手气王身份组 ID（可留空）<br><input id="rp-lucky-role" value="${esc(cfg.red_packet_lucky_role_id || '')}" placeholder="纯数字 ID" style="min-width:190px"></label>
        <label style="font-size:12px;color:var(--text-dim)">手气王时长（分钟，0=不启用）<br><input id="rp-lucky-min" type="number" min="0" max="525600" value="${cfg.red_packet_lucky_duration_minutes ?? 0}" style="width:150px"></label>
        <label style="font-size:12px;color:var(--text-dim)">红包鸡屎身份组 ID（留空=不能塞鸡屎）<br><input id="rp-jishi-role" value="${esc(cfg.rp_jishi_role_id || '')}" placeholder="纯数字 ID" style="min-width:200px"></label>
        <label style="font-size:12px;color:var(--text-dim)">鸡屎身份组时长（分钟，0=不启用）<br><input id="rp-jishi-min" type="number" min="0" max="525600" value="${cfg.rp_jishi_duration_minutes ?? 0}" style="width:170px"></label>
        <label style="font-size:12px;color:var(--text-dim)">抽到鸡屎给多少斤（0=只给身份组）<br><input id="rp-jishi-reward" type="number" min="0" max="100" step="0.1" value="${cfg.rp_jishi_reward ?? 0.5}" style="width:200px"></label>
      </div>
      <div class="form-hint">拼手气红包，每人至少 1 资历；备注留空时从上面候选中随机取一条。上限受 Discord 约束：个数 1-99，金额 1-1000。</div>
      <div class="form-actions"><button class="btn" onclick="saveSeniorityConfig()">保存红包配置</button></div>

      <div class="tab-head" style="margin-top:26px"><h3 style="font-size:15px">限时活动</h3><button class="btn btn-ghost btn-sm" onclick="loadActivities()">刷新</button></div>
      <div id="sen-activity-list"><div class="empty">加载中…</div></div>
      <div class="form-hint" style="margin-top:8px">模式「比比谁更黑」：活动期内通过抽奖累计抽到「目标身份组」的时长最多者，结束时获得「奖励身份组」（时长由下方填写，留空=永久）。</div>
      <div class="filters" style="margin-top:8px;align-items:center">
        <input id="act-title" placeholder="活动标题（可选）" style="min-width:160px">
        <input id="act-target" placeholder="目标身份组 ID" style="min-width:170px">
        <input id="act-reward" placeholder="奖励身份组 ID" style="min-width:170px">
        <input id="act-duration" type="number" min="0" step="0.5" placeholder="奖励时长(小时,空=永久)" style="width:190px">
        <input id="act-start" type="datetime-local" style="min-width:190px">
        <input id="act-end" type="datetime-local" style="min-width:190px">
        <button class="btn" onclick="saveActivity()">添加活动</button>
      </div>

      <div class="tab-head" style="margin-top:26px"><h3 style="font-size:15px">任务</h3><button class="btn btn-ghost btn-sm" onclick="loadTasks()">刷新</button></div>
      <div id="sen-task-list"><div class="empty">加载中…</div></div>
      <div class="form-hint" style="margin-top:8px">当前支持：日榜前 N 名 → 帖子作者获得资历，每人每任务每天最多一次。数据由热度 bot 每天 0 点发榜后推送。</div>
      <div class="filters" style="margin-top:8px;align-items:center">
        <input id="task-title" placeholder="任务名称（如：日榜上榜奖励）" style="min-width:200px">
        <input id="task-topn" type="number" min="1" max="20" placeholder="前 N 名" style="width:120px">
        <input id="task-reward" type="number" min="1" max="100000" placeholder="奖励资历" style="width:130px">
        <button class="btn" onclick="saveTaskForm()">添加任务</button>
      </div>

      <div class="tab-head" style="margin-top:18px"><h3 style="font-size:15px">待确认的热度推送</h3><button class="btn btn-ghost btn-sm" onclick="loadPushes()">刷新</button></div>
      <div id="sen-push-list"><div class="empty">加载中…</div></div>
      <div class="form-hint" style="margin-top:6px">手动推送（热度 bot 的 /heat push）会先进入这里；点「确认」才按任务规则结算，点「否决」本次不发。自动推送不经过此列表。</div>

      <div class="tab-head" style="margin-top:26px"><h3 style="font-size:15px" id="pz-title">抽奖奖品（${state.prizePool === 'JISHI' ? '鸡屎奖池' : '资历奖池'}）</h3>
        <div style="display:flex;gap:8px">
          <button class="btn btn-ghost btn-sm" id="pz-pool-toggle" onclick="togglePrizePool()">${state.prizePool === 'JISHI' ? '返回原有奖池' : '鸡屎奖池'}</button>
          <button class="btn btn-ghost btn-sm" id="pz-adv-toggle" onclick="togglePrizeAdvanced()">高级模式</button>
        </div>
      </div>
      <div id="pz-pool-hint" class="form-hint">${state.prizePool === 'JISHI' ? '当前：鸡屎奖池 —— 每次抽奖消耗 1 斤鸡屎（用法：/抽奖 消耗:鸡屎 数量:N）；奖品配置与资历奖池相同。' : '当前：资历奖池 —— 每次抽奖消耗「每次抽奖消耗」里配置的资历（用法：/抽奖 消耗:资历 数量:N）。'}</div>
      <div id="pz-advanced" style="display:none"></div>
      <div id="pz-table">${prizeRowsHtml()}</div>
      <div class="form-hint" style="margin-top:10px">新增奖品：填写下方字段后点「保存奖品」。修改已有奖品：先点表格中的「编辑」载入，再改字段后保存。</div>
      <div class="filters" style="margin-top:8px;align-items:center">
        <select id="pz-type" onchange="onPrizeTypeChange()">
          <option value="ROLE">奖励身份组</option>
          <option value="PROP">道具</option>
        </select>
        <select id="pz-prop" style="display:none">${(state.propItems || []).map((pp) => `<option value="${pp.id}">${esc(pp.name)}</option>`).join('') || '<option value="">（暂无道具，请先到下方道具区添加）</option>'}</select>
        <input id="pz-prop-qty" type="number" min="1" step="1" placeholder="道具数量" style="width:110px;display:none">
        <input id="pz-name" placeholder="奖品名称" style="flex:1.4;min-width:120px">
        <input id="pz-role" placeholder="奖励身份组 ID（留空=未中奖）" style="flex:1.4;min-width:140px">
        <input id="pz-weight" type="number" min="0" placeholder="权重" style="width:90px">
        <input id="pz-duration" type="number" min="0" step="0.5" placeholder="时长(小时,空=永久)" style="width:170px">
        <input id="pz-jishi" type="number" min="0" step="0.5" placeholder="抽中给鸡屎(斤)" style="width:170px">
      </div>
      <div class="form-hint">奖励身份组可留空：留空表示该奖品为「未中奖」，仍按权重参与抽取；抽中后仅按名称提示未抽中、照常扣费、不发放身份组，也不发中奖公告。</div>
      <div class="check-grid">
        <div class="check-item">
          <label class="check-opt" for="pz-enabled"><input type="checkbox" id="pz-enabled" checked aria-describedby="pz-enabled-tip"><span class="check-name">参与抽奖</span></label>
          <p class="check-hint" id="pz-enabled-tip">开启：该奖品进入抽奖池，会按权重被抽中。关闭：不会被抽中，后台列表仍保留，可随时重新开启；已经抽中发放的身份组不受影响。保存后立即生效。</p>
        </div>
        <div class="check-item">
          <label class="check-opt" for="pz-announce"><input type="checkbox" id="pz-announce" aria-describedby="pz-announce-tip"><span class="check-name">中奖公开公告</span></label>
          <p class="check-hint" id="pz-announce-tip">开启：用户抽中该奖品时，在上方「公告频道」公开发一条中奖消息并 @ 该用户（未填写公告频道则不发送）。关闭：中奖结果只有本人可见。保存后立即生效。</p>
        </div>
      </div>
      <div class="form-actions"><button class="btn" onclick="savePrize()">保存奖品</button></div>

      <div class="tab-head" style="margin-top:26px"><h3 style="font-size:15px">商店商品</h3></div>
      ${itemRowsHtml()}
      <div class="form-hint" style="margin-top:10px">新增商品：填写下方字段后点「保存商品」。修改已有商品：先点表格中的「编辑」载入，再改字段后保存。</div>
      <div class="filters" style="margin-top:8px;align-items:center">
        <select id="it-type" onchange="onItemTypeChangeShop()">
          <option value="ROLE">奖励身份组</option>
          <option value="INCOME_CARD">延迟收益卡</option>
          <option value="PROP">道具</option>
        </select>
        <input id="it-name" placeholder="商品名称" style="flex:1.4;min-width:120px">
        <input id="it-price" type="number" min="0" placeholder="价格(资历)" style="width:120px">
        <input id="it-jishi" type="number" min="0" step="0.5" placeholder="鸡屎价格(斤,0=不收)" style="width:190px">
        <input id="it-role" placeholder="奖励身份组 ID" style="flex:1.4;min-width:140px">
        <select id="it-prop" style="display:none;min-width:150px">${(state.propItems || []).map((pp) => `<option value="${pp.id}">${esc(pp.name)}</option>`).join('') || '<option value="">（暂无道具，请先到下方道具区添加）</option>'}</select>
        <input id="it-prop-qty" type="number" min="1" step="1" placeholder="道具数量" style="width:110px;display:none">
        <input id="it-duration" type="number" min="0" step="0.5" placeholder="时长(小时,空=永久)" style="width:170px">
        <input id="it-income" type="number" min="0" placeholder="每日收益(资历)" style="width:150px;display:none">
        <input id="it-card-days" type="number" min="0" placeholder="有效期天数(0=长期)" style="width:170px;display:none">
        <input id="it-settle" placeholder="结算文案(可含 {item} {days} {income} {total} [zili])" style="flex:1.8;min-width:240px;display:none">
        <input id="it-limit" type="number" min="0" placeholder="每人限购(空=不限)" style="width:150px">
        <input id="it-limit-reset" type="number" min="0" max="8760" placeholder="限购刷新(小时,空=终身)" style="width:200px">
        <input id="it-stock" type="number" min="0" placeholder="库存(空=不限)" style="width:140px">
        <input id="it-restock" type="number" min="0" placeholder="补货值(空=未设置)" style="width:170px">
      </div>
      <div class="form-hint" id="it-card-hint" style="display:none">延迟收益卡：购买后按自然日累计每日收益，在 /签到 时一起结算；结算文案支持 {item} {days} {income} {total}，其中 <b>[zili]</b> 会替换为本次结算金额（含补结）。留空用默认文案。</div>
      <div class="check-grid">
        <div class="check-item">
          <label class="check-opt" for="it-enabled"><input type="checkbox" id="it-enabled" checked aria-describedby="it-enabled-tip"><span class="check-name">上架销售</span></label>
          <p class="check-hint" id="it-enabled-tip">开启：该商品出现在 /商店 与 /购买 的可选列表中，可以被购买。关闭：即下架，用户看不到也无法购买，后台列表仍保留；已经购买发放的身份组不受影响。保存后立即生效。</p>
        </div>
        <div class="check-item">
          <label class="check-opt" for="it-announce"><input type="checkbox" id="it-announce" aria-describedby="it-announce-tip"><span class="check-name">购买公开公告</span></label>
          <p class="check-hint" id="it-announce-tip">开启：用户购买该商品时，在上方「公告频道」公开发一条购买消息并 @ 该用户（未填写公告频道则不发送）。关闭：购买结果只有本人可见。保存后立即生效。</p>
        </div>
      </div>
      <div class="form-actions"><button class="btn" onclick="saveItem()">保存商品</button></div>

      <div class="tab-head" style="margin-top:26px"><h3 style="font-size:15px">道具</h3></div>
      <div id="prop-table">${propRowsHtml()}</div>
      <div class="form-hint" style="margin-top:10px">新增道具：填好下面字段后点「保存道具」；修改已有道具：先点表格里的「编辑」再改。表情填 Unicode 表情或自定义表情（&lt;:名字:ID&gt;）。道具在用户面板里按「数量 = 剩余个数」显示，不会过期。</div>
      <div class="filters" style="margin-top:8px;align-items:center">
        <input id="prop-name" placeholder="道具名称" style="min-width:150px">
        <input id="prop-emoji" placeholder="表情（Unicode 或 <:名字:ID>）" style="min-width:210px">
        <input id="prop-effect" placeholder="效果说明" style="flex:1.6;min-width:220px">
        <select id="prop-effect-type" title="效果类型"><option value="">效果类型：仅展示</option><option value="GPTIFY">GPT翻译器（目标下 5 次说话像 GPT）</option><option value="CLAUDE">Claude翻译器（目标发言含中文→替换为封号文案）</option><option value="DEEPSEEK">Deepseek翻译器（目标下 5 次说话像 DeepSeek·鱼八股）</option><option value="DOUBAO">豆包翻译器（目标下 5 次说话像豆包）</option><option value="BADTITLE">屎盆子（目标获得 10 分钟不可脱下的指定头衔）</option><option value="MILKTITLE">牛奶碗（目标获得 10 分钟不可脱下的指定头衔）</option><option value="CATGIRL">猫娘翻译器（目标下 5 次说话变成猫娘腔）</option><option value="PHANTOM">幻影坦克（目标下 5 次发言伪装成指定成员）</option></select>
        <label class="check-opt"><input type="checkbox" id="prop-enabled" checked> 启用</label>
      </div>
      <div class="form-actions"><button class="btn" onclick="saveProp()">保存道具</button></div>
      <div class="form-hint" style="margin-top:14px">发放道具（后台手动发）：</div>
      <div class="filters" style="margin-top:6px;align-items:center">
        <input id="prop-give-user" placeholder="用户 ID" style="width:200px">
        <select id="prop-give-item" style="min-width:160px">${(state.propItems || []).map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('') || '<option value="">（暂无道具）</option>'}</select>
        <input id="prop-give-qty" type="number" min="1" step="1" placeholder="数量" style="width:110px">
        <button class="btn btn-ghost" onclick="giveProp()">发放道具</button>
      </div>

      <div class="tab-head" style="margin-top:26px"><h3 style="font-size:15px">用户资历账户</h3></div>
      <div id="sen-accounts"><div class="empty">加载中…</div></div>

      <div class="tab-head" style="margin-top:26px"><h3 style="font-size:15px">发放失败待办</h3><button class="btn btn-ghost btn-sm" onclick="loadSeniorityPending()">刷新</button></div>
      <div id="sen-pending"><div class="empty">加载中…</div></div>`;
    state.seniorityPrizeEditId = null;
    state.seniorityItemEditId = null;
    bindShopDrag();
    onItemTypeChangeShop();
    state.prizeAdvWeights = null;
    if (state.prizeAdvanced) {
      const btn = $('#pz-adv-toggle');
      if (btn) btn.textContent = '退出高级模式';
    }
    renderPrizeAdvanced();
    if (can('activity')) loadActivities();
    if (can('task')) loadTasks();
    if (can('push')) loadPushes();
    if (isOwner) loadSeniorityPerms();
    applySeniorityPermSections(content);
    loadSeniorityAccounts(1);
    if (can('pending')) loadSeniorityPending();
  } catch (e) {
    content.innerHTML = `<div class="empty">加载失败：${esc(e.message)}</div>`;
  }
}
async function saveSeniorityConfig() {
  const firstReward = parseInt($('#sen-first-reward').value, 10);
  const activityReward = parseInt($('#sen-act-reward').value, 10);
  if (!Number.isInteger(firstReward) || firstReward < 0) { toast('首次签到奖励需为非负整数', 'err'); return; }
  if (!Number.isInteger(activityReward) || activityReward < 0) { toast('活动签到奖励需为非负整数', 'err'); return; }
  const activityName = $('#sen-act-name').value.trim();
  const activityBlessing = $('#sen-act-blessing').value.trim();
  const actStart = localInputToMs($('#sen-act-start').value);
  const actEnd = localInputToMs($('#sen-act-end').value);
  if (actStart != null && actEnd != null && actStart >= actEnd) { toast('活动结束时间必须晚于开始时间', 'err'); return; }
  if (activityReward > 0) {
    if (!activityName) { toast('活动奖励>0 时请填写活动名称', 'err'); return; }
    if (!activityBlessing) { toast('活动奖励>0 时请填写活动祝福文案', 'err'); return; }
    if (actStart == null || actEnd == null) { toast('活动奖励>0 时请填写开始与结束时间', 'err'); return; }
  }
  const noticeEl = $('#sen-notice');
  const notice = noticeEl ? noticeEl.value : '';
  if (notice.trim().length > 1500) { toast('公示公告不超过 1500 字', 'err'); return; }
  const body = {
    permission_role_id: $('#sen-perm').value.trim(),
    checkin_amount: parseInt($('#sen-checkin').value, 10),
    lottery_cost: parseInt($('#sen-cost').value, 10),
    timezone: $('#sen-tz').value.trim() || 'Asia/Shanghai',
    announce_channel_id: $('#sen-announce').value.trim(),
    test_mode: $('#sen-test') && $('#sen-test').checked ? 1 : 0,
    first_checkin_reward: firstReward,
    activity_checkin_reward: activityReward,
    activity_name: activityName,
    activity_blessing: activityBlessing,
    activity_start: actStart,
    activity_end: actEnd,
    notice_announcement: notice.trim(),
    wardrobe_priv_role_id: $('#sen-wpriv').value.trim(),
    wardrobe_free_role_ids: $('#sen-wfree').value.trim(),
    red_packet_enabled: $('#rp-enabled') && $('#rp-enabled').checked ? 1 : 0,
    red_packet_daily_limit: parseInt($('#rp-daily').value, 10) || 0,
    red_packet_max_count: parseInt($('#rp-max-count').value, 10) || 99,
    red_packet_max_amount: parseInt($('#rp-max-amount').value, 10) || 1000,
    red_packet_default_remarks: $('#rp-remarks').value.trim(),
    red_packet_lucky_role_id: $('#rp-lucky-role').value.trim(),
    red_packet_lucky_duration_minutes: parseInt($('#rp-lucky-min').value, 10) || 0,
    rp_jishi_role_id: ($('#rp-jishi-role') ? $('#rp-jishi-role').value.trim() : ''),
    rp_jishi_duration_minutes: parseInt(($('#rp-jishi-min') || {}).value, 10) || 0,
    rp_jishi_reward: $('#rp-jishi-reward') && String($('#rp-jishi-reward').value).trim() !== '' ? Number($('#rp-jishi-reward').value) : 0.5,
  };
  try {
    await api('/api/seniority/config', { method: 'PUT', body: JSON.stringify(body) });
    toast('资历配置已保存', 'ok');
    renderSeniorityTab($('#admin-content'));
  } catch (e) { toast('保存失败：' + e.message, 'err'); }
}
async function searchGrantUsers() {
  const q = ($('#sen-test-search') && $('#sen-test-search').value.trim()) || '';
  const box = $('#sen-test-search-result');
  if (!box) return;
  if (!q) { box.textContent = '请输入用户名或 ID 后再搜索（也可直接填写完整用户 ID）'; return; }
  box.textContent = '搜索中…';
  try {
    const data = await api(`/api/users/search?q=${encodeURIComponent(q)}&page=1`);
    const items = data.items || [];
    if (!items.length) { box.textContent = '未找到已建档用户，可直接填写完整 Discord 用户 ID'; return; }
    box.innerHTML = '点选：' + items.slice(0, 10).map((u) => `<a href="javascript:void(0)" onclick="pickGrantUser('${esc(u.discord_id)}','${esc(u.user_name || '')}')" style="margin-right:12px;color:var(--accent)">${esc(u.user_name || u.discord_id)}（${esc(u.discord_id)}）</a>`).join(' ');
  } catch (e) {
    box.textContent = '搜索失败：' + e.message;
  }
}
function pickGrantUser(id, name) {
  const t = $('#sen-test-target'); const n = $('#sen-test-target-name'); const box = $('#sen-test-search-result');
  if (t) t.value = id;
  if (n) n.value = name || '';
  if (box) box.textContent = `已选择：${name || ''}（${id}）`;
}
async function testGrantToUser() {
  const targetUserId = (($('#sen-test-target') && $('#sen-test-target').value) || '').trim();
  const name = (($('#sen-test-target-name') && $('#sen-test-target-name').value) || '').trim();
  const amount = parseInt($('#sen-test-amount').value, 10);
  if (!/^\d{17,20}$/.test(targetUserId)) { toast('请填写有效的目标用户 ID（Discord 纯数字 ID）', 'err'); return; }
  if (!Number.isInteger(amount) || amount <= 0) { toast('请输入大于 0 的整数', 'err'); return; }
  if (amount > 100000) { toast('单次发放数量不能超过 100000', 'err'); return; }
  const currency = ($('#sen-test-currency') && $('#sen-test-currency').value) === 'JISHI' ? 'JISHI' : 'ZILI';
  const unit = currency === 'JISHI' ? '斤鸡屎' : '点资历';
  const label = name ? `${name}（${targetUserId}）` : targetUserId;
  if (!confirm(`确认向 ${label} 发放 ${amount} ${unit}？\n该操作会实际增加并生成流水，不可撤销。`)) return;
  const btn = $('#sen-test-grant-btn');
  if (btn) btn.disabled = true;
  try {
    const r = await api('/api/seniority/test-grant', { method: 'POST', body: JSON.stringify({ amount, targetUserId, currency }) });
    toast(
      currency === 'JISHI'
        ? `已向 ${label} 发放 ${r.amount} 斤鸡屎，当前 ${r.chickenShitAfter} 斤。批次 ${r.batchId}`
        : `已向 ${label} 发放 ${r.amount} 点资历，当前余额 ${r.balanceAfter}。批次 ${r.batchId}`,
      'ok'
    );
    renderSeniorityTab($('#admin-content'));
  } catch (e) {
    toast('发放失败：' + e.message, 'err');
    if (btn) btn.disabled = false;
  }
}
function editPrize(id) {
  const p = currentPrizes().find((x) => x.id === id);
  if (!p) return;
  state.seniorityPrizeEditId = id;
  $('#pz-name').value = p.name;
  $('#pz-role').value = p.role_id == null ? '' : p.role_id;
  if ($('#pz-type')) $('#pz-type').value = p.prize_type === 'PROP' ? 'PROP' : 'ROLE';
  if ($('#pz-prop')) {
    const sel = $('#pz-prop');
    const want = p.prop_id ? String(p.prop_id) : '';
    if (want && !Array.from(sel.options).some((o) => o.value === want)) {
      const opt = document.createElement('option'); opt.value = want; opt.textContent = '道具 #' + want + '（可能已删除）'; sel.appendChild(opt);
    }
    sel.value = want || (sel.options[0] ? sel.options[0].value : '');
  }
  if ($('#pz-prop-qty')) $('#pz-prop-qty').value = p.prop_quantity > 0 ? p.prop_quantity : 1;
  onPrizeTypeChange();
  $('#pz-weight').value = p.weight;
  $('#pz-duration').value = p.duration_minutes == null ? '' : (p.duration_minutes / 60);
  if ($('#pz-jishi')) $('#pz-jishi').value = p.jishi_amount > 0 ? p.jishi_amount : '';
  $('#pz-announce').checked = !!p.announce;
  $('#pz-enabled').checked = !!p.enabled;
  toast('已载入奖品，修改后点“保存奖品”', '');
}
async function savePrize() {
  const prizeType = ($('#pz-type') && $('#pz-type').value) || 'ROLE';
  const body = {
    id: state.seniorityPrizeEditId || undefined,
    name: $('#pz-name').value.trim(),
    pool: state.prizePool,
    prize_type: prizeType,
    prop_id: prizeType === 'PROP' && $('#pz-prop') ? Number($('#pz-prop').value || 0) : 0,
    prop_quantity: prizeType === 'PROP' && $('#pz-prop-qty') && $('#pz-prop-qty').value.trim() !== '' ? parseInt($('#pz-prop-qty').value, 10) : 1,
    role_id: prizeType === 'PROP' ? null : ($('#pz-role').value.trim() || null),
    weight: parseInt($('#pz-weight').value, 10) || 0,
    jishi_amount: $('#pz-jishi').value.trim() === '' ? 0 : Number($('#pz-jishi').value),
    duration_minutes: prizeType === 'PROP' ? null : ($('#pz-duration').value.trim() === '' ? null : Math.round(parseFloat($('#pz-duration').value) * 60)),
    announce: $('#pz-announce').checked ? 1 : 0,
    enabled: $('#pz-enabled').checked ? 1 : 0,
  };
  if (!body.name) { toast('请填写奖品名称', 'err'); return; }
  if (prizeType === 'PROP' && !body.prop_id) { toast('道具奖品请选择道具', 'err'); return; }
  try {
    await api('/api/seniority/prizes', { method: 'POST', body: JSON.stringify(body) });
    toast('奖品已保存', 'ok');
    renderSeniorityTab($('#admin-content'));
  } catch (e) { toast('保存失败：' + e.message, 'err'); }
}
async function delPrize(id) {
  if (!confirm('确定删除该抽奖奖品？')) return;
  try { await api(`/api/seniority/prizes/${id}`, { method: 'DELETE' }); toast('已删除', 'ok'); renderSeniorityTab($('#admin-content')); } catch (e) { toast(e.message, 'err'); }
}

// ---------- 道具管理 ----------
function propRowsHtml() {
  const rows = (state.propItems || []).map((p) => `
    <tr>
      <td>${esc(p.emoji || '')}</td>
      <td>${esc(p.name)}</td>
      <td>${esc(p.effect || '—')}</td>
      <td>${({GPTIFY:'GPT翻译器',CLAUDE:'Claude翻译器',DEEPSEEK:'Deepseek翻译器',DOUBAO:'豆包翻译器',BADTITLE:'屎盆子',MILKTITLE:'牛奶碗',CATGIRL:'猫娘翻译器',PHANTOM:'幻影坦克'})[p.effect_type] || '仅展示'}</td>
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
  if ($('#prop-effect-type')) $('#prop-effect-type').value = (p.effect_type === 'GPTIFY' || p.effect_type === 'CLAUDE' || p.effect_type === 'DEEPSEEK' || p.effect_type === 'DOUBAO' || p.effect_type === 'BADTITLE' || p.effect_type === 'MILKTITLE' || p.effect_type === 'CATGIRL' || p.effect_type === 'PHANTOM') ? p.effect_type : '';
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
async function loadSeniorityAccounts(page) {
  const box = $('#sen-accounts');
  if (!box) return;
  box.innerHTML = '<div class="empty">加载中…</div>';
  try {
    const data = await api(`/api/seniority/accounts?page=${page}`);
    const items = data.items || [];
    const totalPages = Math.ceil((data.total || 0) / (data.pageSize || 20)) || 1;
    box.innerHTML = `<div class="table-wrap"><table>
      <thead><tr><th>用户 ID</th><th>用户名</th><th>余额</th><th>累计获得</th><th>更新时间</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>${items.map((a) => `<tr>
        <td class="mono">${esc(a.user_id)}</td>
        <td>${esc(a.user_name || "—")}</td>
        <td>${a.balance}</td>
        <td>${a.total_earned}</td>
        <td>${fmtTime(a.updated_at)}</td>
        <td><div class="row-actions"><button class="btn btn-ghost btn-sm" onclick="viewSeniorityLedger('${esc(a.user_id)}')">流水</button></div></td>
      </tr>`).join('') || '<tr><td colspan="6" class="empty">暂无账户</td></tr>'}</tbody></table></div>
      <div class="pager">
        <button class="btn btn-ghost btn-sm" ${page <= 1 ? 'disabled' : ''} onclick="loadSeniorityAccounts(${page - 1})">上一页</button>
        <span style="margin:0 12px;font-size:12px;color:var(--text-dim);align-self:center">第 ${page} / ${totalPages} 页</span>
        <button class="btn btn-ghost btn-sm" ${page >= totalPages ? 'disabled' : ''} onclick="loadSeniorityAccounts(${page + 1})">下一页</button>
      </div>`;
  } catch (e) { box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}
async function viewSeniorityLedger(userId) {
  try {
    const data = await api(`/api/seniority/ledger?user_id=${encodeURIComponent(userId)}`);
    const ledger = data.ledger || [];
    const grants = data.grants || [];
    const lrows = ledger.map((l) => `<div class="detail-row"><span class="detail-k">${l.delta > 0 ? '+' : ''}${l.delta}</span><span class="detail-v">${esc(l.reason)}（余额 ${l.balance_after}）· ${fmtTime(l.created_at)}</span></div>`).join('') || '<div class="empty">暂无流水</div>';
    const grows = grants.map((g) => `<div class="detail-row"><span class="detail-k">身份组</span><span class="detail-v">${esc(g.role_id)} · ${g.expires_at ? '到期 ' + fmtTime(g.expires_at) : '永久'}（${esc(g.source)}）</span></div>`).join('') || '<div class="empty">暂无生效身份组</div>';
    openModal(`
      <h3>资历账户 · ${esc(userId)}</h3>
      <div class="form-hint" style="margin-bottom:8px">当前生效奖励身份组</div>
      <div class="detail-list" style="margin-bottom:14px">${grows}</div>
      <div class="form-hint" style="margin-bottom:8px">最近流水</div>
      <div class="detail-list">${lrows}</div>
      <div class="modal-actions"><button class="btn" onclick="closeModal()">关闭</button></div>`);
  } catch (e) { toast(e.message, 'err'); }
}
async function loadSeniorityPending() {
  const box = $('#sen-pending');
  if (!box) return;
  box.innerHTML = '<div class="empty">加载中…</div>';
  try {
    const data = await api('/api/seniority/pending?page=1');
    const items = data.items || [];
    box.innerHTML = `<div class="table-wrap"><table>
      <thead><tr><th>用户 ID</th><th>身份组</th><th>来源</th><th>说明</th><th>时间</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>${items.map((p) => `<tr>
        <td class="mono">${esc(p.user_id)}</td>
        <td class="mono">${esc(p.role_id)}</td>
        <td>${esc(p.source)}</td>
        <td>${esc(p.detail || '')}</td>
        <td>${fmtTime(p.created_at)}</td>
        <td><div class="row-actions"><button class="btn btn-success btn-sm" onclick="retrySeniorityPending(${p.id})">补发</button></div></td>
      </tr>`).join('') || '<tr><td colspan="6" class="empty">暂无待办</td></tr>'}</tbody></table></div>`;
  } catch (e) { box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}
async function retrySeniorityPending(id) {
  try {
    const r = await api(`/api/seniority/pending/${id}/retry`, { method: 'POST' });
    toast(r.message || '已处理', 'ok');
    loadSeniorityPending();
  } catch (e) { toast('补发失败：' + e.message, 'err'); }
}

// ---------- 退出 ----------
async function logout() {
  await fetch('/api/auth/logout', { method: 'POST' });
  state.me = null;
  render();
}

// ---------- 初始化 ----------
async function init() {
  try {
    const me = await api('/api/auth/me');
    if (me.loggedIn) {
      state.me = me;
      state.view = 'admin';
      try {
        state.seniorityAccess = await api('/api/seniority/access');
      } catch {
        state.seniorityAccess = null;
      }
    }
  } catch {
    state.me = null;
  }
  render();
}

// 全局挂载（onclick 使用）
Object.assign(window, {
  searchPublic, loadMorePublic, openPublicHistory,
  switchTab, searchUsers, moreUsers, openProfile, openPunishDetail,
  applyRecordsFilter, moreRecords,
  openAddModal, addItemRow, onItemTypeChange, removeItemRow, submitAdd, submitEnd, openRevokeModal, submitRevoke, delRecord,
  submitAddMod, removeMod, loadAudit, moreAudit, saveSettings, logout,
  saveSeniorityConfig, editPrize, savePrize, delPrize, editItem, saveItem, delItem,
  togglePrizeAdvanced, onPrizeWeightInput, resetPrizeWeights, savePrizeWeights,
  advanceStock, updateStockPreview, saveStockFee, rollbackStock, saveStockShortConfig, saveStockBetConfig,
  saveStockBroadcastChannel, sendStockBroadcastNews,
  saveSectorForm, editSector, deleteSectorRow, resetSectorForm, loadStockSectors, loadStockPushLog,
  saveSectorRoundQty, saveSectorFeeDefaults,
  saveFsPerson, saveFsConfig, advanceFs, rollbackFs, setNewsLimit,
  loadUsage, mountUsageWidget, removeUsageWidget,
  loadStockShop, saveStockShopItem, editStockShopItem, delStockShopItem, addStkCostRow, removeStkCostRow, resetStockShopForm, onStkTypeChange,
  restockItem,
  loadFarmWeatherAdmin, saveFarmWeatherConfig, loadFarmGiantAdmin, saveFarmGiantProbability, loadFarmVisitAdmin, saveFarmVisitCooldown,
  loadFarmShopAdmin, saveFarmShopItem, resetFarmShopForm, onFarmShopTypeChange, editFarmShopItem, delFarmShopItem, restockFarmShopItem, addFsCostRow, removeFsCostRow,
  loadActivities, saveActivity, settleActivity, deleteActivity,
  loadTasks, saveTaskForm, toggleTask, deleteTaskRow,
  loadPushes, confirmPush, rejectPush,
  loadSeniorityPerms, onSeniorityModChange, saveSeniorityPerms,
  loadSeniorityAccounts, viewSeniorityLedger, loadSeniorityPending, retrySeniorityPending,
  testGrantToUser, searchGrantUsers, pickGrantUser,
});

// 悬浮提示：白色气泡，跟随鼠标显示在鼠标上方（替代原生黑色提示）
(function setupFloatingTip() {
  let tip = null;
  function ensure() {
    if (!tip) { tip = document.createElement('div'); tip.id = 'floating-tip'; document.body.appendChild(tip); }
    return tip;
  }
  document.addEventListener('mouseover', (e) => {
    const t = e.target && e.target.closest && e.target.closest('.reason-clamp');
    if (!t) return;
    // 仅当内容超过两行（被截断）时才显示完整提示
    if (t.scrollHeight <= t.clientHeight + 1) return;
    const txt = t.getAttribute('data-tip') || '';
    if (!txt) return;
    const el = ensure();
    el.textContent = txt;
    el.style.display = 'block';
  });
  document.addEventListener('mousemove', (e) => {
    if (!tip || tip.style.display !== 'block') return;
    const w = tip.offsetWidth, h = tip.offsetHeight;
    let left = e.clientX + 14;
    let top = e.clientY - h - 14; // 鼠标上方
    if (top < 4) top = e.clientY + 18; // 顶部空间不足则显示在下方
    if (left + w > window.innerWidth - 8) left = window.innerWidth - w - 8;
    if (left < 8) left = 8;
    tip.style.left = left + 'px';
    tip.style.top = top + 'px';
  });
  document.addEventListener('mouseout', (e) => {
    const t = e.target && e.target.closest && e.target.closest('.reason-clamp');
    if (t && tip) tip.style.display = 'none';
  });
})();

// 身份组预览胶囊：点击复制 <@&ID>（事件委托，剪贴板不可用时降级为 textarea+execCommand）
(function setupRoleMentionCopy() {
  async function copyText(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try { await navigator.clipboard.writeText(text); return true; } catch { /* 降级 */ }
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
  document.addEventListener('click', async (e) => {
    const t = e.target && e.target.closest && e.target.closest('.role-mention');
    if (!t) return;
    const id = t.getAttribute('data-role-id') || '';
    if (!id) return;
    const text = `<@&${id}>`;
    const ok = await copyText(text);
    if (ok) toast('已复制身份组提及，可在 Discord 中粘贴预览', 'ok');
    else toast(`自动复制失败，请手动复制：${text}`, 'err');
  });
})();

init();
