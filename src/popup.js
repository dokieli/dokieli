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

import i18next from 'i18next';
import Config from './config.js';
import { i18nextInit } from './i18n.js';
import { initButtons } from './ui/buttons.js';
import { renderMenuInner, initMenuTabsEvents, showUserNameForm } from './ui/menu.js';
import { initTheme } from './theme.js';
import { domSanitize } from './utils/sanitization.js';

const WebExtension = (typeof globalThis.browser !== 'undefined') ? globalThis.browser : globalThis.chrome;

const SESSION_KEY = 'DO.Config.ExtensionSession';

async function getSession() {
  const stored = await WebExtension.storage.local.get(SESSION_KEY);
  return stored?.[SESSION_KEY] || null;
}

async function setSessionName(name) {
  const session = await getSession();
  if (!session) return;
  await WebExtension.storage.local.set({ [SESSION_KEY]: { ...session, name } });
}

async function clearSession() {
  await WebExtension.storage.local.remove(SESSION_KEY);
}

function renderAgent(session) {
  const iri = session.webId;
  const name = session.name || iri;
  const avatarSize = Config.AvatarSize || 48;
  const avatar = session.image
    ? `<img alt="" height="${avatarSize}" rel="schema:image" src="${session.image}" width="${avatarSize}" /> `
    : '';
  return `<span about="${iri}" typeof="schema:Person">${avatar}<a rel="schema:url" href="${iri}"><span about="${iri}" property="schema:name">${name}</span></a> ${Config.Button.Menu.EditName}</span>`;
}

async function renderUserInfo() {
  const node = document.getElementById('user-info');
  if (!node) return;
  const session = await getSession();

  if (session?.webId) {
    node.setHTMLUnsafe(domSanitize(renderAgent(session) + Config.Button.Menu.SignOut));
  } else {
    node.setHTMLUnsafe(domSanitize(Config.Button.Menu.SignIn));
  }

  showPageUnavailable();
}

async function getActiveTab() {
  const tabs = await WebExtension.tabs.query({ active: true, currentWindow: true });
  return tabs[0];
}

async function getTabStatus(tab) {
  if (!tab?.id) return null;

  try {
    return await WebExtension.tabs.sendMessage(tab.id, { action: 'dokieli.status' });
  } catch {}

  try {
    await WebExtension.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['extension-content-script.js'],
    });
    return await WebExtension.tabs.sendMessage(tab.id, { action: 'dokieli.status' });
  } catch {
    return null;
  }
}

async function activateOnActiveTab() {
  const tab = await getActiveTab();
  const status = await getTabStatus(tab);
  if (!status) return false;
  if (status.loaded) return true;

  try {
    await WebExtension.scripting.insertCSS({
      target: { tabId: tab.id },
      files: ['media/css/dokieli.css'],
    });
    await WebExtension.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['scripts/dokieli.bundle.js'],
    });
    await WebExtension.tabs.sendMessage(tab.id, { action: 'dokieli.activate' });
  } catch (e) {
    console.warn(e);
    return false;
  }

  return true;
}

let pageUnavailable = false;

function showPageUnavailable() {
  if (!pageUnavailable) return;

  document.querySelectorAll('#document-do button, #document-tools button, #user-info button.signin-user').forEach(button => {
    button.disabled = true;
  });

  const userInfo = document.getElementById('user-info');
  if (userInfo && !document.querySelector('#document-menu > p.warning')) {
    userInfo.insertAdjacentHTML('afterend', domSanitize(`<p class="warning" data-i18n="menu.page-unavailable.p">${i18next.t('menu.page-unavailable.p.textContent')}</p>`));
  }
}

async function openSigninDialog() {
  const tab = await getActiveTab();
  if (!tab?.id) return;

  try {
    await WebExtension.scripting.insertCSS({
      target: { tabId: tab.id },
      files: ['media/css/dokieli.css'],
    });

    // A second copy of dokieli in the tab would also act on the page, without its translations
    const status = await WebExtension.tabs.sendMessage(tab.id, { action: 'dokieli.status' });
    if (!status?.injected) {
      await WebExtension.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['scripts/dokieli.bundle.js'],
      });
    }

    await WebExtension.tabs.sendMessage(tab.id, { action: 'dokieli.showSignin' });
    window.close();
  } catch (e) {
    console.error(e);
  }
}

async function editUserName(editButton) {
  const session = await getSession();

  showUserNameForm(editButton, {
    name: session?.name || '',
    save: async name => {
      try {
        const tab = await getActiveTab();
        const response = tab?.id && await WebExtension.tabs.sendMessage(tab.id, { action: 'dokieli.saveUserName', name });
        if (!response?.ok) return false;
        await setSessionName(response.name);
        await renderUserInfo();
        document.querySelector('#user-info button.edit-user-name')?.focus();
        return true;
      } catch (e) {
        console.warn(e);
        return false;
      }
    }
  });
}

function initAuthHandlers() {
  document.addEventListener('click', async (e) => {
    const editButton = e.target.closest('button.edit-user-name');
    if (editButton) {
      editUserName(editButton);
      return;
    }
    if (e.target.closest('button.signin-user')) {
      openSigninDialog();
      return;
    }
    if (e.target.closest('button.signout-user')) {
      await clearSession();
      await renderUserInfo();
      return;
    }
  });
}

function setLanguage(lang) {
  return new Promise(resolve => i18next.changeLanguage(lang, () => {
    if (Config.Languages[lang]) {
      Config.User.UI.Language = lang;
      Config.User.UI.LanguageDir = Config.Languages[lang].dir;
    }
    resolve();
  }));
}

function renderMenu() {
  const menu = document.getElementById('document-menu');
  if (!menu) return;
  const selectedTab = menu.querySelector('#document-menu-tabs nav li.selected a')?.hash;
  menu.setHTMLUnsafe(domSanitize(renderMenuInner()));

  const tabs = document.getElementById('document-menu-tabs');
  if (!tabs) return;
  initMenuTabsEvents(tabs);
  if (selectedTab) tabs.querySelector(`nav a[href="${selectedTab}"]`)?.click();
}

async function applyButtonStates() {
  try {
    const tab = await getActiveTab();
    if (!tab?.id) return;
    const states = await WebExtension.tabs.sendMessage(tab.id, { action: 'dokieli.buttonStates' });
    if (!states) return;
    Object.entries(states).forEach(([cls, enabled]) => {
      const button = document.querySelector(`#document-menu .${cls}`);
      if (button) button.disabled = !enabled;
    });
  } catch {}
}

function initLanguageHandler() {
  document.addEventListener('change', async (e) => {
    const select = e.target.closest('#ui-language-select');
    if (!select) return;
    const lang = select.value;
    if (!lang) return;

    await WebExtension.storage.local.set({ 'DO.Config.UI.Language': lang });

    await setLanguage(lang);
    initButtons();
    renderMenu();
    await renderUserInfo();

    try {
      const tab = await getActiveTab();
      if (tab?.id) {
        await WebExtension.tabs.sendMessage(tab.id, { action: 'dokieli.updateLanguage', lang });
      }
    } catch {}
  });
}

function initMenuActions() {
  document.addEventListener('click', async (e) => {
    const button = e.target.closest('button');
    if (!button || button.disabled) return;
    if (!button.closest('#document-do, #document-tools')) return;
    if (button.matches('.signin-user, .signout-user')) return;

    const actionClass = [...button.classList].find(c => c !== 'show' && c !== 'hide' && c !== 'do-menu');
    if (!actionClass) return;

    try {
      const tab = await getActiveTab();
      if (!tab?.id) return;
      await WebExtension.tabs.sendMessage(tab.id, { action: 'dokieli.menuClick', className: actionClass });
      window.close();
    } catch (err) {
      console.warn(err);
    }
  });
}

async function init() {
  await i18nextInit();

  const stored = await WebExtension.storage.local.get('DO.Config.UI.Language');
  const persistedLang = stored?.['DO.Config.UI.Language'];
  if (persistedLang) {
    await setLanguage(persistedLang);
  }

  // Before the menu renders, so it shows the stored theme
  await initTheme();
  initButtons();
  renderMenu();

  initAuthHandlers();
  initLanguageHandler();
  initMenuActions();
  renderUserInfo();

  if (await activateOnActiveTab()) {
    applyButtonStates();
  }
  else {
    pageUnavailable = true;
    showPageUnavailable();
  }
}

document.addEventListener('DOMContentLoaded', init);
