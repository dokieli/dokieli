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
import Config from '../config.js';
import { handleSuggestionKeys } from '../contacts.js';
import { getGraphTypes, getResourceGraph } from '../graph.js';
import { i18n } from '../i18n.js';
import { detectAccountRoots, getRoots, storageLabel } from '../storageRoots.js';
import { getDefaultDocumentBasename } from '../util.js';
import { selectArticleNode } from '../utils/html.js';
import { domSanitize, htmlEncode, sanitizeInsertAdjacentHTML } from '../utils/sanitization.js';
import { Icon } from './icons.js';
import { createContainer, errorKeyFor, getDefaultBrowseURL, showStorageDescription } from './resourceBrowser.js';

const ns = Config.ns;
const PosixSize = rdf.namedNode('http://www.w3.org/ns/posix/stat#size');
const PosixModified = rdf.namedNode('http://www.w3.org/ns/posix/stat#mtime');

const Kinds = [
  { kind: 'image', icon: 'fa-image', pattern: /\.(avif|bmp|gif|ico|jpe?g|png|svg|webp)$/i, type: /^image\// },
  { kind: 'video', icon: 'fa-video', pattern: /\.(avi|m4v|mkv|mov|mp4|ogv|webm)$/i, type: /^video\// },
  { kind: 'audio', icon: 'fa-music', pattern: /\.(aac|flac|m4a|mp3|oga|ogg|opus|wav)$/i, type: /^audio\// },
  { kind: 'data', icon: 'fa-table', pattern: /\.(csv|jsonld|n3|nq|nt|rdf|trig|tsv|ttl)$/i, type: /^(text\/(csv|turtle|n3)|application\/(ld\+json|n-triples|n-quads|trig|rdf\+xml))/ },
  { kind: 'code', icon: 'fa-code', pattern: /\.(css|js|json|mjs)$/i, type: /^(text\/(css|javascript)|application\/(json|javascript))/ },
];

const Formats = { html: /\.x?html?$/i, md: /\.(md|markdown)$/i };

export function isForge(url) {
  return !!Config.Storage?.backend?.('gitforge')?.canList?.(url);
}

export function nameOf(url) {
  const parts = new URL(url).pathname.split('/').filter(Boolean);
  return parts.length ? decodeURIComponent(parts[parts.length - 1]) : new URL(url).host;
}

export function rootOf(url) {
  return getRoots().filter(root => url.startsWith(root)).sort((a, b) => b.length - a.length)[0] || new URL(url).origin + '/';
}

export function dateOf(value) {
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

export async function listContainer(url, options = {}) {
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
    graph,
    folder: {
      wacAllow,
      created: created ? new Date(created) : undefined,
      modified: modifiedOf(self) || dateOf(response?.headers?.get('last-modified')),
    },
  };
}

export function sortItems(items, sort = 'name') {
  const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
  const byValue = key => (a, b) => (b[key] ?? -Infinity) - (a[key] ?? -Infinity);
  return items.sort((a, b) => (b.container - a.container)
    || (sort === 'modified' ? byValue('modified')(a, b) : 0)
    || (sort === 'size' && !a.container ? byValue('size')(a, b) : 0)
    || byName(a, b));
}

export function kindOf(name, type) {
  return Kinds.find(k => (type && k.type.test(type)) || k.pattern.test(name));
}

export function formatSize(bytes) {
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

export function formatDate(date) {
  if (!(date instanceof Date) || isNaN(date)) return '';
  return new Intl.DateTimeFormat(Config.User.UI.Language, { dateStyle: 'medium' }).format(date);
}

export function itemHTML(item, { checked = false, href = item.url, selectable = true } = {}) {
  const url = htmlEncode(item.url, { mode: 'attribute' });
  const name = htmlEncode(item.name);
  const size = formatSize(item.size);
  const date = formatDate(item.modified);
  const meta = (size ? `<data value="${item.size}">${htmlEncode(size)}</data>` : '') + (date ? `<time datetime="${item.modified.toISOString()}">${htmlEncode(date)}</time>` : '');
  const kind = item.container ? { kind: 'folder', icon: 'fa-folder' } : (kindOf(item.name) || { kind: 'file', icon: 'fa-file' });
  const thumb = `<span data-kind="${kind.kind}"><i class="fas ${kind.icon}"></i></span>`;
  const label = `${thumb}<span>${name}</span>${meta}`;
  const box = !selectable ? '' : `<input aria-label="${htmlEncode(i18n.t('storage.select.item.aria-label', { name: item.name, interpolation: { escapeValue: false } }), { mode: 'attribute' })}"${checked ? ' checked=""' : ''} type="checkbox" value="${url}" />`;
  return item.container
    ? `<li>${box}<a href="${htmlEncode(href, { mode: 'attribute' })}">${label}</a></li>`
    : `<li>${box}<button aria-pressed="false" type="button" value="${url}">${label}</button></li>`;
}

export function statusOf(error) {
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

function withoutFormat(name) {
  return name.replace(Formats.html, '').replace(Formats.md, '');
}

// Only a forge serves by extension; Solid/HTTP targets (an authenticated pod routes via http) honour the sent Content-Type
export function targetServesByExtension(url) {
  try {
    return Config.Storage?.for?.(url)?.name === 'gitforge';
  } catch { return false; }
}

export function composeFileName(typedName, format, { forceExtension = false } = {}) {
  const base = (typedName || '').trim().replace(/\s+/g, '-');
  if (!base) return '';
  return forceExtension ? `${withoutFormat(base)}.${format}` : base;
}

function formatOf(name) {
  return Object.keys(Formats).find(format => Formats[format].test(name));
}

export function setupStorageBrowser(parent, id) {
  id = domSanitize(id || 'browser-location');

  const markdownMode = !!document.querySelector('[data-markdown-mode]');
  const source = /^https?:\/\//.test(Config.DocumentURL || '') ? new URL(Config.DocumentURL) : null;
  let sourceName = '';
  try { sourceName = source ? decodeURIComponent(source.pathname.split('/').pop()) : ''; } catch {}
  const defaultName = withoutFormat(sourceName) || getDefaultDocumentBasename(selectArticleNode(document));
  const defaultFormat = markdownMode ? 'md' : formatOf(sourceName) || 'html';
  const t = key => htmlEncode(i18n.t(key));

  sanitizeInsertAdjacentHTML(parent, 'beforeend', `<div class="storage-browser" id="${id}"><label data-i18n="browser.name.label" for="${id}-filename">${t('browser.name.label.textContent')}</label> <input autocomplete="off" dir="auto" id="${id}-filename" name="${id}-filename" required="" spellcheck="false" type="text" value="${htmlEncode(defaultName, { mode: 'attribute' })}" /> <select aria-label="${htmlEncode(i18n.t('browser.format.select.aria-label'), { mode: 'attribute' })}" data-i18n="browser.format.select" id="${id}-format" name="${id}-format"${markdownMode ? ' disabled=""' : ''}><option value="html">HTML</option><option value="md">Markdown</option></select><input id="${id}-input" name="${id}-input" type="hidden" value="" /><nav aria-label="${htmlEncode(i18n.t('storage.location.nav.aria-label'), { mode: 'attribute' })}" data-i18n="storage.location.nav" id="${id}-location"><ol></ol></nav><button aria-controls="${id}-create-container" aria-expanded="false" class="create-folder" data-i18n="storage.create-folder.button" id="${id}-create-container-button" type="button">${t('storage.create-folder.button.textContent')}</button><div hidden="" id="${id}-create-container"><label data-i18n="browser.create-container-name.label" for="${id}-create-container-name">${t('browser.create-container-name.label.textContent')}</label> <input dir="auto" id="${id}-create-container-name" name="${id}-create-container-name" type="text" /> <button class="insert" data-i18n="browser.create-container-name.button" disabled="" type="button">${t('browser.create-container-name.button.textContent')}</button></div><div id="${id}-listing"><ul id="${id}-ul"></ul><p role="status"></p></div></div>`);

  const state = { url: '', items: [], writable: false, token: 0 };
  const browser = document.getElementById(id);
  const input = document.getElementById(id + '-input');
  const nameInput = document.getElementById(id + '-filename');
  const formatSelect = document.getElementById(id + '-format');
  const location = browser.querySelector('nav');
  const createButton = document.getElementById(id + '-create-container-button');
  const createForm = document.getElementById(id + '-create-container');
  const listing = document.getElementById(id + '-listing');
  const list = document.getElementById(id + '-ul');
  const status = listing.querySelector('p[role="status"]');

  formatSelect.value = defaultFormat;

  const forcesExtension = () => targetServesByExtension(state.url);
  const fileName = () => composeFileName(nameInput.value, formatSelect.value, { forceExtension: forcesExtension() });

  const exists = () => state.items.some(item => !item.container && item.name === fileName());

  function showTarget() {
    const name = fileName();
    list.querySelectorAll('button[value]').forEach((button) => {
      button.setAttribute('aria-pressed', String(!!name && nameOf(button.value) === name));
    });
  }

  function setStatus(html, type) {
    status.classList.toggle('error', type === 'error');
    status.replaceChildren();
    if (html) sanitizeInsertAdjacentHTML(status, 'beforeend', html);
    status.hidden = !html;
  }

  function showBreadcrumbs() {
    const root = rootOf(state.url);
    const crumbs = [{ url: root, label: storageLabel(root) }];
    let path = root;
    state.url.slice(root.length).split('/').filter(Boolean).forEach((part) => {
      path += part + '/';
      crumbs.push({ url: path, label: decodeURIComponent(part) });
    });
    const storages = getRoots().length > 1;
    const ol = location.querySelector('ol');
    ol.replaceChildren();
    sanitizeInsertAdjacentHTML(ol, 'beforeend', crumbs.map((crumb, i) => {
      const label = (i ? '' : `${Icon['.fas.fa-house']} `) + htmlEncode(crumb.label);
      const url = htmlEncode(crumb.url, { mode: 'attribute' });
      if (!i && storages) return `<li class="autocomplete"><button aria-controls="${id}-storages" aria-expanded="false" aria-haspopup="listbox" data-i18n="browser.storages.button" title="${htmlEncode(i18n.t('browser.storages.button.title'), { mode: 'attribute' })}" type="button" value="${url}">${label} ${Icon['.fas.fa-caret-down']}</button><ul class="suggestions" id="${id}-storages" role="listbox"></ul></li>`;
      return i === crumbs.length - 1
        ? `<li><span aria-current="location">${label}</span></li>`
        : `<li><button type="button" value="${url}">${label}</button></li>`;
    }).join(''));
  }

  function showStorages(button, on) {
    const storages = document.getElementById(id + '-storages');
    storages.replaceChildren();
    button.setAttribute('aria-expanded', String(on));
    if (!on) return;
    const current = rootOf(state.url);
    sanitizeInsertAdjacentHTML(storages, 'beforeend', getRoots().map(root => `<li aria-selected="${root === current}" data-url="${htmlEncode(root, { mode: 'attribute' })}" role="option">${htmlEncode(storageLabel(root))}</li>`).join(''));
  }

  function showActions({ loading = false } = {}) {
    const title = state.writable || loading ? '' : i18n.t('storage.not-writable.textContent');
    createButton.disabled = !state.writable;
    if (title) createButton.title = title;
    else createButton.removeAttribute('title');
    if (!state.writable) showCreateFolder(false);
  }

  function showItems() {
    list.replaceChildren();
    if (!state.items.length) {
      setStatus(t('storage.empty.textContent'));
      return;
    }
    setStatus('');
    sanitizeInsertAdjacentHTML(list, 'beforeend', state.items.map(item => itemHTML(item, { selectable: false })).join(''));
    showTarget();
  }

  function showCreateFolder(on) {
    createForm.hidden = !on;
    createButton.setAttribute('aria-expanded', String(on));
    createForm.querySelector('.error')?.remove();
    if (!on) return;
    const name = createForm.querySelector('input');
    name.value = '';
    createForm.querySelector('button').disabled = true;
    name.focus();
  }

  async function createFolder() {
    const name = createForm.querySelector('input').value.trim();
    if (!name) return;
    const submit = createForm.querySelector('button');
    createForm.querySelector('.error')?.remove();
    submit.disabled = true;
    try {
      const url = await createContainer(state.url, name);
      showCreateFolder(false);
      browse(url);
    }
    catch (error) {
      const key = errorKeyFor(statusOf(error), 'createContainer');
      sanitizeInsertAdjacentHTML(createForm, 'beforeend', `<p class="error" role="alert">${t(`browser.error.${key}.p.textContent`)}</p>`);
      submit.disabled = false;
    }
  }

  async function browse(url) {
    const token = ++state.token;
    const changedStorage = !state.url || rootOf(state.url) !== rootOf(url);
    state.url = url;
    state.items = [];
    state.writable = false;
    input.value = url;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    if (changedStorage) document.getElementById(id + '-storage-description-details')?.remove();
    showBreadcrumbs();
    list.replaceChildren();
    setStatus(`${Icon['.fas.fa-circle-notch.fa-spin.fa-fw']} ${t('browser.loading.textContent')}`);
    showActions({ loading: true });

    try {
      const { items, writable, graph } = await listContainer(url, { noCache: true });
      if (token !== state.token) return;
      state.items = sortItems(items);
      state.writable = writable && !isForge(url);
      showItems();
      if (graph) showStorageDescription(graph, id, url, listing);
    }
    catch (error) {
      if (token !== state.token) return;
      setStatus(t(`browser.error.${errorKeyFor(statusOf(error))}.p.textContent`), 'error');
    }
    showActions();
  }

  nameInput.addEventListener('input', () => {
    const format = formatOf(nameInput.value.trim());
    if (format && !formatSelect.disabled) formatSelect.value = format;
    showTarget();
  });
  formatSelect.addEventListener('change', showTarget);

  location.addEventListener('click', (e) => {
    const option = e.target.closest('li[data-url]');
    const button = e.target.closest('button[value]');
    if (option) {
      showStorages(option.parentNode.previousElementSibling, false);
      browse(option.dataset.url);
    }
    else if (button?.hasAttribute('aria-haspopup')) showStorages(button, button.getAttribute('aria-expanded') !== 'true');
    else if (button) browse(button.value);
  });
  location.addEventListener('mousedown', (e) => {
    if (e.target.closest('li[data-url]')) e.preventDefault();
  });
  location.addEventListener('keydown', (e) => {
    const button = e.target.closest('button[aria-haspopup]');
    if (!button) return;
    const storages = document.getElementById(id + '-storages');
    if (!storages.children.length) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        showStorages(button, true);
      }
      return;
    }
    handleSuggestionKeys(e, storages);
    if (e.key === 'Escape') {
      e.stopPropagation();
      button.setAttribute('aria-expanded', 'false');
    }
  });
  location.addEventListener('focusout', (e) => {
    const button = location.querySelector('button[aria-expanded="true"]');
    if (button && !location.contains(e.relatedTarget)) showStorages(button, false);
  });

  createButton.addEventListener('click', () => showCreateFolder(createForm.hidden));

  createForm.addEventListener('input', () => {
    createForm.querySelector('button').disabled = !createForm.querySelector('input').value.trim();
  });
  createForm.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      createFolder();
    }
    else if (e.key === 'Escape') {
      e.stopPropagation();
      showCreateFolder(false);
      createButton.focus();
    }
  });
  createForm.querySelector('button').addEventListener('click', createFolder);

  list.addEventListener('click', (e) => {
    const folder = e.target.closest('a[href]');
    if (folder) {
      e.preventDefault();
      browse(folder.getAttribute('href'));
      return;
    }
    const file = e.target.closest('button[value]');
    if (!file) return;
    const name = nameOf(file.value);
    const format = formatOf(name);
    nameInput.value = forcesExtension() ? name.replace(/\.[^.]+$/, '') : name;
    if (format && !formatSelect.disabled) formatSelect.value = format;
    showTarget();
  });
  showTarget();

  const sourceFolder = source && getRoots().some(root => source.href.startsWith(root)) ? new URL('.', source).href : '';
  Promise.resolve(sourceFolder || getDefaultBrowseURL()).then(browse);
  Promise.resolve(detectAccountRoots()).then((found) => {
    if (found && state.url) showBreadcrumbs();
  });

  return { fileName, exists };
}
