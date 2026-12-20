/** FS农场网页 API · 网页管理设置。 */
import { Env } from '../../types';
import { isTestMode } from '../../auth';
import { saveFarmGiantProbability } from '../giant-repository';
import { saveFarmVisitConfig } from '../visit-core';
import { FARM_WEATHERS, applyFarmWeatherToGuild, ensureFarmWeather, getFarmWeatherConfig, getFarmWeatherDef, saveFarmWeatherConfig } from '../weather';
import { errResp, okResp, webWeatherInfo } from './web-model';
export async function handleAdminConfig(env: Env, gid: string, b: Record<string, unknown>): Promise<Response> {
  const testMode = isTestMode(env);
  if (b.giantProbabilityPct !== undefined) {
    const r = await saveFarmGiantProbability(env, gid, b.giantProbabilityPct);
    if (!r.ok) return errResp(r.error || '保存巨大化概率失败');
  }
  // 测试服固定关闭拜访冷却：忽略冷却字段，不改写数据库中的原冷却配置，方便正式服直接回归原规则
  if (b.visitCooldownMinutes !== undefined && !testMode) {
    const r = await saveFarmVisitConfig(env, gid, b.visitCooldownMinutes);
    if (!r.ok) return errResp(r.error || '保存拜访冷却失败');
  }
  if (b.weatherRotationMinutes !== undefined || b.weatherWeights !== undefined) {
    const cur = await getFarmWeatherConfig(env.DB, gid).catch(() => ({ rotation_minutes: 60, weights: {} as Record<string, number> }));
    const weights: Record<string, number> = { ...(cur.weights || {}) };
    if (b.weatherWeights && typeof b.weatherWeights === 'object') {
      for (const w of FARM_WEATHERS) {
        const raw = (b.weatherWeights as Record<string, unknown>)[w.key];
        if (raw !== undefined) weights[w.key] = Number(raw);
      }
    }
    const rotation = b.weatherRotationMinutes !== undefined ? Number(b.weatherRotationMinutes) : Number(cur.rotation_minutes) || 60;
    const r = await saveFarmWeatherConfig(env, gid, { rotation_minutes: rotation, weights });
    if (!r.ok) return errResp(r.error || '保存天气配置失败');
  }
  return okResp({ message: testMode ? '农场设置已保存；测试服拜访冷却固定关闭' : '农场设置已保存，Discord 指令版同步生效' });
}

export async function handleAdminWeather(env: Env, gid: string, b: Record<string, unknown>): Promise<Response> {
  const weather = String(b.weather || '');
  if (!FARM_WEATHERS.some((w) => w.key === weather)) return errResp('未知天气');
  const now = Date.now();
  await ensureFarmWeather(env, gid, now).catch(() => null);
  await applyFarmWeatherToGuild(env, gid, weather as any, now);
  const cfg = await getFarmWeatherConfig(env.DB, gid).catch(() => ({ rotation_minutes: 60, weights: {} as Record<string, number> }));
  const rotation = Math.max(1, Number(cfg.rotation_minutes) || 60);
  await env.DB.prepare("UPDATE farm_weather_state SET current_weather = ?, last_switch_at = ?, next_switch_at = ?, updated_at = datetime('now') WHERE guild_id = ?").bind(weather, now, now + rotation * 60000, gid).run();
  const def = getFarmWeatherDef(weather);
  return okResp({ message: `天气已切换为${def.name}`, weather: await webWeatherInfo(env, gid, now) });
}
