/** 新道具效果的运行时执行（冰西瓜 Discord Timeout 叠加与独立累计）。 */
import { getMemberTimeoutUntil, setMemberTimeout } from './discord';
import { addIceWatermelonUse, clearRottenTomatoEffect, getIceWatermelonExpiry } from './props';
import { Env } from './types';

export interface IceWatermelonApplyResult {
  ok: boolean;
  status: number;
  remainingMs?: number;
  message?: string;
}

/**
 * 冰西瓜：对目标施加 5 秒 Discord Timeout。
 * - 按目标自己的冰西瓜剩余时长 +5 秒累计，封顶 60 秒（数据库层用单条原子 upsert 累计，避免并发丢叠加）；
 * - 若目标当前已有更长的禁言（如管理员处罚），保持较长的到期时间，不缩短；
 * - Discord API 失败时不写入累计/不消耗冰西瓜；
 * - 成功后在本地清除目标身上由烂番茄赋予的效果（被冰西瓜覆盖）。
 */
export async function applyIceWatermelonTimeout(
  env: Env,
  guildId: string,
  targetId: string,
  nowMs: number = Date.now(),
): Promise<IceWatermelonApplyResult> {
  if (!env.BOT_TOKEN) return { ok: false, status: 0, message: 'Bot 未配置，无法禁言' };
  const current = await getMemberTimeoutUntil(env.BOT_TOKEN, guildId, targetId).catch(() => ({ ok: false, status: 0, until: null as string | null }));
  if (!current.ok) return { ok: false, status: current.status, message: `读取成员禁言状态失败（HTTP ${current.status}）` };
  const oldIceExpiry = await getIceWatermelonExpiry(env.DB, guildId, targetId);
  const remainingMs = Math.min(60000, Math.max(0, oldIceExpiry - nowMs) + 5000);
  const newIceExpiry = nowMs + remainingMs;
  const currentUntilMs = current.until ? Date.parse(current.until) : 0;
  const applyUntilMs = Math.max(Number.isFinite(currentUntilMs) ? currentUntilMs : 0, newIceExpiry);
  const res = await setMemberTimeout(env.BOT_TOKEN, guildId, targetId, new Date(applyUntilMs).toISOString()).catch(() => ({ ok: false, status: 0 }));
  if (!res.ok) return { ok: false, status: res.status, message: `禁言失败（HTTP ${res.status}，请检查 Bot 的禁言成员权限与身份组层级）` };
  // 数据库原子累计；若并发使用导致实际累计超过本次估算，再补一次 PATCH 使 Discord 侧到期时间不小于数据库累计。
  const actualExpiry = await addIceWatermelonUse(env.DB, guildId, targetId, nowMs);
  if (actualExpiry > applyUntilMs) {
    const sync = await setMemberTimeout(env.BOT_TOKEN, guildId, targetId, new Date(actualExpiry).toISOString()).catch(() => ({ ok: false, status: 0 }));
    if (!sync.ok) return { ok: false, status: sync.status, message: `禁言叠加同步失败（HTTP ${sync.status}）` };
  }
  await clearRottenTomatoEffect(env.DB, guildId, targetId);
  return { ok: true, status: res.status, remainingMs: Math.max(0, actualExpiry - nowMs) };
}
