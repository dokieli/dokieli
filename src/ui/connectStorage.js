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
import { connectForge, forgeProviderItemsHTML, initProviderList, readForgeForm, registerHttpToken } from '../auth.js';
import { addUserAccount, addUserStorage } from '../profile.js';
import { addMessageToLog, removeActionMessage, showActionMessage } from '../doc.js';
import { forceTrailingSlash } from '../uri.js';
import { fragmentFromString } from '../utils/html.js';
import { getButtonHTML } from './buttons.js';
import { Icon } from './icons.js';

const t = key => i18n.t(`${key}.textContent`);
let errorMessageId;

export function showConnectStorage({ onConnected } = {}) {
  if (document.getElementById('connect-storage')) return;

  const buttonClose = getButtonHTML({ key: 'dialog.connect-storage.close.button', button: 'close', buttonClass: 'close', iconSize: 'fa-2x' });

  document.body.appendChild(fragmentFromString(`
    <aside aria-labelledby="connect-storage-label" class="do on" dir="${Config.User.UI.LanguageDir}" id="connect-storage" lang="${Config.User.UI.Language}" xml:lang="${Config.User.UI.Language}">
      <h2 data-i18n="dialog.connect-storage.h2" id="connect-storage-label">${t('dialog.connect-storage.h2')}</h2>
      ${buttonClose}
      <p data-i18n="dialog.connect-storage.p">${t('dialog.connect-storage.p')}</p>
      <ul class="do-signin-providers">
        <li>
          <button aria-expanded="false" class="do-signin-provider" data-provider="storage" type="button">
            ${Icon['.fas.fa-database']}
            <span>
              <span data-i18n="dialog.connect-storage.storage.span">${t('dialog.connect-storage.storage.span')}</span>
              <span data-i18n="dialog.connect-storage.storage.small">${t('dialog.connect-storage.storage.small')}</span>
            </span>
            ${Icon['.fas.fa-angle-right']}
          </button>
          <div class="do-signin-provider-form" id="do-signin-storage" hidden="">
            <p><label data-i18n="dialog.connect-storage.storage-form.label" for="storage-provider-url">${t('dialog.connect-storage.storage-form.label')}</label></p>
            <p><input id="storage-provider-url" name="storage-provider-url" placeholder="https://example.org/" type="url"/> <button class="do-signin-provider-go" data-i18n="dialog.signin.provider-form.go.button" data-provider="storage" type="button">${t('dialog.signin.provider-form.go.button')}</button></p>
            <details>
              <summary data-i18n="dialog.signin.server-token.summary">${t('dialog.signin.server-token.summary')}</summary>
              <p data-i18n="dialog.signin.server-token.p">${t('dialog.signin.server-token.p')}</p>
              <p><label data-i18n="dialog.signin.server-token.label" for="storage-provider-token">${t('dialog.signin.server-token.label')}</label></p>
              <p><input autocomplete="off" id="storage-provider-token" name="storage-provider-token" type="password"/></p>
            </details>
          </div>
        </li>
        ${forgeProviderItemsHTML({ github: t('dialog.connect-storage.github'), forgejo: t('dialog.connect-storage.forgejo') })}
      </ul>
    </aside>`));

  const aside = document.getElementById('connect-storage');

  initProviderList(aside, async (provider, form, button) => {
    const { token, server } = readForgeForm(form);
    if (provider !== 'storage' && !token) return;
    button.disabled = true;
    removeActionMessage(errorMessageId);

    try {
      let name;
      let url;
      if (provider === 'storage') {
        url = forceTrailingSlash(form.querySelector('input[type="url"]').value.trim());
        if (!/^https?:\/\/[^/]/.test(url)) {
          button.disabled = false;
          return;
        }
        if (token) await registerHttpToken(new URL(url).origin, token);
        await addUserStorage(url);
        name = url;
      }
      else {
        const { user, host, server: base } = await connectForge(provider, server, token);
        await addUserAccount(user.html_url || `${base}/${user.login}`, { serviceHomepage: `${base}/`, name: user.login });
        name = `${host} · ${user.login}`;
        url = `https://${host}/${user.login}/`;
      }

      aside.remove();
      showMessage(i18n.t('message.connect-storage.success.textContent', { name }), 'success', 5000);
      await onConnected?.(url);
    }
    catch (error) {
      console.log('Could not connect storage:', error);
      button.disabled = false;
      errorMessageId = showMessage(i18n.t('message.connect-storage.error.textContent', { error: error?.message || '' }), 'error', null);
    }
  });

  aside.querySelector('button.do-signin-provider')?.focus();
}

function showMessage(content, type, timer) {
  const message = { content, type, timer };
  addMessageToLog(message, Config.MessageLog);
  return showActionMessage(document.body, message);
}
