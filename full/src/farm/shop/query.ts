/** 供销社 · 数量解析（x=完整订单数，all=最大可成交整数）。 */
export const FARM_SHOP_BULK_MAX_QUANTITY = 1_000_000;

export interface FarmShopOrderQuery {
  mode: 'all' | 'exact';
  quantity?: number;
}

export function parseFarmShopOrderQuery(raw: unknown): { ok: boolean; query?: FarmShopOrderQuery; error?: string } {
  if (typeof raw === 'number') {
    if (Number.isSafeInteger(raw) && raw > 0 && raw <= FARM_SHOP_BULK_MAX_QUANTITY) {
      return { ok: true, query: { mode: 'exact', quantity: raw } };
    }
    return { ok: false, error: `数量请输入1-${FARM_SHOP_BULK_MAX_QUANTITY}的正整数，或输入 all` };
  }
  const text = String(raw ?? '').trim();
  if (/^all$/i.test(text)) return { ok: true, query: { mode: 'all' } };
  if (!/^\d+$/.test(text)) return { ok: false, error: '数量请输入正整数，或输入 all（全部）' };
  const n = Number(text);
  if (!Number.isSafeInteger(n) || n <= 0 || n > FARM_SHOP_BULK_MAX_QUANTITY) {
    return { ok: false, error: `数量请输入1-${FARM_SHOP_BULK_MAX_QUANTITY}的正整数，或输入 all` };
  }
  return { ok: true, query: { mode: 'exact', quantity: n } };
}
