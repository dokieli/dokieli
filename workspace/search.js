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

// Search over the user's documents and annotations; the query engine loads on the first search
import Config from '../src/config.js';
import { i18n } from '../src/i18n.js';
import { lazyImport } from '../src/utils/lazy.js';
import { getButtonHTML } from '../src/ui/buttons.js';
import { filterContacts, handleSuggestionKeys, loadUserContacts } from '../src/contacts.js';
import { removeChildren } from '../src/utils/html.js';
import { htmlEncode, sanitizeInsertAdjacentHTML } from '../src/utils/sanitization.js';
import { getTimeHTML } from './time.js';
import { getViewParams, getViewURL } from './index.js';

const Params = ['search', 'type', 'template', 'from', 'to', 'tags', 'author', 'within'];
const Templates = {
  article: 'http://schema.org/Article',
  slideshow: 'http://purl.org/ontology/bibo/Slideshow',
  'curriculum-vitae': 'http://w3id.org/roh#CurriculumVitae',
  specification: 'http://usefulinc.com/ns/doap#Specification',
  questionnaire: 'http://schema.org/Question'
};
let noteDismissed = false;
// Index documents read within this time are not read again
const FreshFor = 30000;
let token = 0;
let searchedAt = 0;

function loadQuery() {
  return lazyImport(() => import(/* webpackChunkName: "query" */ '../src/query.js'));
}

// The search is in the fragment, e.g., #search=notes&type=document
function getSearchParams() {
  return getViewParams();
}

function setSearchParams(params, { push = false } = {}) {
  history[push ? 'pushState' : 'replaceState']({}, '', getViewURL('search', params));
}

// The address holds the search: the form's values, and where it is searching in, which the form has no field for
function setAddress(form, { push = false } = {}) {
  const within = getSearchParams().get('within');
  const params = new URLSearchParams();
  new FormData(form).forEach((value, key) => { if (String(value).trim()) params.set(key, String(value).trim()); });
  if (params.get('template') && params.get('type') === 'annotation') params.set('type', 'document');
  if (within && !document.getElementById('search-within').hidden) params.set('within', within);
  setSearchParams(params, { push });
}

export function initSearch() {
  const form = document.getElementById('search-form');
  form.addEventListener('submit', e => {
    e.preventDefault();
    setAddress(form, { push: true });
    runSearch();
  });
  // Filters apply as they change; typing in the search box waits for Enter
  const input = document.getElementById('search-q');
  input.addEventListener('input', () => setSearchButton(input));
  form.addEventListener('change', e => {
    if (e.target.name === 'search') return;
    setAddress(form);
    runSearch();
  });

  initAuthorSuggestions(form);

  document.getElementById('search-results').addEventListener('click', e => {
    const button = e.target.closest('button[data-tag]');
    if (!button) return;
    document.getElementById('search-tags').value = button.dataset.tag;
    form.dispatchEvent(new Event('change'));
  });

  form.querySelector('button.remove-within').addEventListener('click', () => {
    document.getElementById('search-within').hidden = true;
    setAddress(form);
    runSearch();
  });

  // The note about basic search stays closed until the search view is left or the page is reloaded; not button.close, which removes its parent
  const note = document.getElementById('search-note');
  sanitizeInsertAdjacentHTML(note, 'beforeend', getButtonHTML({ button: 'close', key: 'close.button', buttonClass: 'dismiss' }));
  note.querySelector('button.dismiss').addEventListener('click', () => {
    noteDismissed = true;
    note.hidden = true;
  });
  document.addEventListener('dokieli:view', e => {
    if (e.detail?.view === 'search') noteDismissed = false;
  });

  // Clearing removes the text and every filter, and puts the cursor back in the search box
  form.querySelector('button.clear-search').addEventListener('click', () => {
    setSearchParams(new URLSearchParams(), { push: true });
    runSearch();
    document.getElementById('search-q').focus();
  });

  document.addEventListener('dokieli:search', runSearch);
  window.addEventListener('popstate', () => {
    if (!document.getElementById('search-view').hidden) runSearch();
  });
  document.addEventListener('dokieli:auth-ready', runSearch);
  runSearch();
}

function getParams() {
  const params = getSearchParams();
  return Object.fromEntries(Params.map(key => [key, params.get(key) || '']));
}

function setSearchButton(input) {
  document.querySelector('#search-query button[type="submit"]').disabled = !input.value.trim();
}

function initAuthorSuggestions(form) {
  const input = document.getElementById('search-author');
  const list = input.parentNode.querySelector('.suggestions');

  const pick = value => {
    input.value = value;
    list.replaceChildren();
    form.dispatchEvent(new Event('change'));
  };

  const show = () => {
    const query = input.value.trim().toLowerCase();
    const user = Config.User.IRI && [Config.User.IRI, Config.User.Name, Config.User.URL].some(value => !query || value?.toLowerCase().includes(query)) ? [Config.User.IRI] : [];
    const people = [...user, ...filterContacts(query, { exclude: [Config.User.IRI] })];
    list.replaceChildren();
    sanitizeInsertAdjacentHTML(list, 'beforeend', people.map(iri => {
      const person = iri === Config.User.IRI ? Config.User : Config.User.Contacts[iri];
      const image = person?.Image || Config.IconBase64['.fas.fa-user-secret'];
      return `<li data-iri="${htmlEncode(iri)}"><img alt="" height="32" src="${htmlEncode(image)}" width="32" /><span title="${htmlEncode(iri)}">${htmlEncode(person?.Name || iri)}</span></li>`;
    }).join(''));
  };

  input.addEventListener('focus', () => {
    show();
    loadUserContacts().then(() => { if (document.activeElement === input) show(); });
  });
  input.addEventListener('input', show);
  input.addEventListener('blur', () => list.replaceChildren());
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !list.querySelector('li.active')) {
      e.preventDefault();
      pick(input.value.trim());
      return;
    }
    handleSuggestionKeys(e, list);
  });
  list.addEventListener('mousedown', e => e.preventDefault());
  list.addEventListener('click', e => {
    const item = e.target.closest('li[data-iri]');
    if (item) pick(item.dataset.iri);
  });
}

// Tags as typed, e.g., "poverty, open data"
const getTags = value => value.split(',').map(tag => tag.trim()).filter(Boolean);

// The page's address holds the search, so it can be shared, bookmarked and gone back to
function showParams(params) {
  const input = document.getElementById('search-q');
  if (document.activeElement !== input) input.value = params.search;
  setSearchButton(input);
  document.querySelectorAll('#search-filters input[name="type"]').forEach(radio => { radio.checked = radio.value === params.type; });
  ['template', 'from', 'to', 'tags', 'author'].forEach(key => { document.getElementById(`search-${key}`).value = params[key]; });
  const within = document.getElementById('search-within');
  within.hidden = !params.within;
  const link = within.querySelector('a');
  link.href = params.within || '';
  link.textContent = params.within ? getPlace(params.within) : '';
  document.querySelector('#search-filters button.clear-search').hidden = !Params.some(key => params[key]);
}

function showNote(show) {
  document.getElementById('search-note').hidden = !show || noteDismissed;
}

function setStatus(key) {
  const status = document.querySelector('#search-results > div > p:not(#search-note)');
  status.hidden = !key;
  if (!key) return;
  status.setAttribute('data-i18n', key);
  status.textContent = i18n.t(`${key}.textContent`);
}

async function runSearch() {
  const current = ++token;
  const params = getParams();
  showParams(params);
  const list = document.querySelector('#search-results ul');
  removeChildren(list);
  showNote(false);

  const tags = getTags(params.tags);
  if (!params.search.trim() && !tags.length && !params.author && !params.template && !params.within) return setStatus('search.empty-query');
  if (!Config.User.IRI || !Config.Session?.isActive) return setStatus('search.signed-out');

  setStatus('search.searching');
  let results;
  try {
    const query = await loadQuery();
    if (Date.now() - searchedAt > FreshFor) await query.invalidateQueryCache();
    const sources = await query.getSearchSources();
    if (current !== token) return;
    if (!sources.length) return setStatus('search.no-index');
    // Without a search service, results come from dokieli's index documents
    showNote(!sources.some(source => source?.type === 'sparql'));
    searchedAt = Date.now();
    results = await query.search({
      text: params.search,
      types: Templates[params.template] ? ['document'] : (params.type ? [params.type] : undefined),
      template: Templates[params.template],
      from: params.from && `${params.from}T00:00:00`,
      to: params.to && `${params.to}T23:59:59.999`,
      tags,
      author: params.author,
      within: params.within,
      sources
    });
  }
  catch (e) {
    console.log('Search failed:', e);
    if (current === token) setStatus('search.error');
    return;
  }
  if (current !== token) return;

  if (!results.length) return setStatus('search.no-results');
  setStatus();
  sanitizeInsertAdjacentHTML(list, 'beforeend', results.map(getResultHTML).join(''));
}

// Where a result is, e.g., example.org/notes/paper.html for an annotation's target
function getPlace(url) {
  try {
    const u = new URL(url);
    return u.host + u.pathname;
  }
  catch (e) {
    return url;
  }
}

// Editors, else authors, else contributors, linked to them
function getPeopleHTML(people = {}) {
  const role = ['editor', 'author', 'contributor'].find(r => people[r]?.length);
  if (!role) return '';
  const key = people[role].length > 1 ? `search.${role}s.dt` : `search.${role}.dt`;
  const names = people[role].map(person => `<a href="${htmlEncode(person.uri)}">${htmlEncode(person.name || getPlace(person.uri))}</a>`).join(', ');
  return `<dt data-i18n="${key}">${i18n.t(`${key}.textContent`)}</dt><dd>${names}</dd>`;
}

// An annotation links to what it is about, where it is shown in context; a document shows who made it and when it was modified, not its address
function getResultHTML(result) {
  const kind = result.kind === 'annotation' ? 'annotation' : 'document';
  const href = kind === 'annotation' ? (result.target || result.iri) : result.iri;
  const title = kind === 'document' ? (result.title || result.iri) : (result.text || result.quote || getPlace(href));
  // The quoted text under the comment, as the annotations list shows it
  const summary = kind === 'annotation' && result.text && result.quote ? `<p>“${htmlEncode(result.quote)}”</p>` : '';
  const tags = result.tags.length
    ? `<ul>${result.tags.map(tag => `<li><button data-tag="${htmlEncode(tag)}" type="button">${htmlEncode(tag)}</button></li>`).join('')}</ul>`
    : '';
  let meta;
  if (kind === 'document') {
    const modified = result.datetime ? `<dt data-i18n="search.modified.dt">${i18n.t('search.modified.dt.textContent')}</dt><dd>${getTimeHTML(result.datetime)}</dd>` : '';
    const details = getPeopleHTML(result.people) + modified;
    meta = details ? `<dl>${details}</dl>` : '';
  }
  else {
    meta = `<span>${htmlEncode(getPlace(href))}${result.datetime ? ` - ${getTimeHTML(result.datetime)}` : ''}</span>`;
  }
  return `<li class="${kind}-result"><span data-i18n="search.type.${kind}.label">${i18n.t(`search.type.${kind}.label.textContent`)}</span><a href="${htmlEncode(href)}">${htmlEncode(title)}</a>${summary}${tags}${meta}</li>`;
}
