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
import { addUserKnows, removeUserKnows } from '../src/profile.js';
import { getSubjectInfo, getUserContacts } from '../src/graph.js';
import { updateDeviceStorageProfile } from '../src/storage.js';
import { isHttpOrHttpsProtocol } from '../src/uri.js';
import { removeChildren } from '../src/utils/html.js';
import { htmlEncode, sanitizeIRI, sanitizeInsertAdjacentHTML } from '../src/utils/sanitization.js';
import { getViewURL } from './index.js';

let loadToken = 0;

// The user's contacts (foaf:knows), searchable, with a WebID field to add more; rows as in the Permissions list
export function initContacts() {
  const list = document.querySelector('#contacts-list ul.contacts');
  if (!list) return;

  const search = document.getElementById('contacts-search-input');
  search?.addEventListener('input', () => filterContacts(list));

  list.addEventListener('click', e => {
    const button = e.target.closest('button.remove-contact');
    if (button) removeContact(list, button);
  });

  const input = document.getElementById('contacts-add-input');
  const button = document.querySelector('#contacts-add button.add-contact');
  button?.addEventListener('click', () => addContact(list));
  input?.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addContact(list);
    }
  });

  let authReady = false;
  const onAuthReady = () => {
    authReady = true;
    showContacts(list);
  };
  showContacts(list);
  document.addEventListener('dokieli:auth-ready', onAuthReady);
  document.addEventListener('dokieli:contacts', () => syncContacts(list));
  Promise.resolve(Config.AuthReady).finally(() => { if (!authReady) onAuthReady(); });
}

async function showContacts(list) {
  const token = ++loadToken;
  const status = document.querySelector('#contacts-list div > p[data-i18n]');
  const forms = [document.getElementById('contacts-add'), document.getElementById('contacts-search')];

  if (!Config.User.IRI) {
    removeChildren(list);
    forms.forEach(node => { if (node) node.hidden = true; });
    setStatus(status, 'contacts.signed-out');
    return;
  }
  forms.forEach(node => { if (node) node.hidden = false; });

  // Known profiles first, then the profile's foaf:knows, each added as its profile is read
  Object.values(Config.User.Contacts || {}).forEach(subject => upsertContact(list, subject));
  if (!list.children.length) setStatus(status, 'contacts.loading');

  let iris = [];
  try {
    iris = await getUserContacts(Config.User.IRI) || [];
  }
  catch (e) {
    console.warn('dokieli: could not read contacts', e);
  }
  if (token !== loadToken) return;

  await Promise.allSettled(iris.filter(iri => iri !== Config.User.IRI).map(async iri => {
    if (!Config.User.Contacts?.[iri]) upsertContact(list, { IRI: iri });
    const subject = await getSubjectInfo(iri).catch(() => undefined);
    if (token !== loadToken || !subject?.IRI) return;
    Config.User.Contacts = Config.User.Contacts || {};
    Config.User.Contacts[iri] = subject;
    upsertContact(list, { ...subject, IRI: iri });
  }));
  if (token !== loadToken) return;

  // Contacts no longer in the profile
  const current = new Set(iris);
  list.querySelectorAll(':scope > li').forEach(li => { if (!current.has(li.dataset.contact)) li.remove(); });

  if (iris.length) updateDeviceStorageProfile(Config.User);
  sortContacts(list);
  if (!list.children.length) setStatus(status, 'contacts.empty');
  filterContacts(list);
}

function getContactHTML(subject) {
  const iri = subject.IRI;
  const name = subject.Name || iri;
  const image = subject.Image || Config.IconBase64['.fas.fa-user-secret'];
  const remove = i18n.t('contacts.remove.button.title', { name, interpolation: { escapeValue: false } });
  return `<li data-contact="${htmlEncode(iri)}" id="contact-${encodeURIComponent(iri)}"><img alt="" height="40" src="${htmlEncode(image)}" width="40" /><a dir="auto" href="${htmlEncode(getViewURL('profile', new URLSearchParams({ profile: iri })), { mode: 'attribute' })}">${htmlEncode(name)}</a>${subject.Name ? ` <span dir="ltr">${htmlEncode(iri)}</span>` : ''}<button class="remove-contact" data-i18n="contacts.remove.button" title="${htmlEncode(remove)}" type="button">${htmlEncode(i18n.t('contacts.remove.button.textContent'))}</button></li>`;
}

function upsertContact(list, subject) {
  if (!subject?.IRI) return;
  const existing = [...list.children].find(li => li.dataset.contact === subject.IRI);
  // A row with a name is not replaced by one without
  if (existing && !subject.Name) return existing;
  sanitizeInsertAdjacentHTML(list, 'beforeend', getContactHTML(subject));
  const li = list.lastElementChild;
  if (existing) existing.replaceWith(li);
  filterContacts(list);
  return li;
}

function sortContacts(list) {
  const name = li => (li.querySelector('a')?.textContent || '').toLocaleLowerCase();
  [...list.children].sort((a, b) => name(a).localeCompare(name(b))).forEach(li => list.appendChild(li));
}

function filterContacts(list) {
  const query = (document.getElementById('contacts-search-input')?.value || '').trim().toLocaleLowerCase();
  let shown = 0;
  [...list.children].forEach(li => {
    li.hidden = !!query && !li.textContent.toLocaleLowerCase().includes(query);
    if (!li.hidden) shown++;
  });

  const status = document.querySelector('#contacts-list div > p[data-i18n]');
  if (!Config.User.IRI) return;
  if (shown) status.hidden = true;
  else if (query) setStatus(status, 'contacts.no-matches');
  else if (status.getAttribute('data-i18n') !== 'contacts.loading') setStatus(status, 'contacts.empty');
}

async function syncContacts(list) {
  const knows = (Config.User.Knows || []).filter(iri => iri !== Config.User.IRI);
  [...list.children].forEach(li => { if (!knows.includes(li.dataset.contact)) li.remove(); });

  await Promise.allSettled(knows.filter(iri => ![...list.children].some(li => li.dataset.contact === iri)).map(async iri => {
    upsertContact(list, { IRI: iri });
    const subject = await getSubjectInfo(iri).catch(() => undefined);
    if (!subject?.IRI || !(Config.User.Knows || []).includes(iri)) return;
    Config.User.Contacts = Config.User.Contacts || {};
    Config.User.Contacts[iri] = subject;
    upsertContact(list, { ...subject, IRI: iri });
  }));
  sortContacts(list);
  filterContacts(list);
}

async function addContact(list) {
  const input = document.getElementById('contacts-add-input');
  const button = document.querySelector('#contacts-add button.add-contact');
  const iri = sanitizeIRI(input.value.trim());
  document.querySelector('#contacts-add [role="status"]')?.remove();
  if (!iri || !isHttpOrHttpsProtocol(iri)) return;

  const showStatus = (key, options) => {
    sanitizeInsertAdjacentHTML(button, 'afterend', `<span role="status">${htmlEncode(i18n.t(`${key}.textContent`, { ...options, interpolation: { escapeValue: false } }))}</span>`);
  };

  const listed = [...list.children].find(li => li.dataset.contact === iri);
  if (listed) {
    input.value = '';
    showStatus('contacts.add.already');
    listed.scrollIntoView({ block: 'nearest' });
    return;
  }

  button.disabled = true;
  const subject = await getSubjectInfo(iri).catch(() => undefined);
  if (!subject?.IRI) {
    button.disabled = false;
    showStatus('dialog.share-resource-add-contact.no-profile');
    return;
  }

  try {
    await addUserKnows(subject.IRI);
  }
  catch (error) {
    button.disabled = false;
    showStatus('dialog.share-resource-add-contact.save-failed', { error: [error?.status, error?.message].filter(Boolean).join(' ') });
    return;
  }

  button.disabled = false;
  input.value = '';
  Config.User.Contacts = Config.User.Contacts || {};
  Config.User.Contacts[subject.IRI] = subject;
  updateDeviceStorageProfile(Config.User);
  upsertContact(list, subject);
  sortContacts(list);
  showStatus('contacts.add.added', { name: subject.Name || subject.IRI });
}

async function removeContact(list, button) {
  const li = button.closest('li');
  const iri = li?.dataset.contact;
  if (!iri) return;
  const name = li.querySelector('a')?.textContent || iri;
  const status = document.querySelector('#contacts-list div > p[data-i18n]');

  button.disabled = true;
  li.querySelector('.error')?.remove();
  try {
    await removeUserKnows(iri);
  }
  catch (error) {
    button.disabled = false;
    sanitizeInsertAdjacentHTML(li, 'beforeend', `<span class="error" role="status">${htmlEncode(i18n.t('contacts.remove.failed.textContent', { error: [error?.status, error?.message].filter(Boolean).join(' '), interpolation: { escapeValue: false } }))}</span>`);
    return;
  }

  // Focus stays on the list rather than falling back to the page
  const next = li.nextElementSibling || li.previousElementSibling;
  li.remove();
  next?.querySelector('button.remove-contact')?.focus();
  filterContacts(list);
  if (!list.children.length) setStatus(status, 'contacts.empty');
  document.querySelector('#contacts-add [role="status"]')?.remove();
  sanitizeInsertAdjacentHTML(document.querySelector('#contacts-add button.add-contact'), 'afterend', `<span role="status">${htmlEncode(i18n.t('contacts.remove.removed.textContent', { name, interpolation: { escapeValue: false } }))}</span>`);
}

function setStatus(node, key) {
  if (!node) return;
  node.hidden = false;
  node.setAttribute('data-i18n', key);
  node.textContent = i18n.t(`${key}.textContent`);
}
