/** FS农场网页 · 后端显示字典、文案、图标与按钮片段。 */
import { getDisplay, state } from './state.js';
import { applyCurrentBackground } from './theme.js';
import { $$, esc, fmtNum } from './ui-base.js';
export function t(path, params = {}) {
  const template = getDisplay(path, '');
  if (typeof template !== 'string') return '';
  const out = template.replace(/\{(\w+)\}/g, (_m, key) => {
    const value = params[key];
    return value === undefined || value === null ? '' : String(value);
  });
  return out.replace(/\{\w+\}/g, '');
}
export function uiIcons() {
  return getDisplay('assets.icons', {}) || {};
}
export function applyStaticDisplay() {
  document.title = t('meta.title');
  $$('[data-ui]').forEach((el) => { el.textContent = t(el.dataset.ui); });
  $$('[data-ui-alt]').forEach((el) => { el.setAttribute('alt', t(el.dataset.uiAlt)); });
  $$('[data-ui-aria]').forEach((el) => { el.setAttribute('aria-label', t(el.dataset.uiAria)); });
  $$('[data-ui-placeholder]').forEach((el) => { el.setAttribute('placeholder', t(el.dataset.uiPlaceholder)); });
  $$('[data-ui-src]').forEach((el) => { el.setAttribute('src', getDisplay(el.dataset.uiSrc, '')); });
  $$('[data-ui-href]').forEach((el) => { el.setAttribute('href', getDisplay(el.dataset.uiHref, '')); });
  const images = getDisplay('assets.images', {}) || {};
  for (const [name, value] of Object.entries(images)) {
    if (String(name) === '--asset-background') continue;
    if (String(name).startsWith('--')) {
      const raw = String(value || '');
      const cssValue = raw.startsWith('url(') ? raw : `url("${raw.replace(/"/g, '\\"')}")`;
      document.documentElement.style.setProperty(name, cssValue);
    }
  }
  applyCurrentBackground();
}
export function syncDisplayFromBootstrap(boot) {
  if (boot && boot.display) state.display = boot.display;
  applyStaticDisplay();
}


export function realDuration(ms) {
  const v = Math.max(0, Number(ms) || 0);
  if (v <= 0) return t('weather.imminent');
  if (v >= 3600000) return t('weather.hours', { n: fmtNum(v / 3600000, 1) });
  if (v >= 60000) return t('weather.minutes', { n: Math.ceil(v / 60000) });
  return t('weather.seconds', { n: Math.max(1, Math.ceil(v / 1000)) });
}
export function cropName(cropId) {
  return state.bootstrap?.crops?.find((c) => c.id === cropId)?.name || cropId || t('errors.noCrop');
}
export function cropFruitName(cropId) {
  const c = state.bootstrap?.crops?.find((x) => x.id === cropId);
  return c?.fruitName || c?.name || cropId || t('errors.noCrop');
}
export function shopItemName(itemId) {
  return state.bootstrap?.shopItems?.find((i) => i.id === itemId)?.name || itemId || t('errors.unknownTool');
}
export function compostPctOf(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}
export function compostMultText(value) {
  return `×${fmtNum(value, 2)}`;
}
export function fruitIcon(cropId) {
  return state.bootstrap?.crops?.find((c) => c.id === cropId)?.fruitIcon || uiIcons().fruitFallback || '';
}
export function seedIcon(cropId) {
  return state.bootstrap?.crops?.find((c) => c.id === cropId)?.seedIcon || uiIcons().seedFallback || '';
}
export function toolIcon(itemId) {
  const item = state.bootstrap?.shopItems?.find((i) => String(i.id) === String(itemId));
  if (item?.icon) return item.icon;
  return uiIcons().normalFertilizer || '';
}
export function shopItemIcon(item) {
  if (!item) return uiIcons().normalFertilizer || '';
  if (item.icon) return item.icon;
  if (item.category === 'SEED') return seedIcon(item.cropId);
  if (item.category === 'FARM_TOOL') return toolIcon(item.id);
  if (item.category === 'FARM_FOOD') return uiIcons().fruitFallback || '';
  if (item.category === 'FARM_RECYCLE') return uiIcons().fruitFallback || '';
  return uiIcons().normalFertilizer || '';
}
export function iconButton({ actionAttr = 'data-action', action, item = '', crop = '', tier = '', icon, title, primary = false, small = false, disabled = false }) {
  const classes = `btn btn-icon${primary ? ' btn-primary' : ''}${small ? ' btn-sm' : ''}`;
  return `<button class="${classes}" type="button" ${actionAttr}="${esc(action)}"${item ? ` data-item="${esc(item)}"` : ''}${crop ? ` data-crop="${esc(crop)}"` : ''}${tier ? ` data-tier="${esc(tier)}"` : ''} title="${esc(title)}" aria-label="${esc(title)}"${disabled ? ' disabled' : ''}><img src="${esc(icon)}" alt="" /></button>`;
}
