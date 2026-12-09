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

import Config from '../src/config.js';
import { i18n } from '../src/i18n.js';
import { getDeviceStorageDocuments, getDeviceStorageItem, setDeviceStorageItem } from '../src/storage.js';
import { getUserInboxNotes, getUserAnnotationNotes, getUserRecentDocuments } from '../src/activity.js';
import { createNoteDataHTML, getResourceImageHTML } from '../src/doc.js';
import { addUserKnows } from '../src/profile.js';
import { removeChildren } from '../src/utils/html.js';
import { lazyImport } from '../src/utils/lazy.js';
import { htmlEncode, sanitizeInsertAdjacentHTML } from '../src/utils/sanitization.js';
import { Icon } from '../src/ui/icons.js';
import { getTimeHTML } from './time.js';
import { templateOf } from './templates.js';

const ns = Config.ns;
const RecentDocumentsLimit = 4;
const NotesLimit = 10;
const PreviewLength = 80;
const TemplateIcons = {
  article: Icon['.fas.fa-newspaper'],
  slideshow: Icon['.fas.fa-slideshow'],
  'curriculum-vitae': Icon['.fas.fa-book-skull'],
  specification: Icon['.fas.fa-scroll'],
  questionnaire: Icon['.fas.fa-list-check']
};
const ViewLimit = 50;
let authReady = false;

// Note lists by section id: kind picks the layout and the status strings, limit how many are read
const NoteLists = {
  'for-you': { kind: 'for-you', limit: NotesLimit, skeletons: 3 },
  'recent-annotations': { kind: 'recent-annotations', limit: NotesLimit, skeletons: 2 },
  'activities-list': { kind: 'for-you', limit: ViewLimit, skeletons: 5 },
  'annotations-list': { kind: 'recent-annotations', limit: ViewLimit, skeletons: 5 }
};

// Document lists by section id; the dashboard keeps its cached results under 'documents'
const DocumentLists = {
  'continue-writing': { limit: RecentDocumentsLimit, cacheKey: 'documents' },
  'documents-list': { limit: ViewLimit, cacheKey: 'documents-list', maxContainers: 60 }
};

export function initDashboard() {
  showDocumentActions();
  showGreeting();
  initDocumentList('continue-writing');
  initNoteLists(['for-you', 'recent-annotations']);
  onAuthReady(showGreeting);
}

export function initActivities() {
  initNoteLists(['activities-list']);
}

export function initAnnotations() {
  initNoteLists(['annotations-list']);
}

export function initDocuments() {
  initDocumentList('documents-list');
}

function initNoteLists(ids) {
  ids.forEach(id => {
    document.getElementById(id)?.addEventListener('click', e => {
      const button = e.target.closest('button.add-contact');
      if (button) addContact(button);
    });
  });
  if (Config.Session?.isActive) showNotes(ids);
  else showCachedNotes(ids);
  onAuthReady(() => showNotes(ids));
}

function initDocumentList(id) {
  showDocuments(id);
  onAuthReady(() => showDocuments(id));

  // Coming back from a document, e.g., with the back button, shows its latest local copy
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) showDocuments(id);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') showDocuments(id);
  });
}

// Runs each view's refresh when signing in finishes; signing in later fires the event again, and the first sign-in may finish before this script loads
const authRefreshers = [];
function onAuthReady(refresh) {
  authRefreshers.push(refresh);
  if (authRefreshers.length > 1) return;
  const handler = () => {
    authReady = true;
    dashboardCache = undefined;
    noteRequests.clear();
    authRefreshers.forEach(r => r());
  };
  document.addEventListener('dokieli:auth-ready', handler);
  Promise.resolve(Config.AuthReady).finally(() => { if (!authReady) handler(); });
}

function showDocumentActions() {
  const node = document.getElementById('workspace-document-actions');
  if (!node) return;
  removeChildren(node);
  // Starting a new document next to opening one
  sanitizeInsertAdjacentHTML(node, 'afterbegin', `<li>${Config.Button.Menu.New}</li><li>${Config.Button.Menu.Open}</li>`);
}

function showGreeting() {
  const h1 = document.querySelector('#dashboard-view h1');
  if (!h1) return;
  const hour = new Date().getHours();
  const part = (hour < 12) ? 'morning' : (hour < 18) ? 'afternoon' : 'evening';
  const name = Config.User.Name;
  const key = name ? `workspace.greeting.${part}-name` : `workspace.greeting.${part}`;

  // The language switcher re-translates data-i18n, with data-i18n-name as the variable
  h1.setAttribute('data-i18n', key);
  if (name) {
    h1.setAttribute('data-i18n-name', name);
  }
  else {
    h1.removeAttribute('data-i18n-name');
  }
  h1.textContent = i18n.t(`${key}.textContent`, { name, interpolation: { escapeValue: false } });
}

const documentTokens = {};
async function showDocuments(id) {
  const { limit, cacheKey, maxContainers } = DocumentLists[id];
  const list = document.querySelector(`#${id} ul`);
  if (!list) return;

  const here = window.location.origin + window.location.pathname;
  const token = documentTokens[id] = (documentTokens[id] || 0) + 1;
  const status = document.querySelector(`#${id} div > p`);
  // A restored user is still signing in, so their storage is still to be read
  const pending = Config.User.IRI && !authReady;
  const readingStorage = !!(Config.Session?.isActive && Config.User.Storage?.length);
  if (readingStorage || pending) setStatus(status, 'workspace.continue-writing.loading');

  const collections = (await getDeviceStorageDocuments()).filter(collection => collection.id !== here).slice(0, limit * 2);
  const locals = await Promise.all(collections.map(async collection => ({ collection, latest: await getDeviceStorageItem(collection.items[0]) })));

  // Documents in the user's storage, with this browser's local copies where there are any
  let renders = 0;
  const render = async (storageDocuments, loading, pending = Math.min(limit, 5)) => {
    const renderToken = ++renders;
    const entries = new Map(storageDocuments.map(doc => [doc.iri, { url: doc.iri, title: doc.title, summary: doc.summary, types: doc.types, modified: doc.modified, publicationStatus: doc.publicationStatus, saved: true }]));
    locals.forEach(local => {
      const entry = entries.get(local.collection.id) || { url: local.collection.id };
      entry.local = local;
      entries.set(local.collection.id, entry);
    });

    const items = (await Promise.all([...entries.values()].map(getRecentDocument)))
      .sort((a, b) => (b.datetime || '').localeCompare(a.datetime || ''))
      .slice(0, limit);

    // A newer call may have started while this one was reading
    if (token !== documentTokens[id]) return false;
    if (renderToken !== renders) return items.length;

    removeChildren(list);
    if (items.length) {
      sanitizeInsertAdjacentHTML(list, 'beforeend', items.map(item => item.html).join(''));
    }
    if (loading) addSkeletons(list, Math.min(pending, Math.min(limit, 5) - items.length));
    return items.length;
  };

  // Local copies and the last storage results show straight away, the storage's documents replace them when read
  const cached = Config.User.IRI ? ((await getDashboardCache())[cacheKey] || []) : [];
  let count = await render(cached, readingStorage || pending);
  let storageDocuments;
  if (count === false) return;
  if (readingStorage) {
    const progressive = !cached.length;
    storageDocuments = await getStorageDocuments(limit, maxContainers, progressive ? partial => render(partial.filter(doc => doc.loaded), true, partial.filter(doc => !doc.loaded).length) : undefined);
    if (storageDocuments.length) setDashboardCache(cacheKey, storageDocuments);
    count = await render(storageDocuments.length ? storageDocuments : cached, false);
    if (count === false) return;
  }

  const storageUnavailable = !!storageDocuments?.unavailable;
  if (readingStorage || !pending) {
    if (count) {
      status.hidden = true;
    }
    else {
      setStatus(status, !Config.User.IRI ? 'workspace.continue-writing.signed-out' : storageUnavailable ? 'workspace.unavailable' : 'workspace.continue-writing.empty');
    }
  }
}

// Reading the storage takes a request per container, so a result is reused for a couple of minutes. Private containers need the session, and an empty result is not kept
const storageDocumentsCache = new Map();
function getStorageDocuments(limit, maxContainers, onProgress) {
  if (!Config.Session?.isActive || !Config.User.Storage?.length) return Promise.resolve([]);
  const cached = storageDocumentsCache.get(limit);
  if (!cached || Date.now() - cached.at > 120000) {
    const at = Date.now();
    const entry = { at, latest: null, listeners: new Set() };
    const report = (documents) => {
      entry.latest = documents;
      entry.listeners.forEach(listener => listener(documents));
    };
    entry.promise = getUserRecentDocuments(limit, { ...(maxContainers ? { maxContainers } : {}), onProgress: report }).catch(e => Object.assign([], { unavailable: !!e?.unavailable }));
    storageDocumentsCache.set(limit, entry);
    entry.promise.then(documents => {
      entry.listeners.clear();
      if (!documents.length && storageDocumentsCache.get(limit)?.at === at) storageDocumentsCache.delete(limit);
      if (documents.length) addToSearchIndex(documents);
    });
  }
  const entry = storageDocumentsCache.get(limit);
  if (onProgress) {
    entry.listeners.add(onProgress);
    if (entry.latest) onProgress(entry.latest);
  }
  return entry.promise;
}

// Documents found in the storage that the index does not list yet are added, so they can be searched
const indexedDocuments = new Set();
function addToSearchIndex(documents) {
  const items = documents.filter(doc => !indexedDocuments.has(doc.iri));
  if (!items.length) return;
  items.forEach(doc => indexedDocuments.add(doc.iri));
  lazyImport(() => import(/* webpackChunkName: "search-index" */ '../src/searchIndex.js'))
    .then(({ addToDocumentIndex }) => addToDocumentIndex(items.map(doc => ({ url: doc.iri, title: doc.title, modified: doc.modified, format: 'text/html' })), { onlyNew: true }))
    .catch(e => console.log('Could not add documents to the index:', e));
}

// For you has conversations: replies sent to the user and the user's own replies. Recent annotations has the user's annotations on documents
function showNotes(ids) {
  if (!Config.User.IRI) return;
  // Without a session the inbox and stores cannot be read, so the last results stay
  if (!Config.Session?.isActive) {
    showCachedNotes(ids, { loading: false });
    return;
  }
  ids.forEach(id => showNoteList(id, onProgress => getNotes(NoteLists[id], onProgress)));
}

// One request per kind of source and limit, shared by the lists shown until the next sign-in
const noteRequests = new Map();
function request(key, get) {
  if (!noteRequests.has(key)) {
    const entry = { items: [], listeners: new Set() };
    entry.promise = get((item) => {
      entry.items.push(item);
      entry.listeners.forEach(listener => listener());
    });
    noteRequests.set(key, entry);
    entry.promise.catch(() => noteRequests.delete(key));
  }
  return noteRequests.get(key);
}

const byNewest = (a, b) => (b.datetime || '').localeCompare(a.datetime || '');

const isReply = note => note.context?.kind === 'reply';

async function getNotes({ kind, limit }, onProgress) {
  const own = request(`own:${limit}`, onNote => getUserAnnotationNotes(limit, { onNote }).catch(e => {
    if (e?.unavailable) throw e;
    return [];
  }));
  const inbox = kind === 'for-you' ? request(`inbox:${limit}`, onNote => getUserInboxNotes(limit, { onNote })) : null;
  const pick = (inboxNotes, ownNotes) => (inbox ? [...inboxNotes, ...ownNotes.filter(isReply)] : ownNotes.filter(note => !isReply(note))).sort(byNewest);

  const report = () => onProgress(pick(inbox?.items || [], own.items));
  if (onProgress) {
    own.listeners.add(report);
    inbox?.listeners.add(report);
    if (own.items.length || inbox?.items.length) report();
  }
  try {
    const [inboxNotes, ownNotes] = await Promise.all([inbox ? inbox.promise : [], own.promise]);
    return pick(inboxNotes, ownNotes);
  }
  finally {
    own.listeners.delete(report);
    inbox?.listeners.delete(report);
  }
}

// Same markup as the notifications panel: li > blockquote[cite] > article
async function showNoteList(id, getNotes) {
  const { kind, limit, skeletons } = NoteLists[id];
  const section = document.getElementById(id);
  const status = section?.querySelector('div > p');
  const list = section?.querySelector('ul.activities');
  if (!list || section.dataset.loading) return;

  section.dataset.loading = 'true';
  setStatus(status, `workspace.${kind}.loading`);

  // The last results show while fresh ones load
  const cached = (await getDashboardCache())[id];
  if (cached?.length && !hasItems(list)) renderNotes(list, kind, cached);
  if (!hasItems(list)) showSkeletons(list, skeletons);
  const progressive = !hasItems(list);

  let notes, failure;
  try {
    notes = (await getNotes(progressive ? (partial) => {
      if (!section.dataset.loading) return;
      renderNotes(list, kind, partial.slice(0, limit));
      addSkeletons(list, skeletons - partial.length);
    } : undefined)).slice(0, limit);
  }
  catch (e) {
    console.warn('dokieli: could not load ' + id, e);
    failure = e;
  }
  delete section.dataset.loading;

  // Keep what is shown when loading failed
  if (!notes) {
    list.querySelectorAll(':scope > li.skeleton-item').forEach(li => li.remove());
    if (hasItems(list)) status.hidden = true;
    else if (failure?.unavailable) setStatus(status, 'workspace.unavailable');
    return;
  }

  setDashboardCache(id, notes);
  renderNotes(list, kind, notes);
  if (notes.length) {
    status.hidden = true;
  }
  else {
    setStatus(status, `workspace.${kind}.empty`);
  }
}

// A restored user's last results, until signing in finishes and fresh ones load
async function showCachedNotes(ids, { loading = true } = {}) {
  if (!Config.User.IRI) return;
  const cache = await getDashboardCache();
  ids.forEach(id => {
    const { kind } = NoteLists[id];
    const section = document.getElementById(id);
    const list = section?.querySelector('ul.activities');
    const status = section?.querySelector('div > p');
    if (!list || !cache[id]?.length) return;
    if (!hasItems(list)) renderNotes(list, kind, cache[id]);
    if (loading) setStatus(status, `workspace.${kind}.loading`);
    else status.hidden = true;
  });
}

function hasItems(list) {
  return !!list.querySelector(':scope > li:not(.skeleton-item)');
}

// Placeholders shaped like the list's items while it loads; the status line says what is happening
function showSkeletons(list, count) {
  if (hasItems(list) || list.querySelector(':scope > li.skeleton-item')) return;
  addSkeletons(list, count);
}

function addSkeletons(list, count) {
  if (count > 0) sanitizeInsertAdjacentHTML(list, 'beforeend', '<li aria-hidden="true" class="skeleton-item"><span></span><span></span><span></span></li>'.repeat(count));
}

function renderNotes(list, kind, notes) {
  removeChildren(list);
  // Visibility classes as in the notifications panel; recent annotations also get a line with the site, visibility and tags
  const items = notes.map(note => {
    const liClass = note.visibility ? ` class="${note.visibility}-item"` : '';
    const noteHTML = `<blockquote cite="${htmlEncode(note.iri)}">${createNoteDataHTML(note)}</blockquote>`;
    // A reply is shown as in the notifications panel: the annotation it replies to, with the reply in its responses
    const parent = (note.context?.kind === 'reply') ? note.context.parent : null;
    const threadHTML = parent
      ? `<blockquote cite="${htmlEncode(parent.iri)}">${createNoteDataHTML(parent)}</blockquote><ul class="annotation-responses"><li data-datetime="${htmlEncode(note.datetime || '')}">${noteHTML}</li></ul>`
      : noteHTML;
    const content = (kind === 'for-you')
      ? getNoteAvatarHTML(note) + getNoteSummaryHTML(note) + threadHTML + getAddContactHTML(note)
      : noteHTML + getNoteMetaHTML(note);
    return `<li${liClass} data-datetime="${htmlEncode(note.datetime || '')}">${content}</li>`;
  });
  sanitizeInsertAdjacentHTML(list, 'beforeend', items.join(''));
}

// The last results of each list, for the signed-in user, so the dashboard shows something straight away. Cleared on sign-out
const DashboardCacheKey = 'DO.Workspace';
let dashboardCache;

async function getDashboardCache() {
  if (!dashboardCache) {
    dashboardCache = getDeviceStorageItem(DashboardCacheKey)
      .then(cache => (cache && cache.user && cache.user === Config.User.IRI) ? cache : { user: Config.User.IRI })
      .catch(() => ({ user: Config.User.IRI }));
  }
  return dashboardCache;
}

async function setDashboardCache(key, value) {
  const cache = await getDashboardCache();
  if (!Config.User.IRI || cache.user !== Config.User.IRI) return;
  cache[key] = value;
  try {
    await setDeviceStorageItem(DashboardCacheKey, JSON.parse(JSON.stringify(cache)));
  }
  catch (e) {
    console.warn('dokieli: could not keep workspace results', e);
  }
}

function getNoteDocumentHTML(note) {
  const href = getNoteDocumentURL(note);
  return href ? `<a href="${htmlEncode(href)}">${htmlEncode(note.context?.title || new URL(href).host)}</a>` : '';
}

function getNoteAvatarHTML(note) {
  return getResourceImageHTML(note.creator?.image || Config.IconBase64['.fas.fa-user-secret'], { avatarSize: 40 });
}

// One line, e.g., "Sam replied to your annotation on <document> at 12 minutes ago"
function getNoteSummaryHTML(note) {
  const creator = note.creator || {};
  const name = htmlEncode(creator.name || creator.iri || i18n.t('annotation-responses.anonymous.textContent'));
  const nameHTML = creator.iri ? `<a href="${htmlEncode(creator.iri)}">${name}</a>` : name;
  const context = note.context || {};
  const parentCreator = context.parent?.creator || {};
  const isMine = creator.iri === Config.User.IRI;
  const parentIsMine = parentCreator.iri === Config.User.IRI;
  let key = 'commented';
  if (context.kind === 'reply') {
    key = isMine ? (parentIsMine ? 'you-replied-yours' : 'you-replied') : (parentIsMine ? 'replied-yours' : 'replied');
  }
  const parentName = htmlEncode(parentCreator.name || parentCreator.iri || i18n.t('annotation-responses.anonymous.textContent'));
  const parentHTML = parentCreator.iri ? `<a href="${htmlEncode(parentCreator.iri)}">${parentName}</a>` : parentName;
  const sentence = i18n.t(`workspace.for-you.${key}.p.innerHTML`, { name: nameHTML, parent: parentHTML, document: getNoteDocumentHTML(note), interpolation: { escapeValue: false } });
  const time = getNoteTimeHTML(note);
  return `<p>${[sentence, time ? getAtHTML() : '', time, getNoteOpenHTML(note)].filter(Boolean).join(' ')}</p>`;
}

// When the annotation was made, linking to the annotation itself
function getNoteTimeHTML(note) {
  const time = getTimeHTML(note.datetime);
  if (!time || !/^https?:/.test(note.iri || '')) return time;
  return `<a href="${htmlEncode(note.iri)}" title="${htmlEncode(i18n.t('workspace.note.a.title'))}">${time}</a>`;
}

// Opens the document in dokieli with the notifications panel at this annotation, in the fragment, e.g., /#open=<document>&annotation=<IRI>
function getNoteOpenHTML(note) {
  const documentURL = getNoteDocumentURL(note);
  if (!documentURL || !/^https?:/.test(note.iri || '')) return '';
  const script = document.querySelector('script[src*="scripts/workspace.js"]');
  const url = new URL('../', script?.src || window.location.href);
  url.hash = new URLSearchParams({ open: documentURL, annotation: note.iri }).toString();
  const label = htmlEncode(i18n.t('workspace.open-annotation.a.title'));
  return `<a aria-label="${label}" class="open-annotation" href="${htmlEncode(url.href)}" title="${label}">${Icon['.fas.fa-upright-from-square'].replace('<svg ', '<svg aria-hidden="true" ')}</a>`;
}

// For the user's own reply, the person they replied to
function getAddContactHTML(note) {
  const person = (note.creator?.iri === Config.User.IRI) ? note.context?.parent?.creator : note.creator;
  const iri = person?.iri;
  if (!iri || iri === Config.User.IRI || (Config.User.Knows || []).includes(iri)) return '';
  const name = person.name || iri;
  return `<p><button class="add-contact" data-contact="${htmlEncode(iri)}" type="button">${htmlEncode(i18n.t('workspace.for-you.add-contact.button.textContent', { name, interpolation: { escapeValue: false } }))}</button> <span>${htmlEncode(i18n.t('workspace.for-you.add-contact.p.textContent', { name, interpolation: { escapeValue: false } }))}</span></p>`;
}

async function addContact(button) {
  const iri = button.dataset.contact;
  button.disabled = true;
  try {
    await addUserKnows(iri);
    document.querySelectorAll('button.add-contact[data-contact]').forEach(b => {
      if (b.dataset.contact === iri) b.parentNode.remove();
    });
  }
  catch (e) {
    console.warn('dokieli: could not add contact', iri, e);
    button.disabled = false;
  }
}

function getNoteMetaHTML(note) {
  // e.g., "on <document> at 3 hours ago" with the open icon after it
  const documentHTML = getNoteDocumentHTML(note);
  const time = getNoteTimeHTML(note);
  const on = documentHTML ? `<span data-i18n="workspace.recent-annotations.on">${i18n.t('workspace.recent-annotations.on.textContent')}</span> ${documentHTML}` : '';
  const line = [on, on && time ? getAtHTML() : '', time, getNoteOpenHTML(note)].filter(Boolean).join(' ');
  return (line ? `<p>${line}</p>` : '') + getNoteVisibilityHTML(note);
}

// Between the document and the time; a language may leave it out, e.g., "en civio.es hace 3 horas"
function getAtHTML() {
  const at = i18n.t('workspace.recent-annotations.at.textContent');
  return at ? `<span data-i18n="workspace.recent-annotations.at">${at}</span>` : '';
}

// Visibility, labelled for assistive technology only; the tags are in the annotation itself
function getNoteVisibilityHTML(note) {
  return note.visibility
    ? `<dl class="visibility"><dt data-i18n="workspace.recent-annotations.visibility.dt">${i18n.t('workspace.recent-annotations.visibility.dt.textContent')}</dt><dd data-i18n="workspace.recent-annotations.${note.visibility}">${i18n.t(`workspace.recent-annotations.${note.visibility}.textContent`)}</dd></dl>`
    : '';
}

function getNoteDocumentURL(note) {
  const documentURL = (note.context?.document || note.target?.source || note.target?.iri || '').split('#')[0];
  return /^https?:/.test(documentURL) ? documentURL : undefined;
}

function setStatus(node, key) {
  if (!node) return;
  node.hidden = false;
  node.setAttribute('data-i18n', key);
  node.textContent = i18n.t(`${key}.textContent`);
}

// Headings in bold, e.g., "Summary bunny Experience…"
function getPreviewHTML(parts) {
  if (!Array.isArray(parts)) return '';
  let left = PreviewLength;
  const html = parts.map(({ text, heading }) => {
    if (left <= 0) return '';
    const shown = text.length > left ? `${text.slice(0, left).trim()}…` : text;
    left -= text.length;
    return heading ? `<strong>${htmlEncode(shown)}</strong>` : htmlEncode(shown);
  }).filter(Boolean).join(' ');
  return html ? `<p>${html}</p>` : '';
}

// Status from the local copies: unsaved when the newest copy was not written to the storage, otherwise the document's publication status
function getRecentDocument(entry) {
  const { collection, latest } = entry.local || {};
  const doc = latest?.content ? new DOMParser().parseFromString(latest.content, 'text/html') : null;
  const title = (entry.title || doc?.querySelector('main h1, article h1, h1')?.textContent || doc?.title || '').trim();
  const untitled = title ? '' : ' data-i18n="document.untitled.title"';
  const preview = getPreviewHTML(entry.summary);
  const templateName = templateOf(entry.types);
  const template = templateName ? `<span data-i18n="resource-type.${templateName}.option">${TemplateIcons[templateName].replace('<svg ', '<svg aria-hidden="true" ')} ${i18n.t(`resource-type.${templateName}.option.textContent`)}</span>` : '';
  const publicationStatus = entry.publicationStatus || doc?.querySelector('[rel="pso:withStatus"]')?.getAttribute('resource');

  // Unsaved when this browser has edits newer than what the storage has
  let status, datetime, verb;
  if (latest && !latest.published && (!entry.modified || (latest.updated || '') > entry.modified)) {
    status = 'unsaved';
    datetime = latest.updated || collection.updated;
    verb = 'edited';
  }
  else {
    status = (publicationStatus === ns.pso.published.value) ? 'published' : (publicationStatus === ns.pso.draft.value) ? 'draft-saved' : 'saved';
    datetime = entry.modified || latest?.published;
    verb = 'saved';
  }

  const statusLabel = status === 'saved' ? '' : ` <wbr /><span data-i18n="workspace.continue-writing.${status}">${i18n.t(`workspace.continue-writing.${status}.textContent`)}</span>`;
  // The action and when, e.g., "Saved 2 weeks ago"
  const time = datetime ? ` ${getTimeHTML(datetime)}` : '';

  return {
    datetime,
    html: `<li class="${status}-item">${template}<a${untitled} href="${htmlEncode(entry.url)}">${htmlEncode(title || i18n.t('document.untitled.title.textContent'))}</a>${preview}<span><span data-i18n="workspace.continue-writing.${verb}">${i18n.t(`workspace.continue-writing.${verb}.textContent`)}</span>${time}${statusLabel}</span></li>`
  };
}
