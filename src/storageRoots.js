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

import Config from './config.js';
import { forceTrailingSlash } from './uri.js';
import { detectForgeAccount } from './auth.js';

const accountRoots = new Map();

export function getRoots() {
  const roots = (Config.User.Storage || []).map(forceTrailingSlash);
  if (!roots.length && Config.User.Outbox?.length) roots.push(forceTrailingSlash(Config.User.Outbox[0]));
  const forge = Config.User.GitForge;
  if (forge?.host && forge?.login) roots.push(`https://${forge.host}/${forge.login}/`);
  (Config.User.Accounts || []).forEach((account) => {
    if (accountRoots.get(account)) roots.push(accountRoots.get(account));
  });
  return [...new Set(roots)];
}

export async function detectAccountRoots() {
  const pending = (Config.User.Accounts || []).filter(account => !accountRoots.has(account));
  await Promise.all(pending.map(async (account) => {
    const profile = await detectForgeAccount(account).catch(() => null);
    accountRoots.set(account, profile ? `https://${profile.host}/${profile.username}/` : null);
  }));
  return pending.length > 0;
}

export function storageLabel(root) {
  const forge = Config.User.GitForge;
  if (forge?.host && root === `https://${forge.host}/${forge.login}/`) return `${forge.host} · ${forge.login}`;
  const u = new URL(root);
  return u.host + (u.pathname === '/' ? '' : decodeURI(u.pathname.replace(/\/$/, '')));
}

export function accountOf(root) {
  return (Config.User.Accounts || []).find(account => accountRoots.get(account) === root);
}

export function forgetAccountRoot(account) {
  accountRoots.delete(account);
}
