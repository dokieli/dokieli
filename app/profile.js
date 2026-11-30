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
import { getResourceImageHTML } from '../src/doc.js';
import { showUserNameInput } from '../src/profile.js';
import { removeChildren } from '../src/utils/html.js';
import { htmlEncode, sanitizeInsertAdjacentHTML } from '../src/utils/sanitization.js';

// What the user's WebID profile says about them; the name can be edited here
export function initProfile() {
  const node = document.querySelector('#profile-view > div');
  if (!node) return;

  node.addEventListener('click', e => {
    const button = e.target.closest('button.edit-user-name');
    if (button) showUserNameInput(button, showProfile);
  });

  showProfile();
  document.addEventListener('dokieli:auth-ready', showProfile);
}

function showProfile() {
  const node = document.querySelector('#profile-view > div');
  if (!node) return;
  removeChildren(node);

  const user = Config.User;
  if (!user.IRI) {
    sanitizeInsertAdjacentHTML(node, 'beforeend', `<p data-i18n="profile.signed-out">${i18n.t('profile.signed-out.textContent')}</p>`);
    return;
  }

  // Each link states the profile's property, e.g., rel="ws:storage", so the page says what the profile says
  const link = (url, rel, type) => `<a href="${htmlEncode(url)}" rel="${rel}"${type ? ` typeof="${type}"` : ''}>${htmlEncode(url)}</a>`;
  const links = (urls, rel, type) => (urls || []).map(url => link(url, rel, type)).join('<br />');
  const row = (key, value) => value ? `<dt data-i18n="profile.${key}.dt">${i18n.t(`profile.${key}.dt.textContent`)}</dt><dd>${value}</dd>` : '';

  const image = user.Image ? getResourceImageHTML(htmlEncode(user.Image), { avatarSize: 96 }) : '';
  const name = `<dd class="user-name"><span property="schema:name">${htmlEncode(user.Name || '')}</span> ${user.Graph ? Config.Button.Menu.EditName : ''}</dd>`;

  sanitizeInsertAdjacentHTML(node, 'beforeend', `
    <section about="${htmlEncode(user.IRI)}" id="profile-details" typeof="schema:Person">
      ${image}
      <dl>
        <dt data-i18n="profile.name.dt">${i18n.t('profile.name.dt.textContent')}</dt>${name}
        ${row('webid', `<a href="${htmlEncode(user.IRI)}">${htmlEncode(user.IRI)}</a>`)}
        ${row('storage', links(user.Storage, 'ws:storage', 'ws:Storage'))}
        ${row('preferences-file', links(user.PreferencesFile, 'ws:preferencesFile'))}
        ${row('inbox', links(user.Inbox, 'ldp:inbox'))}
        ${row('outbox', links(user.Outbox, 'as:outbox'))}
        ${row('oidc-issuer', user.OIDCIssuer ? link(user.OIDCIssuer, 'solid:oidcIssuer') : '')}
        ${row('proxy', user.ProxyURL ? `<code rel="solid:preferredProxy" resource="${htmlEncode(user.ProxyURL)}">${htmlEncode(user.ProxyURL)}</code>` : '')}
      </dl>
    </section>`);
}
