/** FS农场 Discord · 农场作坊全按钮面板：解锁、雇工、选作物/数量、加工、领取、取消。 */
import { Env } from '../../types';
import { deferComponentTask, deferEphemeralTask, ephemeral, jsonResp } from '../../interaction-kit';
import { FARM_CROP_REGISTRY } from '../crop-registry';
import { listFarmCrops } from '../crops';
import { FARM_SOIL_COLOR } from '../foundation';
import { listFarmInventory } from '../plot-repository';
import {
  FARM_WORKSHOP_MAX_INPUT_ITEMS, cancelFarmWorkshopJob, claimFarmWorkshopJob, cropNameOfKey,
  getFarmWorkshopState, hireFarmWorkshopWorker, startFarmWorkshopJob, unlockFarmWorkshopStation,
} from '../workshop';

type Panel = { content?: string; embeds: any[]; components: any[] };
type DraftInput = { cropKey: string; quantity: number };
const CROP_TO_CODE: Record<string, string> = { wheat: 'w', watermelon: 'm', tomato: 't', cabbage: 'c', grape: 'g', lemon: 'l' };
const CODE_TO_CROP: Record<string, string> = { w: 'wheat', m: 'watermelon', t: 'tomato', c: 'cabbage', g: 'grape', l: 'lemon' };

export function encodeWorkshopDraft(inputs: DraftInput[]): string {
  const totals = new Map<string, number>();
  for (const input of inputs) {
    const key = String(input?.cropKey || '');
    const qty = Math.max(0, Math.trunc(Number(input?.quantity) || 0));
    if (!CROP_TO_CODE[key] || qty <= 0) continue;
    totals.set(key, (totals.get(key) || 0) + qty);
  }
  const out = FARM_CROP_REGISTRY.filter((crop) => totals.has(crop.key)).map((crop) => `${CROP_TO_CODE[crop.key]}${totals.get(crop.key)}`).join('');
  return out || '-';
}

export function decodeWorkshopDraft(code: string): DraftInput[] {
  const raw = String(code || '').trim();
  if (!raw || raw === '-') return [];
  const totals = new Map<string, number>();
  let index = 0;
  let total = 0;
  while (index < raw.length) {
    const key = CODE_TO_CROP[raw[index]];
    if (!key) return [];
    index++;
    let digits = '';
    while (index < raw.length && raw[index] >= '0' && raw[index] <= '9' && digits.length < 2) digits += raw[index++];
    if (!digits) return [];
    const qty = Number(digits);
    if (!Number.isInteger(qty) || qty <= 0 || qty > FARM_WORKSHOP_MAX_INPUT_ITEMS) return [];
    total += qty;
    if (total > FARM_WORKSHOP_MAX_INPUT_ITEMS) return [];
    totals.set(key, (totals.get(key) || 0) + qty);
  }
  return Array.from(totals.entries()).map(([cropKey, quantity]) => ({ cropKey, quantity }));
}

function draftTotal(inputs: DraftInput[]): number { return inputs.reduce((sum, item) => sum + item.quantity, 0); }
function addDraft(inputs: DraftInput[], cropKey: string, quantity: number): DraftInput[] | null {
  if (!CROP_TO_CODE[cropKey] || !Number.isInteger(quantity) || quantity <= 0) return null;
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
  return inputs.length ? inputs.map((item) => `${cropNameOfKey(item.cropKey)}×${item.quantity}`).join(' + ') : '尚未选择原料';
}
function durationText(minutes: number): string {
  const ms = Number(minutes) * 60_000;
  return ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} 秒` : `${Math.round(Number(minutes) * 100) / 100} 分钟`;
}
function remainingText(seconds: number): string {
  const s = Math.max(0, Math.ceil(Number(seconds) || 0));
  return s >= 60 ? `${Math.floor(s / 60)}分${s % 60}秒` : `${s}秒`;
}

async function inventoryByCropKey(env: Env, guildId: string, userId: string): Promise<Map<string, number>> {
  const [crops, inventory] = await Promise.all([
    listFarmCrops(env.DB, guildId),
    listFarmInventory(env.DB, guildId, userId),
  ]);
  const keyById = new Map<number, string>();
  for (const crop of crops) {
    const key = FARM_CROP_REGISTRY.find((item) => item.name === crop.name)?.key;
    if (key) keyById.set(Number(crop.id), key);
  }
  const out = new Map<string, number>();
  for (const item of inventory) {
    const key = keyById.get(Number(item.crop_id));
    if (key) out.set(key, (out.get(key) || 0) + Math.max(0, Number(item.quantity) || 0));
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
  lines.push(`保底/未命中加工耗时：${durationText(state.unknownFoodDurationMinutes)}`);
  const jobs = state.jobs || [];
  lines.push('', '**加工任务**');
  if (!jobs.length) lines.push('当前没有加工任务。');
  for (const job of jobs) {
    const inputs = (job.inputs || []).map((item: any) => `${item.cropName || cropNameOfKey(item.cropKey)}果实×${item.quantity}`).join(' + ');
    if (job.status === 'ready') {
      const result = job.result ? `${job.result.name}×${job.result.quantity}` : '产物';
      lines.push(`· 任务#${job.id}：已完成，可领取 ${result}（投入：${inputs}）`);
      actionButtons.push(button(`领取 #${job.id}`, `workshop_claim:${job.id}`, 3));
    } else {
      lines.push(`· 任务#${job.id}：加工中，剩余 ${remainingText(job.remainingSeconds)}（投入：${inputs}）`);
      actionButtons.push(button(`取消 #${job.id}`, `workshop_cancel_ask:${job.id}`, 4));
    }
  }
  const inventory = state.inventory || [];
  lines.push('', `**作坊库存**：${inventory.length ? inventory.map((item: any) => `${item.name}×${item.quantity}${Array.isArray(item.tags) && item.tags.includes('production_goods') ? '（生产制品）' : ''}`).join('、') : '空'}`);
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
  const validOptions = room <= 0 ? [] : FARM_CROP_REGISTRY.map((crop) => {
    const available = Math.max(0, (inventory.get(crop.key) || 0) - (reserved.get(crop.key) || 0));
    return { crop, available };
  }).filter((item) => item.available > 0).map(({ crop, available }) => ({
    label: `${crop.name}果实（可用${available}）`,
    value: crop.key,
    description: reserved.has(crop.key) ? `原料栏已选 ${reserved.get(crop.key)} 个` : `农场仓库持有 ${available} 个`,
  }));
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
  if (!CROP_TO_CODE[cropKey] || maxQuantity <= 0) {
    return await inputPanel(env, guildId, userId, stationKey, draft, '该作物果实库存不足或原料栏已满，请重新选择。');
  }
  const code = encodeWorkshopDraft(draft);
  const buttons: any[] = [];
  for (let qty = 1; qty <= maxQuantity; qty++) {
    buttons.push(button(`×${qty}`, `workshop_qty:${stationKey}:${cropKey}:${qty}:${code}`, 2));
  }
  buttons.push(button('返回选择', `workshop_input:${stationKey}:${code}`, 2));
  const lines = [
    `工作站：${stationKey === 'brew_barrel' ? '酿酒桶' : stationKey}`,
    `当前原料：${draftText(draft)}（${draftTotal(draft)}/${FARM_WORKSHOP_MAX_INPUT_ITEMS}）`,
    `选择加入的作物：${cropNameOfKey(cropKey)}果实`,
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
  const customId = String(interaction.data?.custom_id || '');
  const selected = String(interaction.data?.values?.[0] || '');
  return deferComponentTask(env, interaction, ctx, 'farm/workshop-component', async () => {
    if (customId === 'workshop_main') return await mainPanel(env, gid, userId);
    if (customId === 'workshop_hire') {
      const result = await hireFarmWorkshopWorker(env.DB, gid, userId);
      return await mainPanel(env, gid, userId, result.message);
    }
    let match = /^workshop_unlock:([a-z_]+)$/.exec(customId);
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
