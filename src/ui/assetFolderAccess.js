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
import { AssetFolderAccessError, assetFolderURL } from '../assetFolder.js';
import { domSanitize } from '../utils/sanitization.js';
import { Icon } from './icons.js';

const shown = new Map();
const pendingChanges = new Map();

export function takeAssetFolderMessage(documentURL) {
  const folderURL = assetFolderURL(documentURL);
  const id = shown.get(folderURL);
  shown.delete(folderURL);
  pendingChanges.delete(folderURL);
  return id;
}

export async function showAssetFolderNotAllowed(error) {
  if (!(error instanceof AssetFolderAccessError)) {
    console.log('Could not save the images and files of the document:', error);
    return;
  }

  const { folderURL, documentURL } = error;
  if (!pendingChanges.has(folderURL)) pendingChanges.set(folderURL, { create: new Set(), update: new Set(), folder: false });
  const pending = pendingChanges.get(folderURL);
  error.changes.create.forEach(file => pending.create.add(file));
  error.changes.update.forEach(file => pending.update.add(file));
  pending.folder = pending.folder || error.changes.folder;
  if (shown.has(folderURL) && (shown.get(folderURL) === null || document.getElementById(shown.get(folderURL)))) return;
  shown.set(folderURL, null);

  const { addMessageToLog, showActionMessage } = await import('../doc.js');
  const { findDocumentInbox } = await import('../accessRequest.js');
  const inbox = Config.User.IRI ? await findDocumentInbox(documentURL) : null;

  const text = i18n.t('asset-folder.not-allowed.span.textContent', { folder: `<code>${folderURL}</code>`, interpolation: { escapeValue: false } });
  let action;
  if (!Config.User.IRI) {
    action = `<span data-i18n="edit-access.sign-in.span">${i18n.t('edit-access.sign-in.span.textContent')}</span>`;
  }
  else if (inbox) {
    action = `<button class="request-access" data-i18n="asset-folder.request-save.button" data-inbox="${inbox}" title="${i18n.t('asset-folder.request-save.button.title')}" type="button">${i18n.t('asset-folder.request-save.button.textContent')}</button>`;
  }
  else {
    action = `<span data-i18n="edit-access.request-access.unavailable.span">${i18n.t('edit-access.request-access.unavailable.span.textContent')}</span>`;
  }

  addMessageToLog({ content: i18n.t('asset-folder.not-allowed.span.textContent', { folder: folderURL }), type: 'error' }, Config.MessageLog);
  const id = showActionMessage(document.body, {
    content: `<span data-i18n="asset-folder.not-allowed.span">${text}</span> ${action}`,
    type: 'error',
    timer: null,
  });
  shown.set(folderURL, id);

  const button = document.querySelector(`#${id} button.request-access`);
  button?.addEventListener('click', () => sendRequest(button, documentURL, folderURL));
}

async function sendRequest(button, documentURL, folderURL) {
  button.disabled = true;
  const status = document.createElement('span');
  status.className = 'progress';
  status.setHTMLUnsafe(domSanitize(Icon[".fas.fa-circle-notch.fa-spin.fa-fw"]));
  button.after(' ', status);

  const show = (icon, key) => {
    status.setHTMLUnsafe(domSanitize(`${Icon[icon]} <span data-i18n="${key}">${i18n.t(`${key}.textContent`)}</span>`));
  };

  const { requestChanges } = await import('../accessRequest.js');
  try {
    const { watchAccessAnswers } = await import('./accessAnswers.js');
    await watchAccessAnswers();
    const pending = pendingChanges.get(folderURL);
    const changes = (pending.folder || !(pending.create.size || pending.update.size))
      ? { create: [], update: [], folder: folderURL }
      : { create: [...pending.create], update: [...pending.update] };
    await requestChanges(button.dataset.inbox, documentURL, changes);
    show(".fas.fa-check-circle.fa-fw", 'edit-access.request-access.sent.span');
    const { removeActionMessage } = await import('../doc.js');
    const item = button.closest('li');
    setTimeout(() => removeActionMessage(item?.id), 3000);
  }
  catch (error) {
    console.log('Error notifying the inbox:', error);
    show(".fas.fa-times-circle.fa-fw", 'edit-access.request-access.not-notified.span');
    button.disabled = false;
  }
}
