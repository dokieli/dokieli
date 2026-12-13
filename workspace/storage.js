/*!
Copyright 2012-2026 Sarven Capadisli <https://csarven.ca/>
Copyright 2023-2026 Virginia Balseiro <https://virginiabalseiro.com/>

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
*/

import rdf from 'rdf-ext';
import { allows, parseWacAllow } from '@dokieli/web-access-control';
import Config from '../src/config.js';
import { i18n } from '../src/i18n.js';
import { getGraphTypes, getResourceGraph } from '../src/graph.js';
import { createContainer, errorKeyFor } from '../src/ui/resourceBrowser.js';
import { Icon } from '../src/ui/icons.js';
import { forceTrailingSlash } from '../src/uri.js';
import { generateAttributeId } from '../src/util.js';
import { htmlEncode, sanitizeInsertAdjacentHTML } from '../src/utils/sanitization.js';
import { accountOf, disconnectStorage, getRoots, isForge, openedURL, storageLabel, storageURL } from './storages.js';

const ns = Config.ns;
const PosixSize = rdf.namedNode('http://www.w3.org/ns/posix/stat#size');
const PosixModified = rdf.namedNode('http://www.w3.org/ns/posix/stat#mtime');
const LayoutKey = 'dokieli:storage-layout';
const SortKey = 'dokieli:storage-sort';
const Sorts = ['name', 'modified', 'size'];

const Kinds = [
  { kind: 'image', icon: 'fa-image', pattern: /\.(avif|bmp|gif|ico|jpe?g|png|svg|webp)$/i, type: /^image\// },
  { kind: 'video', icon: 'fa-video', pattern: /\.(avi|m4v|mkv|mov|mp4|ogv|webm)$/i, type: /^video\// },
  { kind: 'audio', icon: 'fa-music', pattern: /\.(aac|flac|m4a|mp3|oga|ogg|opus|wav)$/i, type: /^audio\// },
  { kind: 'data', icon: 'fa-table', pattern: /\.(csv|jsonld|n3|nq|nt|rdf|trig|tsv|ttl)$/i, type: /^(text\/(csv|turtle|n3)|application\/(ld\+json|n-triples|n-quads|trig|rdf\+xml))/ },
  { kind: 'code', icon: 'fa-code', pattern: /\.(css|js|json|mjs)$/i, type: /^(text\/(css|javascript)|application\/(json|javascript))/ },
];

const state = {
  url: '',
  items: [],
  selected: '',
  writable: false,
  forge: false,
  token: 0,
  thumbnails: [],
  folder: {},
  failed: false,
  selecting: false,
  checked: new Set(),
  selection: [],
};

export function initStorage() {
  const view = document.getElementById('storages-view');
  if (!view) return;

  view.querySelector(`#storage-layout input[value="${readLayout()}"]`).checked = true;
  view.querySelector('#storage-sort').value = readSort();
  view.querySelector('#storage-layout').addEventListener('change', e => {
    const key = e.target.id === 'storage-sort' ? SortKey : LayoutKey;
    try { localStorage.setItem(key, e.target.value); } catch {}
    if (key !== SortKey) return;
    state.items = sortItems(state.items);
    showItems();
    document.querySelectorAll('#storage-listing button[value]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.value === state.selected));
    });
  });

  view.querySelector('#storage-filter').addEventListener('input', filterItems);

  const selectButton = view.querySelector('#storage-actions .select');
  sanitizeInsertAdjacentHTML(selectButton, 'afterbegin', `${Icon['.fas.fa-square-check']} `);
  selectButton.addEventListener('click', () => {
    setSelecting(!state.selecting);
    showDetails();
  });

  const items = view.querySelector('#storage-listing ul');
  items.addEventListener('click', e => {
    if (state.selecting) {
      const li = e.target.closest('li');
      if (!li || e.target.matches('input[type="checkbox"]')) return;
      e.preventDefault();
      const box = li.querySelector(':scope > input[type="checkbox"]');
      box.checked = !box.checked;
      check(box);
      return;
    }
    const button = e.target.closest('button[value]');
    if (button) select(button.value);
  });
  items.addEventListener('change', e => {
    if (e.target.matches('input[type="checkbox"]')) check(e.target);
  });
  items.addEventListener('dblclick', e => {
    if (state.selecting) return;
    const button = e.target.closest('button[value]');
    if (button) window.open(button.value, '_blank', 'noopener');
  });

  view.querySelector('#storage-details').addEventListener('click', onDetailsAction);
  initCreateFolder(view);
  initUpload(view);

  document.addEventListener('dokieli:location', () => {
    if (document.body.dataset.view === 'storages') showLocation();
  });
  document.addEventListener('dokieli:auth-ready', () => showStorage({ force: true }));
  document.addEventListener('dokieli:storages', markStorage);
  showStorage();
}

function showStorage({ force = false } = {}) {
  const view = document.getElementById('storages-view');
  const signedIn = !!Config.User.IRI;
  view.querySelector(':scope > div > p[data-i18n="storage.signed-out"]').hidden = signedIn;
  view.querySelectorAll('#storage-location, form.view-search, #storage-layout, #storage-listing').forEach(node => { node.hidden = !signedIn; });
  if (!signedIn) {
    view.querySelector('#storage-actions').hidden = true;
    return;
  }
  showLocation({ force });
}

function locationFromAddress() {
  const url = openedURL(window.location.hash);
  return /^https?:\/\//.test(url || '') ? url : getRoots()[0] || '';
}

function nameOf(url) {
  const parts = new URL(url).pathname.split('/').filter(Boolean);
  return parts.length ? decodeURIComponent(parts[parts.length - 1]) : new URL(url).host;
}

function rootOf(url) {
  return getRoots().filter(root => url.startsWith(root)).sort((a, b) => b.length - a.length)[0] || new URL(url).origin + '/';
}

async function listContainer(url, options = {}) {
  if (isForge(url)) {
    const entries = await Config.Storage.backend('gitforge').list(url);
    return {
      writable: false,
      items: entries.map(entry => ({ url: entry.url, name: entry.name, container: entry.type === 'dir' })),
    };
  }

  const { graph, response } = await getResourceGraph(url, { 'Accept': 'text/turtle, application/ld+json' }, { noProxy: true, ...options });
  const wacAllow = response?.headers?.get('wac-allow') || '';
  const self = graph.node(rdf.namedNode(url));
  const items = self.out(ns.ldp.contains).values.map(value => {
    const node = graph.node(rdf.namedNode(value));
    const types = getGraphTypes(node);
    return {
      url: value,
      name: nameOf(value),
      container: value.endsWith('/') || types.includes(ns.ldp.Container.value) || types.includes(ns.ldp.BasicContainer.value),
      size: sizeOf(node),
      modified: modifiedOf(node),
    };
  });
  const created = self.out(ns.dcterms.created).value;
  return {
    writable: wacAllow ? allows(parseWacAllow(wacAllow), 'Write') || allows(parseWacAllow(wacAllow), 'Append') : true,
    items,
    folder: {
      wacAllow,
      created: created ? new Date(created) : undefined,
      modified: modifiedOf(self) || dateOf(response?.headers?.get('last-modified')),
    },
  };
}

function dateOf(value) {
  const date = value ? new Date(value) : undefined;
  return date && !isNaN(date) ? date : undefined;
}

function sizeOf(node) {
  const size = Number(node.out(PosixSize).value);
  return Number.isFinite(size) ? size : undefined;
}

function modifiedOf(node) {
  const modified = dateOf(node.out(ns.dcterms.modified).value);
  if (modified) return modified;
  const mtime = Number(node.out(PosixModified).value);
  return Number.isFinite(mtime) ? new Date(mtime * 1000) : undefined;
}

function accessOf(wacAllow) {
  if (!wacAllow) return {};
  const groups = parseWacAllow(wacAllow);
  return { visibility: groups.public?.has('Read') ? 'public' : 'private', control: allows(groups, 'Control') };
}

function sortItems(items) {
  const sort = readSort();
  const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
  const byValue = key => (a, b) => (b[key] ?? -Infinity) - (a[key] ?? -Infinity);
  return items.sort((a, b) => (b.container - a.container)
    || (sort === 'modified' ? byValue('modified')(a, b) : 0)
    || (sort === 'size' && !a.container ? byValue('size')(a, b) : 0)
    || byName(a, b));
}

function markStorage() {
  const root = state.url ? rootOf(state.url) : '';
  document.querySelectorAll('#workspace-nav a[href$="#storages"] + ul a[href]').forEach((a) => {
    const url = openedURL(new URL(a.href).hash);
    if (url && url === root) a.setAttribute('aria-current', 'location');
    else a.removeAttribute('aria-current');
  });
}

async function showLocation({ force = false } = {}) {
  const url = locationFromAddress();
  const view = document.getElementById('storages-view');
  if (!url) {
    setStatus(i18n.t('storage.no-storage.textContent'));
    return;
  }
  if (!force && url === state.url && state.items.length && !state.failed) return;

  const token = ++state.token;
  state.url = url;
  state.selected = '';
  state.folder = {};
  state.failed = false;
  state.writable = false;
  setSelecting(false);
  state.forge = isForge(url);
  showActions({ loading: true });
  view.querySelector('#storage-within').value = url;
  view.querySelector('#storage-filter').value = '';
  showBreadcrumbs();
  markStorage();
  state.items = [];
  document.getElementById('storage-details').hidden = true;
  revokeThumbnails();
  view.querySelector('#storage-listing ul').replaceChildren();
  setStatus(`${Icon['.fas.fa-circle-notch.fa-spin.fa-fw']} ${htmlEncode(i18n.t('browser.loading.textContent'))}`);

  try {
    const { items, writable, folder } = await listContainer(url, { noCache: true });
    if (token !== state.token) return;
    state.items = sortItems(items);
    state.writable = writable && !state.forge;
    state.folder = folder || {};
    showItems();
    showDetails();
  }
  catch (error) {
    if (token !== state.token) return;
    state.items = [];
    state.writable = false;
    state.failed = true;
    const status = error?.response?.status ?? error?.status ?? 0;
    setStatus(htmlEncode(i18n.t(`browser.error.${errorKeyFor(status)}.p.textContent`)), 'error');
  }
  showActions();
}

function showBreadcrumbs() {
  const list = document.querySelector('#storage-location ol');
  const root = rootOf(state.url);
  const crumbs = [{ url: root, label: storageLabel(root) }];
  let path = root;
  state.url.slice(root.length).split('/').filter(Boolean).forEach(part => {
    path += part + '/';
    crumbs.push({ url: path, label: decodeURIComponent(part) });
  });
  list.replaceChildren();
  sanitizeInsertAdjacentHTML(list, 'beforeend', crumbs.map((crumb, i) => {
    const label = htmlEncode(crumb.label);
    return i === crumbs.length - 1
      ? `<li><span aria-current="location">${label}</span></li>`
      : `<li><a href="${htmlEncode(storageURL(crumb.url), { mode: 'attribute' })}">${label}</a></li>`;
  }).join(''));

  const name = crumbs[crumbs.length - 1].label;
  document.querySelector('#storage-listing h2').textContent = name;
  const drop = document.querySelector('#storage-listing p:not([role])');
  drop.replaceChildren();
  sanitizeInsertAdjacentHTML(drop, 'beforeend', i18n.t('storage.drop.p.textContent', { folder: `<strong>${htmlEncode(name)}</strong>`, interpolation: { escapeValue: false } }));
}

function showActions({ loading = false } = {}) {
  const view = document.getElementById('storages-view');
  const actions = view.querySelector('#storage-actions');
  actions.hidden = false;
  const title = state.writable || loading ? '' : i18n.t('storage.not-writable.textContent');
  actions.querySelectorAll('button:not(.select)').forEach((button) => {
    button.disabled = !state.writable;
    if (title) button.title = title;
    else button.removeAttribute('title');
  });
  actions.querySelector('.select').disabled = loading || state.failed || !state.items.length;
  view.querySelector('#storage-listing p:not([role])').hidden = !state.writable;
  if (!state.writable) view.querySelector('#storage-create-folder').hidden = true;
}

function setStatus(html, type) {
  const status = document.querySelector('#storage-listing p[role="status"]');
  status.classList.toggle('error', type === 'error');
  status.replaceChildren();
  if (html) sanitizeInsertAdjacentHTML(status, 'beforeend', html);
  status.hidden = !html;
}

function kindOf(name, type) {
  return Kinds.find(k => (type && k.type.test(type)) || k.pattern.test(name));
}

function formatSize(bytes) {
  if (!Number.isFinite(bytes)) return '';
  const units = ['byte', 'kilobyte', 'megabyte', 'gigabyte'];
  let i = 0;
  let value = bytes;
  while (value >= 1000 && i < units.length - 1) {
    value /= 1000;
    i++;
  }
  return new Intl.NumberFormat(Config.User.UI.Language, { style: 'unit', unit: units[i], unitDisplay: i ? 'short' : 'long', maximumFractionDigits: value < 10 && i ? 1 : 0 }).format(value);
}

function formatDate(date) {
  if (!(date instanceof Date) || isNaN(date)) return '';
  return new Intl.DateTimeFormat(Config.User.UI.Language, { dateStyle: 'medium' }).format(date);
}

function itemHTML(item) {
  const url = htmlEncode(item.url, { mode: 'attribute' });
  const name = htmlEncode(item.name);
  const size = formatSize(item.size);
  const date = formatDate(item.modified);
  const meta = (size ? `<data value="${item.size}">${htmlEncode(size)}</data>` : '') + (date ? `<time datetime="${item.modified.toISOString()}">${htmlEncode(date)}</time>` : '');
  const kind = item.container ? { kind: 'folder', icon: 'fa-folder' } : (kindOf(item.name) || { kind: 'file', icon: 'fa-file' });
  const thumb = `<span data-kind="${kind.kind}"><i class="fas ${kind.icon}"></i></span>`;
  const label = `${thumb}<span>${name}</span>${meta}`;
  const box = `<input aria-label="${htmlEncode(i18n.t('storage.select.item.aria-label', { name: item.name, interpolation: { escapeValue: false } }), { mode: 'attribute' })}"${state.checked.has(item.url) ? ' checked=""' : ''} type="checkbox" value="${url}" />`;
  return item.container
    ? `<li>${box}<a href="${htmlEncode(storageURL(item.url), { mode: 'attribute' })}">${label}</a></li>`
    : `<li>${box}<button aria-pressed="false" type="button" value="${url}">${label}</button></li>`;
}

function showItems() {
  const list = document.querySelector('#storage-listing ul');
  list.replaceChildren();
  if (!state.items.length) {
    setStatus(htmlEncode(i18n.t('storage.empty.textContent')));
    return;
  }
  setStatus('');
  sanitizeInsertAdjacentHTML(list, 'beforeend', state.items.map(itemHTML).join(''));
  filterItems();
  if (!state.forge) showThumbnails(list);
}

function showThumbnails(list) {
  const token = state.token;
  list.querySelectorAll('button[value]').forEach(button => {
    const thumb = button.querySelector('[data-kind="image"]');
    if (!thumb) return;
    loadImage(button.value).then(src => {
      if (!src || token !== state.token) return;
      state.thumbnails.push(src);
      const img = document.createElement('img');
      img.alt = '';
      img.addEventListener('load', () => thumb.replaceChildren(img), { once: true });
      img.src = src;
    });
  });
}

async function loadImage(url) {
  try {
    const response = await Config.Storage.get(url, { 'Accept': 'image/*' });
    const blob = await response.blob();
    return blob.type.startsWith('image/') ? URL.createObjectURL(blob) : null;
  }
  catch {
    return null;
  }
}

function revokeThumbnails() {
  state.thumbnails.forEach(src => URL.revokeObjectURL(src));
  state.thumbnails = [];
}

function filterItems() {
  const query = document.getElementById('storage-filter').value.trim().toLowerCase();
  const items = document.querySelectorAll('#storage-listing ul > li');
  let shown = 0;
  items.forEach(li => {
    li.hidden = !!query && !li.querySelector('span + span').textContent.toLowerCase().includes(query);
    if (!li.hidden) shown++;
  });
  if (state.items.length) {
    setStatus(shown ? '' : htmlEncode(i18n.t('storage.no-match.textContent')));
  }
}

function readSort() {
  try {
    const sort = localStorage.getItem(SortKey);
    return Sorts.includes(sort) ? sort : 'name';
  }
  catch { return 'name'; }
}

function readLayout() {
  try { return localStorage.getItem(LayoutKey) === 'list' ? 'list' : 'grid'; }
  catch { return 'grid'; }
}

function setSelecting(on) {
  state.selecting = on;
  state.checked.clear();
  state.selection = [];
  document.querySelector('#storage-actions .select')?.setAttribute('aria-pressed', String(on));
  document.querySelectorAll('#storage-listing li > input[type="checkbox"]').forEach((box) => { box.checked = false; });
  if (!on) return;
  state.selected = '';
  document.querySelectorAll('#storage-listing button[value]').forEach((button) => { button.setAttribute('aria-pressed', 'false'); });
}

function check(box) {
  if (box.checked) state.checked.add(box.value);
  else state.checked.delete(box.value);
  showDetails();
}

function select(url) {
  state.selected = state.selected === url ? '' : url;
  document.querySelectorAll('#storage-listing button[value]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.value === state.selected));
  });
  showDetails();
}

function actionHTML(className, icon, key) {
  return `<li><button class="${className}" type="button">${Icon[icon]} ${htmlEncode(i18n.t(key))}</button></li>`;
}

function rowsHTML(rows) {
  return rows.filter(([, value]) => value instanceof Date ? !isNaN(value) : value !== undefined && value !== '')
    .map(([key, value]) => `<dt>${htmlEncode(i18n.t(`storage.details.${key}.dt.textContent`))}</dt><dd>${value instanceof Date ? `<time datetime="${value.toISOString()}">${htmlEncode(formatDate(value))}</time>` : htmlEncode(value)}</dd>`).join('');
}

function resetDetails(aside) {
  aside.querySelectorAll(':scope > figure, :scope > p').forEach(node => node.remove());
  aside.querySelector('dl').replaceChildren();
  aside.querySelector('ul').replaceChildren();
}

function showDetails() {
  const aside = document.getElementById('storage-details');
  resetDetails(aside);
  aside.hidden = !state.url || state.failed;
  if (aside.hidden) return;
  if (state.selecting && state.checked.size) return showSelectionDetails(aside);
  return state.selected ? showFileDetails(aside, state.selected) : showFolderDetails(aside);
}

async function showSelectionDetails(aside) {
  const selected = state.items.filter(item => state.checked.has(item.url));
  const key = selected.map(item => item.url).join('\n');
  document.getElementById('storage-details-label').textContent = i18n.t('storage.details.selected.textContent', { count: selected.length });
  sanitizeInsertAdjacentHTML(aside.querySelector('dl'), 'beforeend', `<dt>${htmlEncode(i18n.t('storage.details.items.dt.textContent'))}</dt>${selected.map(item => `<dd>${htmlEncode(item.name)}</dd>`).join('')}`);
  if (state.forge) return;

  const checks = await Promise.all(selected.map(async (item) => {
    try {
      if (item.container) {
        const { folder } = await listContainer(item.url, { noCache: true });
        return { url: item.url, wacAllow: folder?.wacAllow || '' };
      }
      const response = await Config.Storage.head(item.url);
      return { url: item.url, wacAllow: response.headers.get('wac-allow') || '' };
    }
    catch {
      return { url: item.url, wacAllow: '' };
    }
  }));
  if (!state.selecting || [...state.items.filter(item => state.checked.has(item.url))].map(item => item.url).join('\n') !== key) return;
  state.selection = checks;

  const actions = [];
  if (checks.every(c => accessOf(c.wacAllow).control)) actions.push(actionHTML('permissions', '.fas.fa-user-lock', 'storage.details.permissions.button.textContent'));
  if (state.writable) actions.push(actionHTML('delete', '.fas.fa-trash-alt', 'storage.details.delete.button.textContent'));
  const list = aside.querySelector('ul');
  list.replaceChildren();
  aside.querySelectorAll(':scope > p').forEach(node => node.remove());
  sanitizeInsertAdjacentHTML(list, 'beforeend', actions.join(''));
}

async function onSelectionAction(button) {
  const urls = state.selection.map(c => c.url);
  if (button.classList.contains('permissions')) {
    openPermissions(button, urls, state.selection.map(c => c.wacAllow));
    return;
  }
  if (!button.classList.contains('delete')) return;
  if (!window.confirm(i18n.t('storage.details.delete-selection-confirm.textContent', { count: urls.length }))) return;
  deleteItems(urls, button);
}

function statusOf(error) {
  return error?.response?.status ?? error?.status ?? 0;
}

export async function deleteResource(url) {
  const failed = [];

  if (url.endsWith('/')) {
    let items;
    try {
      ({ items } = await listContainer(url, { noCache: true }));
    }
    catch (error) {
      const status = statusOf(error);
      return status === 404 ? [] : [{ url, status }];
    }
    for (const childFailed of await Promise.all(items.map(item => deleteResource(item.url)))) {
      failed.push(...childFailed);
    }
    // Survivors inside: don't attempt this container (the server would 409); list it as a folder that remains
    if (failed.length) return [...failed, { url, status: 'contains' }];
  }

  try {
    await Config.Storage.delete(url);
  }
  catch (error) {
    const status = statusOf(error);
    if (status !== 404) failed.push({ url, status });
  }
  return failed;
}

async function deleteItems(urls, button) {
  const folder = state.url;
  button.disabled = true;
  const results = await Promise.all(urls.map(url => deleteResource(url)));
  if (state.url !== folder) return;

  const deleted = urls.filter((_, i) => !results[i].length);
  state.items = state.items.filter(item => !deleted.includes(item.url));
  if (deleted.includes(state.selected)) state.selected = '';
  setSelecting(false);
  showItems();
  showDetails();
  showActions();

  showDeleteFailures(results.flat());
}

function deleteFailureReason(status) {
  switch (status) {
    case 'contains': return 'contains';
    case 403: return 'forbidden';
    case 401: return 'auth';
    case 409: return 'conflict';
    default: return 'other';
  }
}

function showDeleteFailures(failures) {
  if (!failures.length) return;

  const groups = new Map();
  failures.forEach(({ url, status }) => {
    const reason = deleteFailureReason(status);
    if (!groups.has(reason)) groups.set(reason, []);
    groups.get(reason).push(url);
  });

  const sections = [...groups].map(([reason, urls]) => {
    const intro = htmlEncode(i18n.t(`storage.details.delete-failed.${reason}.p.textContent`));
    const items = urls.map(url => `<li>${htmlEncode(decodeURIComponent(url.replace(rootOf(url), '')))}</li>`).join('');
    return `<p>${intro}</p><ul>${items}</ul>`;
  }).join('');

  const summary = htmlEncode(i18n.t('storage.details.delete-failed.summary.textContent'));
  const details = document.getElementById('storage-details');
  details.hidden = false;
  sanitizeInsertAdjacentHTML(details, 'beforeend', `<details open role="alert"><summary>${summary}</summary>${sections}</details>`);
}

function showFolderDetails(aside) {
  const url = state.url;
  const root = rootOf(url);
  document.getElementById('storage-details-label').textContent = url === root ? storageLabel(root) : nameOf(url);

  const folders = state.items.filter(item => item.container).length;
  const files = state.items.length - folders;
  const sizes = state.items.filter(item => !item.container && item.size !== undefined);
  const access = accessOf(state.folder.wacAllow);
  sanitizeInsertAdjacentHTML(aside.querySelector('dl'), 'beforeend', rowsHTML([
    ['type', i18n.t('storage.details.folder.textContent')],
    ['folders', state.forge && !state.items.length ? undefined : String(folders)],
    ['files', state.forge && !state.items.length ? undefined : String(files)],
    ['size', sizes.length ? formatSize(sizes.reduce((total, item) => total + item.size, 0)) : undefined],
    ['created', state.folder.created],
    ['modified', state.folder.modified],
    ['access', access.visibility && i18n.t(`storage.details.access.${access.visibility}.textContent`)],
  ]));

  const actions = [];
  if (access.control) actions.push(actionHTML('permissions', '.fas.fa-user-lock', 'storage.details.permissions.button.textContent'));
  actions.push(actionHTML('copy-link', '.fas.fa-link', 'storage.details.copy-link.button.textContent'));
  if (state.writable && url !== root) actions.push(actionHTML('delete', '.fas.fa-trash-alt', 'storage.details.delete.button.textContent'));
  if (url === root && accountOf(root)) actions.push(actionHTML('disconnect delete', '.fas.fa-times', 'storage.details.disconnect.button.textContent'));
  sanitizeInsertAdjacentHTML(aside.querySelector('ul'), 'beforeend', actions.join(''));
}

async function showFileDetails(aside, url) {
  const item = state.items.find(i => i.url === url);
  document.getElementById('storage-details-label').textContent = item?.name || nameOf(url);

  const details = {
    size: formatSize(item?.size),
    modified: item?.modified,
  };
  let kind = kindOf(item?.name || '');
  let access = {};
  if (!state.forge) {
    try {
      const response = await Config.Storage.head(url);
      if (state.selected !== url) return;
      details.type = (response.headers.get('content-type') || '').split(';')[0].trim();
      details.size ||= formatSize(Number(response.headers.get('content-length')) || undefined);
      details.modified ||= dateOf(response.headers.get('last-modified'));
      details.wacAllow = response.headers.get('wac-allow') || '';
      access = accessOf(details.wacAllow);
      kind = kindOf(item?.name || '', details.type);
    }
    catch {
      if (state.selected !== url) return;
    }
  }

  sanitizeInsertAdjacentHTML(aside.querySelector('dl'), 'beforeend', rowsHTML([
    ['type', details.type],
    ['size', details.size],
    ['modified', details.modified],
    ['access', access.visibility && i18n.t(`storage.details.access.${access.visibility}.textContent`)],
  ]));

  const actions = [
    `<li><a class="open" href="${htmlEncode(url, { mode: 'attribute' })}" rel="noopener" target="_blank">${Icon['.fas.fa-external-link-alt']} ${htmlEncode(i18n.t('storage.details.open.a.textContent'))}</a></li>`,
  ];
  if (access.control) actions.push(actionHTML('permissions', '.fas.fa-user-lock', 'storage.details.permissions.button.textContent'));
  actions.push(actionHTML('copy-link', '.fas.fa-link', 'storage.details.copy-link.button.textContent'));
  if (!state.forge) actions.push(actionHTML('download', '.fas.fa-download', 'storage.details.download.button.textContent'));
  if (state.writable) actions.push(actionHTML('delete', '.fas.fa-trash-alt', 'storage.details.delete.button.textContent'));
  sanitizeInsertAdjacentHTML(aside.querySelector('ul'), 'beforeend', actions.join(''));
  state.selectedWacAllow = details.wacAllow;

  if (kind?.kind === 'image' && !state.forge) {
    const src = await loadImage(url);
    if (!src || state.selected !== url) return;
    state.thumbnails.push(src);
    const preview = document.createElement('figure');
    const img = document.createElement('img');
    img.alt = '';
    img.src = src;
    preview.appendChild(img);
    aside.querySelector('h2').before(preview);
    img.addEventListener('load', () => {
      const dd = [...aside.querySelectorAll('dt')].find(dt => dt.textContent === i18n.t('storage.details.type.dt.textContent'))?.nextElementSibling;
      if (dd && img.naturalWidth) sanitizeInsertAdjacentHTML(dd, 'afterend', rowsHTML([['dimensions', `${img.naturalWidth} × ${img.naturalHeight}`]]));
    }, { once: true });
  }
}

async function openPermissions(button, urls, wacAllows) {
  urls.forEach((url, i) => {
    Config.Resource[url] ||= {};
    Config.Resource[url].headers ||= {};
    Config.Resource[url].headers['wac-allow'] = { 'field-value': wacAllows[i], permissionGroup: parseWacAllow(wacAllows[i]) };
  });
  const url = urls[0];
  const { loadDialogs } = await import('./index.js');
  const { showResourcePermissions } = await loadDialogs();
  showResourcePermissions({ target: button }, url, { iris: urls });
  document.querySelector('#resource-permissions button.close')?.addEventListener('click', () => {
    if (urls.length > 1) {
      if (state.selecting) showDetails();
      return;
    }
    if ((state.selected || state.url) !== url) return;
    if (state.selected) showDetails();
    else refreshFolderAccess(url);
  });
}

async function refreshFolderAccess(url) {
  try {
    const response = await Config.Storage.head(url);
    if (state.url !== url || state.selected) return;
    state.folder.wacAllow = response.headers.get('wac-allow') || state.folder.wacAllow;
  }
  catch {}
  showDetails();
}

async function onDetailsAction(e) {
  const button = e.target.closest('button');
  const url = state.selected || state.url;
  if (!button || !url) return;
  if (state.selecting && state.checked.size) {
    onSelectionAction(button);
    return;
  }

  if (button.classList.contains('permissions')) {
    openPermissions(button, [url], [state.selected ? state.selectedWacAllow : state.folder.wacAllow]);
    return;
  }

  if (button.classList.contains('copy-link')) {
    try {
      await navigator.clipboard.writeText(url);
      flash(button, 'storage.details.copied.textContent');
    }
    catch {
      flash(button, 'storage.details.not-copied.textContent');
    }
  }
  else if (button.classList.contains('download')) {
    button.disabled = true;
    try {
      const response = await Config.Storage.get(url);
      const href = URL.createObjectURL(await response.blob());
      const a = document.createElement('a');
      a.href = href;
      a.download = nameOf(url);
      a.click();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
    }
    catch (error) {
      console.log('Could not download ' + url, error);
      flash(button, 'storage.details.not-downloaded.textContent');
    }
    button.disabled = false;
  }
  else if (button.classList.contains('disconnect')) {
    const name = storageLabel(url);
    if (!window.confirm(i18n.t('storage.details.disconnect-confirm.textContent', { name, interpolation: { escapeValue: false } }))) return;
    button.disabled = true;
    try {
      await disconnectStorage(url);
      history.pushState({}, '', storageURL(getRoots()[0] || ''));
      document.dispatchEvent(new CustomEvent('dokieli:location'));
    }
    catch (error) {
      console.log('Could not disconnect ' + url, error);
      button.disabled = false;
      flash(button, 'storage.details.not-disconnected.textContent');
    }
  }
  else if (button.classList.contains('delete')) {
    const confirmKey = url.endsWith('/') ? 'storage.details.delete-folder-confirm.textContent' : 'storage.details.delete-confirm.textContent';
    if (!window.confirm(i18n.t(confirmKey, { name: nameOf(url), interpolation: { escapeValue: false } }))) return;
    if (state.selected) {
      deleteItems([url], button);
      return;
    }
    button.disabled = true;
    const failures = await deleteResource(url);
    if (!failures.length) {
      history.pushState({}, '', storageURL(url.replace(/[^/]+\/$/, '')));
      document.dispatchEvent(new CustomEvent('dokieli:location'));
      return;
    }
    await showLocation({ force: true });
    showDeleteFailures(failures);
  }
}

function flash(button, key) {
  button.parentNode.querySelector('output')?.remove();
  const note = document.createElement('output');
  note.textContent = i18n.t(key);
  button.after(note);
  setTimeout(() => note.remove(), 3000);
}

function initCreateFolder(view) {
  const form = view.querySelector('#storage-create-folder');
  const input = form.querySelector('input');
  view.querySelector('#storage-actions .create-folder').addEventListener('click', () => {
    form.hidden = false;
    form.querySelector('.error')?.remove();
    input.value = '';
    input.focus();
  });
  form.querySelector('.cancel').addEventListener('click', () => { form.hidden = true; });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const name = input.value.trim();
    if (!name) return;
    form.querySelector('.error')?.remove();
    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      const url = await createContainer(state.url, name);
      form.hidden = true;
      history.pushState({}, '', storageURL(url));
      document.dispatchEvent(new CustomEvent('dokieli:location'));
    }
    catch (error) {
      const key = errorKeyFor(error?.response?.status ?? error?.status, 'createContainer');
      sanitizeInsertAdjacentHTML(form, 'beforeend', `<p class="error" role="alert">${htmlEncode(i18n.t(`browser.error.${key}.p.textContent`))}</p>`);
    }
    submit.disabled = false;
  });
}

function initUpload(view) {
  const input = view.querySelector('#storage-actions input[type="file"]');
  view.querySelector('#storage-actions .upload').addEventListener('click', () => input.click());
  input.addEventListener('change', () => {
    uploadFiles([...input.files]);
    input.value = '';
  });

  const listing = view.querySelector('#storage-listing');
  let depth = 0;
  const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
  listing.addEventListener('dragenter', e => {
    if (!state.writable || !hasFiles(e)) return;
    depth++;
    listing.classList.add('dragging');
  });
  listing.addEventListener('dragleave', () => {
    depth = Math.max(0, depth - 1);
    if (!depth) listing.classList.remove('dragging');
  });
  listing.addEventListener('dragover', e => {
    if (state.writable && hasFiles(e)) e.preventDefault();
  });
  listing.addEventListener('drop', e => {
    if (!state.writable || !hasFiles(e)) return;
    e.preventDefault();
    depth = 0;
    listing.classList.remove('dragging');
    uploadFiles([...e.dataTransfer.files]);
  });
}

function uploadFiles(files) {
  const folder = state.url;
  return Promise.all(files.map(file => uploadFile(folder, file))).then(results => {
    if (results.some(Boolean) && state.url === folder) {
      state.items = [];
      showLocation();
    }
  });
}

async function uploadFile(folder, file) {
  const list = document.getElementById('storage-uploads');
  const url = folder + encodeURIComponent(file.name);
  const controller = new AbortController();
  const progressId = 'storage-upload-' + generateAttributeId();
  sanitizeInsertAdjacentHTML(list, 'beforeend', `<li><label for="${progressId}">${htmlEncode(file.name)}</label> <progress id="${progressId}"></progress> <output>${htmlEncode(i18n.t('storage.upload.uploading.textContent'))}</output> <button class="cancel" type="button">${htmlEncode(i18n.t('dialog.browse-storage.cancel.button.textContent'))}</button></li>`);
  const row = list.lastElementChild;
  const status = row.querySelector('output');
  const cancel = row.querySelector('.cancel');
  cancel.addEventListener('click', () => controller.abort());

  const put = headers => Config.Storage.put(url, file, file.type || 'application/octet-stream', null, { headers, signal: controller.signal });
  const finish = (key, done) => {
    row.querySelector('progress')?.remove();
    row.querySelector('label').removeAttribute('for');
    cancel.remove();
    status.textContent = i18n.t(key);
    status.classList.toggle('error', !done);
    setTimeout(() => row.remove(), done ? 3000 : 8000);
    return done;
  };

  try {
    await put({ 'If-None-Match': '*' });
    return finish('storage.upload.uploaded.textContent', true);
  }
  catch (error) {
    if (controller.signal.aborted) return finish('storage.upload.cancelled.textContent', false);
    if (error?.status === 412 && window.confirm(i18n.t('storage.upload.replace-confirm.textContent', { name: file.name }))) {
      try {
        await put({});
        return finish('storage.upload.uploaded.textContent', true);
      }
      catch (retryError) {
        error = retryError;
        if (controller.signal.aborted) return finish('storage.upload.cancelled.textContent', false);
      }
    }
    else if (error?.status === 412) {
      return finish('storage.upload.cancelled.textContent', false);
    }
    console.log('Could not upload ' + url, error);
    return finish(`browser.error.${errorKeyFor(error?.status)}.p.textContent`, false);
  }
}
