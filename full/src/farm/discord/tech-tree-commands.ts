/** FS农场 Discord · 科技树查看、节点详情与二次确认解锁。 */
import { Env } from '../../types';
import { deferComponentTask, deferEphemeralTask, ephemeral, jsonResp } from '../../interaction-kit';
import { FARM_CROP_REGISTRY } from '../crop-registry';
import { listFarmCrops } from '../crops';
import { getFarmOrnamentalCropNameByStem, getFarmOrnamentalFruitNameByStem, getFarmOrnamentalStem } from '../ornamental';
import { FARM_SOIL_COLOR } from '../foundation';
import { listFarmInventory } from '../plot-repository';
import { buildFarmTechTreePayload, unlockFarmTechTreeNode, type FarmTechTreeCropView, type FarmTechTreeNode } from '../tech-tree';

type Panel = { content?: string; embeds: any[]; components: any[] };
type NodeState = 'unlocked' | 'locked' | 'insufficient' | 'available';

function row(...components: any[]): any { return { type: 1, components }; }
function button(label: string, customId: string, style = 2, disabled = false): any {
  return { type: 2, style, label: label.slice(0, 80), custom_id: customId, ...(disabled ? { disabled: true } : {}) };
}
function truncate(text: string, max: number): string { return text.length <= max ? text : text.slice(0, Math.max(1, max - 1)) + '…'; }
function effectText(effect: { name: string; value: number; unit: string }): string {
  const value = Number(effect.value) || 0;
  const sign = effect.name.includes('价格') ? '×' : value >= 0 ? '+' : '';
  return `${effect.name}${sign}${value}${effect.unit || ''}`;
}
function cropName(key: string): string { return FARM_CROP_REGISTRY.find((c) => c.key === key)?.name || key; }
function costName(key: string): string {
  const reg = FARM_CROP_REGISTRY.find((c) => c.key === key);
  if (reg) return `${reg.name}果实`;
  const fruit = getFarmOrnamentalFruitNameByStem(key);
  if (fruit) return fruit;
  const name = getFarmOrnamentalCropNameByStem(key);
  return name ? `${name}果实` : key;
}

async function inventoryByCropKey(env: Env, guildId: string, userId: string): Promise<Map<string, number>> {
  const [crops, inventory] = await Promise.all([
    listFarmCrops(env.DB, guildId),
    listFarmInventory(env.DB, guildId, userId),
  ]);
  const keyById = new Map<number, string>();
  for (const crop of crops) {
    const key = FARM_CROP_REGISTRY.find((c) => c.name === crop.name)?.key || getFarmOrnamentalStem(crop);
    if (key) keyById.set(Number(crop.id), key);
  }
  const out = new Map<string, number>();
  for (const item of inventory) {
    const key = keyById.get(Number(item.crop_id));
    if (key) out.set(key, (out.get(key) || 0) + Math.max(0, Number(item.quantity) || 0));
  }
  return out;
}

function nodeState(node: FarmTechTreeNode, view: FarmTechTreeCropView, unlocked: Set<string>, inventory: Map<string, number>): NodeState {
  if (unlocked.has(node.id)) return 'unlocked';
  if ((node.prereqIds || []).some((id) => !unlocked.has(id))) return 'locked';
  if ((node.costs || []).some((cost) => (inventory.get(cost.cropKey) || 0) < Number(cost.quantity || 0))) return 'insufficient';
  return 'available';
}
function stateLabel(state: NodeState): string {
  return state === 'unlocked' ? '已解锁' : state === 'locked' ? '前置未解锁' : state === 'insufficient' ? '可解锁 · 果实不足' : '可解锁 · 果实足够';
}
function costText(node: FarmTechTreeNode, inventory: Map<string, number>): string {
  const costs = node.costs || [];
  if (!costs.length) return '无消耗';
  return costs.map((cost) => `${costName(cost.cropKey)} ${inventory.get(cost.cropKey) || 0}/${Number(cost.quantity) || 0}`).join('、');
}
function treeSelect(trees: FarmTechTreeCropView[], selected = ''): any {
  return {
    type: 3,
    custom_id: 'techtree_pick',
    placeholder: '选择要查看的科技树',
    min_values: 1,
    max_values: 1,
    options: trees.map((tree) => ({
      label: tree.cropName,
      value: tree.cropKey,
      description: `${tree.nodes.length} 个节点`,
      ...(tree.cropKey === selected ? { default: true } : {}),
    })),
  };
}

async function overviewPanel(env: Env, guildId: string, userId: string, content = ''): Promise<Panel> {
  const payload = await buildFarmTechTreePayload(env.DB, guildId, false, userId);
  const unlocked = new Set(payload.unlockedNodeIds);
  const lines = [
    '点击下方菜单选择科技树查看节点；解锁需要全部前置节点与自己的农场仓库果实。',
    '解锁成功后立即扣除果实并永久生效；失败不扣果实。',
    '',
    ...payload.trees.map((tree) => {
      const count = tree.nodes.filter((node) => unlocked.has(`${tree.cropKey}:${node.id}`)).length;
      return `· ${tree.cropName}科技树：已解锁 ${count}/${tree.nodes.length}`;
    }),
  ];
  return {
    content,
    embeds: [{ title: '科技树 · 概览', description: lines.join('\n').slice(0, 4000), color: FARM_SOIL_COLOR }],
    components: [
      row(treeSelect(payload.trees)),
      row(button('刷新进度', 'techtree_refresh')),
    ],
  };
}

async function treePanel(env: Env, guildId: string, userId: string, cropKey: string, content = ''): Promise<Panel> {
  const payload = await buildFarmTechTreePayload(env.DB, guildId, false, userId);
  const tree = payload.trees.find((item) => item.cropKey === cropKey);
  if (!tree) return overviewPanel(env, guildId, userId, '未知的科技树，请重新选择。');
  const unlocked = new Set(payload.unlockedNodeIds.filter((key) => key.startsWith(tree.cropKey + ':')).map((key) => key.slice(tree.cropKey.length + 1)));
  const inventory = await inventoryByCropKey(env, guildId, userId);
  const lines = [`已解锁 ${unlocked.size}/${tree.nodes.length} · 点击节点查看详情与解锁。`, ''];
  for (const node of tree.nodes.slice(0, 30)) {
    const state = nodeState(node, tree, unlocked, inventory);
    const effects = (node.effects || []).map(effectText).join('；') || '无数值效果';
    lines.push(`[${stateLabel(state)}] ${node.name}`);
    lines.push(`  效果：${effects}`);
    lines.push(`  消耗：${(node.costs || []).map((cost) => `${costName(cost.cropKey)}×${cost.quantity}`).join('、') || '无'}`);
  }
  if (tree.nodes.length > 30) lines.push('', `节点较多，仅显示前30个；其余可在网页版查看。`);
  if (!tree.nodes.length) lines.push('这棵科技树当前还没有节点。');
  const nodeOptions = tree.nodes.slice(0, 25).map((node) => {
    const state = nodeState(node, tree, unlocked, inventory);
    const effects = (node.effects || []).map(effectText).join('；') || '无数值效果';
    return {
      label: truncate(node.name, 100),
      value: node.id,
      description: truncate(`${stateLabel(state)} · ${effects}`, 100),
    };
  });
  const components: any[] = [row(treeSelect(payload.trees, tree.cropKey))];
  if (nodeOptions.length) {
    components.push(row({
      type: 3,
      custom_id: `techtree_node:${tree.cropKey}:${tree.revision}`,
      placeholder: '选择节点查看详情',
      min_values: 1,
      max_values: 1,
      options: nodeOptions,
    }));
  }
  components.push(row(button('返回总览', 'techtree_refresh'), button('刷新进度', `techtree_tree:${tree.cropKey}`)));
  return {
    content,
    embeds: [{ title: `科技树 · ${tree.cropName}`, description: lines.join('\n').slice(0, 4000), color: FARM_SOIL_COLOR }],
    components,
  };
}

async function nodePanel(env: Env, guildId: string, userId: string, cropKey: string, nodeId: string, content = ''): Promise<Panel> {
  const payload = await buildFarmTechTreePayload(env.DB, guildId, false, userId);
  const tree = payload.trees.find((item) => item.cropKey === cropKey);
  const node = tree?.nodes.find((item) => item.id === nodeId);
  if (!tree || !node) return treePanel(env, guildId, userId, cropKey, '节点不存在或科技树已更新，请重新选择。');
  const unlocked = new Set(payload.unlockedNodeIds.filter((key) => key.startsWith(cropKey + ':')).map((key) => key.slice(cropKey.length + 1)));
  const inventory = await inventoryByCropKey(env, guildId, userId);
  const state = nodeState(node, tree, unlocked, inventory);
  const prereqNames = (node.prereqIds || []).map((id) => tree.nodes.find((item) => item.id === id)?.name || id);
  const lines = [
    `所属科技树：${tree.cropName}（当前版本 ${tree.revision}）`,
    `状态：${stateLabel(state)}`,
    `前置节点：${prereqNames.length ? prereqNames.join('、') : '无'}`,
    '',
    `效果：${(node.effects || []).map(effectText).join('；') || '无数值效果'}`,
    `消耗：${costText(node, inventory)}`,
  ];
  if (node.description) lines.push('', `描述：${node.description}`);
  if (node.effectDesc) lines.push(`效果说明：${node.effectDesc}`);
  const actions: any[] = [];
  if (state === 'available') actions.push(button('解锁节点', `techtree_unlock_ask:${cropKey}:${nodeId}:${tree.revision}`, 3));
  else if (state === 'unlocked') actions.push(button('已解锁', 'techtree_noop', 2, true));
  else if (state === 'insufficient') actions.push(button('果实不足', 'techtree_noop', 2, true));
  else actions.push(button('前置未解锁', 'techtree_noop', 2, true));
  actions.push(button('返回科技树', `techtree_tree:${cropKey}`));
  return {
    content,
    embeds: [{ title: node.name, description: lines.join('\n').slice(0, 4000), color: FARM_SOIL_COLOR }],
    components: [row(...actions)],
  };
}

async function unlockConfirmPanel(env: Env, guildId: string, userId: string, cropKey: string, nodeId: string, revision: number): Promise<Panel> {
  const payload = await buildFarmTechTreePayload(env.DB, guildId, false, userId);
  const tree = payload.trees.find((item) => item.cropKey === cropKey);
  const node = tree?.nodes.find((item) => item.id === nodeId);
  if (!tree || !node || tree.revision !== revision) return treePanel(env, guildId, userId, cropKey, '科技树或节点已更新，请刷新后重新确认。');
  const unlocked = new Set(payload.unlockedNodeIds.filter((key) => key.startsWith(cropKey + ':')).map((key) => key.slice(cropKey.length + 1)));
  const inventory = await inventoryByCropKey(env, guildId, userId);
  const state = nodeState(node, tree, unlocked, inventory);
  if (state !== 'available') return nodePanel(env, guildId, userId, cropKey, nodeId, `当前无法解锁：${stateLabel(state)}。`);
  return {
    content: '请确认是否消耗以下果实解锁该节点。',
    embeds: [{
      title: `确认解锁 · ${node.name}`,
      description: [
        `所属科技树：${tree.cropName}`,
        `消耗：${costText(node, inventory)}`,
        `解锁后效果：${(node.effects || []).map(effectText).join('；') || '无数值效果'}`,
        '',
        '成功立即扣除果实并永久生效；取消或失败不扣果实。',
      ].join('\n'),
      color: FARM_SOIL_COLOR,
    }],
    components: [row(
      button('确认解锁', `techtree_unlock_do:${cropKey}:${nodeId}:${revision}`, 3),
      button('取消', `techtree_node_show:${cropKey}:${nodeId}`, 2),
    )],
  };
}

export async function handleFarmTechTreeSlash(env: Env, interaction: any, ctx: ExecutionContext): Promise<Response> {
  const gid = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id;
  if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
  return deferEphemeralTask(env, interaction, ctx, 'farm/techtree-open', async () => {
    const options = Array.isArray(interaction.data?.options) ? interaction.data.options : [];
    const raw = String(options.find((item: any) => item?.name === '科技树')?.value || '').trim();
    if (raw && /^[a-z_]+$/.test(raw)) return await treePanel(env, gid, userId, raw);
    return await overviewPanel(env, gid, userId);
  }, '科技树加载失败，请稍后重试');
}

export async function handleFarmTechTreeComponent(env: Env, interaction: any, ctx: ExecutionContext): Promise<Response> {
  const gid = interaction.guild_id || env.GUILD_ID || '';
  const userId = interaction.member?.user?.id || interaction.user?.id;
  if (!gid || !userId) return jsonResp(ephemeral('无法获取用户或服务器信息'));
  const customId = String(interaction.data?.custom_id || '');
  const selected = String(interaction.data?.values?.[0] || '');
  if (customId === 'techtree_noop') return jsonResp({ type: 6 });
  return deferComponentTask(env, interaction, ctx, 'farm/techtree-component', async () => {
    if (customId === 'techtree_refresh') return await overviewPanel(env, gid, userId);
    if (customId === 'techtree_pick') return await treePanel(env, gid, userId, selected);
    let match = /^techtree_tree:([a-z_]+)$/.exec(customId);
    if (match) return await treePanel(env, gid, userId, match[1]);
    match = /^techtree_node:([a-z_]+):(\d+)$/.exec(customId);
    if (match) return await nodePanel(env, gid, userId, match[1], selected);
    match = /^techtree_node_show:([a-z_]+):(.+)$/.exec(customId);
    if (match) return await nodePanel(env, gid, userId, match[1], match[2]);
    match = /^techtree_unlock_ask:([a-z_]+):(.+):(\d+)$/.exec(customId);
    if (match) return await unlockConfirmPanel(env, gid, userId, match[1], match[2], Number(match[3]));
    match = /^techtree_unlock_do:([a-z_]+):(.+):(\d+)$/.exec(customId);
    if (match) {
      const result = await unlockFarmTechTreeNode(env.DB, gid, userId, match[1], match[2], Number(match[3]));
      if (!result.ok) return await nodePanel(env, gid, userId, match[1], match[2], `解锁失败：${result.error}`);
      const node = await nodePanel(env, gid, userId, match[1], match[2], '解锁成功：已扣除果实，节点永久生效。');
      return node;
    }
    return await overviewPanel(env, gid, userId, '未知操作，已返回科技树概览。');
  }, '科技树操作失败，请稍后重试');
}
