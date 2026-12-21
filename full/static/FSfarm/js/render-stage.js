/** FS农场网页 · 农田舞台与地块按钮视图。 */
import { t } from './display.js';
import { getDisplay, state } from './state.js';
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
  const isFlowerbed = land.key === 'flowerbed';
  const is4x4 = !isFlowerbed && Number(land.slotCount) === 16;
  const mapW = 1024;
  const mapH = isFlowerbed ? 256 : (is4x4 ? 1024 : 720);
  const xs = [176, 400, 624, 848];
  const ys = isFlowerbed ? [128] : (is4x4 ? [176, 400, 624, 848] : [184, 368, 552]);
  const points = ys.flatMap((y) => xs.map((x) => ({ x, y })));
  const baseSlot = isFlowerbed ? 100 : 0;
  const pointOf = (slot) => points[Number(slot) - baseSlot] || points[0];
  container.classList.toggle('is-4x4', is4x4);
  container.classList.toggle('is-flowerbed', isFlowerbed);
  const px = (v) => pctX(v, mapW);
  const py = (v) => pctY(v, mapH);

  // Draw each giant group once: pit + giant sprite
  for (const p of plots || []) {
    if (!p || !p.isGiant || p.slot !== p.giantRep) continue;
    const pt = pointOf(p.slot);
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
        stage.style.left = px(cx - 384);
        stage.style.top = py(cy - 315);
        stage.style.width = px(768);
        stage.style.height = py(630);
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
    pit.style.left = px(pt.x - 112);
    pit.style.top = py(pt.y - 92);
    pit.style.width = px(448);
    pit.style.height = py(368);
    pit.style.backgroundPosition = `${pitCol * 50}% 0%`;
    frag.appendChild(pit);
    if (p.mineExploded) {
      const explosion = document.createElement('img');
      explosion.className = 'potato-mine-explosion';
      explosion.src = getDisplay('assets.effects.potatoMineExplosion', '');
      explosion.alt = '';
      explosion.draggable = false;
      explosion.setAttribute('aria-hidden', 'true');
      explosion.style.left = px(pt.x - 16);
      explosion.style.top = py(pt.y - 62);
      explosion.style.width = px(256);
      explosion.style.height = py(256);
      frag.appendChild(explosion);
      continue;
    }
    const giant = document.createElement('div');
    giant.className = `giant-sprite${p.isGold ? ' is-gold' : ''}`;
    giant.style.left = px(pt.x - 16);
    giant.style.top = py(pt.y - 62);
    giant.style.width = px(256);
    giant.style.height = py(256);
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
    const pt = pointOf(p.slot);
    const sprite = document.createElement('div');
    sprite.className = 'crop-sprite';
    sprite.style.left = px(pt.x - 64);
    sprite.style.top = py(pt.y - 68);
    sprite.style.width = px(128);
    sprite.style.height = py(128);
    if (p.mutated && p.mutationFruitingImage && p.stageIndex >= 3) {
      sprite.classList.add('is-mutated-sprite');
      sprite.style.backgroundImage = `url('${p.mutationFruitingImage}')`;
      sprite.style.backgroundSize = 'contain';
      sprite.style.backgroundPosition = 'center';
      sprite.style.backgroundRepeat = 'no-repeat';
    } else if (p.ornamentalStageImage) {
      sprite.style.backgroundImage = `url('${p.ornamentalStageImage}')`;
      sprite.style.backgroundSize = '100% 100%';
      sprite.style.backgroundPosition = '0 0';
    } else {
      sprite.style.backgroundPosition = `${(p.stageIndex + 1) * 25}% ${rowPos(p.cropRow)}`;
    }
    frag.appendChild(sprite);
  }

  const slotCount = points.length;
  for (let i = 0; i < slotCount; i++) {
    const slot = baseSlot + i;
    const pt = points[i];
    const p = map.get(slot) || { slot, empty: true, buff: false };
    const targetSlot = p.isGiant ? p.giantRep : slot;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'plot-hit';
    btn.dataset.slot = String(targetSlot);
    btn.style.left = px(pt.x - 112);
    btn.style.top = py(pt.y - 92);
    btn.style.width = px(224);
    btn.style.height = py(184);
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
