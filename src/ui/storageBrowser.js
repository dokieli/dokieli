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
import { getGraphTypes, getResourceGraph } from '../graph.js';
import { i18n } from '../i18n.js';
import { getRoots } from '../storageRoots.js';
import { htmlEncode } from '../utils/sanitization.js';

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
