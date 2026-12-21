/** FS农场网页 · 一键操作选格模式的滑动框选（Pointer Events，同时支持鼠标与触屏）。 */
import { renderFarm } from './render-farm.js';
import { state } from './state.js';

const DRAG_THRESHOLD = 6; // 小于该位移视为普通点击，不触发框选
let drag = null;
let suppressClick = false;

function createBox(stage) {
  let el = stage.querySelector('.batch-marquee');
  if (!el) {
    el = document.createElement('div');
    el.className = 'batch-marquee';
    el.setAttribute('aria-hidden', 'true');
    stage.appendChild(el);
  }
  return el;
}

function pointerRect(x1, y1, x2, y2) {
  let left = Math.min(x1, x2);
  let right = Math.max(x1, x2);
  let top = Math.min(y1, y2);
  let bottom = Math.max(y1, y2);
  return { left, right, top, bottom };
}

/** 主土地与花坛各自是独立舞台；拖动时把同一次指针矩形分别画到两个舞台的可见交集上。 */
function farmStages() {
  return ['farmStage', 'flowerbedStage'].map((id) => document.getElementById(id)).filter(Boolean);
}

function paintMarqueeBoxes(stages, rect) {
  for (const stage of stages) {
    const sr = stage.getBoundingClientRect();
    const left = Math.max(sr.left, rect.left);
    const right = Math.min(sr.right, rect.right);
    const top = Math.max(sr.top, rect.top);
    const bottom = Math.min(sr.bottom, rect.bottom);
    const box = createBox(stage);
    if (right <= left || bottom <= top || sr.width <= 0 || sr.height <= 0) {
      box.style.display = 'none';
      continue;
    }
    box.style.display = 'block';
    box.style.left = `${((left - sr.left) / sr.width) * 100}%`;
    box.style.top = `${((top - sr.top) / sr.height) * 100}%`;
    box.style.width = `${((right - left) / sr.width) * 100}%`;
    box.style.height = `${((bottom - top) / sr.height) * 100}%`;
  }
}

function eligibleButtons(stage) {
  return Array.from(stage.querySelectorAll('button.plot-hit.is-batch-eligible'));
}

/** 命中所有与选框相交的亮起目标；巨大化组各格共用代表槽位，因此框到任意一格都得到同一个代表槽位。 */
function hitTargets(stages, rect) {
  const set = new Set();
  for (const stage of stages) {
    for (const btn of eligibleButtons(stage)) {
      const r = btn.getBoundingClientRect();
      if (r.right > rect.left && r.left < rect.right && r.bottom > rect.top && r.top < rect.bottom) {
        const slot = Number(btn.dataset.slot);
        if (Number.isInteger(slot)) set.add(slot);
      }
    }
  }
  return set;
}

/** 拖动过程中的临时预览：追加模式命中格亮绿，取消模式命中格显示暖赭色待取消框。 */
function paintPreview(stages, hits, removeMode) {
  for (const stage of stages) {
    for (const btn of eligibleButtons(stage)) {
      const slot = Number(btn.dataset.slot);
      const hit = hits.has(slot);
      btn.classList.toggle('is-batch-marquee-hit', hit && !removeMode);
      btn.classList.toggle('is-batch-marquee-remove', hit && removeMode);
    }
  }
}

function clearPreview(stages) {
  for (const stage of stages) {
    const box = stage.querySelector('.batch-marquee');
    if (box) box.remove();
    for (const btn of stage.querySelectorAll('.is-batch-marquee-hit, .is-batch-marquee-remove')) {
      btn.classList.remove('is-batch-marquee-hit', 'is-batch-marquee-remove');
    }
    stage.classList.remove('is-batch-dragging');
  }
}

function onPointerDown(e) {
  if (!state.batchSelect || state.busy || drag) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  const stage = e.currentTarget;
  if (!(stage instanceof HTMLElement)) return;

  suppressClick = false;
  const startBtn = e.target && typeof e.target.closest === 'function'
    ? e.target.closest('button.plot-hit.is-batch-eligible')
    : null;
  const startSlot = startBtn ? Number(startBtn.dataset.slot) : NaN;
  // 从已选绿格上按下拖动 = 取消框内已选格；从其它任意位置（空白/未选格/已选周围）按下拖动 = 追加选中
  const removeMode = Number.isInteger(startSlot) && state.batchSelect.selected.includes(startSlot);
  const stages = farmStages();
  if (!stages.includes(stage)) stages.unshift(stage);
  const d = {
    pointerId: e.pointerId,
    startX: e.clientX,
    startY: e.clientY,
    remove: removeMode,
    active: false,
    lastHits: new Set(),
    boxEl: null,
    stage,
    stages,
  };
  drag = d;

  const finish = (apply) => {
    window.removeEventListener('pointermove', move, false);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    if (drag === d) drag = null;
    if (d.active) {
      suppressClick = true;
      // 浏览器可能不会补发 click（例如在舞台外松开）；短暂兜底后自动解除抑制，避免吞掉之后的正常点击
      window.setTimeout(() => { suppressClick = false; }, 600);
      if (apply) {
        const mode = state.batchSelect;
        if (mode) {
          const hits = Array.from(d.lastHits || []);
          if (d.remove) {
            mode.selected = mode.selected.filter((s) => !hits.includes(s));
          } else {
            for (const s of hits) {
              if (mode.eligible.includes(s) && !mode.selected.includes(s)) mode.selected.push(s);
            }
            mode.selected.sort((a, b) => a - b);
          }
        }
      }
    }
    clearPreview(d.stages);
    if (d.active) renderFarm();
  };

  const move = (ev) => {
    if (ev.pointerId !== d.pointerId || drag !== d) return;
    if (!state.batchSelect) { finish(false); return; }
    if (!d.active) {
      if (Math.hypot(ev.clientX - d.startX, ev.clientY - d.startY) < DRAG_THRESHOLD) return;
      d.active = true;
      for (const s of d.stages) {
        createBox(s);
        s.classList.add('is-batch-dragging');
      }
    }
    if (ev.cancelable) ev.preventDefault();
    d.boxEl = d.stages[0]?.querySelector('.batch-marquee') || null;
    const rect = pointerRect(d.startX, d.startY, ev.clientX, ev.clientY);
    paintMarqueeBoxes(d.stages, rect);
    d.lastHits = hitTargets(d.stages, rect);
    paintPreview(d.stages, d.lastHits, d.remove);
  };
  const up = (ev) => {
    if (ev.pointerId !== d.pointerId) return;
    finish(true);
  };
  const cancel = (ev) => {
    if (ev.pointerId !== d.pointerId) return;
    finish(false);
  };

  window.addEventListener('pointermove', move, { passive: false });
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
}

/** 在页面初始化时绑定一次：只在选格模式生效，不影响普通模式下点击地块查看详情。 */
export function bindBatchMarquee() {
  for (const stageId of ['farmStage', 'flowerbedStage']) {
    const stage = document.getElementById(stageId);
    if (!stage) continue;
    stage.addEventListener('pointerdown', onPointerDown);
    // 捕获阶段吞掉拖动结束后浏览器补发的 click，避免把刚框完的地块又切换一次
    stage.addEventListener('click', (e) => {
      if (!suppressClick) return;
      suppressClick = false;
      e.stopPropagation();
      e.preventDefault();
    }, true);
  }
}
