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

import Config from '../config.js';
import { i18n } from '../i18n.js';
import { accessModePossiblyAllowed } from '../access.js';
import { stripFragmentFromString } from '../uri.js';
import { domSanitize } from '../utils/sanitization.js';
import { buttonIcons } from './buttons.js';
import { Icon } from './icons.js';

const YWEBSOCKET_URL = process.env.YWEBSOCKET_URL;
const DEMO_URL = process.env.DEMO_URL;

let messageId = null;

export function isDemoDocument() {
  return !!YWEBSOCKET_URL && !!DEMO_URL && stripFragmentFromString(window.location.href) === stripFragmentFromString(DEMO_URL);
}

export function takeEditNotAllowedMessage() {
  const id = messageId;
  messageId = null;
  return id;
}

/**
 * True when WAC-Allow is known and does not include Write.
 */
export function editNotAllowed() {
  if (Config.Editor?.['new'] || Config.DocumentAction === 'new' || isDemoDocument()) return false;
  return !accessModePossiblyAllowed(null, 'write');
}

export function getCopyURL(documentURL = Config.DocumentURL) {
  const url = new URL('../new', Config.Workspace.URL);
  url.hash = new URLSearchParams({ copy: documentURL }).toString();
  return url.href;
}

// doc.js and accessRequest.js are imported dynamically to avoid an import cycle through the toolbar
export async function showEditNotAllowed() {
  if (messageId && document.getElementById(messageId)) return;
  const { addMessageToLog, showActionMessage } = await import('../doc.js');
  if (messageId && document.getElementById(messageId)) return;

  const { findDocumentInbox } = await import('../accessRequest.js');
  const inbox = Config.User.IRI ? await findDocumentInbox(Config.DocumentURL) : null;
  if (messageId && document.getElementById(messageId)) return;

  const text = i18n.t('edit-access.not-allowed.span.textContent');
  let action;
  const requestButton = (attributes) => `<button class="request-access" data-i18n="edit-access.request-access.button" ${attributes} title="${i18n.t('edit-access.request-access.button.title')}" type="button">${i18n.t('edit-access.request-access.button.textContent')}</button>`;
  const makeCopy = `<a class="make-copy" data-i18n="edit-access.make-copy.a" href="${getCopyURL()}" rel="noopener" target="_blank" title="${i18n.t('edit-access.make-copy.a.title')}">${i18n.t('edit-access.make-copy.a.textContent')}</a>`;
  if (!Config.User.IRI) {
    action = `<span data-i18n="edit-access.sign-in.span">${i18n.t('edit-access.sign-in.span.textContent')}</span> <span class="edit-access-actions">${makeCopy}</span>`;
  }
  else if (inbox) {
    action = `<span class="edit-access-actions">${requestButton(`data-inbox="${inbox}"`)} ${makeCopy}</span>`;
  }
  else {
    action = `<span data-i18n="edit-access.request-access.unavailable.span">${i18n.t('edit-access.request-access.unavailable.span.textContent')}</span> <span class="edit-access-actions">${requestButton('disabled="disabled"')} ${makeCopy}</span>`;
  }

  addMessageToLog({ content: text, type: 'error' }, Config.MessageLog);
  messageId = showActionMessage(document.body, {
    content: `<span data-i18n="edit-access.not-allowed.span">${text}</span> ${action}`,
    type: 'error',
    timer: null,
  });

  const button = document.querySelector(`#${messageId} button.request-access:not([disabled])`);
  button?.addEventListener('click', () => sendAccessRequest(button));
}

async function sendAccessRequest(button) {
  const documentURL = Config.DocumentURL;
  button.disabled = true;
  const status = document.createElement('span');
  status.className = 'progress';
  status.setHTMLUnsafe(domSanitize(Icon[".fas.fa-circle-notch.fa-spin.fa-fw"]));
  button.after(' ', status);

  const show = (icon, key) => {
    status.setHTMLUnsafe(domSanitize(`${Icon[icon]} <span data-i18n="${key}">${i18n.t(`${key}.textContent`)}</span>`));
  };

  const { requestAccess } = await import('../accessRequest.js');
  try {
    // Listen before sending so the answer cannot slip by
    const { watchAccessAnswers } = await import('./accessAnswers.js');
    await watchAccessAnswers();
    await requestAccess(button.dataset.inbox, documentURL);
    show(".fas.fa-check-circle.fa-fw", 'edit-access.request-access.sent.span');
    const item = status.closest('li');
    if (item) {
      item.className = 'success';
      const icon = item.querySelector(':scope > svg');
      if (icon) icon.outerHTML = domSanitize(buttonIcons.success.icon);
    }
    const { removeActionMessage } = await import('../doc.js');
    setTimeout(() => removeActionMessage(item?.id), 3000);
  }
  catch (error) {
    console.log('Error notifying the inbox:', error);
    show(".fas.fa-times-circle.fa-fw", 'edit-access.request-access.not-notified.span');
    button.disabled = false;
  }
}
