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

// The dokieli workspace: pages that are not documents, e.g., dashboard, contacts, profile, settings; no document menu or editor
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
import i18next from 'i18next';
import { i18n } from '../src/i18n.js';
import { translateNodes } from '../src/actions.js';
import { initNotifications } from './notifications.js';
import { initAccountMenu, showAccountMenu } from './account.js';
import { connectStorage, showStorageLinks } from './storages.js';
import { initializePanelResize } from '../src/ui/resizer.js';
import { renderAboutDokieli } from '../src/ui/aboutDokieli.js';
import { sanitizeInsertAdjacentHTML } from '../src/utils/sanitization.js';

// Dialogs shared with the document menu, e.g., new and open, load on first use
const DialogButtons = '.resource-new, .resource-new-slide, .resource-open';
let dialogs;

export function loadDialogs() {
  dialogs ||= lazyImport(() => import(/* webpackChunkName: "dialog" */ '../src/dialog.js')).then(module => {
    module.initDocumentDoEvents();
    return module;
  });
  return dialogs;
}

export async function initWorkspace(url) {
  Config.WorkspacePage = true;
  if (!document.getElementById('workspace-nav')) await loadWorkspacePage();
  if (!isResourcePage()) {
    initServiceWorker();
    initWebManifest();
    initInstallPrompt();
  }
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

  const aboutDokieli = document.querySelector('#about-dokieli');
  if (aboutDokieli) {
    sanitizeInsertAdjacentHTML(aboutDokieli, 'afterend', renderAboutDokieli());
    aboutDokieli.remove();
  }

  translateNodes();
  i18next.on('languageChanged', setTitle);
  showWorkspaceUserInfo();
  document.addEventListener('dokieli:auth-ready', showWorkspaceUserInfo);
  showStorageLinks();
  initializePanelResize(document.getElementById('workspace-nav'), { widthProperty: '--workspace-nav-width', resizingClass: 'workspace-nav-resizing', side: 'left', minWidth: 344, maxWidth: 480 });
  document.addEventListener('dokieli:auth-ready', showStorageLinks);
  document.addEventListener('click', (e) => {
    if (e.target.closest('#workspace-nav button.connect-storage')) connectStorage();
  });
  document.addEventListener('dokieli:signed-out', () => {
    if (!isResourcePage()) history.replaceState(null, '', getViewURL('dashboard'));
    window.location.reload();
  });
  initNotifications();
  initAccountMenu();

  // Views are articles in one page, picked by the fragment, e.g., #settings; the workspace's own address is the dashboard
  document.addEventListener('click', e => {
    const a = e.target.closest('a[href]');
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target) return;
    const view = getView(a.href);
    if (!view) {
      if (isResourcePage() && getAddress(a.href) === getWorkspaceURL()) return;
      // Anything outside the workspace, e.g., a WebID, a document or an annotation, opens in a new tab; the logo goes to the dashboard in this one
      if (/^https?:$/.test(a.protocol) && !a.closest('header address') && !a.hasAttribute('download') && !isSamePageFragment(a)) {
        e.preventDefault();
        window.open(a.href, '_blank', 'noopener');
      }
      return;
    }
    // Not a plain fragment jump, which would scroll to the view's article and hide the header
    e.preventDefault();
    const moved = a.href !== window.location.href;
    if (moved) history.pushState({}, '', a.href);
    showView(view);
    if (moved) document.dispatchEvent(new CustomEvent('dokieli:location'));
    window.scrollTo(0, 0);
  });
  window.addEventListener('popstate', () => {
    const view = getView(window.location.href);
    if (!view) return;
    showView(view);
    document.dispatchEvent(new CustomEvent('dokieli:location'));
    window.scrollTo(0, 0);
  });

  // The header searches everything, and a view's own search form searches only that view, e.g., documents, or the folder shown in storage; both go to the search view, which reads the search from the address
  document.addEventListener('submit', async e => {
    const form = e.target.closest('#workspace-search, form.view-search');
    if (!form) return;
    e.preventDefault();
    const params = new URLSearchParams();
    const search = form.elements.search.value.trim();
    if (search) params.set('search', search);
    if (form.dataset.type) params.set('type', form.dataset.type);
    const within = form.dataset.within && getContainerURL(document.getElementById(form.dataset.within)?.value);
    if (within) params.set('within', within);
    const url = getViewURL('search', params);
    if (url !== window.location.href && !goTo(url)) return;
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

  if (isResourcePage()) {
    await readResource();
    document.addEventListener('dokieli:auth-ready', async () => {
      if (!isResourcePage() || getView(window.location.href) !== 'resource') return;
      await readResource();
      await showView(getView(window.location.href));
      document.dispatchEvent(new CustomEvent('dokieli:location'));
    });
  }
  await showView(getView(window.location.href) || 'dashboard');
  // Loading with a fragment, e.g., #settings, would otherwise start scrolled to the view's article, which the browser does once the page has loaded
  window.scrollTo(0, 0);
  if (document.readyState !== 'complete') window.addEventListener('load', () => requestAnimationFrame(() => window.scrollTo(0, 0)), { once: true });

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
  search: async () => {
    const { initSearch } = await lazyImport(() => import(/* webpackChunkName: "search" */ './search.js'));
    initSearch();
  },
  storages: async () => {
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
  },
  resource: async () => {
    const { initResource } = await lazyImport(() => import(/* webpackChunkName: "resource" */ './resource.js'));
    initResource();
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
  return getAddress(document.baseURI);
}

function getAddress(url) {
  const u = new URL(url, window.location.href);
  return u.origin + u.pathname.replace(/index\.html$/, '');
}

export function isResourcePage() {
  return getAddress(window.location.href) !== getWorkspaceURL();
}

const resourceParams = new Map();

async function loadWorkspacePage() {
  const response = await fetch(getWorkspaceURL());
  const page = new DOMParser().parseFromString(await response.text(), 'text/html');
  [...page.body.attributes].forEach(({ name, value }) => document.body.setAttribute(name, value));
  document.body.append(...document.adoptNode(page.body).childNodes);
}

async function readResource() {
  const u = new URL(window.location.href);
  if (u.pathname.endsWith('/')) return;
  const { getResourceParams } = await lazyImport(() => import(/* webpackChunkName: "resource" */ './resource.js'));
  resourceParams.set(u.origin + u.pathname, await getResourceParams(u.href));
}

function getAddressParams(url) {
  let u;
  try { u = new URL(url, window.location.href); } catch { return; }
  if (getAddress(u.href) === getWorkspaceURL()) return isResourcePage() ? undefined : new URLSearchParams(u.hash.slice(1));
  if (!isResourcePage() || u.origin !== window.location.origin) return;
  if (u.pathname.endsWith('/')) return new URLSearchParams({ storages: '', open: u.origin + u.pathname });
  return resourceParams.get(u.origin + u.pathname);
}

export function getResourceURL(url) {
  if (!isResourcePage() || !url.endsWith('/')) return;
  try { return new URL(url).origin === window.location.origin ? url : undefined; } catch { return; }
}

export function goTo(url) {
  if (new URL(url, window.location.href).origin !== window.location.origin) {
    window.location.assign(url);
    return false;
  }
  history.pushState({}, '', url);
  return true;
}

// A view's address, e.g., #search=notes or #storages&open=<folder>; the dashboard has no fragment
export function getViewURL(view, params) {
  const rest = new URLSearchParams(params);
  const own = rest.get(view);
  rest.delete(view);
  const query = rest.toString();
  const hash = `${view}${own !== null ? `=${encodeURIComponent(own)}` : ''}${query ? `&${query}` : ''}`;
  return getWorkspaceURL() + (view === 'dashboard' && hash === view ? '' : `#${hash}`);
}

export function getViewParams(url = window.location.href) {
  return getAddressParams(url) || new URLSearchParams();
}

function getParamsView(params) {
  const view = [...params.keys()][0];
  if (!view) return 'dashboard';
  if (view in Views) return view;
  if (params.get('open')?.endsWith('/')) return 'storages';
}

// The view a URL is for, from its fragment, or undefined when it is not one of the workspace's views, e.g., a link elsewhere or to a part of this page
function getView(url) {
  const params = getAddressParams(url);
  return params && getParamsView(params);
}

function getLinkView(a) {
  return getAddress(a.href) === getWorkspaceURL() ? getParamsView(new URLSearchParams(a.hash.slice(1))) : undefined;
}

let currentView;

export function setTitle() {
  const name = Config.User.Name;
  // Views without a link in the sidebar, e.g., search, are named by their heading
  const labelled = document.querySelector('#workspace-nav > ul > li > a[aria-current="page"]') || document.querySelector(`#${currentView}-view > h1`);
  const key = `${labelled?.dataset.i18n}.textContent`;
  const currentLabel = labelled && (i18n.t(key) !== key ? i18n.t(key) : labelled.textContent.trim());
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

  document.querySelectorAll('#workspace-nav > ul > li > a[href]').forEach(a => {
    if (getLinkView(a) === view) {
      a.setAttribute('aria-current', 'page');
    }
    else {
      a.removeAttribute('aria-current');
    }
  });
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
