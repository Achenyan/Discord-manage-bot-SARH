/* 综合管理前端 · 管理面板各 Tab 与初始化（自 app.js 拆出，加载顺序在 app.js 核心之后）。 */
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
  loadFarmWorkshopAdmin, saveFarmWorkshopAdmin, addFarmWorkshopIngredient, removeFarmWorkshopIngredient, addFarmWorkshopOutput, removeFarmWorkshopOutput, saveFarmWorkshopPlayerWorker, saveFarmWorkshopPlayerWorkerByInput,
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
