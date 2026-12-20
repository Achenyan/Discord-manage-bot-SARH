/** FS农场商店后台 API 兼容入口：按查询、保存、维护拆在 farm/admin/。 */
export { handleFarmShopList } from '../farm/admin/shop-query';
export { handleFarmShopSave } from '../farm/admin/shop-save';
export { handleFarmShopDelete, handleFarmShopRestock, handleFarmShopReorder } from '../farm/admin/shop-maintenance';
