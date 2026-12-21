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
  gigantamaxEnabled: 'settings.gigantamaxEnabledTitle',
});
export const PREFERENCE_KEYS = Object.keys(PREFERENCE_TITLE_UI);
export const DEFAULT_PREFERENCES = Object.freeze({
  boxPlantSelect: true,
  boxFertilizeSelect: true,
  boxHarvestSelect: true,
  boxClearSelect: true,
  boxCompostSelect: true,
  darkMode: false,
  gigantamaxEnabled: true,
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
    gigantamaxEnabled: p.gigantamaxEnabled !== false,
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
  /** 背包与仓库弹窗：是否打开，以及当前选中的物品键（seed:<id> / tool:<id> / harvest:<id>）。 */
  inventoryModalOpen: false,
  inventorySelectedKey: '',
  /** 农贸市场页面状态：数据、筛选、发布表单与提交中标记。 */
  market: null,
  marketLoading: false,
  marketError: '',
  marketTab: 'seniority',
  marketKind: '',
  marketQuery: '',
  marketFormOpen: false,
  marketFormMode: 'seniority',
  marketOfferKey: '',
  marketWantKey: '',
  marketQuantity: '1',
  marketUnitPrice: '1',
  marketWantQuantity: '1',
  marketSubmitting: false,
  marketSloganOpen: false,
  marketSloganDraft: '',
  marketSloganSaving: false,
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
  uiFailed: false,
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
