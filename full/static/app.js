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
    state.publicPage = 1;
    loadPublic(false);
  }, 30000);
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
  el.innerHTML = `
    <div class="admin-layout">
      <aside class="admin-sidebar">
        <div class="admin-nav-item ${state.tab === 'users' ? 'active' : ''}" onclick="switchTab('users')">用户查询</div>
        <div class="admin-nav-item ${state.tab === 'records' ? 'active' : ''}" onclick="switchTab('records')">处罚记录</div>
        <div class="admin-nav-item ${state.tab === 'mods' ? 'active' : ''}" onclick="switchTab('mods')">管理员</div>
        <div class="admin-nav-item ${state.tab === 'audit' ? 'active' : ''}" onclick="switchTab('audit')">操作日志</div>
        ${isOwner ? `<div class="admin-nav-item ${state.tab === 'settings' ? 'active' : ''}" onclick="switchTab('settings')">设置</div>` : ''}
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
  navs.forEach((n) => { if (n.textContent.includes({ users: '用户查询', records: '处罚记录', mods: '管理员', audit: '操作日志', settings: '设置' }[tab])) n.classList.add('active'); });
  const content = $('#admin-content');
  if (!content) return;
  if (tab === 'users') renderUsersTab(content);
  else if (tab === 'records') renderRecordsTab(content);
  else if (tab === 'mods') renderModsTab(content);
  else if (tab === 'audit') renderAuditTab(content);
  else if (tab === 'settings') renderSettingsTab(content);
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
    if (seq === state.profileReq) toast(e.message, 'err');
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
        <div class="profile-name">${esc(u.username ?? '未知用户')}</div>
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
  if (state.me.moderator.role !== 'owner') { content.innerHTML = '<div class="empty">仅所有者可配置</div>'; return; }
  content.innerHTML = `
    <div class="tab-head"><h2 class="tab-title">设置 · Bot 身份组配置</h2></div>
    <div class="empty" id="settings-loading">加载中…</div>
    <form id="settings-form" style="display:none; max-width:560px" onsubmit="return false"></form>`;
  try {
    const cfg = await api('/api/settings');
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
      <div class="form-group"><label>留档频道 ID（处罚公示消息统一发到此频道）</label>
        <input id="s-archive" placeholder="如 123456789012345678（不填则发到指令所在频道）" value="${esc(cfg.archive_channel_id ?? '')}"></div>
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
  };
  try {
    await api('/api/settings', { method: 'PUT', body: JSON.stringify(body) });
    toast('配置已保存，Bot 已同步生效', 'ok');
  } catch (e) { toast('保存失败：' + e.message, 'err'); }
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

init();
