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

import { get as idbGet, set as idbSet, del as idbDel, entries as idbEntries } from 'idb-keyval';

// Named database to avoid colliding with idb-keyval's default store.
const DB_NAME = 'dokieli';
const STORE_NAME = 'keyval';
const store = createStore();

function openDatabase(version) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, version);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function createStore() {
  let dbp;

  const getDB = () => {
    if (dbp) return dbp;

    dbp = openDatabase().then(db => {
      if (db.objectStoreNames.contains(STORE_NAME)) return db;

      const version = db.version + 1;
      db.close();
      return openDatabase(version);
    }).then(db => {
      db.onclose = () => { dbp = undefined; };
      db.onversionchange = () => { db.close(); dbp = undefined; };
      return db;
    });
    dbp.catch(() => { dbp = undefined; });

    return dbp;
  };

  return (txMode, callback) => getDB().then(db => callback(db.transaction(STORE_NAME, txMode).objectStore(STORE_NAME)));
}

function get(key) {
  return idbGet(key, store);
}
function set(key, value) {
  return idbSet(key, value, store);
}
function del(key) {
  return idbDel(key, store);
}

import Config from './config.js';
import { getDateTimeISO, generateAttributeId } from './util.js';
import { getDocument, updateMutableResource } from './doc.js';
import { domSanitize } from './utils/sanitization.js';

export async function updateDeviceStorageDocumentWithItem(key, data, options = {}) {
  if (!key) { return Promise.resolve(); }

  const documentOptions = {
    ...Config.DOMProcessing,
    format: true,
    sanitize: true,
    normalize: true
  };

  data = data || getDocument(null, documentOptions);

  var collection = await getDeviceStorageItem(key);
  // console.log(collection);

  var id = `${key}#${generateAttributeId()}`;

  var datetime = getDateTimeISO();

  if (!collection) {
    collection = {
      "@context": [
        "https://www.w3.org/ns/activitystreams",
        { "digestSRI": "https://www.w3.org/2018/credentials#digestSRI" }
      ],
      id: key,
      type: "OrderedCollection",
      items: [],
      autoSave: true
    }
  }

  // Only baselines are published; a first edit stays restorable
  const itemOptions = { ...options, datetime: options.datetime || datetime, collectionKey: key };

  collection['updated'] = itemOptions.datetime;
  collection.autoSave = (itemOptions.autoSave !== undefined) ? itemOptions.autoSave : collection.autoSave;
  collection.items.unshift(id);

  //TODO: Reconsider this key (which is essentially Config.DocumentURL) because there is a possibility that some other thing on that page will use the same key? We don't want to conflict with that. Perhaps the key in storage should be something unique, e.g., UUID, digestSRI, or something dokieli-specific? Probably dokieli-specific because we need to have a deterministic way of recalling it. Even if it is just `do-${Config.DocumentURL}` which would be sufficient.. or even digestSRI(Config.DocumentURL)
  await set(key, collection);

  Config.AutoSave.Items[itemOptions.collectionKey] ||= {};
  Config.AutoSave.Items[itemOptions.collectionKey]['IndexedDB'] ||= {};

  console.log(datetime + `: ${key} saved.`);

  await addDeviceStorageDocumentItem(id, data, itemOptions);
}

export async function setDeviceStorageItem(id, data) {
  await set(id, data);
}

export async function updateDeviceStorageItem(id, data) {
  let item = await getDeviceStorageItem(id);

  if (!item) { return; }

  item = {
    ...item,
    ...data
  }

  await set(id, item);
}

export async function addDeviceStorageDocumentItem(id, data, options = {}) {
  const documentOptions = {
    ...Config.DOMProcessing,
    format: true,
    sanitize: true,
    normalize: true
  };

  data = data || getDocument(null, documentOptions);

  var datetime = options.datetime || getDateTimeISO();

  var item = {
    "@context": [
      "https://www.w3.org/ns/activitystreams",
      { "digestSRI": "https://www.w3.org/2018/credentials#digestSRI" }
    ],
    id: id,
    type: "Document",
    updated: datetime,
    mediaType: "text/html",
    content: data,
    digestSRI: options.digestSRI,
    partOf: options.collectionKey
  };

  if (options['published']) {
    item['published'] = options['published'];
  }

  if (Config.User) {
    item['actor'] = Config.User.IRI;
  }

  await set(id, item);

  // if (options.autoSave) {
  Config.AutoSave.Items[options.collectionKey]['IndexedDB']['updated'] = item.updated;
  // }

  console.log(datetime + `: ${id} saved.`);
}

export function updateHTTPStorageDocument(url, data, options = {}) {
  const documentOptions = {
    ...Config.DOMProcessing,
    format: true,
    sanitize: true,
    normalize: true
  };

  data = data || getDocument(null, documentOptions);

  var datetime = getDateTimeISO();

  updateMutableResource(url).catch(() => {});

  // if (options.autoSave) {
  // Config.AutoSave.Items[url]['http']['updated'] = datetime;
  // }

  console.log(datetime + ': Document saved.');
}

export async function updateStorage(key, data, options = {}) {
  if (!key && !data) return;

  options['method'] = 'IndexedDB';

  switch (options.method) {
    default:
    case 'IndexedDB':
      await updateDeviceStorageDocumentWithItem(key, data, options);
      break;

    case 'http':
      updateHTTPStorageDocument(key, data, options);
      break;
  }
}



export function removeDeviceStorageItem(key) {
  if (!key) { return Promise.resolve(); }

  console.log(getDateTimeISO() + ': ' + key + ' removed from local storage.')

  if (Config.WebExtensionEnabled) {
    var browser = (typeof browser !== 'undefined') ? browser : chrome;

    return browser.storage.local.remove(key);
  }
  else {
    return del(key);
  }
}

export async function removeDeviceStorageDocumentFromCollection(collectionKey, itemKey) {
  if (!itemKey) return Promise.resolve();

  const collection = await getDeviceStorageItem(collectionKey);

  if (!collection) return;

  await removeDeviceStorageItem(itemKey);

  const index = collection.items.indexOf(itemKey);
  if (index !== -1) {
    collection.items.splice(index, 1);
    await set(collectionKey, collection)
  }
}

export async function removeDeviceStorageDocumentItems(key) {
  // console.log(key)
  if (!key) return Promise.resolve();
  const collection = await getDeviceStorageItem(key);
  // console.log(collection)

  if (!collection) return;

  if (collection.items) {
    for (const item of collection.items) {
      console.log(item)
      await removeDeviceStorageItem(item);
    }
  }

  await removeDeviceStorageItem(key);
}

export async function removeDeviceStorageAsSignOut() {
  removeDeviceStorageDocumentItems(Config.DocumentURL);

  removeDeviceStorageItem('DO.Config.User');
  removeDeviceStorageItem('DO.Config.OIDC');
  // The workspace's last results
  removeDeviceStorageItem('DO.Workspace');

  // Notifications are an activity trace; sign-out clears them like document items
  await clearMessageLog();
}

const MESSAGE_LOG_KEY = 'DO.MessageLog';
const MESSAGE_LOG_LIMIT = 200;
let messageLogLoaded = Promise.resolve();

// Restores the log from earlier sessions; messages added meanwhile stay first
export function loadMessageLog() {
  messageLogLoaded = (async () => {
    let stored = await getDeviceStorageItem(MESSAGE_LOG_KEY).catch(() => null);
    // Moves a log kept in localStorage by earlier versions
    try {
      const legacy = window.localStorage.getItem('dokieli.messageLog');
      if (legacy !== null && !Array.isArray(stored)) {
        stored = JSON.parse(legacy);
        await setDeviceStorageItem(MESSAGE_LOG_KEY, stored);
      }
      window.localStorage.removeItem('dokieli.messageLog');
    } catch {}
    if (!Array.isArray(stored)) return;
    stored.slice(0, MESSAGE_LOG_LIMIT).forEach(m => {
      if (m && m.notification && typeof m.content === 'string') {
        Config.MessageLog.push({ ...m, content: domSanitize(m.content) });
      }
    });
  })();
  return messageLogLoaded;
}

export async function saveMessageLog() {
  await messageLogLoaded;
  const log = JSON.parse(JSON.stringify(Config.MessageLog.filter(m => m.notification).slice(0, MESSAGE_LOG_LIMIT)));
  return setDeviceStorageItem(MESSAGE_LOG_KEY, log).catch(() => {});
}

export async function clearMessageLog() {
  await messageLogLoaded;
  Config.MessageLog.length = 0;
  try { window.localStorage.removeItem('dokieli.messageLog'); } catch {}
  return removeDeviceStorageItem(MESSAGE_LOG_KEY);
}

export function getDeviceStorageItem(key) {
  if (!key) { return Promise.resolve(); }

  if (Config.WebExtensionEnabled) {
    if (typeof browser !== 'undefined') {
      return browser.storage.local.get(key).then(o => { return o[key]; });
    }
    else {
      var value = {};
      chrome.storage.local.get(key, o => { value = o[key]; })

       
      return new Promise((resolve, reject) => {
        window.setTimeout(() => {
          return resolve(value)
        }, 50);
      });
    }
  }
  else {
    return get(key);
  }
}

// Local copies of documents, most recently updated first
export async function getDeviceStorageDocuments() {
  if (Config.WebExtensionEnabled) return [];

  let items;
  try { items = await idbEntries(store); }
  catch { return []; }

  return items
    .map(([, value]) => value)
    .filter(value => value?.type === 'OrderedCollection' && /^https?:/.test(value.id) && value.items?.length)
    .sort((a, b) => (b.updated || '').localeCompare(a.updated || ''));
}

// Encrypted at rest whatever the key is for; keyAgreement keeps its original slot so existing devices still find their key
const KEYSTORE_KEYS = {
  keyAgreement: 'DO.Config.E2EE.Keystore',
  assertion: 'DO.Config.Signing.Keystore',
  dataIntegrity: 'DO.Config.DataIntegrity.Keystore'
};

export function getEncryptedKeystore(purpose = 'keyAgreement') {
  return get(KEYSTORE_KEYS[purpose]);
}

export function setEncryptedKeystore(keystore, purpose = 'keyAgreement') {
  return set(KEYSTORE_KEYS[purpose], keystore);
}

export function removeEncryptedKeystore(purpose = 'keyAgreement') {
  return del(KEYSTORE_KEYS[purpose]);
}

export function updateBrowserStorageOIDC() {
  return set('DO.Config.OIDC', Config.OIDC);
}

export function updateDeviceStorageProfile(User) {
  if (!User.IRI) { return Promise.resolve({ 'message': 'User.IRI is not set' }); }

  var U = { ...User };
  var key = 'DO.Config.User';

  var id = generateAttributeId();
  var datetime = getDateTimeISO();

  // Graphs are large and reconstructable, so we don't persist them.
  U.Graph && delete U.Graph;
  U.Preferences?.graph && delete U.Preferences.graph;
  Object.entries(U.Contacts || {}).forEach(([key, contact]) => {
    contact.Graph && delete contact.Graph;
    contact.Preferences?.graph && delete contact.Preferences.graph;
  });

  var object = {
    "@context": "https://www.w3.org/ns/activitystreams",
    "id": id,
    "type": "Update",
    "object": {
      "id": key,
      "type": "Profile",
      "describes": U
    },
    "datetime": datetime,
    "actor": U.IRI
  };

  if (Config.WebExtensionEnabled) {
    if (typeof browser !== 'undefined') {
      return browser.storage.local.set({ [key]: object });
    }
    else {
      return Promise.resolve(chrome.storage.local.set({ [key]: object }));
    }
  }
  else {
    return set(key, object);
  }
}
