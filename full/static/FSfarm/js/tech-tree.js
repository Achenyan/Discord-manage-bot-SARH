/** FS农场网页 · 科技树模板与仅 owner 可用的编辑模式。 */
import { t } from './display.js';
import { askConfirm, toast } from './feedback.js';
import { api } from './http.js';

import { state } from './state.js';
import { $, esc } from './ui-base.js';

let ttDrag = null;
let suppressNodeClickUntil = 0;
const TT_NODE_SIZE_DEFAULT = 72;
const TT_NODE_SIZE_MIN = 32;
const TT_NODE_SIZE_MAX = 200;
const TT_UPGRADE_ICON_BASE = '/FSfarm/assets/tech-tree/upgrades_128/';
const TT_LAND_TREE_KEY = 'land_transform';
const TT_LAND_KEYS = ['yellow_land', 'red_land', 'black_land'];
const TT_LAND_BACKGROUND_FALLBACK = {
  yellow_land: '/FSfarm/assets/tech-tree/land/yellow_land_vertical.png',
  red_land: '/FSfarm/assets/tech-tree/land/red_land_vertical.png',
  black_land: '/FSfarm/assets/tech-tree/land/black_land_vertical.png',
};
const TT_UPGRADE_ICONS = [
  ['wheat_sheaf', '小麦'],
  ['watermelon', '西瓜'],
  ['tomato_stack', '番茄'],
  ['cabbage', '大白菜'],
  ['grape_fruiting', '葡萄'],
  ['lemon_fruiting', '柠檬'],
];

function landTreeBackgroundUrl() {
  const liveLand = String(state.farm?.player?.land || '');
  const payloadLand = String(state.techTree?.viewerLandKey || '');
  const landKey = TT_LAND_KEYS.includes(liveLand) ? liveLand : (TT_LAND_KEYS.includes(payloadLand) ? payloadLand : 'yellow_land');
  const map = state.techTree?.landBackgrounds || TT_LAND_BACKGROUND_FALLBACK;
  return map[landKey] || TT_LAND_BACKGROUND_FALLBACK.yellow_land;
}

function ttText(path, fallback) {
  const value = t(path);
  return value || fallback || '';
}

function cloneNode(node) {
  return JSON.parse(JSON.stringify(node));
}

function nodeSizeOf(node) {
  const value = Number(node?.size);
  if (!Number.isFinite(value)) return TT_NODE_SIZE_DEFAULT;
  return Math.max(TT_NODE_SIZE_MIN, Math.min(TT_NODE_SIZE_MAX, Math.round(value)));
}

function safeNode(node) {
  return {
    id: String(node?.id || ''),
    name: String(node?.name || ''),
    description: String(node?.description || ''),
    effectDesc: String(node?.effectDesc || ''),
    costs: Array.isArray(node?.costs) ? node.costs : [],
    effects: Array.isArray(node?.effects) ? node.effects : [],
    prereqIds: Array.isArray(node?.prereqIds) ? node.prereqIds : [],
    icon: String(node?.icon || ''),
    size: nodeSizeOf(node),
    x: Number(node?.x) || 0,
    y: Number(node?.y) || 0,
  };
}

function cropDefByCostKey(cropKey) {
  return (state.bootstrap?.crops || []).find((crop) => String(crop.costKey || crop.id) === String(cropKey));
}

function cropNameOf(cropKey) {
  return state.techTree?.trees?.find((tree) => tree.cropKey === cropKey)?.cropName
    || cropDefByCostKey(cropKey)?.name
    || cropKey;
}

function costNameOf(cropKey) {
  const crop = cropDefByCostKey(cropKey);
  if (crop) return crop.ornamental ? (crop.fruitName || crop.name) : `${crop.name}果实`;
  return `${cropNameOf(cropKey)}果实`;
}

function farmCropStockOf(cropKey) {
  const crop = cropDefByCostKey(cropKey);
  const id = crop?.id || cropKey;
  return Math.max(0, Math.trunc(Number(state.farm?.player?.crops?.[id]) || 0));
}

function isTechNodeUnlocked(cropKey, nodeId) {
  return (state.techTree?.unlockedNodeIds || []).includes(cropKey + ':' + nodeId);
}

function findNodeAnywhere(nodeId, cropKey = state.techTreeSelectedCropKey) {
  for (const tree of state.techTree?.trees || []) {
    if (tree.cropKey !== cropKey) continue;
    const node = (tree.nodes || []).find((n) => n.id === nodeId);
    if (node) return { tree, node };
  }
  return null;
}

function nodeName(tree, nodeId) {
  return (tree.nodes || []).find((n) => n.id === nodeId)?.name || nodeId;
}

function successorsOf(tree, nodeId) {
  return (tree.nodes || []).filter((n) => (n.prereqIds || []).includes(nodeId)).map((n) => n.name);
}

function effectText(effect) {
  const value = Number(effect?.value) || 0;
  const isPrice = String(effect?.name || '').includes('价格');
  const sign = isPrice && value >= 0 ? '×' : (value >= 0 ? '+' : '');
  return `${effect?.name || ''} ${sign}${Math.round(value * 100) / 100}${effect?.unit || ''}`.trim();
}

/** 全量图标库（不限拥有）：6 种作物果实 + 6 种种子 + 全部农具类商品图标。 */
function techTreeIconCandidates() {
  const out = [];
  const seen = new Set();
  const add = (icon, label, group) => {
    const path = String(icon || '').trim();
    if (!path || seen.has(path)) return;
    seen.add(path);
    out.push({ icon: path, label: String(label || ''), group });
  };
  for (const crop of state.bootstrap?.crops || []) {
    add(crop.fruitIcon, `${crop.name}果实`, ttText('techTree.nodeIconFruit', '作物果实'));
    add(crop.seedIcon, `${crop.name}种子`, ttText('techTree.nodeIconSeed', '种子'));
  }
  for (const item of state.bootstrap?.shopItems || []) {
    if (String(item.category || '') === 'FARM_TOOL' && item.icon) {
      add(item.icon, String(item.name || '农具'), ttText('techTree.nodeIconTool', '农具'));
    }
  }
  for (const [stem, cropName] of TT_UPGRADE_ICONS) {
    add(`${TT_UPGRADE_ICON_BASE}${stem}_plus.png`, `${cropName}·升级加号`, ttText('techTree.nodeIconUpgrade', '作物升级'));
    add(`${TT_UPGRADE_ICON_BASE}${stem}_up.png`, `${cropName}·升级箭头`, ttText('techTree.nodeIconUpgrade', '作物升级'));
  }
  return out;
}

function iconLabelOf(icon) {
  return techTreeIconCandidates().find((candidate) => candidate.icon === icon)?.label || String(icon || '').split('/').pop() || '图标';
}

function iconPickerHtml(ed) {
  const all = techTreeIconCandidates();
  const groups = [...new Set(all.map((candidate) => candidate.group))];
  return groups.map((group) => `<div class="tech-tree-icon-group">
    <div class="tech-tree-icon-group-title">${esc(group)}</div>
    <div class="tech-tree-icon-grid">${all.filter((candidate) => candidate.group === group).map((candidate) =>
      `<button type="button" class="tech-tree-icon-choice${ed.icon === candidate.icon ? ' is-current' : ''}" data-tt-pick-icon="${esc(candidate.icon)}" title="${esc(candidate.label)}" aria-label="选择图标：${esc(candidate.label)}"><img src="${esc(candidate.icon)}" alt="" draggable="false"></button>`
    ).join('')}</div>
  </div>`).join('');
}

function linkNames(tree, ids) {
  if (!ids || ids.length === 0) return esc(ttText('techTree.noPre', '无'));
  return ids.map((id) => `<button type="button" class="tech-tree-link" data-tt-node="${esc(id)}">${esc(nodeName(tree, id))}</button>`).join('、');
}

function successorsHtml(tree, nodeId) {
  const names = successorsOf(tree, nodeId);
  if (names.length === 0) return esc(ttText('techTree.noPost', '无'));
  return names.map((name) => esc(name)).join('、');
}

function detailHtml(tree, node) {
  const costs = (node.costs || []).length
    ? (node.costs || []).map((c) => `<span class="tech-tree-chip">${esc(costNameOf(c.cropKey))} ×${esc(String(c.quantity))}</span>`).join('')
    : `<span class="tech-tree-muted">${esc(ttText('techTree.noCost', '暂无消耗品'))}</span>`;
  const effects = (node.effects || []).length
    ? `<ul class="tech-tree-effect-list">${node.effects.map((e) => `<li>${esc(effectText(e))}</li>`).join('')}</ul>`
    : `<span class="tech-tree-muted">${esc(ttText('techTree.noEffect', '暂无效果数值'))}</span>`;
  const desc = node.description
    ? `<p class="tech-tree-detail-desc">${esc(node.description)}</p>`
    : `<p class="tech-tree-detail-desc tech-tree-muted">${esc(ttText('techTree.noDesc', '（暂无简介）'))}</p>`;
  const unlockedSet = new Set(state.techTree?.unlockedNodeIds || []);
  const isUnlocked = unlockedSet.has(tree.cropKey + ':' + node.id);
  const missingPre = (node.prereqIds || []).filter((id) => !unlockedSet.has(tree.cropKey + ':' + id));
  const shortCosts = (node.costs || []).map((c) => {
    const need = Math.max(0, Math.trunc(Number(c.quantity) || 0));
    const have = farmCropStockOf(c.cropKey);
    return { cropKey: c.cropKey, need, have };
  }).filter((c) => c.have < c.need);
  const canUnlock = !isUnlocked && missingPre.length === 0 && shortCosts.length === 0;
  const unlockBlock = isUnlocked
    ? `<div class="tech-tree-unlock-state is-unlocked">${esc(ttText('techTree.unlockedBadge', '已解锁 · 生效中'))}</div>`
    : `<div class="tech-tree-unlock-area">
        ${missingPre.length ? `<p class="tech-tree-unlock-reason">${esc(ttText('techTree.unlockNeedPrereq', '前置未解锁：'))}${esc(missingPre.map((id) => nodeName(tree, id)).join('、'))}</p>` : ''}
        ${shortCosts.length ? `<p class="tech-tree-unlock-reason">${esc(ttText('techTree.unlockNeedCost', '消耗品不足：'))}${esc(shortCosts.map((c) => `${costNameOf(c.cropKey)} ${c.have}/${c.need}`).join('、'))}</p>` : ''}
        ${canUnlock ? `<button type="button" class="btn btn-primary" data-tt-unlock="${esc(node.id)}" data-tt-unlock-crop="${esc(tree.cropKey)}">${esc(ttText('techTree.unlockButton', '解锁'))}</button>` : ''}
      </div>`;
  return `<div class="tech-tree-detail">
    <div class="tech-tree-editor-head">
      <h3>${esc(ttText('techTree.nodeDetail', '节点详情'))}</h3>
      <button type="button" class="btn btn-ghost btn-sm" data-tt-close-node>关闭</button>
    </div>
    <h4 class="tech-tree-detail-title">${node.icon ? `<img class="tech-tree-detail-icon" src="${esc(node.icon)}" alt="">` : ''}${esc(node.name)}</h4>
    ${desc}
    ${unlockBlock}
    <dl class="tech-tree-facts">
      <div><dt>${esc(ttText('techTree.costs', '消耗品'))}</dt><dd>${costs}</dd></div>
      <div><dt>${esc(ttText('techTree.effects', '效果数值'))}</dt><dd>${effects}</dd></div>
      <div><dt>${esc(ttText('techTree.effectDesc', '效果说明'))}</dt><dd>${node.effectDesc ? esc(node.effectDesc) : '—'}</dd></div>
      <div><dt>${esc(ttText('techTree.prereqs', '前置节点（全部满足）'))}</dt><dd>${linkNames(tree, node.prereqIds)}</dd></div>
      <div><dt>${esc(ttText('techTree.successors', '后置节点（自动反推）'))}</dt><dd>${successorsHtml(tree, node.id)}</dd></div>
    </dl>
  </div>`;
}

function cropOptionsHtml(selected) {
  const opts = [];
  const seen = new Set();
  for (const crop of state.bootstrap?.crops || []) {
    const key = String(crop.costKey || crop.id || '');
    if (!key || seen.has(key)) continue;
    seen.add(key);
    opts.push({ key, name: crop.ornamental ? (crop.fruitName || crop.name) : `${crop.name}果实` });
  }
  return opts
    .map((o) => `<option value="${esc(o.key)}"${o.key === selected ? ' selected' : ''}>${esc(o.name)}</option>`)
    .join('');
}

function editorHtml(tree, ed) {
  const effectRows = (ed.effects || []).map((e, i) => `<div class="tech-tree-row" data-tt-effect-row="${i}">
      <input type="text" data-tt-effect-field="name" data-tt-index="${i}" value="${esc(e.name || '')}" placeholder="名称" maxlength="40">
      <input type="number" required data-tt-effect-field="value" data-tt-index="${i}" value="${esc(String(e.value ?? ''))}" step="any">
      <input type="text" data-tt-effect-field="unit" data-tt-index="${i}" value="${esc(e.unit || '')}" placeholder="单位" maxlength="20">
      <button type="button" class="btn btn-ghost btn-sm" data-tt-remove-effect="${i}">删除</button>
    </div>`).join('');
  const costRows = (ed.costs || []).map((c, i) => `<div class="tech-tree-row" data-tt-cost-row="${i}">
      <select data-tt-cost-field="cropKey" data-tt-index="${i}">${cropOptionsHtml(c.cropKey)}</select>
      <input type="number" data-tt-cost-field="quantity" data-tt-index="${i}" min="1" step="1" value="${esc(String(c.quantity ?? 1))}" aria-label="数量">
      <button type="button" class="btn btn-ghost btn-sm" data-tt-remove-cost="${i}">删除</button>
    </div>`).join('');
  const prereqChecks = (tree.nodes || []).filter((n) => n.id !== ed.id).map((n) =>
    `<label class="tech-tree-check"><input type="checkbox" data-tt-prereq value="${esc(n.id)}"${(ed.prereqIds || []).includes(n.id) ? ' checked' : ''}><span>${esc(n.name)}</span></label>`
  ).join('');
  const currentIcon = String(ed.icon || '');
  const iconStatus = currentIcon
    ? `<span class="tech-tree-icon-current"><img src="${esc(currentIcon)}" alt=""><span>${esc(iconLabelOf(currentIcon))}</span></span><button type="button" class="btn btn-ghost btn-sm" data-tt-clear-icon>${esc(ttText('techTree.nodeIconClear', '清除图标'))}</button>`
    : `<span class="tech-tree-hint">${esc(ttText('techTree.nodeIconNone', '未选图标：节点内显示名字前两个字'))}</span>`;
  const edSize = nodeSizeOf(ed);
  return `<form id="techNodeForm" class="tech-tree-form" autocomplete="off">
    <div class="tech-tree-editor-head">
      <h3>${esc(ttText('techTree.nodeEdit', '节点编辑'))}</h3>
      <button type="button" class="btn btn-ghost btn-sm" data-tt-close-editor>${esc(ttText('techTree.cancel', '取消'))}</button>
    </div>
    <label class="tech-tree-field"><span>${esc(ttText('techTree.name', '节点名字'))}</span>
      <input id="ttNodeName" type="text" data-tt-field="name" maxlength="40" required value="${esc(ed.name || '')}">
    </label>
    <label class="tech-tree-field tech-tree-size-field"><span>${esc(ttText('techTree.nodeSize', '节点大小（像素）'))}</span>
      <span class="tech-tree-size-control">
        <input id="ttNodeSizeNumber" type="number" data-tt-field="size" min="${TT_NODE_SIZE_MIN}" max="${TT_NODE_SIZE_MAX}" step="1" value="${edSize}">
        <input id="ttNodeSizeRange" type="range" data-tt-field="size" min="${TT_NODE_SIZE_MIN}" max="${TT_NODE_SIZE_MAX}" step="1" value="${edSize}" aria-label="${esc(ttText('techTree.nodeSizeSlider', '节点大小滑块'))}">
        <span class="tech-tree-size-unit">px</span>
      </span>
    </label>
    <fieldset class="tech-tree-fieldset tech-tree-icon-fieldset">
      <legend>${esc(ttText('techTree.nodeIcon', '节点图标（可选）'))}</legend>
      <div class="tech-tree-icon-current-row">${iconStatus}</div>
      <details class="tech-tree-icon-picker"${state.techTreeIconPickerOpen ? ' open' : ''}>
        <summary>${esc(ttText('techTree.nodeIconPick', '选择图标（作物果实 / 种子 / 农具）'))}</summary>
        <div class="tech-tree-icon-groups">${iconPickerHtml(ed)}</div>
      </details>
    </fieldset>
    <label class="tech-tree-field"><span>${esc(ttText('techTree.description', '简介'))}</span>
      <textarea data-tt-field="description" rows="3" maxlength="300">${esc(ed.description || '')}</textarea>
    </label>
    <fieldset class="tech-tree-fieldset">
      <legend>${esc(ttText('techTree.effects', '效果数值'))}</legend>
      <div id="ttEffectRows">${effectRows}</div>
      <button type="button" class="btn btn-ghost btn-sm" data-tt-add-effect>${esc(ttText('techTree.effectAdd', '添加效果'))}</button>
    </fieldset>
    <label class="tech-tree-field"><span>${esc(ttText('techTree.effectDesc', '效果说明'))}</span>
      <textarea data-tt-field="effectDesc" rows="2" maxlength="500">${esc(ed.effectDesc || '')}</textarea>
    </label>
    <fieldset class="tech-tree-fieldset">
      <legend>${esc(ttText('techTree.costs', '消耗品'))}</legend>
      <p class="tech-tree-hint">按粮食回收的写法，可填多种作物果实，每种填数量。</p>
      <div id="ttCostRows">${costRows}</div>
      <button type="button" class="btn btn-ghost btn-sm" data-tt-add-cost>${esc(ttText('techTree.costAdd', '添加消耗品'))}</button>
    </fieldset>
    <fieldset class="tech-tree-fieldset">
      <legend>${esc(ttText('techTree.prereqs', '前置节点（全部满足）'))}</legend>
      <div class="tech-tree-check-grid">${prereqChecks || '<span class="tech-tree-hint">同作物暂无其他节点</span>'}</div>
    </fieldset>
    <p class="tech-tree-field"><span>${esc(ttText('techTree.successors', '后置节点（自动反推）'))}</span><strong>${esc(successorsHtml(tree, ed.id))}</strong></p>
    <div class="tech-tree-form-actions">
      <button type="submit" class="btn btn-primary">${esc(ttText('techTree.saveNode', '保存节点'))}</button>
      <button type="button" class="btn btn-danger" data-tt-delete-node>${esc(ttText('techTree.deleteNode', '删除节点'))}</button>
    </div>
    <p class="tech-tree-hint">保存后全服即时生效。</p>
  </form>`;
}

function techTreeRulesHtml() {
  return `<div class="tech-tree-rules">
    <h3>${esc(ttText('techTree.rulesTitle', '科技树详细规则'))}</h3>
    <ol>
      <li>科技树布局全服共享；每个玩家的解锁进度独立，初始全部未解锁。</li>
      <li>非编辑模式：前置节点未全部解锁的节点灰置；已解锁且生效的节点圆圈框变绿；其余节点保持普通。</li>
      <li>点击节点查看详情。前置全部已解锁且我的农场仓库的对应作物果实足够时，详情菜单显示「解锁」按钮；不满足时不显示。</li>
      <li>点击「解锁」立即从我的农场仓库扣除「消耗品」列出的作物果实；失败不扣；解锁永久生效，不重复扣除。</li>
      <li>已解锁节点效果立即生效：产量提升与除草、肥料同一加算池；生长速度 = 现有速度倍率 ×（1 + 合计%/100）；种子价格的 value 为原价应付百分比，多个已解锁取最低并与土地折扣叠乘（资历价和鸡屎价都生效）。价格填 0% 可免费兑换，仍受库存和限购约束。</li>
      <li>肥料科技树：肥料肥力增加 = 肥料原产量提升% + 已解锁「肥料肥力增加」最高百分点；肥料加速增加 = 原加速分钟 + 已解锁最高分钟，再乘土地倍率；所有肥料价格 value 为应付百分比，全部肥料商品生效，与土地折扣叠乘。</li>
    </ol>
  </div>`;
}

function renderNodePanel(tree) {
  if (state.techTreeSelectedNodeId) {
    const node = (tree.nodes || []).find((n) => n.id === state.techTreeSelectedNodeId);
    if (node) {
      if (state.techTreeEditMode && state.techTreeEditor) return editorHtml(tree, state.techTreeEditor);
      return detailHtml(tree, node);
    }
  }
  if (state.techTreeEditMode) {
    return `<div class="tech-tree-editor-empty"><p>${esc(ttText('techTree.editPanelHint', '点击节点打开编辑面板；左键点击空白处可新增节点。'))}</p></div>${techTreeRulesHtml()}`;
  }
  return techTreeRulesHtml();
}

function nodeFaceHtml(node) {
  const icon = String(node.icon || '');
  if (icon) return `<img class="tech-tree-node-icon" src="${esc(icon)}" alt="" draggable="false">`;
  const lead = Array.from(String(node.name || '')).slice(0, 2).join('');
  return `<span class="tech-tree-node-chars">${esc(lead)}</span>`;
}

function nodeButtonHtml(cropKey, node) {
  const selected = state.techTreeSelectedCropKey === cropKey && state.techTreeSelectedNodeId === node.id;
  const size = nodeSizeOf(node);
  let stateClass = '';
  if (!state.techTreeEditMode) {
    if (isTechNodeUnlocked(cropKey, node.id)) stateClass = ' is-unlocked';
    else if ((node.prereqIds || []).some((id) => !isTechNodeUnlocked(cropKey, id))) stateClass = ' is-locked';
  }
  return `<button type="button" class="tech-tree-node${selected ? ' is-selected' : ''}${stateClass}${node.icon ? ' has-icon' : ''}" data-tt-node="${esc(node.id)}" data-tt-crop="${esc(cropKey)}" data-tt-size="${size}" style="left:${Number(node.x)}%;top:${Number(node.y)}%;--tt-node-size:${size}px" aria-label="${esc(node.name)}" title="${esc(node.name)}">${nodeFaceHtml(node)}</button>`;
}

function boardHtml(tree, editing) {
  const nodes = tree.nodes || [];
  const lines = nodes.flatMap((n) => (n.prereqIds || []).map((pre) => ({ from: pre, to: n.id })));
  const isLandTree = tree.cropKey === TT_LAND_TREE_KEY;
  const backgroundImage = isLandTree ? landTreeBackgroundUrl() : tree.backgroundImage;
  const baseHtml = backgroundImage
    ? `<div class="tech-tree-base tech-tree-base-image" aria-hidden="true" style="background-image:url('${esc(backgroundImage)}')"></div>`
    : `<div class="tech-tree-base" aria-hidden="true" style="background-position:100% ${(Number(tree.row) / 7 * 100).toFixed(4)}%"></div>`;
  return `<div class="tech-tree-board${editing ? ' is-editing' : ''}${isLandTree ? ' is-land-tree' : ''}" data-tt-board="${esc(tree.cropKey)}">
    ${baseHtml}
    <svg class="tech-tree-lines" aria-hidden="true"><defs><marker id="tt-arrow-${esc(tree.cropKey)}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path class="tech-tree-arrow" d="M 0 0 L 10 5 L 0 10 z"></path></marker></defs><g></g></svg>
    ${nodes.map((node) => nodeButtonHtml(tree.cropKey, node)).join('')}
    ${nodes.length === 0 ? `<div class="tech-tree-empty">${esc(editing ? ttText('techTree.emptyEdit', '左键点击空白处添加第一个节点') : ttText('techTree.empty', '还没有节点'))}</div>` : ''}
  </div>`;
}

export function drawTechTreeLines() {
  if (state.view !== 'techtree') return;
  for (const board of document.querySelectorAll('[data-tt-board]')) {
    const svg = board.querySelector('.tech-tree-lines');
    const g = svg?.querySelector('g');
    if (!svg || !g) continue;
    const wrap = board.getBoundingClientRect();
    if (!wrap.width || !wrap.height) continue;
    svg.setAttribute('viewBox', `0 0 ${wrap.width} ${wrap.height}`);
    const els = new Map([...board.querySelectorAll('.tech-tree-node[data-tt-node]')].map((el) => [el.dataset.ttNode, el]));
    const paths = [];
    for (const el of els.values()) {
      const node = (state.techTree?.trees || []).find((tr) => tr.cropKey === board.dataset.ttBoard)?.nodes?.find((n) => n.id === el.dataset.ttNode);
      for (const pre of node?.prereqIds || []) {
        const from = els.get(pre);
        const to = el;
        if (!from || !to) continue;
        const a = from.getBoundingClientRect();
        const b = to.getBoundingClientRect();
        const acx = a.left + a.width / 2 - wrap.left; const acy = a.top + a.height / 2 - wrap.top;
        const bcx = b.left + b.width / 2 - wrap.left; const bcy = b.top + b.height / 2 - wrap.top;
        const dx = bcx - acx; const dy = bcy - acy; const len = Math.hypot(dx, dy) || 1;
        const ux = dx / len; const uy = dy / len;
        const aEdge = Math.min(Math.abs(ux) > 1e-6 ? (a.width / 2 + 2) / Math.abs(ux) : Infinity, Math.abs(uy) > 1e-6 ? (a.height / 2 + 2) / Math.abs(uy) : Infinity);
        const bEdge = Math.min(Math.abs(ux) > 1e-6 ? (b.width / 2 + 3) / Math.abs(ux) : Infinity, Math.abs(uy) > 1e-6 ? (b.height / 2 + 3) / Math.abs(uy) : Infinity);
        if (!Number.isFinite(aEdge) || !Number.isFinite(bEdge) || aEdge + bEdge >= len) continue;
        const x1 = acx + ux * aEdge; const y1 = acy + uy * aEdge;
        const x2 = bcx - ux * bEdge; const y2 = bcy - uy * bEdge;
        paths.push(`<path class="tech-tree-line" d="M ${x1.toFixed(1)} ${y1.toFixed(1)} L ${x2.toFixed(1)} ${y2.toFixed(1)}" marker-end="url(#tt-arrow-${esc(board.dataset.ttBoard || '')})"></path>`);
      }
    }
    g.innerHTML = paths.join('');
  }
}

export async function loadTechTree() {
  if (state.techTreeLoading) return;
  state.techTreeLoading = true;
  state.techTreeError = '';
  try {
    const res = await api('/FSfarm/api/tech-tree');
    state.techTree = {
      canEdit: !!res.canEdit,
      trees: (res.trees || []).map((tree) => ({ ...tree, nodes: (tree.nodes || []).map(safeNode) })),
      unlockedNodeIds: Array.isArray(res.unlockedNodeIds) ? res.unlockedNodeIds : [],
      viewerLandKey: res.viewerLandKey || 'yellow_land',
      landBackgrounds: res.landBackgrounds || null,
    };
    if (!state.techTree.canEdit) {
      state.techTreeEditMode = false;
      state.techTreeEditor = null;
      state.techTreeSelectedNodeId = '';
    }
  } catch (e) {
    state.techTreeError = e.message || '加载失败';
  }
  state.techTreeLoading = false;
  if (state.view === 'techtree') renderTechTree();
}

export function renderTechTree() {
  const root = $('#techTreeRoot');
  if (!root) return;
  const actions = $('#techTreeHeadActions');
  if (!state.techTree) {
    if (actions) actions.innerHTML = '';
    const loadErrorText = state.techTreeError
      ? (t('techTree.loadingFailed', { message: state.techTreeError }) || `科技树加载失败：${state.techTreeError}`)
      : '';
    root.innerHTML = state.techTreeError
      ? `<div class="tech-tree-load-error"><p>${esc(loadErrorText)}</p><button type="button" class="btn" data-tt-retry>${esc(ttText('techTree.retry', '重试'))}</button></div>`
      : `<p class="hint-line">${esc(ttText('techTree.loading', '科技树加载中…'))}</p>`;
    if (!state.techTreeLoading && !state.techTreeError) void loadTechTree();
    return;
  }
  const canEdit = !!state.techTree.canEdit;
  const editing = canEdit && !!state.techTreeEditMode;
  if (actions) {
    actions.innerHTML = canEdit
      ? `<button type="button" class="btn ${editing ? 'btn-primary' : 'btn-ghost'}" data-tt-edit-toggle>${esc(editing ? ttText('techTree.exitEdit', '退出编辑模式') : ttText('techTree.edit', '编辑模式'))}</button>`
      : `<span class="tech-tree-readonly">${esc(ttText('techTree.readOnly', '只读预览 · 仅所有者可编辑'))}</span>`;
  }
  const notice = $('#techTreeNotice');
  if (notice) {
    notice.hidden = !editing;
    notice.textContent = editing ? ttText('techTree.editingHint', '编辑模式已开启：左键点击空白处添加节点；按住节点可拖动；点击节点打开右侧编辑面板。') : '';
  }
  if (state.techTreeSelectedNodeId && !findNodeAnywhere(state.techTreeSelectedNodeId)) {
    state.techTreeSelectedNodeId = '';
    state.techTreeEditor = null;
  }
  const anySelected = !!state.techTreeSelectedNodeId;
  const trees = state.techTree.trees || [];
  const grid = trees.map((tree) => `<div class="tech-tree-card" data-tt-card="${esc(tree.cropKey)}">
    <div class="tech-tree-card-head"><h3 class="tech-tree-card-title">${esc(tree.cropName)}</h3><span class="tech-tree-card-tag">科技树</span></div>
    ${boardHtml(tree, editing)}
  </div>`).join('');
  const panel = renderNodePanel(trees.find((tr) => tr.cropKey === state.techTreeSelectedCropKey) || trees[0] || { nodes: [] });
  root.innerHTML = `<div class="tech-tree-workspace has-editor">
    <div class="tech-tree-grid">${grid}</div>
    <aside class="tech-tree-editor panel">${panel}</aside>
  </div>
  <div id="techTreeTooltip" class="tech-tree-tooltip" role="tooltip" hidden></div>`;
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(drawTechTreeLines);
}

export function selectTechTreeNode(nodeId, cropKey = state.techTreeSelectedCropKey) {
  state.techTreeSelectedCropKey = cropKey;
  const found = findNodeAnywhere(nodeId);
  if (!found) return;
  state.techTreeSelectedNodeId = nodeId;
  state.techTreeEditor = state.techTreeEditMode ? cloneNode(found.node) : null;
  renderTechTree();
}

function captureEditorFromDom() {
  const ed = state.techTreeEditor;
  if (!ed) return;
  const nameEl = $('#ttNodeName');
  if (nameEl) ed.name = nameEl.value;
  const sizeEl = $('#ttNodeSizeNumber');
  if (sizeEl) ed.size = nodeSizeOf({ size: sizeEl.value });
  const descEl = $('#techTreeRoot [data-tt-field="description"]');
  if (descEl) ed.description = descEl.value;
  const effectDescEl = $('#techTreeRoot [data-tt-field="effectDesc"]');
  if (effectDescEl) ed.effectDesc = effectDescEl.value;
  const effectRows = [...document.querySelectorAll('#techTreeRoot [data-tt-effect-row]')];
  if (effectRows.length) {
    ed.effects = effectRows.map((row) => ({
      name: row.querySelector('[data-tt-effect-field="name"]')?.value || '',
      value: row.querySelector('[data-tt-effect-field="value"]')?.value ?? '',
      unit: row.querySelector('[data-tt-effect-field="unit"]')?.value || '',
    }));
  }
  const costRows = [...document.querySelectorAll('#techTreeRoot [data-tt-cost-row]')];
  if (costRows.length) {
    ed.costs = costRows.map((row) => ({
      cropKey: row.querySelector('[data-tt-cost-field="cropKey"]')?.value || '',
      quantity: Number(row.querySelector('[data-tt-cost-field="quantity"]')?.value) || 0,
    }));
  }
  ed.prereqIds = [...document.querySelectorAll('#techTreeRoot [data-tt-prereq]:checked')].map((el) => el.value);
}

export function handleTechTreeFieldInput(e) {
  const ed = state.techTreeEditor;
  if (!ed) return;
  const target = e.target;
  if (!target || !target.dataset) return;
  if (target.hasAttribute('data-tt-prereq')) {
    ed.prereqIds = [...document.querySelectorAll('#techTreeRoot [data-tt-prereq]:checked')].map((el) => el.value);
    return;
  }
  if (target.dataset.ttField === 'name') { ed.name = target.value; return; }
  if (target.dataset.ttField === 'size') {
    ed.size = nodeSizeOf({ size: target.value });
    const other = document.getElementById(target.id === 'ttNodeSizeRange' ? 'ttNodeSizeNumber' : 'ttNodeSizeRange');
    if (other) other.value = String(ed.size);
    const nodeEl = [...document.querySelectorAll('.tech-tree-node')].find((el) => el.dataset.ttCrop === state.techTreeSelectedCropKey && el.dataset.ttNode === ed.id);
    if (nodeEl) {
      nodeEl.style.setProperty('--tt-node-size', `${ed.size}px`);
      nodeEl.dataset.ttSize = String(ed.size);
    }
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(drawTechTreeLines);
    return;
  }
  if (target.dataset.ttField === 'description') { ed.description = target.value; return; }
  if (target.dataset.ttField === 'effectDesc') { ed.effectDesc = target.value; return; }
  if (target.dataset.ttEffectField) {
    const index = Number(target.dataset.ttIndex);
    if (!ed.effects[index]) return;
    ed.effects[index][target.dataset.ttEffectField] = target.dataset.ttEffectField === 'value' ? Number(target.value) : target.value;
    return;
  }
  if (target.dataset.ttCostField) {
    const index = Number(target.dataset.ttIndex);
    if (!ed.costs[index]) return;
    ed.costs[index][target.dataset.ttCostField] = target.dataset.ttCostField === 'quantity' ? Number(target.value) : target.value;
  }
}

async function reloadAfterConflict() {
  state.techTree = null;
  state.techTreeEditor = null;
  state.techTreeSelectedNodeId = '';
  state.techTreeSelectedCropKey = '';
  state.techTreeIconPickerOpen = false;
  await loadTechTree();
}

async function persistTreeCrop(cropKey, message, rollback) {
  const tree = state.techTree?.trees?.find((tr) => tr.cropKey === cropKey);
  if (!tree || state.techTreeSaving) {
    rollback?.();
    return false;
  }
  state.techTreeSaving = true;
  try {
    const res = await api('/FSfarm/api/tech-tree/save', { method: 'POST', body: { cropKey, nodes: tree.nodes, revision: tree.revision } });
    tree.nodes = (res.nodes || []).map(safeNode);
    tree.revision = res.revision;
    tree.updatedAt = res.updatedAt || '';
    if (message) toast(message);
    return true;
  } catch (e) {
    rollback?.();
    if (e.status === 409 || rollback) {
      await reloadAfterConflict();
      toast(state.techTreeError ? '保存失败，无法同步最新布局，请重试加载' : '保存未确认，已重新加载最新布局，请核对后再操作', true);
    } else toast(e.message || '保存失败', true);
    return false;
  } finally {
    state.techTreeSaving = false;
  }
}

async function saveNodeFromEditor() {
  const ed = state.techTreeEditor;
  if (!ed) return;
  captureEditorFromDom();
  if ((ed.effects || []).some(e => String(e.value).trim() === '' || !Number.isFinite(Number(e.value)))) {
    toast('请填写效果数值。免费兑换请明确填写 0。',true);
    return;
  }
  const found = findNodeAnywhere(ed.id);
  if (!found) return;
  const { tree } = found;
  const index = tree.nodes.findIndex((n) => n.id === ed.id);
  if (index < 0) return;
  const original = tree.nodes[index];
  tree.nodes[index] = {
    ...tree.nodes[index],
    name: String(ed.name || '').trim(),
    description: String(ed.description || '').trim(),
    effectDesc: String(ed.effectDesc || '').trim(),
    icon: String(ed.icon || '').trim(),
    size: nodeSizeOf(ed),
    costs: (ed.costs || []).map((c) => ({ cropKey: c.cropKey, quantity: Number(c.quantity) || 0 })),
    effects: (ed.effects || []).map((e) => ({ name: String(e.name || '').trim(), value: Number(e.value) || 0, unit: String(e.unit || '').trim() })),
    prereqIds: (ed.prereqIds || []).filter((id) => id !== ed.id),
  };
  const ok = await persistTreeCrop(tree.cropKey, ttText('techTree.nodeSaved', '节点已保存，全服即时生效'));
  if (ok) {
    const saved = tree.nodes.find((n) => n.id === ed.id);
    if (saved) state.techTreeEditor = cloneNode(saved);
  } else tree.nodes[index] = original;
  renderTechTree();
}

async function deleteSelectedNode() {
  const ed = state.techTreeEditor;
  if (!ed) return;
  const found = findNodeAnywhere(ed.id);
  if (!found) return;
  const deleteText = t('techTree.deleteConfirmText', { name: ed.name }) || `确定删除“${ed.name}”吗？所有以它为前置的节点会同时去掉这条前置。`;
  const okConfirm = await askConfirm(ttText('techTree.deleteConfirmTitle', '删除节点'), deleteText, ttText('techTree.deleteConfirm', '删除'));
  if (!okConfirm) return;
  const { tree } = found;
  tree.nodes = tree.nodes.filter((n) => n.id !== ed.id).map((n) => ({ ...n, prereqIds: (n.prereqIds || []).filter((id) => id !== ed.id) }));
  state.techTreeSelectedNodeId = '';
  state.techTreeEditor = null;
  const ok = await persistTreeCrop(tree.cropKey, ttText('techTree.nodeDeleted', '节点已删除'));
  if (!ok && state.techTree?.trees?.includes(tree)) await reloadAfterConflict();
  renderTechTree();
}

async function addNodeAt(cropKey, x, y) {
  if (!state.techTree?.canEdit || !state.techTreeEditMode) return;
  const tree = state.techTree.trees.find((tr) => tr.cropKey === cropKey);
  if (!tree) return;
  const id = (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : `tt-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
  const node = { id, name: '新节点', description: '', effectDesc: '', icon: '', size: TT_NODE_SIZE_DEFAULT, costs: [], effects: [], prereqIds: [], x: Math.round(Math.max(4, Math.min(96, x)) * 100) / 100, y: Math.round(Math.max(4, Math.min(96, y)) * 100) / 100 };
  tree.nodes = tree.nodes || [];
  tree.nodes.push(node);
  state.techTreeSelectedCropKey = cropKey;
  state.techTreeSelectedNodeId = id;
  state.techTreeEditor = cloneNode(node);
  renderTechTree();
  const ok = await persistTreeCrop(cropKey, ttText('techTree.treeSaved', '科技树已保存，全服即时生效'));
  if (!ok) {
    tree.nodes = tree.nodes.filter((n) => n.id !== id);
    state.techTreeSelectedNodeId = '';
    state.techTreeEditor = null;
  }
  renderTechTree();
}

async function unlockTechTreeNode(cropKey, nodeId, afterUnlock) {
  const tree = state.techTree?.trees?.find((tr) => tr.cropKey === cropKey);
  const node = tree?.nodes?.find((n) => n.id === nodeId);
  if (!node) return;
  try {
    const res = await api('/FSfarm/api/tech-tree/unlock', { method: 'POST', body: { cropKey, nodeId, revision: tree.revision } });
    if (Array.isArray(res.unlockedNodeIds)) state.techTree.unlockedNodeIds = res.unlockedNodeIds;
  state.techTreeSelectedCropKey = cropKey;
    state.techTreeSelectedNodeId = nodeId;
    state.techTreeEditor = null;
    toast(`已解锁：${node.name}`);
    try { await afterUnlock(); } catch { toast('已解锁，仓库刷新失败，请重新加载', true); }
    renderTechTree();
  } catch (e) {
    if (e.status === 409) await reloadAfterConflict();
    toast(e.message || '解锁失败', true);
  }
}

export async function handleTechTreeClick(e, afterUnlock) {
  if (state.techTreeSaving || state.techTreeLoading) return;
  const target = e.target instanceof Element ? e.target : null;
  if (!target) return;
  if (target.closest('[data-tt-edit-toggle]')) {
    if (!state.techTree?.canEdit) return;
    state.techTreeEditMode = !state.techTreeEditMode;
    if (!state.techTreeEditMode) { state.techTreeSelectedNodeId = ''; state.techTreeEditor = null; state.techTreeIconPickerOpen = false; }
    else if (state.techTreeSelectedNodeId) {
      const found = findNodeAnywhere(state.techTreeSelectedNodeId);
      if (found) state.techTreeEditor = cloneNode(found.node);
    }
    renderTechTree();
    return;
  }
  if (target.closest('[data-tt-retry]')) { state.techTreeError = ''; state.techTree = null; state.techTreeLoading = false; void loadTechTree(); return; }
  if (target.closest('[data-tt-close-node]') || target.closest('[data-tt-close-editor]')) {
    state.techTreeSelectedNodeId = ''; state.techTreeEditor = null; renderTechTree(); return;
  }
  const addEffect = target.closest('[data-tt-add-effect]');
  if (addEffect) { captureEditorFromDom(); state.techTreeEditor.effects.push({ name: '', value: '', unit: '%' }); renderTechTree(); return; }
  const rmEffect = target.closest('[data-tt-remove-effect]');
  if (rmEffect) { captureEditorFromDom(); state.techTreeEditor.effects.splice(Number(rmEffect.getAttribute('data-tt-remove-effect')), 1); renderTechTree(); return; }
  const addCost = target.closest('[data-tt-add-cost]');
  if (addCost) {
    captureEditorFromDom();
    const used = new Set(state.techTreeEditor.costs.map((c) => c.cropKey));
    const next = (state.techTree?.trees || []).map((tr) => tr.cropKey).find((k) => !used.has(k)) || 'wheat';
    state.techTreeEditor.costs.push({ cropKey: next, quantity: 1 });
    renderTechTree(); return;
  }
  const rmCost = target.closest('[data-tt-remove-cost]');
  if (rmCost) { captureEditorFromDom(); state.techTreeEditor.costs.splice(Number(rmCost.getAttribute('data-tt-remove-cost')), 1); renderTechTree(); return; }
  const pickIcon = target.closest('[data-tt-pick-icon]');
  if (pickIcon) {
    captureEditorFromDom();
    if (state.techTreeEditor) state.techTreeEditor.icon = pickIcon.getAttribute('data-tt-pick-icon') || '';
    state.techTreeIconPickerOpen = true;
    renderTechTree();
    return;
  }
  if (target.closest('[data-tt-clear-icon]')) {
    captureEditorFromDom();
    if (state.techTreeEditor) state.techTreeEditor.icon = '';
    renderTechTree();
    return;
  }
  const del = target.closest('[data-tt-delete-node]');
  if (del) { await deleteSelectedNode(); return; }
  const unlock = target.closest('[data-tt-unlock]');
  if (unlock) {
    await unlockTechTreeNode(unlock.getAttribute('data-tt-unlock-crop') || '', unlock.getAttribute('data-tt-unlock') || '', afterUnlock);
    return;
  }
  const nodeEl = target.closest('[data-tt-node]');
  if (nodeEl) {
    if (Date.now() < suppressNodeClickUntil) return;
    selectTechTreeNode(nodeEl.dataset.ttNode, nodeEl.dataset.ttCrop);
    return;
  }
  const board = target.closest('[data-tt-board]');
  if (board && state.techTree?.canEdit && state.techTreeEditMode) {
    if (target.closest('button,input,textarea,select,label')) return;
    const rect = board.getBoundingClientRect();
    const mx = Math.min(45, (36 / Math.max(1, rect.width)) * 100 + 1);
    const my = Math.min(45, (36 / Math.max(1, rect.height)) * 100 + 1);
    const x = Math.max(mx, Math.min(100 - mx, (e.clientX - rect.left) / Math.max(1, rect.width) * 100));
    const y = Math.max(my, Math.min(100 - my, (e.clientY - rect.top) / Math.max(1, rect.height) * 100));
    await addNodeAt(board.dataset.ttBoard || '', x, y);
  }
}

export async function handleTechTreeSubmit(e) {
  if (!e.target || e.target.id !== 'techNodeForm') return;
  e.preventDefault();
  await saveNodeFromEditor();
}

export function handleTechTreePointerDown(e) {
  if (!state.techTree?.canEdit || !state.techTreeEditMode || state.techTreeSaving || state.techTreeLoading || ttDrag) return;
  if (e.button !== undefined && e.button !== 0) return;
  const nodeEl = e.target instanceof Element ? e.target.closest('[data-tt-node]') : null;
  const board = nodeEl?.closest?.('[data-tt-board]');
  if (!nodeEl || !board) return;
  const nodeId = nodeEl.getAttribute('data-tt-node') || '';
  const found = findNodeAnywhere(nodeId, board.dataset.ttBoard);
  if (!found) return;
  const startX = e.clientX; const startY = e.clientY;
  const rect = board.getBoundingClientRect();
  const start = { x: found.node.x, y: found.node.y };
  const rollback = () => Object.assign(found.node, start);
  ttDrag = { cropKey: found.tree.cropKey, nodeId, moved: false };
  e.preventDefault();
  const onMove = (ev) => {
    if (!ttDrag || ev.pointerId !== e.pointerId) return;
    if (!ttDrag.moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 4) return;
    ttDrag.moved = true;
    const node = found.tree.nodes.find((n) => n.id === nodeId);
    if (!node) return;
    const half = nodeSizeOf(node) / 2;
    const mx = Math.min(45, (half / Math.max(1, rect.width)) * 100 + 1);
    const my = Math.min(45, (half / Math.max(1, rect.height)) * 100 + 1);
    node.x = Math.round(Math.max(mx, Math.min(100 - mx, (ev.clientX - rect.left) / Math.max(1, rect.width) * 100)) * 10) / 10;
    node.y = Math.round(Math.max(my, Math.min(100 - my, (ev.clientY - rect.top) / Math.max(1, rect.height) * 100)) * 10) / 10;
    state.techTreeEditor = null;
    renderTechTree();
  };
  const finish = async (ev) => {
    if (ev.type !== 'blur' && ev.pointerId !== e.pointerId) return;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', finish);
    window.removeEventListener('pointercancel', finish);
    window.removeEventListener('blur', finish);
    const drag = ttDrag;
    ttDrag = null;
    if (!drag) return;
    if (ev.type !== 'pointerup' || !state.techTree?.trees?.includes(found.tree)) {
      rollback();
      renderTechTree();
      return;
    }
    if (drag.moved) {
      suppressNodeClickUntil = Date.now() + 250;
      const saved = await persistTreeCrop(drag.cropKey, ttText('techTree.treeSaved', '科技树已保存，全服即时生效'), rollback);
      if (!saved) return;
    }
    selectTechTreeNode(drag.nodeId, drag.cropKey);
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', finish);
  window.addEventListener('pointercancel', finish);
  window.addEventListener('blur', finish);
}

/** 所有玩家悬停节点时的自定义名字悬浮窗（用 fixed 定位，不被面板圆角裁切）。 */
export function handleTechTreePointerOver(e) {
  const nodeEl = e.target instanceof Element ? e.target.closest('.tech-tree-node') : null;
  const tip = document.getElementById('techTreeTooltip');
  if (!tip) return;
  if (!nodeEl) { tip.hidden = true; return; }
  const name = nodeEl.getAttribute('aria-label') || nodeEl.getAttribute('title') || '';
  if (!name) return;
  tip.textContent = name;
  tip.hidden = false;
  const rect = nodeEl.getBoundingClientRect();
  const x = Math.max(8, Math.min(window.innerWidth - 8, rect.left + rect.width / 2));
  let top = rect.top - 8;
  let transform = 'translate(-50%, -100%)';
  if (top < 44) { top = rect.bottom + 8; transform = 'translate(-50%, 0)'; }
  tip.style.left = `${x}px`;
  tip.style.top = `${top}px`;
  tip.style.transform = transform;
}

export function handleTechTreePointerOut(e) {
  const from = e.target instanceof Element ? e.target.closest('.tech-tree-node') : null;
  const to = e.relatedTarget instanceof Element ? e.relatedTarget.closest('.tech-tree-node') : null;
  if (!from || from === to) return;
  const tip = document.getElementById('techTreeTooltip');
  if (tip) tip.hidden = true;
}
