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

// The dokieli app: pages that are not documents, e.g., the dashboard, contacts, profile, settings; no document menu or editor
import Config from '../src/config.js';
import { initStorageBackend, initServiceWorker, initWebManifest, initInstallPrompt, initUser, initIcons } from '../src/boot.js';
import { initOriginConsent } from '../src/consent.js';
import { loadMessageLog } from '../src/storage.js';
import { setDocumentURL } from '../src/doc.js';
import { monitorNetworkStatus } from '../src/sync.js';
import { initButtons, setMenuButtonDisabled } from '../src/ui/buttons.js';
import { showUserSigninSignout } from '../src/auth.js';
import { emitDocEvent, eventButtonClose, eventButtonInfo, eventButtonSignIn, eventButtonSignOut } from '../src/events.js';
import { lazyImport } from '../src/utils/lazy.js';
import { removeChildren } from '../src/utils/html.js';
import { sanitizeInsertAdjacentHTML } from '../src/utils/sanitization.js';
import { initNotifications } from './notifications.js';

// Dialogs shared with the document menu, e.g., new and open, load on first use
const DialogButtons = '.resource-new, .resource-new-slide, .resource-open';
let dialogs;

function loadDialogs() {
  dialogs ||= lazyImport(() => import(/* webpackChunkName: "dialog" */ '../src/dialog.js')).then(module => {
    module.initDocumentDoEvents();
    return module;
  });
  return dialogs;
}

export async function initApp(url) {
  Config.AppPage = true;
  initServiceWorker();
  initWebManifest();
  initInstallPrompt();
  loadMessageLog();
  await initOriginConsent();
  await initStorageBackend();
  initButtons();
  initIcons();

  emitDocEvent('loading');
  setDocumentURL(url);
  initUser();
  eventButtonClose();
  eventButtonInfo();
  eventButtonSignIn();
  eventButtonSignOut();

  // Replays the click once the dialogs have loaded
  document.addEventListener('click', e => {
    const button = e.target.closest(DialogButtons);
    if (!button || dialogs) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    loadDialogs().then(() => button.click());
  }, true);

  sanitizeInsertAdjacentHTML(document.getElementById('dashboard-actions'), 'afterbegin', `<li>${Config.Button.Menu.New}</li>`);
  showAppUserInfo();
  document.addEventListener('dokieli:auth-ready', showAppUserInfo);
  initNotifications();

  // Views are articles in one page; the path picks one, e.g., /settings, and links switch without reloading
  document.addEventListener('click', e => {
    const a = e.target.closest('a[href]');
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target) return;
    const view = getView(a.href);
    if (!view) return;
    e.preventDefault();
    if (a.href !== window.location.href) history.pushState({}, '', a.href);
    showView(view);
  });
  window.addEventListener('popstate', () => showView(getView(window.location.href) || 'dashboard'));

  // Coming back to a page kept by the browser, e.g., after creating a document, the buttons are enabled unless their dialog is still open
  window.addEventListener('pageshow', e => {
    if (!e.persisted) return;
    setMenuButtonDisabled('.resource-new', !!document.getElementById('new-document'));
    setMenuButtonDisabled('.resource-open', !!document.getElementById('open-document'));
  });

  await showView(getView(window.location.href) || 'dashboard');

  emitDocEvent('ready', { url: Config.DocumentURL });
  monitorNetworkStatus();
}

const Views = {
  dashboard: async () => {
    const { initDashboard } = await lazyImport(() => import(/* webpackChunkName: "dashboard" */ './dashboard.js'));
    initDashboard();
  },
  documents: async () => {
    const { initDocuments } = await lazyImport(() => import(/* webpackChunkName: "dashboard" */ './dashboard.js'));
    initDocuments();
  },
  annotations: async () => {
    const { initAnnotations } = await lazyImport(() => import(/* webpackChunkName: "dashboard" */ './dashboard.js'));
    initAnnotations();
  },
  activities: async () => {
    const { initActivities } = await lazyImport(() => import(/* webpackChunkName: "dashboard" */ './dashboard.js'));
    initActivities();
  },
  contacts: async () => {
    const { initContacts } = await lazyImport(() => import(/* webpackChunkName: "contacts" */ './contacts.js'));
    initContacts();
  },
  storage: async () => {
    const { initStorage } = await lazyImport(() => import(/* webpackChunkName: "storage" */ './storage.js'));
    initStorage();
  },
  profile: async () => {
    const { initProfile } = await lazyImport(() => import(/* webpackChunkName: "profile" */ './profile.js'));
    initProfile();
  },
  settings: async () => {
    const { showSettings } = await loadDialogs();
    showSettings(document.querySelector('#settings > div'));
  }
};
const shownViews = new Set();

// Where the app's views live: the directory above scripts/app.js, e.g., / for /scripts/app.js
function getAppBase() {
  const script = document.querySelector('script[src*="scripts/app.js"]');
  return new URL('../', script?.src || window.location.href);
}

// The view a URL is for, or undefined when it is not one of the app's views; the app's own file is the dashboard
function getView(url) {
  const base = getAppBase();
  let u;
  try { u = new URL(url, window.location.href); } catch { return; }
  if (u.origin !== base.origin || !u.pathname.startsWith(base.pathname)) return;
  const path = u.pathname.slice(base.pathname.length).replace(/\/$/, '');
  if (path in Views) return path;
  if (['app', 'app/index.html'].includes(path)) return 'dashboard';
}

async function showView(view) {
  document.querySelectorAll('main > article[id]').forEach(article => { article.hidden = article.id !== view; });

  let label;
  document.querySelectorAll('#dashboard-nav a[href]').forEach(a => {
    if (getView(a.href) === view) {
      a.setAttribute('aria-current', 'page');
      label = a.textContent.trim();
    }
    else {
      a.removeAttribute('aria-current');
    }
  });
  document.title = label ? `${label} - dokieli` : 'dokieli';

  if (shownViews.has(view)) return;
  shownViews.add(view);
  await Views[view]();
}

function showAppUserInfo() {
  const node = document.getElementById('dashboard-user-info');
  if (!node) return;
  removeChildren(node);
  showUserSigninSignout(node);
}
