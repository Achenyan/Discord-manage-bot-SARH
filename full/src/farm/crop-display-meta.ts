/** 兼容入口：作物显示映射由 crop-registry 单一注册表派生。 */
import { FARM_CROP_REGISTRY } from './crop-registry';
export const FARM_CROP_DISPLAY_META: Record<string, { key: string; row: number }> = Object.fromEntries(
  FARM_CROP_REGISTRY.map((c) => [c.name, { key: c.key, row: c.row }]),
);
