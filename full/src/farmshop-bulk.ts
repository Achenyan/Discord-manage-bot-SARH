/** 供销社批量入口兼容门面：与单次购买共用 farm/shop/orders.ts 的订单引擎。 */
export { FARM_SHOP_BULK_MAX_QUANTITY } from './farm/shop/query';
export type { FarmShopOrderQuery as FarmShopBulkQuery } from './farm/shop/query';
export { purchaseFarmShopBulk } from './farm/shop/orders';
export type { FarmShopOrderResult } from './farm/shop/orders';
export { resolveFarmShopQuickItem } from './farm/shop/quick-item';
export { parseFarmShopOrderQuery as parseFarmShopBulkQuery } from './farm/shop/query';
