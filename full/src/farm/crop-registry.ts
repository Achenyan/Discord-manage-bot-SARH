/** FS农场 · 内置作物单一注册表：显示行号、图标、果实表情、背景、巨大化/展品路径均从这里派生。 */
export type FarmBackgroundKey = 'tomato' | 'watermelon' | 'cabbage';

export interface FarmCropRegistryEntry {
  key: string;
  name: string;
  row: number;
  iconSeed: string;
  iconFruit: string;
  fruitEmojiName: string;
  fruitEmojiId: string;
  aliases?: readonly string[];
  backgroundKey?: FarmBackgroundKey;
  backgroundPriority?: number;
  /** 没有独立 320×400 雕像图，直接使用 256×256 极巨化作物图作为展品回退 */
  gmaxStatueDirect?: boolean;
  /** 没有独立 320×400 金展品图，直接使用 256×256 金巨大化作物图作为展品回退 */
  goldenExhibitDirect?: boolean;
}

export const FARM_CROP_REGISTRY: readonly FarmCropRegistryEntry[] = [
  { key: 'wheat', name: '小麦', row: 0, iconSeed: 'wheat_01_seed.png', iconFruit: 'wheat_sheaf.png', fruitEmojiName: 'wheat_sheaf', fruitEmojiId: '1582618190851342460' },
  { key: 'watermelon', name: '西瓜', row: 1, iconSeed: 'watermelon_01_seed.png', iconFruit: 'watermelon.png', fruitEmojiName: 'watermelon', fruitEmojiId: '1582618188615524393', backgroundKey: 'watermelon', backgroundPriority: 1 },
  { key: 'tomato', name: '番茄', row: 2, iconSeed: 'tomato_01_seed.png', iconFruit: 'tomato_stack.png', fruitEmojiName: 'tomato_stack', fruitEmojiId: '1582618186090684466', backgroundKey: 'tomato', backgroundPriority: 0 },
  { key: 'cabbage', name: '大白菜', row: 3, iconSeed: 'cabbage_01_seed.png', iconFruit: 'cabbage.png', fruitEmojiName: 'cabbage', fruitEmojiId: '1582618183645532292', aliases: ['白菜'], backgroundKey: 'cabbage', backgroundPriority: 2 },
  { key: 'grape', name: '葡萄', row: 4, iconSeed: 'grape_01_seed.png', iconFruit: 'grape_fruiting.png', fruitEmojiName: 'grape_05_fruiting', fruitEmojiId: '1583211796372783255', gmaxStatueDirect: true, goldenExhibitDirect: true },
  { key: 'lemon', name: '柠檬', row: 5, iconSeed: 'lemon_01_seed.png', iconFruit: 'lemon_fruiting.png', fruitEmojiName: 'lemon_05_fruiting', fruitEmojiId: '1583211880737017976', gmaxStatueDirect: true, goldenExhibitDirect: true },
  { key: 'pumpkin', name: '南瓜', row: 6, iconSeed: 'pumpkin_01_seed.png', iconFruit: 'pumpkin_fruit.png', fruitEmojiName: 'pumpkin_fruit', fruitEmojiId: '1584219353564451039', gmaxStatueDirect: true, goldenExhibitDirect: true },
  { key: 'upland_rice', name: '旱稻', row: 7, iconSeed: 'upland_rice_01_seed.png', iconFruit: 'upland_rice_harvest.png', fruitEmojiName: '', fruitEmojiId: '', aliases: ['水稻'], gmaxStatueDirect: true, goldenExhibitDirect: true },
];

export const FARM_CROP_NAMES: readonly string[] = FARM_CROP_REGISTRY.map((c) => c.name);
export const FARM_CROP_NAME_TEXT = FARM_CROP_NAMES.join('/');
export const FARM_CROP_ROW_COUNT = FARM_CROP_REGISTRY.length;

export const FARM_BACKGROUND_PRIORITY_KEYS: readonly FarmBackgroundKey[] = [...FARM_CROP_REGISTRY]
  .filter((c): c is FarmCropRegistryEntry & { backgroundKey: FarmBackgroundKey; backgroundPriority: number } => !!c.backgroundKey && Number.isFinite(c.backgroundPriority))
  .sort((a, b) => a.backgroundPriority - b.backgroundPriority)
  .map((c) => c.backgroundKey);

export function getFarmCropRegistryByName(raw: unknown): FarmCropRegistryEntry | null {
  const name = String(raw ?? '').trim();
  if (!name) return null;
  return FARM_CROP_REGISTRY.find((c) => c.name === name) || null;
}

export function getFarmCropRegistryByKey(raw: unknown): FarmCropRegistryEntry | null {
  const key = String(raw ?? '').trim();
  if (!key) return null;
  return FARM_CROP_REGISTRY.find((c) => c.key === key) || null;
}

export function resolveFarmCropName(raw: unknown): string {
  const text = String(raw ?? '').trim();
  if (!text) return '';
  const direct = getFarmCropRegistryByName(text);
  if (direct) return direct.name;
  const aliased = FARM_CROP_REGISTRY.find((c) => c.aliases?.includes(text));
  return aliased?.name || '';
}

export function farmCropNameForBackgroundKey(key: unknown): string {
  const k = String(key ?? '').trim();
  return FARM_CROP_REGISTRY.find((c) => c.backgroundKey === k)?.name || '';
}

export function gmaxCropImagePath(key: unknown): string {
  const entry = getFarmCropRegistryByKey(key) || FARM_CROP_REGISTRY[0];
  return `/FSfarm/assets/gigantamax/gigantamax_${entry.key}.png`;
}

export function gmaxStatueImagePath(base: 'yellow' | 'red' | 'black', key: unknown): string {
  const entry = getFarmCropRegistryByKey(key) || FARM_CROP_REGISTRY[0];
  const color = base === 'red' || base === 'black' ? base : 'yellow';
  if (entry.gmaxStatueDirect) return `/FSfarm/assets/gigantamax/gigantamax_${entry.key}.png`;
  return `/FSfarm/assets/gigantamax/statues/gigantamax_statue_${color}_${entry.key}.png`;
}

export function goldenExhibitImagePath(base: 'yellow' | 'red' | 'black', key: unknown): string {
  const entry = getFarmCropRegistryByKey(key) || FARM_CROP_REGISTRY[0];
  const color = base === 'red' || base === 'black' ? base : 'yellow';
  if (entry.goldenExhibitDirect) return `/FSfarm/assets/farm/golden_giant_${entry.key}.png`;
  return `/FSfarm/assets/exhibits/exhibit_${color}_${entry.key}.png`;
}
