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
import { getAgentCV, getAgentEmails, getAgentHonorificPrefixes, getAgentKeys, getAgentNames, getAgentNicknames, getSubjectInfo } from '../src/graph.js';
import { i18n } from '../src/i18n.js';
import { getViewParams, getViewURL } from './index.js';
import { addUserAccount, addUserKnows, addUserListValue, getUserValueLabel, isUserPhotoPrivate, makeUserPhotoPublic, removeUserAccount, removeUserKnows, removeUserListValue, removeUserPhoto, saveProfileWithMessage, saveUserNameWithMessage, sendUserMessage, saveUserPhoto, saveUserPronouns, saveUserProperty } from '../src/profile.js';
import { getDataIntegritySigningKey, unlockKeystore, hasKeystore, hasAnyKeys, verifyPassphrase, createKeystore, publishDataIntegrityKey, publishPublicKeyToProfile, isDataIntegrityKeyPublished, ASSERTION, DATA_INTEGRITY } from '../src/keystore.js';
import { getPassphraseToggleHTML, initPassphraseToggles } from '../src/ui/passphrase.js';
import { PASSPHRASE_MIN_LENGTH } from '../src/crypto.js';
import { handleSuggestionKeys } from '../src/contacts.js';
import { showResolvedImage } from '../src/editor/utils/imageAssets.js';
import { searchWikidataEntities } from '../src/services.js';
import { Icon } from '../src/ui/icons.js';
import { removeChildren } from '../src/utils/html.js';
import { getResourceImageHTML, showActionMessage } from '../src/doc.js';
import { htmlEncode, sanitizeInsertAdjacentHTML } from '../src/utils/sanitization.js';
import { accountOf, connectStorage, disconnectStorage, getRoots, isForge, storageIcon, storageLabel, storageURL } from './storages.js';

const Lists = { occupation: 'Occupations', interest: 'Interests', account: 'Accounts' };
const ListRels = { occupation: 'schema:hasOccupation', interest: 'foaf:interest', account: 'foaf:account' };
let searchTimer;

const t = key => htmlEncode(i18n.t(`${key}.textContent`));
const attribute = value => htmlEncode(value ?? '', { mode: 'attribute' });

function keyHTML({ iri, kind, address, fingerprint }) {
  const label = t(`profile.keys.${kind}`);
  const href = address || iri;
  return `${href ? `<a href="${htmlEncode(href)}">${label}</a>` : label}${fingerprint ? ` <code>${htmlEncode(fingerprint)}</code>` : ''}`;
}

export function initProfile() {
  const node = document.querySelector('#profile-view > div');
  if (!node) return;

  node.addEventListener('change', onFieldChange);
  node.addEventListener('input', onListInput);
  node.addEventListener('keydown', onListKeydown);
  node.addEventListener('focusout', onListFocusOut);
  node.addEventListener('mousedown', e => { if (e.target.closest('form[data-list] .suggestions')) e.preventDefault(); });
  node.addEventListener('submit', onSubmit);
  node.addEventListener('click', onClick);

  showProfile();
  document.addEventListener('dokieli:auth-ready', showProfile);
  document.addEventListener('dokieli:storages', showAccounts);
  document.addEventListener('dokieli:location', () => { if (document.body.dataset.view === 'profile') showProfile(); });
}

function showProfile() {
  const node = document.querySelector('#profile-view > div');
  if (!node) return;

  const other = getShownWebID();
  if (other) {
    showOtherProfile(node, other);
    return;
  }

  const user = Config.User;
  // Dataset size catches a refreshed profile graph, e.g. a key published mid-session
  const state = `${user.IRI} ${user.Graph?.dataset?.size ?? 0}`;
  if (user.IRI && node.dataset.shown === state) {
    Object.keys(Lists).forEach(showList);
    showAccounts();
    return;
  }
  node.dataset.shown = state;
  removeChildren(node);

  if (!user.IRI) {
    sanitizeInsertAdjacentHTML(node, 'beforeend', `<p data-i18n="profile.signed-out">${i18n.t('profile.signed-out.textContent')}</p>`);
    return;
  }

  // Each link states the profile's property, e.g., rel="ws:storage", so the page says what the profile says
  const link = (url, rel, type) => `<a href="${htmlEncode(url)}" rel="${rel}"${type ? ` typeof="${type}"` : ''}>${htmlEncode(url)}</a>`;
  const links = (urls, rel, type) => (urls || []).map(url => link(url, rel, type)).join('<br />');
  const row = (key, value) => value ? `<dt data-i18n="profile.${key}.dt">${i18n.t(`profile.${key}.dt.textContent`)}</dt><dd>${value}</dd>` : '';

  const disabled = user.Graph ? '' : ' disabled=""';
  const field = (name, type, value) => `<label data-i18n="profile.${name}.label" for="profile-${name}">${t(`profile.${name}.label`)}</label><input${disabled} id="profile-${name}" name="${name}" type="${type}" value="${attribute(value)}" />`;
  const list = key => `
      <form data-list="${key}">
        <label data-i18n="profile.${key}.label" for="profile-${key}">${t(`profile.${key}.label`)}</label>
        <ul></ul>
        <div class="autocomplete">
          <input${disabled} aria-autocomplete="list" aria-controls="profile-${key}-suggestions" autocomplete="off" id="profile-${key}" name="value" role="combobox" type="text" />
          <ul class="suggestions" id="profile-${key}-suggestions" role="listbox"></ul>
        </div>
        <button${disabled} data-i18n="profile.list.add.button" type="submit">${t('profile.list.add.button')}</button>
        <p data-i18n="profile.${key}.description">${t(`profile.${key}.description`)}</p>
      </form>`;

  sanitizeInsertAdjacentHTML(node, 'beforeend', `
    <section about="${htmlEncode(user.IRI)}" aria-labelledby="profile-details-label" id="profile-details" typeof="schema:Person">
      <h2 data-i18n="profile.personal.h2" id="profile-details-label">${t('profile.personal.h2')}</h2>
      <p data-i18n="profile.personal.description">${t('profile.personal.description')}</p>
      <form id="profile-photo"></form>
      <form id="profile-form">
        ${field('name', 'text', user.Name)}
        ${field('honorific-prefix', 'text', user.Graph ? getAgentHonorificPrefixes(user.Graph)[0] : '')}
        ${field('nickname', 'text', user.Graph ? getAgentNicknames(user.Graph)[0] : '')}
        ${field('pronouns', 'text', (user.Pronouns || []).join('/')).replace('type="text"', `placeholder="${attribute(i18n.t('profile.pronouns.input.placeholder'))}" type="text"`)}
        <label data-i18n="profile.description.label" for="profile-description">${t('profile.description.label')}</label><textarea${disabled} id="profile-description" name="description" rows="3">${htmlEncode(user.Description || '')}</textarea>
        ${field('homepage', 'url', user.URL)}
        ${field('email', 'email', user.Graph ? getAgentEmails(user.Graph)[0] : '')}
      </form>
      ${list('occupation')}
      ${list('interest')}
      <form data-list="account">
        <label data-i18n="profile.account.label" for="profile-account">${t('profile.account.label')}</label>
        <ul></ul>
        <input${disabled} id="profile-account" name="value" pattern="https?://.+" type="url" />
        <button${disabled} data-i18n="profile.list.add.button" type="submit">${t('profile.list.add.button')}</button>
        <p data-i18n="profile.account.description">${t('profile.account.description')}</p>
      </form>
    </section>
    <section aria-labelledby="profile-accounts-label" id="profile-accounts">
      <h2 data-i18n="profile.accounts.h2" id="profile-accounts-label">${t('profile.accounts.h2')}</h2>
      <p data-i18n="profile.accounts.description">${t('profile.accounts.description')}</p>
      <ul></ul>
      <button class="connect-storage" data-i18n="profile.accounts.connect.button" type="button">${Icon['.fas.fa-plus']} ${t('profile.accounts.connect.button')}</button>
    </section>
    <section aria-labelledby="profile-address-label" id="profile-address">
      <h2 data-i18n="profile.address.h2" id="profile-address-label">${t('profile.address.h2')}</h2>
      <dl>
        ${row('webid', `<a href="${htmlEncode(user.IRI)}">${htmlEncode(user.IRI)}</a>`)}
        ${row('storage', links(user.Storage, 'ws:storage', 'ws:Storage'))}
        ${row('preferences-file', links(user.PreferencesFile, 'ws:preferencesFile'))}
        ${row('inbox', links(user.Inbox, 'ldp:inbox'))}
        ${row('outbox', links(user.Outbox, 'as:outbox'))}
        ${row('keys', user.Graph ? (getAgentKeys(user.Graph) || []).map(keyHTML).join('<br />') : '')}
        ${row('cv', user.Graph ? links(getAgentCV(user.Graph), 'roh:hasCV') : '')}
        ${row('oidc-issuer', user.OIDCIssuer ? link(user.OIDCIssuer, 'solid:oidcIssuer') : '')}
        ${row('proxy', user.ProxyURL ? `<code rel="solid:preferredProxy" resource="${htmlEncode(user.ProxyURL)}">${htmlEncode(user.ProxyURL)}</code>` : '')}
      </dl>
    </section>`);

  showPhoto();
  Object.keys(Lists).forEach(showList);
  showAccounts();
}

let shownInbox;
let shownKnows = [];

function getShownWebID() {
  const iri = getViewParams().get('profile');
  return iri && iri !== Config.User.IRI ? iri : null;
}

async function showOtherProfile(node, iri) {
  const state = `${iri} ${Config.User.IRI}`;
  if (node.dataset.shown === state) {
    showContactAction();
    return;
  }
  node.dataset.shown = state;
  removeChildren(node);

  const subject = await getSubjectInfo(iri).catch(() => ({}));
  if (node.dataset.shown !== state) return;
  shownInbox = subject.Inbox?.[0];
  removeChildren(node);

  const address = `<a href="${htmlEncode(iri)}">${htmlEncode(iri)}</a>`;
  if (!subject.Graph) {
    sanitizeInsertAdjacentHTML(node, 'beforeend', `<p><span data-i18n="profile.not-read">${t('profile.not-read')}</span> ${address}</p>`);
    return;
  }

  shownKnows = subject.Knows || [];

  const row = (key, value) => value ? `<dt data-i18n="profile.${key}.dt">${t(`profile.${key}.dt`)}</dt><dd>${value}</dd>` : '';
  const link = (url, rel, text) => `<a href="${htmlEncode(url)}"${rel ? ` rel="${rel}"` : ''}>${htmlEncode(text || url)}</a>`;
  const links = (urls, rel) => (urls || []).map(url => link(url, rel)).join('<br />');
  const rows = (key, values) => values.length ? `<dt data-i18n="profile.${key}.dt">${t(`profile.${key}.dt`)}</dt>${values.map(value => `<dd>${value}</dd>`).join('')}` : '';
  const name = subject.Name || iri;
  const names = getAgentNames(subject.Graph).filter(({ value }) => value !== name).map(({ value, language }) => {
    const languageName = Config.Languages[language]?.name || Config.Languages[language.split('-')[0]]?.name;
    return language ? `<span lang="${attribute(language)}" xml:lang="${attribute(language)}">${htmlEncode(value)}</span> (<abbr${languageName ? ` title="${attribute(languageName)}"` : ''}>${htmlEncode(language)}</abbr>)` : htmlEncode(value);
  });
  const chips = (key, rel, values) => values?.length ? `
        <dt data-i18n="profile.${key}.label">${t(`profile.${key}.label`)}</dt>
        <dd><ul id="profile-${key}s">${values.map(value => `<li><a href="${htmlEncode(value)}" rel="${rel}">${htmlEncode(getUserValueLabel(value, subject.Graph))}</a></li>`).join('')}</ul></dd>` : '';
  const pronouns = subject.Pronouns?.length ? ` <span>${htmlEncode(subject.Pronouns.join('/'))}</span>` : '';

  sanitizeInsertAdjacentHTML(node, 'beforeend', `
    <section about="${htmlEncode(iri)}" aria-labelledby="profile-person-label" id="profile-person" typeof="schema:Person">
      ${getResourceImageHTML(htmlEncode(subject.Image || Config.IconBase64['.fas.fa-user-secret']), { avatarSize: 96 })}
      <h2 id="profile-person-label"><span property="schema:name">${htmlEncode(name)}</span>${pronouns}</h2>
      <form hidden="" id="profile-message">
        <label data-i18n="profile.message.label" for="profile-message-text">${t('profile.message.label')}</label>
        <textarea id="profile-message-text" name="message" required="" rows="4"></textarea>
        <div id="profile-message-footer">
          <span id="profile-message-sign">
            <input data-i18n="profile.message.sign.input" id="profile-message-sign-input" title="${attribute(i18n.t('profile.message.sign.input.title'))}" type="checkbox" />
            <label data-i18n="profile.message.sign.label" for="profile-message-sign-input">${t('profile.message.sign.label')}</label>
          </span>
          <button data-i18n="profile.message.send.button" type="submit">${t('profile.message.send.button')}</button>
          <button class="cancel" data-i18n="profile.message.cancel.button" type="button">${t('profile.message.cancel.button')}</button>
        </div>
      </form>
      ${names.length ? `<p>${names.join('<br />')}</p>` : ''}
      ${subject.Description ? `<p property="schema:description">${htmlEncode(subject.Description)}</p>` : ''}
      <dl>
        ${rows('honorific-prefix', getAgentHonorificPrefixes(subject.Graph).map(value => htmlEncode(value)))}
        ${rows('nickname', getAgentNicknames(subject.Graph).map(value => htmlEncode(value)))}
        ${row('homepage', subject.URL ? link(subject.URL, 'foaf:homepage') : '')}
        ${rows('email', getAgentEmails(subject.Graph).map(email => link(`mailto:${email}`, 'foaf:mbox', email)))}
        ${chips('occupation', 'schema:hasOccupation', subject.Occupations)}
        ${chips('interest', 'foaf:interest', subject.Interests)}
        <dt data-i18n="profile.mutuals.label" hidden="">${t('profile.mutuals.label')}</dt>
        <dd hidden=""><ul id="profile-mutuals"></ul></dd>
        ${row('accounts', subject.Accounts?.length ? `<ul>${subject.Accounts.map(account => `<li>${link(account, 'foaf:account')}</li>`).join('')}</ul>` : '')}
        ${row('webid', address)}
        ${rows('keys', (getAgentKeys(subject.Graph) || []).map(keyHTML))}
        ${row('cv', links(getAgentCV(subject.Graph), 'roh:hasCV'))}
      </dl>
    </section>`);

  node.querySelectorAll('#profile-person img').forEach(showResolvedImage);
  // Sign defaults to on only when a Data Integrity key exists on this device; a choice the user already made wins
  const signInput = node.querySelector('#profile-message-sign-input');
  if (signInput) {
    signInput.addEventListener('change', () => { signInput.dataset.userSet = 'true'; }, { once: true });
    hasKeystore(DATA_INTEGRITY).then(exists => { if (!signInput.dataset.userSet) signInput.checked = exists; }).catch(() => {});
  }
  showContactAction();
}

function showContactAction() {
  const iri = getShownWebID();
  const heading = document.getElementById('profile-person-label');
  if (!heading || !iri) return;
  document.querySelectorAll('#profile-person > button').forEach(button => button.remove());
  showMutuals();
  if (!Config.User.IRI) return;
  const known = (Config.User.Knows || []).includes(iri);
  const key = known ? 'profile.person.remove-contact.button' : 'profile.person.add-contact.button';
  sanitizeInsertAdjacentHTML(heading, 'afterend', `<button class="contact" data-i18n="${key}" type="button">${Icon[known ? '.fas.fa-times' : '.fas.fa-plus']} ${t(key)}</button>${shownInbox ? `<button class="message" data-i18n="profile.person.message.button" type="button">${Icon['.fas.fa-envelope']} ${t('profile.person.message.button')}</button>` : ''}`);
}

function showMutuals() {
  const list = document.getElementById('profile-mutuals');
  if (!list) return;

  const shown = getShownWebID();
  const mine = Config.User.IRI ? (Config.User.Knows || []) : [];
  const mutuals = shownKnows.filter(iri => mine.includes(iri) && iri !== Config.User.IRI && iri !== shown);
  removeChildren(list);
  list.parentNode.hidden = list.parentNode.previousElementSibling.hidden = !mutuals.length;

  mutuals.forEach(iri => {
    const href = getViewURL('profile', new URLSearchParams({ profile: iri }));
    const known = Config.User.Contacts?.[iri];
    sanitizeInsertAdjacentHTML(list, 'beforeend', `<li><img alt="" height="32" src="${attribute(known?.Image || Config.IconBase64['.fas.fa-user-secret'])}" width="32" /><a href="${attribute(href)}" rel="foaf:knows" resource="${attribute(iri)}">${htmlEncode(known?.Name || iri)}</a></li>`);
    const [img, a] = list.lastElementChild.children;
    if (known?.Name) {
      showResolvedImage(img);
      return;
    }
    getSubjectInfo(iri).then(subject => {
      if (subject?.Name) a.textContent = subject.Name;
      if (subject?.Image) {
        img.src = subject.Image;
        showResolvedImage(img);
      }
    }).catch(() => {});
  });
}

function promptPassphrase({ heading = 'profile.message.unlock.h2', description = null, submitLabel = 'profile.message.unlock.submit.button', confirm = false } = {}) {
  const id = 'profile-message-unlock';
  document.getElementById(id)?.remove();
  sanitizeInsertAdjacentHTML(document.body, 'beforeend', `
    <aside class="do on" id="${id}">
      <h2 data-i18n="${heading}">${i18n.t(`${heading}.textContent`)}</h2>
      ${description ? `<p data-i18n="${description}">${i18n.t(`${description}.textContent`)}</p>` : ''}
      <form>
        <label data-i18n="profile.message.unlock.label" for="${id}-pass">${i18n.t('profile.message.unlock.label.textContent')}</label>
        <input autocomplete="${confirm ? 'new-password' : 'current-password'}" id="${id}-pass" minlength="${confirm ? PASSPHRASE_MIN_LENGTH : 1}" required="" type="password" />${getPassphraseToggleHTML()}
        ${confirm ? `
        <label data-i18n="signing-setup.passphrase-confirm-label" for="${id}-confirm">${i18n.t('signing-setup.passphrase-confirm-label.textContent')}</label>
        <input autocomplete="new-password" id="${id}-confirm" minlength="${PASSPHRASE_MIN_LENGTH}" required="" type="password" />${getPassphraseToggleHTML()}` : ''}
        <button class="submit" data-i18n="${submitLabel}" type="submit"${confirm ? ' disabled=""' : ''}>${i18n.t(`${submitLabel}.textContent`)}</button>
        <button class="cancel" data-i18n="profile.message.cancel.button" type="button">${i18n.t('profile.message.cancel.button.textContent')}</button>
      </form>
    </aside>`);
  const el = document.getElementById(id);
  initPassphraseToggles(el);
  el.querySelector('input').focus();
  if (confirm) {
    const passInput = el.querySelector(`#${id}-pass`);
    const confirmInput = el.querySelector(`#${id}-confirm`);
    const submitButton = el.querySelector('button.submit');
    const updateMatchState = () => {
      confirmInput.classList.remove('passphrase-match', 'passphrase-mismatch');
      const match = confirmInput.value.length && passInput.value === confirmInput.value;
      submitButton.disabled = !match;
      if (!confirmInput.value.length) return;
      confirmInput.classList.add(match ? 'passphrase-match' : 'passphrase-mismatch');
    };
    passInput.addEventListener('input', updateMatchState);
    confirmInput.addEventListener('input', updateMatchState);
  }
  return new Promise(resolve => {
    el.addEventListener('click', e => {
      if (e.target.closest('button.cancel')) { el.remove(); resolve(null); }
    });
    el.querySelector('form').addEventListener('submit', e => {
      e.preventDefault();
      const pass = el.querySelector(`#${id}-pass`).value;
      const confirmPass = confirm ? el.querySelector(`#${id}-confirm`).value : null;
      el.remove();
      resolve({ pass, confirmPass });
    });
  });
}

// The signature cannot be verified until the key is published; the user decides before anything is sent
function confirmUnverifiableSend() {
  const id = 'profile-message-unverifiable';
  document.getElementById(id)?.remove();
  sanitizeInsertAdjacentHTML(document.body, 'beforeend', `
    <aside class="do on" id="${id}">
      <h2 data-i18n="profile.message.unverifiable.h2">${i18n.t('profile.message.unverifiable.h2.textContent')}</h2>
      <p data-i18n="profile.message.unverifiable.p">${i18n.t('profile.message.unverifiable.p.textContent')}</p>
      <form>
        <button class="submit" data-i18n="profile.message.unverifiable.send.button" type="submit">${i18n.t('profile.message.unverifiable.send.button.textContent')}</button>
        <button class="cancel" data-i18n="profile.message.cancel.button" type="button">${i18n.t('profile.message.cancel.button.textContent')}</button>
      </form>
    </aside>`);
  const el = document.getElementById(id);
  el.querySelector('button.cancel').focus();
  return new Promise(resolve => {
    el.addEventListener('click', e => {
      if (e.target.closest('button.cancel')) { el.remove(); resolve(false); }
    });
    el.querySelector('form').addEventListener('submit', e => {
      e.preventDefault();
      el.remove();
      resolve(true);
    });
  });
}

async function sendMessage(form) {
  const text = form.elements.message.value.trim();
  const to = getShownWebID();
  if (!text || !to || !shownInbox) return;
  const sign = !!form.querySelector('#profile-message-sign-input')?.checked;

  const submit = form.querySelector('button[type="submit"]');
  submit.disabled = true;
  try {
    if (sign && !getDataIntegritySigningKey()) {
      if (await hasKeystore(DATA_INTEGRITY)) {
        const entry = await promptPassphrase();
        if (!entry) return;
        try {
          await unlockKeystore(entry.pass);
        } catch {
          showActionMessage(document.body, { content: i18n.t('message.profile-message.unlock-failed.textContent'), type: 'error', timer: null });
          return;
        }
        if (!getDataIntegritySigningKey()) {
          showActionMessage(document.body, { content: i18n.t('message.profile-message.no-signing-key.textContent'), type: 'error', timer: null });
          return;
        }
      }
      else {
        // Nothing to unlock; offer to create the signing key, confirmed with the passphrase
        const reuse = await hasAnyKeys();
        const entry = await promptPassphrase({
          heading: 'signing-setup.heading',
          description: reuse ? 'signing-setup.passphrase-existing' : 'signing-setup.passphrase-new',
          submitLabel: 'signing-setup.submit-button',
          confirm: !reuse
        });
        if (!entry) return;
        if (entry.pass.length < PASSPHRASE_MIN_LENGTH) {
          showActionMessage(document.body, { content: i18n.t('encryption-setup.passphrase-too-short.textContent'), type: 'error', timer: null });
          return;
        }
        if (!reuse && entry.pass !== entry.confirmPass) {
          showActionMessage(document.body, { content: i18n.t('encryption-setup.passphrases-mismatch.textContent'), type: 'error', timer: null });
          return;
        }
        if (reuse && !(await verifyPassphrase(entry.pass))) {
          showActionMessage(document.body, { content: i18n.t('signing-setup.passphrase-mismatch-existing.textContent'), type: 'error', timer: null });
          return;
        }
        // Same as the editor's signing setup: create only what is missing, nanopub key included
        if (!(await hasKeystore(ASSERTION))) await createKeystore(entry.pass, ASSERTION);
        await createKeystore(entry.pass, DATA_INTEGRITY);
        try { await publishPublicKeyToProfile(ASSERTION); }
        catch (e) { console.warn('dokieli: nanopub key profile publication failed; signing still works locally', e); }
      }
    }
    // The key must be resolvable for recipients to verify; try again on every signed send until it is published
    if (sign && !isDataIntegrityKeyPublished()) {
      try { await publishDataIntegrityKey(); }
      catch (e) { console.warn('dokieli: signing key profile publication failed; signing still works locally', e); }
      if (!isDataIntegrityKeyPublished() && !(await confirmUnverifiableSend())) return;
    }
    await sendUserMessage(shownInbox, to, text, { sign });
    form.reset();
    form.hidden = true;
    showActionMessage(document.body, { content: i18n.t('message.profile-message.success.textContent'), type: 'success', timer: 3000 });
  } catch (e) {
    console.error('Could not send message:', e);
    showActionMessage(document.body, { content: i18n.t('message.profile-message.error.textContent'), type: 'error', timer: null });
  } finally {
    submit.disabled = false;
  }
}

function showPhoto() {
  const form = document.getElementById('profile-photo');
  if (!form) return;
  removeChildren(form);
  const image = Config.User.Image;
  const disabled = Config.User.Graph ? '' : ' disabled=""';
  const key = image ? 'profile.photo.label' : 'profile.photo.add.label';
  sanitizeInsertAdjacentHTML(form, 'beforeend', `
        ${image ? getResourceImageHTML(htmlEncode(image), { avatarSize: 96 }) : ''}
        <label data-i18n="${key}" for="profile-photo-file">${t(key)}</label>
        <input accept="image/*"${disabled} id="profile-photo-file" name="photo" type="file" />
        ${image ? `<button class="remove-photo" data-i18n="profile.photo.remove.button"${disabled} type="button">${t('profile.photo.remove.button')}</button>` : ''}`);
  const img = form.querySelector('img');
  if (!img) return;
  showResolvedImage(img);
  isUserPhotoPrivate(image).then(isPrivate => {
    if (isPrivate && Config.User.Image === image && form.contains(img)) {
      sanitizeInsertAdjacentHTML(form, 'beforeend', `<p class="error" data-i18n="profile.photo.private">${t('profile.photo.private')} <button class="make-photo-public" data-i18n="profile.photo.public.button"${disabled} type="button">${t('profile.photo.public.button')}</button></p>`);
    }
  });
}

function showList(key) {
  const ul = document.querySelector(`#profile-details form[data-list="${key}"] > ul`);
  if (!ul) return;
  removeChildren(ul);
  const rel = ListRels[key];
  const connected = key === 'account' ? getRoots().map(accountOf) : [];
  const items = (Config.User[Lists[key]] || []).filter(iri => !connected.includes(iri)).map(iri => {
    const label = key === 'account' ? iri.replace(/^https?:\/\//, '') : getUserValueLabel(iri);
    const remove = attribute(i18n.t('profile.list.remove.button.aria-label', { name: label, interpolation: { escapeValue: false } }));
    return `<li><a href="${htmlEncode(iri)}" rel="${rel}">${htmlEncode(label)}</a><button aria-label="${remove}" class="remove" data-value="${attribute(iri)}"${Config.User.Graph ? '' : ' disabled=""'} title="${remove}" type="button">${Icon['.fas.fa-times']}</button></li>`;
  }).join('');
  if (items) sanitizeInsertAdjacentHTML(ul, 'beforeend', items);
}

function showAccounts() {
  const ul = document.querySelector('#profile-accounts > ul');
  if (!ul) return;
  removeChildren(ul);
  const roots = getRoots().filter(root => isForge(root) && accountOf(root));
  const items = roots.map(root => `<li>${storageIcon(root)} <a href="${attribute(storageURL(root))}">${htmlEncode(storageLabel(root))}</a><button class="disconnect" data-root="${attribute(root)}" type="button">${t('storage.details.disconnect.button')}</button></li>`).join('');
  sanitizeInsertAdjacentHTML(ul, 'beforeend', items || `<li data-i18n="profile.accounts.none">${t('profile.accounts.none')}</li>`);
}

async function onPhotoChange(input) {
  const file = input.files[0];
  if (!file) return;

  input.disabled = true;
  await saveProfileWithMessage(() => saveUserPhoto(file));
  showPhoto();
}

async function onFieldChange(e) {
  if (e.target.id === 'profile-photo-file') {
    await onPhotoChange(e.target);
    return;
  }

  const control = e.target.closest('#profile-form :is(input, textarea)');
  if (!control) return;

  const value = control.value.trim();
  if (control.name === 'name') {
    if (!value || value === Config.User.Name) {
      control.value = Config.User.Name || '';
      return;
    }
    await saveUserNameWithMessage(value);
    return;
  }
  if (!control.checkValidity()) {
    control.reportValidity();
    return;
  }
  await saveProfileWithMessage(() => control.name === 'pronouns' ? saveUserPronouns(value) : saveUserProperty(control.name, value));
}

function onListInput(e) {
  const input = e.target.closest('form[data-list] input');
  if (!input) return;

  const list = input.form.querySelector('.suggestions');
  if (!list) return;
  clearTimeout(searchTimer);
  list.replaceChildren();
  const value = input.value.trim();
  if (value.length < 2 || /^https?:/.test(value)) return;
  searchTimer = setTimeout(async () => {
    const results = await searchWikidataEntities(value, { limit: 8 });
    if (input.value.trim() !== value) return;
    const items = results.map(result => {
      const text = `${result.label}${result.description ? ` (${result.description})` : ''}`;
      return `<li data-label="${attribute(result.label)}" data-uri="${attribute(result.uri)}" role="option" title="${attribute(text)}">${htmlEncode(text)}</li>`;
    }).join('');
    list.replaceChildren();
    if (items) sanitizeInsertAdjacentHTML(list, 'beforeend', items);
  }, 300);
}

function onListKeydown(e) {
  const input = e.target.closest('form[data-list] input');
  const list = input?.form.querySelector('.suggestions');
  if (list) handleSuggestionKeys(e, list);
}

function onListFocusOut(e) {
  const autocomplete = e.target.closest('form[data-list] .autocomplete');
  if (autocomplete && !autocomplete.contains(e.relatedTarget)) autocomplete.querySelector('.suggestions').replaceChildren();
}

async function onSubmit(e) {
  e.preventDefault();
  if (e.target.id === 'profile-message') {
    await sendMessage(e.target);
    return;
  }
  const form = e.target.closest('form[data-list]');
  if (!form) return;

  const input = form.elements.value;
  const value = input.value.trim();
  if (!value) return;
  if (form.dataset.list === 'account') {
    input.value = '';
    if (await saveProfileWithMessage(() => addUserAccount(new URL(value).href))) showList('account');
    return;
  }
  if (/^https?:/.test(value)) {
    await addToList(form, value);
    return;
  }
  const [first] = await searchWikidataEntities(value, { limit: 1 });
  if (first) {
    await addToList(form, first.uri, first.label);
    return;
  }
  input.setCustomValidity(i18n.t('profile.list.not-found.textContent'));
  input.reportValidity();
  input.addEventListener('input', () => input.setCustomValidity(''), { once: true });
}

async function addToList(form, iri, label) {
  const key = form.dataset.list;
  const input = form.elements.value;
  clearTimeout(searchTimer);
  input.value = '';
  form.querySelector('.suggestions').replaceChildren();
  if (await saveProfileWithMessage(() => addUserListValue(key, iri, label))) showList(key);
}

async function onClick(e) {
  const suggestion = e.target.closest('form[data-list] .suggestions > li');
  if (suggestion) {
    await addToList(suggestion.closest('form'), suggestion.dataset.uri, suggestion.dataset.label);
    return;
  }

  const messageForm = document.getElementById('profile-message');
  if (e.target.closest('#profile-person > button.message')) {
    messageForm.hidden = false;
    messageForm.elements.message.focus();
    return;
  }
  if (e.target.closest('#profile-message button.cancel')) {
    messageForm.hidden = true;
    return;
  }

  const contact = e.target.closest('#profile-person > button.contact');
  if (contact) {
    const iri = getShownWebID();
    const known = (Config.User.Knows || []).includes(iri);
    contact.disabled = true;
    await saveProfileWithMessage(() => known ? removeUserKnows(iri) : addUserKnows(iri));
    document.dispatchEvent(new CustomEvent('dokieli:contacts'));
    showContactAction();
    return;
  }

  const remove = e.target.closest('form[data-list] button.remove');
  if (remove) {
    const key = remove.form.dataset.list;
    if (await saveProfileWithMessage(() => key === 'account' ? removeUserAccount(remove.dataset.value) : removeUserListValue(key, remove.dataset.value))) showList(key);
    return;
  }

  const removePhoto = e.target.closest('#profile-photo button.remove-photo');
  if (removePhoto) {
    if (!window.confirm(i18n.t('profile.photo.remove-confirm.textContent'))) return;
    removePhoto.disabled = true;
    await saveProfileWithMessage(removeUserPhoto);
    showPhoto();
    return;
  }

  const makePhotoPublic = e.target.closest('#profile-photo button.make-photo-public');
  if (makePhotoPublic) {
    makePhotoPublic.disabled = true;
    await saveProfileWithMessage(makeUserPhotoPublic);
    showPhoto();
    return;
  }

  if (e.target.closest('#profile-accounts button.connect-storage')) {
    connectStorage();
    return;
  }

  const disconnect = e.target.closest('#profile-accounts button.disconnect');
  if (!disconnect) return;
  const root = disconnect.dataset.root;
  if (!window.confirm(i18n.t('storage.details.disconnect-confirm.textContent', { name: storageLabel(root), interpolation: { escapeValue: false } }))) return;
  disconnect.disabled = true;
  try {
    await disconnectStorage(root);
  }
  catch (error) {
    console.log('Could not disconnect ' + root, error);
    disconnect.disabled = false;
  }
}
