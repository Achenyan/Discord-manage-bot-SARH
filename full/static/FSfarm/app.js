/** FS Farm web client */
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

const SLOT_POINTS = [
  { x: 176, y: 184 }, { x: 400, y: 184 }, { x: 624, y: 184 }, { x: 848, y: 184 },
  { x: 176, y: 368 }, { x: 400, y: 368 }, { x: 624, y: 368 }, { x: 848, y: 368 },
  { x: 176, y: 552 }, { x: 400, y: 552 }, { x: 624, y: 552 }, { x: 848, y: 552 },
];
const state = {
  bootstrap: null,
  userId: '',
  farm: null,
  view: 'farm',
  shopCategory: 'SEED',
  selectedSlot: null,
  visit: null,
  visitSelectedSlot: null,
  visitTargetId: '',
  busy: false,
  notices: '',
  relandPreviewKey: '',
  relandMessage: '',
  display: null,
};

let toastTimer = null;
let modalResolver = null;
const appliedThemeVars = new Set();

function setBusy(value) {
  state.busy = !!value;
  // busy 变化会切换离线开关的 disabled，无论在单项、批量还是购物 finally 中都必须同步 DOM。
  if (typeof renderPlayerSelect === 'function') renderPlayerSelect();
}

function getDisplay(path, fallback = '') {
  const root = state.display || state.bootstrap?.display || {};
  let cur = root;
  for (const part of String(path || '').split('.')) {
    if (cur == null || typeof cur !== 'object' || !(part in cur)) return fallback;
    cur = cur[part];
  }
  return cur === undefined || cur === null ? fallback : cur;
}
function t(path, params = {}) {
  const template = getDisplay(path, '');
  if (typeof template !== 'string') return '';
  const out = template.replace(/\{(\w+)\}/g, (_m, key) => {
    const value = params[key];
    return value === undefined || value === null ? '' : String(value);
  });
  return out.replace(/\{\w+\}/g, '');
}
function uiIcons() {
  return getDisplay('assets.icons', {}) || {};
}
function applyStaticDisplay() {
  document.title = t('meta.title');
  $$('[data-ui]').forEach((el) => { el.textContent = t(el.dataset.ui); });
  $$('[data-ui-alt]').forEach((el) => { el.setAttribute('alt', t(el.dataset.uiAlt)); });
  $$('[data-ui-aria]').forEach((el) => { el.setAttribute('aria-label', t(el.dataset.uiAria)); });
  $$('[data-ui-placeholder]').forEach((el) => { el.setAttribute('placeholder', t(el.dataset.uiPlaceholder)); });
  $$('[data-ui-src]').forEach((el) => { el.setAttribute('src', getDisplay(el.dataset.uiSrc, '')); });
  $$('[data-ui-href]').forEach((el) => { el.setAttribute('href', getDisplay(el.dataset.uiHref, '')); });
  const images = getDisplay('assets.images', {}) || {};
  for (const [name, value] of Object.entries(images)) {
    if (String(name) === '--asset-background') continue;
    if (String(name).startsWith('--')) {
      const raw = String(value || '');
      const cssValue = raw.startsWith('url(') ? raw : `url("${raw.replace(/"/g, '\\"')}")`;
      document.documentElement.style.setProperty(name, cssValue);
    }
  }
  applyCurrentBackground();
}
function syncDisplayFromBootstrap(boot) {
  if (boot && boot.display) state.display = boot.display;
  applyStaticDisplay();
}

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function fmtNum(n, digits = 2) {
  const v = Number(n);
  if (!Number.isFinite(v)) return '0';
  return String(Math.round(v * 10 ** digits) / 10 ** digits);
}
function realDuration(ms) {
  const v = Math.max(0, Number(ms) || 0);
  if (v <= 0) return t('weather.imminent');
  if (v >= 3600000) return t('weather.hours', { n: fmtNum(v / 3600000, 1) });
  if (v >= 60000) return t('weather.minutes', { n: Math.ceil(v / 60000) });
  return t('weather.seconds', { n: Math.max(1, Math.ceil(v / 1000)) });
}
function cropName(cropId) {
  return state.bootstrap?.crops?.find((c) => c.id === cropId)?.name || cropId || t('errors.noCrop');
}
function shopItemName(itemId) {
  return state.bootstrap?.shopItems?.find((i) => i.id === itemId)?.name || itemId || t('errors.unknownTool');
}
function compostPctOf(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}
function compostMultText(value) {
  return `×${fmtNum(value, 2)}`;
}
function fruitIcon(cropId) {
  return state.bootstrap?.crops?.find((c) => c.id === cropId)?.fruitIcon || uiIcons().fruitFallback || '';
}
function seedIcon(cropId) {
  return state.bootstrap?.crops?.find((c) => c.id === cropId)?.seedIcon || uiIcons().seedFallback || '';
}
function toolIcon(itemId) {
  const item = state.bootstrap?.shopItems?.find((i) => String(i.id) === String(itemId));
  if (item?.icon) return item.icon;
  return uiIcons().normalFertilizer || '';
}
function shopItemIcon(item) {
  if (!item) return uiIcons().normalFertilizer || '';
  if (item.icon) return item.icon;
  if (item.category === 'SEED') return seedIcon(item.cropId);
  if (item.category === 'FARM_TOOL') return toolIcon(item.id);
  if (item.category === 'FARM_RECYCLE') return uiIcons().fruitFallback || '';
  return uiIcons().normalFertilizer || '';
}
function iconButton({ actionAttr = 'data-action', action, item = '', crop = '', icon, title, primary = false, small = false, disabled = false }) {
  const classes = `btn btn-icon${primary ? ' btn-primary' : ''}${small ? ' btn-sm' : ''}`;
  return `<button class="${classes}" type="button" ${actionAttr}="${esc(action)}"${item ? ` data-item="${esc(item)}"` : ''}${crop ? ` data-crop="${esc(crop)}"` : ''} title="${esc(title)}" aria-label="${esc(title)}"${disabled ? ' disabled' : ''}><img src="${esc(icon)}" alt="" /></button>`;
}
function rowPos(row) { return `${(Number(row) / 3 * 100).toFixed(4)}%`; }
function pctX(px) { return `${(px / 1024 * 100).toFixed(5)}%`; }
function pctY(px) { return `${(px / 720 * 100).toFixed(5)}%`; }

function toast(message, isError = false) {
  const el = $('#toast');
  el.textContent = String(message || '');
  el.hidden = false;
  el.classList.toggle('is-error', !!isError);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 4200);
}

async function api(path, options = {}) {
  const init = { method: options.method || 'GET', headers: { 'Content-Type': 'application/json' } };
  if (options.body !== undefined) init.body = JSON.stringify(options.body);
  const res = await fetch(path, init);
  let data = null;
  try { data = await res.json(); } catch { /* ignore */ }
  if (!res.ok || (data && data.ok === false)) {
    const err = new Error((data && data.error) || t('common.requestFailed', { status: res.status }));
    err.status = res.status;
    throw err;
  }
  return data;
}

function activeVisitKey() { return `fsfarm_active_visit:${state.userId}`; }

function applyLandTheme(landKey) {
  const land = state.bootstrap?.lands?.find((l) => l.key === landKey);
  const themes = getDisplay('themes', {}) || {};
  const theme = land?.theme || 'neutral';
  const vars = themes[theme] || themes.neutral || {};
  const nextNames = new Set(Object.keys(vars));
  for (const name of appliedThemeVars) {
    if (!nextNames.has(name)) document.body.style.removeProperty(name);
  }
  for (const [name, value] of Object.entries(vars)) document.body.style.setProperty(name, String(value));
  appliedThemeVars.clear();
  for (const name of nextNames) appliedThemeVars.add(name);
  if (document.body.dataset.landTheme !== theme) document.body.dataset.landTheme = theme;
}
function applyCurrentTheme() {
  if (state.view === 'reland' && state.relandPreviewKey) {
    applyLandTheme(state.relandPreviewKey);
    return;
  }
  if (state.view === 'visit' && state.visit?.host?.land?.key) {
    applyLandTheme(state.visit.host.land.key);
    return;
  }
  applyLandTheme(state.farm?.player?.land || '');
}

function applyFarmBackground(key) {
  const backgrounds = getDisplay('assets.backgrounds', {}) || {};
  const raw = String(backgrounds[key] || backgrounds.default || '');
  if (!raw) return;
  const cssValue = raw.startsWith('url(') ? raw : `url("${raw.replace(/"/g, '\\"')}")`;
  document.documentElement.style.setProperty('--asset-background', cssValue);
}

function applyCurrentBackground() {
  const visitHost = state.view === 'visit' && state.visit?.host?.player ? state.visit.host.player : null;
  const key = visitHost ? visitHost.backgroundKey : state.farm?.player?.backgroundKey;
  applyFarmBackground(key || '');
}

function openModal({ title, text, input = false, placeholder = '', confirmText = t('common.confirm'), cancelText = t('common.cancel'), titleClass = '', maxChars = 0, choices = null, hideCancel = false }) {
  return new Promise((resolve) => {
    modalResolver = resolve;
    const titleEl = $('#modalTitle');
    titleEl.textContent = title;
    titleEl.className = titleClass || '';
    $('#modalText').textContent = text;
    const inputWrap = $('#modalInputWrap');
    const inputEl = $('#modalInput');
    const selectEl = $('#modalSelect');
    const hasChoices = Array.isArray(choices) && choices.length > 0;
    inputWrap.hidden = !(input || hasChoices);
    inputEl.hidden = hasChoices;
    inputEl.value = '';
    inputEl.placeholder = placeholder;
    inputEl.removeAttribute('maxlength');
    inputEl.classList.toggle('message-input', maxChars > 0 && !hasChoices);
    inputEl.oninput = maxChars > 0 && !hasChoices ? () => {
      const chars = Array.from(inputEl.value);
      if (chars.length > maxChars) inputEl.value = chars.slice(0, maxChars).join('');
    } : null;
    if (selectEl) {
      selectEl.hidden = !hasChoices;
      selectEl.disabled = !hasChoices;
      if (hasChoices) {
        selectEl.innerHTML = choices.map((c) => `<option value="${esc(c.value)}">${esc(c.label)}</option>`).join('');
        selectEl.value = String(choices[0].value);
      } else {
        selectEl.innerHTML = '';
      }
    }
    $('#modalConfirmBtn').textContent = confirmText;
    $('#modalCancelBtn').textContent = cancelText;
    $('#modalCancelBtn').hidden = !!hideCancel;
    $('#modalBackdrop').hidden = false;
    if (input || hasChoices) {
      setTimeout(() => {
        if (hasChoices && selectEl) selectEl.focus();
        else inputEl.focus();
      }, 20);
    }
  });
}
function closeModal(value) {
  $('#modalBackdrop').hidden = true;
  if (modalResolver) { const r = modalResolver; modalResolver = null; r(value); }
}
function askConfirm(title, text, confirmText = t('common.confirm')) {
  return openModal({ title, text, confirmText }).then((v) => v === true);
}

function renderTop() {
  const p = state.farm?.player;
  const weather = state.farm?.weather || state.bootstrap?.weather;
  const chips = [];
  if (p) {
    chips.push(`<span class="stat-chip">${esc(t('top.seniority'))} <strong>${esc(p.seniority)}</strong></span>`);
    chips.push(`<span class="stat-chip">${esc(t('top.chickenShit'))} <strong>${esc(p.chickenShit)}</strong> ${esc(t('top.jin'))}</span>`);
  }
  if (weather) chips.push(`<span class="stat-chip">${esc(t('top.weather'))} <strong>${esc(weather.name)}</strong></span>`);
  if (p?.titles?.length) chips.push(`<span class="stat-chip">${esc(t('top.title'))} <strong>${esc(p.titles[p.titles.length - 1])}</strong></span>`);
  $('#topStats').innerHTML = chips.join('');
}

function renderPlayerSelect() {
  const p = state.farm?.player || state.bootstrap?.currentUser || {};
  const nameEl = $('#accountName');
  if (nameEl) nameEl.textContent = state.bootstrap?.currentUser?.name || p.name || '';
  const login = $('#discordLoginBtn');
  const logout = $('#logoutLink');
  if (login) login.hidden = !!state.bootstrap;
  if (logout) logout.hidden = !state.bootstrap;
  const settingsBtn = $('#settingsTabBtn');
  if (settingsBtn) settingsBtn.hidden = !state.bootstrap?.isOwner;
  const offlineBtn = $('#offlineToggleBtn');
  if (offlineBtn) {
    const active = !!state.farm?.player?.offlineMode;
    offlineBtn.hidden = !state.bootstrap || !state.farm?.player?.land;
    offlineBtn.textContent = t(active ? 'farm.offline.buttonActive' : 'farm.offline.buttonIdle');
    offlineBtn.title = t(active ? 'farm.offline.buttonTitleActive' : 'farm.offline.buttonTitleIdle');
    offlineBtn.setAttribute('aria-label', t(active ? 'farm.offline.buttonAriaActive' : 'farm.offline.buttonAriaIdle'));
    offlineBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
    offlineBtn.classList.toggle('is-active', active);
    offlineBtn.disabled = state.busy;
  }
}

function renderViewVisibility() {
  for (const name of ['farm', 'shop', 'visit', 'reland', 'settings']) {
    const section = $(`#view-${name}`);
    if (section) section.hidden = state.view !== name;
  }
  $$('#mainTabs .nav-tab').forEach((b) => b.classList.toggle('is-active', b.dataset.view === state.view));
}

function renderAll() {
  if (state.view === 'reland' && !state.farm?.player?.land) {
    state.view = 'farm';
    state.relandPreviewKey = '';
  }
  renderTop();
  renderPlayerSelect();
  renderViewVisibility();
  applyCurrentTheme();
  applyCurrentBackground();
  if (state.view === 'farm') renderFarm();
  else if (state.view === 'shop') renderShop();
  else if (state.view === 'visit') renderVisit();
  else if (state.view === 'reland') renderReland();
  else if (state.view === 'settings') renderSettings();
}

function renderWeatherBar() {
  const w = state.farm?.weather;
  if (!w) { $('#weatherBar').innerHTML = ''; return; }
  const remain = (Number(w.nextSwitchAt) || 0) - Date.now();
  $('#weatherBar').innerHTML = `
    <span class="weather-title">${esc(t('weather.current', { name: w.name }))}</span>
    <span class="weather-effect">${esc(w.effectText)}</span>
    ${w.forecastName ? `<span class="weather-forecast">${esc(t('weather.forecast', { name: w.forecastName }))}</span>` : ''}
    <span class="weather-timer">${esc(t('weather.timer', { remain: realDuration(remain) }))}</span>`;
}

function renderClaim() {
  const area = $('#claimArea');
  const lands = state.bootstrap?.lands || [];
  area.hidden = false;
  area.innerHTML = `
    <div class="claim-area">
      <h2>${esc(t('claim.title'))}</h2>
      <p class="claim-sub">${esc(t('claim.subtitle'))}</p>
      <div class="claim-grid">
        ${lands.map((l) => `
          <article class="claim-card">
            <div class="claim-map" style="background-image:url('${esc(l.image)}')"></div>
            <div class="claim-body">
              <h3>${esc(l.name)}</h3>
              <p><strong>${esc(l.effectText)}</strong></p>
              <p>${esc(l.claimDescription || '')}</p>
              <button class="btn btn-primary" type="button" data-land="${esc(l.key)}">${esc(t('claim.button', { name: l.name }))}</button>
            </div>
          </article>`).join('')}
      </div>
    </div>`;
}

function renderStage(container, plots, land, mode) {
  if (!container || !land) return;
  const map = new Map((plots || []).map((p) => [p.slot, p]));
  container.style.backgroundImage = `url('${land.image}')`;
  container.innerHTML = '';
  const frag = document.createDocumentFragment();
  const pitCol = Number(land.pitColumn) || 0;

  // Draw each giant group once: pit + giant sprite
  for (const p of plots || []) {
    if (!p || !p.isGiant || p.slot !== p.giantRep) continue;
    const pt = SLOT_POINTS[p.slot];
    if (p.isGigantamax) {
      const gmax = getDisplay('assets.gigantamax', {}) || {};
      const pitSrc = gmax.pits?.[land.key] || '';
      const cropSrc = gmax.crops?.[p.cropId] || '';
      if (pitSrc && cropSrc) {
        const cx = pt.x + 224;
        const cy = pt.y + 184;
        const stage = document.createElement('div');
        stage.className = 'gigantamax-stage';
        stage.setAttribute('aria-hidden', 'true');
        stage.style.left = pctX(cx - 384);
        stage.style.top = pctY(cy - 315);
        stage.style.width = pctX(768);
        stage.style.height = pctY(630);
        const pit = document.createElement('img');
        pit.className = 'gigantamax-pit';
        pit.src = pitSrc;
        pit.alt = '';
        const crop = document.createElement('img');
        crop.className = 'gigantamax-crop';
        crop.src = cropSrc;
        crop.alt = '';
        stage.appendChild(pit);
        stage.appendChild(crop);
        frag.appendChild(stage);
      }
      continue;
    }
    const pit = document.createElement('div');
    pit.className = 'giant-pit';
    pit.style.left = pctX(pt.x - 112);
    pit.style.top = pctY(pt.y - 92);
    pit.style.width = pctX(448);
    pit.style.height = pctY(368);
    pit.style.backgroundPosition = `${pitCol * 50}% 0%`;
    frag.appendChild(pit);
    if (p.mineExploded) {
      const explosion = document.createElement('img');
      explosion.className = 'potato-mine-explosion';
      explosion.src = getDisplay('assets.effects.potatoMineExplosion', '');
      explosion.alt = '';
      explosion.draggable = false;
      explosion.setAttribute('aria-hidden', 'true');
      explosion.style.left = pctX(pt.x - 16);
      explosion.style.top = pctY(pt.y - 62);
      explosion.style.width = pctX(256);
      explosion.style.height = pctY(256);
      frag.appendChild(explosion);
      continue;
    }
    const giant = document.createElement('div');
    giant.className = `giant-sprite${p.isGold ? ' is-gold' : ''}`;
    giant.style.left = pctX(pt.x - 16);
    giant.style.top = pctY(pt.y - 62);
    giant.style.width = pctX(256);
    giant.style.height = pctY(256);
    giant.style.backgroundPosition = `${rowPos(p.cropRow)} 0%`;
    frag.appendChild(giant);
  }

  for (const p of plots || []) {
    if (!p || p.empty || p.blocked || p.isGiant) continue;
    const pt = SLOT_POINTS[p.slot];
    const sprite = document.createElement('div');
    sprite.className = 'crop-sprite';
    sprite.style.left = pctX(pt.x - 64);
    sprite.style.top = pctY(pt.y - 68);
    sprite.style.width = pctX(128);
    sprite.style.height = pctY(128);
    sprite.style.backgroundPosition = `${(p.stageIndex + 1) * 25}% ${rowPos(p.cropRow)}`;
    frag.appendChild(sprite);
  }

  for (let slot = 0; slot < 12; slot++) {
    const pt = SLOT_POINTS[slot];
    const p = map.get(slot) || { slot, empty: true, buff: false };
    const targetSlot = p.isGiant ? p.giantRep : slot;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'plot-hit';
    btn.dataset.slot = String(targetSlot);
    btn.style.left = pctX(pt.x - 112);
    btn.style.top = pctY(pt.y - 92);
    btn.style.width = pctX(224);
    btn.style.height = pctY(184);
    let caption = '';
    if (p.empty) {
      btn.classList.add('is-empty');
      caption = p.buff ? t('farm.plot.emptyCompost', { mult: fmtNum(p.buffMultiplier || 1, 2) }) : t('farm.plot.empty');
    } else if (p.isGiant) {
      btn.classList.add('is-giant');
      if (p.isGold) btn.classList.add('is-gold-giant');
      if (p.isGigantamax) btn.classList.add('is-gigantamax');
      if (slot === p.giantRep) caption = t(p.isGigantamax ? 'farm.plot.gigantamax' : (p.isGold ? 'farm.plot.goldGiant' : 'farm.plot.giant'), { crop: p.cropName });
      btn.title = t(p.isGigantamax ? 'farm.plot.gigantamaxTitle' : (p.isGold ? 'farm.plot.goldGiantTitle' : 'farm.plot.giantTitle'), { crop: p.cropName });
    } else if (p.blocked) {
      btn.classList.add('is-blocked');
      if (p.destroyed && p.destroyedReason === 'stolen') caption = t('farm.plot.stolen', { name: p.stolenByName });
      else if (p.destroyed) caption = t('farm.plot.stormDestroyed');
      else if (p.dryWithered) caption = t('farm.plot.dryDead');
      else caption = t('farm.plot.blocked');
    } else {
      caption = t('farm.plot.cropStatus', {
        crop: p.cropName,
        stage: p.stageLabel,
        dry: p.dry ? t('farm.plot.drySuffix') : '',
        compost: p.buff ? t('farm.plot.compostSuffix', { mult: fmtNum(p.buffMultiplier || 1, 2) }) : '',
      });
    }
    const selected = (mode === 'visit' ? state.visitSelectedSlot : state.selectedSlot) === targetSlot;
    if (selected) btn.classList.add('is-selected');
    if (caption) {
      const span = document.createElement('span');
      span.className = 'plot-caption';
      span.textContent = caption;
      btn.appendChild(span);
    }
    frag.appendChild(btn);
  }
  container.appendChild(frag);
}

function detailTextBlock(p) {
  const parts = [];
  if (p.buff) parts.push(`<span class="badge badge-warn">${esc(t('farm.badges.compost', { mult: fmtNum(p.buffMultiplier || 1, 2), pct: compostPctOf(p.buffPct) }))}</span>`);
  if (p.dry) parts.push(`<span class="badge badge-danger">${esc(t('farm.badges.dry'))}</span>`);
  if (p.weedCount > 0) parts.push(`<span class="badge badge-good">${esc(t('farm.badges.weed', { pct: p.weedBonusPct ?? 0, auto: p.weedAuto ? t('farm.badges.weedAuto') : '' }))}</span>`);
  if (p.fertPct > 0) parts.push(`<span class="badge badge-good">${esc(t('farm.badges.fertilizer', { pct: p.fertPct }))}</span>`);
  const weatherMult = Number(p.weatherMult);
  if (p.weatherMult !== null && p.weatherMult !== undefined && Number.isFinite(weatherMult) && Math.abs(weatherMult - 1) > 0.0001) {
    parts.push(`<span class="badge badge-warn">${esc(t('farm.badges.weather', { mult: fmtNum(weatherMult, 3) }))}</span>`);
  }
  return parts.join('');
}

function renderFarm() {
  if (!state.farm) return;
  const player = state.farm.player;
  const farmArea = $('#farmArea');
  const claimArea = $('#claimArea');
  const careRail = $('#farmCareRail');
  if (!player.land) {
    farmArea.hidden = true;
    const exhibitPanel = $('#farmExhibit');
    if (exhibitPanel) { exhibitPanel.hidden = true; exhibitPanel.innerHTML = ''; }
    if (careRail) { careRail.hidden = true; careRail.innerHTML = ''; }
    const grid = careRail?.closest('.farm-grid');
    if (grid) grid.classList.remove('has-care-rail');
    renderClaim();
    return;
  }
  claimArea.hidden = true;
  farmArea.hidden = false;
  renderWeatherBar();
  const noticeBox = $('#noticeBox');
  if (state.notices) {
    noticeBox.hidden = false;
    noticeBox.innerHTML = `<div class="notice-title">${esc(t('farm.noticeTitle'))}</div><div class="notice-text">${esc(state.notices)}</div>`;
  } else {
    noticeBox.hidden = true;
    noticeBox.textContent = '';
  }
  const offlineNotice = $('#offlineNotice');
  if (offlineNotice) {
    if (player.offlineMode) {
      offlineNotice.hidden = false;
      offlineNotice.innerHTML = `<div class="offline-notice-title">${esc(t('farm.offline.noticeTitle'))}</div><div>${esc(t('farm.offline.notice'))}</div>`;
    } else {
      offlineNotice.hidden = true;
      offlineNotice.textContent = '';
    }
  }
  if (careRail) {
    const kinds = new Set(Array.isArray(player.ownedToolKinds) ? player.ownedToolKinds : []);
    const land = state.farm.land;
    const shopItems = state.bootstrap?.shopItems || [];
    const iconForKind = (kind, fallback) => shopItems.find((it) => it.toolKind === kind && it.icon)?.icon || fallback;
    const buttons = [];
    const hasWaterablePlots = (state.farm.plots || []).some((p) => p && p.canWater === true);
    const hasWeedablePlots = (state.farm.plots || []).some((p) => p && p.canWeed === true);
    if (!player.offlineMode && kinds.has('GOLDEN_WATERING_CAN') && hasWaterablePlots) {
      buttons.push(`<button class="farm-care-btn" type="button" data-care-action="water_all" title="${esc(t('farm.careWaterTitle'))}"><img src="${esc(iconForKind('GOLDEN_WATERING_CAN', uiIcons().goldenWateringCan))}" alt="" /><span>${esc(t('farm.careWaterLabel'))}</span></button>`);
    }
    if (!player.offlineMode && kinds.has('GOLDEN_GLOVES') && hasWeedablePlots) {
      buttons.push(`<button class="farm-care-btn" type="button" data-care-action="weed_all" title="${esc(t('farm.careWeedTitle'))}"><img src="${esc(iconForKind('GOLDEN_GLOVES', uiIcons().goldenGloves))}" alt="" /><span>${esc(t('farm.careWeedLabel'))}</span></button>`);
    }
    if (state.view === 'farm' && !player.offlineMode && state.farm?.canBulkClear === true) {
      buttons.push(`<button class="farm-care-btn farm-care-btn-clear" type="button" data-care-action="clear_all" title="${esc(t('farm.careClearTitle'))}" aria-label="${esc(t('farm.careClearAria'))}"><img src="${esc(uiIcons().goldenShovel)}" alt="" /><span>${esc(t('farm.careClearLabel'))}</span></button>`);
    }
    if (!player.offlineMode && kinds.has('DIAMOND_HOE')) {
      buttons.push(`<button class="farm-care-btn" type="button" data-care-action="compost_all" title="${esc(t('farm.careDiamondTitle'))}"><img src="${esc(uiIcons().diamondHoe)}" alt="" /><span>${esc(t('farm.careDiamondLabel'))}</span></button>`);
    }
    if (!player.offlineMode && kinds.has('MOWER')) {
      buttons.push(`<button class="farm-care-btn" type="button" data-care-action="harvest_all" title="${esc(t('farm.careMowerTitle'))}"><img src="${esc(uiIcons().mower)}" alt="" /><span>${esc(t('farm.careMowerLabel'))}</span></button>`);
    }
    if (!player.offlineMode && kinds.has('BASIN')) {
      buttons.push(`<button class="farm-care-btn" type="button" data-care-action="fertilize_all" title="${esc(t('farm.careBasinTitle'))}"><img src="${esc(uiIcons().basin)}" alt="" /><span>${esc(t('farm.careBasinLabel'))}</span></button>`);
    }
    if (!player.offlineMode && kinds.has('SEED_BAG')) {
      buttons.push(`<button class="farm-care-btn" type="button" data-care-action="plant_all" title="${esc(t('farm.careSeedBagTitle'))}"><img src="${esc(uiIcons().seedBag)}" alt="" /><span>${esc(t('farm.careSeedBagLabel'))}</span></button>`);
    }
    careRail.innerHTML = buttons.join('');
    careRail.hidden = buttons.length === 0;
    const grid = careRail.closest('.farm-grid');
    if (grid) grid.classList.toggle('has-care-rail', buttons.length > 0);
  }
  renderStage($('#farmStage'), state.farm.plots, state.farm.land, 'farm');
  renderFarmDetail();
  renderInventory();
  renderFarmExhibitPanel();
}

function renderInventory() {
  const p = state.farm?.player;
  if (!p) return;
  const items = [];
  const crops = state.bootstrap?.crops || [];
  const seeds = Object.entries(p.seeds || {}).filter(([, n]) => n > 0);
  for (const [cropId, qty] of seeds) items.push({ label: t('farm.inventorySeed', { crop: cropName(cropId) }), icon: seedIcon(cropId), qty, kind: 'seed' });
  const tools = Object.entries(p.tools || {}).filter(([, n]) => n > 0);
  for (const [itemId, qty] of tools) items.push({ label: shopItemName(itemId), icon: toolIcon(itemId), qty, kind: 'tool' });
  const harvests = Object.entries(p.crops || {}).filter(([, n]) => n > 0);
  for (const [cropId, qty] of harvests) items.push({ label: t('farm.inventoryWarehouse', { crop: cropName(cropId) }), icon: fruitIcon(cropId), qty, kind: 'harvest' });
  const totalQty = items.reduce((sum, item) => sum + Math.max(0, Number(item.qty) || 0), 0);
  const slotCount = Math.max(Number(getDisplay('farm.inventorySlotCount', 0)) || 0, items.length, 1);
  const slots = [];
  for (let i = 0; i < slotCount; i++) {
    const item = items[i];
    if (!item) {
      slots.push('<div class="mc-slot is-empty" aria-hidden="true"></div>');
      continue;
    }
    const title = `${item.label} ×${item.qty}`;
    slots.push(`<div class="mc-slot is-filled is-${item.kind}" title="${esc(title)}" aria-label="${esc(title)}">
      <img class="mc-slot-icon" src="${esc(item.icon)}" alt="" />
      <span class="mc-slot-count">${esc(item.qty)}</span>
    </div>`);
  }
  const emptyHint = items.length ? '' : `<div class="inv-empty-hint">${esc(t('farm.inventoryEmpty'))}</div>`;
  $('#farmInventory').innerHTML = `<div class="mc-inventory-panel">
    <div class="mc-inventory-title"><span>${esc(t('farm.inventoryTitle'))}</span><span class="mc-inventory-total">共 ${items.length} 种 / ${totalQty} 件</span></div>
    <div class="mc-inventory-grid">${slots.join('')}</div>
    ${emptyHint}
  </div>`;
}

function exhibitCardHtml(exhibit) {
  if (!exhibit || !exhibit.image) return '';
  const title = exhibit.title || t('farm.exhibit.title');
  const alt = exhibit.alt || title;
  return `<div class="exhibit-card">
    <div class="exhibit-card-head"><h3>${esc(title)}</h3></div>
    <div class="exhibit-frame"><img class="exhibit-image" src="${esc(exhibit.image)}" alt="${esc(alt)}" loading="lazy" /></div>
  </div>`;
}

function renderVisitExhibit(exhibit) {
  const container = $('#visitExhibit');
  if (!container) return;
  if (!exhibit || !exhibit.image) {
    container.hidden = true;
    container.innerHTML = '';
    return;
  }
  container.hidden = false;
  container.innerHTML = exhibitCardHtml(exhibit);
}

function renderFarmExhibitPanel() {
  const panel = $('#farmExhibit');
  if (!panel) return;
  if (!state.farm || !state.farm.player?.land) {
    panel.hidden = true;
    panel.innerHTML = '';
    return;
  }
  const player = state.farm.player;
  const exhibit = state.farm.exhibit;
  const statues = (Array.isArray(player.statues) ? player.statues : []).filter((s) => Number(s.quantity) > 0);
  const currentKey = String(player.exhibitKey || exhibit?.key || '');
  let html = exhibitCardHtml(exhibit);
  html += '<div class="exhibit-collection">';
  html += `<div class="exhibit-collection-title">${esc(t('farm.exhibit.collectionTitle'))}</div>`;
  if (!statues.length) {
    html += `<p class="exhibit-empty">${esc(t('farm.exhibit.empty'))}</p>`;
  } else {
    html += `<ul class="exhibit-list">${statues.map((s) => {
      const current = String(s.key) === currentKey;
      return `<li class="exhibit-item${current ? ' is-current' : ''}">
        <span class="exhibit-item-name">${esc(s.name)}</span>
        <span class="exhibit-item-count">${esc(t('farm.exhibit.owned', { quantity: s.quantity }))}</span>
        <button class="btn btn-sm${current ? '' : ' btn-primary'}" type="button" data-exhibit-show="${esc(s.key)}" aria-label="${esc(t('farm.exhibit.showAria', { name: s.name }))}" ${current ? 'disabled' : ''}>${esc(t(current ? 'farm.exhibit.shown' : 'farm.exhibit.show'))}</button>
      </li>`;
    }).join('')}</ul>`;
  }
  if (exhibit && exhibit.key) {
    html += `<div class="btn-row exhibit-clear-row"><button class="btn btn-ghost btn-sm" type="button" data-exhibit-clear aria-label="${esc(t('farm.exhibit.clearAria'))}">${esc(t('farm.exhibit.clear'))}</button></div>`;
  }
  html += `<p class="exhibit-recipe">${esc(t('farm.exhibit.recipeHint'))}</p></div>`;
  const tvOptions = (Array.isArray(player.exhibitOptions) ? player.exhibitOptions : []).filter((o) => o.kind === 'tv' && Number(o.quantity) > 0);
  if (tvOptions.length) {
    html += `<div class="exhibit-collection tv-collection">`;
    html += `<div class="exhibit-collection-title">${esc(t('farm.exhibit.tvTitle'))}</div>`;
    html += `<ul class="exhibit-list">${tvOptions.map((o) => {
      const current = String(o.key) === currentKey;
      return `<li class="exhibit-item${current ? ' is-current' : ''}">
        <img class="tv-exhibit-img" src="${esc(o.image || '')}" alt="${esc(o.name || '')}" loading="lazy" />
        <span class="exhibit-item-name">${esc(o.name || '')}</span>
        <span class="exhibit-item-count">${esc(t('farm.exhibit.owned', { quantity: o.quantity }))}</span>
        <button class="btn btn-sm${current ? '' : ' btn-primary'}" type="button" data-exhibit-show="${esc(o.key)}" aria-label="${esc(t('farm.exhibit.showAria', { name: o.name }))}" ${current ? 'disabled' : ''}>${esc(t(current ? 'farm.exhibit.shown' : 'farm.exhibit.show'))}</button>
      </li>`;
    }).join('')}</ul></div>`;
  }
  const gigantamaxStatues = (Array.isArray(player.gigantamaxStatues) ? player.gigantamaxStatues : []).filter((s) => Number(s.quantity) > 0);
  html += '<div class="exhibit-collection gigantamax-collection">';
  html += `<div class="exhibit-collection-title">${esc(t('farm.gigantamax.collectionTitle'))}</div>`;
  if (!gigantamaxStatues.length) {
    html += `<p class="exhibit-empty">${esc(t('farm.gigantamax.empty'))}</p>`;
  } else {
    html += `<ul class="exhibit-list gigantamax-statue-list">${gigantamaxStatues.map((s) => {
      const showKey = String(s.exhibitKey || `gmax:${s.key}`);
      const current = showKey === currentKey;
      return `<li class="exhibit-item gigantamax-statue-item${current ? ' is-current' : ''}">
      <img class="gigantamax-statue-img" src="${esc(s.image || '')}" alt="${esc(s.name || '')}" loading="lazy" />
      <span class="exhibit-item-name">${esc(s.name || '')}</span>
      <span class="exhibit-item-count">${esc(t('farm.gigantamax.statueOwned', { quantity: s.quantity }))}</span>
      <button class="btn btn-sm${current ? '' : ' btn-primary'}" type="button" data-exhibit-show="${esc(showKey)}" aria-label="${esc(t('farm.exhibit.showAria', { name: s.name }))}" ${current ? 'disabled' : ''}>${esc(t(current ? 'farm.exhibit.shown' : 'farm.exhibit.show'))}</button>
    </li>`;
    }).join('')}</ul>`;
  }
  html += '</div>';
  panel.hidden = false;
  panel.setAttribute('aria-label', t('farm.exhibit.sectionAria'));
  panel.innerHTML = html;
}

function renderFarmDetail() {
  const box = $('#farmDetail');
  if (!state.farm || !state.farm.player.land) { box.innerHTML = ''; return; }
  const slot = state.selectedSlot;
  const offline = !!state.farm.player.offlineMode;
  if (slot == null || !state.farm.plots[slot]) {
    const land = state.farm.land;
    const landOps = land.autoWeed ? t('farm.detail.opsAutoWeed') : t('farm.detail.opsDefault');
    box.innerHTML = `
      <div class="detail-title"><h3>${esc(land.name)}</h3><span class="detail-sub">${esc(land.effectText)}</span></div>
      <p class="detail-line">${esc(t('farm.detail.prompt'))}</p>
      ${offline ? `<div class="detail-block">
        <h4>${esc(t('farm.offline.noticeTitle'))}</h4>
        <p class="detail-line muted">${esc(t('farm.offline.readOnly'))}</p>
      </div>` : `<div class="detail-block">
        <h4>${esc(t('farm.detail.opsTitle'))}</h4>
        <p class="detail-line muted">${landOps}</p>
      </div>`}
      <div class="detail-block">
        <h4>${esc(t('farm.detail.syncTitle'))}</h4>
        <p class="detail-line">${esc(t('farm.detail.syncAccount', { name: state.farm.player?.name || state.userId }))}</p>
        <p class="detail-line muted">${esc(t('farm.detail.syncHint'))}</p>
      </div>`;
    return;
  }
  const p = state.farm.plots[slot];
  const player = state.farm.player;
  if (p.empty) {
    if (offline) {
      box.innerHTML = `
        <div class="detail-title"><h3>${esc(t('farm.detail.emptyTitle', { slot: slot + 1 }))}</h3></div>
        ${p.buff ? `<div class="detail-line"><span class="badge badge-warn">${esc(t('farm.detail.buffNext', { mult: fmtNum(p.buffMultiplier || 1, 2), pct: compostPctOf(p.buffPct) }))}</span></div>` : ''}
        <p class="detail-line offline-readonly">${esc(t('farm.offline.readOnly'))}</p>`;
      return;
    }
    const seedButtons = (state.bootstrap?.crops || [])
      .map((crop, index) => ({ crop, index, qty: Number(player.seeds?.[crop.id] || 0) }))
      .sort((a, b) => (Number(b.qty > 0) - Number(a.qty > 0)) || (a.index - b.index))
      .map(({ crop, qty }) => {
      return `<div class="crop-pick">
        <div class="crop-pick-name"><img class="crop-icon" src="${esc(seedIcon(crop.id))}" alt="" /><span>${esc(crop.name)}<span class="muted small">${esc(t('farm.detail.seedQty', { qty }))}</span></span></div>
        <button class="btn btn-sm" type="button" data-action="plant" data-crop="${esc(crop.id)}" ${qty > 0 ? '' : 'disabled'}>${esc(t('farm.detail.plant'))}</button>
      </div>`;
      }).join('');
    box.innerHTML = `
      <div class="detail-title"><h3>${esc(t('farm.detail.emptyTitle', { slot: slot + 1 }))}</h3></div>
      ${p.buff ? `<div class="detail-line"><span class="badge badge-warn">${esc(t('farm.detail.buffNext', { mult: fmtNum(p.buffMultiplier || 1, 2), pct: compostPctOf(p.buffPct) }))}</span></div>` : ''}
      <p class="detail-line muted">${esc(t('farm.detail.seedPrompt'))}</p>
      <div class="detail-block"><h4>${esc(t('farm.detail.seedHeading'))}</h4><div class="crop-pick-list">${seedButtons}</div></div>`;
    return;
  }
  if (p.isGigantamax) {
    box.innerHTML = `
      <div class="detail-title"><h3>${esc(t('farm.detail.gigantamaxTitle', { crop: p.cropName }))}</h3><span class="detail-sub">${esc(t('farm.detail.slotLabel', { slot: slot + 1 }))}</span></div>
      <div class="detail-line">${detailTextBlock(p)}</div>
      <div class="detail-line">${esc(t('farm.detail.gigantamaxDesc'))}</div>
      <div class="detail-line">${esc(t('farm.detail.gigantamaxYieldPrefix'))}<strong class="yield-amount"><img class="inline-fruit-icon" src="${esc(fruitIcon(p.cropId))}" alt="${esc(p.cropName)}" title="${esc(p.cropName)}" />×${esc(p.gigantamaxYield || 0)}</strong></div>
      <div class="detail-line muted">${esc(t('farm.detail.gigantamaxHint'))}</div>
      <div class="detail-line muted">${esc(t('farm.detail.gigantamaxStatueHint'))}</div>
      ${offline ? `<p class="detail-line offline-readonly">${esc(t('farm.offline.readOnly'))}</p>` : ''}
      <div class="btn-row">
        ${!offline && p.canHarvest ? iconButton({ action: 'harvest', icon: fruitIcon(p.cropId), title: t('farm.detail.harvestGigantamax', { crop: p.cropName }), primary: true }) : ''}
        <button class="btn btn-ghost" type="button" data-action="back">${esc(t('farm.detail.back'))}</button>
      </div>`;
    return;
  }
  if (p.isGiant) {
    const gold = !!p.isGold;
    box.innerHTML = `
      <div class="detail-title"><h3>${esc(t(gold ? 'farm.detail.goldGiantTitle' : 'farm.detail.giantTitle', { crop: p.cropName }))}</h3><span class="detail-sub">${esc(t('farm.detail.slotLabel', { slot: slot + 1 }))}</span></div>
      <div class="detail-line">${detailTextBlock(p)}</div>
      <div class="detail-line">${esc(t(gold ? 'farm.detail.goldGiantDesc' : 'farm.detail.giantDesc'))}</div>
      <div class="detail-line">${esc(t('farm.detail.giantYieldPrefix'))}<strong class="yield-amount"><img class="inline-fruit-icon" src="${esc(fruitIcon(p.cropId))}" alt="${esc(p.cropName)}" title="${esc(p.cropName)}" />×${esc(p.giantYield)}</strong></div>
      <div class="detail-line muted">${esc(t(gold ? 'farm.detail.goldGiantHint' : 'farm.detail.giantHint'))}</div>
      ${gold ? `<div class="detail-line muted">${esc(t('farm.detail.goldGiantDropHint'))}</div>` : ''}
      ${offline ? `<p class="detail-line offline-readonly">${esc(t('farm.offline.readOnly'))}</p>` : `<div class="btn-row">${p.canHarvest ? iconButton({ action: 'harvest', icon: fruitIcon(p.cropId), title: t(gold ? 'farm.detail.harvestGoldGiant' : 'farm.detail.harvestGiant', { crop: p.cropName }), primary: true }) : ''}</div>`}`;
    return;
  }
  if (p.blocked) {
    let reason = t('farm.detail.blockedDefault');
    let title = t('farm.detail.blockedTitle', { slot: slot + 1, crop: p.cropName });
    if (p.destroyed && p.destroyedReason === 'stolen') {
      reason = t('farm.detail.blockedStolen', { name: p.stolenByName });
      title = t('farm.detail.blockedTitleStolen', { slot: slot + 1, crop: p.cropName, name: p.stolenByName });
    } else if (p.destroyed) reason = t('farm.detail.blockedStorm');
    else if (p.dryWithered) reason = t('farm.detail.blockedDry');
    box.innerHTML = `
      <div class="detail-title"><h3>${esc(title)}</h3></div>
      <div class="detail-line">${detailTextBlock(p)}</div>
      <div class="detail-line">${esc(reason)}</div>
      ${offline ? `<p class="detail-line offline-readonly">${esc(t('farm.offline.readOnly'))}</p>` : `<p class="detail-line muted">${esc(t('farm.detail.blockedHint'))}</p>
      <div class="btn-row">${iconButton({ action: 'clear', icon: uiIcons().uproot, title: t('farm.detail.clear'), primary: true })}</div>`}`;
    return;
  }
  const progress = p.stageIndex >= 3 ? 100 : Math.max(3, Math.min(99, Math.round(100 * (1 - (p.remainRealMs || 0) / Math.max(1000, (p.remainRealMs || 0) + 60000)))));
  const nextText = p.stageIndex >= 3 ? t('farm.detail.nextHarvest') : t('farm.detail.nextStage', { remain: realDuration(p.remainRealMs) });
  const hasGoldenHoe = !!player.hasGoldenHoe;
  const nextCompostPct = Number(player.nextCompostPct) || 0;
  const nextCompostMultiplier = Number(player.nextCompostMultiplier) || 1;
  const gmaxNextId = Number(p.gigantamaxNextFertilizerId) || 0;
  const gmaxItem = gmaxNextId > 0 ? state.bootstrap?.shopItems?.find((i) => String(i.id) === String(gmaxNextId)) : null;
  const gmaxQty = gmaxNextId > 0 ? Number(player.tools?.[gmaxNextId] ?? player.tools?.[String(gmaxNextId)] ?? 0) : 0;
  const gmaxName = gmaxItem?.name || t('farm.gigantamax.fertilizerFallback');
  const gmaxRecipeHtml = (!offline && gmaxNextId > 0) ? `<div class="detail-block gigantamax-recipe">
    <h4>${esc(t('farm.gigantamax.recipeTitle'))}</h4>
    <p class="detail-line muted">${esc(t('farm.gigantamax.recipeHint'))}</p>
    <p class="detail-line"><strong>${esc(t('farm.gigantamax.nextPrefix'))}${esc(gmaxName)}</strong>${gmaxQty > 0 ? ` <span class="muted">${esc(t('farm.gigantamax.held', { qty: gmaxQty }))}</span>` : ''}</p>
    ${gmaxQty > 0 ? `<div class="btn-row"><button class="btn btn-sm btn-primary" type="button" data-action="fertilize" data-item="${esc(gmaxNextId)}">${esc(t('farm.gigantamax.useButton', { name: gmaxName }))}</button></div>` : `<p class="detail-line gigantamax-missing">${esc(t('farm.gigantamax.missing', { name: gmaxName }))}</p>`}
  </div>` : '';
  const actions = [];
  if (!offline) {
    if (p.canHarvest) actions.push(iconButton({ action: 'harvest', icon: fruitIcon(p.cropId), title: t('farm.detail.actionHarvest', { crop: p.cropName }), primary: true }));
    if (p.canWater) actions.push(iconButton({ action: 'water', icon: uiIcons().water, title: t('farm.detail.actionWater') }));
    if (p.canWeed) actions.push(iconButton({ action: 'weed', icon: uiIcons().weed, title: t('farm.detail.actionWeed') }));
    if (p.canCompost) actions.push(iconButton({ action: 'compost', icon: hasGoldenHoe ? uiIcons().goldenHoe : uiIcons().compost, title: hasGoldenHoe ? t('farm.detail.actionCompostGolden') : t('farm.detail.actionCompost'), small: false }));
    if (p.canUproot) actions.push(iconButton({ action: 'uproot', icon: uiIcons().uproot, title: t('farm.detail.actionUproot') }));
  }
  const mineItem = (state.bootstrap?.shopItems || []).find((it) => it.toolKind === 'POTATO_MINE');
  const mineItemId = mineItem ? String(mineItem.id) : '';
  const mineQty = mineItemId ? Number(player.tools?.[mineItemId] ?? 0) : 0;
  const canPlaceMine = !!mineItem && mineQty > 0 && !offline && !p.isGiant && !p.blocked && !p.potatoMine;
  const landGrowthNote = state.farm.land.fertilizerNote || '';
  const ferts = Object.entries(player.tools || {}).filter(([, n]) => n > 0).map(([itemId, qty]) => {
    const item = state.bootstrap?.shopItems?.find((i) => i.id === itemId);
    if (!item || item.toolKind !== 'FERTILIZER') return '';
    return iconButton({ action: 'fertilize', item: itemId, icon: toolIcon(itemId), title: t('farm.detail.fertilizerButton', { name: item.name, qty, minutes: item.growthMinutes, yieldPct: item.yieldPct, note: landGrowthNote ? t('farm.detail.noteSuffix', { note: landGrowthNote }) : '' }), small: true });
  }).filter(Boolean).join('');
  box.innerHTML = `
    <div class="detail-title"><h3>${esc(t('farm.detail.title', { slot: slot + 1, crop: p.cropName }))}</h3><span class="detail-sub">${esc(p.stageLabel)}</span></div>
    <div class="detail-line">${detailTextBlock(p)}</div>
    <div class="progress-track"><div class="progress-fill" style="width:${progress}%"></div></div>
    <div class="detail-line muted">${esc(nextText)}</div>
    <div class="detail-line">${esc(t('farm.detail.estimatedPrefix'))}<strong class="yield-amount"><img class="inline-fruit-icon" src="${esc(fruitIcon(p.cropId))}" alt="${esc(p.cropName)}" title="${esc(p.cropName)}" />×${esc(p.estimatedYield)}</strong></div>
    <div class="detail-line">${esc(t('farm.detail.potatoMineLine', { value: p.potatoMine ? t('farm.detail.potatoMineYes') : t('farm.detail.potatoMineNo') }))}</div>
    ${p.canCompost ? `<div class="detail-line">${esc(t('farm.detail.compostPreview', { mult: fmtNum(nextCompostMultiplier, 2), pct: nextCompostPct, golden: hasGoldenHoe ? t('farm.detail.compostGolden') : '' }))}</div>` : ''}
    <div class="detail-line muted">${esc(t('farm.detail.yieldNote'))}</div>
    ${offline ? `<div class="detail-block">
      <h4>${esc(t('farm.offline.noticeTitle'))}</h4>
      <p class="detail-line offline-readonly">${esc(t('farm.offline.readOnly'))}</p>
    </div>` : `<div class="detail-block">
      <h4>${esc(t('farm.detail.actionsTitle'))}</h4>
      <div class="btn-row">${actions.join('') || `<span class="muted small">${esc(t('farm.detail.noActions'))}</span>`}</div>
    </div>
    ${canPlaceMine ? `<div class="detail-block"><div class="btn-row"><button class="btn btn-sm" type="button" data-action="place_mine" title="${esc(t('farm.detail.placeMineTitle'))}"><img class="inline-fruit-icon" src="${esc(uiIcons().potatoMine)}" alt="" /><span>${esc(t('farm.detail.placeMineLabel'))}</span></button></div></div>` : ''}
    ${gmaxRecipeHtml}${(!gmaxNextId && p.canFertilizeBase) ? `<div class="detail-block"><h4>${esc(t('farm.detail.fertilizerTitle'))}</h4>${landGrowthNote ? `<p class="detail-line muted">${esc(landGrowthNote)}</p>` : ''}<div class="btn-row">${ferts || `<span class="muted small">${esc(t('farm.detail.noFertilizer'))}</span>`}</div></div>` : ''}`}`;
}

function renderShop() {
  const list = $('#shopList');
  if (!state.bootstrap) return;
  $$('#shopTabs .seg-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.category === state.shopCategory));
  const land = state.farm?.land || state.bootstrap.lands?.find((l) => l.key === state.farm?.player?.land) || null;
  const hintEl = $('#shopLandHint');
  if (hintEl) {
    const hint = land?.shopHint || '';
    hintEl.textContent = hint;
    hintEl.hidden = !hint;
  }
  const discountNote = (item) => {
    if (!item.discounted) return '';
    const orig = [];
    if (Number(item.originalPrice) > 0) orig.push(t('shop.priceSeniority', { price: item.originalPrice }));
    if (Number(item.originalJishiPrice) > 0) orig.push(t('shop.priceJishi', { price: item.originalJishiPrice }));
    const label = item.discountLabel || t('shop.discountGeneric', { pct: Number(item.discountPct) || 0 });
    return `<span class="shop-origin-price">${esc(t('shop.original', { prices: orig.join(t('shop.priceJoin')), label }))}</span>`;
  };
  const stockLimitText = (item) => {
    const stockText = item.stock == null ? t('shop.stockUnlimited') : t('shop.stockCount', { n: item.stock });
    const limitText = item.perUserLimit == null
      ? t('shop.limitUnlimited')
      : t('shop.limitPerUser', { n: item.perUserLimit, reset: item.limitResetHours > 0 ? t('shop.limitReset', { hours: item.limitResetHours }) : t('shop.limitPermanent') });
    return `${stockText}${t('shop.metaJoin')}${limitText}`;
  };
  const items = state.bootstrap.shopItems.filter((i) => i.category === state.shopCategory && i.enabled !== false);
  if (!items.length) { list.innerHTML = `<div class="panel">${esc(t('shop.emptyCategory'))}</div>`; return; }
  const p = state.farm?.player;
  list.innerHTML = items.map((item) => {
    let thumb = '';
    let sub = '';
    let desc = '';
    let meta = '';
    let action = '';
    if (item.category === 'SEED') {
      const crop = state.bootstrap.crops.find((c) => c.id === item.cropId);
      thumb = `<span class="tool-thumb"><img src="${shopItemIcon(item)}" alt="" /></span>`;
      sub = t('shop.seedSub');
      desc = t('shop.seedGrow', { crop: crop?.name || item.description || t('shop.unknownCrop') });
      const seedPrices = [];
      if (item.price > 0) seedPrices.push(t('shop.priceSeniority', { price: item.price }));
      if (item.jishiPrice > 0) seedPrices.push(t('shop.priceJishi', { price: item.jishiPrice }));
      meta = `<span class="shop-price">${seedPrices.length ? seedPrices.join(t('shop.priceJoin')) : t('shop.priceNone')}</span>${discountNote(item)}<span>${stockLimitText(item)}</span>`;
      action = `<button class="btn btn-primary" type="button" data-shop-action="buy" data-item="${esc(item.id)}">${esc(t('shop.buy'))}</button>`;
    } else if (item.category === 'FARM_TOOL') {
      const kindLabel = item.toolKindLabel || t('shop.kindFallback');
      thumb = `<span class="tool-thumb"><img src="${shopItemIcon(item)}" alt="" /></span>`;
      sub = t('shop.toolSub', { kind: kindLabel });
      desc = esc(item.description || '');
      const prices = [];
      if (item.price > 0) prices.push(t('shop.priceSeniority', { price: item.price }));
      if (item.jishiPrice > 0) prices.push(t('shop.priceJishi', { price: item.jishiPrice }));
      meta = `<span class="shop-price">${prices.length ? prices.join(t('shop.priceJoin')) : t('shop.priceNone')}</span>${discountNote(item)}<span>${stockLimitText(item)}</span>`;
      const landLocked = item.landLocked === true || (item.redLandOnly === true && land?.key !== 'red_land');
      action = landLocked
        ? `<button class="btn btn-primary" type="button" disabled data-land-locked="true">${esc(t('shop.redLandExclusive'))}</button>`
        : `<button class="btn btn-primary" type="button" data-shop-action="buy" data-item="${esc(item.id)}">${esc(t('shop.buy'))}</button>`;
    } else if (item.category === 'FARM_RECYCLE') {
      thumb = `<span class="tool-thumb"><img src="${shopItemIcon(item)}" alt="" /></span>`;
      sub = t('shop.recycleSub');
      desc = esc(t('shop.demand', { cost: item.costText || t('shop.unconfiguredCost') }));
      const reward = Number(item.rewardSeniority) > 0
        ? t('shop.rewardSeniority', { seniority: item.rewardSeniority })
        : t('shop.rewardTitle', { title: item.rewardTitle || t('shop.permanentTitle') });
      meta = `<span class="shop-price">${esc(reward)}</span><span>${esc(item.perUserLimit == null ? t('shop.limitUnlimited') : t('shop.limitPerUse', { n: item.perUserLimit }))}</span>`;
      action = `<button class="btn" type="button" data-shop-action="recycle" data-item="${esc(item.id)}">${esc(t('shop.recycle'))}</button>`;
    }
    return `<article class="shop-card">
      <div class="shop-card-head">${thumb}<div><div class="shop-card-title">${esc(item.name)}</div><div class="shop-card-sub">${sub}</div></div></div>
      <div class="shop-desc">${desc}</div>
      <div class="shop-meta">${meta}</div>
      <div class="btn-row">${action}</div>
    </article>`;
  }).join('');
}

function renderVisit() {
  if (!state.bootstrap) return;
  applyCurrentTheme();
  applyCurrentBackground();
  const targetSel = $('#visitTarget');
  const targets = state.bootstrap.players.filter((p) => p.id !== state.userId && p.claimed);
  const activeOwnerId = state.visit?.visit?.ownerId || '';
  const oldTarget = activeOwnerId || state.visitTargetId || targetSel.value;
  targetSel.innerHTML = targets.length
    ? targets.map((p) => `<option value="${esc(p.id)}">${esc(t('visit.targetOption', { name: p.name, land: state.bootstrap.lands.find((l) => l.key === p.land)?.name || t('visit.landClaimed') }))}</option>`).join('')
    : `<option value="">${esc(t('visit.noTargets'))}</option>`;
  if (activeOwnerId && targets.some((p) => p.id === activeOwnerId)) targetSel.value = activeOwnerId;
  else if (targets.some((p) => p.id === oldTarget)) targetSel.value = oldTarget;
  else if (targets.length) targetSel.value = targets[0].id;
  state.visitTargetId = targetSel.value;
  const active = !!state.visit;
  $('#startVisitBtn').disabled = active || !targets.length;
  targetSel.disabled = active;
  $('#leaveVisitBtn').hidden = !active;
  const area = $('#visitArea');
  if (!active) { area.hidden = true; renderVisitExhibit(null); return; }
  area.hidden = false;
  const v = state.visit;
  const rem = Number(v.visit.remaining);
  const max = Number(v.visit.maxInteractions) || 0;
  const hasGoldWheel = !!v.visitor.hasGoldenWheelbarrow;
  const hasWheel = !!v.visitor.hasWheelbarrow || hasGoldWheel || Number(v.visitor.wheelbarrowCount) > 0;
  const wheelText = hasGoldWheel ? t('visit.toolGold') : (hasWheel ? t('visit.toolNormal') : t('visit.toolNone'));
  $('#visitSummary').innerHTML = `
    <span>${esc(t('visit.summaryHost'))}<strong>${esc(v.visit.ownerName)}</strong></span>
    <span>${esc(t('visit.summaryRemaining'))}<span class="visit-remaining">${esc(t('visit.remaining', { remaining: rem, max }))}</span></span>
    <span>${esc(t('visit.summaryTool'))}<strong>${esc(wheelText)}</strong></span>
    <span class="muted">${esc(t('visit.summaryNote'))}</span>
    ${v.host?.player?.offlineMode ? `<span class="visit-offline-badge">${esc(t('farm.offline.visitorBadge'))}</span>` : ''}`;
  renderStage($('#visitStage'), v.host.plots, v.host.land, 'visit');
  renderVisitDetail();
  renderVisitExhibit(v.host?.exhibit);
}

function renderVisitDetail() {
  const box = $('#visitDetail');
  const v = state.visit;
  if (!v) { box.innerHTML = ''; return; }
  const slot = state.visitSelectedSlot;
  const rem = Number(v.visit.remaining);
  const max = Number(v.visit.maxInteractions) || 0;
  const hasGoldWheel = !!v.visitor.hasGoldenWheelbarrow;
  const hasWheel = !!v.visitor.hasWheelbarrow || hasGoldWheel || Number(v.visitor.wheelbarrowCount) > 0;
  const offlineHost = !!v.host?.player?.offlineMode;
  if (slot == null || !v.host.plots[slot]) {
    if (offlineHost) {
      box.innerHTML = `
        <div class="detail-title"><h3>${esc(t('visit.landTitle', { name: v.visit.ownerName }))}</h3><span class="detail-sub">${esc(v.host.land.name)}</span></div>
        <p class="detail-line offline-readonly">${esc(t('farm.offline.visitorNotice'))}</p>
        <p class="detail-line muted">${esc(t('visit.pickHint'))}</p>`;
      return;
    }
    box.innerHTML = `
      <div class="detail-title"><h3>${esc(t('visit.landTitle', { name: v.visit.ownerName }))}</h3><span class="detail-sub">${esc(v.host.land.name)}</span></div>
      <p class="detail-line muted">${esc(t('visit.pickHint'))}</p>
      <div class="detail-block">
        <h4>${esc(t('visit.helpTitle'))}</h4>
        <p class="detail-line">${esc(t('visit.helpWater'))}</p>
        <p class="detail-line">${esc(t('visit.helpWeed', { autoNote: v.host.land.autoWeed ? t('visit.helpWeedAuto') : '' }))}</p>
        <p class="detail-line">${esc(t('visit.helpFertilizer'))}</p>
        <p class="detail-line">${esc(t('visit.helpSteal'))}</p>
        <p class="detail-line">${esc(t('visit.helpStealGiant'))}</p>
      </div>`;
    return;
  }
  const p = v.host.plots[slot];
  if (p.empty) {
    if (offlineHost) {
      box.innerHTML = `<div class="detail-title"><h3>${esc(t('visit.emptyPlot', { slot: slot + 1 }))}</h3></div><p class="detail-line offline-readonly">${esc(t('farm.offline.visitorNotice'))}</p><p class="detail-line muted">${esc(t('visit.emptyText'))}</p>`;
      return;
    }
    box.innerHTML = `<div class="detail-title"><h3>${esc(t('visit.emptyPlot', { slot: slot + 1 }))}</h3></div><p class="detail-line muted">${esc(t('visit.emptyText'))}</p>`;
    return;
  }
  if (p.isGiant) {
    if (p.isGigantamax) {
      box.innerHTML = `<div class="detail-title"><h3>${esc(t('visit.gigantamaxTitle', { slot: slot + 1, crop: p.cropName }))}</h3></div>
        <p class="detail-line">${esc(t('visit.gigantamaxProtection'))}</p>
        ${offlineHost ? `<p class="detail-line offline-readonly">${esc(t('farm.offline.visitorNotice'))}</p>` : ''}
        <p class="detail-line muted">${esc(t('farm.detail.gigantamaxHint'))}</p>
        <p class="detail-line muted">${esc(t('farm.detail.gigantamaxStatueHint'))}</p>`;
      return;
    }
    if (p.isGold) {
      box.innerHTML = `<div class="detail-title"><h3>${esc(t('visit.goldGiantTitle', { slot: slot + 1, crop: p.cropName }))}</h3></div>
        <p class="detail-line">${esc(t('visit.goldProtection'))}</p>
        ${offlineHost ? `<p class="detail-line offline-readonly">${esc(t('farm.offline.visitorNotice'))}</p>` : ''}
        <p class="detail-line muted">${esc(t('farm.detail.goldGiantDropHint'))}</p>`;
      return;
    }
    if (offlineHost) {
      box.innerHTML = `<div class="detail-title"><h3>${esc(t('visit.giantTitle', { slot: slot + 1, crop: p.cropName }))}</h3></div>
        <p class="detail-line offline-readonly">${esc(t('farm.offline.visitorNotice'))}</p>`;
      return;
    }
    let giantHtml = `<div class="detail-title"><h3>${esc(t('visit.giantTitle', { slot: slot + 1, crop: p.cropName }))}</h3></div>`;
    if (rem <= 0) {
      giantHtml += `<p class="detail-line muted">${esc(t('visit.giantNoRemaining'))}</p>`;
    } else if (p.isMineTrap) {
      if (hasWheel) {
        const wheelIcon = hasGoldWheel ? uiIcons().goldenWheelbarrow : uiIcons().wheelbarrow;
        giantHtml += `<p class="detail-line">${esc(t('visit.mineGiantStealDesc'))}</p>
          <div class="btn-row">${iconButton({ actionAttr: 'data-vaction', action: 'steal', icon: wheelIcon, title: t('visit.mineGiantStealButton'), primary: true })}</div>`;
      } else {
        giantHtml += `<p class="detail-line muted">${esc(t('visit.mineGiantNeedWheel'))}</p>`;
      }
    } else if (hasGoldWheel) {
      const cropDef = state.bootstrap?.crops?.find((c) => c.id === p.cropId);
      const giantReward = Math.max(0, Number(cropDef?.giantBaseYield) || 0);
      const rewardText = giantReward > 0 ? t('visit.giantReward', { crop: p.cropName, count: giantReward }) : t('visit.giantRewardAlt', { crop: p.cropName });
      giantHtml += `<p class="detail-line">${esc(t('visit.giantSteal', { reward: rewardText }))}</p>
        <div class="btn-row">${iconButton({ actionAttr: 'data-vaction', action: 'steal', icon: uiIcons().goldenWheelbarrow, title: t('visit.giantStealButton'), primary: true })}</div>`;
    } else {
      giantHtml += `<p class="detail-line muted">${esc(t('visit.giantUnavailable'))}</p>`;
    }
    box.innerHTML = giantHtml;
    return;
  }
  if (p.blocked) {
    let reason = t('visit.blockedDefault');
    if (p.destroyed && p.destroyedReason === 'stolen') reason = t('visit.blockedStolen', { name: p.stolenByName });
    else if (p.destroyed) reason = t('visit.blockedStorm');
    else if (p.dryWithered) reason = t('visit.blockedDry');
    box.innerHTML = `<div class="detail-title"><h3>${esc(t('farm.detail.title', { slot: slot + 1, crop: p.cropName }))}</h3></div>
      <div class="detail-line">${esc(reason)}</div>
      ${offlineHost ? `<p class="detail-line offline-readonly">${esc(t('farm.offline.visitorNotice'))}</p>` : ''}
      <p class="detail-line muted">${esc(t('visit.blockedHint'))}</p>`;
    return;
  }
  let html = `<div class="detail-title"><h3>${esc(t('farm.detail.title', { slot: slot + 1, crop: p.cropName }))}</h3><span class="detail-sub">${esc(p.stageLabel)}</span></div>
    <div class="detail-line">${detailTextBlock(p)}</div>
    <div class="detail-line">${esc(t('visit.estimated'))}<strong class="yield-amount"><img class="inline-fruit-icon" src="${esc(fruitIcon(p.cropId))}" alt="${esc(p.cropName)}" title="${esc(p.cropName)}" />×${esc(p.estimatedYield)}</strong></div>
    <div class="detail-line muted">${esc(t('visit.remainingInline', { remaining: rem, max }))}</div>`;
  if (offlineHost) {
    html += `<div class="visit-action-box"><p class="detail-line offline-readonly">${esc(t('farm.offline.visitorNotice'))}</p></div>`;
    box.innerHTML = html;
    return;
  }
  if (rem <= 0) {
    html += `<div class="visit-action-box"><p class="detail-line muted">${esc(t('visit.usedUp'))}</p></div>`;
  } else if (p.stageIndex >= 3) {
    html += `<div class="visit-action-box"><h4>${esc(t('visit.resultActionsTitle'))}</h4>`;
    if (hasWheel) {
      const wheelIcon = hasGoldWheel ? uiIcons().goldenWheelbarrow : uiIcons().wheelbarrow;
      const wheelLabel = hasGoldWheel ? t('visit.stealGoldLabel') : t('visit.stealNormalLabel');
      const wheelDesc = hasGoldWheel ? t('visit.stealNormalGold') : t('visit.stealNormal');
      html += `<p class="detail-line">${esc(wheelDesc)}</p>
        <div class="btn-row">${iconButton({ actionAttr: 'data-vaction', action: 'steal', icon: wheelIcon, title: t('visit.stealButtonTitle', { label: wheelLabel }), primary: true })}</div>`;
    } else {
      html += `<p class="detail-line muted">${esc(t('visit.needWheel'))}</p>`;
    }
    html += '</div>';
  } else {
    const actions = [];
    if (p.canWater) actions.push(iconButton({ actionAttr: 'data-vaction', action: 'water', icon: uiIcons().water, title: t('visit.waterButton') }));
    if (p.canWeed) actions.push(iconButton({ actionAttr: 'data-vaction', action: 'weed', icon: uiIcons().weed, title: t('visit.weedButton') }));
    let fertButtons = '';
    if (p.canFertilizeBase) {
      const landGrowthNote = v.host.land.fertilizerNote || '';
      const ferts = (v.visitor.tools || []).filter((it) => it.toolKind === 'FERTILIZER' && it.qty > 0);
      fertButtons = ferts.map((it) => iconButton({ actionAttr: 'data-vaction', action: 'fertilize', item: it.id, icon: it.icon || toolIcon(it.id), title: t('visit.fertilizerButton', { name: it.name, qty: it.qty, minutes: it.growthMinutes, yieldPct: it.yieldPct, note: landGrowthNote ? t('farm.detail.noteSuffix', { note: landGrowthNote }) : '' }), small: true })).join('');
    }
    const landGrowthNote = v.host.land.fertilizerNote || '';
    html += `<div class="visit-action-box"><h4>${esc(t('visit.careTitle'))}</h4>
      <div class="btn-row">${actions.join('') || `<span class="muted small">${esc(p.weedAuto ? t('visit.noActionAutoWeed') : t('visit.noAction'))}</span>`}</div>
      ${p.canFertilizeBase ? `${landGrowthNote ? `<p class="detail-line muted" style="margin-top:10px">${esc(landGrowthNote)}</p>` : ''}<p class="detail-line muted" style="margin-top:10px">${esc(t('visit.useFertilizerHint'))}</p><div class="btn-row">${fertButtons || `<span class="muted small">${esc(t('visit.noFertilizer'))}</span>`}</div>` : `<p class="detail-line muted" style="margin-top:8px">${esc(t('visit.fertilizerUsed'))}</p>`}
      </div>`;
  }
  box.innerHTML = html;
}

function renderReland() {
  const area = $('#relandArea');
  if (!area || !state.farm || !state.bootstrap) return;
  const lands = state.bootstrap.lands || [];
  const currentKey = state.farm.player?.land || '';
  const current = lands.find((l) => l.key === currentKey) || null;
  if (!current) {
    state.view = 'farm';
    state.relandPreviewKey = '';
    renderAll();
    return;
  }
  let preview = lands.find((l) => l.key === state.relandPreviewKey) || null;
  if (!preview) {
    preview = current;
    state.relandPreviewKey = preview.key;
  }
  const reland = state.bootstrap?.reland || {};
  const cost = Math.max(0, Number(reland.cost) || 0);
  const used = Math.max(0, Number(reland.used) || 0);
  const maxTimes = Math.max(0, Number(reland.maxTimes) || 0);
  const canChange = reland.canChange !== undefined ? !!reland.canChange : used < maxTimes;
  const colors = state.bootstrap?.reland?.colors || {};
  const accent = colors[preview.key] || '';
  const same = preview.key === currentKey;
  const landButtons = lands.map((land) => {
    const active = land.key === preview.key;
    const color = colors[land.key] || '';
    return `<button class="reland-land-btn${active ? ' is-active' : ''}" type="button" data-reland-pick="${esc(land.key)}" style="--reland-accent:${esc(color)}" aria-pressed="${active ? 'true' : 'false'}">${esc(land.name)}</button>`;
  }).join('');
  area.innerHTML = `<div class="reland-page" style="--reland-accent:${esc(accent)}">
    <div class="reland-head">
      <div>
        <h2>${esc(t('reland.title'))}</h2>
        <p class="section-sub">${esc(canChange ? t('reland.subtitle', { attempt: used + 1, max: maxTimes, cost }) : t('reland.subtitleLimit', { max: maxTimes }))}</p>
      </div>
      <div class="reland-cost">${esc(t('reland.costLabel'))}<strong>${esc(canChange ? t('reland.costValue', { cost }) : t('reland.limitValue'))}</strong></div>
    </div>
    ${canChange ? '' : `<div class="reland-warning reland-limit">${esc(t('reland.limitHint', { max: maxTimes }))}</div>`}
    <div class="reland-current">${esc(t('reland.current'))}<strong>${esc(current.name)}</strong> <span class="reland-used"><strong>${esc(t('reland.usedLabel'))}</strong> <span>${esc(t('reland.usedValue', { used, max: maxTimes }))}</span></span></div>
    <div class="reland-preview-card">
      <div class="reland-preview-kicker">${esc(t('reland.previewKicker'))}</div>
      <h3>${esc(preview.name)}</h3>
      <p class="reland-effect"><strong>${esc(t('reland.effectPrefix'))}</strong>${esc(preview.effectText)}</p>
    </div>
    <div class="reland-picker" role="group" aria-label="${esc(t('reland.pickerAria'))}">${landButtons}</div>
    <div class="reland-warning"><strong>${esc(t('reland.warningPrefix'))}</strong>${esc(t('reland.warning'))}</div>
    <div class="reland-clear-list">
      <p>${esc(t('reland.clearScope'))}</p>
      <p>${esc(t('reland.retain', { max: maxTimes }))}</p>
    </div>
    ${same ? `<div class="reland-same">${esc(t('reland.same', { name: preview.name }))}</div>` : ''}
    ${state.relandMessage ? `<div class="reland-success">${esc(state.relandMessage)}</div>` : ''}
    <div class="btn-row reland-actions">
      <button class="btn btn-primary" type="button" data-reland-action="confirm" ${canChange ? '' : 'disabled'}>${esc(canChange ? t('reland.confirm', { cost }) : t('reland.disabledConfirm'))}</button>
      <button class="btn btn-ghost" type="button" data-reland-action="cancel">${esc(t('reland.cancel'))}</button>
    </div>
  </div>`;
}

async function confirmReland() {
  if (state.busy) return;
  const reland = state.bootstrap?.reland || {};
  const used = Math.max(0, Number(reland.used) || 0);
  const maxTimes = Math.max(0, Number(reland.maxTimes) || 0);
  const canChange = reland.canChange !== undefined ? !!reland.canChange : used < maxTimes;
  if (!canChange) return;
  const targetKey = state.relandPreviewKey || '';
  if (!targetKey) return;
  setBusy(true);
  state.relandMessage = '';
  try {
    const res = await api('/FSfarm/api/land/change', { method: 'POST', body: { landKey: targetKey } });
    state.relandPreviewKey = res.landKey || targetKey;
    state.relandMessage = res.message || t('reland.successFallback');
    toast(res.message || t('reland.successFallback'));
    await refreshBootstrapAndFarm();
    state.view = 'reland';
    renderAll();
  } catch (e) {
    state.relandMessage = '';
    toast(e.message, true);
    await refreshBootstrapAndFarm().catch(() => {});
    state.view = 'reland';
    renderAll();
  } finally {
  setBusy(false);
  }
}

function renderSettings() {
  if (!state.bootstrap) return;
  const c = state.bootstrap.config;
  $('#setGiantPct').value = c.giantProbabilityPct;
  $('#setVisitCooldown').value = c.visitCooldownMinutes;
  $('#setWeatherRotation').value = c.weatherRotationMinutes;
  const defs = state.bootstrap.weatherDefs || {};
  const keys = Object.keys(defs);
  $('#weatherWeights').innerHTML = keys.map((k) => `
    <div class="weather-weight-row">
      <label>${esc(defs[k]?.name || k)}</label>
      <input type="number" min="0" max="1000000" step="1" data-weather-weight="${esc(k)}" value="${esc(c.weatherWeights?.[k] ?? 0)}" />
    </div>`).join('');
  $('#forceWeatherSelect').innerHTML = keys.map((k) => `<option value="${esc(k)}">${esc(defs[k]?.name || k)}</option>`).join('');
}

function applyFarmData(data) {
  if (!data) return;
  state.farm = data;
  if (Object.prototype.hasOwnProperty.call(data, 'notices')) state.notices = data.notices || '';
  if (state.selectedSlot != null) {
    const p = data.plots?.[state.selectedSlot];
    if (p && p.isGiant) state.selectedSlot = p.giantRep; // keep giant representative slot
  }
  renderTop();
  renderPlayerSelect();
  applyCurrentTheme();
  applyCurrentBackground();
  if (state.view === 'farm') renderFarm();
}

async function loadFarm({ silent = false } = {}) {
  const data = await api(`/FSfarm/api/farm?userId=${encodeURIComponent(state.userId)}`);
  applyFarmData(data);
  if (data.dailyGrant && !silent) toast(data.dailyGrant);
}

async function refreshBootstrapAndFarm() {
  state.bootstrap = await api(`/FSfarm/api/bootstrap?userId=${encodeURIComponent(state.userId)}`);
  syncDisplayFromBootstrap(state.bootstrap);
  state.userId = state.bootstrap.currentUserId || state.userId;
  renderPlayerSelect();
  await loadFarm();
  if (state.view === 'shop') renderShop();
  if (state.view === 'settings') renderSettings();
  if (state.view === 'visit') renderVisit();
}

async function loadVisit(visitId, { preserveSelection = false } = {}) {
  const data = await api(`/FSfarm/api/visit?visitId=${encodeURIComponent(visitId)}&visitorId=${encodeURIComponent(state.userId)}`);
  const previousSlot = state.visitSelectedSlot;
  state.visit = data;
  state.visitSelectedSlot = preserveSelection && previousSlot != null ? previousSlot : null;
  state.visitTargetId = data?.visit?.ownerId || state.visitTargetId;
  localStorage.setItem(activeVisitKey(), String(visitId));
  applyCurrentTheme();
  applyCurrentBackground();
}

async function refreshActiveVisitKeepState() {
  const visitId = state.visit?.visit?.id;
  if (!visitId) return;
  const selected = state.visitSelectedSlot;
  try {
    const data = await api(`/FSfarm/api/visit?visitId=${encodeURIComponent(visitId)}&visitorId=${encodeURIComponent(state.userId)}`);
    state.visit = data;
    state.visitSelectedSlot = selected;
    state.visitTargetId = data?.visit?.ownerId || state.visitTargetId;
  } catch { /* 购物已成功，活动拜访刷新失败不反向报错；下次打开时重新加载 */ }
}

async function restoreVisit() {
  state.visit = null;
  state.visitSelectedSlot = null;
  const saved = localStorage.getItem(activeVisitKey());
  if (!saved) return;
  try { await loadVisit(Number(saved)); } catch { localStorage.removeItem(activeVisitKey()); }
}

async function claimLand(landKey) {
  if (state.busy) return;
    setBusy(true);
  try {
    const res = await api('/FSfarm/api/player/claim', { method: 'POST', body: { userId: state.userId, landKey } });
    toast(res.message);
    await refreshBootstrapAndFarm();
  } catch (e) { toast(e.message, true); }
  finally { setBusy(false); }
}

async function runFarmAction(slot, action, payload = {}) {
  if (state.busy) return;
  setBusy(true);
  try {
    const res = await api('/FSfarm/api/farm/action', { method: 'POST', body: { userId: state.userId, slot, action, ...payload } });
    toast(res.message);
    if (res.farm) applyFarmData(res.farm);
    else await loadFarm();
  } catch (e) { toast(e.message, true); await loadFarm().catch(() => {}); }
  finally { setBusy(false); }
}

async function runCareAction(action, payload = {}) {
  if (state.busy) return;
  setBusy(true);
  try {
    const res = await api('/FSfarm/api/farm/action', { method: 'POST', body: { action, ...payload } });
    toast(res.message);
    if (res.farm) applyFarmData(res.farm);
    else await loadFarm();
  } catch (e) { toast(e.message, true); await loadFarm().catch(() => {}); }
  finally { setBusy(false); }
}

async function confirmDiamondCompostAll() {
  if (state.busy) return;
  const player = state.farm?.player;
  if (!player?.land || player.offlineMode) return;
  const count = (Array.isArray(state.farm?.plots) ? state.farm.plots : []).filter((p) => p.canCompost).length;
  if (count <= 0) {
    toast(t('farm.careDiamondNoEligible'), true);
    return;
  }
  setBusy(true);
  let ok = false;
  try {
    ok = await askConfirm(
      t('farm.careDiamondConfirmTitle'),
      t('farm.careDiamondConfirmText', { count }),
      t('farm.careDiamondConfirmButton'),
    );
  } finally {
    setBusy(false);
  }
  if (!ok) return;
  await runCareAction('compost_all', { confirm: true });
}

async function chooseCareOption(kind) {
  if (state.busy) return;
  const player = state.farm?.player;
  if (!player?.land || player.offlineMode) return;
  let choices = [];
  let titleKey = '';
  let hintKey = '';
  let noKey = '';
  if (kind === 'fertilizer') {
    choices = Object.entries(player.tools || {}).filter(([, n]) => Number(n) > 0).map(([id, qty]) => {
      const item = state.bootstrap?.shopItems?.find((i) => String(i.id) === String(id));
      return item && item.toolKind === 'FERTILIZER' ? { value: String(id), label: t('farm.careOption', { name: item.name, qty }) } : null;
    }).filter(Boolean);
    titleKey = 'farm.careFertilizerChoiceTitle';
    hintKey = 'farm.careFertilizerChoiceHint';
    noKey = 'farm.careNoFertilizer';
  } else {
    choices = Object.entries(player.seeds || {}).filter(([, n]) => Number(n) > 0).map(([cropId, qty]) => ({
      value: String(cropId),
      label: t('farm.careOption', { name: state.bootstrap?.crops?.find((c) => c.id === cropId)?.name || cropName(cropId), qty }),
    }));
    titleKey = 'farm.careSeedChoiceTitle';
    hintKey = 'farm.careSeedChoiceHint';
    noKey = 'farm.careNoSeed';
  }
  if (!choices.length) {
    toast(t(noKey), true);
    return;
  }
      setBusy(true);
  let value = null;
  try {
    const raw = await openModal({
      title: t(titleKey),
      text: t(hintKey),
      choices,
      confirmText: t('common.confirm'),
      cancelText: t('common.cancel'),
    });
    if (raw !== null && raw !== undefined) value = String(raw);
  } finally {
      setBusy(false);
  }
  if (value === null) return;
  if (kind === 'fertilizer') await runCareAction('fertilize_all', { itemId: Number(value) });
  else await runCareAction('plant_all', { cropId: value });
}

async function shopRequest(action, itemId, quantity) {
  if (state.busy) return;
    setBusy(true);
  try {
    const endpoint = action === 'recycle' ? '/FSfarm/api/shop/recycle' : '/FSfarm/api/shop/buy';
    const body = { userId: state.userId, itemId };
    if (quantity !== undefined) body.quantity = quantity;
    const res = await api(endpoint, { method: 'POST', body });
    toast(res.message);
    // Balance/stock and farm view are independent after a shop action: refresh in parallel.
    // Only synchronize display and rerender after both complete, avoiding stale stock/price.
    const [nextBootstrap] = await Promise.all([
      api(`/FSfarm/api/bootstrap?userId=${encodeURIComponent(state.userId)}`),
      loadFarm(),
    ]);
    state.bootstrap = nextBootstrap;
    syncDisplayFromBootstrap(state.bootstrap);
    // 先同步新购工具/肥料到同一活动拜访，再重绘；选中的地块与剩余额度保持不变（额度以服务端返回为准）。
    await refreshActiveVisitKeepState();
    if (state.view === 'shop') renderShop();
    if (state.view === 'visit') renderVisit();
  } catch (e) { toast(e.message, true); }
  finally { setBusy(false); }
}

async function handleShopAction(action, itemId) {
  if (state.busy) return;
  const item = state.bootstrap?.shopItems?.find((i) => String(i.id) === String(itemId));
  if (!item) return;
  const landKey = state.farm?.land?.key || state.farm?.player?.land || '';
  if (item.landLocked === true || (item.redLandOnly === true && landKey !== 'red_land')) return;
  const needsQuantity = item.category === 'SEED'
    || (item.category === 'FARM_TOOL' && item.toolKind === 'FERTILIZER')
    || item.category === 'FARM_RECYCLE';
  if (!needsQuantity) {
    await shopRequest(action, item.id);
    return;
  }
  setBusy(true);
  let quantity = null;
  try {
    const recycle = item.category === 'FARM_RECYCLE';
    const raw = await openModal({
      title: t(recycle ? 'shop.quantity.recycleTitle' : 'shop.quantity.buyTitle', { name: item.name }),
      text: t(recycle ? 'shop.quantity.recycleHint' : 'shop.quantity.buyHint'),
      input: true,
      placeholder: t('shop.quantity.placeholder'),
      confirmText: t(recycle ? 'shop.quantity.recycleConfirm' : 'shop.quantity.confirm'),
      cancelText: t('common.cancel'),
    });
    if (raw === null || raw === undefined) return;
    const value = String(raw).trim();
    if (!/^(all|[1-9]\d*)$/i.test(value)) {
      toast(t('shop.quantity.invalid'), true);
      return;
    }
    quantity = value;
  } finally {
    setBusy(false);
  }
  if (quantity !== null) await shopRequest(action, item.id, quantity);
}

async function startVisit() {
  if (state.busy) return;
  const ownerId = $('#visitTarget').value;
  if (!ownerId) { toast(t('visit.noTarget'), true); return; }
  setBusy(true);
  try {
    const res = await api('/FSfarm/api/visit/start', { method: 'POST', body: { visitorId: state.userId, ownerId } });
    localStorage.setItem(activeVisitKey(), String(res.visitId));
    await loadVisit(res.visitId);
    toast(res.message);
    renderVisit();
  } catch (e) { toast(e.message, true); }
  finally { setBusy(false); }
}

function finishLeaveVisit() {
  state.visit = null;
  state.visitSelectedSlot = null;
  localStorage.removeItem(activeVisitKey());
  renderVisit();
}

async function leaveVisit() {
  if (state.busy) return;
  const visit = state.visit?.visit;
  if (!visit || visit.canLeaveMessage !== true || visit.message) {
    finishLeaveVisit();
    return;
  }
  const maxChars = Number(getDisplay('visit.message.maxChars', 0)) || 0;
  setBusy(true);
  try {
    const raw = await openModal({
      title: t('visit.message.title'),
      text: '',
      input: true,
      placeholder: t('visit.message.placeholder'),
      confirmText: t('visit.message.confirm'),
      cancelText: t('visit.message.decline'),
      titleClass: 'modal-title-large',
      maxChars,
    });
    if (raw === null || raw === undefined) {
      finishLeaveVisit();
      return;
    }
    const message = String(raw).trim();
    if (!message) {
      finishLeaveVisit();
      return;
    }
    if (maxChars > 0 && Array.from(message).length > maxChars) {
      toast(t('visit.message.tooLong', { max: maxChars }), true);
      return;
    }
    const res = await api('/FSfarm/api/visit/message', {
      method: 'POST',
      body: { visitId: visit.id, message: String(raw) },
    });
    if (res.saved === false) {
      finishLeaveVisit();
      return;
    }
    visit.message = res.text || message;
    visit.canLeaveMessage = false;
    if (res.message) toast(res.message);
    finishLeaveVisit();
  } catch (e) { toast(e.message, true); }
  finally { setBusy(false); }
}

async function visitRequest(slot, action, payload = {}) {
  if (state.busy || !state.visit) return;
  setBusy(true);
  try {
    const res = await api('/FSfarm/api/visit/action', {
      method: 'POST',
      body: { visitId: state.visit.visit.id, visitorId: state.userId, slot, action, ...payload },
    });
    if (res.mineTriggered === true) {
      const clickedSlot = Number(slot);
      const hostPlots = state.visit?.host?.plots || [];
      const clickedPlot = hostPlots.find((p) => Number(p.slot) === clickedSlot);
      const clickedRep = clickedPlot?.giantRep;
      const repSlot = clickedRep != null && Number.isFinite(Number(clickedRep)) ? Number(clickedRep) : clickedSlot;
      for (const p of hostPlots) {
        if (p && p.isGiant && Number(p.giantRep) === repSlot) p.mineExploded = true;
      }
      renderVisit();
      await openModal({
        title: t('visit.mineTitle'),
        text: t('visit.mineFee', { fee: Math.max(0, Number(res.mineFee) || 0) }),
        confirmText: t('visit.mineReturn'),
        hideCancel: true,
        titleClass: 'modal-title-large',
      });
      finishLeaveVisit();
      state.view = 'farm';
      await refreshBootstrapAndFarm().catch((e) => { toast(e.message, true); });
      renderAll();
      return;
    }
    state.visit = { visit: res.visit, host: res.host, visitor: res.visitor };
    state.visitSelectedSlot = slot;
    await loadFarm().catch(() => {});
    toast(res.message);
    renderTop();
    renderVisit();
  } catch (e) { toast(e.message, true); }
  finally { setBusy(false); }
}

async function exhibitRequest(key) {
  if (state.busy) return;
  setBusy(true);
  try {
    const res = await api('/FSfarm/api/exhibit', { method: 'POST', body: { key } });
    if (res.farm) {
      state.farm = res.farm;
      state.notices = res.farm.notices || state.notices;
    } else {
      await loadFarm();
    }
    toast(res.message);
    renderAll();
  } catch (e) { toast(e.message, true); }
  finally { setBusy(false); }
}

async function toggleOfflineMode() {
  if (state.busy || !state.bootstrap || !state.farm?.player?.land) return;
  setBusy(true);
  renderPlayerSelect();
  try {
    const res = await api('/FSfarm/api/offline/toggle', { method: 'POST', body: {} });
    const active = !!res.active;
    if (state.farm?.player) {
      state.farm.player.offlineMode = active;
      state.farm.player.offlineStartedAt = active ? Number(res.offlineStartedAt) || Date.now() : null;
    }
    await loadFarm({ silent: true }).catch(() => {});
    renderAll();
    if (active) {
      toast(res.message);
    } else if (res.showPopup === true) {
      await openModal({ title: t('farm.offline.closeTitle'), text: res.message || '', confirmText: t('common.confirm'), cancelText: t('common.close') });
    }
  } catch (e) { toast(e.message, true); }
  finally {
    setBusy(false);
    renderPlayerSelect();
  }
}

async function saveConfig() {
  if (state.busy) return;
  setBusy(true);
  try {
    const weights = {};
    $$('#weatherWeights input[data-weather-weight]').forEach((el) => { weights[el.dataset.weatherWeight] = Number(el.value); });
    const body = {
      giantProbabilityPct: Number($('#setGiantPct').value),
      visitCooldownMinutes: Number($('#setVisitCooldown').value),
      weatherRotationMinutes: Number($('#setWeatherRotation').value),
      weatherWeights: weights,
    };
    const res = await api('/FSfarm/api/admin/config', { method: 'POST', body });
    toast(res.message);
    await refreshBootstrapAndFarm();
    renderSettings();
  } catch (e) { toast(e.message, true); }
  finally { setBusy(false); }
}

async function forceWeather() {
  if (state.busy) return;
  setBusy(true);
  try {
    const res = await api('/FSfarm/api/admin/weather', { method: 'POST', body: { weather: $('#forceWeatherSelect').value } });
    toast(res.message);
    await refreshBootstrapAndFarm();
    if (state.visit) { try { await loadVisit(state.visit.visit.id); } catch { finishLeaveVisit(); } }
    renderSettings();
  } catch (e) { toast(e.message, true); }
  finally { setBusy(false); }
}

function bindUI() {
  $$('#mainTabs .nav-tab').forEach((btn) => btn.addEventListener('click', () => {
    if (btn.dataset.view === 'settings' && !state.bootstrap?.isOwner) return;
    state.view = btn.dataset.view;
    if (state.view === 'reland') {
      state.relandPreviewKey = state.farm?.player?.land || '';
      state.relandMessage = '';
    }
    renderAll();
  }));
  $('#refreshFarmBtn').addEventListener('click', async () => {
    try { await loadFarm(); toast(t('common.refreshDone')); } catch (e) { toast(e.message, true); }
  });
  $('#offlineToggleBtn').addEventListener('click', toggleOfflineMode);
  $('#farmCareRail').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-care-action]');
    if (!btn) return;
    const action = btn.dataset.careAction;
    if (action === 'compost_all') { confirmDiamondCompostAll(); return; }
    if (action === 'fertilize_all' || action === 'plant_all') chooseCareOption(action === 'fertilize_all' ? 'fertilizer' : 'seed');
    else runCareAction(action);
  });
  $('#relandArea').addEventListener('click', (e) => {
    const pick = e.target.closest('button[data-reland-pick]');
    if (pick) {
      if (state.busy) return;
      state.relandPreviewKey = pick.dataset.relandPick || '';
      state.relandMessage = '';
      renderAll();
      return;
    }
    const action = e.target.closest('button[data-reland-action]');
    if (!action) return;
    if (action.dataset.relandAction === 'confirm') {
      confirmReland();
      return;
    }
    if (action.dataset.relandAction === 'cancel') {
      if (state.busy) return;
      state.relandPreviewKey = state.farm?.player?.land || '';
      state.relandMessage = '';
      state.view = 'farm';
      state.selectedSlot = null;
      renderAll();
    }
  });
  $('#claimArea').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-land]');
    if (btn) claimLand(btn.dataset.land);
  });
  $('#farmStage').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-slot]');
    if (!btn) return;
    state.selectedSlot = Number(btn.dataset.slot);
    renderFarm();
  });
  $('#farmDetail').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn || state.selectedSlot == null) return;
    const action = btn.dataset.action;
    if (action === 'back') {
      state.selectedSlot = null;
      renderFarm();
      return;
    }
    if (action === 'uproot') {
      const ok = await askConfirm(t('modal.uproot.title'), t('modal.uproot.text'), t('modal.uproot.confirm'));
      if (!ok) return;
    } else if (action === 'compost') {
      const player = state.farm?.player || {};
      const nextPct = Number(player.nextCompostPct) || 0;
      const nextMult = Number(player.nextCompostMultiplier) || 1;
      const text = t('modal.compost.text', { mult: fmtNum(nextMult, 2), pct: nextPct, golden: player.hasGoldenHoe ? t('modal.compost.golden') : '' });
      const ok = await askConfirm(t('modal.compost.title'), text, t('modal.compost.confirm'));
      if (!ok) return;
    }
    await runFarmAction(state.selectedSlot, action, { cropId: btn.dataset.crop, itemId: btn.dataset.item });
  });
  $('#farmExhibit').addEventListener('click', (e) => {
    const show = e.target.closest('button[data-exhibit-show]');
    if (show) { exhibitRequest(show.dataset.exhibitShow); return; }
    const clear = e.target.closest('button[data-exhibit-clear]');
    if (clear) exhibitRequest('__clear__');
  });
  $('#shopTabs').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-category]');
    if (!btn) return;
    state.shopCategory = btn.dataset.category;
    renderShop();
  });
  $('#shopList').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-shop-action]');
    if (btn) handleShopAction(btn.dataset.shopAction, btn.dataset.item);
  });
  $('#visitTarget').addEventListener('change', (e) => { state.visitTargetId = e.target.value; });
  $('#startVisitBtn').addEventListener('click', startVisit);
  $('#leaveVisitBtn').addEventListener('click', leaveVisit);
  $('#visitStage').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-slot]');
    if (!btn) return;
    state.visitSelectedSlot = Number(btn.dataset.slot);
    renderVisit();
  });
  $('#visitDetail').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-vaction]');
    if (!btn || state.visitSelectedSlot == null) return;
    visitRequest(state.visitSelectedSlot, btn.dataset.vaction, { itemId: btn.dataset.item });
  });
  $('#saveConfigBtn').addEventListener('click', saveConfig);
  $('#forceWeatherBtn').addEventListener('click', forceWeather);
  $('#modalConfirmBtn').addEventListener('click', () => {
    closeModal(inputWrapVisible() ? modalCurrentValue() : true);
  });
  $('#modalCancelBtn').addEventListener('click', () => closeModal(null));
  $('#modalBackdrop').addEventListener('click', (e) => { if (e.target.id === 'modalBackdrop') closeModal(null); });
  document.addEventListener('keydown', (e) => {
    if ($('#modalBackdrop').hidden) return;
    if (e.key === 'Escape') closeModal(null);
    if (e.key === 'Enter' && inputWrapVisible()) closeModal(modalCurrentValue());
  });
}

function inputWrapVisible() { return !$('#modalInputWrap').hidden; }
function modalCurrentValue() {
  const selectEl = $('#modalSelect');
  if (selectEl && !selectEl.hidden) return selectEl.value;
  return $('#modalInput').value;
}

async function initData() {
  state.bootstrap = await api('/FSfarm/api/bootstrap');
  syncDisplayFromBootstrap(state.bootstrap);
  state.userId = state.bootstrap.currentUserId || '';
  renderPlayerSelect();
  await loadFarm();
  await restoreVisit();
  renderAll();
}

function showLoginGate() {
  state.bootstrap = null;
  state.userId = '';
  state.farm = null;
  state.visit = null;
  applyLandTheme('');
  applyCurrentBackground();
  const gate = $('#loginGate');
  if (gate) gate.hidden = false;
  const tabs = $('#mainTabs');
  if (tabs) tabs.hidden = true;
  for (const name of ['farm', 'shop', 'visit', 'reland', 'settings']) {
    const section = $(`#view-${name}`);
    if (section) section.hidden = true;
  }
  const top = $('#topStats');
  if (top) top.innerHTML = '';
  const nameEl = $('#accountName');
  if (nameEl) nameEl.textContent = '';
  const login = $('#discordLoginBtn');
  if (login) login.hidden = false;
  const logout = $('#logoutLink');
  if (logout) logout.hidden = true;
  const offlineBtn = $('#offlineToggleBtn');
  if (offlineBtn) offlineBtn.hidden = true;
}

async function init() {
  try {
    const ui = await api('/FSfarm/api/ui');
    state.display = ui.display || null;
    applyStaticDisplay();
    applyLandTheme('');
  } catch (e) {
    console.error(e);
  }
  bindUI();
  try {
    await initData();
  } catch (e) {
    console.error(e);
    if (Number(e.status) === 401) {
      showLoginGate();
      return;
    }
    toast(t('common.initializeFailed', { message: e.message }) || e.message, true);
  }
}

init();
