/* 综合管理前端 · 资历只读页/权限/主配置/测试发放/后台查询（自 admin-seniority.js 拆出）。 */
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
    state.propEffectTypes = data.effect_types || [];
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
        <label style="font-size:12px;color:var(--text-dim)">手续费起征金额（红包金额大于此值才收，0=不设免收额）<br><input id="rp-fee-threshold" type="number" min="0" max="1000" step="1" value="${cfg.red_packet_fee_threshold ?? 0}" style="width:210px"></label>
        <label style="font-size:12px;color:var(--text-dim)">手续费比例（%，0=不收取）<br><input id="rp-fee-percent" type="number" min="0" max="100" step="1" value="${cfg.red_packet_fee_percent ?? 0}" style="width:150px"></label>
        <label style="font-size:12px;color:var(--text-dim)">默认备注（用 | 分隔候选）<br><input id="rp-remarks" value="${esc(cfg.red_packet_default_remarks || '')}" placeholder="来取我资历|是兄弟就来领我" style="min-width:280px"></label>
        <label style="font-size:12px;color:var(--text-dim)">手气王身份组 ID（可留空）<br><input id="rp-lucky-role" value="${esc(cfg.red_packet_lucky_role_id || '')}" placeholder="纯数字 ID" style="min-width:190px"></label>
        <label style="font-size:12px;color:var(--text-dim)">手气王时长（分钟，0=不启用）<br><input id="rp-lucky-min" type="number" min="0" max="525600" value="${cfg.red_packet_lucky_duration_minutes ?? 0}" style="width:150px"></label>
        <label style="font-size:12px;color:var(--text-dim)">红包鸡屎身份组 ID（留空=不能塞鸡屎）<br><input id="rp-jishi-role" value="${esc(cfg.rp_jishi_role_id || '')}" placeholder="纯数字 ID" style="min-width:200px"></label>
        <label style="font-size:12px;color:var(--text-dim)">鸡屎身份组时长（分钟，0=不启用）<br><input id="rp-jishi-min" type="number" min="0" max="525600" value="${cfg.rp_jishi_duration_minutes ?? 0}" style="width:170px"></label>
        <label style="font-size:12px;color:var(--text-dim)">抽到鸡屎给多少斤（0=只给身份组）<br><input id="rp-jishi-reward" type="number" min="0" max="100" step="0.1" value="${cfg.rp_jishi_reward ?? 0.5}" style="width:200px"></label>
      </div>
      <div class="form-hint">拼手气红包，每人至少 1 资历；备注留空时从上面候选中随机取一条。上限受 Discord 约束：个数 1-99，金额 1-1000。</div>
      <div class="form-hint">红包手续费：红包总金额严格大于「手续费起征金额」时，按红包总金额 × 手续费比例计算（四舍五入到整数资历），在红包金额之外由发送者额外支付后才可发出；等于门槛不收。手续费不进入红包奖池、不参与退款。起征0且比例大于0时所有红包都收；比例0关闭收费。</div>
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
        <select id="prop-effect-type" title="效果类型">${propEffectOptionsHtml()}</select>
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
    red_packet_fee_threshold: parseInt($('#rp-fee-threshold').value, 10) || 0,
    red_packet_fee_percent: parseInt($('#rp-fee-percent').value, 10) || 0,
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
  if (!/^(?:\d{17,20}|acy-owner|acy_[0-9a-f]{24})$/i.test(targetUserId)) { toast('请填写有效的目标用户 ID（Discord 纯数字 ID 或 acy 测试账号 ID）', 'err'); return; }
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
