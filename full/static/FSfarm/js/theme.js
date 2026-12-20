/** FS农场网页 · 土地主题、深色模式与农场背景样式。 */
import { getDisplay, state } from './state.js';
export const appliedThemeVars = new Set();

/** 深色模式（暖炭褐 + 琥珀 + 灰绿，无蓝紫）；覆盖白天土地主题变量，由 theme.js 以内联变量写入。 */
const DARK_THEME_VARS = {
  '--bg': '#14110e',
  '--bg-deep': '#0d0b09',
  '--paper': '#25211c',
  '--paper-soft': '#302a23',
  '--ink': '#f1e7d6',
  '--ink-soft': '#d8c9b2',
  '--muted': '#b5a48d',
  '--border': '#5c5040',
  '--line': '#473d32',
  '--brown': '#e0c79a',
  '--brown-dark': '#f6e9cf',
  '--terracotta': '#b3683d',
  '--terracotta-dark': '#8f4e2c',
  '--accent-strong': '#f0b97d',
  '--gold': '#d6a75b',
  '--gold-soft': '#4a3c25',
  '--green': '#9eb47e',
  '--green-dark': '#c0d3a0',
  '--green-soft': '#33402b',
  '--red': '#d77a64',
  '--shadow': '0 16px 38px rgba(0, 0, 0, 0.42)',
  '--page-tint': 'rgba(10, 8, 6, 0.74)',
  '--topbar-bg': 'rgba(37, 33, 28, 0.95)',
  '--input-bg': '#1d1a16',
  '--tab-bg': 'rgba(37, 33, 28, 0.86)',
  '--tile-bg': '#3a3328',
  '--btn-ink': '#fff7e6',
  '--nav-active-bg': '#d6b987',
  '--nav-active-ink': '#221a10',
  '--weather-bg': 'linear-gradient(100deg, #37312a, #2c2720)',
  '--notice-bg': '#3d3220',
  '--notice-border': '#7d6438',
  '--notice-ink': '#f3dfb4',
  '--track-bg': '#302a23',
  '--track-border': '#4e4335',
  '--track-start': '#9db47c',
  '--track-end': '#c0d3a0',
  '--danger-bg': '#7d3a2d',
  '--danger-border': '#a25845',
  '--danger-ink': '#ffede5',
  '--danger-hover': '#964838',
  '--danger-soft': '#4a2b25',
  '--danger-soft-border': '#84483a',
  '--danger-soft-ink': '#ffc3b5',
  '--toast-bg': '#e8d5ae',
  '--toast-ink': '#2a2218',
  '--toast-border': '#b59a6a',
  '--toast-error-bg': '#8d3e31',
  '--toast-error-border': '#c06a57',
  '--modal-backdrop': 'rgba(8, 7, 6, 0.68)',
  '--slab-bg': '#2c2822',
  '--slab-bg-soft': '#38322b',
  '--slab-bg-deep': '#221e19',
  '--slab-edge': '#0f0d0b',
  '--slab-shadow': 'rgba(0, 0, 0, 0.7)',
  '--slab-hi': 'rgba(255, 244, 218, 0.13)',
  '--slab-lo': 'rgba(0, 0, 0, 0.42)',
};

export function isDarkMode() {
  return !!state.preferences?.darkMode;
}

export function applyColorScheme() {
  const scheme = isDarkMode() ? 'dark' : 'light';
  if (document.documentElement.dataset.colorScheme !== scheme) document.documentElement.dataset.colorScheme = scheme;
}

export function applyLandTheme(landKey) {
  applyColorScheme();
  const land = state.bootstrap?.lands?.find((l) => l.key === landKey);
  const themes = getDisplay('themes', {}) || {};
  const theme = land?.theme || 'neutral';
  const baseVars = themes[theme] || themes.neutral || {};
  const vars = isDarkMode() ? { ...baseVars, ...DARK_THEME_VARS } : baseVars;
  const nextNames = new Set(Object.keys(vars));
  for (const name of appliedThemeVars) {
    if (!nextNames.has(name)) document.body.style.removeProperty(name);
  }
  for (const [name, value] of Object.entries(vars)) document.body.style.setProperty(name, String(value));
  appliedThemeVars.clear();
  for (const name of nextNames) appliedThemeVars.add(name);
  if (document.body.dataset.landTheme !== theme) document.body.dataset.landTheme = theme;
}
export function applyCurrentTheme() {
  if (state.view === 'reland' && state.relandPreviewKey) {
    applyLandTheme(state.relandPreviewKey);
    return;
  }
  if (state.view === 'visit' && state.visit?.host?.land?.key) {
    applyLandTheme(state.visit.host.land.key);
    return;
  }
  applyLandTheme(state.farm?.player?.land || '');
}

export function applyFarmBackground(key) {
  const backgrounds = getDisplay('assets.backgrounds', {}) || {};
  const raw = String(backgrounds[key] || backgrounds.default || '');
  if (!raw) return;
  const cssValue = raw.startsWith('url(') ? raw : `url("${raw.replace(/"/g, '\\"')}")`;
  document.documentElement.style.setProperty('--asset-background', cssValue);
}

export function applyCurrentBackground() {
  const visitHost = state.view === 'visit' && state.visit?.host?.player ? state.visit.host.player : null;
  const key = visitHost ? visitHost.backgroundKey : state.farm?.player?.backgroundKey;
  applyFarmBackground(key || '');
}
