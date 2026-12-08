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
import { getSubjectInfo, getUserContacts } from './graph.js';
import { updateDeviceStorageProfile } from './storage.js';

let contactsRequest = null;

export function loadUserContacts() {
  if (!Config.User?.IRI) return Promise.resolve();
  if (contactsRequest) return contactsRequest;
  if (Object.keys(Config.User.Contacts || {}).length) return Promise.resolve();

  contactsRequest = getUserContacts(Config.User.IRI)
    .then(contacts => {
      // Mixed content blocks http: contacts on https: pages
      const readable = window.location.protocol === 'https:' ? (contacts || []).filter(iri => !iri.toLowerCase().startsWith('http:')) : (contacts || []);
      return Promise.allSettled(readable.map(iri => getSubjectInfo(iri).then(subject => {
        if (!subject?.IRI) return;
        Config.User.Contacts = Config.User.Contacts || {};
        Config.User.Contacts[iri] = subject;
      })));
    })
    .then(() => updateDeviceStorageProfile(Config.User))
    .catch(error => {
      contactsRequest = null;
      console.warn('dokieli: could not read contacts', error);
    });

  return contactsRequest;
}

export function filterContacts(query = '', { exclude = [], limit } = {}) {
  const contacts = Config.User.Contacts || {};
  const q = query.trim().toLowerCase();
  const excluded = new Set(exclude);
  const matches = Object.keys(contacts)
    .filter(iri => !excluded.has(iri))
    .filter(iri => {
      const contact = contacts[iri] || {};
      return !q || [iri, contact.Name, contact.IRI, contact.URL].some(value => value?.toLowerCase().includes(q));
    })
    .sort((a, b) => (contacts[a]?.Name || a).localeCompare(contacts[b]?.Name || b));
  return limit ? matches.slice(0, limit) : matches;
}

export function handleSuggestionKeys(e, list) {
  const items = [...list.children];
  if (!items.length) return;
  const current = items.findIndex(li => li.classList.contains('active'));

  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const next = e.key === 'ArrowDown' ? (current + 1) % items.length : (current <= 0 ? items.length - 1 : current - 1);
    items.forEach(li => li.classList.remove('active'));
    items[next].classList.add('active');
    items[next].scrollIntoView({ block: 'nearest' });
  }
  else if (e.key === 'Enter') {
    e.preventDefault();
    (items[current] || items[0]).click();
  }
  else if (e.key === 'Escape') {
    list.replaceChildren();
  }
}
