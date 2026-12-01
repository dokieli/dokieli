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
import { domSanitize } from '../utils/sanitization.js';
import { buttonIcons } from './buttons.js';
import { Icon } from './icons.js';

let messageId = null;
let unsubscribeAnswer = null;
let answered = false;

/**
 * True when WAC-Allow is known and does not include Write.
 */
export function editNotAllowed() {
  if (Config.Editor?.['new'] || Config.DocumentAction === 'new') return false;
  return !accessModePossiblyAllowed(null, 'write');
}

// A new document with this one's content, at dokieli's new page, e.g., https://dokie.li/new#copy=<document>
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
    await listenForAnswer(documentURL).catch(() => {});
    await requestAccess(button.dataset.inbox, documentURL);
    show(".fas.fa-check-circle.fa-fw", 'edit-access.request-access.sent.span');
    const item = status.closest('li');
    if (item) {
      item.className = 'success';
      const icon = item.querySelector(':scope > svg');
      if (icon) icon.outerHTML = domSanitize(buttonIcons.success.icon);
    }
  }
  catch (error) {
    console.log('Error notifying the inbox:', error);
    show(".fas.fa-times-circle.fa-fw", 'edit-access.request-access.not-notified.span');
    button.disabled = false;
  }
}

async function listenForAnswer(documentURL) {
  if (unsubscribeAnswer || answered || documentURL !== Config.DocumentURL) return;

  const { onUserInboxItem, watchUserInbox } = await import('../userInbox.js');
  unsubscribeAnswer = onUserInboxItem(async (item) => {
    if (answered) return;
    const answer = await readAnswer(item, documentURL).catch(() => null);
    if (!answer || answered) return;
    answered = true;
    unsubscribeAnswer?.();
    unsubscribeAnswer = null;
    await showAnswer(answer, documentURL);
  });
  await watchUserInbox();
}

async function readAnswer(url, documentURL) {
  const { default: rdf } = await import('rdf-ext');
  const { getResourceGraph } = await import('../graph.js');
  const ns = Config.ns;
  const { graph: { dataset } } = await getResourceGraph(url);
  for (const type of ['Accept', 'Reject']) {
    for (const { subject } of dataset.match(null, ns.rdf.type, ns.as[type])) {
      const target = [...dataset.match(subject, ns.as.target, null)][0]?.object.value;
      if (target !== documentURL) continue;
      const summary = [...dataset.match(subject, ns.as.summary, null)][0]?.object.value;
      return { accepted: type === 'Accept', summary };
    }
  }
  return null;
}

async function showAnswer(answer, documentURL) {
  if (answer.accepted) {
    const { mayEditNow } = await import('../collab.js');
    await mayEditNow(documentURL).catch(() => {});
  }

  const { addMessageToLog, showActionMessage } = await import('../doc.js');
  const key = answer.accepted ? 'access-request.reply.allowed' : 'access-request.reply.declined';
  const text = answer.summary || i18n.t(`${key}.textContent`, { document: documentURL });
  const type = answer.accepted ? 'success' : 'info';
  addMessageToLog({ content: text, type }, Config.MessageLog);
  const options = {};
  if (answer.accepted && messageId) {
    options.clearId = messageId;
    messageId = null;
  }
  showActionMessage(document.body, { content: `<span>${text}</span>`, type, timer: null }, options);
}
