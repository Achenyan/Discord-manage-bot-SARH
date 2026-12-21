/** FS农场 Discord · 农场作坊全按钮面板：解锁、雇工、选作物/数量、加工、领取、取消。 */
import { Env } from '../../types';
import { deferComponentTask, deferEphemeralTask, ephemeral, jsonResp } from '../../interaction-kit';
import { FARM_CROP_REGISTRY } from '../crop-registry';
import { listFarmCrops } from '../crops';
import { FARM_SOIL_COLOR } from '../foundation';
import { listFarmInventory } from '../plot-repository';
import { isFarmFoodInputKey, listFarmFoodInventory, makeFarmFoodInputKey, parseFarmFoodInputKey, FARM_RICE_BALL_FOOD_ITEM_ID } from '../food';
import { FARM_ORNAMENTAL_COST_KEYS, getFarmOrnamentalCropNameByStem, getFarmOrnamentalStem } from '../ornamental';
import { FARM_WORKSHOP_MATERIAL_PRODUCT_KEYS } from '../workshop-recipes';
import {
  FARM_WORKSHOP_MAX_INPUT_ITEMS, cancelFarmWorkshopJob, claimFarmWorkshopJob, cropNameOfKey,
  claimAllReadyFarmWorkshopJobs,
  getFarmWorkshopState, hireFarmWorkshopWorker, startFarmWorkshopJob, unlockFarmWorkshopStation,
  unlockFarmWorkshopBatchBrew, startFarmWorkshopBatchBrew, stopFarmWorkshopContinuousBrewing,
} from '../workshop';

type Panel = { content?: string; embeds: any[]; components: any[] };
type DraftInput = { cropKey: string; quantity: number };
const CROP_TO_CODE: Record<string, string> = { wheat: 'w', watermelon: 'm', tomato: 't', cabbage: 'c', grape: 'g', lemon: 'l', pumpkin: 'p', upland_rice: 'r', red_rose: 'o', blue_hyacinth: 'h', pink_hydrangea: 'y', rice_ball: 'b' };
const CODE_TO_CROP: Record<string, string> = { w: 'wheat', m: 'watermelon', t: 'tomato', c: 'cabbage', g: 'grape', l: 'lemon', p: 'pumpkin', r: 'upland_rice', o: 'red_rose', h: 'blue_hyacinth', y: 'pink_hydrangea', b: 'rice_ball' };
const WORKSHOP_INPUT_CROPS = [
  ...FARM_CROP_REGISTRY.map((c) => ({ key: c.key, name: c.name })),
  ...FARM_ORNAMENTAL_COST_KEYS.map((key) => ({ key, name: getFarmOrnamentalCropNameByStem(key) })),
  ...FARM_WORKSHOP_MATERIAL_PRODUCT_KEYS.map((key) => ({ key, name: cropNameOfKey(key) })),
];

export function encodeWorkshopDraft(inputs: DraftInput[]): string {
  const totals = new Map<string, number>();
  const foodTotals = new Map<number, number>();
  for (const input of inputs) {
    const key = String(input?.cropKey || '');
    const qty = Math.max(0, Math.trunc(Number(input?.quantity) || 0));
    const foodId = parseFarmFoodInputKey(key);
    if (foodId != null) { if (qty > 0) foodTotals.set(foodId, (foodTotals.get(foodId) || 0) + qty); continue; }
    if (!CROP_TO_CODE[key] || qty <= 0) continue;
    totals.set(key, (totals.get(key) || 0) + qty);
  }
  const out = FARM_CROP_REGISTRY.filter((crop) => totals.has(crop.key)).map((crop) => `${CROP_TO_CODE[crop.key]}${totals.get(crop.key)}`).join('');
  const foodOut = Array.from(foodTotals.entries()).sort((a, b) => a[0] - b[0]).map(([id, qty]) => `f${id}n${qty}`).join('');
  const full = out + (foodOut ? `${out ? '~' : '~'}${foodOut}` : '');
  return full || '-';
}

export function decodeWorkshopDraft(code: string): DraftInput[] {
  const raw = String(code || '').trim();
  if (!raw || raw === '-') return [];
  const sep = raw.indexOf('~');
  const cropCode = sep >= 0 ? raw.slice(0, sep) : raw;
  const foodCode = sep >= 0 ? raw.slice(sep + 1) : '';
  const totals = new Map<string, number>();
  let index = 0;
  let total = 0;
  while (index < cropCode.length) {
    const key = CODE_TO_CROP[cropCode[index]];
    if (!key) return [];
    index++;
    let digits = '';
    while (index < cropCode.length && cropCode[index] >= '0' && cropCode[index] <= '9' && digits.length < 2) digits += cropCode[index++];
    if (!digits) return [];
    const qty = Number(digits);
    if (!Number.isInteger(qty) || qty <= 0 || qty > FARM_WORKSHOP_MAX_INPUT_ITEMS) return [];
    total += qty;
    if (total > FARM_WORKSHOP_MAX_INPUT_ITEMS) return [];
    totals.set(key, (totals.get(key) || 0) + qty);
  }
  const foodTotals = new Map<number, number>();
  index = 0;
  while (index < foodCode.length) {
    if (foodCode[index] !== 'f') return [];
    index++;
    let idDigits = '';
    while (index < foodCode.length && foodCode[index] >= '0' && foodCode[index] <= '9') idDigits += foodCode[index++];
    if (!idDigits || foodCode[index] !== 'n') return [];
    index++;
    let qtyDigits = '';
    while (index < foodCode.length && foodCode[index] >= '0' && foodCode[index] <= '9' && qtyDigits.length < 2) qtyDigits += foodCode[index++];
    const id = Number(idDigits), qty = Number(qtyDigits);
    if (!Number.isSafeInteger(id) || id <= 0 || !Number.isInteger(qty) || qty <= 0 || qty > FARM_WORKSHOP_MAX_INPUT_ITEMS) return [];
    total += qty;
    if (total > FARM_WORKSHOP_MAX_INPUT_ITEMS) return [];
    foodTotals.set(id, (foodTotals.get(id) || 0) + qty);
  }
  return [
    ...Array.from(totals.entries()).map(([cropKey, quantity]) => ({ cropKey, quantity })),
    ...Array.from(foodTotals.entries()).map(([id, quantity]) => ({ cropKey: makeFarmFoodInputKey(id), quantity })),
  ];
}

function draftTotal(inputs: DraftInput[]): number { return inputs.reduce((sum, item) => sum + item.quantity, 0); }
function addDraft(inputs: DraftInput[], cropKey: string, quantity: number): DraftInput[] | null {
  if ((!CROP_TO_CODE[cropKey] && !isFarmFoodInputKey(cropKey)) || !Number.isInteger(quantity) || quantity <= 0) return null;
  const map = new Map(inputs.map((item) => [item.cropKey, item.quantity]));
  map.set(cropKey, (map.get(cropKey) || 0) + quantity);
  const next = Array.from(map.entries()).map(([key, qty]) => ({ cropKey: key, quantity: qty }));
  return draftTotal(next) <= FARM_WORKSHOP_MAX_INPUT_ITEMS ? next : null;
}
function row(...components: any[]): any { return { type: 1, components }; }
function button(label: string, customId: string, style = 2, disabled = false): any {
  return { type: 2, style, label: label.slice(0, 80), custom_id: customId, ...(disabled ? { disabled: true } : {}) };
}
function packButtons(buttons: any[]): any[] {
  const rows: any[] = [];
  for (let i = 0; i < buttons.length && rows.length < 5; i += 5) rows.push(row(...buttons.slice(i, i + 5)));
  return rows;
}
function draftText(inputs: DraftInput[]): string {
  return inputs.length ? inputs.map((item) => `${isFarmFoodInputKey(item.cropKey) ? `食材${parseFarmFoodInputKey(item.cropKey)}` : cropNameOfKey(item.cropKey)}×${item.quantity}`).join(' + ') : '尚未选择原料';
}
function durationText(minutes: number): string {
  const ms = Number(minutes) * 60_000;
  return ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} 秒` : `${Math.round(Number(minutes) * 100) / 100} 分钟`;
}
function remainingText(seconds: number): string {
  const s = Math.max(0, Math.ceil(Number(seconds) || 0));
  return s >= 60 ? `${Math.floor(s / 60)}分${s % 60}秒` : `${s}秒`;
}

/** 一键酿酒自定义方案编码：recipeId.count 以下划线连接，'-' 表示空方案。 */
export function encodeWorkshopBatchPlan(items: Array<{ recipeId: number; count: number }>): string {
  const totals = new Map<number, number>();
  for (const item of items || []) {
    const id = Number(item?.recipeId), count = Number(item?.count);
    if (Number.isSafeInteger(id) && id > 0 && Number.isSafeInteger(count) && count > 0) totals.set(id, (totals.get(id) || 0) + count);
  }
  return Array.from(totals.entries()).sort((a, b) => a[0] - b[0]).map(([id, count]) => `${id}.${count}`).join('_') || '-';
}

export function decodeWorkshopBatchPlan(code: string): Array<{ recipeId: number; count: number }> {
  const raw = String(code || '').trim();
  if (!raw || raw === '-') return [];
  const totals = new Map<number, number>();
  for (const part of raw.split('_')) {
    const m = /^(\d+)\.(\d+)$/.exec(part);
    if (!m) return [];
    const id = Number(m[1]), count = Number(m[2]);
    if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(count) || count <= 0 || count > 99) return [];
    totals.set(id, (totals.get(id) || 0) + count);
  }
  return Array.from(totals.entries()).sort((a, b) => a[0] - b[0]).map(([recipeId, count]) => ({ recipeId, count }));
}

function batchRecipesFromState(state: any, stationKey: string = 'brew_barrel'): any[] {
  const station = (state?.stations || []).find((item: any) => item.stationKey === stationKey);
  return station?.unlocked && Array.isArray(station.discoveredRecipes) ? station.discoveredRecipes : [];
}

function batchStatusOf(state: any, stationKey: string = 'brew_barrel'): any {
  return (stationKey === 'big_pot' ? state?.batchCook : state?.batchBrew) || {};
}

function finalizeBatchPanel(panel: Panel, stationKey: string): Panel {
  if (stationKey !== 'big_pot') return panel;
  const copy: any = JSON.parse(JSON.stringify(panel).replaceAll('酿酒', '烹饪'));
  for (const row of copy.components || []) for (const c of row.components || []) if (String(c.custom_id || '').startsWith('workshop_batch_') && !String(c.custom_id).endsWith(':cook')) c.custom_id += ':cook';
  return copy;
}

function buildBatchUnlockConfirmPanel(state: any, stationKey: string = 'brew_barrel'): Panel {
  const bb = batchStatusOf(state, stationKey);
  if (bb.unlocked) return buildMainPayload(state, '一键酿酒已经永久解锁，无需重复购买。');
  if (!bb.canUnlock) return buildMainPayload(state, !bb.stationUnlocked ? '请先解锁酿酒桶工作站，再解锁一键酿酒。' : `资历不足：解锁一键酿酒需要 ${Number(bb.unlockCostSeniority) || 500} 资历。`);
  const cost = Number(bb.unlockCostSeniority) || 500;
  return finalizeBatchPanel({
    content: '',
    embeds: [{
      title: '确认解锁一键酿酒？',
      description: `将消耗 ${cost} 资历，为当前账号一次性永久解锁「一键酿酒」。\n解锁后可从已发现配方中选一套自动派满当前空闲雇工，或自行搭配多种配方与次数（最多当前空闲人数）；使用不再收资历，但仍正常消耗作物原料与雇工。\n本操作需先解锁酿酒桶，确认后立即扣除 ${cost} 资历且不可重复购买。`,
      color: FARM_SOIL_COLOR,
    }],
    components: [row(
      button(`确认解锁（${cost}资历）`, 'workshop_batch_unlock', 3),
      button('取消并返回作坊', 'workshop_main', 2),
    )],
  }, stationKey);
}

function continuousChainsSummary(state: any): string {
  const chains = Array.isArray(state?.continuous?.chains) ? state.continuous.chains : [];
  const groups = new Map<string, { active: number; exhausted: number }>();
  for (const c of chains) {
    const name = String(c.recipeName || `配方#${c.recipeId}`);
    if (!groups.has(name)) groups.set(name, { active: 0, exhausted: 0 });
    if (c.status === 'active') groups.get(name)!.active++; else groups.get(name)!.exhausted++;
  }
  return Array.from(groups.entries()).map(([name, g]) => `${name}循环中${g.active}名${g.exhausted ? `、已断料停止${g.exhausted}名` : ''}`).join('；');
}

function buildBatchModePanel(state: any, selection: { mode: 'single'; recipeId: number } | { mode: 'custom'; items: Array<{ recipeId: number; count: number }> }, content = '', stationKey: string = 'brew_barrel'): Panel {
  const bb = batchStatusOf(state, stationKey);
  if (!bb.unlocked || !bb.stationUnlocked) return buildMainPayload(state, content || '一键酿酒尚未解锁，请先花500资历永久解锁。');
  const recipes = batchRecipesFromState(state, stationKey);
  const free = Math.max(0, Math.floor(Number(state.workers?.free) || 0));
  let plan: Array<{ recipe: any; count: number }> = [];
  if (selection.mode === 'single') {
    const recipe = recipes.find((r: any) => Number(r.id) === Number(selection.recipeId));
    if (!recipe) return buildBatchSinglePanel(state, content || '该配方尚未发现，不能一键酿酒。', stationKey);
    if (free <= 0) return buildBatchSinglePanel(state, content || '当前没有空闲雇工。', stationKey);
    plan = [{ recipe, count: free }];
  } else {
    const rawPlan = (selection.items || []).map((x) => ({ recipeId: Number(x.recipeId), count: Number(x.count) })).filter((x) => x.count > 0);
    const totalRaw = rawPlan.reduce((s, x) => s + x.count, 0);
    if (totalRaw <= 0) return buildBatchCustomPanel(state, [], content || '请至少安排1份加工。', stationKey);
    const code = encodeWorkshopBatchPlan(rawPlan);
    if (totalRaw > free) return buildBatchCustomPanel(state, rawPlan, content || `当前只有 ${free} 名空闲雇工，请减少任务数。`, stationKey);
    for (const x of rawPlan) {
      const recipe = recipes.find((r: any) => Number(r.id) === x.recipeId);
      if (!recipe) return buildBatchCustomPanel(state, rawPlan, content || '自定义方案只能选择已发现配方。', stationKey);
      plan.push({ recipe, count: x.count });
    }
  }
  const total = plan.reduce((sum, x) => sum + x.count, 0);
  const code = encodeWorkshopBatchPlan(plan.map((x) => ({ recipeId: Number(x.recipe.id), count: x.count })));
  const active = !!state.continuous?.active;
  const needed = new Map<string, { name: string; quantity: number }>();
  const lines = [
    '**选择一键派出方式**',
    `当前空闲雇工：${free} 名；本次计划任务：${total} 份`,
    '',
  ];
  for (const item of plan) {
    const r = item.recipe;
    const formula = (r.ingredients || []).map((ing: any) => `${ing.cropName || cropNameOfKey(ing.cropKey)}果实×${ing.quantity}`).join(' + ');
    for (const ing of r.ingredients || []) {
      const name = ing.cropName || cropNameOfKey(ing.cropKey);
      const key = String(ing.cropKey || name);
      if (!needed.has(key)) needed.set(key, { name, quantity: 0 });
      needed.get(key)!.quantity += Math.max(0, Number(ing.quantity) || 0) * item.count;
    }
    lines.push(`· ${r.name} ×${item.count}：每份 ${formula}，普通耗时 ${durationText(r.durationMinutes)}；持续模式每任务 ${durationText((Number(r.durationMinutes) || 0) * 3)}（×3）`);
  }
  lines.push('', `本批预计消耗：${Array.from(needed.values()).map((x) => `${x.name}果实×${x.quantity}`).join(' + ')}`);
  lines.push('', '**普通一键派出**：只派出本批任务，每个任务按原配方耗时。');
  lines.push('**开启持续酿酒**：首批及后续每个任务均为原耗时×3；每名被分配的雇工固定循环自己的配方，不要求在线或及时领取；每个新任务开始时才检查并扣原料，原料不足时该雇工链永久停止（之后补货不自动恢复）；取消任务会让该雇工立即按同配方尝试续做；停止后当前任务做完不再续，无预留原料可退。');
  if (active) lines.push('', `注意：当前已有持续酿酒会话（${continuousChainsSummary(state)}），同时仅允许1个持续会话；只能普通派出或先停止旧会话。`);
  const buttons: any[] = [];
  if (selection.mode === 'single') {
    buttons.push(button('普通一键派出（原耗时）', `workshop_batch_single_go:${selection.recipeId}`, 2));
    buttons.push(button('开启持续酿酒（每任务×3）', `workshop_batch_continuous_single:${selection.recipeId}`, 3, active));
  } else {
    buttons.push(button('普通一键派出（原耗时）', `workshop_batch_custom_go:${code}`, 2));
    buttons.push(button('开启持续酿酒（每任务×3）', `workshop_batch_continuous_custom:${code}`, 3, active));
  }
  buttons.push(button('返回上一页', selection.mode === 'single' ? 'workshop_batch_single' : `workshop_batch_custom:${code}`, 2));
  return finalizeBatchPanel({
    content,
    embeds: [{ title: '农场作坊 · 一键酿酒派出方式', description: lines.join('\n').slice(0, 4000), color: FARM_SOIL_COLOR }],
    components: packButtons(buttons),
  }, stationKey);
}

function buildBatchContinuousStopConfirmPanel(state: any): Panel {
  if (!state.continuous?.active) return buildMainPayload(state, '当前没有正在运行的持续酿酒会话。');
  const free = Math.max(0, Math.floor(Number(state.workers?.free) || 0));
  return {
    content: '',
    embeds: [{
      title: '确认停止持续酿酒？',
      description: `当前持续酿酒：${continuousChainsSummary(state)}。\n当前空闲雇工：${free} 名。\n停止后整个持续会话立即结束，所有雇工链都不再自动续做；已经开始的持续任务仍按3倍耗时正常完成、可领取或取消，之后不会补开下一批。\n每次任务开始时才扣原料，没有预留原料需要退款。\n确定停止吗？`,
      color: FARM_SOIL_COLOR,
    }],
    components: [row(
      button('确认停止持续酿酒', 'workshop_batch_continuous_stop', 4),
      button('返回作坊', 'workshop_main', 2),
    )],
  };
}

function buildBatchSinglePanel(state: any, content = '', stationKey: string = 'brew_barrel'): Panel {
  const bb = batchStatusOf(state, stationKey);
  if (!bb.unlocked || !bb.stationUnlocked) return buildMainPayload(state, content || '一键酿酒尚未解锁，请先在作坊面板花500资历永久解锁。');
  const recipes = batchRecipesFromState(state, stationKey);
  const free = Math.max(0, Math.floor(Number(state.workers?.free) || 0));
  const lines = [
    '**一键酿酒 · 单一配方**',
    `当前空闲雇工：${free} 名`,
    '',
    '选择一个已发现配方，将自动对当前全部空闲雇工各派1次加工（共×空闲人数）。',
    '每个任务独立按该配方耗时、随机产物、领取或取消；原料不足会整单拒绝。',
  ];
  if (!recipes.length) lines.push('', '还没有已发现的配方，暂时无法一键酿酒。');
  const buttons: any[] = [];
  for (const recipe of recipes) {
    const ingredients = (recipe.ingredients || []).map((item: any) => `${item.cropName || cropNameOfKey(item.cropKey)}果实×${item.quantity}`).join(' + ');
    const outputs = (recipe.outputs || []).map((item: any) => `${item.productName || item.productKey} ${item.probabilityPct}%`).join(' / ');
    lines.push(`· ${recipe.name}：每份 ${ingredients}，耗时 ${durationText(recipe.durationMinutes)} → ${outputs}`);
    buttons.push(button(`选择派出 · ${recipe.name}`, `workshop_batch_single_pick:${recipe.id}`, 3, free <= 0));
  }
  buttons.push(button('返回作坊', 'workshop_main'));
  return finalizeBatchPanel({
    content,
    embeds: [{ title: '农场作坊 · 一键酿酒（单一配方）', description: lines.join('\n').slice(0, 4000), color: FARM_SOIL_COLOR }],
    components: packButtons(buttons.slice(0, 25)),
  }, stationKey);
}

function buildBatchCustomPanel(state: any, planRaw: Array<{ recipeId: number; count: number }>, content = '', stationKey: string = 'brew_barrel'): Panel {
  const bb = batchStatusOf(state, stationKey);
  if (!bb.unlocked || !bb.stationUnlocked) return buildMainPayload(state, content || '一键酿酒尚未解锁，请先在作坊面板花500资历永久解锁。');
  const recipes = batchRecipesFromState(state, stationKey);
  const free = Math.max(0, Math.floor(Number(state.workers?.free) || 0));
  const validIds = new Set(recipes.map((r: any) => Number(r.id)));
  const counts = new Map<number, number>();
  for (const item of planRaw || []) if (validIds.has(Number(item.recipeId)) && Number(item.count) > 0) counts.set(Number(item.recipeId), Number(item.count));
  const plan = recipes.map((r: any) => ({ recipeId: Number(r.id), count: counts.get(Number(r.id)) || 0 })).filter((x) => x.count > 0);
  const code = encodeWorkshopBatchPlan(plan);
  const total = plan.reduce((sum, item) => sum + item.count, 0);
  const lines = [
    '**一键酿酒 · 自定义方案**',
    `当前空闲雇工：${free} 名；已安排 ${total} / ${free} 份（可少于空闲人数）`,
    '',
    '用配方旁的 -1 / +1 调整每种配方要派出的任务数；例如空闲5名时可安排葡萄酿酒×3 + 小麦酿酒×2。',
    '每个任务独立按所选配方耗时、随机产物、可领取或取消；整套方案原料不足会整单拒绝，不会只派出部分。',
    '',
  ];
  if (!recipes.length) lines.push('还没有已发现的配方，暂时无法一键酿酒。');
  const needed = new Map<string, { name: string; quantity: number }>();
  for (const recipe of recipes) {
    const count = counts.get(Number(recipe.id)) || 0;
    const ingredients = (recipe.ingredients || []).map((item: any) => {
      const name = item.cropName || cropNameOfKey(item.cropKey);
      const key = String(item.cropKey || name);
      if (count > 0) {
        if (!needed.has(key)) needed.set(key, { name, quantity: 0 });
        needed.get(key)!.quantity += Math.max(0, Number(item.quantity) || 0) * count;
      }
      return `${name}果实×${item.quantity}`;
    }).join(' + ');
    const outputs = (recipe.outputs || []).map((item: any) => `${item.productName || item.productKey} ${item.probabilityPct}%`).join(' / ');
    lines.push(`· ${recipe.name} ×${count}（每份 ${ingredients}，耗时 ${durationText(recipe.durationMinutes)} → ${outputs}）`);
  }
  if (total > 0) lines.push('', `预计消耗：${Array.from(needed.values()).map((x) => `${x.name}果实×${x.quantity}`).join(' + ')}`);
  if (total > free) lines.push(`任务数超过当前空闲雇工 ${free} 名，请减少后再派出。`);
  else if (free <= 0) lines.push('当前没有空闲雇工，等待加工完成或取消后再使用。');
  const controls: any[] = [];
  for (const recipe of recipes) {
    const count = counts.get(Number(recipe.id)) || 0;
    controls.push(button(`-1 ${recipe.name}`, `workshop_batch_dec:${recipe.id}:${code}`, 2, count <= 0));
    controls.push(button(`+1 ${recipe.name}`, `workshop_batch_inc:${recipe.id}:${code}`, 2, free <= 0 || total >= free));
  }
  const components = packButtons(controls).slice(0, 4);
  components.push(row(
    button(`选择派出方式（${total}份）`, `workshop_batch_custom_pick:${code}`, 3, free <= 0 || total <= 0 || total > free),
    button('清空方案', 'workshop_batch_custom:-', 2, total <= 0),
    button('返回作坊', 'workshop_main', 2),
  ));
  return finalizeBatchPanel({
    content,
    embeds: [{ title: '农场作坊 · 一键酿酒（自定义方案）', description: lines.join('\n').slice(0, 4000), color: FARM_SOIL_COLOR }],
    components: components.slice(0, 5),
  }, stationKey);
}

async function inventoryByCropKey(env: Env, guildId: string, userId: string): Promise<Map<string, number>> {
  const [crops, inventory, foods, workshopInv] = await Promise.all([
    listFarmCrops(env.DB, guildId),
    listFarmInventory(env.DB, guildId, userId),
    listFarmFoodInventory(env.DB, guildId, userId),
    env.DB.prepare('SELECT product_key, quantity FROM farm_workshop_inventory WHERE guild_id = ? AND user_id = ?').bind(guildId, userId).all<any>(),
  ]);
  const keyById = new Map<number, string>();
  for (const crop of crops) {
    const key = FARM_CROP_REGISTRY.find((item) => item.name === crop.name)?.key || getFarmOrnamentalStem(crop);
    if (key) keyById.set(Number(crop.id), key);
  }
  const out = new Map<string, number>();
  for (const item of inventory) {
    const key = keyById.get(Number(item.crop_id));
    if (key) out.set(key, (out.get(key) || 0) + Math.max(0, Number(item.quantity) || 0));
  }
  for (const food of foods) {
    if (food.itemId === FARM_RICE_BALL_FOOD_ITEM_ID) out.set('rice_ball', (out.get('rice_ball') || 0) + food.quantity);
    else { const key = makeFarmFoodInputKey(food.itemId); out.set(key, (out.get(key) || 0) + food.quantity); }
  }
  for (const row of workshopInv.results ?? []) {
    const key = String(row.product_key || '');
    if (FARM_WORKSHOP_MATERIAL_PRODUCT_KEYS.includes(key)) out.set(key, (out.get(key) || 0) + Math.max(0, Number(row.quantity) || 0));
  }
  return out;
}

function buildMainPayload(state: any, content = ''): Panel {
  const lines: string[] = ['**农场作坊**', `资历：${Number(state.seniority) || 0}`];
  const workers = state.workers || {};
  lines.push(`雇工：${Number(workers.count) || 0}/${Number(workers.max) || 0}（空闲 ${Number(workers.free) || 0}，忙碌 ${Number(workers.busy) || 0}）`);
  const actionButtons: any[] = [];
  for (const station of state.stations || []) {
    if (!station.unlocked) {
      const cost = Number(station.unlockCostSeniority) || 0;
      lines.push(`· ${station.name}：未解锁（需要 ${cost} 资历）`);
      const afford = (Number(state.seniority) || 0) >= cost;
      actionButtons.push(button(`解锁${station.name}（${cost}资历）`, `workshop_unlock:${station.stationKey}`, 3, !afford));
      continue;
    }
    lines.push(`· ${station.name}：已解锁`);
    actionButtons.push(button(`开始加工·${station.name}`, `workshop_start:${station.stationKey}`, 3));
    const recipes = station.discoveredRecipes || [];
    if (!recipes.length) lines.push('  已发现配方：暂无（首次成功后永久揭示）');
    for (const recipe of recipes) {
      const ingredients = (recipe.ingredients || []).map((item: any) => `${item.cropName || cropNameOfKey(item.cropKey)}果实×${item.quantity}`).join(' + ');
      const outputs = (recipe.outputs || []).map((item: any) => `${item.productName || item.productKey} ${item.probabilityPct}%`).join(' / ');
      lines.push(`  已发现配方「${recipe.name}」：${ingredients}，耗时 ${durationText(recipe.durationMinutes)} → ${outputs}`);
    }
  }
  const batch = state.batchBrew || {};
  if (batch.featureKey) {
    const cost = Number(batch.unlockCostSeniority) || 500;
    if (batch.unlocked && batch.stationUnlocked) {
      lines.push(`一键酿酒：已永久解锁（可选择单一已发现配方自动派满空闲雇工，或自定义葡萄酒/啤酒等混合方案，任务数最多为当前空闲人数）`);
      actionButtons.push(button('一键酿酒·单一配方', 'workshop_batch_single', 3));
      actionButtons.push(button('一键酿酒·自定义方案', 'workshop_batch_custom:-', 2));
    } else {
      lines.push(`一键酿酒：未解锁（需要 ${cost} 资历永久解锁；需先解锁酿酒桶）`);
      actionButtons.push(button(`解锁一键酿酒（${cost}资历）`, 'workshop_batch_unlock_ask', 3, !batch.canUnlock));
    }
    const cont = state.continuous || {};
    if (cont.active && String(cont.stationKey || 'brew_barrel') !== 'big_pot') {
      lines.push(`持续酿酒进行中：${continuousChainsSummary(state)}。每个任务原耗时×3，离线自动续做；停止后当前任务做完不再续。`);
      actionButtons.push(button('停止持续酿酒', 'workshop_batch_continuous_stop_ask', 4));
    }
  }
  const cookBatch = state.batchCook || {};
  if (cookBatch.featureKey) {
    const cost = Number(cookBatch.unlockCostSeniority) || 500;
    if (cookBatch.unlocked && cookBatch.stationUnlocked) {
      lines.push('一键烹饪：已永久解锁（可选择单一已发现配方自动派满空闲雇工，或自定义大锅食物混合方案，任务数最多为当前空闲人数）');
      actionButtons.push(button('一键烹饪·单一配方', 'workshop_batch_single:cook', 3));
      actionButtons.push(button('一键烹饪·自定义方案', 'workshop_batch_custom:-:cook', 2));
    } else {
      lines.push(`一键烹饪：未解锁（需要 ${cost} 资历永久解锁；需先解锁大锅）`);
      actionButtons.push(button(`解锁一键烹饪（${cost}资历）`, 'workshop_batch_unlock_ask:cook', 3, !cookBatch.canUnlock));
    }
    const ccont = state.continuous || {};
    if (ccont.active && String(ccont.stationKey || '') === 'big_pot') {
      lines.push(`持续烹饪进行中：${continuousChainsSummary(state)}。每个任务原耗时×3，离线自动续做；停止后当前任务做完不再续。`);
      actionButtons.push(button('停止持续烹饪', 'workshop_batch_continuous_stop_ask', 4));
    }
  }
  lines.push(`保底/未命中加工耗时：${durationText(state.unknownFoodDurationMinutes)}`);
  const jobs = state.jobs || [];
  lines.push('', '**加工任务**');
  if (!jobs.length) lines.push('当前没有加工任务。');
  const readyJobs = jobs.filter((job: any) => job.status === 'ready');
  const runningJobs = jobs.filter((job: any) => job.status !== 'ready');
  if (readyJobs.length > 2) {
    const groups = new Map<string, number>();
    let totalQty = 0;
    for (const job of readyJobs) {
      const name = String(job.result?.name || '产物');
      const qty = Math.max(1, Math.trunc(Number(job.result?.quantity) || 1));
      groups.set(name, (groups.get(name) || 0) + qty);
      totalQty += qty;
    }
    lines.push(`· 待领取成品共 ${totalQty} 件（${readyJobs.length} 个任务，已折叠）：${Array.from(groups.entries()).map(([name, qty]) => `${name}×${qty}`).join('、')}`);
    actionButtons.push(button(`一键领取全部（${totalQty}件）`, 'workshop_claim_all', 3));
  } else {
    for (const job of readyJobs) {
      const inputs = (job.inputs || []).map((item: any) => `${item.cropName || cropNameOfKey(item.cropKey)}果实×${item.quantity}`).join(' + ');
      const result = job.result ? `${job.result.name}×${job.result.quantity}` : '产物';
      lines.push(`· 任务#${job.id}：已完成，可领取 ${result}（投入：${inputs}）`);
      actionButtons.push(button(`领取 #${job.id}`, `workshop_claim:${job.id}`, 3));
    }
  }
  for (const job of runningJobs) {
    const inputs = (job.inputs || []).map((item: any) => `${item.cropName || cropNameOfKey(item.cropKey)}果实×${item.quantity}`).join(' + ');
    lines.push(`· 任务#${job.id}：加工中，剩余 ${remainingText(job.remainingSeconds)}（投入：${inputs}）`);
    actionButtons.push(button(`取消 #${job.id}`, `workshop_cancel_ask:${job.id}`, 4));
  }
  const inventory = state.materialInventory || state.inventory || [];
  lines.push('', `**库存材料**：${inventory.length ? inventory.map((item: any) => `${item.name}×${item.quantity}${Array.isArray(item.tags) && item.tags.includes('production_goods') ? '（生产制品）' : ''}`).join('、') : '空'}`);
  lines.push('', `原料栏位每次最多 ${FARM_WORKSHOP_MAX_INPUT_ITEMS} 件作物果实，可混放；隐藏配方需自行尝试，首次成功后永久揭示。`);
  const canHire = Number(workers.count) < Number(workers.max) && !!workers.canHire;
  actionButtons.push(button(Number(workers.count) >= Number(workers.max) ? '雇工已满' : `雇佣雇工（${Number(workers.hireCost) || 0}资历）`, 'workshop_hire', 2, !canHire));
  actionButtons.push(button('刷新作坊', 'workshop_main'));
  return {
    content,
    embeds: [{ title: '农场作坊', description: lines.join('\n').slice(0, 4000), color: FARM_SOIL_COLOR }],
    components: packButtons(actionButtons.slice(0, 25)),
  };
}

async function mainPanel(env: Env, guildId: string, userId: string, content = ''): Promise<Panel> {
  const state = await getFarmWorkshopState(env.DB, guildId, userId);
  return buildMainPayload(state, content);
}

async function inputPanel(env: Env, guildId: string, userId: string, stationKey: string, draft: DraftInput[], content = ''): Promise<Panel> {
  const state = await getFarmWorkshopState(env.DB, guildId, userId);
  const station = (state.stations || []).find((item: any) => item.stationKey === stationKey);
  if (!station) return await mainPanel(env, guildId, userId, '未知的工作站，请重新选择。');
  if (!station.unlocked) return buildMainPayload(state, `工作站尚未解锁：${station.name}`);
  const inventory = await inventoryByCropKey(env, guildId, userId);
  const reserved = new Map(draft.map((item) => [item.cropKey, item.quantity]));
  const total = draftTotal(draft);
  const room = FARM_WORKSHOP_MAX_INPUT_ITEMS - total;
  const validOptions = room <= 0 ? [] : WORKSHOP_INPUT_CROPS.map((crop) => {
    const available = Math.max(0, (inventory.get(crop.key) || 0) - (reserved.get(crop.key) || 0));
    return { crop, available };
  }).filter((item) => item.available > 0).map(({ crop, available }) => ({
    label: FARM_WORKSHOP_MATERIAL_PRODUCT_KEYS.includes(crop.key) ? `库存材料：${crop.name}（可用${available}）` : `${crop.name}果实（可用${available}）`,
    value: crop.key,
    description: reserved.has(crop.key) ? `原料栏已选 ${reserved.get(crop.key)} 个` : `农场仓库持有 ${available} 个`,
  })).concat((state.foodInventory || []).map((food: any) => {
    const key = makeFarmFoodInputKey(Number(food.itemId));
    const available = Math.max(0, Number(food.quantity) - (reserved.get(key) || 0));
    return { label: `食材：${food.name}（可用${available}）`, value: key, description: reserved.has(key) ? `原料栏已选 ${reserved.get(key)} 个` : `食材背包持有 ${available} 个` };
  }).filter((item: any) => !item.label.endsWith('（可用0）')));
  const code = encodeWorkshopDraft(draft);
  const lines = [
    `工作站：${station.name}`,
    `当前原料：${draftText(draft)}（${total}/${FARM_WORKSHOP_MAX_INPUT_ITEMS}）`,
    '',
    '先用菜单选作物，再点按钮选数量；可以混放多种作物，合计最多10件。',
    '只有单一种类且符合隐藏配方时才能命中；乱混或不符合配方会得到保底食物。',
    '隐藏配方与概率首次成功后永久揭示；取消加工不退原料。',
  ];
  const components: any[] = [];
  if (validOptions.length) {
    components.push(row({
      type: 3,
      custom_id: `workshop_pick:${stationKey}:${code}`,
      placeholder: '选择要加入原料栏的作物果实',
      min_values: 1,
      max_values: 1,
      options: validOptions.slice(0, 25),
    }));
  } else {
    lines.push('', '农场仓库当前没有可投入的作物果实，先去收获作物后再来加工。');
  }
  const buttons: any[] = [];
  if (total > 0) buttons.push(button('开始加工', `workshop_go:${stationKey}:${code}`, 3));
  if (total > 0) buttons.push(button('清空原料', `workshop_input:${stationKey}`, 2));
  buttons.push(button('返回作坊', 'workshop_main'));
  components.push(row(...buttons));
  return {
    content,
    embeds: [{ title: `农场作坊 · 选择原料（${station.name}）`, description: lines.join('\n').slice(0, 4000), color: FARM_SOIL_COLOR }],
    components: components.slice(0, 5),
  };
}

async function quantityPanel(env: Env, guildId: string, userId: string, stationKey: string, cropKey: string, draft: DraftInput[], content = ''): Promise<Panel> {
  const inventory = await inventoryByCropKey(env, guildId, userId);
  const reserved = draft.find((item) => item.cropKey === cropKey)?.quantity || 0;
  const room = FARM_WORKSHOP_MAX_INPUT_ITEMS - draftTotal(draft);
  const available = Math.max(0, (inventory.get(cropKey) || 0) - reserved);
  const maxQuantity = Math.min(room, available);
  if ((!CROP_TO_CODE[cropKey] && !isFarmFoodInputKey(cropKey)) || maxQuantity <= 0) {
    return await inputPanel(env, guildId, userId, stationKey, draft, '该作物果实库存不足或原料栏已满，请重新选择。');
  }
  const code = encodeWorkshopDraft(draft);
  const buttons: any[] = [];
  for (let qty = 1; qty <= maxQuantity; qty++) {
    buttons.push(button(`×${qty}`, `workshop_qty:${stationKey}:${cropKey}:${qty}:${code}`, 2));
  }
  buttons.push(button('返回选择', `workshop_input:${stationKey}:${code}`, 2));
  const ingredientLabel = isFarmFoodInputKey(cropKey) ? '食材' : `${cropNameOfKey(cropKey)}果实`;
  const lines = [
    `工作站：${stationKey === 'brew_barrel' ? '酿酒桶' : stationKey}`,
    `当前原料：${draftText(draft)}（${draftTotal(draft)}/${FARM_WORKSHOP_MAX_INPUT_ITEMS}）`,
    `选择加入的原料：${ingredientLabel}`,
    `库存：${inventory.get(cropKey) || 0}，原料栏已选：${reserved}，本次最多可选：${maxQuantity}`,
    '',
    '点击下方数量按钮后加入原料栏；之后还可以继续选择其他作物，或点「开始加工」。',
  ];
  return {
    content,
    embeds: [{ title: '农场作坊 · 选择数量', description: lines.join('\n').slice(0, 4000), color: FARM_SOIL_COLOR }],
    components: packButtons(buttons),
  };
}

async function cancelConfirmPanel(env: Env, guildId: string, userId: string, jobId: number, content = ''): Promise<Panel> {
  const state = await getFarmWorkshopState(env.DB, guildId, userId);
  const job = (state.jobs || []).find((item: any) => Number(item.id) === jobId);
  if (!job) return buildMainPayload(state, content || '加工任务不存在，可能已领取或取消。');
  if (job.status !== 'running') return buildMainPayload(state, content || '加工已完成，不能取消，请领取产物。');
  const inputs = (job.inputs || []).map((item: any) => `${item.cropName || cropNameOfKey(item.cropKey)}果实×${item.quantity}`).join(' + ');
  return {
    content,
    embeds: [{
      title: `确认取消加工 #${job.id}？`,
      description: `已投入原料：${inputs}\n取消后本次投入的原料不会退还，但雇工会立即恢复空闲。\n确认要取消吗？`,
      color: FARM_SOIL_COLOR,
    }],
    components: [row(
      button('确认取消（不退原料）', `workshop_cancel:${job.id}`, 4),
      button('返回作坊', 'workshop_main', 2),
    )],
  };
}

export async function handleFarmWorkshopSlash(env: Env, interaction: any, ctx: ExecutionContext): Promise<Response> {
  const gid = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id;
  if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
  return deferEphemeralTask(env, interaction, ctx, 'farm/workshop-open', async () => await mainPanel(env, gid, userId), '作坊加载失败，请稍后重试');
}

export async function handleFarmWorkshopComponent(env: Env, interaction: any, ctx: ExecutionContext): Promise<Response> {
  const gid = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id;
  if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
  const rawCustomId = String(interaction.data?.custom_id || '');
  const isBatchCookId = rawCustomId.endsWith(':cook');
  const batchStationKey = isBatchCookId ? 'big_pot' : 'brew_barrel';
  const customId = isBatchCookId ? rawCustomId.slice(0, -5) : rawCustomId;
  const selected = String(interaction.data?.values?.[0] || '');
  return deferComponentTask(env, interaction, ctx, 'farm/workshop-component', async () => {
    if (customId === 'workshop_main') return await mainPanel(env, gid, userId);
    if (customId === 'workshop_batch_unlock_ask') {
      const state = await getFarmWorkshopState(env.DB, gid, userId);
      return buildBatchUnlockConfirmPanel(state, batchStationKey);
    }
    if (customId === 'workshop_batch_unlock') {
      const result = await unlockFarmWorkshopBatchBrew(env.DB, gid, userId, batchStationKey);
      return await mainPanel(env, gid, userId, result.message);
    }
    if (customId === 'workshop_batch_single') {
      const state = await getFarmWorkshopState(env.DB, gid, userId);
      return buildBatchSinglePanel(state, '', batchStationKey);
    }
    if (customId === 'workshop_batch_continuous_stop_ask') {
      const state = await getFarmWorkshopState(env.DB, gid, userId);
      return finalizeBatchPanel(buildBatchContinuousStopConfirmPanel(state), batchStationKey);
    }
    if (customId === 'workshop_batch_continuous_stop') {
      const result = await stopFarmWorkshopContinuousBrewing(env.DB, gid, userId);
      return await mainPanel(env, gid, userId, result.message);
    }
    let match = /^workshop_batch_single_pick:(\d+)$/.exec(customId);
    if (match) {
      const state = await getFarmWorkshopState(env.DB, gid, userId);
      return buildBatchModePanel(state, { mode: 'single', recipeId: Number(match[1]) }, '', batchStationKey);
    }
    match = /^workshop_batch_single_go:(\d+)$/.exec(customId);
    if (match) {
      const result = await startFarmWorkshopBatchBrew(env.DB, gid, userId, { mode: 'single', recipeId: Number(match[1]), stationKey: batchStationKey });
      if (!result.ok) return buildBatchSinglePanel(await getFarmWorkshopState(env.DB, gid, userId), result.message, batchStationKey);
      return await mainPanel(env, gid, userId, result.message);
    }
    match = /^workshop_batch_continuous_single:(\d+)$/.exec(customId);
    if (match) {
      const selection = { mode: 'single' as const, recipeId: Number(match[1]), continuous: true, stationKey: batchStationKey };
      const result = await startFarmWorkshopBatchBrew(env.DB, gid, userId, selection);
      const stateAfter = await getFarmWorkshopState(env.DB, gid, userId);
      if (!result.ok) return buildBatchModePanel(stateAfter, selection, result.message, batchStationKey);
      return await mainPanel(env, gid, userId, result.message);
    }
    match = /^workshop_batch_(inc|dec):(\d+):([^:]+)$/.exec(customId);
    if (match) {
      const state = await getFarmWorkshopState(env.DB, gid, userId);
      const plan = decodeWorkshopBatchPlan(match[3]);
      const id = Number(match[2]);
      const discovered = batchRecipesFromState(state, batchStationKey);
      if (!discovered.some((r: any) => Number(r.id) === id)) return buildBatchCustomPanel(state, plan, '该配方尚未发现，不能加入一键酿酒方案。', batchStationKey);
      const free = Math.max(0, Math.floor(Number(state.workers?.free) || 0));
      const total = plan.reduce((sum, item) => sum + item.count, 0);
      const existing = plan.find((item) => item.recipeId === id);
      if (match[1] === 'inc') {
        if (free <= 0 || total >= free) return buildBatchCustomPanel(state, plan, `自定义方案任务总数不能超过当前空闲雇工 ${free} 名。`, batchStationKey);
        if (existing) existing.count++;
        else plan.push({ recipeId: id, count: 1 });
      } else {
        if (!existing || existing.count <= 0) return buildBatchCustomPanel(state, plan, '该配方当前安排已经是0份。', batchStationKey);
        existing.count--;
      }
      return buildBatchCustomPanel(state, plan, '', batchStationKey);
    }
    match = /^workshop_batch_custom(?::([^:]+))?$/.exec(customId);
    if (match) {
      const state = await getFarmWorkshopState(env.DB, gid, userId);
      return buildBatchCustomPanel(state, decodeWorkshopBatchPlan(match[1] || '-'), '', batchStationKey);
    }
    match = /^workshop_batch_custom_pick:([^:]+)$/.exec(customId);
    if (match) {
      const state = await getFarmWorkshopState(env.DB, gid, userId);
      return buildBatchModePanel(state, { mode: 'custom', items: decodeWorkshopBatchPlan(match[1]) }, '', batchStationKey);
    }
    match = /^workshop_batch_custom_go:([^:]+)$/.exec(customId);
    if (match) {
      const plan = decodeWorkshopBatchPlan(match[1]);
      const result = await startFarmWorkshopBatchBrew(env.DB, gid, userId, { mode: 'custom', items: plan, stationKey: batchStationKey });
      if (!result.ok) return buildBatchCustomPanel(await getFarmWorkshopState(env.DB, gid, userId), plan, result.message, batchStationKey);
      return await mainPanel(env, gid, userId, result.message);
    }
    match = /^workshop_batch_continuous_custom:([^:]+)$/.exec(customId);
    if (match) {
      const plan = decodeWorkshopBatchPlan(match[1]);
      const selection = { mode: 'custom' as const, items: plan, continuous: true, stationKey: batchStationKey };
      const result = await startFarmWorkshopBatchBrew(env.DB, gid, userId, selection);
      const stateAfter = await getFarmWorkshopState(env.DB, gid, userId);
      if (!result.ok) return buildBatchModePanel(stateAfter, selection, result.message, batchStationKey);
      return await mainPanel(env, gid, userId, result.message);
    }
    if (customId === 'workshop_hire') {
      const result = await hireFarmWorkshopWorker(env.DB, gid, userId);
      return await mainPanel(env, gid, userId, result.message);
    }
    if (customId === 'workshop_claim_all') {
      const result = await claimAllReadyFarmWorkshopJobs(env.DB, gid, userId);
      return await mainPanel(env, gid, userId, result.message);
    }
    match = /^workshop_unlock:([a-z_]+)$/.exec(customId);
    if (match) {
      const result = await unlockFarmWorkshopStation(env.DB, gid, userId, match[1]);
      return await mainPanel(env, gid, userId, result.message);
    }
    match = /^workshop_start:([a-z_]+)$/.exec(customId);
    if (match) return await inputPanel(env, gid, userId, match[1], []);
    match = /^workshop_pick:([a-z_]+):([^:]+)$/.exec(customId);
    if (match) return await quantityPanel(env, gid, userId, match[1], selected, decodeWorkshopDraft(match[2]));
    match = /^workshop_qty:([a-z_]+):([a-z]+):(\d+):([^:]+)$/.exec(customId);
    if (match) {
      const draft = decodeWorkshopDraft(match[4]);
      const next = addDraft(draft, match[2], Number(match[3]));
      if (!next) return await inputPanel(env, gid, userId, match[1], draft, '原料合计不能超过10件或该数量无效，请重新选择。');
      return await inputPanel(env, gid, userId, match[1], next);
    }
    match = /^workshop_input:([a-z_]+)(?::([^:]+))?$/.exec(customId);
    if (match) return await inputPanel(env, gid, userId, match[1], decodeWorkshopDraft(match[2] || '-'));
    match = /^workshop_go:([a-z_]+):([^:]+)$/.exec(customId);
    if (match) {
      const draft = decodeWorkshopDraft(match[2]);
      if (!draft.length) return await inputPanel(env, gid, userId, match[1], draft, '请先放入至少1件作物果实。');
      const result = await startFarmWorkshopJob(env.DB, gid, userId, match[1], draft);
      if (!result.ok) return await inputPanel(env, gid, userId, match[1], draft, result.message);
      return await mainPanel(env, gid, userId, result.message);
    }
    match = /^workshop_cancel_ask:(\d+)$/.exec(customId);
    if (match) return await cancelConfirmPanel(env, gid, userId, Number(match[1]), '');
    match = /^workshop_cancel:(\d+)$/.exec(customId);
    if (match) {
      const result = await cancelFarmWorkshopJob(env.DB, gid, userId, Number(match[1]));
      return await mainPanel(env, gid, userId, result.message);
    }
    match = /^workshop_claim:(\d+)$/.exec(customId);
    if (match) {
      const result = await claimFarmWorkshopJob(env.DB, gid, userId, Number(match[1]));
      return await mainPanel(env, gid, userId, result.message);
    }
    return await mainPanel(env, gid, userId, '未知操作，已返回作坊面板。');
  }, '作坊操作失败，请稍后重试');
}
