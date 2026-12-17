/** FS农场 · /更换土地（花费资历更换土地，清空当前作物及土地相关状态） */
import type { Env } from './types';
import { FARM_LANDS, FARM_SOIL_COLOR, getFarmLand, getFarmPlayer, type FarmLandDef, type FarmLandKey } from './farm';
import { debitBatched, refundBatched } from './seniority';
import { isFarmerOffline, FARM_OFFLINE_BLOCK_MESSAGE } from './farm-offline';

export const FARM_RELAND_BASE_COST = 1;
export const FARM_RELAND_COST_MULTIPLIER = 10;
export const FARM_RELAND_MAX_TIMES = 10;

/** 第 n 次成功更换的预付费（n=已完成次数+1）：1、10、100…最高第10次1,000,000,000；达到10次返回 null */
export function getFarmRelandCost(completedCount: unknown): number | null {
  const n = Math.max(0, Math.trunc(Number(completedCount) || 0));
  if (n >= FARM_RELAND_MAX_TIMES) return null;
  return FARM_RELAND_BASE_COST * Math.pow(FARM_RELAND_COST_MULTIPLIER, n);
}

export function normalizeFarmRelandCount(raw: unknown): number {
  return Math.min(FARM_RELAND_MAX_TIMES, Math.max(0, Math.trunc(Number(raw) || 0)));
}

/** Discord embed 左侧色条：黄土地 / 红土地 / 黑土地 */
export const FARM_RELAND_COLORS: Record<FarmLandKey, number> = {
  yellow_land: 0xd6a63c,
  red_land: 0xb5533d,
  black_land: 0x34302a,
};

export function getFarmRelandColor(key: unknown): number {
  const land = getFarmLand(String(key ?? ''));
  return land ? FARM_RELAND_COLORS[land.key] : FARM_SOIL_COLOR;
}

const RELAND_WARNING = '**注意：根据进出口防疫条例，土地上的作物因未得运输许可不得保留，需就地销毁。**';

function relandEmbed(land: FarmLandDef, description: string, footerText: string): any {
  return {
    title: '更换土地',
    description,
    color: FARM_RELAND_COLORS[land.key],
    footer: { text: footerText },
  };
}

/**
 * 更换土地选择界面。
 * - 初始 previewKey 省略时显示当前土地；
 * - 点击黄/红/黑按钮只切换预览，不扣款、不动作物；
 * - 选择与当前土地相同的确认会被核心逻辑拒绝。
 */
export async function buildFarmRelandView(env: Env, guildId: string, userId: string, previewKey?: string | null): Promise<{ embeds: any[]; components: any[] } | null> {
  const player = await getFarmPlayer(env.DB, guildId, userId).catch(() => null);
  if (!player) return null;
  const current = getFarmLand(player.land) || FARM_LANDS[0];
  const preview = getFarmLand(String(previewKey ?? '')) || current;
  const completed = normalizeFarmRelandCount(player.reland_count);
  const nextCost = getFarmRelandCost(completed);
  const quotaText = nextCost === null
    ? `已达到终身更换上限（${FARM_RELAND_MAX_TIMES}次），无法再次更换，不扣资历。`
    : `下一次更换为第${completed + 1}次，需 ${nextCost} 资历。`;
  const description = [
    `当前土地：${preview.name}`,
    `土地效果：${preview.effectText}`,
    `已成功更换土地：${completed}/${FARM_RELAND_MAX_TIMES} 次`,
    quotaText,
    '',
    RELAND_WARNING,
  ].join('\n');
  const landButtons = FARM_LANDS.map((land) => ({
    type: 2,
    style: land.key === preview.key ? 3 : 2,
    label: land.name,
    custom_id: `farm_reland_pick:${land.key}`,
  }));
  const confirmButtons = [
    nextCost === null
      ? { type: 2, style: 2, label: '已达更换上限', custom_id: `farm_reland_confirm:${preview.key}`, disabled: true }
      : { type: 2, style: 4, label: `是(${nextCost}资历)`, custom_id: `farm_reland_confirm:${preview.key}` },
    { type: 2, style: 2, label: '否', custom_id: 'farm_reland_cancel' },
  ];
  const footerText = nextCost === null
    ? `终身最多成功更换${FARM_RELAND_MAX_TIMES}次 · 已用${completed}次`
    : `本次费用${nextCost}资历 · 第${completed + 1}/${FARM_RELAND_MAX_TIMES}次 · 费用每次×10递增`;
  return {
    embeds: [relandEmbed(preview, description, footerText)],
    components: [
      { type: 1, components: landButtons },
      { type: 1, components: confirmButtons },
    ],
  };
}

/** 确认成功后的同色 embed，无操作按钮 */
export function buildFarmRelandSuccessView(land: FarmLandDef, cost: number = FARM_RELAND_BASE_COST, completedCount?: number): { embeds: any[]; components: any[] } {
  const lines = [
    `已成功更换为${land.name}。`,
    `当前土地：${land.name}`,
    `土地效果：${land.effectText}`,
    `已扣除 ${cost} 资历，土地上原有作物及翻地沤肥加成已全部清空。`,
  ];
  let footerText = '费用规则：1、10、100…每次×10递增，终身最多成功更换10次';
  if (completedCount != null) {
    const n = normalizeFarmRelandCount(completedCount);
    lines.push(`累计成功更换：${n}/${FARM_RELAND_MAX_TIMES} 次${n >= FARM_RELAND_MAX_TIMES ? '，已达终身上限，之后无法再更换土地。' : `，下一次需 ${getFarmRelandCost(n)} 资历。`}`);
    footerText = `已成功更换${n}/${FARM_RELAND_MAX_TIMES}次`;
  }
  return { embeds: [relandEmbed(land, lines.join('\n'), footerText)], components: [] };
}

export function buildFarmRelandCancelView(): { content: string; embeds: any[]; components: any[] } {
  return { content: '已取消更换土地。', embeds: [], components: [] };
}

export interface FarmLandChangeResult {
  ok: boolean;
  code?: 'invalid' | 'unclaimed' | 'same' | 'insufficient' | 'limit' | 'conflict' | 'error';
  message: string;
  balance?: number;
  land?: FarmLandDef;
  cost?: number;
  relandCount?: number;
}

/**
 * 更换土地：第 n 次成功更换花费 10^(n-1) 资历，终身最多成功10次。
 * 顺序：校验 -> 条件扣款 -> 条件更新土地并清理地块相关数据 -> 任一步失败退回资历。
 * D1 batch 为事务：改土地与清理一起提交；土地条件更新必须命中当前旧土地，避免并发双击重复换地。
 */
export async function changeFarmLand(env: Env, guildId: string, userId: string, targetKey: string): Promise<FarmLandChangeResult> {
  const target = getFarmLand(targetKey);
  if (!target) return { ok: false, code: 'invalid', message: '未知土地类型' };
  const player = await getFarmPlayer(env.DB, guildId, userId).catch(() => null);
  if (!player) return { ok: false, code: 'unclaimed', message: '请先使用 /我的农场 认领土地' };
  if (await isFarmerOffline(env.DB, guildId, userId)) return { ok: false, code: 'error', message: FARM_OFFLINE_BLOCK_MESSAGE };
  const current = getFarmLand(player.land) || FARM_LANDS[0];
  if (current.key === target.key) {
    return { ok: false, code: 'same', message: `当前已经是${target.name}，无需更换，未扣除资历。`, land: target };
  }

  const completed = normalizeFarmRelandCount(player.reland_count);
  const cost = getFarmRelandCost(completed);
  if (cost === null) {
    return { ok: false, code: 'limit', message: `已达到更换土地上限（终身最多成功更换${FARM_RELAND_MAX_TIMES}次），无法再次更换，未扣除资历。`, land: target, relandCount: completed };
  }
  let pay: { ok: boolean; balance: number };
  try {
    pay = await debitBatched(
      env.DB,
      guildId,
      userId,
      cost,
      `更换土地：${current.name} → ${target.name}`.slice(0, 60),
      'FARM_RELAND',
      target.key
    );
  } catch (e) {
    console.error('[farm reland] debit error', e);
    return { ok: false, code: 'error', message: '扣除资历失败，请稍后重试', balance: undefined };
  }
  if (!pay.ok) {
    return { ok: false, code: 'insufficient', message: `资历不足：第${completed + 1}次更换土地需 ${cost} 资历，你当前只有 ${pay.balance}。`, balance: pay.balance, cost, relandCount: completed };
  }

  const refund = async (): Promise<number> => {
    try {
      return await refundBatched(env.DB, guildId, userId, cost, `更换土地失败退款：${target.name}`.slice(0, 60), 'FARM_RELAND_REFUND', target.key);
    } catch (e) {
      console.error('[farm reland] refund error', e);
      return pay.balance;
    }
  };

  // 只有条件更新命中（旧土地仍是 current）才提交清理；D1 batch 为事务。
  const guard = `EXISTS (SELECT 1 FROM farm_players WHERE guild_id = ? AND user_id = ? AND land = ?)`;
  let results: D1Result[];
  try {
    results = await env.DB.batch([
      env.DB.prepare("UPDATE farm_players SET land = ?, reland_count = COALESCE(reland_count, 0) + 1, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ? AND land = ? AND COALESCE(reland_count, 0) = ? RETURNING land, reland_count")
        .bind(target.key, guildId, userId, current.key, completed),
      env.DB.prepare(`DELETE FROM farm_plots WHERE guild_id = ? AND user_id = ? AND ${guard}`)
        .bind(guildId, userId, guildId, userId, target.key),
      env.DB.prepare(`DELETE FROM farm_plot_buffs WHERE guild_id = ? AND user_id = ? AND ${guard}`)
        .bind(guildId, userId, guildId, userId, target.key),
      env.DB.prepare(`DELETE FROM farm_giants WHERE guild_id = ? AND user_id = ? AND ${guard}`)
        .bind(guildId, userId, guildId, userId, target.key),
      env.DB.prepare(`DELETE FROM farm_giant_rolls WHERE guild_id = ? AND user_id = ? AND ${guard}`)
        .bind(guildId, userId, guildId, userId, target.key),
      env.DB.prepare(`DELETE FROM farm_gigantamax_rolls WHERE guild_id = ? AND user_id = ? AND ${guard}`)
        .bind(guildId, userId, guildId, userId, target.key),
    ]);
  } catch (e) {
    console.error('[farm reland] change batch error', e);
    const balance = await refund();
    return { ok: false, code: 'error', message: `更换土地失败，已退还 ${cost} 资历，请稍后重试。`, balance };
  }
  const changed = ((results[0]?.results ?? []) as Array<{ land?: string; reland_count?: number }>);
  if (changed.length !== 1) {
    const balance = await refund();
    return { ok: false, code: 'conflict', message: `土地状态已发生变化，本次更换未成功，已退还 ${cost} 资历，请重新选择。`, balance };
  }
  const relandCount = normalizeFarmRelandCount(changed[0]?.reland_count ?? completed + 1);
  return {
    ok: true,
    message: `已成功更换为${target.name}（第${relandCount}/${FARM_RELAND_MAX_TIMES}次），扣除 ${cost} 资历，土地上原有作物及翻地沤肥加成已全部清空。`,
    balance: pay.balance,
    land: target,
    cost,
    relandCount,
  };
}
