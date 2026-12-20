/** FS农场后台配置 · 数值参数校验与保存。 */
import { json, jsonError, requireOwner } from '../../auth';
import { addAudit } from '../../db';
import { FarmGameConfig, getFarmGameConfig, saveFarmGameConfig } from '../../farm-config';
import { Env } from '../../types';
import { farmGuildId } from './common';
/** 后台「FS农场 → 数值参数」当前已实际接通的配置项。 */
function pickFarmTuning(cfg: FarmGameConfig) {
  const lands: Record<string, { growthSpeedMultiplier: number; needsWater: boolean; autoWeed: boolean; harvestMultiplier: number }> = {};
  for (const k of ['yellow_land', 'red_land', 'black_land'] as const) {
    const l = cfg.lands[k];
    lands[k] = { growthSpeedMultiplier: l.growthSpeedMultiplier, needsWater: l.needsWater, autoWeed: l.autoWeed, harvestMultiplier: l.harvestMultiplier };
  }
  return {
    giantYieldMultiplier: cfg.giantYieldMultiplier,
    goldGiantChancePct: cfg.goldGiantChancePct,
    normalCompostBonusPct: cfg.normalCompostBonusPct,
    goldCompostBonusPct: cfg.goldCompostBonusPct,
    gigantamaxChancePct: cfg.gigantamaxChancePct,
    gigantamaxYieldMultiplier: cfg.gigantamaxYieldMultiplier,
    weedBonusPct: cfg.weedBonusPct,
    dryGrowthRatePct: cfg.dryGrowthRatePct,
    sunnyGrowthBonusPct: cfg.sunnyGrowthBonusPct,
    stormYieldPenaltyPct: cfg.stormYieldPenaltyPct,
    manureRainYieldBonusPct: cfg.manureRainYieldBonusPct,
    lands,
  };
}

export async function handleFarmTuningGet(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = farmGuildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  const cfg = await getFarmGameConfig(env.DB, gid);
  return json({ ok: true, config: pickFarmTuning(cfg) });
}

export async function handleFarmTuningSave(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = farmGuildId(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  let b: Record<string, unknown>;
  try { b = await request.json() as Record<string, unknown>; } catch { return jsonError(400, '请求体格式错误'); }
  const cur = await getFarmGameConfig(env.DB, gid);
  const next: FarmGameConfig = JSON.parse(JSON.stringify(cur)) as FarmGameConfig;
  const errors: string[] = [];
  const rangeNum = (key: keyof FarmGameConfig, label: string, min: number, max: number, integer = false): void => {
    const raw = b[key as string];
    if (raw === undefined) return;
    const n = Number(raw);
    if (raw === '' || !Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) { errors.push(`${label}须为 ${min}-${max} 的${integer ? '整数' : '数字'}`); return; }
    (next as unknown as Record<string, unknown>)[key as string] = n;
  };
  rangeNum('giantYieldMultiplier', '普通/金巨大化采收倍率', 1, 1000000, true);
  rangeNum('goldGiantChancePct', '金化概率', 0, 100);
  rangeNum('normalCompostBonusPct', '普通沤肥加成', 0, 1000000, true);
  rangeNum('goldCompostBonusPct', '金档沤肥加成（金锄头/钻石锄头）', 0, 1000000, true);
  rangeNum('gigantamaxChancePct', '极巨化概率', 0, 100);
  rangeNum('gigantamaxYieldMultiplier', '极巨化采收倍率', 1, 1000000, true);
  rangeNum('weedBonusPct', '单次除草加成', 0, 100000);
  rangeNum('dryGrowthRatePct', '干旱生长速率', 1, 100);
  rangeNum('sunnyGrowthBonusPct', '晴天生长加成', 0, 100000);
  rangeNum('stormYieldPenaltyPct', '暴雨减产比例', 0, 100);
  rangeNum('manureRainYieldBonusPct', '大粪雨增产比例', 0, 100000);
  const rawLands = b.lands && typeof b.lands === 'object' ? b.lands as Record<string, any> : {};
  for (const k of ['yellow_land', 'red_land', 'black_land'] as const) {
    const src = rawLands[k] && typeof rawLands[k] === 'object' ? rawLands[k] : {};
    const dst = next.lands[k];
    for (const [field, min, max, integer] of [['growthSpeedMultiplier', 0.01, 1000, false], ['harvestMultiplier', 0.01, 1000000, false]] as const) {
      if (src[field] === undefined) continue;
      const n = Number(src[field]);
      if (src[field] === '' || !Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) errors.push(`${k}.${field} 须为 ${min}-${max} 的数字`);
      else (dst as unknown as Record<string, unknown>)[field] = n;
    }
    for (const field of ['needsWater', 'autoWeed'] as const) if (typeof src[field] === 'boolean') dst[field] = src[field];
  }
  if (errors.length) return jsonError(400, errors[0]);
  const saved = await saveFarmGameConfig(env.DB, gid, next);
  await addAudit(env.DB, { actor_id: g.moderator.discord_id, actor_name: g.moderator.username, action: 'FARM_TUNING_SAVE', detail: `保存 FS农场数值参数：巨大化×${saved.giantYieldMultiplier} 金化${saved.goldGiantChancePct}% 极巨化${saved.gigantamaxChancePct}%/×${saved.gigantamaxYieldMultiplier} 金锄头沤肥+${saved.goldCompostBonusPct}%` });
  return json({ ok: true, config: pickFarmTuning(saved) });
}
