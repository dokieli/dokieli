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

// The dokieli workspace: pages that are not documents, e.g., home, contacts, profile, settings; no document menu or editor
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
import { i18n } from '../src/i18n.js';
import { initNotifications } from './notifications.js';
import { initAccountMenu, showAccountMenu } from './account.js';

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

export async function initWorkspace(url) {
  Config.WorkspacePage = true;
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

  showWorkspaceUserInfo();
  document.addEventListener('dokieli:auth-ready', showWorkspaceUserInfo);
  document.addEventListener('dokieli:signed-out', () => window.location.reload());
  initNotifications();
  initAccountMenu();

  // Views are articles in one page, picked by the fragment, e.g., #settings; the workspace's own address is home
  document.addEventListener('click', e => {
    const a = e.target.closest('a[href]');
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target) return;
    const view = getView(a.href);
    if (!view) {
      // Anything outside the workspace, e.g., a WebID, a document or an annotation, opens in a new tab; the logo goes home in this one
      if (/^https?:$/.test(a.protocol) && !a.closest('header address') && !a.hasAttribute('download') && !isSamePageFragment(a)) {
        e.preventDefault();
        window.open(a.href, '_blank', 'noopener');
      }
      return;
    }
    // Not a plain fragment jump, which would scroll to the view's article and hide the header
    e.preventDefault();
    if (a.href !== window.location.href) history.pushState({}, '', a.href);
    showView(view);
    window.scrollTo(0, 0);
  });
  window.addEventListener('popstate', () => {
    const view = getView(window.location.href);
    if (!view) return;
    showView(view);
    window.scrollTo(0, 0);
  });

  // The header searches everything, and a view's own search form searches only that view, e.g., documents, or the folder shown in storage; both go to the search view, which reads the search from the address
  document.addEventListener('submit', async e => {
    const form = e.target.closest('#workspace-search, form.view-search');
    if (!form) return;
    e.preventDefault();
    const params = new URLSearchParams();
    const q = form.elements.q.value.trim();
    if (q) params.set('q', q);
    if (form.dataset.type) params.set('type', form.dataset.type);
    const within = form.dataset.within && getContainerURL(document.getElementById(form.dataset.within)?.value);
    if (within) params.set('within', within);
    const url = getViewURL('search', params);
    if (url !== window.location.href) history.pushState({}, '', url);
    const shown = shownViews.has('search');
    await showView('search');
    if (shown) document.dispatchEvent(new CustomEvent('dokieli:search'));
  });

  // Coming back to a page kept by the browser, e.g., after creating a document, the buttons are enabled unless their dialog is still open
  window.addEventListener('pageshow', e => {
    if (!e.persisted) return;
    setMenuButtonDisabled('.resource-new', !!document.getElementById('new-document'));
    setMenuButtonDisabled('.resource-open', !!document.getElementById('open-document'));
  });

  await showView(getView(window.location.href) || 'home');
  // Loading with a fragment, e.g., #settings, would otherwise start scrolled to the view's article, which the browser does once the page has loaded
  window.scrollTo(0, 0);
  if (document.readyState !== 'complete') window.addEventListener('load', () => requestAnimationFrame(() => window.scrollTo(0, 0)), { once: true });

  emitDocEvent('ready', { url: Config.DocumentURL });
  monitorNetworkStatus();
}

const Views = {
  home: async () => {
    const { initHome } = await lazyImport(() => import(/* webpackChunkName: "home" */ './home.js'));
    initHome();
  },
  documents: async () => {
    const { initDocuments } = await lazyImport(() => import(/* webpackChunkName: "home" */ './home.js'));
    initDocuments();
  },
  annotations: async () => {
    const { initAnnotations } = await lazyImport(() => import(/* webpackChunkName: "home" */ './home.js'));
    initAnnotations();
  },
  activities: async () => {
    const { initActivities } = await lazyImport(() => import(/* webpackChunkName: "home" */ './home.js'));
    initActivities();
  },
  contacts: async () => {
    const { initContacts } = await lazyImport(() => import(/* webpackChunkName: "contacts" */ './contacts.js'));
    initContacts();
  },
  search: async () => {
    const { initSearch } = await lazyImport(() => import(/* webpackChunkName: "search" */ './search.js'));
    initSearch();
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
    showSettings(document.querySelector('#settings-view > div'));
  }
};
const shownViews = new Set();

// A link to somewhere on this page, e.g., #main
function isSamePageFragment(a) {
  const here = new URL(window.location.href);
  return !!a.hash && a.origin === here.origin && a.pathname === here.pathname && a.search === here.search;
}

// The folder of a URL, e.g., the one a selected file is in
function getContainerURL(value) {
  try {
    const u = new URL(value);
    if (!/^https?:$/.test(u.protocol)) return;
    u.hash = '';
    u.search = '';
    u.pathname = u.pathname.replace(/[^/]*$/, '');
    return u.href;
  }
  catch (e) {
    return;
  }
}

// The workspace's own address, without index.html, e.g., https://example.org/workspace/
function getWorkspaceURL() {
  const u = new URL(window.location.href);
  return u.origin + u.pathname.replace(/index\.html$/, '');
}

// A view's address, e.g., <workspace>#search?q=notes; home is the workspace's own address
export function getViewURL(view, params) {
  const query = params?.toString();
  return getWorkspaceURL() + (view === 'home' && !query ? '' : `#${view}${query ? `?${query}` : ''}`);
}

// The view a URL is for, from its fragment, or undefined when it is not one of the workspace's views, e.g., a link elsewhere or to a part of this page
function getView(url) {
  let u;
  try { u = new URL(url, window.location.href); } catch { return; }
  if (u.origin + u.pathname.replace(/index\.html$/, '') !== getWorkspaceURL()) return;
  const view = u.hash.slice(1).split('?')[0];
  if (!view) return 'home';
  if (view in Views) return view;
}

let currentView;
let currentLabel;

function setTitle() {
  const name = Config.User.Name;
  document.title = !currentLabel
    ? i18n.t('workspace.title.textContent')
    : i18n.t(name ? 'workspace.title.view-name.textContent' : 'workspace.title.view.textContent', { view: currentLabel, name, interpolation: { escapeValue: false } });
}

async function showView(view) {
  // Each view is an article, e.g., #settings-view, so the fragment, e.g., #settings, does not scroll to it
  document.querySelectorAll('main > article[id]').forEach(article => { article.hidden = article.id !== `${view}-view`; });
  // Styles can follow the view, e.g., the header search is not shown on the search view, which has its own
  document.body.dataset.view = view;
  // Views can reset what lasts only while they are shown
  if (view !== currentView) {
    currentView = view;
    document.dispatchEvent(new CustomEvent('dokieli:view', { detail: { view } }));
  }

  let label;
  document.querySelectorAll('#workspace-nav a[href]').forEach(a => {
    if (getView(a.href) === view) {
      a.setAttribute('aria-current', 'page');
      label = a.textContent.trim();
    }
    else {
      a.removeAttribute('aria-current');
    }
  });
  // Views without a link in the sidebar, e.g., search, are named by their heading
  label ||= document.querySelector(`#${view}-view > h1`)?.textContent.trim();
  currentLabel = label;
  setTitle();

  if (shownViews.has(view)) return;
  shownViews.add(view);
  await Views[view]();
}

// Signed in, the user's menu; signed out, the sign in button
function showWorkspaceUserInfo() {
  setTitle();
  const node = document.getElementById('workspace-user-info');
  if (!node) return;
  removeChildren(node);
  if (Config.User.IRI) showAccountMenu(node);
  else showUserSigninSignout(node);
}
