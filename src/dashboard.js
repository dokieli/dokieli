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

import Config from './config.js';
import { i18n } from './i18n.js';
import { showUserSigninSignout } from './auth.js';
import { getDeviceStorageDocuments, getDeviceStorageItem, setDeviceStorageItem } from './storage.js';
import { getUserInboxNotes, getUserAnnotationNotes, getUserRecentDocuments } from './activity.js';
import { createNoteDataHTML, getItemVisibility, getResourceImageHTML } from './doc.js';
import { addUserKnows, showSettings } from './dialog.js';
import { removeChildren } from './utils/html.js';
import { htmlEncode, sanitizeInsertAdjacentHTML } from './utils/sanitization.js';

const ns = Config.ns;
const RecentDocumentsLimit = 4;
const NotesLimit = 10;
let recentDocumentsToken = 0;
let authReady = false;

// App pages share the header; the dashboard and settings have their own content
export function initApp() {
  sanitizeInsertAdjacentHTML(document.getElementById('dashboard-actions'), 'afterbegin', `<li>${Config.Button.Menu.New}</li><li>${Config.Button.Menu.Notifications}</li>`);
  showDashboardUserInfo();
  document.addEventListener('dokieli:auth-ready', showDashboardUserInfo);

  if (document.body.id === 'settings') {
    showSettings(document.querySelector('main > article > div'));
  }
  else {
    initDashboard();
  }
}

function initDashboard() {
  document.getElementById('for-you')?.addEventListener('click', e => {
    const button = e.target.closest('button.add-contact');
    if (button) addContact(button);
  });

  showDocumentActions();
  showGreeting();
  showRecentDocuments();
  if (Config.Session?.isActive) showNotes();
  else showCachedNotes();

  const onAuthReady = () => {
    authReady = true;
    dashboardCache = undefined;
    showGreeting();
    showRecentDocuments();
    showNotes();
  };
  // Signing in later fires the event again; the first sign-in may finish before this page's script loads
  document.addEventListener('dokieli:auth-ready', onAuthReady);
  Promise.resolve(Config.AuthReady).finally(() => { if (!authReady) onAuthReady(); });

  // Coming back from a document, e.g., with the back button, shows its latest local copy
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) showRecentDocuments();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') showRecentDocuments();
  });
}

function showDocumentActions() {
  const node = document.getElementById('dashboard-document-actions');
  if (!node) return;
  removeChildren(node);
  const template = `<button class="resource-new" data-i18n="dashboard.template.button" title="${i18n.t('dashboard.template.button.title')}" type="button">${i18n.t('dashboard.template.button.textContent')}</button>`;
  sanitizeInsertAdjacentHTML(node, 'afterbegin', `<li>${Config.Button.Menu.Open}</li><li>${template}</li>`);
}

function showGreeting() {
  const h1 = document.querySelector('#dashboard main h1');
  if (!h1) return;
  const hour = new Date().getHours();
  const part = (hour < 12) ? 'morning' : (hour < 18) ? 'afternoon' : 'evening';
  const name = Config.User.Name;
  const key = name ? `dashboard.greeting.${part}-name` : `dashboard.greeting.${part}`;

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

export function showDashboardUserInfo() {
  const node = document.getElementById('dashboard-user-info');
  if (!node) return;
  removeChildren(node);
  showUserSigninSignout(node);
}

async function showRecentDocuments() {
  const list = document.querySelector('#continue-writing ul');
  if (!list) return;

  const here = window.location.origin + window.location.pathname;
  const token = ++recentDocumentsToken;
  const status = document.querySelector('#continue-writing div > p');
  // A restored user is still signing in, so their storage is still to be read
  const pending = Config.User.IRI && !authReady;
  const readingStorage = !!(Config.Session?.isActive && Config.User.Storage?.length);
  if (readingStorage || pending) setStatus(status, 'dashboard.continue-writing.loading');

  const collections = (await getDeviceStorageDocuments()).filter(collection => collection.id !== here).slice(0, RecentDocumentsLimit * 2);
  const locals = await Promise.all(collections.map(async collection => ({ collection, latest: await getDeviceStorageItem(collection.items[0]) })));

  // Documents in the user's storage, with this browser's local copies where there are any
  const render = async (storageDocuments, loading) => {
    const entries = new Map(storageDocuments.map(doc => [doc.iri, { url: doc.iri, title: doc.title, modified: doc.modified, publicationStatus: doc.publicationStatus, saved: true }]));
    locals.forEach(local => {
      const entry = entries.get(local.collection.id) || { url: local.collection.id };
      entry.local = local;
      entries.set(local.collection.id, entry);
    });

    const items = (await Promise.all([...entries.values()].map(getRecentDocument)))
      .sort((a, b) => (b.datetime || '').localeCompare(a.datetime || ''))
      .slice(0, RecentDocumentsLimit);

    // A newer call may have started while this one was reading
    if (token !== recentDocumentsToken) return false;

    removeChildren(list);
    if (items.length) {
      sanitizeInsertAdjacentHTML(list, 'beforeend', items.map(item => item.html).join(''));
    }
    else if (loading) {
      showSkeletons(list, RecentDocumentsLimit);
    }
    return items.length;
  };

  // Local copies and the last storage results show straight away, the storage's documents replace them when read
  const cached = Config.User.IRI ? ((await getDashboardCache()).documents || []) : [];
  let count = await render(cached, readingStorage || pending);
  if (count === false) return;
  if (readingStorage) {
    const storageDocuments = await getStorageDocuments();
    if (storageDocuments.length) setDashboardCache('documents', storageDocuments);
    count = await render(storageDocuments.length ? storageDocuments : cached, false);
    if (count === false) return;
  }

  if (readingStorage || !pending) {
    if (count) {
      status.hidden = true;
    }
    else {
      setStatus(status, Config.User.IRI ? 'dashboard.continue-writing.empty' : 'dashboard.continue-writing.signed-out');
    }
  }
}

// Reading the storage takes a request per container, so a result is reused for a couple of minutes. Private containers need the session, and an empty result is not kept
let storageDocumentsCache;
function getStorageDocuments() {
  if (!Config.Session?.isActive || !Config.User.Storage?.length) return Promise.resolve([]);
  if (!storageDocumentsCache || Date.now() - storageDocumentsCache.at > 120000) {
    const at = Date.now();
    const promise = getUserRecentDocuments(RecentDocumentsLimit).catch(() => []);
    storageDocumentsCache = { at, promise };
    promise.then(documents => {
      if (!documents.length && storageDocumentsCache?.at === at) storageDocumentsCache = undefined;
    });
  }
  return storageDocumentsCache.promise;
}

// TODO: Both lists read items one by one; use SPARQL queries over the search index once it exists
// For you has conversations: replies sent to the user and the user's own replies. Recent annotations has the user's annotations on documents
function showNotes() {
  if (!Config.User.IRI) return;
  // Without a session the inbox and stores cannot be read, so the last results stay
  if (!Config.Session?.isActive) {
    showCachedNotes({ loading: false });
    return;
  }
  const own = getUserAnnotationNotes().catch(() => []);
  const isReply = note => note.context?.kind === 'reply';
  showNoteList('for-you', async () => {
    const [inbox, mine] = await Promise.all([getUserInboxNotes(), own]);
    return [...inbox, ...mine.filter(isReply)].sort((a, b) => (b.datetime || '').localeCompare(a.datetime || ''));
  });
  showNoteList('recent-annotations', async () => (await own).filter(note => !isReply(note)));
}

// Same markup as the notifications panel: li > blockquote[cite] > article
async function showNoteList(id, getNotes) {
  const section = document.getElementById(id);
  const status = section?.querySelector('div > p');
  const list = section?.querySelector('ul.activities');
  if (!list || section.dataset.loading) return;

  section.dataset.loading = 'true';
  setStatus(status, `dashboard.${id}.loading`);

  // The last results show while fresh ones load
  const cached = (await getDashboardCache())[id];
  if (cached?.length && !hasItems(list)) renderNotes(list, id, cached);
  if (!hasItems(list)) showSkeletons(list, id === 'for-you' ? 3 : 2);

  let notes;
  try {
    notes = (await getNotes()).slice(0, NotesLimit);
  }
  catch (e) {
    console.warn('dokieli: could not load ' + id, e);
  }
  delete section.dataset.loading;

  // Keep what is shown when loading failed
  if (!notes) {
    list.querySelectorAll(':scope > li.skeleton-item').forEach(li => li.remove());
    if (hasItems(list)) status.hidden = true;
    return;
  }

  setDashboardCache(id, notes);
  renderNotes(list, id, notes);
  if (notes.length) {
    status.hidden = true;
  }
  else {
    setStatus(status, `dashboard.${id}.empty`);
  }
}

// A restored user's last results, until signing in finishes and fresh ones load
async function showCachedNotes({ loading = true } = {}) {
  if (!Config.User.IRI) return;
  const cache = await getDashboardCache();
  ['for-you', 'recent-annotations'].forEach(id => {
    const section = document.getElementById(id);
    const list = section?.querySelector('ul.activities');
    const status = section?.querySelector('div > p');
    if (!list || !cache[id]?.length) return;
    if (!hasItems(list)) renderNotes(list, id, cache[id]);
    if (loading) setStatus(status, `dashboard.${id}.loading`);
    else status.hidden = true;
  });
}

function hasItems(list) {
  return !!list.querySelector(':scope > li:not(.skeleton-item)');
}

// Placeholders shaped like the list's items while it loads; the status line says what is happening
function showSkeletons(list, count) {
  if (hasItems(list) || list.querySelector(':scope > li.skeleton-item')) return;
  sanitizeInsertAdjacentHTML(list, 'beforeend', '<li aria-hidden="true" class="skeleton-item"><span></span><span></span><span></span></li>'.repeat(count));
}

function renderNotes(list, id, notes) {
  removeChildren(list);
  // Visibility classes as in the notifications panel; recent annotations also get a line with the site, visibility and tags
  const items = notes.map(note => {
    note.visibility ||= getItemVisibility(note.iri);
    const liClass = note.visibility ? ` class="${note.visibility}-item"` : '';
    const noteHTML = `<blockquote cite="${htmlEncode(note.iri)}">${createNoteDataHTML(note)}</blockquote>`;
    // A reply is shown as in the notifications panel: the annotation it replies to, with the reply in its responses
    const parent = (note.context?.kind === 'reply') ? note.context.parent : null;
    const threadHTML = parent
      ? `<blockquote cite="${htmlEncode(parent.iri)}">${createNoteDataHTML(parent)}</blockquote><ul class="annotation-responses"><li data-datetime="${htmlEncode(note.datetime || '')}">${noteHTML}</li></ul>`
      : noteHTML;
    const content = (id === 'for-you')
      ? getNoteAvatarHTML(note) + getNoteSummaryHTML(note) + threadHTML + getAddContactHTML(note)
      : noteHTML + getNoteMetaHTML(note);
    return `<li${liClass} data-datetime="${htmlEncode(note.datetime || '')}">${content}</li>`;
  });
  sanitizeInsertAdjacentHTML(list, 'beforeend', items.join(''));
}

// The last results of each list, for the signed-in user, so the dashboard shows something straight away. Cleared on sign-out
const DashboardCacheKey = 'DO.Dashboard';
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
    console.warn('dokieli: could not keep dashboard results', e);
  }
}

function getNoteDocumentHTML(note) {
  const href = getNoteDocumentURL(note);
  return href ? `<a href="${htmlEncode(href)}">${htmlEncode(note.context?.title || new URL(href).host)}</a>` : '';
}

function getNoteAvatarHTML(note) {
  return getResourceImageHTML(note.creator?.image || Config.IconBase64['.fas.fa-user-secret'], { avatarSize: 40 });
}

// One line, e.g., "Sam replied to your annotation on <document> · 12 minutes ago"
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
  const sentence = i18n.t(`dashboard.for-you.${key}.p.innerHTML`, { name: nameHTML, parent: parentHTML, document: getNoteDocumentHTML(note), interpolation: { escapeValue: false } });
  const extras = [getTimeHTML(note.datetime), getNoteSourceHTML(note)].filter(Boolean);
  return `<p>${[sentence, ...extras].join(' · ')}</p>`;
}

function getTimeHTML(datetime) {
  return datetime ? `<time datetime="${htmlEncode(datetime)}" title="${htmlEncode(formatDateTime(datetime))}">${htmlEncode(formatRelativeTime(datetime))}</time>` : '';
}

// Link to the annotation itself
function getNoteSourceHTML(note) {
  if (!/^https?:/.test(note.iri || '')) return '';
  return `<a data-i18n="dashboard.source.a" href="${htmlEncode(note.iri)}" rel="noopener" target="_blank" title="${htmlEncode(i18n.t('dashboard.source.a.title'))}">${htmlEncode(i18n.t('dashboard.source.a.textContent'))}</a>`;
}

// For the user's own reply, the person they replied to
function getAddContactHTML(note) {
  const person = (note.creator?.iri === Config.User.IRI) ? note.context?.parent?.creator : note.creator;
  const iri = person?.iri;
  if (!iri || iri === Config.User.IRI || (Config.User.Knows || []).includes(iri)) return '';
  const name = person.name || iri;
  return `<p><button class="add-contact" data-contact="${htmlEncode(iri)}" type="button">${htmlEncode(i18n.t('dashboard.for-you.add-contact.button.textContent', { name, interpolation: { escapeValue: false } }))}</button> <span>${htmlEncode(i18n.t('dashboard.for-you.add-contact.p.textContent', { name, interpolation: { escapeValue: false } }))}</span></p>`;
}

async function addContact(button) {
  const iri = button.dataset.contact;
  button.disabled = true;
  try {
    await addUserKnows(iri);
    document.querySelectorAll('#for-you button.add-contact').forEach(b => {
      if (b.dataset.contact === iri) b.parentNode.remove();
    });
  }
  catch (e) {
    console.warn('dokieli: could not add contact', iri, e);
    button.disabled = false;
  }
}

function getNoteMetaHTML(note) {
  const parts = [];
  const documentHTML = getNoteDocumentHTML(note);
  if (documentHTML) {
    parts.push(`<span data-i18n="dashboard.recent-annotations.on">${i18n.t('dashboard.recent-annotations.on.textContent')}</span> ${documentHTML}`);
  }
  const time = getTimeHTML(note.datetime);
  if (time) parts.push(time);
  if (note.visibility) {
    parts.push(`<span data-i18n="dashboard.recent-annotations.${note.visibility}">${i18n.t(`dashboard.recent-annotations.${note.visibility}.textContent`)}</span>`);
  }
  const tags = (note.body || []).filter(b => (b.purpose === 'tagging' || b.purpose === ns.oa.tagging.value) && b.value).map(b => `<span>${htmlEncode(b.value)}</span>`);
  parts.push(...tags);
  const source = getNoteSourceHTML(note);
  if (source) parts.push(source);
  return parts.length ? `<p>${parts.join(' · ')}</p>` : '';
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

// Status from the local copies: unsaved when the newest copy was not written to the storage, otherwise the document's publication status
async function getRecentDocument(entry) {
  const { collection, latest } = entry.local || {};
  const doc = latest?.content ? new DOMParser().parseFromString(latest.content, 'text/html') : null;
  const title = (entry.title || doc?.querySelector('main h1, article h1, h1')?.textContent || doc?.title || '').trim() || entry.url;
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

  const saved = entry.saved || (collection && await wasEverSaved(collection, latest));
  const placeHTML = saved
    ? htmlEncode(new URL(entry.url).host)
    : `<span data-i18n="dashboard.continue-writing.this-browser">${i18n.t('dashboard.continue-writing.this-browser.textContent')}</span>`;
  const time = datetime ? ` ${getTimeHTML(datetime)}` : '';

  return {
    datetime,
    html: `<li class="${status}-item"><span data-i18n="dashboard.continue-writing.${status}">${i18n.t(`dashboard.continue-writing.${status}.textContent`)}</span><a href="${htmlEncode(entry.url)}">${htmlEncode(title)}</a><span>${placeHTML} · <span data-i18n="dashboard.continue-writing.${verb}">${i18n.t(`dashboard.continue-writing.${verb}.textContent`)}</span>${time}</span></li>`
  };
}

// Whether any local copy was written to the storage, checking a few of the newest
const savedCollections = new Map();
async function wasEverSaved(collection, latest) {
  if (latest?.published) return true;
  if (savedCollections.has(collection.id)) return savedCollections.get(collection.id);

  let saved = false;
  for (const id of collection.items.slice(1, 20)) {
    if ((await getDeviceStorageItem(id))?.published) {
      saved = true;
      break;
    }
  }
  savedCollections.set(collection.id, saved);
  return saved;
}

function formatRelativeTime(datetime) {
  const seconds = (new Date(datetime) - Date.now()) / 1000;
  const units = [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]];
  try {
    const rtf = new Intl.RelativeTimeFormat(Config.User.UI?.Language || undefined, { numeric: 'auto' });
    const [unit, size] = units.find(([, size]) => Math.abs(seconds) >= size) || ['second', 1];
    return rtf.format(Math.round(seconds / size), unit);
  }
  catch {
    return formatDateTime(datetime);
  }
}

function formatDateTime(datetime) {
  try {
    return new Intl.DateTimeFormat(Config.User.UI?.Language || undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(datetime));
  }
  catch {
    return datetime;
  }
}
