/** FS农场后台接口：作物配置（名称 / 五阶段表情 / 效果说明 / 启用）增删改查 */
import { json, jsonError, requireOwner } from '../auth';
import { addAudit } from '../db';
import { listFarmCrops, getFarmCrop, saveFarmCrop, deleteFarmCrop, FARM_WEATHERS, getFarmWeatherAdminInfo, saveFarmWeatherConfig, getFarmGiantProbability, saveFarmGiantProbability, parseFarmCropAttributes, FARM_CROP_ATTRIBUTES } from '../farm';
import { getFarmVisitConfig, saveFarmVisitConfig } from '../farm-visit';
import type { Env } from '../types';
import { getFarmGameConfig, saveFarmGameConfig, type FarmGameConfig } from '../farm-config';

function farmGid(env: Env): string {
  return String(env.GUILD_ID || '').trim();
}

/** GET /api/farm/crops —— 作物配置列表 */
export async function handleFarmCropList(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = farmGid(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  return json({ ok: true, items: await listFarmCrops(env.DB, gid) });
}

/** POST /api/farm/crops —— 新建 / 保存作物配置 */
export async function handleFarmCropSave(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = farmGid(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  let b: Record<string, unknown>;
  try {
    b = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonError(400, '请求体格式错误');
  }
  const name = String(b.name ?? '').trim();
  const emoji = String(b.emoji ?? '').trim();
  const emoji_seedling = String(b.emoji_seedling ?? '').trim();
  const emoji_growing = String(b.emoji_growing ?? '').trim();
  const emoji_flowering = String(b.emoji_flowering ?? '').trim();
  const emoji_fruiting = String(b.emoji_fruiting ?? '').trim();
  const effect = String(b.effect ?? '').trim();
  const effectType = String(b.effect_type ?? '').trim().toUpperCase();
  const attributes = parseFarmCropAttributes(b.attributes);
  const numOr0 = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.min(1000000, Math.trunc(n)) : 0; };
  const grow_seedling_minutes = numOr0(b.grow_seedling_minutes);
  const grow_growing_minutes = numOr0(b.grow_growing_minutes);
  const grow_flowering_minutes = numOr0(b.grow_flowering_minutes);
  const harvest_amount = b.harvest_amount === undefined || b.harvest_amount === null || b.harvest_amount === '' ? 1 : numOr0(b.harvest_amount);
  const id = b.id === undefined || b.id === null || b.id === '' ? null : Number(b.id);
  if (!name || name.length > 60) return jsonError(400, '作物名称必填且不超过 60 字');
  if (emoji.length > 100) return jsonError(400, '种子表情文本过长');
  for (const [k, v] of [['幼苗表情', emoji_seedling], ['生长期表情', emoji_growing], ['花期表情', emoji_flowering], ['结果期表情', emoji_fruiting]] as const) {
    if (v.length > 100) return jsonError(400, `${k}文本过长`);
  }
  if (effect.length > 300) return jsonError(400, '效果说明不超过 300 字');
  if (effectType.length > 60) return jsonError(400, '效果类型不超过 60 字');
  if (id !== null && (!Number.isInteger(id) || id <= 0)) return jsonError(400, '作物 ID 无效');
  if (id !== null) {
    const cur = await getFarmCrop(env.DB, gid, id);
    if (!cur) return jsonError(404, '作物不存在');
  }
  const savedId = await saveFarmCrop(env.DB, gid, {
    id,
    name,
    emoji,
    emoji_seedling,
    emoji_growing,
    emoji_flowering,
    emoji_fruiting,
    effect,
    effect_type: effectType,
    attributes,
    grow_seedling_minutes,
    grow_growing_minutes,
    grow_flowering_minutes,
    harvest_amount,
    enabled: b.enabled === 0 ? 0 : 1,
  });
  await addAudit(env.DB, {
    actor_id: g.moderator.discord_id,
    actor_name: g.moderator.username,
    action: 'FARM_CROP_SAVE',
    detail: `${id ? '修改' : '新增'}作物 #${savedId}「${name}」种子表情=${emoji || '空'} 属性=${attributes.length ? attributes.map((k) => FARM_CROP_ATTRIBUTES.find((a) => a.key === k)?.name || k).join('/') : '无'} 状态=${b.enabled === 0 ? '停用' : '启用'}`,
  });
  return json({ ok: true, id: savedId, items: await listFarmCrops(env.DB, gid) });
}

/** DELETE /api/farm/crops/:id —— 删除作物配置 */
export async function handleFarmCropDelete(request: Request, env: Env, id: number): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = farmGid(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  if (!Number.isInteger(id) || id <= 0) return jsonError(400, '作物 ID 无效');
  const crop = await getFarmCrop(env.DB, gid, id);
  if (!crop) return jsonError(404, '作物不存在');
  await deleteFarmCrop(env.DB, gid, id);
  await addAudit(env.DB, {
    actor_id: g.moderator.discord_id,
    actor_name: g.moderator.username,
    action: 'FARM_CROP_DELETE',
    detail: `删除作物 #${id}「${crop.name}」`,
  });
  return json({ ok: true, items: await listFarmCrops(env.DB, gid) });
}

/** GET /api/farm/weather —— 天气配置 + 当前天气 + 下次切换时间（到点会先应用切换） */
export async function handleFarmWeatherGet(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = farmGid(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  const info = await getFarmWeatherAdminInfo(env, gid);
  return json(info);
}

/** POST /api/farm/weather —— 保存天气轮换时间（分钟）与五种天气权重 */
export async function handleFarmWeatherSave(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = farmGid(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  let b: Record<string, unknown>;
  try {
    b = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonError(400, '请求体格式错误');
  }
  const rawWeights = (b.weights && typeof b.weights === 'object' ? b.weights : {}) as Record<string, unknown>;
  const weights: Record<string, number> = {};
  for (const w of FARM_WEATHERS) weights[w.key] = Number(rawWeights[w.key]);
  const r = await saveFarmWeatherConfig(env, gid, { rotation_minutes: Number(b.rotation_minutes), weights });
  if (!r.ok) return jsonError(400, r.error || '保存失败');
  await addAudit(env.DB, {
    actor_id: g.moderator.discord_id,
    actor_name: g.moderator.username,
    action: 'FARM_WEATHER_SAVE',
    detail: `保存 FS农场天气配置：轮换 ${Math.trunc(Number(b.rotation_minutes))} 分钟，权重=${FARM_WEATHERS.map((w) => `${w.name}:${weights[w.key]}`).join('、')}`,
  });
  const info = await getFarmWeatherAdminInfo(env, gid);
  return json(info);
}

/** GET /api/farm/giant —— 巨大化作物触发概率配置 */
export async function handleFarmGiantGet(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = farmGid(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  const probability_pct = await getFarmGiantProbability(env.DB, gid);
  return json({ ok: true, probability_pct });
}

/** POST /api/farm/giant —— 保存巨大化作物触发概率（0-100，默认 5；0=关闭） */
export async function handleFarmGiantSave(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = farmGid(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  let b: Record<string, unknown>;
  try {
    b = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonError(400, '请求体格式错误');
  }
  const r = await saveFarmGiantProbability(env, gid, b.probability_pct);
  if (!r.ok) return jsonError(400, r.error || '保存失败');
  await addAudit(env.DB, {
    actor_id: g.moderator.discord_id,
    actor_name: g.moderator.username,
    action: 'FARM_GIANT_SAVE',
    detail: `保存 FS农场巨大化概率：${r.probability_pct}%`,
  });
  return json({ ok: true, probability_pct: r.probability_pct });
}

/** GET /api/farm/visit —— 拜访土地全局冷却配置 */
export async function handleFarmVisitGet(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = farmGid(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  const cfg = await getFarmVisitConfig(env.DB, gid);
  return json({ ok: true, cooldown_minutes: cfg.cooldown_minutes });
}

/** POST /api/farm/visit —— 保存拜访冷却分钟数（0=关闭，默认60） */
export async function handleFarmVisitSave(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = farmGid(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  let b: Record<string, unknown>;
  try {
    b = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonError(400, '请求体格式错误');
  }
  const r = await saveFarmVisitConfig(env, gid, b.cooldown_minutes);
  if (!r.ok) return jsonError(400, r.error || '保存失败');
  await addAudit(env.DB, {
    actor_id: g.moderator.discord_id,
    actor_name: g.moderator.username,
    action: 'FARM_VISIT_CONFIG_SAVE',
    detail: `保存 FS农场拜访土地冷却：${r.cooldown_minutes} 分钟（0=关闭，访客全局冷却）`,
  });
  return json({ ok: true, cooldown_minutes: r.cooldown_minutes });
}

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
  const gid = farmGid(env);
  if (!gid) return jsonError(400, '未配置 GUILD_ID');
  const cfg = await getFarmGameConfig(env.DB, gid);
  return json({ ok: true, config: pickFarmTuning(cfg) });
}

export async function handleFarmTuningSave(request: Request, env: Env): Promise<Response> {
  const g = await requireOwner(request, env);
  if (!g.ok) return jsonError(g.status, g.error);
  const gid = farmGid(env);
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
  rangeNum('goldCompostBonusPct', '金锄头沤肥加成', 0, 1000000, true);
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
