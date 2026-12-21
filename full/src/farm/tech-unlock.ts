import { commitRequired } from '../settlement';
import { FARM_CROP_REGISTRY, getFarmCropRegistryByName } from './crop-registry';
import { getFarmOrnamentalCropNameByStem, getFarmOrnamentalFruitNameByStem, getFarmOrnamentalStem } from './ornamental';
import { FARM_TECH_TREE_TREE_KEYS, type FarmTechTreeEffectTotals } from './tech-model';
import { getFarmTechTreeViews } from './tech-layout';
import { summarizeFarmTechTreeEffects, getFarmTechTreeUnlockedNodeIds } from './tech-effects';

export type FarmTechTreeUnlockResult =
  | { ok: true; cropKey: string; nodeId: string; unlockedNodeIds: string[]; effectTotals: FarmTechTreeEffectTotals }
  | { ok: false; error: string; stale?: boolean };

/**
 * 解锁一个节点：必须已解锁全部前置 + 我的农场仓库里的对应作物果实足够。
 * 同一个 D1 batch 里条件 INSERT 解锁记录 + 条件扣仓库；条件不满足整批不落库。
 */
export async function unlockFarmTechTreeNode(db: D1Database, guildId: string, userId: string, cropKeyRaw: unknown, nodeIdRaw: unknown, revision: unknown): Promise<FarmTechTreeUnlockResult> {
  const cropKey = String(cropKeyRaw || '').trim();
  const nodeId = String(nodeIdRaw || '').trim();
  if (!FARM_TECH_TREE_TREE_KEYS.includes(cropKey)) return { ok: false, error: '未知的作物科技树' };
  if (!nodeId) return { ok: false, error: '缺少节点标识' };

  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) {
    return { ok: false, error: '请刷新科技树后再解锁' };
  }
  const views = await getFarmTechTreeViews(db, guildId);
  const view = views.find((v) => v.cropKey === cropKey);
  if (revision !== view?.revision) return { ok: false, stale: true, error: '科技树已更新，请刷新后核对解锁消耗' };
  const node = view?.nodes.find((n) => n.id === nodeId);
  if (!node) return { ok: false, error: '节点不存在，请刷新后重试' };

  const previous = await getFarmTechTreeUnlockedNodeIds(db, guildId, userId);
  const unlockedForCrop = new Set(previous
    .filter(key => key.startsWith(cropKey + ':')).map(key => key.slice(cropKey.length + 1)));
  if (unlockedForCrop.has(nodeId)) return { ok: false, error: '该节点已经解锁' };

  const missing = (node.prereqIds || []).filter((id) => !unlockedForCrop.has(id));
  if (missing.length) {
    const names = missing.map((id) => view?.nodes.find((n) => n.id === id)?.name || id);
    return { ok: false, error: `前置节点未解锁：${names.join('、')}` };
  }

  const cropRowsRes = await db.prepare('SELECT id, name FROM farm_crops WHERE guild_id = ?').bind(guildId).all<{ id?: number; name?: string }>();
  const cropIdByKey = new Map<string, number>();
  for (const row of cropRowsRes.results ?? []) {
    const key = getFarmCropRegistryByName(row.name)?.key || getFarmOrnamentalStem({ name: row.name });
    if (key && row.id != null) cropIdByKey.set(key, Number(row.id));
  }

  const costPairs: [number, number][] = [];
  for (const cost of node.costs || []) {
    const cid = cropIdByKey.get(cost.cropKey);
    if (cid == null) return { ok: false, error: `找不到消耗作物配置：${cost.cropKey}` };
    costPairs.push([cid, Math.max(0, Math.trunc(Number(cost.quantity) || 0))]);
  }

  if (costPairs.length) {
    const invRes = await db.prepare('SELECT crop_id, quantity FROM farm_inventory WHERE guild_id = ? AND user_id = ?').bind(guildId, userId).all<{ crop_id?: number; quantity?: number }>();
    const have = new Map((invRes.results ?? []).map((r) => [Number(r.crop_id), Number(r.quantity) || 0]));
    const short = costPairs.filter(([cid, qty]) => (have.get(cid) || 0) < qty);
    if (short.length) {
      const names = short.map(([cid, qty]) => {
        const foundKey = Array.from(cropIdByKey.entries()).find(([, id]) => id === cid)?.[0] || '';
        const name = FARM_CROP_REGISTRY.find((c) => c.key === foundKey)?.name;
        const label = name ? `${name}果实` : (getFarmOrnamentalFruitNameByStem(foundKey) || getFarmOrnamentalCropNameByStem(foundKey) || String(cid));
        return `${label} ${have.get(cid) || 0}/${qty}`;
      });
      return { ok: false, error: `消耗品不足：${names.join('、')}` };
    }
  }

  // 历史节点可能含非法价格，必须在扣料前完成所有会抛错的效果校验。
  const unlockedNodeIds = previous.concat(cropKey + ':' + nodeId);
  const effectTotals = summarizeFarmTechTreeEffects(views, unlockedNodeIds);
  const prereqJson = JSON.stringify(node.prereqIds || []);
  const costsJson = JSON.stringify(costPairs);
  const insert = db.prepare(`INSERT INTO farm_tech_tree_unlocks (guild_id, user_id, crop_key, node_id)
    SELECT ?, ?, ?, ?
    WHERE NOT EXISTS (SELECT 1 FROM farm_tech_tree_unlocks WHERE guild_id = ? AND user_id = ? AND crop_key = ? AND node_id = ?)
    AND EXISTS (SELECT 1 FROM farm_tech_tree_layouts WHERE guild_id=? AND crop_key=? AND revision=?)
      AND (SELECT COUNT(*) FROM farm_tech_tree_unlocks u WHERE u.guild_id = ? AND u.user_id = ? AND u.crop_key = ? AND u.node_id IN (SELECT value FROM json_each(?))) = ?
      AND NOT EXISTS (
        SELECT 1 FROM json_each(?) j
        WHERE COALESCE((SELECT i.quantity FROM farm_inventory i WHERE i.guild_id = ? AND i.user_id = ? AND i.crop_id = CAST(json_extract(j.value, '$[0]') AS INTEGER)), 0)
          < CAST(json_extract(j.value, '$[1]') AS INTEGER)
      )`).bind(
    guildId, userId, cropKey, nodeId,
    guildId, userId, cropKey, nodeId,
    guildId, cropKey, view!.revision,
    guildId, userId, cropKey, prereqJson, (node.prereqIds || []).length,
    costsJson, guildId, userId,
  );
  const stmts: D1PreparedStatement[] = [insert];
  for (const [cid, qty] of costPairs) {
    stmts.push(db.prepare(`UPDATE farm_inventory SET quantity = quantity - ?, updated_at = datetime('now')
      WHERE guild_id = ? AND user_id = ? AND crop_id = ? AND quantity >= ?`).bind(qty, guildId, userId, cid, qty));
  }
  // 任何一笔扣减未命中均在同一批次内回滚，避免只写了解锁记录。
  const rows = await commitRequired(db, stmts);
  if (!rows) return { ok: false, stale: true, error: '科技树、解锁状态或果实库存已变化，请刷新后重试' };
  return { ok: true, cropKey, nodeId, unlockedNodeIds, effectTotals };
}
