/**
 * VIP 卡：股票商店购买后生效的减免 / 提升效果。
 *
 *  - 手续费减免：按「百分点」直接减（原费率 3% − 减免 1.5 = 1.5%）
 *  - 积累税减免：按「百分点」直接减每个分段边际税率（原20% − 减免5 = 15%；分段后逐档下调）
 *  - 做空名义额上限：按「资历」直接加（原上限 1000 + 增加 500 = 1500）
 *  - 有效期（小时）与可用次数都可选；手续费 / 积累税同时受两者约束（任一先到即失效）
 *  - 做空名义额上限提升只看有效期：次数用完后仍保留，直到到期（或永久）
 *  - 同时持有多张卡：每项效果取最高的那一张，不叠加
 *  - 次数：每笔实际享受到优惠的交易，被用到的那张卡各扣 1 次（同一张卡一笔只扣一次）
 */

import type { Env } from './types';

/** 当前生效的 VIP 效果（每项取最高的那张卡） */
export interface VipEffect {
  feeCut: number;
  taxCut: number;
  shortCapAdd: number;
  /** 提供该项效果的是哪张卡（用于扣次数） */
  feeCardId: number | null;
  taxCardId: number | null;
  capCardId: number | null;
}

export const EMPTY_VIP: VipEffect = { feeCut: 0, taxCut: 0, shortCapAdd: 0, feeCardId: null, taxCardId: null, capCardId: null };

export async function getActiveVip(db: D1Database, guildId: string, userId: string): Promise<VipEffect> {
  const eff: VipEffect = { ...EMPTY_VIP };
  if (!guildId || !userId) return eff;
  try {
    // 手续费 / 积累税：受有效期与次数双重约束（次数用完即不再提供）
    const rows = await db
      .prepare(
        "SELECT id, fee_cut, tax_cut FROM stock_vip_cards WHERE guild_id = ? AND user_id = ? AND status = 'ACTIVE' AND (expires_at IS NULL OR expires_at > datetime('now')) AND (uses_left IS NULL OR uses_left > 0)"
      )
      .bind(guildId, userId)
      .all<{ id: number; fee_cut: number; tax_cut: number }>();
    for (const r of rows.results ?? []) {
      const id = Number(r.id);
      const fc = Number(r.fee_cut || 0);
      if (fc > eff.feeCut) {
        eff.feeCut = fc;
        eff.feeCardId = id;
      }
      const tc = Number(r.tax_cut || 0);
      if (tc > eff.taxCut) {
        eff.taxCut = tc;
        eff.taxCardId = id;
      }
    }
    // 做空名义额上限提升：只看有效期，次数用完（status=USED）仍保留，直到到期
    const capRows = await db
      .prepare(
        "SELECT id, short_cap_add FROM stock_vip_cards WHERE guild_id = ? AND user_id = ? AND status IN ('ACTIVE','USED') AND short_cap_add > 0 AND (expires_at IS NULL OR expires_at > datetime('now'))"
      )
      .bind(guildId, userId)
      .all<{ id: number; short_cap_add: number }>();
    for (const r of capRows.results ?? []) {
      const id = Number(r.id);
      const ca = Number(r.short_cap_add || 0);
      if (ca > eff.shortCapAdd) {
        eff.shortCapAdd = ca;
        eff.capCardId = id;
      }
    }
  } catch (e) {
    console.error('[vip] getActiveVip error', e);
  }
  return eff;
}

/** 扣次数：只给本次真正用到的卡各扣 1 次（同一张卡在一次交易里只扣一次） */
export async function consumeVipUses(
  db: D1Database,
  guildId: string,
  userId: string,
  cardIds: (number | null | undefined)[]
): Promise<void> {
  const ids = [...new Set(cardIds.filter((x) => Number.isInteger(Number(x)) && Number(x) > 0).map(Number))];
  if (!ids.length) return;
  for (const id of ids) {
    try {
      await db
        .prepare(
          'UPDATE stock_vip_cards SET uses_left = uses_left - 1 WHERE guild_id = ? AND user_id = ? AND id = ? AND uses_left IS NOT NULL AND uses_left > 0'
        )
        .bind(guildId, userId, id)
        .run();
      await db
        .prepare(
          "UPDATE stock_vip_cards SET status = 'USED' WHERE guild_id = ? AND user_id = ? AND id = ? AND uses_left IS NOT NULL AND uses_left <= 0"
        )
        .bind(guildId, userId, id)
        .run();
    } catch (e) {
      console.error('[vip] consume error', id, e);
    }
  }
}

/** 把已过期 / 次数用完的卡标成 EXPIRED / USED（定时任务调用，仅整理状态） */
export async function expireVipCards(env: Env): Promise<number> {
  try {
    const r = await env.DB
      .prepare("UPDATE stock_vip_cards SET status = 'EXPIRED' WHERE status = 'ACTIVE' AND expires_at IS NOT NULL AND expires_at <= datetime('now')")
      .run();
    const u = await env.DB
      .prepare("UPDATE stock_vip_cards SET status = 'USED' WHERE status = 'ACTIVE' AND uses_left IS NOT NULL AND uses_left <= 0")
      .run();
    return Number(((r.meta as { changes?: number }).changes ?? 0) + ((u.meta as { changes?: number }).changes ?? 0));
  } catch (e) {
    console.error('[vip] expire error', e);
    return 0;
  }
}

/** 判断一张卡是否仍在生效（供展示） */
export function vipCardActive(row: { status: string; expires_at: string | null; uses_left: number | null }, nowMs = Date.now()): boolean {
  if (row.status !== 'ACTIVE') return false;
  if (row.uses_left != null && Number(row.uses_left) <= 0) return false;
  if (row.expires_at) {
    const raw = String(row.expires_at).trim();
    const t = Date.parse(raw.includes('T') ? raw : raw.replace(' ', 'T') + 'Z');
    if (Number.isFinite(t) && t <= nowMs) return false;
  }
  return true;
}

/** 效果文字列表：["手续费减免 1.5 个百分点", ...] */
export function vipEffectParts(item: { vip_fee_cut?: number | null; vip_tax_cut?: number | null; vip_short_cap_add?: number | null }): string[] {
  const parts: string[] = [];
  const f = Math.round(Number(item.vip_fee_cut || 0) * 100) / 100;
  if (f > 0) parts.push(`手续费减免 ${f} 个百分点`);
  const t = Math.round(Number(item.vip_tax_cut || 0) * 100) / 100;
  if (t > 0) parts.push(`积累税减免 ${t} 个百分点`);
  const c = Math.round(Number(item.vip_short_cap_add || 0) * 100) / 100;
  if (c > 0) parts.push(`做空名义额上限 +${c} 资历`);
  return parts;
}

/** 期限与次数描述 */
export function vipLimitText(item: { vip_duration_hours?: number | null; vip_max_uses?: number | null }): string {
  const h = Number(item.vip_duration_hours || 0);
  const u = Math.trunc(Number(item.vip_max_uses || 0));
  const parts: string[] = [];
  if (Number.isFinite(h) && h > 0) parts.push(`有效期 ${Math.round(h * 100) / 100} 小时`);
  if (Number.isFinite(u) && u > 0) parts.push(`可用 ${u} 次`);
  return parts.length ? parts.join(' · ') : '永久不限时 · 不限次数';
}

export interface ActiveVipCardRow {
  id: number;
  name: string;
  fee_cut: number;
  tax_cut: number;
  short_cap_add: number;
  expires_at: string | null;
  uses_left: number | null;
}

/** 列出当前生效（未过期、还有次数）的 VIP 卡（展示用） */
export async function listActiveVipCards(db: D1Database, guildId: string, userId: string): Promise<ActiveVipCardRow[]> {
  if (!guildId || !userId) return [];
  try {
    const rows = await db
      .prepare(
        "SELECT id, name, fee_cut, tax_cut, short_cap_add, expires_at, uses_left FROM stock_vip_cards WHERE guild_id = ? AND user_id = ? AND status IN ('ACTIVE','USED') AND (expires_at IS NULL OR expires_at > datetime('now')) AND ((uses_left IS NULL OR uses_left > 0) OR short_cap_add > 0) ORDER BY id ASC"
      )
      .bind(guildId, userId)
      .all<ActiveVipCardRow>();
    return rows.results ?? [];
  } catch (e) {
    console.error('[vip] listActiveVipCards error', e);
    return [];
  }
}

/** 剩余天数（向上取整；无到期时间返回 null = 永久） */
export function vipRemainDays(expiresAt: string | null): number | null {
  if (!expiresAt) return null;
  const raw = String(expiresAt).trim();
  const t = Date.parse(raw.includes('T') ? raw : raw.replace(' ', 'T') + 'Z');
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.ceil((t - Date.now()) / 86400000));
}
