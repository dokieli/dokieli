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
import Config from './config.js';
import { getResourceGraph } from './graph.js';
import { i18n } from './i18n.js';
import { escapeRDFLiteral, generateAttributeId } from './util.js';
import { showUserNameForm } from './ui/menu.js';
import { domSanitize, htmlEncode } from './utils/sanitization.js';
import { updateDeviceStorageProfile } from './storage.js';
import { patchResourceWithAcceptPatch } from './fetcher.js';
import { getBaseURL, stripFragmentFromString } from './uri.js';
import { setPublicRead } from './wac.js';
import { addMessageToLog, showActionMessage } from './doc.js';

// Writes foaf:name to the WebID profile, replacing any existing foaf:name. Other name properties are left as they are.
export async function saveUserName(name) {
  const webid = Config.User.IRI;

  if (!webid || !Config.User.Graph) return;

  await patchFreshProfile(g => patchUserName(name, g));
}

async function patchFreshProfile(patch) {
  const webid = Config.User.IRI;

  try {
    await patch(Config.User.Graph);
  } catch (e) {
    // 409 means the profile changed since it was loaded, so re-fetch and retry once
    if (e?.status !== 409) throw e;

    const { graph } = await getResourceGraph(stripFragmentFromString(webid));
    if (!graph) throw e;

    Config.User.Graph = graph.node(rdf.namedNode(webid));
    await patch(Config.User.Graph);
  }
}

const UserProperties = {
  description: { predicate: () => Config.ns.schema.description, field: 'Description' },
  homepage: { predicate: () => Config.ns.foaf.homepage, field: 'URL', iri: true },
  image: { predicate: () => Config.ns.foaf.img, field: 'Image', iri: true },
  nickname: { predicate: () => Config.ns.foaf.nick },
  'honorific-prefix': { predicate: () => Config.ns.schema.honorificPrefix },
  email: { predicate: () => Config.ns.foaf.mbox, iri: true, mailto: true }
};

const PronounProperties = ['subjectPronoun', 'objectivePronoun', 'possessivePronoun'];
PronounProperties.forEach(name => { UserProperties[name] = { predicate: () => Config.ns.solid[name] }; });

export async function saveUserPronouns(value) {
  const pronouns = value.split('/').map(part => part.trim()).slice(0, PronounProperties.length);
  while (pronouns.length && !pronouns[pronouns.length - 1]) pronouns.pop();

  for (const [index, name] of PronounProperties.entries()) {
    await saveUserProperty(name, pronouns[index] || '');
  }

  Config.User.Pronouns = pronouns.length ? pronouns.map(pronoun => domSanitize(pronoun)) : undefined;
  updateDeviceStorageProfile(Config.User);
}

const UserLists = {
  occupation: { predicate: () => Config.ns.schema.hasOccupation, field: 'Occupations' },
  interest: { predicate: () => Config.ns.foaf.interest, field: 'Interests' }
};

function getHTTPURL(value) {
  const url = new URL(value);
  if (!/^https?:$/.test(url.protocol)) throw new Error('Not a web address: ' + value);
  return url.href;
}

function getMailtoURL(value) {
  if (!/^[^\s@<>"']+@[^\s@<>"']+$/.test(value)) throw new Error('Not an email address: ' + value);
  return 'mailto:' + value;
}

export async function saveUserProperty(key, value) {
  const property = UserProperties[key];
  const webid = Config.User.IRI;

  if (!property || !webid || !Config.User.Graph) return;

  const predicate = property.predicate();
  const saved = value && property.iri ? (property.mailto ? getMailtoURL(value) : getHTTPURL(value)) : value;

  await patchFreshProfile(async g => {
    const patch = {};

    if (g.out(predicate).terms.length) {
      patch.delete = `<${webid}> <${predicate.value}> ?o .`;
      patch.where = patch.delete;
    }
    if (saved) {
      patch.insert = `<${webid}> <${predicate.value}> ${property.iri ? `<${saved}>` : `"${escapeRDFLiteral(saved)}"`} .`;
    }
    if (!patch.delete && !patch.insert) return;

    await patchResourceWithAcceptPatch(stripFragmentFromString(webid), [patch]);

    try {
      g.deleteOut(predicate);
      if (saved) g.addOut(predicate, property.iri ? rdf.namedNode(saved) : rdf.literal(saved));
    } catch (e) {
      console.log('Could not update in-memory profile graph:', e);
    }
  });

  if (!property.field) return;

  Config.User[property.field] = saved ? (property.iri ? saved : domSanitize(saved)) : undefined;
  updateDeviceStorageProfile(Config.User);
}

const ColorSchemes = { light: 'LightColorScheme', dark: 'DarkColorScheme', auto: 'SystemColorScheme' };

export function getUserTheme(g) {
  const saved = g.out(Config.ns.ui.colorScheme).values[0];
  return Object.keys(ColorSchemes).find(theme => Config.ns.ui[ColorSchemes[theme]].value === saved);
}

let themeSaves = Promise.resolve();

export function saveUserTheme(theme) {
  themeSaves = themeSaves
    .then(() => patchUserTheme(theme))
    .catch(e => console.log('Could not save the theme:', e));
  return themeSaves;
}

async function patchUserTheme(theme) {
  const webid = Config.User.IRI;
  if (!webid || !ColorSchemes[theme]) return;

  const { ensurePreferencesFile } = await import('./activity.js');
  const { url } = await ensurePreferencesFile();
  if (!url) return;

  const predicate = Config.ns.ui.colorScheme;
  const object = Config.ns.ui[ColorSchemes[theme]];
  const { graph } = await getResourceGraph(url, { 'Accept': 'text/turtle', 'Cache-Control': 'no-cache' }, { noCache: true });
  const saved = graph.node(rdf.namedNode(webid)).out(predicate).values;
  if (saved.length === 1 && saved[0] === object.value) return;

  const patch = { insert: `<${webid}> <${predicate.value}> <${object.value}> .` };
  if (saved.length) {
    patch.delete = `<${webid}> <${predicate.value}> ?o .`;
    patch.where = patch.delete;
  }
  await patchResourceWithAcceptPatch(url, [patch]);
}

const PhotoName = /\/profile-photo-\d+\.[a-z0-9]+$/;

function isUploadedPhoto(url) {
  return !!url && PhotoName.test(url) && getBaseURL(url) === getBaseURL(stripFragmentFromString(Config.User.IRI));
}

export async function removeUserPhoto() {
  const previous = Config.User.Image;

  if (!Config.User.IRI || !Config.User.Graph || !previous) return;

  await saveUserProperty('image', '');

  if (isUploadedPhoto(previous)) {
    await Config.Storage.delete(previous).catch(e => console.log('Could not delete ' + previous, e));
  }
}

export async function saveUserPhoto(file) {
  const webid = Config.User.IRI;

  if (!webid || !Config.User.Graph) return;
  if (!file?.type?.startsWith('image/')) throw new Error('Not an image: ' + file?.name);

  const ext = (file.name.match(/\.[a-z0-9]+$/i)?.[0] || '.' + file.type.split('/')[1].split('+')[0]).toLowerCase();
  const url = `${getBaseURL(stripFragmentFromString(webid))}profile-photo-${Date.now()}${ext}`;
  const previous = Config.User.Image;

  await Config.Storage.put(url, await file.arrayBuffer(), file.type);
  await setPublicRead(url, true).catch(e => console.log('Could not make ' + url + ' public', e));
  await saveUserProperty('image', url);

  if (previous !== url && isUploadedPhoto(previous)) {
    await Config.Storage.delete(previous).catch(e => console.log('Could not delete ' + previous, e));
  }
}

export async function makeUserPhotoPublic() {
  if (!Config.User.Image) return;

  await setPublicRead(Config.User.Image, true);
}

export function isUserPhotoPrivate(url) {
  return fetch(url, { method: 'HEAD', credentials: 'omit' }).then(response => [401, 403].includes(response.status)).catch(() => false);
}

function getUserValueLabelTerm(iri, graph = Config.User.Graph) {
  try {
    return graph?.node(rdf.namedNode(iri)).out(Config.ns.rdfs.label).terms[0];
  } catch (e) {
    return undefined;
  }
}

export function getUserValueLabel(iri, graph = Config.User.Graph) {
  const label = getUserValueLabelTerm(iri, graph)?.value || (graph === Config.User.Graph && Config.User.Labels?.[iri]);
  if (label) return domSanitize(label);

  const tail = iri.replace(/[/#]+$/, '').split(/[/#]/).pop();
  try {
    return decodeURIComponent(tail).replace(/_/g, ' ');
  } catch (e) {
    return tail;
  }
}

export async function addUserListValue(key, value, label) {
  const list = UserLists[key];
  const webid = Config.User.IRI;

  if (!list || !webid) return;

  const iri = getHTTPURL(value);
  if ((Config.User[list.field] || []).includes(iri)) return;

  const predicate = list.predicate();
  let insert = `<${webid}> <${predicate.value}> <${iri}> .\n`;
  if (label) insert += `<${iri}> <${Config.ns.rdfs.label.value}> "${escapeRDFLiteral(label)}" .\n`;

  await Config.Storage.patchWithConneg(stripFragmentFromString(webid), { insert });

  try {
    Config.User.Graph?.addOut(predicate, rdf.namedNode(iri));
    if (label) Config.User.Graph?.node(rdf.namedNode(iri)).addOut(Config.ns.rdfs.label, rdf.literal(label));
  } catch (e) {
    console.log('Could not update in-memory profile graph:', e);
  }

  if (label) Config.User.Labels = { ...Config.User.Labels, [iri]: label };
  Config.User[list.field] = (Config.User[list.field] || []).concat(iri);
  updateDeviceStorageProfile(Config.User);
}

export async function removeUserListValue(key, iri) {
  const list = UserLists[key];
  const webid = Config.User.IRI;

  if (!list || !webid) return;

  const predicate = list.predicate();
  const label = getUserValueLabelTerm(iri);
  let remove = `<${webid}> <${predicate.value}> <${iri}> .\n`;
  if (label && !label.language && iri.startsWith('http://www.wikidata.org/entity/')) {
    remove += `<${iri}> <${Config.ns.rdfs.label.value}> "${escapeRDFLiteral(label.value)}" .\n`;
  }

  await Config.Storage.patchWithConneg(stripFragmentFromString(webid), { delete: remove });

  try {
    Config.User.Graph?.deleteOut(predicate, rdf.namedNode(iri));
  } catch (e) {
    console.log('Could not update in-memory profile graph:', e);
  }

  Config.User[list.field] = (Config.User[list.field] || []).filter(value => value !== iri);
  updateDeviceStorageProfile(Config.User);
}

export async function sendUserMessage(inbox, to, text, { sign = false } = {}) {
  const activity = await import('./activity.js');
  if (sign) {
    return activity.postSignedMessage({ inbox, to, text });
  }
  const id = '#' + generateAttributeId();
  const as = Config.ns.as;
  const statements = `<dl about="${id}">
<dt>Object type</dt><dd><a about="${id}" href="${as.Note.value}" typeof="${as.Note.value}">Note</a></dd>
<dt>Content</dt><dd property="${as.content.value}">${htmlEncode(text)}</dd>
</dl>
`;

  return activity.notifyInbox({ type: ['as:Create'], inbox, object: id, to, statements });
}

export async function saveProfileWithMessage(save) {
  try {
    await save();
    const message = { content: i18n.t('message.profile.success.textContent'), type: 'success', timer: 3000 };
    addMessageToLog(message, Config.MessageLog);
    showActionMessage(document.body, message);
    return true;
  } catch (e) {
    console.error('Could not save profile:', e);
    const message = { content: i18n.t('message.profile.error.textContent'), type: 'error', timer: null };
    addMessageToLog(message, Config.MessageLog);
    showActionMessage(document.body, message);
    return false;
  }
}

async function patchUserName(name, g) {
  const webid = Config.User.IRI;
  const profileDoc = stripFragmentFromString(webid);
  const patch = {};

  if (g.out(Config.ns.foaf.name).terms.length) {
    patch.delete = `<${webid}> foaf:name ?name .`;
    patch.where = patch.delete;
  }
  patch.insert = `<${webid}> foaf:name "${escapeRDFLiteral(name)}" .`;

  await patchResourceWithAcceptPatch(profileDoc, [patch]);

  // Mirror the change in the in-memory graph so a later edit matches what is now on the server
  try {
    g.deleteOut(Config.ns.foaf.name);
    g.addOut(Config.ns.foaf.name, rdf.literal(name));
  } catch (e) {
    console.log('Could not update in-memory profile graph:', e);
  }

  Config.User.Name = domSanitize(name);
  updateDeviceStorageProfile(Config.User);
}

// Returns true on success so the caller can update the UI
export async function saveUserNameWithMessage(name) {
  try {
    await saveUserName(name);
    const message = { content: i18n.t('message.user-name.success.textContent'), type: 'success', timer: 3000 };
    addMessageToLog(message, Config.MessageLog);
    showActionMessage(document.body, message);
    return true;
  } catch (e) {
    const body = await e?.response?.text?.().catch(() => null);
    console.error('Could not save name:', e, body || '');
    const message = { content: i18n.t('message.user-name.error.textContent'), type: 'error', timer: null };
    addMessageToLog(message, Config.MessageLog);
    showActionMessage(document.body, message);
    return false;
  }
}

// Replaces the user's name with an input, saving it to the profile on confirm
export function showUserNameInput(editButton, onSaved) {
  showUserNameForm(editButton, {
    name: Config.User.Name || '',
    save: async name => {
      if (!await saveUserNameWithMessage(name)) return false;
      await onSaved?.();
      return true;
    }
  });
}

// Adds foaf:knows to the user's profile
export async function addUserKnows(contactIRI) {
  if ((Config.User.Knows || []).includes(contactIRI)) return;
  await Config.Storage.patchWithConneg(stripFragmentFromString(Config.User.IRI), { insert: `<${Config.User.IRI}> <${Config.ns.foaf.knows.value}> <${contactIRI}> .\n` });
  Config.User.Knows = (Config.User.Knows || []).concat(contactIRI);
  updateDeviceStorageProfile(Config.User);
}

// Removes foaf:knows from the user's profile
export async function removeUserKnows(contactIRI) {
  await Config.Storage.patchWithConneg(stripFragmentFromString(Config.User.IRI), { delete: `<${Config.User.IRI}> <${Config.ns.foaf.knows.value}> <${contactIRI}> .\n` });
  Config.User.Knows = (Config.User.Knows || []).filter(iri => iri !== contactIRI);
  if (Config.User.Contacts) delete Config.User.Contacts[contactIRI];
  updateDeviceStorageProfile(Config.User);
}

export async function addUserStorage(url) {
  if ((Config.User.Storage || []).includes(url)) return;
  await Config.Storage.patchWithConneg(stripFragmentFromString(Config.User.IRI), { insert: `<${Config.User.IRI}> <${Config.ns.ws.storage.value}> <${url}> .\n` });
  Config.User.Storage = (Config.User.Storage || []).concat(url);
  updateDeviceStorageProfile(Config.User);
}

export async function addUserAccount(account, { serviceHomepage, name } = {}) {
  if ((Config.User.Accounts || []).includes(account)) return;
  let insert = `<${Config.User.IRI}> <${Config.ns.foaf.account.value}> <${account}> .\n<${account}> <${Config.ns.rdf.type.value}> <${Config.ns.foaf.OnlineAccount.value}> .\n`;
  if (serviceHomepage) insert += `<${account}> <${Config.ns.foaf.accountServiceHomepage.value}> <${serviceHomepage}> .\n`;
  if (name) insert += `<${account}> <${Config.ns.foaf.accountName.value}> "${escapeRDFLiteral(name)}" .\n`;
  await Config.Storage.patchWithConneg(stripFragmentFromString(Config.User.IRI), { insert });
  Config.User.Accounts = (Config.User.Accounts || []).concat(account);
  updateDeviceStorageProfile(Config.User);
}

export async function removeUserAccount(account) {
  const profileDoc = stripFragmentFromString(Config.User.IRI);
  await patchResourceWithAcceptPatch(profileDoc, [{ delete: `<${Config.User.IRI}> <${Config.ns.foaf.account.value}> <${account}> .` }]);
  try {
    await patchResourceWithAcceptPatch(profileDoc, [{ delete: `<${account}> ?p ?o .`, where: `<${account}> ?p ?o .` }]);
  }
  catch (e) {
    console.log('No account details to remove for ' + account, e);
  }
  Config.User.Accounts = (Config.User.Accounts || []).filter(iri => iri !== account);
  updateDeviceStorageProfile(Config.User);
}
