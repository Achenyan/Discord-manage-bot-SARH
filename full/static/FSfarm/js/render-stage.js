/** FS农场网页 · 农田舞台与地块按钮视图。 */
import { t } from './display.js';
import { SLOT_POINTS, getDisplay, state } from './state.js';
import { fmtNum, pctX, pctY, rowPos } from './ui-base.js';
export function renderStage(container, plots, land, mode) {
  if (!container || !land) return;
  const activeBatch = mode === 'farm' ? state.batchSelect : null;
  container.classList.toggle('is-batch-selecting', !!activeBatch);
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
    if (p.mutated && p.mutationGiantImage) {
      giant.classList.add('is-mutated-sprite');
      giant.style.backgroundImage = `url('${p.mutationGiantImage}')`;
      giant.style.backgroundSize = 'contain';
      giant.style.backgroundPosition = 'center';
      giant.style.backgroundRepeat = 'no-repeat';
    }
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
    if (p.mutated && p.mutationFruitingImage && p.stageIndex >= 3) {
      sprite.classList.add('is-mutated-sprite');
      sprite.style.backgroundImage = `url('${p.mutationFruitingImage}')`;
      sprite.style.backgroundSize = 'contain';
      sprite.style.backgroundPosition = 'center';
      sprite.style.backgroundRepeat = 'no-repeat';
    } else {
      sprite.style.backgroundPosition = `${(p.stageIndex + 1) * 25}% ${rowPos(p.cropRow)}`;
    }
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
    const batchMode = mode === 'farm' ? state.batchSelect : null;
    if (batchMode && batchMode.eligible.includes(targetSlot)) {
      btn.classList.add('is-batch-eligible');
      if (batchMode.selected.includes(targetSlot)) btn.classList.add('is-batch-selected');
      btn.setAttribute('aria-pressed', batchMode.selected.includes(targetSlot) ? 'true' : 'false');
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
