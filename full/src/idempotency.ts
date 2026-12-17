/** 交互幂等：Discord 在 3 秒内没收到响应会重发同一 interaction，
 *  资金类操作（建仓/结算/下注/购买/抽奖）必须保证只执行一次。
 *
 *  做法：用 interaction.id 抢占一行；只有 INSERT 成功的那一次执行，其余直接拒绝。
 *  业务性失败（余额不足等）调用 releaseInteraction 释放，允许用户重新发起。
 */
import type { Env } from './types';

export async function claimInteraction(env: Env, interactionId: string | undefined, kind: string): Promise<boolean> {
  const id = String(interactionId ?? '').trim();
  if (!id) return true; // 没有 id（异常场景）不拦，保持旧行为
  try {
    const res = await env.DB.prepare('INSERT OR IGNORE INTO interaction_claims (interaction_id, kind) VALUES (?, ?)').bind(id, kind).run();
    return (res.meta?.changes ?? 0) > 0;
  } catch (e) {
    // 表不存在等异常不应阻断业务
    console.error('[idempotency] claim error:', e);
    return true;
  }
}

export async function releaseInteraction(env: Env, interactionId: string | undefined): Promise<void> {
  const id = String(interactionId ?? '').trim();
  if (!id) return;
  try {
    await env.DB.prepare('DELETE FROM interaction_claims WHERE interaction_id = ?').bind(id).run();
  } catch (e) {
    console.error('[idempotency] release error:', e);
  }
}

/** 清理 7 天前的幂等记录（由定时任务调用） */
export async function pruneInteractionClaims(env: Env): Promise<void> {
  await env.DB.prepare("DELETE FROM interaction_claims WHERE created_at < datetime('now', '-7 days')").run();
}

export const DUPLICATE_MSG = '这次操作已经处理过了（网络重试导致的重复请求，未重复执行）';
