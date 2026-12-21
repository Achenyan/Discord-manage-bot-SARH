/** FS农场网页 · 拜访农田、详情与访客操作视图。 */
import { fruitIcon, iconButton, t, toolIcon, uiIcons } from './display.js';
import { renderVisitExhibit } from './render-exhibit.js';
import { detailTextBlock } from './render-farm-detail.js';
import { renderStage } from './render-stage.js';
import { state } from './state.js';
import { applyCurrentBackground, applyCurrentTheme } from './theme.js';
import { $, esc } from './ui-base.js';
import { sortVisitTargets } from './visit-target-order.js';

// 拜访名单高对比配色：浅色下拉底上清晰可辨，三种土地一眼可区分（不使用主题里偏暗或过浅的强调色）
const VISIT_NAME_PALETTES = {
  yellow: { color: '#8a5a00', bg: '#fff3c4', border: '#d9a520' }, // 黄土地：深琥珀金
  red: { color: '#b3261a', bg: '#fde4dd', border: '#d06a55' },    // 红土地：鲜明砖红
  black: { color: '#1f1a17', bg: '#efe6d8', border: '#6b5a48' },  // 黑土地：炭黑
  neutral: { color: '#6b4a2a', bg: '#f7efdd', border: '#c9a35a' },
};
/** 深色模式下的拜访名单配色：保持各自土地色相，改为深底亮字。 */
const VISIT_NAME_PALETTES_DARK = {
  yellow: { color: '#f4d58a', bg: '#3d321c', border: '#b98a3b' },
  red: { color: '#ffb4a3', bg: '#43241f', border: '#c06a55' },
  black: { color: '#efe6d8', bg: '#2b2621', border: '#6b5a48' },
  neutral: { color: '#e0c79a', bg: '#332c24', border: '#8a6a3f' },
};

/** 按本次拜访创建时快照的偷菜减产比例，替换拜访文案中的“减产N%”。 */
function penaltyText(s) {
  const penaltyRaw = Number(state.visit?.visit?.theftPenaltyPct);
  const visitPenaltyPct = Number.isFinite(penaltyRaw) ? Math.max(0, Math.min(100, penaltyRaw)) : 25;
  return String(s).replace(/减产\d+%/g, `减产${visitPenaltyPct}%`);
}

/** 拜访名单姓名配色：按对象土地主题（yellow/red/black）取高对比前景色与浅色主题底。 */
function landNamePalette(landKey) {
  const land = (state.bootstrap?.lands || []).find((l) => l.key === landKey);
  const theme = land?.theme || 'neutral';
  const palettes = state.preferences?.darkMode ? VISIT_NAME_PALETTES_DARK : VISIT_NAME_PALETTES;
  return palettes[theme] || palettes.neutral;
}

/** 下拉框收起时显示当前选项的文字颜色，与名单中该对象的土地主题色一致。 */
export function applyVisitTargetColor() {
  const sel = $('#visitTarget');
  if (!sel) return;
  const p = (state.bootstrap?.players || []).find((x) => x.id === sel.value);
  if (!p) {
    sel.style.color = '';
    sel.style.backgroundColor = '';
    sel.style.borderColor = '';
    return;
  }
  const pal = landNamePalette(p.land);
  sel.style.color = pal.color;
  sel.style.backgroundColor = pal.bg;
  sel.style.borderColor = pal.border;
  sel.style.fontWeight = '700';
}

export function renderVisit() {
  if (!state.bootstrap) return;
  applyCurrentTheme();
  applyCurrentBackground();
  const targetSel = $('#visitTarget');
  const targets = sortVisitTargets(state.bootstrap.players.filter((p) => p.id !== state.userId && p.claimed));
  const activeOwnerId = state.visit?.visit?.ownerId || '';
  const oldTarget = activeOwnerId || state.visitTargetId || targetSel.value;
  targetSel.innerHTML = targets.length
    ? targets.map((p) => {
      const pal = landNamePalette(p.land);
      return `<option value="${esc(p.id)}" style="color:${pal.color};background-color:${pal.bg};font-weight:700">${esc(p.name)}</option>`;
    }).join('')
    : `<option value="">${esc(t('visit.noTargets'))}</option>`;
  if (activeOwnerId && targets.some((p) => p.id === activeOwnerId)) targetSel.value = activeOwnerId;
  else if (targets.some((p) => p.id === oldTarget)) targetSel.value = oldTarget;
  else if (targets.length) targetSel.value = targets[0].id;
  state.visitTargetId = targetSel.value;
  applyVisitTargetColor();
  const active = !!state.visit;
  const ticket = state.bootstrap.stealTickets || { tickets: 0, max: 10, harvestProgress: 0, progressMax: 6 };
  const ticketCount = Math.max(0, Number(ticket.tickets) || 0);
  const ticketMax = Math.max(1, Number(ticket.max) || 10);
  const progressMax = Math.max(1, Number(ticket.progressMax) || 6);
  const ticketLeft = Math.max(0, Math.round((progressMax - (Number(ticket.harvestProgress) || 0)) * 100) / 100);
  const ticketStatusEl = $('#visitTicketStatus');
  if (ticketStatusEl) ticketStatusEl.textContent = t('visit.ticketStatus', { tickets: ticketCount, max: ticketMax, left: ticketLeft });
  const ticketChoice = $('#visitTicketChoice');
  if (ticketChoice) ticketChoice.style.display = active ? 'none' : 'inline-flex';
  const ticketUse = $('#visitUseTicket');
  if (ticketUse) { ticketUse.disabled = ticketCount <= 0; if (ticketCount <= 0) ticketUse.checked = false; }
  const ticketUseLabel = $('#visitUseTicketLabel');
  if (ticketUseLabel) ticketUseLabel.textContent = ticketCount > 0 ? t('visit.ticketUse') : t('visit.ticketNone');
  const superChoice = $('#visitSuperStealChoice');
  if (superChoice) superChoice.style.display = active ? 'none' : 'inline-flex';
  const superUse = $('#visitUseSuperSteal');
  if (superUse) { superUse.disabled = ticketCount < 10; if (ticketCount < 10) superUse.checked = false; }
  const superUseLabel = $('#visitUseSuperStealLabel');
  if (superUseLabel) superUseLabel.textContent = ticketCount >= 10 ? t('visit.superStealUse') : t('visit.superStealNone', { tickets: ticketCount, max: ticketMax });
  $('#startVisitBtn').disabled = active || !targets.length;
  targetSel.disabled = active;
  $('#leaveVisitBtn').hidden = !active;
  const area = $('#visitArea');
  if (!active) { area.hidden = true; renderVisitExhibit(null); return; }
  area.hidden = false;
  const v = state.visit;
  const help = Number(v.visit.helpRemaining) || 0;
  const maxHelp = Number(v.visit.maxHelp) || 6;
  const steal = Number(v.visit.stealRemaining) || 0;
  const maxSteal = Number(v.visit.maxSteal) || 3;
  const revenge = !!v.visit.isRevenge;
  const hasGoldWheel = !!v.visitor.hasGoldenWheelbarrow;
  const hasWheel = !!v.visitor.hasWheelbarrow || hasGoldWheel || Number(v.visitor.wheelbarrowCount) > 0;
  const wheelText = hasGoldWheel ? t('visit.toolGold') : (hasWheel ? t('visit.toolNormal') : t('visit.toolNone'));
  $('#visitSummary').innerHTML = `
    <span>${esc(t('visit.summaryHost'))}<strong>${esc(v.visit.ownerName)}</strong></span>
    ${v.visit.usedSuperSteal ? `<span class="visit-revenge-badge">${esc(t('visit.superStealBadge') || '超级偷窃')}</span>` : ''}
    ${revenge
      ? `<span class="visit-revenge-badge">${esc(t('visit.revengeBadge') || '复仇拜访 · 无冷却 · 仅可偷菜')}</span>`
      : `<span>${esc(t('visit.summaryHelp') || '照料额度：')}<span class="visit-remaining">${esc(t('visit.helpRemaining', { remaining: help, max: maxHelp }))}</span></span>`}
    <span>${esc(t('visit.summarySteal') || '偷菜额度：')}<span class="visit-remaining">${esc(t('visit.stealRemaining', { remaining: steal, max: maxSteal }))}</span></span>
    <span>${esc(t('visit.summaryTool'))}<strong>${esc(wheelText)}</strong></span>
    <span class="muted">${esc(t('visit.summaryNote'))}</span>
    <span class="muted">${esc(t('visit.remainingInline', { help, maxHelp, steal, maxSteal }))}</span>
    ${v.host?.player?.offlineMode ? `<span class="visit-offline-badge">${esc(t('farm.offline.visitorBadge'))}</span>` : ''}`;
  const visitPlots = v.host.plots || [];
  renderStage($('#visitStage'), visitPlots.filter((p) => Number(p?.slot) < 100), v.host.land, 'visit');
  const fbArea = $('#visitFlowerbedArea');
  if (fbArea) {
    const fb = v.host.flowerbed;
    const stageWrap = fbArea.closest('.farm-stage-wrap');
    if (fb?.enabled) {
      fbArea.hidden = false;
      if (stageWrap) stageWrap.classList.add('has-flowerbed');
      renderStage($('#visitFlowerbedStage'), visitPlots.filter((p) => Number(p?.slot) >= 100), fb, 'visit');
    } else {
      fbArea.hidden = true;
      if (stageWrap) stageWrap.classList.remove('has-flowerbed');
      const fbStage = $('#visitFlowerbedStage');
      if (fbStage) { fbStage.innerHTML = ''; fbStage.style.backgroundImage = ''; }
    }
  }
  renderVisitDetail();
  renderVisitExhibit(v.host?.exhibit);
}

export function renderVisitDetail() {
  const box = $('#visitDetail');
  const v = state.visit;
  if (!v) { box.innerHTML = ''; return; }
  const slot = state.visitSelectedSlot;
  const help = Number(v.visit.helpRemaining) || 0;
  const maxHelp = Number(v.visit.maxHelp) || 6;
  const steal = Number(v.visit.stealRemaining) || 0;
  const maxSteal = Number(v.visit.maxSteal) || 3;
  const revenge = !!v.visit.isRevenge;
  const usedStealTicket = v.visit.usedStealTicket === true || steal > 0;
  const quotaLine = t('visit.remainingInline', { help, maxHelp, steal, maxSteal }) + (usedStealTicket || revenge ? '' : ` ${t('visit.noStealTicket')}`);
  const hasGoldWheel = !!v.visitor.hasGoldenWheelbarrow;
  const hasWheel = !!v.visitor.hasWheelbarrow || hasGoldWheel || Number(v.visitor.wheelbarrowCount) > 0;
  const offlineHost = !!v.host?.player?.offlineMode;
  const selectedPlot = slot == null ? null : (v.host.plots || []).find((p) => p && Number(p.slot) === Number(slot));
  if (slot == null || !selectedPlot) {
    if (offlineHost) {
      box.innerHTML = `
        <div class="detail-title"><h3>${esc(t('visit.landTitle', { name: v.visit.ownerName }))}</h3><span class="detail-sub">${esc(v.host.land.name)}</span></div>
        <p class="detail-line offline-readonly">${esc(t('farm.offline.visitorNotice'))}</p>
        <p class="detail-line muted">${esc(t('visit.pickHint'))}</p>`;
      return;
    }
    box.innerHTML = `
      <div class="detail-title"><h3>${esc(t('visit.landTitle', { name: v.visit.ownerName }))}</h3><span class="detail-sub">${esc(v.host.land.name)}</span></div>
      <p class="detail-line muted">${esc(quotaLine)}</p>
      <p class="detail-line muted">${esc(t('visit.pickHint'))}</p>
      <div class="detail-block">
        <h4>${esc(t('visit.helpTitle'))}</h4>
        <p class="detail-line">${esc(t('visit.helpWater'))}</p>
        <p class="detail-line">${esc(t('visit.helpWeed', { autoNote: v.host.land.autoWeed ? t('visit.helpWeedAuto') : '' }))}</p>
        <p class="detail-line">${esc(t('visit.helpFertilizer'))}</p>
        <p class="detail-line">${esc(penaltyText(t('visit.helpSteal')))}</p>
        <p class="detail-line">${esc(penaltyText(t('visit.helpStealGiant')))}</p>
      </div>`;
    return;
  }
  const p = selectedPlot;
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
    let giantHtml = `<div class="detail-title"><h3>${esc(t('visit.giantTitle', { slot: slot + 1, crop: p.cropName }))}</h3></div>
      <div class="detail-line muted">${esc(quotaLine)}</div>`;
    if (steal <= 0) {
      giantHtml += `<p class="detail-line muted">${esc(usedStealTicket ? t('visit.giantNoRemaining') : t('visit.noStealTicket'))}</p>`;
    } else if (p.isMineTrap) {
      // 伪装的土豆地雷：触发/除草剂拆除消耗 1 次偷菜额度（由服务端结算）
      if (hasWheel) {
        const wheelIcon = hasGoldWheel ? uiIcons().goldenWheelbarrow : uiIcons().wheelbarrow;
        giantHtml += `<p class="detail-line">${esc(t('visit.mineGiantStealDesc'))}</p>
          <div class="btn-row">${iconButton({ actionAttr: 'data-vaction', action: 'steal', icon: wheelIcon, title: t('visit.mineGiantStealButton'), primary: true })}</div>`;
      } else {
        giantHtml += `<p class="detail-line muted">${esc(t('visit.mineGiantNeedWheel'))}</p>`;
      }
    } else if (steal < 3) {
      giantHtml += `<p class="detail-line muted">偷取巨大化作物需要消耗 3 次偷菜额度，当前剩余 ${esc(steal)}/${esc(maxSteal)}，额度不足。</p>`;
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
    <div class="detail-line muted">${esc(quotaLine)}</div>`;
  if (offlineHost) {
    html += `<div class="visit-action-box"><p class="detail-line offline-readonly">${esc(t('farm.offline.visitorNotice'))}</p></div>`;
    box.innerHTML = html;
    return;
  }
  const visitCareBlocked = p.visitCareBlocked !== undefined ? !!p.visitCareBlocked : p.stageIndex >= 3;
  if (visitCareBlocked) {
    if (p.visitCanSteal === false) {
      html += `<div class="visit-action-box"><p class="detail-line muted">当前阶段无法偷取。</p></div>`;
    } else if (steal <= 0) {
      html += `<div class="visit-action-box"><p class="detail-line muted">${esc(usedStealTicket ? t('visit.usedUp') : t('visit.noStealTicket'))}</p></div>`;
    } else {
      html += `<div class="visit-action-box"><h4>${esc(t('visit.resultActionsTitle'))}</h4>`;
      if (hasWheel) {
        const wheelIcon = hasGoldWheel ? uiIcons().goldenWheelbarrow : uiIcons().wheelbarrow;
        const wheelLabel = hasGoldWheel ? t('visit.stealGoldLabel') : t('visit.stealNormalLabel');
        const wheelDesc = penaltyText(hasGoldWheel ? t('visit.stealNormalGold') : t('visit.stealNormal'));
        html += `<p class="detail-line">${esc(wheelDesc)}</p>
          <div class="btn-row">${iconButton({ actionAttr: 'data-vaction', action: 'steal', icon: wheelIcon, title: t('visit.stealButtonTitle', { label: wheelLabel }), primary: true })}</div>`;
      } else {
        html += `<p class="detail-line muted">${esc(t('visit.needWheel'))}</p>`;
      }
      html += '</div>';
    }
  } else if (revenge) {
    html += `<div class="visit-action-box"><p class="detail-line muted">${esc(t('visit.revengeBadge') || '复仇拜访仅可偷菜，不能帮忙照料')}</p></div>`;
  } else if (help <= 0) {
    html += `<div class="visit-action-box"><p class="detail-line muted">${esc(t('visit.helpUsedUp') || '本次拜访的 6 次照料额度已用完')}</p></div>`;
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
