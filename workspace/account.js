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

// The signed-in user's menu in the header: who they are, their WebID to copy or open, and their profile, settings and sign out
import Config from '../src/config.js';
import { i18n } from '../src/i18n.js';
import { Icon } from '../src/ui/icons.js';
import { getResourceImageHTML } from '../src/doc.js';
import { htmlEncode, sanitizeInsertAdjacentHTML } from '../src/utils/sanitization.js';
import { showResolvedImage } from '../src/editor/utils/imageAssets.js';

const MenuId = 'account-menu';

export function showAccountMenu(node) {
  const iri = Config.User.IRI;
  const name = Config.User.Name || iri;
  const image = getResourceImageHTML(Config.User.Image || Config.IconBase64['.fas.fa-user-secret'], { avatarSize: 32 });
  const t = key => htmlEncode(i18n.t(key));
  const icon = key => Icon[key].replace('<svg ', '<svg aria-hidden="true" ');
  // The same icons as the sidebar's links to these views
  const navIcon = view => document.querySelector(`#workspace-nav a[href$="${view}"] svg`)?.outerHTML || '';

  sanitizeInsertAdjacentHTML(node, 'beforeend', `
    <button aria-controls="${MenuId}" aria-expanded="false" class="account" data-i18n="workspace.account.button" title="${t('workspace.account.button.title')}" type="button">${image} <span>${htmlEncode(name)}</span> ${icon('.fas.fa-caret-down')}</button>
    <div aria-label="${t('workspace.account.button.title')}" hidden="" id="${MenuId}" role="region">
      <p about="${htmlEncode(iri)}" typeof="schema:Person"><strong property="schema:name">${htmlEncode(name)}</strong></p>
      <p class="webid"><a href="${htmlEncode(iri)}" rel="schema:url" title="${t('workspace.account.webid.a.title')}">${htmlEncode(iri)}</a> <button class="copy-webid" data-i18n="workspace.account.copy.button" title="${t('workspace.account.copy.button.title')}" type="button">${icon('.fas.fa-copy')}<span>${t('workspace.account.copy.button.textContent')}</span></button></p>
      <ul>
        <li><a data-i18n="workspace.account.profile.a" href="#profile">${navIcon('profile')} <span>${t('workspace.account.profile.a.textContent')}</span></a></li>
        <li><a data-i18n="workspace.account.settings.a" href="#settings">${navIcon('settings')} <span>${t('workspace.account.settings.a.textContent')}</span></a></li>
        <li>${Config.Button.Menu.SignOut}</li>
      </ul>
    </div>`);

  const img = node.querySelector('button.account img');
  if (img) showResolvedImage(img);
}

// Once for the page: the menu opens from its button and closes on choosing something, clicking elsewhere or Escape
export function initAccountMenu() {
  const node = document.getElementById('workspace-user-info');
  if (!node) return;
  const menu = () => document.getElementById(MenuId);
  const button = () => node.querySelector('button.account');
  const setOpen = open => {
    if (!menu()) return;
    menu().hidden = !open;
    button()?.setAttribute('aria-expanded', String(open));
  };

  node.addEventListener('click', async e => {
    if (e.target.closest('button.account')) {
      setOpen(menu()?.hidden);
      return;
    }
    const copy = e.target.closest('button.copy-webid');
    if (copy) {
      try {
        await navigator.clipboard.writeText(Config.User.IRI);
        const label = copy.querySelector('span');
        label.textContent = i18n.t('workspace.account.copied.span.textContent');
        setTimeout(() => { label.textContent = i18n.t('workspace.account.copy.button.textContent'); }, 1500);
      }
      catch (error) {
        console.warn('dokieli: could not copy the WebID', error);
      }
      return;
    }
    if (e.target.closest(`#${MenuId} a`)) setOpen(false);
  });

  document.addEventListener('click', e => {
    if (menu() && !menu().hidden && !node.contains(e.target)) setOpen(false);
  });
  node.addEventListener('keydown', e => {
    if (e.key === 'Escape' && menu() && !menu().hidden) {
      setOpen(false);
      button()?.focus();
    }
  });
}
