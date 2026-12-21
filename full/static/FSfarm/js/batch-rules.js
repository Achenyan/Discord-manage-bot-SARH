/** FS农场网页 · 一键操作选格纯规则：可生效目标计算、沤肥按钮状态与不可用原因。 */
import { t } from './display.js';
import { state } from './state.js';

/** 巨大化四格/九格共用同一代表槽位：点任意一格即作用于整组。 */
export function batchTargetSlot(p) {
  if (!p) return -1;
  return p.isGiant && p.giantRep != null ? Number(p.giantRep) : Number(p.slot);
}

/** 依据当前农场快照计算某一一键操作的服务端可生效目标（仅用于点亮，最终由服务端重新校验）。 */
export function batchEligibleSlots(action) {
  const plots = Array.isArray(state.farm?.plots) ? state.farm.plots : [];
  const set = new Set();
  for (const p of plots) {
    if (!p) continue;
    let ok = false;
    if (action === 'harvest_all') ok = p.canHarvest === true;
    else if (action === 'compost_all') ok = p.canCompost === true;
    else if (action === 'clear_all') ok = p.canClear === true;
    else if (action === 'plant_all') ok = p.empty === true;
    else if (action === 'fertilize_all') ok = p.canFertilizeBase === true;
    if (!ok) continue;
    const target = batchTargetSlot(p);
    if (Number.isInteger(target) && ((target >= 0 && target < 16) || (target >= 100 && target < 104))) set.add(target);
  }
  return Array.from(set).sort((a, b) => a - b);
}

function giantGroupsOf(crops) {
  const map = new Map();
  for (const p of crops) {
    if (!p || !p.isGiant || !(Number(p.giantId) > 0)) continue;
    const list = map.get(Number(p.giantId)) || [];
    list.push(p);
    map.set(Number(p.giantId), list);
  }
  return map;
}

/** 一键沤肥按钮的短状态：有可沤肥地块时返回数量；为 0 时在按钮上标出原因。 */
export function batchCompostStatus() {
  const eligible = batchEligibleSlots('compost_all');
  if (eligible.length > 0) return { count: eligible.length, text: '' };
  const plots = Array.isArray(state.farm?.plots) ? state.farm.plots : [];
  const crops = plots.filter((p) => p && !p.empty);
  if (!crops.length) return { count: 0, text: t('batchSelect.compostStatusNone') || '暂无可沤肥地块' };
  for (const group of giantGroupsOf(crops).values()) {
    if (group.some((p) => p.buff === true)) return { count: 0, text: t('batchSelect.compostStatusBuff') || '生效中·需先采收' };
  }
  if (crops.some((p) => p.buff === true)) return { count: 0, text: t('batchSelect.compostStatusBuff') || '生效中·需先采收' };
  const nonGiant = crops.filter((p) => !p.isGiant && !p.blocked);
  if (nonGiant.length && nonGiant.every((p) => !(Number(p.stageIndex) >= 2))) {
    return { count: 0, text: t('batchSelect.compostStatusStage') || '需花期/结果期' };
  }
  return { count: 0, text: t('batchSelect.compostStatusNone') || '暂无可沤肥地块' };
}

/** 点击无可用目标时弹出/提示的具体原因，避免把规则不满足误认为按钮失效。 */
export function batchUnavailableReason(action) {
  if (action === 'compost_all') {
    const plots = Array.isArray(state.farm?.plots) ? state.farm.plots : [];
    const crops = plots.filter((p) => p && !p.empty);
    if (!crops.length) return t('batchSelect.compostNoCrops') || '农场上没有可沤肥的作物。';
    for (const group of giantGroupsOf(crops).values()) {
      if (group.some((p) => p.buff === true)) return t('batchSelect.compostGroupBuff') || '巨大化组内有地块的沤肥增益仍在生效中：需要先采收整组后，才能再次沤肥。';
    }
    const nonGiant = crops.filter((p) => !p.isGiant);
    if (nonGiant.length && nonGiant.every((p) => p.buff === true)) {
      return t('batchSelect.compostAllBuff') || '全部作物所在格仍有生效中的翻地沤肥增益：需要先采收下一棵作物，沤肥增益消耗后才能再次沤肥。';
    }
    const buffed = nonGiant.filter((p) => p.buff === true);
    const notMature = nonGiant.filter((p) => !p.blocked && p.buff !== true && Number(p.stageIndex) < 2);
    if (buffed.length && notMature.length) {
      return t('batchSelect.compostSomeBuff') || '部分地块仍处于翻地沤肥生效中（需先采收下一棵作物），其余作物尚未到花期或结果期。';
    }
    if (notMature.length) return t('batchSelect.compostNotMature') || '作物尚未到花期或结果期：翻地沤肥仅可在花期或结果期使用。';
    if (buffed.length) return t('batchSelect.compostAllBuff') || '全部作物所在格仍有生效中的翻地沤肥增益：需要先采收下一棵作物，沤肥增益消耗后才能再次沤肥。';
    return t('batchSelect.eligibleNone') || '当前没有可执行该一键操作的地块。';
  }
  return t('batchSelect.eligibleNone') || '当前没有可执行该一键操作的地块。';
}
