/** FS农场网页 · 展品与可选收藏视图。 */
import { t } from './display.js';
import { state } from './state.js';
import { $, esc } from './ui-base.js';
export function exhibitCardHtml(exhibit) {
  if (!exhibit || !exhibit.image) return '';
  const title = exhibit.title || t('farm.exhibit.title');
  const alt = exhibit.alt || title;
  return `<div class="exhibit-card">
    <div class="exhibit-card-head"><h3>${esc(title)}</h3></div>
    <div class="exhibit-frame"><img class="exhibit-image" src="${esc(exhibit.image)}" alt="${esc(alt)}" loading="lazy" /></div>
  </div>`;
}

export function renderVisitExhibit(exhibit) {
  const container = $('#visitExhibit');
  if (!container) return;
  if (!exhibit || !exhibit.image) {
    container.hidden = true;
    container.innerHTML = '';
    return;
  }
  container.hidden = false;
  container.innerHTML = exhibitCardHtml(exhibit);
}

export function renderFarmExhibitPanel() {
  const panel = $('#farmExhibit');
  if (!panel) return;
  if (!state.farm || !state.farm.player?.land) {
    panel.hidden = true;
    panel.innerHTML = '';
    return;
  }
  const player = state.farm.player;
  const exhibit = state.farm.exhibit;
  const statues = (Array.isArray(player.statues) ? player.statues : []).filter((s) => Number(s.quantity) > 0);
  const currentKey = String(player.exhibitKey || exhibit?.key || '');
  let html = exhibitCardHtml(exhibit);
  html += '<div class="exhibit-collection">';
  html += `<div class="exhibit-collection-title">${esc(t('farm.exhibit.collectionTitle'))}</div>`;
  if (!statues.length) {
    html += `<p class="exhibit-empty">${esc(t('farm.exhibit.empty'))}</p>`;
  } else {
    html += `<ul class="exhibit-list">${statues.map((s) => {
      const current = String(s.key) === currentKey;
      return `<li class="exhibit-item${current ? ' is-current' : ''}">
        <span class="exhibit-item-name">${esc(s.name)}</span>
        <span class="exhibit-item-count">${esc(t('farm.exhibit.owned', { quantity: s.quantity }))}</span>
        <button class="btn btn-sm${current ? '' : ' btn-primary'}" type="button" data-exhibit-show="${esc(s.key)}" aria-label="${esc(t('farm.exhibit.showAria', { name: s.name }))}" ${current ? 'disabled' : ''}>${esc(t(current ? 'farm.exhibit.shown' : 'farm.exhibit.show'))}</button>
      </li>`;
    }).join('')}</ul>`;
  }
  if (exhibit && exhibit.key) {
    html += `<div class="btn-row exhibit-clear-row"><button class="btn btn-ghost btn-sm" type="button" data-exhibit-clear aria-label="${esc(t('farm.exhibit.clearAria'))}">${esc(t('farm.exhibit.clear'))}</button></div>`;
  }
  html += `<p class="exhibit-recipe">${esc(t('farm.exhibit.recipeHint'))}</p></div>`;
  const tvOptions = (Array.isArray(player.exhibitOptions) ? player.exhibitOptions : []).filter((o) => o.kind === 'tv' && Number(o.quantity) > 0);
  if (tvOptions.length) {
    html += `<div class="exhibit-collection tv-collection">`;
    html += `<div class="exhibit-collection-title">${esc(t('farm.exhibit.tvTitle'))}</div>`;
    html += `<ul class="exhibit-list">${tvOptions.map((o) => {
      const current = String(o.key) === currentKey;
      return `<li class="exhibit-item${current ? ' is-current' : ''}">
        <img class="tv-exhibit-img" src="${esc(o.image || '')}" alt="${esc(o.name || '')}" loading="lazy" />
        <span class="exhibit-item-name">${esc(o.name || '')}</span>
        <span class="exhibit-item-count">${esc(t('farm.exhibit.owned', { quantity: o.quantity }))}</span>
        <button class="btn btn-sm${current ? '' : ' btn-primary'}" type="button" data-exhibit-show="${esc(o.key)}" aria-label="${esc(t('farm.exhibit.showAria', { name: o.name }))}" ${current ? 'disabled' : ''}>${esc(t(current ? 'farm.exhibit.shown' : 'farm.exhibit.show'))}</button>
      </li>`;
    }).join('')}</ul></div>`;
  }
  const gigantamaxStatues = (Array.isArray(player.gigantamaxStatues) ? player.gigantamaxStatues : []).filter((s) => Number(s.quantity) > 0);
  html += '<div class="exhibit-collection gigantamax-collection">';
  html += `<div class="exhibit-collection-title">${esc(t('farm.gigantamax.collectionTitle'))}</div>`;
  if (!gigantamaxStatues.length) {
    html += `<p class="exhibit-empty">${esc(t('farm.gigantamax.empty'))}</p>`;
  } else {
    html += `<ul class="exhibit-list gigantamax-statue-list">${gigantamaxStatues.map((s) => {
      const showKey = String(s.exhibitKey || `gmax:${s.key}`);
      const current = showKey === currentKey;
      return `<li class="exhibit-item gigantamax-statue-item${current ? ' is-current' : ''}">
      <img class="gigantamax-statue-img" src="${esc(s.image || '')}" alt="${esc(s.name || '')}" loading="lazy" />
      <span class="exhibit-item-name">${esc(s.name || '')}</span>
      <span class="exhibit-item-count">${esc(t('farm.gigantamax.statueOwned', { quantity: s.quantity }))}</span>
      <button class="btn btn-sm${current ? '' : ' btn-primary'}" type="button" data-exhibit-show="${esc(showKey)}" aria-label="${esc(t('farm.exhibit.showAria', { name: s.name }))}" ${current ? 'disabled' : ''}>${esc(t(current ? 'farm.exhibit.shown' : 'farm.exhibit.show'))}</button>
    </li>`;
    }).join('')}</ul>`;
  }
  html += '</div>';
  panel.hidden = false;
  panel.setAttribute('aria-label', t('farm.exhibit.sectionAria'));
  panel.innerHTML = html;
}
