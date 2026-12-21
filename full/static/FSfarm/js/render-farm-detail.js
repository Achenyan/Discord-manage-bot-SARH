/** FS农场网页 · 地块详情与作物/工具操作面板。 */
import { compostPctOf, fruitIcon, iconButton, realDuration, seedIcon, t, toolIcon, uiIcons } from './display.js';
import { state } from './state.js';
import { $, esc, fmtNum } from './ui-base.js';
export function detailTextBlock(p) {
  const parts = [];
  if (p.buff) parts.push(`<span class="badge badge-warn">${esc(t('farm.badges.compost', { mult: fmtNum(p.buffMultiplier || 1, 2), pct: compostPctOf(p.buffPct) }))}</span>`);
  if (p.dry) parts.push(`<span class="badge badge-danger">${esc(t('farm.badges.dry'))}</span>`);
  if (p.weedCount > 0) parts.push(`<span class="badge badge-good">${esc(t('farm.badges.weed', { pct: p.weedBonusPct ?? 0, auto: p.weedAuto ? t('farm.badges.weedAuto') : '' }))}</span>`);
  if (p.fertPct > 0) parts.push(`<span class="badge badge-good">${esc(t('farm.badges.fertilizer', { pct: p.fertPct }))}</span>`);
  if (p.fertPct < 0) parts.push(`<span class="badge badge-danger">肥料加成 ${p.fertPct}%</span>`);
  const weatherMult = Number(p.weatherMult);
  if (p.weatherMult !== null && p.weatherMult !== undefined && Number.isFinite(weatherMult) && Math.abs(weatherMult - 1) > 0.0001) {
    parts.push(`<span class="badge badge-warn">${esc(t('farm.badges.weather', { mult: fmtNum(weatherMult, 3) }))}</span>`);
  }
  if (p.mutated) parts.push(`<span class="badge badge-good">${esc(t('farm.badges.mutated', { prop: p.mutationPropName || '变异道具', qty: p.mutationQuantity || 0 }))}</span>`);
  if (p.longTerm) parts.push(`<span class="badge badge-good">${esc(t('farm.badges.longTerm', { remaining: p.longTermRemaining || 0, mult: p.longTermMultiplierPct ?? 100 }))}</span>`);
  return parts.join('');
}

function detailFruitIcon(p) {
  return p.mutated && p.mutationFruitIcon ? p.mutationFruitIcon : fruitIcon(p.cropId);
}

function compostTierValues(player, isGiant) {
  const normalBase = Math.max(0, Number(player.normalCompostPct ?? player.nextCompostPct) || 0);
  const goldBase = Math.max(0, Number(player.goldCompostPct ?? player.nextCompostPct) || 0);
  const finalPct = (pct) => Math.min(1000000, isGiant ? pct * 2 : pct);
  const normalPct = finalPct(normalBase);
  const goldPct = finalPct(goldBase);
  return {
    normalPct,
    normalMult: Math.round((1 + normalPct / 100) * 100) / 100,
    goldPct,
    goldMult: Math.round((1 + goldPct / 100) * 100) / 100,
    hasGoldTier: !!player.hasGoldenHoe,
  };
}

function compostChoiceText(player, isGiant) {
  const v = compostTierValues(player, isGiant);
  const options = [`普通档 ×${fmtNum(v.normalMult, 2)}（+${fmtNum(v.normalPct, 2)}%）`];
  if (v.hasGoldTier) options.push(`金档 ×${fmtNum(v.goldMult, 2)}（+${fmtNum(v.goldPct, 2)}%）`);
  const scope = isGiant ? '；普通巨大化整组四株清除且不收获，四格均获得所选档的双倍基础增益' : '';
  return `翻地沤肥可选：${options.join('；')}${scope}`;
}

function compostActionButtons(player, isGiant) {
  const v = compostTierValues(player, isGiant);
  const buttons = [iconButton({
    action: 'compost', tier: 'normal', icon: uiIcons().compost,
    title: `普通档翻地沤肥：下一棵作物产量 ×${fmtNum(v.normalMult, 2)}（+${fmtNum(v.normalPct, 2)}%），不写入金档配方资格`,
    small: false,
  })];
  if (v.hasGoldTier) buttons.push(iconButton({
    action: 'compost', tier: 'gold', icon: uiIcons().goldenHoe,
    title: `金档翻地沤肥（金锄头/钻石锄头）：下一棵作物产量 ×${fmtNum(v.goldMult, 2)}（+${fmtNum(v.goldPct, 2)}%），按金档快照记录`,
    small: false,
  }));
  return buttons.join('');
}

function mutationLineHtml(p, isGiant = false) {
  if (!p.mutated) return '';
  return `<div class="detail-line">${esc(t(isGiant ? 'farm.detail.mutatedGiantLine' : 'farm.detail.mutatedLine', { crop: p.cropName, prop: p.mutationPropName || '变异道具', qty: p.mutationQuantity || 0 }))}</div>`;
}

function mutationHerbicideBlockHtml(p, isGiant = false) {
  if (!p.mutationHerbicideEligible) return '';
  const owned = Math.max(0, Number(p.mutationHerbicideQty) || 0);
  const destination = isGiant ? '普通巨大化' : '该作物';
  const prop = p.mutationHerbicidePropName || '变异道具';
  const qty = Number(p.mutationHerbicideQuantity) || 0;
  const disabled = owned <= 0;
  const hint = t('farm.detail.mutationHerbicideHint', { destination, prop, qty, owned });
  return `<div class="detail-block">
    <h4>${esc(t('farm.detail.mutationHerbicideTitle'))}</h4>
    <p class="detail-line muted">${esc(hint)}</p>
    ${disabled ? `<p class="detail-line gigantamax-missing">${esc(t('farm.detail.mutationHerbicideNoStock', { owned }))}</p>` : ''}
    <div class="btn-row"><button class="btn btn-sm" type="button" data-action="mutation_herbicide" ${disabled ? 'disabled' : ''} title="${esc(hint)}">${esc(t('farm.detail.mutationHerbicideButton'))}</button></div>
  </div>`;
}

function mutationKoujiaoBlockHtml(p, isGiant = false) {
  if (!p.mutationKoujiaoEligible) return '';
  const owned = Math.max(0, Number(p.mutationKoujiaoQty) || 0);
  const destination = isGiant ? '普通巨大化' : '该作物';
  const prop = p.mutationKoujiaoPropName || '变异道具';
  const qty = Number(p.mutationKoujiaoQuantity) || 0;
  const disabled = owned <= 0;
  const hint = t('farm.detail.mutationKoujiaoHint', { destination, prop, qty, owned });
  return `<div class="detail-block">
    <h4>${esc(t('farm.detail.mutationKoujiaoTitle'))}</h4>
    <p class="detail-line muted">${esc(hint)}</p>
    ${disabled ? `<p class="detail-line gigantamax-missing">${esc(t('farm.detail.mutationKoujiaoNoStock', { owned }))}</p>` : ''}
    <div class="btn-row"><button class="btn btn-sm" type="button" data-action="mutation_koujiao" ${disabled ? 'disabled' : ''} title="${esc(hint)}">${esc(t('farm.detail.mutationKoujiaoButton'))}</button></div>
  </div>`;
}

export function renderFarmDetail() {
  const box = $('#farmDetail');
  if (!state.farm || !state.farm.player.land) { box.innerHTML = ''; return; }
  const slot = state.selectedSlot;
  const offline = !!state.farm.player.offlineMode;
  const selectedPlot = slot == null ? null : (state.farm.plots || []).find((p) => p && Number(p.slot) === Number(slot));
  if (slot == null || !selectedPlot) {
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
  const p = selectedPlot;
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
      .filter((crop) => p.area === 'flowerbed' || !crop.ornamental)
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
      <div class="detail-line">${esc(t('farm.detail.gigantamaxYieldPrefix'))}<strong class="yield-amount"><img class="inline-fruit-icon" src="${esc(detailFruitIcon(p))}" alt="${esc(p.cropName)}" title="${esc(p.cropName)}" />×${esc(p.gigantamaxYield || 0)}</strong></div>
      <div class="detail-line muted">${esc(t('farm.detail.gigantamaxHint'))}</div>
      <div class="detail-line muted">${esc(t('farm.detail.gigantamaxStatueHint'))}</div>
      ${offline ? `<p class="detail-line offline-readonly">${esc(t('farm.offline.readOnly'))}</p>` : ''}
      <div class="btn-row">
        ${!offline && p.canHarvest ? iconButton({ action: 'harvest', icon: detailFruitIcon(p), title: t('farm.detail.harvestGigantamax', { crop: p.cropName }), primary: true }) : ''}
        <button class="btn btn-ghost" type="button" data-action="back">${esc(t('farm.detail.back'))}</button>
      </div>`;
    return;
  }
  if (p.isGiant) {
    const gold = !!p.isGold;
    // 仅普通巨大化（非金化、非极巨化）在可沤肥时显示翻地沤肥按钮；金巨大化/极巨化只能采收
    const giantCompostLine = (!gold && p.canCompost)
      ? `<div class="detail-line">${esc(compostChoiceText(player, true))}</div>`
      : '';
    box.innerHTML = `
      <div class="detail-title"><h3>${esc(t(gold ? 'farm.detail.goldGiantTitle' : 'farm.detail.giantTitle', { crop: p.cropName }))}</h3><span class="detail-sub">${esc(t('farm.detail.slotLabel', { slot: slot + 1 }))}</span></div>
      <div class="detail-line">${detailTextBlock(p)}</div>
      <div class="detail-line">${esc(t(gold ? 'farm.detail.goldGiantDesc' : 'farm.detail.giantDesc'))}</div>
      <div class="detail-line">${esc(t('farm.detail.giantYieldPrefix'))}<strong class="yield-amount"><img class="inline-fruit-icon" src="${esc(detailFruitIcon(p))}" alt="${esc(p.cropName)}" title="${esc(p.cropName)}" />×${esc(p.giantYield)}</strong></div>
      ${mutationLineHtml(p, true)}
      <div class="detail-line muted">${esc(t(gold ? 'farm.detail.goldGiantHint' : 'farm.detail.giantHint'))}</div>
      ${gold ? `<div class="detail-line muted">${esc(t('farm.detail.goldGiantDropHint'))}</div>` : ''}
      ${giantCompostLine}
      ${mutationHerbicideBlockHtml(p, true)}
      ${mutationKoujiaoBlockHtml(p, true)}
      ${offline ? `<p class="detail-line offline-readonly">${esc(t('farm.offline.readOnly'))}</p>` : `<div class="btn-row">${p.canHarvest ? iconButton({ action: 'harvest', icon: detailFruitIcon(p), title: t(gold ? 'farm.detail.harvestGoldGiant' : 'farm.detail.harvestGiant', { crop: p.cropName }), primary: true }) : ''}${!gold && p.canCompost ? compostActionButtons(player, true) : ''}</div>`}`;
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
    if (p.canHarvest) actions.push(iconButton({ action: 'harvest', icon: detailFruitIcon(p), title: t('farm.detail.actionHarvest', { crop: p.cropName }), primary: true }));
    if (p.canWater) actions.push(iconButton({ action: 'water', icon: uiIcons().water, title: t('farm.detail.actionWater') }));
    if (p.canWeed) actions.push(iconButton({ action: 'weed', icon: uiIcons().weed, title: t('farm.detail.actionWeed') }));
    if (p.canCompost) actions.push(compostActionButtons(player, false));
    if (p.canUproot) actions.push(iconButton({ action: 'uproot', icon: uiIcons().uproot, title: t('farm.detail.actionUproot') }));
  }
  const mineItem = (state.bootstrap?.shopItems || []).find((it) => it.toolKind === 'POTATO_MINE');
  const mineItemId = mineItem ? String(mineItem.id) : '';
  const mineQty = mineItemId ? Number(player.tools?.[mineItemId] ?? 0) : 0;
  const canPlaceMine = !!mineItem && mineQty > 0 && !offline && !p.isGiant && !p.blocked && !p.potatoMine && Number(p.slot) < 100;
  const landGrowthNote = state.farm.land.fertilizerNote || '';
  const ferts = Object.entries(player.tools || {}).filter(([, n]) => n > 0).map(([itemId, qty]) => {
    const item = state.bootstrap?.shopItems?.find((i) => i.id === itemId);
    if (!item || item.toolKind !== 'FERTILIZER') return '';
    return iconButton({ action: 'fertilize', item: itemId, icon: toolIcon(itemId), title: t('farm.detail.fertilizerButton', { name: item.name, qty, minutes: item.growthMinutes, yieldPct: item.yieldPct, note: landGrowthNote ? t('farm.detail.noteSuffix', { note: landGrowthNote }) : '' }), small: true });
  }).filter(Boolean).join('');
  box.innerHTML = `
    <div class="detail-title"><h3>${esc(t('farm.detail.title', { slot: slot + 1, crop: p.cropName }))}</h3><span class="detail-sub">${esc(p.stageLabel)}</span></div>
    <div class="detail-line">${detailTextBlock(p)}</div>
    ${mutationLineHtml(p, false)}
    <div class="progress-track"><div class="progress-fill" style="width:${progress}%"></div></div>
    <div class="detail-line muted">${esc(nextText)}</div>
    <div class="detail-line">${esc(t('farm.detail.estimatedPrefix'))}<strong class="yield-amount"><img class="inline-fruit-icon" src="${esc(detailFruitIcon(p))}" alt="${esc(p.cropName)}" title="${esc(p.cropName)}" />×${esc(p.estimatedYield)}</strong></div>
    ${Number(p.slot) < 100 ? `<div class="detail-line">${esc(t('farm.detail.potatoMineLine', { value: p.potatoMine ? t('farm.detail.potatoMineYes') : t('farm.detail.potatoMineNo') }))}</div>` : ''}
    ${p.canCompost ? `<div class="detail-line">${esc(compostChoiceText(player, !!p.isGiant))}</div>` : ''}
    <div class="detail-line muted">${esc(t('farm.detail.yieldNote'))}</div>
    ${offline ? `<div class="detail-block">
      <h4>${esc(t('farm.offline.noticeTitle'))}</h4>
      <p class="detail-line offline-readonly">${esc(t('farm.offline.readOnly'))}</p>
    </div>` : `<div class="detail-block">
      <h4>${esc(t('farm.detail.actionsTitle'))}</h4>
      <div class="btn-row">${actions.join('') || `<span class="muted small">${esc(t('farm.detail.noActions'))}</span>`}</div>
    </div>
    ${canPlaceMine ? `<div class="detail-block"><div class="btn-row"><button class="btn btn-sm" type="button" data-action="place_mine" title="${esc(t('farm.detail.placeMineTitle'))}"><img class="inline-fruit-icon" src="${esc(uiIcons().potatoMine)}" alt="" /><span>${esc(t('farm.detail.placeMineLabel'))}</span></button></div></div>` : ''}
    ${mutationHerbicideBlockHtml(p, false)}${mutationKoujiaoBlockHtml(p, false)}${gmaxRecipeHtml}${(!gmaxNextId && p.canFertilizeBase) ? `<div class="detail-block"><h4>${esc(t('farm.detail.fertilizerTitle'))}</h4>${landGrowthNote ? `<p class="detail-line muted">${esc(landGrowthNote)}</p>` : ''}<div class="btn-row">${ferts || `<span class="muted small">${esc(t('farm.detail.noFertilizer'))}</span>`}</div></div>` : ''}`}`;
}
