/** FS农场网页 · 全局只读入口状态与跨模块读取选择器。 */
export const SLOT_POINTS = [
  { x: 176, y: 184 }, { x: 400, y: 184 }, { x: 624, y: 184 }, { x: 848, y: 184 },
  { x: 176, y: 368 }, { x: 400, y: 368 }, { x: 624, y: 368 }, { x: 848, y: 368 },
  { x: 176, y: 552 }, { x: 400, y: 552 }, { x: 624, y: 552 }, { x: 848, y: 552 },
];
export const PREFERENCE_TITLE_UI = Object.freeze({
  boxPlantSelect: 'settings.boxPlantTitle',
  boxFertilizeSelect: 'settings.boxFertilizeTitle',
  boxHarvestSelect: 'settings.boxHarvestTitle',
  boxClearSelect: 'settings.boxClearTitle',
  boxCompostSelect: 'settings.boxCompostTitle',
  darkMode: 'settings.darkTitle',
});
export const PREFERENCE_KEYS = Object.keys(PREFERENCE_TITLE_UI);
export const DEFAULT_PREFERENCES = Object.freeze({
  boxPlantSelect: true,
  boxFertilizeSelect: true,
  boxHarvestSelect: true,
  boxClearSelect: true,
  boxCompostSelect: true,
  darkMode: false,
});
export function normalizePreferences(raw) {
  const p = raw && typeof raw === 'object' ? raw : {};
  return {
    boxPlantSelect: p.boxPlantSelect !== false,
    boxFertilizeSelect: p.boxFertilizeSelect !== false,
    boxHarvestSelect: p.boxHarvestSelect !== false,
    boxClearSelect: p.boxClearSelect !== false,
    boxCompostSelect: p.boxCompostSelect !== false,
    darkMode: p.darkMode === true,
  };
}
export const state = {
  bootstrap: null,
  userId: '',
  farm: null,
  view: 'farm',
  shopCategory: 'SEED',
  selectedSlot: null,
  /** 一键操作选格模式：{ action, payload, eligible:[点击目标槽位], selected:[已选槽位] } */
  batchSelect: null,
  visit: null,
  visitSelectedSlot: null,
  visitTargetId: '',
  /** 科技树：{ canEdit, trees }；进入页面后按需加载。 */
  techTree: null,
  techTreeLoading: false,
  techTreeError: '',
  techTreeEditMode: false,
  techTreeSelectedNodeId: '',
  techTreeEditor: null,
  techTreeSaving: false,
  techTreeIconPickerOpen: false,
  /** 农场作坊：{ now, seniority, workers, stations, jobs, inventory } */
  workshop: null,
  workshopLoading: false,
  workshopError: '',
  /** 每个工作站的原料栏位草稿：{ [stationKey]: [{cropKey,quantity}] } */
  workshopInputs: {},
  busy: false,
  notices: '',
  relandPreviewKey: '',
  relandMessage: '',
  display: null,
  testMode: false,
  preferences: { ...DEFAULT_PREFERENCES },
};

export function getDisplay(path, fallback = '') {
  const root = state.display || state.bootstrap?.display || {};
  let cur = root;
  for (const part of String(path || '').split('.')) {
    if (cur == null || typeof cur !== 'object' || !(part in cur)) return fallback;
    cur = cur[part];
  }
  return cur === undefined || cur === null ? fallback : cur;
}

export function activeVisitKey() { return `fsfarm_active_visit:${state.userId}`; }
