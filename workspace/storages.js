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
import { htmlEncode, sanitizeInsertAdjacentHTML } from '../src/utils/sanitization.js';
import { signOutGitForge } from '../src/auth.js';
import { accountOf, detectAccountRoots, forgetAccountRoot, getRoots, storageLabel } from '../src/storageRoots.js';
import { Icon } from '../src/ui/icons.js';
import { getViewParams, getViewURL } from './index.js';

export { accountOf, getRoots, storageLabel };

export function isForge(url) {
  return !!Config.Storage?.backend?.('gitforge')?.canList?.(url);
}

export function storageURL(url) {
  return getViewURL('storages', new URLSearchParams({ open: url }));
}

export function openedURL(hash) {
  return getViewParams(hash).get('open');
}

function storageIcon(root) {
  if (!isForge(root)) return Icon['.fas.fa-archive'];
  const provider = Config.Storage.backend('gitforge').getHost(new URL(root).host)?.provider;
  return provider === 'github' ? Icon['.fab.fa-github'] : Icon['.fas.fa-code-branch'];
}

export async function showStorageLinks() {
  renderStorageLinks();
  if (Config.User.IRI && await detectAccountRoots()) renderStorageLinks();
}

function renderStorageLinks() {
  const storageLink = document.querySelector('#workspace-nav a[href$="#storages"]');
  if (!storageLink) return;
  storageLink.nextElementSibling?.remove();
  if (!Config.User.IRI) return;

  const links = getRoots().map(root => `<li><a href="${htmlEncode(storageURL(root), { mode: 'attribute' })}">${storageIcon(root)} ${htmlEncode(storageLabel(root))}</a></li>`).join('');
  const connect = `<li><button class="connect-storage" data-i18n="storage.connect.button" type="button">${Icon['.fas.fa-plus']} ${htmlEncode(i18n.t('storage.connect.button.textContent'))}</button></li>`;
  sanitizeInsertAdjacentHTML(storageLink, 'afterend', `<ul aria-label="${htmlEncode(i18n.t('storage.tree.ul.aria-label'), { mode: 'attribute' })}" data-i18n="storage.tree.ul">${links}${connect}</ul>`);
  document.dispatchEvent(new CustomEvent('dokieli:storages'));
}

export async function disconnectStorage(root) {
  const account = accountOf(root);
  if (!account) return;
  const { removeUserAccount } = await import('../src/profile.js');
  await removeUserAccount(account);
  forgetAccountRoot(account);
  const host = new URL(root).host;
  if (Config.User.GitForge?.host !== host) await signOutGitForge(host);
  await showStorageLinks();
}

export async function connectStorage() {
  const { showConnectStorage } = await import(/* webpackChunkName: "connect-storage" */ '../src/ui/connectStorage.js');
  showConnectStorage({
    onConnected: async (url) => {
      await showStorageLinks();
      history.pushState({}, '', storageURL(url));
      window.dispatchEvent(new PopStateEvent('popstate'));
    },
  });
}
