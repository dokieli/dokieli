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
import { setupResourceBrowser } from '../src/ui/resourceBrowser.js';
import { removeChildren } from '../src/utils/html.js';
import { sanitizeInsertAdjacentHTML } from '../src/utils/sanitization.js';

const BrowserId = 'storage-browser';

// Browse the user's storage; Open goes to the chosen resource, e.g., a document opens with its own menu
export function initStorage() {
  showStorage();
  document.addEventListener('dokieli:auth-ready', showStorage);
}

function showStorage() {
  const node = document.querySelector('#storage > div');
  if (!node) return;
  removeChildren(node);

  if (!Config.User.IRI) {
    sanitizeInsertAdjacentHTML(node, 'beforeend', `<p data-i18n="storage.signed-out">${i18n.t('storage.signed-out.textContent')}</p>`);
    return;
  }

  setupResourceBrowser(node, BrowserId, 'read');
  sanitizeInsertAdjacentHTML(node, 'beforeend', `<p><button class="open" data-i18n="dialog.open-document.open.button" title="${i18n.t('dialog.open-document.open.button.title')}" type="button">${i18n.t('dialog.open-document.open.button.textContent')}</button></p>`);

  node.querySelector('button.open').addEventListener('click', () => {
    const url = document.getElementById(`${BrowserId}-input`)?.value;
    if (/^https?:\/\//.test(url || '')) window.location.href = url;
  });
}
