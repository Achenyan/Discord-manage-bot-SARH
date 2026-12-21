import { farmRead } from './request-context';
import { FARM_CROP_REGISTRY } from './crop-registry';
import { FARM_TECH_TREE_EXTRA_TREES, type FarmTechTreeNode, type FarmTechTreeCropView, normalizeFarmTechTreeNodes } from './tech-model';

function parseStoredNodes(raw: unknown): FarmTechTreeNode[] {
  if (raw === undefined) return [];
  const nodes = JSON.parse(String(raw));
  if (!Array.isArray(nodes) || nodes.some(n => !n || typeof n.id !== 'string' ||
    !Array.isArray(n.costs) || !Array.isArray(n.effects) || !Array.isArray(n.prereqIds))) throw new Error('科技树配置异常，请检查后重试');
  return nodes;
}

/** 全服共享的十棵树（土地改造置顶，其后七棵作物、肥料、小偷）；底图若按玩家土地变化由页面按当前查看者选择。 */
export async function getFarmTechTreeViews(db: D1Database, guildId: string): Promise<FarmTechTreeCropView[]> {
  return farmRead(db, 'trees:' + guildId, () => readTrees(db, guildId));
}

async function readTrees(db: D1Database, guildId: string) {
  const res = await db.prepare('SELECT crop_key, nodes_json, revision, updated_at FROM farm_tech_tree_layouts WHERE guild_id = ?').bind(guildId).all<{ crop_key?: string; nodes_json?: string; revision?: number; updated_at?: string }>();
  const rows = res.results ?? [];
  const byCrop = new Map(rows.map((r) => [String(r.crop_key || ''), r]));
  const ordered: Array<{ key: string; name: string; row: number; backgroundImage?: string }> = [
    ...FARM_TECH_TREE_EXTRA_TREES.map((extra) => ({ key: extra.key, name: extra.name, row: extra.row, backgroundImage: extra.backgroundImage })),
    ...FARM_CROP_REGISTRY.map((crop) => ({ key: crop.key, name: crop.name, row: crop.row })),
  ].sort((a, b) => a.row - b.row);
  return ordered.map((tree): FarmTechTreeCropView => {
    const row = byCrop.get(tree.key);
    return {
      cropKey: tree.key,
      cropName: tree.name,
      row: tree.row,
      nodes: parseStoredNodes(row?.nodes_json),
      revision: Number(row?.revision) || 0,
      updatedAt: String(row?.updated_at || ''),
      ...(tree.backgroundImage ? { backgroundImage: tree.backgroundImage } : {}),
    };
  });
}


export type FarmTechTreeSaveResult =
  | { ok: true; cropKey: string; nodes: FarmTechTreeNode[]; revision: number; updatedAt: string }
  | { ok: false; error: string; stale?: boolean };

/** 保存一整棵作物科技树（全量节点列表）；空数组即清空该树。保存即对全服生效。 */
export async function saveFarmTechTreeCrop(
  db: D1Database,
  guildId: string,
  cropKey: string,
  rawNodes: unknown,
  updatedBy: string,
  revision: unknown,
): Promise<FarmTechTreeSaveResult> {
  const normalized = normalizeFarmTechTreeNodes(cropKey, rawNodes);
  if (!normalized.ok) return normalized;
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) return { ok: false, error: '请刷新科技树后再保存' };
  const row = await db
    .prepare(`INSERT INTO farm_tech_tree_layouts (guild_id, crop_key, nodes_json, revision, updated_by, updated_at)
    SELECT ?, ?, ?, 1, ?, datetime('now')
    WHERE ? = 0 OR EXISTS (SELECT 1 FROM farm_tech_tree_layouts WHERE guild_id=? AND crop_key=? AND revision=?)
      ON CONFLICT(guild_id, crop_key) DO UPDATE SET
        nodes_json = excluded.nodes_json,
        revision = farm_tech_tree_layouts.revision + 1,
        updated_by = excluded.updated_by,
      updated_at = datetime('now')
    WHERE farm_tech_tree_layouts.revision = ?
    RETURNING revision, updated_at`)
    .bind(guildId, cropKey, JSON.stringify(normalized.nodes), String(updatedBy || ''), revision, guildId, cropKey, revision, revision)
    .first<{ revision: number; updated_at: string }>();
  if (!row) return { ok: false, stale: true, error: '该树已更新，请刷新后重新编辑' };
  return { ok: true, cropKey, nodes: normalized.nodes, revision: Number(row?.revision) || 0, updatedAt: String(row?.updated_at || '') };
}
