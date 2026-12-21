/** FS农场后台配置 API 兼容入口：按配置项拆在 farm/admin/。 */
export { handleFarmCropList, handleFarmCropSave, handleFarmCropDelete } from '../farm/admin/crop-admin';
export { handleFarmWeatherGet, handleFarmWeatherSave } from '../farm/admin/weather-admin';
export { handleFarmGiantGet, handleFarmGiantSave } from '../farm/admin/giant-admin';
export { handleFarmVisitGet, handleFarmVisitSave } from '../farm/admin/visit-admin';
export { handleFarmTuningGet, handleFarmTuningSave } from '../farm/admin/tuning-admin';
export { handleFarmPropCropGet, handleFarmPropCropSave, handleFarmPropCropDelete } from '../farm/admin/prop-crop-admin';
export { handleFarmTaxGet, handleFarmTaxSave } from '../farm/admin/tax-admin';
export { handleFarmVatGet, handleFarmVatSave } from '../farm/admin/vat-admin';
export { handleFarmWorkshopAdminGet, handleFarmWorkshopAdminSave, handleFarmWorkshopAdminPlayer } from '../farm/admin/workshop-admin';
