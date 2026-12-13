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
import rdf from 'rdf-ext';
import { getContactInformation, getDocument, getODRLPolicies, getPersistencePolicy, getStorageSelfDescription } from '../doc.js';
import { getGraphTypes, getLinkRelation, getResourceGraph } from '../graph.js';
import { i18n } from '../i18n.js';
import { getButtonHTML } from './buttons.js';
import { Icon } from './icons.js';
import { forceTrailingSlash, getBaseURL } from '../uri.js';
import { escapeRDFLiteral, generateAttributeId, getDefaultDocumentBasename } from '../util.js';
import { createHTML, fragmentFromString, selectArticleNode } from '../utils/html.js';
import { domSanitize, sanitizeIRI, sanitizeInsertAdjacentHTML } from '../utils/sanitization.js';
import { buttonSubscribeNotificationChannel, getCommunicationOptions } from './notificationChannels.js';
import { detectAccountRoots, getRoots, storageLabel } from '../storageRoots.js';
import { handleSuggestionKeys } from '../contacts.js';

const ns = Config.ns;

export function setupResourceBrowser(parent, id, action, options){
  id = id || 'browser-location';
  id = domSanitize(id);
  action = action || 'write';
  action = domSanitize(action);
  options = options || {};
  const containersOnlyAttr = options.containersOnly ? ' data-containers-only=""' : '';

  const documentOptions = {
    ...Config.DOMProcessing,
    //sanitize: in this context, seems low risk.
    normalize: true
  };

  var isAuthed = !!Config['Session']?.isActive;
  var createContainerButton = ` <button data-i18n="browser.create-container.button" id="${id}-create-container-button" ${isAuthed ? '' : 'disabled="disabled"'} title="${i18n.t('browser.create-container.button.title')}">${i18n.t('browser.create-container.button.textContent')}</button>`;
  var createContainerDiv = `<div id="${id}-create-container"></div>`;

  var defaultDirUrl = '';
  var defaultFilename = '';
  if (action === 'write') {
    try {
      var src = Config.DocumentURL;
      if (src && /^https?:\/\//.test(src)) {
        var u = new URL(src);
        var segments = u.pathname.split('/');
        var last = segments.pop();
        defaultFilename = last || '';
        u.pathname = segments.join('/') + '/';
        u.search = '';
        u.hash = '';
        defaultDirUrl = u.toString();
      }
    } catch {}
    if (!defaultFilename) {
      defaultFilename = getDefaultDocumentBasename(selectArticleNode(document));
    } else if (document.querySelector('[data-markdown-mode]')) {
      defaultFilename = defaultFilename.replace(/\.x?html?$/i, '.md');
    }

    // New resources (e.g. replies) must not default to the source document's name
    if (options.defaultFilename) {
      defaultFilename = options.defaultFilename;
    }
  }

  var gf = Config.User?.GitForge;
  var srcIsForge = false;
  try { srcIsForge = !!(defaultDirUrl && Config.Storage?.for?.(defaultDirUrl)?.name === 'gitforge'); } catch {}
  if (gf?.host && gf?.login && !srcIsForge) {
    defaultDirUrl = `https://${gf.host}/${gf.login}/`;
  }

  var filenameField = action === 'write'
    ? ` <label data-i18n="browser.filename.label" for="${id}-filename">${i18n.t('browser.filename.label.textContent')}</label> <input dir="ltr" id="${id}-filename" name="${id}-filename" placeholder="document" type="text" value="${defaultFilename}" />`
    : '';

  var urlLabel = (action === 'write' && Config.User?.GitForge) ? 'URL or repo URL' : 'URL';
  var hasStorages = action === 'write' && (getRoots().length || Config.User?.Accounts?.length);
  var storageSuggestions = hasStorages ? `<ul class="suggestions" id="${id}-storages" role="listbox"></ul>` : '';
  sanitizeInsertAdjacentHTML(parent, 'beforeend', `<div class="resource-browser${hasStorages ? ' autocomplete' : ''}" id="${id}"${containersOnlyAttr}><label for="${id}-input">${urlLabel}</label> <input${hasStorages ? ` aria-controls="${id}-storages" aria-expanded="false" autocomplete="off" role="combobox"` : ''} dir="ltr" id="${id}-input" name="${id}-input" placeholder="https://example.org/path/to/" required="" type="url" value="${defaultDirUrl}" /><button data-i18n="browser.browse-location.button" id="${id}-update" ${defaultDirUrl ? '' : 'disabled="disabled"'} title="${i18n.t('browser.browse-location.button.textContent')}">${i18n.t('browser.browse-location.button.textContent')}</button>${createContainerButton}${storageSuggestions}${filenameField}</div>${createContainerDiv}<div id="${id}-listing"></div>`);

  // var inputBox = document.getElementById(id);
  var createContainer = document.getElementById(id + '-create-container');
  var createButton = document.getElementById(id + '-create-container-button');
  var storageBox = document.getElementById(id + '-listing');
  var input = document.getElementById(id + '-input');
  var filenameInput = document.getElementById(id + '-filename');
  var browseButton = document.getElementById(id + '-update');
  var storageSuggestions = document.getElementById(id + '-storages');

  if (storageSuggestions) {
    var hideStorages = () => {
      storageSuggestions.replaceChildren();
      input.setAttribute('aria-expanded', 'false');
    };
    var showStorages = (filter = '') => {
      var roots = getRoots().filter(root => root.includes(filter));
      storageSuggestions.setHTMLUnsafe(domSanitize(roots.map(root => `<li data-url="${root}" role="option">${storageLabel(root)}</li>`).join('')));
      input.setAttribute('aria-expanded', roots.length ? 'true' : 'false');
    };
    var storageOf = (url) => getRoots().filter(root => url.startsWith(root)).sort((a, b) => b.length - a.length)[0] || '';

    input.addEventListener('click', () => showStorages());
    input.addEventListener('blur', hideStorages);
    input.addEventListener('input', (e) => {
      if (e.isTrusted) showStorages(input.value.trim());
    });
    storageSuggestions.addEventListener('mousedown', (e) => e.preventDefault());
    storageSuggestions.addEventListener('click', (e) => {
      var url = e.target.closest('li')?.dataset.url;
      if (!url) return;
      var changed = storageOf(input.value) !== url;
      input.value = url;
      input.dispatchEvent(new Event('input'));
      hideStorages();
      if (changed) {
        document.getElementById(id + '-storage-description-details')?.remove();
        triggerBrowse(url, id, action);
      }
    });
    detectAccountRoots();
  }

  var isValidBase = (v) => v.length > 10 && /^https?:\/\//.test(v);
  var withTrailingSlash = (v) => v.slice(-1) === '/' ? v : v + '/';

  input.addEventListener('input', () => {
    var msgs = document.getElementById(id).querySelectorAll('.response-message');
    for(var i = 0; i < msgs.length; i++){
      msgs[i].parentNode.removeChild(msgs[i]);
    }

    var actionNode = document.getElementById(id + '-' + action);
    if (isValidBase(input.value)) {
      browseButton.removeAttribute('disabled');
      if(actionNode){
        actionNode.textContent = action === 'read'
          ? input.value
          : withTrailingSlash(input.value) + (filenameInput ? filenameInput.value : generateAttributeId());
      }
    }
    else {
      browseButton.disabled = 'disabled';
      if(actionNode) {
        actionNode.textContent = input.value;
      }
    }
  }, false);

  input.addEventListener('keydown', (e) => {
    if (storageSuggestions?.children.length) {
      handleSuggestionKeys(e, storageSuggestions);
      if (e.key === 'Escape') input.setAttribute('aria-expanded', 'false');
      return;
    }
    if (storageSuggestions && e.key === 'ArrowDown') {
      e.preventDefault();
      showStorages();
      return;
    }
    if (e.key === 'Enter' && isValidBase(input.value)) {
      triggerBrowse(input.value, id, action);
    }
  }, false);

  if (filenameInput) {
    filenameInput.addEventListener('input', () => {
      var actionNode = document.getElementById(id + '-' + action);
      if (actionNode && isValidBase(input.value)) {
        actionNode.textContent = withTrailingSlash(input.value) + filenameInput.value;
      }
    });
  }

  browseButton.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();

    triggerBrowse(input.value, id, action);
  }, false);

  if (action === 'write' && isValidBase(input.value)) {
    queueMicrotask(() => {
      var actionNode = document.getElementById(id + '-' + action);
      if (actionNode) {
        actionNode.textContent = withTrailingSlash(input.value) + (filenameInput ? filenameInput.value : '');
      }
    });
  }

  var browserul = document.getElementById(id + '-ul');
  if(!browserul){
    browserul = document.createElement('ul');
    browserul.id = id + '-ul';

    storageBox.appendChild(browserul);
  }

  var baseUrl;

  // TODO: Show and use storage, outbox, annotationService as opposed to first available.

  if(Config.User.Storage?.length) {
    baseUrl = forceTrailingSlash(Config.User.Storage[0]);
  }
  else if(Config.User.Outbox?.length) {
    baseUrl = forceTrailingSlash(Config.User.Outbox[0]);
  }
  else if(Config.Resource[Config.DocumentURL]?.annotationService?.length) {
    baseUrl = forceTrailingSlash(Config.Resource[Config.DocumentURL].annotationService[0]);
  }
  else if (Config.User?.GitForge?.host && Config.User?.GitForge?.login) {
    baseUrl = `https://${Config.User.GitForge.host}/${Config.User.GitForge.login}/`;
  }


  if(baseUrl){
    initBrowse(baseUrl, input, browseButton, createButton, id, action);
  }
  else {
    getLinkRelation(ns.oa.annotationService.value, null, getDocument(null, documentOptions))
      .then((storageUrl) => {
        initBrowse(storageUrl[0], input, browseButton, createButton, id, action);
      })
      .catch(() => {
        baseUrl = getBaseURL(Config.DocumentURL);
        initBrowse(baseUrl, input, browseButton, createButton, id, action);

        // if (Config['Session']?.isActive) {
        //   //Browsing removes whatever was for create container and restarts browse on new location
        //   browseButton.addEventListener('click', () => {
        //     createContainer.replaceChildren();
        //     triggerBrowse(input.value, id, action);
        //   }, false);

        //   //Clicking on create container button shows the input
        //   createButton.addEventListener('click', (e) => {
        //     showCreateContainer(input.value, id, action, e);
        //   }, false);
        // }
      })
  }
}

export function attachBrowseStoragePopup(id, action, options = {}) {
  var selectKey = options.buttonKey || 'dialog.browse-storage.select-folder.button';
  var listingEl = document.getElementById(id + '-listing');
  var listingHome = listingEl?.parentNode;
  if (listingEl) {
    listingEl.classList.add('save-as-listing-detached');
    listingEl.style.display = 'none';
  }

  var createBtnEl = document.getElementById(id + '-create-container-button');
  var createBtnHome = createBtnEl?.parentNode;
  if (createBtnEl) {
    createBtnEl.classList.add('save-as-listing-detached');
    createBtnEl.style.display = 'none';
  }

  var createDivEl = document.getElementById(id + '-create-container');
  var createDivHome = createDivEl?.parentNode;
  if (createDivEl) {
    createDivEl.classList.add('save-as-listing-detached');
    createDivEl.style.display = 'none';
  }

  var browseBtn = document.getElementById(id + '-update');
  browseBtn?.addEventListener('click', () => {
    if (document.getElementById('browse-storage')) return;
    var urlInputEl = document.getElementById(id + '-input');
    var priorURL = urlInputEl?.value || '';

    var modalClose = getButtonHTML({ key: 'dialog.browse-storage.close.button', button: 'close', buttonClass: 'close', iconSize: 'fa-2x' });

    document.body.appendChild(fragmentFromString(`
      <aside aria-labelledby="browse-storage-label" class="do on" dir="${Config.User.UI.LanguageDir}" id="browse-storage" lang="${Config.User.UI.Language}" xml:lang="${Config.User.UI.Language}">
        <h2 data-i18n="dialog.browse-storage.h2" id="browse-storage-label">${i18n.t('dialog.browse-storage.h2.textContent')}</h2>
        ${modalClose}
        <div class="browse-storage-body"></div>
        <div class="browse-storage-selected">
          <label data-i18n="dialog.browse-storage.selected-path.label" for="browse-storage-selected-path">${i18n.t('dialog.browse-storage.selected-path.label.textContent')}</label>
          <input id="browse-storage-selected-path" readonly="readonly" type="text" value="${priorURL}" />
        </div>
        <div class="dialog-form-footer">
          <button class="cancel" type="button" data-i18n="dialog.browse-storage.cancel.button">${i18n.t('dialog.browse-storage.cancel.button.textContent')}</button>
          <button class="create select-folder" type="button" data-i18n="${selectKey}">${i18n.t(`${selectKey}.textContent`)}</button>
        </div>
      </aside>
    `));

    var browseModal = document.getElementById('browse-storage');
    var modalBody = browseModal.querySelector('.browse-storage-body');
    var selectedPathInput = browseModal.querySelector('#browse-storage-selected-path');
    var browserNav = createBrowserNav(id, action);
    modalBody.before(browserNav.nav);
    var navActions = browserNav.actions;

    var syncSelectedPath = () => {
      selectedPathInput.value = urlInputEl?.value || '';
    };
    urlInputEl?.addEventListener('input', syncSelectedPath);

    if (listingEl) {
      listingEl.classList.remove('save-as-listing-detached');
      listingEl.style.display = '';
      modalBody.appendChild(listingEl);
    }
    if (createDivEl) {
      createDivEl.classList.remove('save-as-listing-detached');
      createDivEl.style.display = '';
      modalBody.appendChild(createDivEl);
    }
    if (createBtnEl) {
      createBtnEl.classList.remove('save-as-listing-detached');
      createBtnEl.style.display = '';
      navActions.appendChild(createBtnEl);
    }

    var detachAndRestore = () => {
      urlInputEl?.removeEventListener('input', syncSelectedPath);
      browserNav.destroy();
      if (listingHome && listingEl) {
        listingEl.classList.add('save-as-listing-detached');
        listingEl.style.display = 'none';
        listingHome.appendChild(listingEl);
      }
      if (createDivHome && createDivEl) {
        createDivEl.classList.add('save-as-listing-detached');
        createDivEl.style.display = 'none';
        createDivHome.appendChild(createDivEl);
      }
      if (createBtnHome && createBtnEl) {
        createBtnEl.classList.add('save-as-listing-detached');
        createBtnEl.style.display = 'none';
        createBtnHome.appendChild(createBtnEl);
      }
      browseModal.parentNode?.removeChild(browseModal);
    };

    browseModal.addEventListener('click', (ev) => {
      if (ev.target.closest('button.close') || ev.target.closest('button.cancel')) {
        ev.preventDefault();
        ev.stopPropagation();
        if (urlInputEl) {
          urlInputEl.value = priorURL;
          urlInputEl.dispatchEvent(new Event('input', { bubbles: true }));
        }
        detachAndRestore();
        return;
      }
      if (ev.target.closest('button.select-folder')) {
        ev.preventDefault();
        ev.stopPropagation();
        detachAndRestore();
        options.onSelect?.();
      }
    });
  });
}

// A back button and breadcrumbs that follow a resource browser's URL input, for the browse storage dialog
export function createBrowserNav(id, action) {
  const urlInputEl = document.getElementById(id + '-input');
  const iconHome = `<span class="browse-nav-icon">${Icon['.fas.fa-house']}</span>`;
  const iconBack = `<span class="browse-nav-icon">${Icon['.fas.fa-arrow-left']}</span>`;
  const nav = fragmentFromString(`<div class="browse-storage-nav">
      <button class="browse-nav-back" type="button" title="${i18n.t('dialog.browse-storage.back.button.title')}" aria-label="${i18n.t('dialog.browse-storage.back.button.title')}">${iconBack}</button>
      <span class="browse-storage-breadcrumb"></span>
      <span class="browse-storage-nav-actions"></span>
    </div>`).firstElementChild;
  const breadcrumbEl = nav.querySelector('.browse-storage-breadcrumb');
  const backBtn = nav.querySelector('.browse-nav-back');

  const browseTo = url => {
    if (urlInputEl) {
      urlInputEl.value = url;
      urlInputEl.dispatchEvent(new Event('input', { bubbles: true }));
    }
    triggerBrowse(url, id, action);
  };

  const updateBreadcrumb = () => {
    const cur = urlInputEl?.value || '';
    const rootLabel = i18n.t('dialog.browse-storage.breadcrumb-root.textContent');
    const crumbs = [];
    try {
      const u = new URL(cur);
      crumbs.push({ label: rootLabel, url: u.origin + '/' });
      let accum = '';
      u.pathname.split('/').filter(Boolean).forEach(part => {
        accum += '/' + part;
        crumbs.push({ label: decodeURIComponent(part), url: u.origin + accum + '/' });
      });
    }
    catch {
      crumbs.push({ label: rootLabel, url: '' });
    }
    backBtn.disabled = crumbs.length <= 1;
    breadcrumbEl.replaceChildren();
    crumbs.forEach((crumb, idx) => {
      if (idx > 0) {
        const sep = document.createElement('span');
        sep.className = 'browse-storage-breadcrumb-sep';
        sep.textContent = '/';
        breadcrumbEl.appendChild(sep);
      }
      let node;
      if (idx === crumbs.length - 1) {
        node = document.createElement('span');
        node.className = 'browse-storage-breadcrumb-current';
      }
      else {
        node = document.createElement('a');
        node.href = '#';
        node.dataset.url = crumb.url;
      }
      if (idx === 0) {
        node.classList.add('browse-storage-breadcrumb-home');
        node.innerHTML = iconHome;
        const labelSpan = document.createElement('span');
        labelSpan.textContent = crumb.label;
        node.appendChild(labelSpan);
      }
      else {
        node.textContent = crumb.label;
      }
      breadcrumbEl.appendChild(node);
    });
  };
  updateBreadcrumb();

  breadcrumbEl.addEventListener('click', ev => {
    const link = ev.target.closest('a[data-url]');
    if (!link) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (link.dataset.url) browseTo(link.dataset.url);
  });

  backBtn.addEventListener('click', ev => {
    ev.preventDefault();
    ev.stopPropagation();
    try {
      const u = new URL(urlInputEl?.value || '');
      const parts = u.pathname.split('/').filter(Boolean);
      if (!parts.length) return;
      parts.pop();
      u.pathname = parts.length ? '/' + parts.join('/') + '/' : '/';
      browseTo(u.toString());
    }
    catch {
      // Not a URL yet
    }
  });

  urlInputEl?.addEventListener('input', updateBreadcrumb);

  return {
    nav,
    actions: nav.querySelector('.browse-storage-nav-actions'),
    destroy: () => urlInputEl?.removeEventListener('input', updateBreadcrumb)
  };
}

function triggerBrowse(url, id, action){
  var inputBox = document.getElementById(id);
  if (url.length > 10 && url.match(/^https?:\/\//g) && url.slice(-1) == "/"){
    const gitforge = Config.Storage?.backend?.('gitforge');
    if (gitforge?.canList?.(url)) {
      generateGitForgeBrowserList(url, id, action).catch(e => {
        showErrorResponseMessage(inputBox, { status: e.status, statusText: e.message });
      });
      return;
    }
    var headers;
    headers = {'Accept': 'text/turtle, application/ld+json'};
    setBrowserListLoading(id, true);
    getResourceGraph(url, headers, { noProxy: true }).then(({ graph: g }) => {
      if (!g) {
        setBrowserListLoading(id, false);
        return;
      }
      generateBrowserList(g, url, id, action).then(l => {
        showStorageDescription(g, id, url);
        return l;
      },
      function(reason){
        setBrowserListLoading(id, false);
        console.log('???? ' + reason); // Probably no reason for it to get to here
      });
    },
    function({ response } = {}){
      setBrowserListLoading(id, false);
      var node = document.getElementById(id + '-ul');

      showErrorResponseMessage(node, response);
    });
  }
  else{
    sanitizeInsertAdjacentHTML(inputBox, 'beforeend', `<div class="response-message"><p class="error" data-i18n="browser.error.invalid-location.p">${i18n.t('browser.error.invalid-location.p.textContent')}</p></div>`);
  }
}

function showCreateContainer(baseURL, id, action, e) {
  //FIXME: Do these checks for now until showCreateContainer is refactored
  if (!e) {
    return;
  }
  id = id || generateAttributeId();

  var div = document.getElementById(id + '-create-container');
  if (div) {
    div.replaceChildren();
  }

  sanitizeInsertAdjacentHTML(div, 'beforeend', `<label data-18n="browser.create-container-name.label" for="${id}-create-container-name">${i18n.t('browser.create-container-name.label.textContent')}</label> <input data-i18n="browser.create-container-name.input" dir="auto" id="${id}-create-container-name" name="${id}-create-container-name" type="text" placeholder="${i18n.t('browser.create-container-name.input.placeholder')}" /> <button class="insert" data-i18n="browser.create-container-name.button" disabled="disabled" title="${i18n.t('browser.create-container-name.button.title')}" type="button">${i18n.t('browser.create-container-name.button.textContent')}</button>`);

  var label = div.querySelector('label');
  var input = div.querySelector('input');

  var createButton = document.querySelector('#' + id + '-create-container button.insert');

  input.addEventListener('keyup', (e) => {
    var containerLabel = domSanitize(input.value.trim());

    if (containerLabel.length) {
      createButton.removeAttribute('disabled');
    }
    else {
      createButton.disabled = 'disabled';
    }
  });

  createButton.addEventListener('click', () => {
    var node = document.getElementById(id + '-create-container');
    createContainer(baseURL, input.value)
      .then(containerURL => triggerBrowse(containerURL, id, action))
      .catch(reason => showErrorResponseMessage(node, reason.response, 'createContainer'));
  });
}

export function createContainer(baseURL, name) {
  //FIXME: Escaping containerLabel and containerURL (request-target) can be better.
  var containerLabel = domSanitize(name.trim());
  var patch = { 'insert': '<> <' + ns.dcterms.title.value +  '> """' + escapeRDFLiteral(containerLabel) + '""" .' };

  containerLabel = containerLabel.endsWith('/') ? containerLabel.slice(0, -1) : containerLabel;

  var containerURL = forceTrailingSlash(baseURL) + encodeURIComponent(containerLabel) + '/';

  var options = { 'headers': { 'If-None-Match': '*' } };

  return Config.Storage.patchWithConneg(containerURL, patch, options)
    .catch(() => {
      var main = `      <article about=""><dl id="document-title"><dt>Title</dt><dd property="dcterms:title">${containerLabel}</dd></dl></article>`;

      var o = {
        'omitLang': true,
        'prefixes': {
          'dcterms': 'http://purl.org/dc/terms/'
        }
      }

      var data = createHTML(containerLabel, main, o);

      options.headers['Content-Type'] = 'text/html';

      return Config.Storage.putWithConneg(containerURL, data, options);
    })
    .then(() => containerURL);
}

export function errorKeyFor(statusCode, context) {
  switch(statusCode) {
    case 401:
      return Config.User.IRI ? 'invalid-credentials' : 'unauthenticated';
    case 403:
      return 'request-forbidden';
    case 404:
      return 'not-found';
    case 405:
      return 'request-not-supported';
    case 409:
      return 'conflict';
    case 412:
      return context === 'createContainer' ? 'precondition-failed-create-container-name' : 'precondition-failed';
    default:
      return 'default';
  }
}

function showErrorResponseMessage(node, response, context) {
  if (!node) return;
  response = response || {};
  var statusCode = ('status' in response) ? response.status : 0;
  statusCode = (typeof statusCode === 'string') ? parseInt(response.slice(-3)) : statusCode;
  // console.log(statusCode);
  // console.log(response);

  var msgs = node.querySelectorAll('.response-message');
  for(var i = 0; i < msgs.length; i++){
    msgs[i].parentNode.removeChild(msgs[i]);
  }

  var statusText = response.statusText || '';
  //TODO: use Sanitizer API?
  statusText = statusText
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  var msg = '';

  const errorKey = errorKeyFor(statusCode, context);

  msg = i18n.t(`browser.error.${errorKey}.p.textContent`);

  sanitizeInsertAdjacentHTML(node, 'beforeend', `<div class="response-message"><p class="error" data-i18n="browser.error.${errorKey}.p">${msg}</p></div>`);
}


//TODO: Refactor, especially buttons.
function initBrowse(baseUrl, input, browseButton, createButton, id, action){
  input.value = baseUrl;
  if (baseUrl && /^https?:\/\//.test(baseUrl) && baseUrl.length > 10) {
    browseButton?.removeAttribute('disabled');
  }

  const gitforge = Config.Storage?.backend?.('gitforge');
  if (gitforge?.canList?.(baseUrl)) {
    // The input was set above; the caller or the user may have changed it while the listing loads
    generateGitForgeBrowserList(baseUrl, id, action, { keepInput: true })
      .catch((e) => {
        const node = document.getElementById(id);
        if (node) {
          showErrorResponseMessage(node, { status: e.status, statusText: e.message });
        }
      })
      .then(() => {
        let sampNode = document.getElementById(id + '-' + action);
        if (sampNode) {
          sampNode.textContent = (action == 'write') ? input.value + (document.getElementById(id + '-filename')?.value || generateAttributeId()) : input.value;
        }
      });
  } else {
    var headers = {'Accept': 'text/turtle, application/ld+json'};
    setBrowserListLoading(id, true);
    getResourceGraph(baseUrl, headers, { noProxy: true })
      .then(({ graph: g }) => {
        if (!g) {
          setBrowserListLoading(id, false);
          return;
        }
        return generateBrowserList(g, baseUrl, id, action, { keepInput: true })
          .then(() => showStorageDescription(g, id, baseUrl));
      })
      .catch(() => setBrowserListLoading(id, false))
      .then(() => {
        let sampNode = document.getElementById(id + '-' + action);
        if (sampNode) {
          sampNode.textContent = (action == 'write') ? input.value + (document.getElementById(id + '-filename')?.value || generateAttributeId()) : input.value;
        }
      });
  }



  if (createButton) {
    createButton.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();

      showCreateContainer(input.value, id, action, e);
    }, false);
  }
}

var browserListLoadingTimers = {};

function setBrowserListLoading(id, isLoading) {
  var list = document.getElementById(id + '-ul');
  if (!list || !list.parentNode) return;
  clearTimeout(browserListLoadingTimers[id]);
  delete browserListLoadingTimers[id];
  list.parentNode.querySelectorAll('.container-loading').forEach(n => n.remove());
  if (isLoading) {
    sanitizeInsertAdjacentHTML(list, 'afterend', `<p class="container-loading">${Icon['.fas.fa-circle-notch.fa-spin.fa-fw']} <em data-i18n="browser.loading">${i18n.t('browser.loading.textContent')}</em></p>`);
    browserListLoadingTimers[id] = setTimeout(() => {
      delete browserListLoadingTimers[id];
      var em = document.getElementById(id + '-ul')?.parentNode?.querySelector('.container-loading em');
      if (em) {
        em.setAttribute('data-i18n', 'browser.loading-slow');
        em.textContent = i18n.t('browser.loading-slow.textContent');
      }
    }, 10000);
  }
}

async function generateGitForgeBrowserList(url, id, action, options = {}) {
  const gitforge = Config.Storage?.backend?.('gitforge');
  if (!gitforge) return;

  if (!options.keepInput) {
    const inputEl = document.getElementById(id + '-input');
    inputEl.value = url;
    inputEl.dispatchEvent(new Event('input', { bubbles: true }));
  }

  const containerNode = document.getElementById(id);
  containerNode.querySelectorAll('.response-message').forEach(n => n.parentNode.removeChild(n));
  const createContainer = document.getElementById(id + '-create-container');
  if (createContainer) createContainer.replaceChildren();

  const list = document.getElementById(id + '-ul');

  let items;
  setBrowserListLoading(id, true);
  try {
    items = await gitforge.list(url);
  } catch (e) {
    setBrowserListLoading(id, false);
    sanitizeInsertAdjacentHTML(containerNode, 'beforeend', `<div class="response-message"><p class="error">${e.message}</p></div>`);
    return;
  }

  list.replaceChildren();
  list.parentNode.querySelectorAll('.container-empty, .container-loading').forEach(n => n.remove());

  try {
    const u = new URL(url);
    const parts = u.pathname.replace(/^\//, '').replace(/\/$/, '').split('/').filter(Boolean);
    if (parts.length > 1) {
      let prev;
      if (parts.length === 2) {
        prev = `${u.origin}/${parts[0]}/`;
      } else {
        const popped = parts.slice(0, -1);
        if ((popped.length === 4 && popped[2] === 'src' && popped[3] === 'branch') ||
            (popped.length === 3 && popped[2] === 'tree')) {
          prev = `${u.origin}/${popped[0]}/${popped[1]}/`;
        } else {
          prev = `${u.origin}/${popped.join('/')}/`;
        }
      }
      const upId = `gf-up-${generateAttributeId()}`;
      sanitizeInsertAdjacentHTML(list, 'beforeend', `<li class="container"><input type="radio" name="containers" value="${prev}" id="${upId}" /><label for="${upId}" id="browser-up">..</label></li>`);
    }
  } catch {}

  const containersOnly = containerNode.hasAttribute('data-containers-only');
  const dirs = items.filter(i => i.type === 'dir').sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  const files = containersOnly ? [] : items.filter(i => i.type === 'file').sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));

  const renderItem = (it) => {
    const inputId = `gf-${generateAttributeId()}`;
    return `<li class="${it.type === 'dir' ? 'container' : ''}"><input type="radio" name="resources" value="${it.url}" id="${inputId}"/><label for="${inputId}">${it.name}</label></li>`;
  };
  const html = [...dirs.map(renderItem), ...files.map(renderItem)].join('\n');
  sanitizeInsertAdjacentHTML(list, 'beforeend', html);

  if (dirs.length === 0 && files.length === 0) {
    sanitizeInsertAdjacentHTML(list, 'afterend', '<p class="container-empty"><em>(empty)</em></p>');
  }

  const actionNode = document.getElementById(id + '-' + action);
  const labels = list.querySelectorAll('label');
  labels.forEach(label => {
    const li = label.parentNode;
    const input = li.querySelector('input');
    const nextUrl = input.value;
    label.addEventListener('click', () => {
      if (li.classList.contains('container')) {
        generateGitForgeBrowserList(nextUrl, id, action).catch(() => {});
      } else {
        inputEl.value = nextUrl;
        if (actionNode) actionNode.textContent = nextUrl;
      }
    }, false);
  });
}

function generateBrowserList(g, url, id, action, options = {}) {
  //TODO: This should be part of refactoring.
  var inputType = (id == 'location-generate-feed') ? 'checkbox' : 'radio';

  if (!options.keepInput) {
    var inputEl = document.getElementById(id + '-input');
    inputEl.value = url;
    inputEl.dispatchEvent(new Event('input', { bubbles: true }));
  }

  return new Promise((resolve, reject) => {
    var msgs = document.getElementById(id).querySelectorAll('.response-message');

    for(var i = 0; i < msgs.length; i++){
      msgs[i].parentNode.removeChild(msgs[i]);
    }

    //TODO: Perhaps this should be handled outside of generateBrowserList?
    var createContainer = document.getElementById(id + '-create-container');
    if (createContainer) {
      createContainer.replaceChildren();
    }

    var list = document.getElementById(id + '-ul');
    list.replaceChildren();
    list.parentNode.querySelectorAll('.container-empty, .container-loading').forEach(n => n.remove());

    var urlPath = url.split("/");
    if (urlPath.length > 4){ // This means it's not the base URL
      urlPath.splice(-2,2);
      var prevUrl = forceTrailingSlash(urlPath.join("/"));
      var upBtn = '<li class="container"><input type="radio" name="containers" value="' + prevUrl + '" id="' + prevUrl + '" /><label for="' + prevUrl + '" id="browser-up">..</label></li>';
      sanitizeInsertAdjacentHTML(list, 'afterbegin', upBtn);
    }

    var containersOnly = document.getElementById(id)?.hasAttribute('data-containers-only');
    var current = g.node(rdf.namedNode(url));
    var contains = current.out(ns.ldp.contains).values.map(v => domSanitize(v));
    var containersLi = Array();
    var resourcesLi = Array();
    contains.forEach(c => {
      var cg = g.node(rdf.namedNode(c));
      var resourceTypes = getGraphTypes(cg);

      var path = c.split("/");
      if (resourceTypes.includes(ns.ldp.Container.value) || resourceTypes.includes(ns.ldp.BasicContainer.value)){
        var slug = path[path.length-2];
        containersLi.push('<li class="container"><input type="radio" name="resources" value="' + c + '" id="' + slug + '"/><label for="' + slug + '">' + decodeURIComponent(slug) + '</label></li>');
      }
      else if (!containersOnly) {
        slug = path[path.length-1];
        resourcesLi.push('<li><input type="' + inputType + '" name="resources" value="' + c + '" id="' + slug + '"/><label for="' + slug + '">' + decodeURIComponent(slug) + '</label></li>');
      }

    });
    containersLi.sort(function (a, b) {
      return a.toLowerCase().localeCompare(b.toLowerCase());
    });
    resourcesLi.sort(function (a, b) {
      return a.toLowerCase().localeCompare(b.toLowerCase());
    });
    var liHTML = containersLi.join('\n') + resourcesLi.join('\n');
    sanitizeInsertAdjacentHTML(list, 'beforeend', liHTML);

    var buttons = list.querySelectorAll('label');
    if(!containersLi.length && !resourcesLi.length){
      sanitizeInsertAdjacentHTML(list, 'afterend', '<p class="container-empty"><em>(empty)</em></p>');
    }

    for(let i = 0; i < buttons.length; i++) {
      var buttonParent = buttons[i].parentNode;
      var buttonInput = buttonParent.querySelector('input');

      //TODO: Find a better way than checking specific ids.
      if (!(id == 'location-generate-feed' && !buttonParent.classList.contains('container'))) {
        var nextUrl = buttonInput.value;
        nextLevelButton(buttons[i], nextUrl, id, action);
      }
    }

    return resolve(list);
  });
}

function nextLevelButton(button, url, id, action) {
  url = sanitizeIRI(url);
  id = domSanitize(id);
  action = domSanitize(action);

  //Action is for features that need to show a samp URL, e.g., save as URL (before submitting). The open feature doesn't have samp.
  var actionNode = document.getElementById(id + '-' + action);

  //TODO: Some refactoring needed because it is radio only. For now this function is not called for inputType=checkbox
  var inputType = (id == 'location-generate-feed') ? 'checkbox' : 'radio';

  button.addEventListener('click', () => {
    if(button.parentNode.classList.contains('container')){
      var headers;
      headers = {'Accept': 'text/turtle, application/ld+json'};
      setBrowserListLoading(id, true);
      getResourceGraph(url, headers, { noProxy: true }).then(({ graph: g }) => {
          if (!g) {
            setBrowserListLoading(id, false);
            return;
          }
          if (actionNode) {
            actionNode.textContent = (action == 'write') ? url + (document.getElementById(id + '-filename')?.value || generateAttributeId()) : url;
          }
          return generateBrowserList(g, url, id, action);
        },
        function({ response } = {}){
          setBrowserListLoading(id, false);
          var node = document.getElementById(id);

          showErrorResponseMessage(node, response);
        }
      );
    }
    else {
      var leafInput = document.getElementById(id + '-input');
      leafInput.value = url;
      leafInput.dispatchEvent(new Event('input', { bubbles: true }));
      var alreadyChecked = button.parentNode.querySelector('input[type="radio"]').checked;
      var radios = button.parentNode.parentNode.querySelectorAll('input[checked="true"]');

      if (actionNode) {
        actionNode.textContent =  url;
      }

      for(var i = 0; i < radios.length; i++){
        radios[i].removeAttribute('checked');
      }
      if(alreadyChecked){
        button.parentNode.querySelector('input[type="radio"]').removeAttribute('checked');
      }
      else{
        button.parentNode.querySelector('input[type="radio"]').setAttribute('checked', 'true');
      }
    }
  }, false);
}

function showStorageDescription(s, id, storageUrl, checkAgain) {
  var samp = document.getElementById(id + '-samp');
  var sD = document.getElementById(id + '-storage-description');

  if (samp && !sD) {
    var sDPromise = getLinkRelation(ns.solid.storageDescription.value, storageUrl);

    return sDPromise
      .then(sDURLs => {
        // TODO: resourceIRI for getLinkRelation should be the
        // closest IRI (not necessarily the document).

        if (sDURLs.length) {
          ///TODO: Handle multiple storage descriptions?
          var sDURL = sDURLs[0];
          Config.Storages = Config.Storages || {};
          Config.Storages[s.term.value] = {
            "storageDescription": sDURL
          };
        }
        if (sD) {
          sD.replaceChildren();
        }
        const details = document.getElementById(`${id}-storage-description-details`);
        if (details) {
          details.remove();
        }
        sanitizeInsertAdjacentHTML(samp, 'afterend', `<details id="${id}-storage-description-details"><summary data-i18n="dialog.storage-details.summary">${i18n.t('dialog.storage-details.summary.textContent')}</summary></details>`);

        sD = document.getElementById(id + '-storage-description-details');

        sD.addEventListener('click', (e) => {
          if (!sD.open) {
            var storageDescriptionNode = document.getElementById(id + '-storage-description');

            if (!storageDescriptionNode) {
              var storageLocation = `<dl id="storage-location"><dt data-i18n="dialog.storage-location.dt">${i18n.t('dialog.storage-location.dt.textContent')}</dt><dd><a href="${storageUrl}" rel="noopener" target="_blank">${storageUrl}</a></dd></dl>`;

              getResourceGraph(sDURL).then(({ graph: g }) => {
                if (g) {
                  var primaryTopic = g.out(ns.foaf.primaryTopic).values;
                  g = (primaryTopic.length) ? g.node(rdf.namedNode(primaryTopic[0])) : g.node(rdf.namedNode(storageUrl));

                  var selfDescription = getStorageSelfDescription(g);
                  var contactInformation = getContactInformation(g);
                  var persistencePolicy = getPersistencePolicy(g);
                  var odrlPolicies = getODRLPolicies(g);
                  var communicationOptions = getCommunicationOptions(g);

                  sanitizeInsertAdjacentHTML(sD, 'beforeend', '<div id="' + id + '-storage-description">' + storageLocation + selfDescription + contactInformation + persistencePolicy + odrlPolicies + communicationOptions + '</div>');

                  var subscriptionsId = id + '-storage-description-details';
                  var topicResource = s.term.value;

                  var nodes = document.querySelectorAll('[id="' + id + '-storage-description"] [id^="notification-subscriptions-"]');
                  buttonSubscribeNotificationChannel(nodes, topicResource);
                }
                else {
                  // TODO: var status = (g.status) ? g.status
                  sanitizeInsertAdjacentHTML(sD, 'beforeend', '<div id="' + id + '-storage-description">Unavailable</div>');
                }
              });
            }
          }
        });

        // console.log(Config.Resource);
      })
      .catch(error => {
        // console.log('Error fetching solid:storageDescription endpoint:', error)
        // throw error
      });
  }
}
