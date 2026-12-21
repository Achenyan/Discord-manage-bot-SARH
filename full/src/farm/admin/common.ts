/** 农场后台接口 · 公共环境读取。 */
import type { Env } from '../../types';

export function farmGuildId(env: Env): string {
  return String(env.GUILD_ID || '').trim();
}

export const FARM_SHOP_ID_RE = /^\d{6,25}$/;
export const FARM_SHOP_KEY = 'farm' as const;
export const FARM_SHOP_ITEM_TYPES = ['SEED', 'FARM_RECYCLE', 'FARM_TOOL', 'FARM_FOOD'] as const;

export function farmShopNumOrNull(value: unknown): number | null {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const number = parseInt(String(value), 10);
  return Number.isFinite(number) ? number : null;
}

export interface FarmShopCostInput {
  currency?: string;
  crop_id?: number;
  exhibit_key?: string;
  product_key?: string;
  quantity: number;
}
