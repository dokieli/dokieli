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

import rdf from 'rdf-ext';
import { createActivityObjectHTML, createActivityJSONLD, showCitations, getReferenceLabel, createNoteDataHTML, handleDeleteNote, getItemVisibility, getPreferredTargetIRI, updateAnnotationResponses } from './doc.js';
import { applyMarksFromTextQuote, applyMarkFromSelector } from '@dokieli/web-annotation';
import { Icon } from './ui/icons.js'
import { getButtonHTML } from './ui/buttons.js'
import { getPathURL, isHttpOrHttpsProtocol, stripFragmentFromString, currentLocation, getFragmentFromString, forceTrailingSlash } from './uri.js';
import { serializeDataToPreferredContentType, getGraphLabel, getGraphLanguage, getGraphLicense, getGraphRights, getGraphTypes, getGraphDate, getGraphImage, getResourceGraph, getResourceOnlyRDF, getAgentTypeIndex, getUserContacts, getAgentName, getSubjectInfo, getItemsList, parseAnnotationFromGraph, jsonldNodesFromData, getAuxiliaryResources, jsonldDocumentLoader } from './graph.js';
import { activityTypeToken, createNotification, discoverInbox, getAcceptPost, getInboxContents, postNotification, serializeNotificationToHTML } from '@dokieli/notifications';
import { storageFetch } from './storage/backend.js';
import Config from './config.js';
import { domSanitize, sanitizeInsertAdjacentHTML, htmlEncode } from './utils/sanitization.js';
import { formatHTMLString } from './utils/normalization.js';
import { generateAttributeId, uniqueArray, findPreviousDateTime, notifyIndexChanged, turtleString } from './util.js';
import { fragmentFromString, getDocumentContentNode, selectArticleNode } from "./utils/html.js";
import { getTextContentExcludingSups } from './editor/utils/annotation.js';
import { i18n } from './i18n.js';
import { showUserIdentityInput } from './auth.js';
import { updateDeviceStorageProfile } from './storage.js';
import { setPublicRead, setContainerACL, ensureSettingsDocument, setMessageResourceACL } from './wac.js';
import { isJWE } from './crypto.js';
import { createProof, verifyProof } from './data-integrity.js';
import { isUnlocked, decryptWithSession, getDataIntegritySigningKey, getAgentAssertionKey } from './keystore.js';
import { lazyImport } from './utils/lazy.js';
import { parseWacAllow } from '@dokieli/web-access-control';
import { queryNanopubAnnotations } from './nanopub-query.js';
import { initializePanelResize } from './ui/resizer.js';

var deleteListenerAttached = false;
let pendingEncryptedAnnotations = [];
let encryptionNeededHandler = null;

export function registerEncryptionUnlockHandler(fn) {
  encryptionNeededHandler = fn;
  if (pendingEncryptedAnnotations.length > 0 && !document.getElementById('encryption-unlock')) {
    fn();
  }
}

export function clearPendingEncryptedQueues() {
  pendingEncryptedAnnotations.length = 0;
}

export async function processPendingEncryptedNotes() {
  const pending = pendingEncryptedAnnotations.splice(0);
  for (const { noteIRI, g, options } of pending) {
    try {
      await showAnnotation(noteIRI, g, options);
    } catch(e) {
      console.error('processPendingEncryptedNotes: failed for', noteIRI, e);
    }
  }
}

const ns = Config?.ns;

export function initializeActivities(options = {}) {
  // var contextNode = selectArticleNode(document);
  // <p class="count"><data about="" datatype="xsd:nonNegativeInteger" property="sioc:num_replies" value="' + interactionsCount + '">' + interactionsCount + '</data> interactions</p>
  //<progress min="0" max="100" value="0"></progress>
  //<div class="actions"><a href="/docs#resource-activities" rel="noopener" target="_blank">${Icon[".fas.fa-circle-info"]}</a></div>

  var buttonToggle = getButtonHTML({ key: 'panel.activities.toggle.button', button: 'toggle', buttonClass: 'toggle' })

  //TEMP buttonRel/Resource
  var aside = `
  <aside aria-labelledby="document-activities-label" class="do" contenteditable="false" dir="${Config.User.UI.LanguageDir}" id="document-activities" lang="${Config.User.UI.Language}" rel="schema:hasPart" resource="#document-activities" xml:lang="${Config.User.UI.Language}">
    <div aria-hidden="true" class="resizer" title="${i18n.t('panel.activities.resizer.title')}"></div>
    <h2 data-i18n="panel.activities.h2" id="document-activities-label" property="schema:name">${i18n.t('panel.activities.h2.textContent')} ${Config.Button.Info.Activities}</h2>
    ${buttonToggle}
    <div>
      <div class="info"></div>
      <ul class="activities"></ul>
    </div>
  </aside>`;
  sanitizeInsertAdjacentHTML(document.body, 'beforeend', aside);
  aside = document.getElementById('document-activities');

  initializeActivitiesResize(aside);

  if (options.includeButtonMore) {
    initializeButtonMore(aside);
  }

  return aside;
}

const ActivitiesWidthProperty = '--dokieli-activities-width';

const SidePanelSelector = '#document-activities, #document-ohyeah';

export function openSidePanel(aside, widthProperty = ActivitiesWidthProperty) {
  document.documentElement.style.removeProperty(widthProperty);

  document.querySelectorAll(SidePanelSelector).forEach(panel => {
    panel.classList.toggle('do-side-panel-behind', panel !== aside);
  });

  aside.classList.add('on');
}

export function fitSidePanelToTabs(aside) {
  const nav = aside.querySelector('.tabs nav ul');
  if (!nav) return;

  const items = [...nav.children];
  const needed = items.reduce((width, li) => {
    const style = getComputedStyle(li);
    return width + li.getBoundingClientRect().width + parseFloat(style.marginLeft) + parseFloat(style.marginRight);
  }, 0);
  const available = nav.clientWidth - parseFloat(getComputedStyle(nav).paddingLeft) - parseFloat(getComputedStyle(nav).paddingRight);

  if (needed > available) {
    const width = Math.ceil(aside.getBoundingClientRect().width + needed - available) + 2;
    document.documentElement.style.setProperty('--dokieli-side-panel-width', `${width}px`);
  }
}

export function initializeActivitiesResize(aside, options = {}) {
  initializePanelResize(aside, {
    widthProperty: options.widthProperty || ActivitiesWidthProperty,
    resizingClass: options.resizingClass || 'activities-resizing',
  });
}

export function initializeButtonMore(node) {
  var info = node.querySelector('div.info');
  var progressOld = info.querySelector('.progress');
  var progressNew = fragmentFromString(`<div class="progress" data-i18n="panel.activities.progress.more">${Config.Button.Activities.More} ${i18n.t('panel.activities.progress.more.textContent')}</div>`);

  if (progressOld) {
    info.replaceChild(progressNew, progressOld)
  }
  else {
    info.appendChild(progressNew);
  }

  node = document.getElementById('document-activities');

  var buttonMore = node.querySelector('div.info button.more');
  // TODO: Notifications redesign: split interactions into categories (social graph, nanopub network, etc.) and display them in tabs
  buttonMore.addEventListener('click', () => {
    queryNanopubAnnotations();

    if (!Config.User.IRI) {
      showUserIdentityInput();
    }
    else {
      showContactsActivities(null, { refresh: true });
    }
  });
}

export async function addNoteToActivities(noteData) {
  if (document.getElementById(noteData.id)) return;

  if (Config.User.IRI && !deleteListenerAttached) {
    deleteListenerAttached = true;
    document.addEventListener('click', (e) => {
      var button = e.target.closest('button.delete');
      if (button) handleDeleteNote(button);
    });
  }

  var noteDataIRI = noteData.iri;

// console.log(noteData)
  var note = createNoteDataHTML(noteData);

  var datetime = noteData.datetime ? noteData.datetime : '1900-01-01T00:00:00.000Z';

  // Mark items so the UI can distinguish visibility: authoritative when discovery passed it (public/private TypeIndex), else derived from the item's container; undefined (no class) when unknown.
  // Nanopubs are always public
  var visibility = noteData.visibility || (noteData.nanopub ? 'public' : getItemVisibility(noteDataIRI));
  var liClasses = [visibility && visibility + '-item', noteData.nanopub && 'nanopub-item'].filter(Boolean);
  var liClass = liClasses.length ? ' class="' + liClasses.join(' ') + '"' : '';
  var responses = (noteData.type === 'comment' && noteDataIRI) ? getAnnotationResponsesHTML() : '';
  var li = domSanitize('<li' + liClass + ' data-datetime="' + datetime + '"><blockquote cite="' + noteDataIRI + '">'+ note + '</blockquote>' + responses + '</li>');
// console.log(li);
  var aside = document.getElementById('document-activities');

  if(!aside) {
    aside = initializeActivities({includeButtonMore: true});
  }

  var notifications = document.querySelector('#document-activities > div > ul');
  var timesNodes = aside.querySelectorAll('div > ul > li[data-datetime]');
  var previousElement = null;

  //Maintain reverse chronological order
  if (timesNodes.length) {
    var times = Array.from(timesNodes).map(element => element.getAttribute("data-datetime"));
    var sortedTimes = times.sort().reverse();
    var previousDateTime = findPreviousDateTime(sortedTimes, noteData.datetime);
    previousElement = Array.from(timesNodes).find((element) => previousDateTime && previousDateTime === element.getAttribute("data-datetime") ? element : null);
  }

  if (previousElement) {
    sanitizeInsertAdjacentHTML(previousElement, 'beforebegin', li);
  }
  else {
    sanitizeInsertAdjacentHTML(notifications, 'beforeend', li);
  }

  if (responses) {
    var pending = pendingAnnotationResponses.get(noteDataIRI) || [];
    pendingAnnotationResponses.delete(noteDataIRI);
    pending.forEach(addAnnotationResponse);
  }
}

const pendingAnnotationResponses = new Map();

const ANNOTATION_RESPONSE_ACTIONS = ['approve', 'disapprove', 'comment'];

if (typeof document !== 'undefined') {
  document.addEventListener('click', (e) => {
    var button = e.target.closest?.('#document-activities button.annotation-response');
    if (!button) return;
    var toolbar = Config.Editor?.socialToolbarView;
    var cite = button.closest('ul.annotation-response-actions').parentNode.querySelector(':scope > blockquote[cite]')?.getAttribute('cite');
    if (!toolbar || !cite) return;
    toolbar.toggleAnnotationResponseForm(button.dataset.action, cite, button);
  });
}

if (typeof document !== 'undefined') {
  document.addEventListener('click', (e) => {
    // Clicking a card shows its mark, except on controls or after selecting text
    var li = e.target.closest?.('#document-activities > div > ul > li');
    if (!li || e.target.closest('a, button, input, select, textarea, label, summary, form, [contenteditable]')) return;
    if (!window.getSelection().isCollapsed) return;
    var cite = li.querySelector(':scope > blockquote[cite]')?.getAttribute('cite');
    var mark = cite && getAnnotationMark(cite);
    if (!mark) return;
    mark.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
}

function getAnnotationResponsesHTML() {
  var buttons = ANNOTATION_RESPONSE_ACTIONS.map(action =>
    `<li>${getButtonHTML({ key: `annotation-responses.${action}.button`, button: action, buttonClass: 'annotation-response', buttonType: 'button' }).replace('<button', `<button aria-expanded="false" data-action="${action}"`)}<span class="annotation-response-count"></span></li>`).join('');

  return `<ul class="annotation-response-actions">${buttons}</ul><ul class="annotation-responses" hidden=""></ul>`;
}

function getAnnotationMark(noteIRI) {
  var containerNode = selectArticleNode(document);
  var reference = Array.from(containerNode?.querySelectorAll('sup.ref-annotation a[resource]') || []).find(a => a.getAttribute('resource') === noteIRI && !a.closest('#document-activities'));
  var mark = reference?.closest('[rel="dcterms:hasPart"]')?.querySelector(':scope > mark[id]');
  if (!mark) return;
  var first = document.getElementById(mark.id.replace(/-\d+$/, ''));
  return first?.matches('mark') ? first : mark;
}

export async function getAnnotationAuthorInbox(annotationIRI) {
  var article = getAnnotationListItem(annotationIRI)?.querySelector(':scope > blockquote > article');
  var creator = article?.querySelector(':scope > dl span[rel="dcterms:creator"] > span[about]')?.getAttribute('about');
  if (!creator || !/^https?:/.test(creator) || creator === Config.User.IRI) return;

  var declared = article.querySelector(':scope > dl a[rel="ldp:inbox"]')?.getAttribute('href');
  if (declared) return declared;

  var contact = Config.User.Contacts?.[creator];
  if (contact?.Inbox?.length) return contact.Inbox[0];

  try {
    return (await getSubjectInfo(creator)).Inbox?.[0];
  }
  catch (e) {
    return;
  }
}

function getAnnotationListItem(iri) {
  var blockquote = Array.from(document.querySelectorAll('#document-activities > div > ul > li > blockquote[cite]')).find(node => node.getAttribute('cite') === iri);
  return blockquote?.parentNode.querySelector(':scope > ul.annotation-responses') ? blockquote.parentNode : null;
}

function getAnnotationResponseItemHTML(responseData) {
  var hasContent = (responseData.body || []).some(b => b.value && b.purpose !== 'tagging' && b.purpose !== ns.oa.tagging.value && b.value.trim()) || responseData.bodyValue?.trim();
  var datetime = responseData.datetime || '1900-01-01T00:00:00.000Z';
  var attributes = ' data-datetime="' + datetime + '" data-response="' + responseData.type + '"';

  if (hasContent) {
    var motivationLabels = (responseData.type === 'comment') ? {} : { 'oa:assessing': { label: i18n.t(`annotation-responses.${responseData.type}.heading.textContent`) } };
    return '<li' + attributes + '><blockquote cite="' + responseData.iri + '">' + createNoteDataHTML(responseData, { motivationLabels }) + '</blockquote></li>';
  }

  var creator = responseData.creator || {};
  var name = htmlEncode(creator.name || creator.iri || i18n.t('annotation-responses.anonymous.textContent'));
  var creatorHTML = creator.iri ? '<a href="' + creator.iri + '">' + name + '</a>' : name;
  var timeHTML = responseData.datetime ? ' <a href="' + responseData.iri + '"><time datetime="' + responseData.datetime + '">' + responseData.datetime.slice(0, 19).replace('T', ' ') + '</time></a>' : '';

  return '<li id="' + responseData.id + '"' + attributes + '><p>' + i18n.t(`annotation-responses.${responseData.type}.p.innerHTML`, { name: creatorHTML, interpolation: { escapeValue: false } }) + timeHTML + '</p></li>';
}

export function addAnnotationResponse(responseData) {
  if (document.getElementById(responseData.id)) return;

  var parentIRI = responseData.target.iri;
  var parentLi = getAnnotationListItem(parentIRI);

  if (!parentLi) {
    var pending = pendingAnnotationResponses.get(parentIRI) || [];
    if (!pending.some(r => r.id === responseData.id)) pending.push(responseData);
    pendingAnnotationResponses.set(parentIRI, pending);
    return;
  }

  var list = parentLi.querySelector(':scope > ul.annotation-responses');
  var item = domSanitize(getAnnotationResponseItemHTML(responseData));
  var datetime = responseData.datetime || '1900-01-01T00:00:00.000Z';
  var next = Array.from(list.children).find(li => li.dataset.datetime > datetime);

  if (next) {
    sanitizeInsertAdjacentHTML(next, 'beforebegin', item);
  }
  else {
    sanitizeInsertAdjacentHTML(list, 'beforeend', item);
  }

  updateAnnotationResponses(parentLi);
}


export function sendNotifications(tos, note, iri, shareResource) {
  return new Promise((resolve, reject) => {
    var notificationData = {
      'type': ['as:Announce'],
      'object': iri,
      'summary': note,
      'license': 'https://creativecommons.org/licenses/by/4.0/'
    };

    var rootIRI = Config.Resource[iri] || Config.Resource[getPathURL(iri)];

    if (rootIRI) {
      if (Config.Resource[iri].rdftype.length) {
        notificationData['objectTypes'] = Config.Resource[iri].rdftype;
      }
      if (Config.Resource[iri].license) {
        notificationData['objectLicense'] = Config.Resource[iri].license;
      }
    }
    else {
      var g = Config.Resource[iri].graph.node(rdf.namedNode(iri));
      var types = getGraphTypes(g);
      if (types.length) {
        notificationData['objectTypes'] = types;
      }
      var license = getGraphLicense(g);
      if (license) {
        notificationData['objectLicense'] = license;
      }
    }

    tos.forEach(to => {
      to = domSanitize(to);

      if (!isHttpOrHttpsProtocol(to)) return;

      notificationData['to'] = to;

      var toInput = shareResource.querySelector('[value="' + to + '"]') ||
        shareResource.querySelector('#share-resource-to');

      sanitizeInsertAdjacentHTML(toInput.parentNode, 'beforeend',
        '<span class="progress" data-to="' + to +
        '">' + Icon[".fas.fa-circle-notch.fa-spin.fa-fw"] + '</span>');

      inboxResponse(to, toInput)
        .then(inboxURL => {
          notificationData['inbox'] = inboxURL;

          notifyInbox(notificationData)
            .then(result => {
              if (result.location) {
                var location = domSanitize(result.location);

                toInput
                  .parentNode
                  .querySelector('.progress[data-to="' + to + '"]')
                  .setHTMLUnsafe(domSanitize('<a href="' + location + '" rel="noopener" target="_blank">' + Icon[".fas.fa-check-circle.fa-fw"] + '</a>'));
              }
            })
            .catch(error => {
              // console.log('Error in notifyInbox:', error)
              toInput
                .parentNode
                .querySelector('.progress[data-to="' + to + '"]')
                .setHTMLUnsafe(domSanitize(Icon[".fas.fa-times-circle.fa-fw"] + ' Unable to notify. Try later.'));
            });
        });
    });
  });
}

export function inboxResponse(to, toInput) {
  return discoverInbox(to, { fetch: storageFetch, parser: jsonldNodesFromData })
    .then(inbox => {
      if (!inbox) {
        return Promise.reject(new Error('No inbox found for ' + to));
      }
      return inbox;
    })

    .catch(error => {
      // console.log('Error in inboxResponse:', error)

      toInput
        .parentNode
        .querySelector('.progress[data-to="' + to + '"]')
        .setHTMLUnsafe(domSanitize(Icon[".fas.fa-times-circle.fa-fw"] + ' Inbox not responding. Try later.'))
    });
}

// Accept-Post preference: HTML, then JSON-LD flavors, then other RDF serializations
function preferredContentTypeFor(acceptPost) {
  var bases = (acceptPost || []).map(t => t.split(';')[0].trim().toLowerCase());
  if (bases.includes('text/html') || bases.includes('application/xhtml+xml')) {
    return 'text/html';
  }
  if (['application/ld+json', 'application/json', 'application/activity+json', '*/*'].some(t => bases.includes(t))) {
    return 'application/ld+json';
  }
  var rdfType = ['text/turtle', 'application/n-triples', 'application/n-quads', 'text/n3'].find(t => bases.includes(t));
  return rdfType || 'application/ld+json';
}

const DATA_INTEGRITY_CONTEXT = 'https://w3id.org/security/data-integrity/v2';

// Adds a Data Integrity proof to a JSON-LD notification when an Ed25519 key is unlocked; returns it unsigned otherwise. Fail-open.
async function signNotificationJSONLD(jsonld) {
  const material = getDataIntegritySigningKey();
  if (!material) return jsonld;
  try {
    const context = (Array.isArray(jsonld['@context']) ? [...jsonld['@context']] : [jsonld['@context']]).filter(Boolean);
    if (!context.includes(DATA_INTEGRITY_CONTEXT)) context.push(DATA_INTEGRITY_CONTEXT);
    return await createProof({ ...jsonld, '@context': context }, {
      privateKey: material.privateKey,
      verificationMethod: material.verificationMethod,
      documentLoader: jsonldDocumentLoader
    });
  } catch (e) {
    console.warn('dokieli: could not sign notification; sending unsigned', e);
    return jsonld;
  }
}

// Verifies a notification's Data Integrity proof against the sender's published assertion key. For the future inbox badge.
export async function verifyNotification(jsonld) {
  const proof = Array.isArray(jsonld?.proof) ? jsonld.proof[0] : jsonld?.proof;
  if (!proof) return { verified: false, reason: 'no-proof' };
  const actor = (typeof jsonld.actor === 'object' ? jsonld.actor?.id : jsonld.actor);
  const material = actor ? await getAgentAssertionKey(actor, proof.verificationMethod) : null;
  if (!material) return { verified: false, reason: 'no-key' };
  if (material.controller && actor && material.controller !== actor) {
    return { verified: false, reason: 'controller-mismatch', signer: actor };
  }
  const result = await verifyProof(jsonld, { publicKey: material.key, documentLoader: jsonldDocumentLoader });
  return { ...result, signer: result.verified ? actor : undefined };
}

export function notifyInbox(o) {
  var slug, inboxURL;

  if ('slug' in o) {
    slug = o.slug;
  }
  if ('inbox' in o) {
    inboxURL = o.inbox;
  }

  if (!inboxURL) {
    return Promise.reject(new Error('No inbox to send notification to'));
  }

  var params = {
    type: o.type,
    object: { id: o.object, html: domSanitize(createActivityObjectHTML(o)) }
  };
  if (Config.User.IRI) { params.actor = Config.User.IRI; }
  if (o.target && o.target.length) { params.target = o.target; }
  if (o.context && o.context.length) { params.context = o.context; }
  if (o.summary && o.summary.length) { params.summary = o.summary; }
  if (o.content && o.content.length) { params.content = o.content; }
  if (o.to && typeof o.to === 'string' && /^https?:\/\//i.test(o.to) && !/\s/.test(o.to)) { params.to = o.to; }
  var notificationLicense = o.license || Config.NotificationLicense;
  if (notificationLicense) { params.license = notificationLicense; }

  var notification = createNotification(params);

  var titleLabel = 'Notification';
  if (o.type.includes('as:Announce')) { titleLabel += ': Announced'; }
  else if (o.type.includes('as:Create')) { titleLabel += ': Created'; }
  else if (o.type.includes('as:Like')) { titleLabel += ': Liked'; }
  else if (o.type.includes('as:Dislike')) { titleLabel += ': Disliked'; }
  else if (o.type.includes('as:Add')) { titleLabel += ': Added'; }

  var data = formatHTMLString(serializeNotificationToHTML(notification, {
    prefixes: Config.prefixStrings.activity,
    labels: { [activityTypeToken(String(o.type[0]))]: titleLabel }
  }));

  var options = {
    'contentType': 'text/html',
    'profile': 'https://www.w3.org/ns/activitystreams'
  };

  // Model-built JSON-LD for content-negotiated inboxes (avoids RDFa-derived langStrings); signed when a Data Integrity key is available
  const prepareJSONLD = (o.note || getDataIntegritySigningKey())
    ? Promise.resolve()
        .then(() => signNotificationJSONLD(createActivityJSONLD(o)))
        .then(jsonld => { options.activityJSONLD = jsonld; })
        .catch(e => console.warn('dokieli: notification JSON-LD preparation failed; proceeding', e))
    : Promise.resolve();

  return prepareJSONLD
    .then(() => getAcceptPost(inboxURL, { fetch: storageFetch }).catch(() => null))
    .then(acceptPost => {
      options['preferredContentType'] = preferredContentTypeFor(acceptPost);
      return serializeDataToPreferredContentType(data, options);
    })
    .then(serializedData => {
      var profile = ('profile' in options) ? '; profile="' + options.profile + '"' : '';
      var contentType = options['preferredContentType'] + profile + '; charset=utf-8';

      return postNotification(inboxURL, serializedData, {
        fetch: storageFetch,
        contentType: contentType,
        headers: slug ? { 'Slug': slug } : {}
      });
    });
}
export function postActivity(url, slug, data, options) {
  return Config.Storage.getAcceptPost(url)
    .then(preferredContentType => {
      options = options || {};
      options['preferredContentType'] = preferredContentType;

      return serializeDataToPreferredContentType(data, options)
        .then(serializedData => {
          var profile = ('profile' in options) ? '; profile="' + options.profile + '"' : '';
          var contentType = options['preferredContentType'] + profile + '; charset=utf-8';

          return Config.Storage.post(url, slug, serializedData, contentType);
        });
    });
}

// One write chain per visibility so concurrent saves do not race to create the index
const annotationIndexWrites = new Map();

function typeIndexKey(kind) {
  return kind === 'public' ? ns.solid.publicTypeIndex.value : ns.solid.privateTypeIndex.value;
}

function typeRegistrationTriples(subject, forClass, predicate, object) {
  return `<${subject}> a <${ns.solid.TypeRegistration.value}> ;\n` +
    `  <${ns.solid.forClass.value}> <${forClass}> ;\n` +
    `  <${predicate}> <${object}> .\n`;
}

// Instance containers or instances of a class registered in the public or private type index
export function getTypeRegistrations(typeIndex, kind, forClass, predicate) {
  const registrations = typeIndex?.[typeIndexKey(kind)] || {};
  return Object.values(registrations)
    .filter(r => r[ns.solid.forClass.value] === forClass && r[predicate])
    .map(r => r[predicate]);
}

function getAnnotationRegistrations(typeIndex, kind, predicate) {
  return getTypeRegistrations(typeIndex, kind, ns.oa.Annotation.value, predicate);
}

export function getAnnotationRegistration(typeIndex, kind, predicate) {
  return getAnnotationRegistrations(typeIndex, kind, predicate)[0];
}

// Resolves { url, visibility } for the store to create, or undefined when dismissed
// Suggests a container under the storage root so the root itself isn't used by default
function showAnnotationStoreDialog(storageIRI, visibility) {
  const containerIRI = storageIRI ? storageIRI + i18n.t('dialog.annotation-store.suggested-container.textContent') + '/' : '';
  return showLocationDialog('annotation-store', containerIRI, 'setup', { visibility });
}

// With options.visibility, also asks whether the location is public or private and resolves { url, visibility }
export async function showLocationDialog(kind, containerIRI, mode, options = {}) {
  const id = `${kind}-dialog`;
  const prefix = `dialog.${kind}`;
  document.getElementById(id)?.remove();

  const canChoose = mode !== 'publish';
  // The storage browser belongs to the document menu, so it loads only when needed
  const { setupResourceBrowser, attachBrowseStoragePopup } = canChoose ? await lazyImport(() => import(/* webpackChunkName: "resource-browser" */ './ui/resourceBrowser.js')) : {};
  const submitKey = canChoose ? 'add' : 'publish';
  const locationId = `${id}-location`;
  const locationAction = 'read';
  const buttonClose = getButtonHTML({ key: `${prefix}.close.button`, button: 'close', buttonClass: 'close', iconSize: 'fa-2x' });
  const chooseLocationText = mode === 'setup' ? '' : `<p data-i18n="${prefix}.choose-location.p">${i18n.t(`${prefix}.choose-location.p.textContent`)}</p>`;
  const chooseLocation = canChoose ? `${chooseLocationText}<fieldset id="${locationId}-fieldset"></fieldset>` : '';
  const chooseVisibility = options.visibility
    ? `<fieldset class="${kind}-visibility"><legend data-i18n="${prefix}.visibility.legend">${i18n.t(`${prefix}.visibility.legend.textContent`)}</legend>${['public', 'private'].map(visibility => `<input${visibility === options.visibility ? ' checked=""' : ''} id="${id}-visibility-${visibility}" name="${id}-visibility" type="radio" value="${visibility}" /> <label data-i18n="${prefix}.visibility.${visibility}.label" for="${id}-visibility-${visibility}">${i18n.t(`${prefix}.visibility.${visibility}.label.textContent`)}</label>`).join(' ')}</fieldset>`
    : '';

  document.body.appendChild(fragmentFromString(`
    <aside aria-labelledby="${id}-label" class="do on" dir="${Config.User.UI.LanguageDir}" id="${id}" lang="${Config.User.UI.Language}" rel="schema:hasPart" resource="#${id}" xml:lang="${Config.User.UI.Language}">
      <h2 data-i18n="${prefix}.h2" id="${id}-label" property="schema:name">${i18n.t(`${prefix}.h2.textContent`)}</h2>
      ${buttonClose}
      <div class="info"></div>
      <div>
        <p data-i18n="${prefix}.${mode}.p">${i18n.t(`${prefix}.${mode}.p.textContent`, { url: containerIRI })}</p>
        ${chooseLocation}
        ${chooseVisibility}
      </div>
      <div class="dialog-form-footer">
        <button class="cancel" data-i18n="${prefix}.cancel.button" title="${i18n.t(`${prefix}.cancel.button.title`)}" type="button">${i18n.t(`${prefix}.cancel.button.textContent`)}</button>
        <button class="submit" data-i18n="${prefix}.${submitKey}.button" title="${i18n.t(`${prefix}.${submitKey}.button.title`)}" type="button">${i18n.t(`${prefix}.${submitKey}.button.textContent`)}</button>
      </div>
    </aside>
  `));

  const dialog = document.getElementById(id);

  if (canChoose) {
    const fieldset = dialog.querySelector(`#${locationId}-fieldset`);
    setupResourceBrowser(fieldset, locationId, locationAction, { containersOnly: true });
    sanitizeInsertAdjacentHTML(fieldset, 'beforeend', `<p data-i18n="${prefix}.chosen-location.p">${i18n.t(`${prefix}.chosen-location.p.textContent`)} <samp id="${locationId}-${locationAction}">${containerIRI}</samp></p>`);
    const input = document.getElementById(`${locationId}-input`);
    input.value = containerIRI;
    input.placeholder = 'https://example.org/path/to/annotations/';
    attachBrowseStoragePopup(locationId, locationAction);
  }

  return new Promise(resolve => {
    dialog.addEventListener('click', (e) => {
      const accepted = !!e.target.closest('button.submit');
      const dismissed = e.target.closest('button.close') || e.target.closest('button.cancel');
      if (!accepted && !dismissed) return;
      e.preventDefault();
      e.stopPropagation();
      let chosen = containerIRI;
      if (accepted && canChoose) {
        const value = document.getElementById(`${locationId}-input`)?.value.trim();
        if (value && /^https?:\/\//.test(value)) chosen = forceTrailingSlash(value);
      }
      const visibility = dialog.querySelector(`input[name="${id}-visibility"]:checked`)?.value;
      dialog.remove();
      if (!accepted) return resolve(undefined);
      resolve(options.visibility ? { url: chosen, visibility } : chosen);
    });
  });
}

// A linked document that has gone missing is created again where it was; failing that, the link is used as is
function ensureLinkedSettingsDocument(url, data, isPublic) {
  return ensureSettingsDocument(url, data, isPublic).catch(e => {
    console.log('Could not restore ' + url, e);
    return false;
  });
}

// The preferences file is linked from the profile; returns where it is and whether it was created now
export async function ensurePreferencesFile() {
  const linked = Config.User.PreferencesFile?.[0];
  const root = Config.User.Storage?.[0];
  const url = linked || (root && forceTrailingSlash(root) + 'settings/prefs.ttl');
  if (!url) return {};

  const data = `<> a <${ns.ws.ConfigurationFile.value}> .\n`;
  const created = linked ? await ensureLinkedSettingsDocument(url, data, false) : await ensureSettingsDocument(url, data, false);

  if (!linked) {
    await Config.Storage.patchWithConneg(stripFragmentFromString(Config.User.IRI), { insert: `<${Config.User.IRI}> <${ns.ws.preferencesFile.value}> <${url}> .\n` });
    Config.User.PreferencesFile = [url];
  }
  return { url, created };
}

// Storage may have no type indexes yet; the public one is linked from the profile, the private one from the preferences document
export async function ensureTypeIndex(kind) {
  const key = kind === 'public' ? 'PublicTypeIndex' : 'PrivateTypeIndex';
  const linked = Config.User[key]?.[0];
  const root = Config.User.Storage?.[0];
  if (!linked && !root) return;

  let linkFrom = Config.User.IRI;
  let link = !linked;
  if (kind === 'private') {
    const preferences = await ensurePreferencesFile();
    if (!preferences.url) return;
    linkFrom = preferences.url;
    // A recreated preferences file no longer links the private type index
    link = link || preferences.created;
  }

  const url = linked || forceTrailingSlash(root) + `settings/${kind}TypeIndex.ttl`;
  const listed = kind === 'public' ? ns.solid.ListedDocument.value : ns.solid.UnlistedDocument.value;
  const data = `<> a <${ns.solid.TypeIndex.value}>, <${listed}> .\n`;
  let recreated = false;
  if (linked) {
    recreated = await ensureLinkedSettingsDocument(url, data, kind === 'public');
  }
  else {
    await ensureSettingsDocument(url, data, kind === 'public');
  }

  if (link) {
    await Config.Storage.patchWithConneg(stripFragmentFromString(linkFrom), { insert: `<${Config.User.IRI}> <${typeIndexKey(kind)}> <${url}> .\n` });
  }

  // The registrations kept on this device went with the missing type index
  if (recreated && Config.User.TypeIndex) {
    Config.User.TypeIndex[typeIndexKey(kind)] = {};
  }

  if (!linked || recreated) {
    Config.User[key] = [url];
    updateDeviceStorageProfile(Config.User);
  }
  return { url, recreated };
}

export async function addTypeRegistration(kind, predicate, object, forClass = ns.oa.Annotation.value) {
  const typeIndexIRI = (await ensureTypeIndex(kind))?.url;
  if (!typeIndexIRI) return;
  const registrationId = generateAttributeId();
  await Config.Storage.patchWithConneg(typeIndexIRI, { insert: typeRegistrationTriples(`#${registrationId}`, forClass, predicate, object) });

  Config.User.TypeIndex = Config.User.TypeIndex || {};
  const typeIndexType = typeIndexKey(kind);
  Config.User.TypeIndex[typeIndexType] = Config.User.TypeIndex[typeIndexType] || {};
  Config.User.TypeIndex[typeIndexType][`${typeIndexIRI}#${registrationId}`] = {
    [ns.solid.forClass.value]: forClass,
    [predicate]: object
  };
  updateDeviceStorageProfile(Config.User);
}

// Creates the store before anything is saved in it; an existing container keeps its access
export async function registerAnnotationStore(visibility) {
  const storage = Config.User.Storage?.[0];
  const chosen = await showAnnotationStoreDialog(storage ? forceTrailingSlash(storage) : '', visibility);
  if (!chosen?.url) return;
  const { url, visibility: storeVisibility } = chosen;

  let created = false;
  try {
    await Config.Storage.put(url, '', 'text/turtle', null, { headers: { 'If-None-Match': '*' } });
    created = true;
  }
  catch (e) {
    // The container exists: 412 for If-None-Match, or 409 from servers (like CSS) that refuse PUT on an existing container first
    if (![409, 412].includes(e?.status)) throw e;
  }

  if (created) {
    await setContainerACL(url, Config.User.IRI, storeVisibility === 'public');
  }

  // Restores a missing type index first, so registrations kept on this device are not trusted
  await ensureTypeIndex(storeVisibility);
  if (getAnnotationRegistrations(Config.User.TypeIndex, storeVisibility, ns.solid.instanceContainer.value).includes(url)) return chosen;
  await addTypeRegistration(storeVisibility, ns.solid.instanceContainer.value, url);
  return chosen;
}

export async function linkOutbox() {
  const storage = Config.User.Storage?.[0];
  const chosen = await showLocationDialog('outbox', storage ? forceTrailingSlash(storage) : '', 'setup');
  if (!chosen) return;
  try {
    await Config.Storage.patchWithConneg(stripFragmentFromString(Config.User.IRI), { insert: `<${Config.User.IRI}> <${ns.as.outbox.value}> <${chosen}> .\n` });
  }
  catch (error) {
    // Linking failed, but the caller can still use the chosen container.
    if (error && typeof error === 'object') error.container = chosen;
    throw error;
  }
  Config.User.Outbox = [chosen];
  updateDeviceStorageProfile(Config.User);
  return chosen;
}

export async function ensureOutboxContainer() {
  const existing = Config.User.Outbox?.[0];
  if (existing) return existing;
  const root = Config.User.Storage?.[0];
  if (!root || !Config.User.IRI) return;
  const url = forceTrailingSlash(root) + 'outbox/';
  let created = false;
  try {
    await Config.Storage.put(url, '', 'text/turtle', null, { headers: { 'If-None-Match': '*' } });
    created = true;
  }
  catch (e) {
    if (![409, 412].includes(e?.status)) throw e;
  }
  if (created) await setContainerACL(url, Config.User.IRI, false);
  await Config.Storage.patchWithConneg(stripFragmentFromString(Config.User.IRI), { insert: `<${Config.User.IRI}> <${ns.as.outbox.value}> <${url}> .\n` });
  Config.User.Outbox = [url];
  updateDeviceStorageProfile(Config.User);
  return url;
}

const SECURITY_NAMESPACE = 'https://w3id.org/security#';

// Proof as a Datatype dt/dd row in the same nested-dl shape serializeNotificationToHTML gives the object: an as:object-style link to the proof, then its terms under it
function serializeProofToHTML(proof) {
  const attr = v => htmlEncode(v ?? '', { mode: 'attribute' });
  const text = v => htmlEncode(v ?? '');
  const purpose = proof.proofPurpose === 'assertionMethod' ? SECURITY_NAMESPACE + 'assertionMethod' : proof.proofPurpose;
  return `<dt>Proof</dt>` +
    `<dd><a href="${attr(proof.id)}" property="sec:proof">${text(proof.id)}</a>` +
    `<dl about="${attr(proof.id)}" typeof="sec:DataIntegrityProof">` +
    `<dt>Cryptosuite</dt><dd datatype="sec:cryptosuiteString" property="sec:cryptosuite">${text(proof.cryptosuite)}</dd>` +
    `<dt>Created</dt><dd><time content="${attr(proof.created)}" datatype="xsd:dateTime" datetime="${attr(proof.created)}" property="dcterms:created">${text(proof.created)}</time></dd>` +
    `<dt>Proof purpose</dt><dd><a href="${attr(purpose)}" property="sec:proofPurpose">assertion method</a></dd>` +
    `<dt>Verification method</dt><dd><a href="${attr(proof.verificationMethod)}" property="sec:verificationMethod">${text(proof.verificationMethod)}</a></dd>` +
    `<dt>Proof value</dt><dd datatype="sec:multibase" property="sec:proofValue">${text(proof.proofValue)}</dd>` +
    `</dl></dd>`;
}

// Renders a signed as:Create Note with the shared activity serializer, then adds the Data Integrity proof as triples that parse back to the same graph the JSON-LD signed
export function signedActivityToHTML(signed) {
  const object = signed.object || {};
  const proof = signed.proof || {};
  const notification = {
    id: signed.id,
    type: signed.type,
    actor: signed.actor,
    object: { id: object.id, type: 'as:Note', content: htmlEncode(object.content ?? '') },
    to: signed.to
  };
  if (signed.published) notification.published = signed.published;
  if (signed['dcterms:license']?.id) notification.license = signed['dcterms:license'].id;

  const html = serializeNotificationToHTML(notification, {
    prefixes: `sec: ${SECURITY_NAMESPACE}`,
    labels: { [activityTypeToken(String(signed.type))]: 'Message' }
  });
  return html.replace(/(\n\s*<\/dl>\n\s*<\/article>)/, `\n${serializeProofToHTML(proof)}$1`);
}

// Signs an as:Create Note with the Data Integrity key and delivers it. The id is the message URL, fixed before signing, and the proof is a fragment of it so it round-trips in either representation. The outbox copy is written first; an inbox that refuses the message rolls it back, and its ACL (owner full, recipient read) is set in one PATCH only once delivery succeeds.
export async function postSignedMessage({ inbox, to, text }) {
  const material = getDataIntegritySigningKey();
  if (!material) throw new Error('No Data Integrity key is unlocked for signing');
  const outbox = await ensureOutboxContainer();
  if (!outbox) throw new Error('No outbox available to store the message');
  const url = forceTrailingSlash(outbox) + generateAttributeId();
  const doc = {
    '@context': ['https://www.w3.org/ns/activitystreams', { 'dcterms': 'http://purl.org/dc/terms/', 'rdf': 'http://www.w3.org/1999/02/22-rdf-syntax-ns#', 'content': { '@id': 'https://www.w3.org/ns/activitystreams#content', '@type': 'rdf:HTML' } }, DATA_INTEGRITY_CONTEXT],
    'id': url,
    'type': 'Create',
    'actor': Config.User.IRI,
    'object': { 'id': `${url}#note`, 'type': 'Note', 'content': text },
    'to': to,
    'published': new Date().toISOString()
  };
  if (Config.NotificationLicense) doc['dcterms:license'] = { 'id': Config.NotificationLicense };
  const signed = await createProof(doc, { privateKey: material.privateKey, verificationMethod: material.verificationMethod, id: `${url}#proof`, documentLoader: jsonldDocumentLoader });

  // The proof rides whichever RDF form is served: HTML+RDFa when the inbox takes it, otherwise JSON-LD
  const acceptPost = await getAcceptPost(inbox, { fetch: storageFetch }).catch(() => null);
  const asHTML = preferredContentTypeFor(acceptPost) === 'text/html';
  const body = asHTML ? formatHTMLString(signedActivityToHTML(signed)) : JSON.stringify(signed);
  const contentType = asHTML ? 'text/html' : 'application/ld+json';

  // Our own copy first, inheriting the owner-only container ACL until delivery is confirmed
  await Config.Storage.put(url, body, contentType, null, { headers: { 'If-None-Match': '*' } });

  // A contact advertising an inbox does not guarantee we may write to it; try, and roll the copy back if refused
  let result;
  try {
    result = await postNotification(inbox, body, { fetch: storageFetch, contentType });
  }
  catch (e) {
    await Config.Storage.delete(url).catch(() => {});
    throw e;
  }

  // Delivered: owner full access and recipient read, in a single ACL write
  await setMessageResourceACL(url, Config.User.IRI, isHttpOrHttpsProtocol(to) ? to : null)
    .catch(e => console.warn('dokieli: message delivered but could not set its ACL', e));
  return result;
}

function isSafeIRI(iri) {
  return typeof iri === 'string' && /^https?:\/\/[^\s<>"{}|\\^`]+$/.test(iri);
}

// Pointers with date, author, motivation and tags for search filters; the text stays in the annotation
function annotationIndexTriples(items) {
  return items.map(({ iri, target, context, created, creator, motivation, tags, modified }) => {
    const statements = [`<${ns.oa.hasTarget.value}> <${target}>`];
    if (isSafeIRI(context)) statements.push(`<${ns.as.context.value}> <${context}>`);
    if (created && !isNaN(Date.parse(created))) statements.push(`<${ns.dcterms.created.value}> "${new Date(created).toISOString()}"^^<${ns.xsd.dateTime.value}>`);
    if (modified && !isNaN(Date.parse(modified))) statements.push(`<${ns.dcterms.modified.value}> ${turtleString(modified)}^^<${ns.xsd.dateTime.value}>`);
    if (isSafeIRI(creator)) statements.push(`<${ns.dcterms.creator.value}> <${creator}>`);
    if (isSafeIRI(motivation)) statements.push(`<${ns.oa.motivatedBy.value}> <${motivation}>`);
    (tags || []).filter(tag => tag?.trim()).forEach(tag => statements.push(`<${ns.schema.keywords.value}> ${turtleString(tag.trim())}`));
    return `<${iri}> a <${ns.oa.Annotation.value}> ;\n  ${statements.join(' ;\n  ')} .\n`;
  }).join('');
}

const publicIndexesChecked = new Set();

async function writeAnnotationIndex(kind, items, store) {
  // A type index that had gone missing comes back empty; the store the annotation was saved in is registered again
  if (Config.User[kind === 'public' ? 'PublicTypeIndex' : 'PrivateTypeIndex']?.[0]) {
    const { recreated } = await ensureTypeIndex(kind) || {};
    if (recreated && store) {
      await addTypeRegistration(kind, ns.solid.instanceContainer.value, store);
    }
  }

  const indexes = getAnnotationRegistrations(Config.User.TypeIndex, kind, ns.solid.instance.value);
  let indexIRI = (store && indexes.find(index => index.startsWith(forceTrailingSlash(store)))) || indexes[0];
  const create = !indexIRI;

  if (create) {
    // In the store the annotation was saved in when it is one of this visibility, else the first one
    const stores = getAnnotationRegistrations(Config.User.TypeIndex, kind, ns.solid.instanceContainer.value);
    const container = stores.includes(store) ? store : stores[0];
    if (!container) return;
    indexIRI = forceTrailingSlash(container) + 'index.ttl';
    // Both visibilities may share a store
    if (indexIRI === getAnnotationRegistration(Config.User.TypeIndex, kind === 'public' ? 'private' : 'public', ns.solid.instance.value)) {
      indexIRI = forceTrailingSlash(container) + `index-${kind}.ttl`;
    }
  }

  await Config.Storage.patchWithConneg(indexIRI, { insert: annotationIndexTriples(items) });
  notifyIndexChanged(indexIRI);

  // Public read is not inherited from the store when it already existed or on every server; checked once per session so older indexes get fixed too
  if (kind === 'public' && !publicIndexesChecked.has(indexIRI)) {
    publicIndexesChecked.add(indexIRI);
    await setPublicRead(indexIRI, true).catch(e => console.log('Could not make the annotation index public:', e));
  }

  if (create) {
    await addTypeRegistration(kind, ns.solid.instance.value, indexIRI);
  }
}

function queueAnnotationIndexWrite(kind, write) {
  const next = (annotationIndexWrites.get(kind) || Promise.resolve())
    .catch(() => {})
    .then(write);
  annotationIndexWrites.set(kind, next);
  return next;
}

// Lists the user's annotations wherever they are stored, in the index kept in the store of the same visibility
export function addToAnnotationIndex(kind, items, store) {
  items = items.filter(item => isSafeIRI(item.iri) && isSafeIRI(item.target));
  if (!items.length) return Promise.resolve();
  return queueAnnotationIndexWrite(kind, () => writeAnnotationIndex(kind, items, store));
}

// Deletes every statement about the resource; literal objects (created, keywords) need their datatype or language so the patch matches exactly
async function removeAnnotationIndexEntries(indexIRI, url) {
  const { graph: g } = await getResourceOnlyRDF(indexIRI);
  const quads = Array.from(g.dataset).filter(q =>
    q.subject.termType === 'NamedNode' && q.object.termType !== 'BlankNode' && stripFragmentFromString(q.subject.value) === url);
  if (!quads.length) return;
  const term = t => {
    if (t.termType !== 'Literal') return `<${t.value}>`;
    if (t.language) return `${turtleString(t.value)}@${t.language}`;
    if (t.datatype && ![ns.xsd.string.value, ns.rdf.langString.value].includes(t.datatype.value)) return `${turtleString(t.value)}^^<${t.datatype.value}>`;
    return turtleString(t.value);
  };
  const statements = quads.map(q => `<${q.subject.value}> <${q.predicate.value}> ${term(q.object)} .\n`).join('');
  await Config.Storage.patchWithConneg(indexIRI, { delete: statements });
  notifyIndexChanged(indexIRI);
}

// Stamps entries that predate this check, and refreshes those the listing shows as changed; one batched stamp per index
function reconcileIndexModified(items, listingModified, indexState) {
  const stamps = {};
  items.forEach(iri => {
    const key = stripFragmentFromString(iri);
    const state = indexState.get(key);
    const modified = listingModified[iri];
    if (!state || !modified || !state.indexIRI) return;
    if (!state.modified) {
      (stamps[state.indexIRI] ||= { kind: state.kind, inserts: [] }).inserts.push(`<${key}> <${ns.dcterms.modified.value}> ${turtleString(modified)}^^<${ns.xsd.dateTime.value}> .\n`);
      state.modified = modified;
    }
    else if (state.modified !== modified) {
      state.modified = modified;
      queueAnnotationIndexWrite(state.kind, () => refreshAnnotationIndexEntry(state.indexIRI, key, modified));
    }
  });
  Object.entries(stamps).forEach(([indexIRI, { kind, inserts }]) => queueAnnotationIndexWrite(kind, async () => {
    await Config.Storage.patchWithConneg(indexIRI, { insert: inserts.join('') });
    notifyIndexChanged(indexIRI);
  }));
}

async function refreshAnnotationIndexEntry(indexIRI, url, modified) {
  const { graph: g } = await gatedGetResourceOnlyRDF(url, { noCache: true });
  if (!g) return;
  Config.Activity[url] = Config.Activity[url] || {};
  Config.Activity[url].Graph = g;
  const items = getAnnotationIndexItems([url])
    .filter(item => stripFragmentFromString(item.iri) === url)
    .map(item => ({ ...item, modified }));
  await removeAnnotationIndexEntries(indexIRI, url);
  if (!items.length) return;
  await Config.Storage.patchWithConneg(indexIRI, { insert: annotationIndexTriples(items) });
  notifyIndexChanged(indexIRI);
}

// Removes a deleted annotation from the user's public and private indexes
export function removeFromAnnotationIndexes(url) {
  url = stripFragmentFromString(url);
  return Promise.allSettled(['public', 'private'].flatMap(kind =>
    getAnnotationRegistrations(Config.User.TypeIndex, kind, ns.solid.instance.value)
      .map(indexIRI => queueAnnotationIndexWrite(kind, () => removeAnnotationIndexEntries(indexIRI, url)))));
}

// Index entries for the annotations found in already loaded resources
function getAnnotationIndexItems(iris) {
  return iris.flatMap(iri => {
    const g = Config.Activity[iri]?.Graph;
    if (!g) return [];

    const subjects = uniqueArray(Array.from(g.dataset)
      .filter(q => q.predicate.value === ns.rdf.type.value && q.object.value === ns.oa.Annotation.value && q.subject.termType === 'NamedNode')
      .map(q => q.subject.value));

    return subjects.map(subject => {
      const s = g.node(rdf.namedNode(subject));
      const targetPtr = s.out(ns.oa.hasTarget);
      const motivation = s.out(ns.oa.motivatedBy).values[0];
      // Bodies are tags when the body or the annotation is for tagging
      const tags = [...s.out(ns.oa.hasBody)]
        .filter(body => body.out(ns.oa.hasPurpose).values[0] === ns.oa.tagging.value || motivation === ns.oa.tagging.value)
        .map(body => body.out(ns.rdf.value).values[0])
        .filter(value => value && !isJWE(value));
      const target = targetPtr.out(ns.oa.hasSource).values[0] || targetPtr.values[0];
      return {
        iri: subject,
        target,
        context: getReplyContext(target),
        created: s.out(ns.dcterms.created).values[0] || s.out(ns.as.published).values[0],
        creator: s.out(ns.dcterms.creator).values[0] || s.out(ns.as.actor).values[0],
        motivation,
        tags
      };
    });
  });
}

function getAnnotationTarget(iri) {
  const targetPtr = Config.Activity[stripFragmentFromString(iri)]?.Graph?.node(rdf.namedNode(iri)).out(ns.oa.hasTarget);
  return targetPtr?.values.length ? targetPtr.out(ns.oa.hasSource).values[0] || targetPtr.values[0] : undefined;
}

function getReplyContext(target) {
  if (!target || isAboutDocument(target)) return;
  const parentTarget = getAnnotationTarget(target);
  return parentTarget && isAboutDocument(parentTarget) ? Config.DocumentURL : undefined;
}

// Each entry is <annotation> a oa:Annotation; oa:hasTarget <target>. The graph points at the index itself, so all its statements are read from the dataset
function getAnnotationIndexEntries(g) {
  const quads = Array.from(g.dataset);
  const annotations = new Set(quads
    .filter(q => q.predicate.value === ns.rdf.type.value && q.object.value === ns.oa.Annotation.value)
    .map(q => q.subject.value));
  const contexts = new Map(quads
    .filter(q => q.predicate.value === ns.as.context.value)
    .map(q => [q.subject.value, q.object.value]));
  const modifieds = new Map(quads
    .filter(q => q.predicate.value === ns.dcterms.modified.value)
    .map(q => [q.subject.value, q.object.value]));
  return quads
    .filter(q => q.predicate.value === ns.oa.hasTarget.value && annotations.has(q.subject.value))
    .map(q => ({ iri: q.subject.value, target: q.object.value, context: contexts.get(q.subject.value), modified: modifieds.get(q.subject.value) }));
}

function getAccessVisibility(response) {
  const value = response?.headers?.get('wac-allow');
  if (!value) return;
  return parseWacAllow(value).public?.has('Read') ? 'public' : 'private';
}

function isAboutDocument(target) {
  if (!target) return false;
  const documentURL = Config.DocumentURL;
  const preferredTargetIRI = getPreferredTargetIRI(documentURL);
  try {
    const targetPathURL = getPathURL(target);
    return targetPathURL === getPathURL(documentURL) || (!!preferredTargetIRI && targetPathURL === getPathURL(preferredTargetIRI));
  }
  catch (e) {
    return false;
  }
}

async function showSelectedAnnotations(agent) {
  const storage = agent.Storage?.[0];
  if (!storage) return false;
  const { selectDocumentAnnotations } = await import('./query.js');
  let rows;
  try {
    rows = await selectDocumentAnnotations([Config.DocumentURL, getPreferredTargetIRI(Config.DocumentURL)], storage, { exclude: agent.Inbox?.[0] });
  }
  catch (e) {
    console.log('Could not load annotations:', e);
    showActivitiesUnavailable();
    return true;
  }
  if (!rows) return false;
  const options = { agent: agent.IRI, visibilityFromAccess: true };
  const seen = new Set();
  await Promise.allSettled(rows.map(row => {
    const iri = stripFragmentFromString(row.iri);
    const key = `${iri} ${row.reply ? row.target : ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    return showActivities(iri, row.reply ? { ...options, targetAnnotation: row.target } : options);
  }));
  return true;
}

function showActivitiesUnavailable() {
  const aside = document.getElementById('document-activities') || initializeActivities({ includeButtonMore: true });
  const info = aside.querySelector('div.info');
  if (info.querySelector('p.unavailable')) return;
  sanitizeInsertAdjacentHTML(info, 'beforeend', `<p class="unavailable" data-i18n="activities.unavailable">${i18n.t('activities.unavailable.textContent')}</p>`);
}

// Loads the annotations an index lists for this document, then offers the ones in the stores that the index does not list
async function showAnnotationSources(agent, sources, { refresh } = {}) {
  const own = agent.IRI === Config.User.IRI;
  if (own && await showSelectedAnnotations(agent)) return;
  const visibilities = Object.keys(sources);
  const instances = uniqueArray(visibilities.flatMap(visibility => sources[visibility].instances));
  const indexed = new Set();
  const indexState = new Map();
  const auxiliary = new Set();

  await Promise.allSettled(visibilities.flatMap(visibility => sources[visibility].instances.map(async indexIRI => {
    const options = { agent: agent.IRI, visibility };
    const { graph: g, response } = await gatedGetResourceOnlyRDF(indexIRI, { noCache: refresh });
    getAuxiliaryResources(response, indexIRI).forEach(url => auxiliary.add(url));
    if (!g) return;
    const entries = getAnnotationIndexEntries(g);
    entries.forEach(entry => {
      const key = stripFragmentFromString(entry.iri);
      indexed.add(key);
      indexState.set(key, { kind: visibility, indexIRI, modified: entry.modified });
    });
    const relevant = uniqueArray(entries.filter(entry => isAboutDocument(entry.target)).map(entry => stripFragmentFromString(entry.iri)));
    const responses = entries.filter(entry => !isAboutDocument(entry.target) && isAboutDocument(entry.context));
    await Promise.allSettled([
      ...relevant.map(iri => showActivities(iri, options)),
      ...responses.map(entry => showActivities(stripFragmentFromString(entry.iri), { ...options, targetAnnotation: entry.target }))
    ]);
  })));

  const containers = uniqueArray(visibilities.flatMap(visibility => sources[visibility].containers));
  const scanOptions = container => ({
    agent: agent.IRI,
    activityType: 'instanceContainer',
    visibilityFromAccess: true,
    indexKinds: own ? visibilities.filter(visibility => sources[visibility].containers.includes(container)) : []
  });

  if (!instances.length) {
    // Without an index the store is checked in batches, and each checked batch starts or extends the index
    return Promise.allSettled(containers.map(container => showActivitiesSources(container, scanOptions(container))));
  }

  return Promise.allSettled(containers.map(async container => {
    if (collectionScans.has(container)) return;
    const listOptions = {};
    const items = await withReadRetry(() => getItemsList(container, listOptions));

    if (own) reconcileIndexModified(items, listOptions.resourceModified || {}, indexState);

    const unindexed = items.filter(iri => !instances.includes(iri) && !auxiliary.has(iri) && !indexed.has(stripFragmentFromString(iri)));
    if (!unindexed.length || collectionScans.has(container)) return;

    const state = { items: unindexed, offset: 0, batch: Config.CollectionItemsLimit, unindexed: true, options: scanOptions(container) };
    collectionScans.set(container, state);
    offerActivities(container, state);
  }));
}

// Annotations about any document, read item by item, for pages that are not documents, e.g., the workspace
async function getAnnotationNotes(iris, options = {}) {
  const notes = [];
  const onNote = noteData => {
    notes.push(noteData);
    options.onNote?.(noteData);
  };
  const typeOf = (quads, types) => uniqueArray(quads
    .filter(q => q.predicate.value === ns.rdf.type.value && types.includes(q.object.value))
    .map(q => q.subject.value));

  await Promise.allSettled(iris.map(async iri => {
    const { graph: g, response } = await gatedGetResourceOnlyRDF(iri);
    if (!g) return;
    const visibility = getAccessVisibility(response);
    const quads = Array.from(g.dataset);
    // Only annotations whose target is in this graph; a notification may type the annotation it announces without including it
    const annotations = typeOf(quads, [ns.oa.Annotation.value])
      .filter(iri => quads.some(q => q.subject.value === iri && q.predicate.value === ns.oa.hasTarget.value));

    // A notification can announce an annotation that lives elsewhere
    if (!annotations.length && options.followObjects) {
      const activities = typeOf(quads, [ns.as.Announce.value, ns.as.Create.value, ns.as.Add.value]);
      const objects = uniqueArray(quads
        .filter(q => q.predicate.value === ns.as.object.value && activities.includes(q.subject.value) && q.object.termType === 'NamedNode')
        .map(q => stripFragmentFromString(q.object.value)));
      notes.push(...await getAnnotationNotes(objects, { onNote: options.onNote }));
      return;
    }

    await Promise.allSettled(annotations.map(noteIRI => showAnnotation(noteIRI, g, { anyTarget: true, onNote: noteData => onNote({ ...noteData, visibility }) })));
  }));

  return notes.sort((a, b) => (b.datetime || '').localeCompare(a.datetime || ''));
}

// What an annotation is about: a reply to another annotation, or a comment on a document, with the document and its title
const documentTitles = new Map();

async function getDocumentTitle(url) {
  if (!documentTitles.has(url)) {
    documentTitles.set(url, gatedGetResourceOnlyRDF(url)
      .then(({ graph: g }) => g ? getGraphLabel(g.node(rdf.namedNode(url))) : undefined)
      .catch(() => undefined));
  }
  return documentTitles.get(url);
}

async function getNoteContext(note) {
  const target = note.target || {};
  let kind = 'comment';
  let documentURL = target.source;
  let parent;

  if (!documentURL && /^https?:/.test(target.iri || '')) {
    try {
      const { graph: g } = await gatedGetResourceOnlyRDF(stripFragmentFromString(target.iri));
      const isAnnotation = g && Array.from(g.dataset).some(q => q.subject.value === target.iri && q.predicate.value === ns.rdf.type.value && q.object.value === ns.oa.Annotation.value);
      if (isAnnotation) {
        kind = 'reply';
        await showAnnotation(target.iri, g, { anyTarget: true, onNote: noteData => { parent = noteData; } });
        documentURL = parent?.target?.source || parent?.target?.iri;
      }
    }
    catch (e) {
      console.log(target.iri + ': annotation target is unreachable', e);
    }
  }

  documentURL = stripFragmentFromString(documentURL || target.iri || '');
  const title = /^https?:/.test(documentURL) ? await getDocumentTitle(documentURL) : undefined;
  return { kind, document: documentURL, title, parent };
}

const noteContexts = new WeakMap();

function contextOf(note) {
  if (!noteContexts.has(note)) noteContexts.set(note, getNoteContext(note));
  return noteContexts.get(note);
}

async function addNoteContexts(notes) {
  await Promise.allSettled(notes.map(async note => { note.context = await contextOf(note); }));
  return notes;
}

function reportNote(keep, onNote) {
  if (!onNote) return undefined;
  return (note) => {
    if (!keep(note)) return;
    contextOf(note).then((context) => {
      note.context = context;
      onNote(note);
    }).catch(() => {});
  };
}

// From the storage's SPARQL endpoint, else from its container listings
const HTMLMediaTypes = ['text/html', 'application/xhtml+xml'].map(type => `http://www.w3.org/ns/iana/media-types/${type}#Resource`);
const StatModified = 'http://www.w3.org/ns/posix/stat#mtime';

export async function getUserRecentDocuments(limit = 4, { maxContainers = 30, concurrency = 4, onProgress } = {}) {
  const root = Config.User.Storage?.[0];
  if (!root) return [];

  const { selectRecentDocuments } = await import('./query.js');
  const selected = await selectRecentDocuments(limit);
  if (selected) {
    onProgress?.(selected);
    return selected;
  }

  const skip = new Set([...(Config.User.Inbox || []), ...(Config.User.Outbox || [])].map(forceTrailingSlash));
  const queue = [{ url: forceTrailingSlash(root), modified: '' }];
  const seen = new Set();
  const documents = new Map();
  const modifiedOf = node => node.out(ns.dcterms.modified).values[0] || (node.out(rdf.namedNode(StatModified)).values[0] ? new Date(node.out(rdf.namedNode(StatModified)).values[0] * 1000).toISOString() : '');

  const readContainer = async url => {
    let g;
    try {
      ({ graph: g } = await gatedGetResourceOnlyRDF(url));
    }
    catch (e) {
      return;
    }
    if (!g) return;

    const container = g.node(rdf.namedNode(url));
    container.out(ns.ldp.contains).values.forEach(child => {
      const node = g.node(rdf.namedNode(child));
      const types = getGraphTypes(node);
      const modified = modifiedOf(node);

      if (child.endsWith('/') || types.includes(ns.ldp.Container.value) || types.includes(ns.ldp.BasicContainer.value)) {
        if (!skip.has(forceTrailingSlash(child))) queue.push({ url: forceTrailingSlash(child), modified });
      }
      else if (types.some(type => HTMLMediaTypes.includes(type))) {
        documents.set(child, { iri: child, modified });
      }
    });
  };

  // A few containers at a time, most recently modified first, so recent documents are found early
  while (queue.length && seen.size < maxContainers) {
    queue.sort((a, b) => b.modified.localeCompare(a.modified));
    const batch = [];
    while (queue.length && batch.length < concurrency && seen.size < maxContainers) {
      const { url } = queue.shift();
      if (seen.has(url)) continue;
      seen.add(url);
      batch.push(url);
    }
    await Promise.allSettled(batch.map(readContainer));
    if (documents.size) onProgress?.([...documents.values()].sort((a, b) => b.modified.localeCompare(a.modified)).slice(0, limit).map(doc => ({ ...doc })));
  }

  const recent = [...documents.values()].sort((a, b) => b.modified.localeCompare(a.modified)).slice(0, limit);

  await Promise.allSettled(recent.map(async doc => {
    try {
      const { graph: g } = await gatedGetResourceOnlyRDF(doc.iri);
      if (!g) return;
      const node = g.node(rdf.namedNode(doc.iri));
      doc.title = getGraphLabel(node);
      doc.publicationStatus = Array.from(g.dataset).find(q => q.predicate.value === ns.pso.withStatus.value)?.object.value;
    }
    catch (e) {
      console.log(doc.iri + ': document is unreachable', e);
    }
    finally {
      doc.loaded = true;
      onProgress?.(recent.map(item => ({ ...item })));
    }
  }));

  return recent;
}

// Annotations sent to the user's inbox by others, newest first
export async function getUserInboxNotes(limit = Config.CollectionItemsLimit, { onNote } = {}) {
  const inbox = Config.User.Inbox?.[0];
  if (!inbox) return [];

  const { selectInboxItems } = await import('./query.js');
  let items = await selectInboxItems(inbox, limit);
  if (!items) {
    try {
      items = await withReadRetry(() => getItemsList(inbox));
    }
    catch (e) {
      return [];
    }
  }

  const keep = note => note.creator?.iri !== Config.User.IRI;
  const notes = await getAnnotationNotes(items.slice(0, limit), { followObjects: true, onNote: reportNote(keep, onNote) });
  return addNoteContexts(notes.filter(keep));
}

// The user's own annotations and replies from the stores and indexes in their type indexes, newest first
export async function getUserAnnotationNotes(limit = Config.CollectionItemsLimit, { onNote } = {}) {
  const user = Config.User;
  if (!user.IRI) return [];

  const keep = note => !note.creator?.iri || note.creator.iri === user.IRI;
  const { selectOwnAnnotations } = await import('./query.js');
  const selected = await selectOwnAnnotations(limit);
  if (selected) {
    return addNoteContexts((await getAnnotationNotes(selected, { onNote: reportNote(keep, onNote) })).filter(keep));
  }

  if (!Object.values(user.TypeIndex || {}).some(v => v && Object.keys(v).length) && user.Graph) {
    try {
      user.TypeIndex = { ...user.TypeIndex, ...await getAgentTypeIndex(user.Graph) };
    }
    catch (e) {
      return [];
    }
  }

  const instances = [];
  const containers = [];
  Object.values(user.TypeIndex || {}).forEach(registrations => {
    Object.values(registrations || {}).forEach(registration => {
      if (registration[ns.solid.forClass.value] !== ns.oa.Annotation.value) return;
      if (registration[ns.solid.instance.value]) instances.push(registration[ns.solid.instance.value]);
      if (registration[ns.solid.instanceContainer.value]) containers.push(registration[ns.solid.instanceContainer.value]);
    });
  });

  let iris = [];

  // The index has no dates, so take the latest entries it gained
  for (const indexIRI of uniqueArray(instances)) {
    try {
      const { graph: g } = await gatedGetResourceOnlyRDF(indexIRI);
      if (g) iris.push(...getAnnotationIndexEntries(g).map(entry => stripFragmentFromString(entry.iri)));
    }
    catch (e) {
      console.log(indexIRI + ': annotation index is unreachable', e);
    }
  }

  if (!iris.length) {
    for (const container of uniqueArray(containers)) {
      try {
        iris.push(...await withReadRetry(() => getItemsList(container)));
      }
      catch (e) {
        console.log(container + ': annotation store is unreachable', e);
      }
    }
  }

  iris = uniqueArray(iris).filter(iri => !instances.includes(iri)).slice(-limit);
  const notes = await getAnnotationNotes(iris, { onNote: reportNote(keep, onNote) });
  return addNoteContexts(notes.filter(keep));
}

export function getNotifications(url) {
  url = url || Config.DocumentURL || currentLocation();

  Config.Inbox[url] = {};
  Config.Inbox[url]['Notifications'] = [];

  return getInboxContents(url, { fetch: storageFetch, parser: jsonldNodesFromData })
    .then(notifications => {
      if (notifications.length) {
        Config.Inbox[url]['Notifications'] = notifications;
        return notifications;
      }
      else {
        var reason = {"message": "There are no notifications."};
        return Promise.reject(reason);
      }
    });
}

// export function showInboxNotifications(url, data) {
//   //TODO: Consider checking multiple getLinkRelation, [ns.ldp.inbox.value, ns.as.inbox.value]
//   getLinkRelation(ns.ldp.inbox.value, url, data)
//     .then(i => {
//       i.forEach(inboxURL => {
//         if (!Config.Inbox[inboxURL]) {
//           showNotificationSources(inboxURL);
//         }
//       });
//     });
// }

// On load only the document's own inbox is shown; other sources wait for the notifications panel
let otherSourcesURL = null;

function showUserActivities() {
  if (Config.User.IRI && otherSourcesURL === Config.DocumentURL) {
    Promise.allSettled([...processAgentActivities(Config.User), showUserInboxActivities()]);
  }
}

const checkedUserInboxItems = new Set();

// Replies to the user's annotations arrive in their inbox
async function showUserInboxActivities() {
  const inbox = Config.User.Inbox?.[0];
  if (!inbox) return;

  let items;
  try {
    items = await withReadRetry(() => getItemsList(inbox));
  }
  catch (e) {
    return;
  }

  const unchecked = items.filter(iri => !checkedUserInboxItems.has(iri));
  unchecked.forEach(iri => checkedUserInboxItems.add(iri));

  const batch = unchecked.slice(0, Config.CollectionItemsLimit);
  const previous = collectionScans.get(inbox);
  const rest = unchecked.slice(batch.length).concat(previous?.items ? previous.items.slice(previous.offset) : []);

  if (rest.length) {
    const state = { items: rest, offset: 0, batch: Config.CollectionItemsLimit, options: { notification: true } };
    collectionScans.set(inbox, state);
    offerActivities(inbox, state);
  }

  await Promise.allSettled(batch.map(iri => showActivities(iri, { notification: true })));
}

export function showOtherNotificationSources() {
  var documentURL = Config.DocumentURL;
  if (documentURL.startsWith('blob:') || otherSourcesURL === documentURL) return;

  // auth-ready fires after the TypeIndex loads, on page load and later sign-ins
  if (!otherSourcesURL) {
    document.addEventListener('dokieli:auth-ready', showUserActivities);
  }
  otherSourcesURL = documentURL;

  queryNanopubAnnotations(documentURL);

  if (Config.AuthReady === true) {
    showUserActivities();
  }
}

export function showNotificationSources(url) {
  if (Config.DocumentURL.startsWith('blob:')) {
    return;
  }

  getNotifications(url).then(
    function(notifications) {
      notifications.forEach(notification => {
        showActivities(notification, { notification: true });
       });
    },
    function(reason) {
      console.log('No notifications');
      return reason;
    }
  );
}

// One scan per container per session; the offset moves as the user asks for more
const collectionScans = new Map();

function nextBatchSize(size) {
  return size < 50 ? 50 : size < 100 ? 100 : size * 2;
}

function offerActivities(url, state) {
  let label, title = '';
  if (state.unindexed) {
    label = i18n.t('activities.unindexed.button.textContent', { count: Math.min(state.batch, state.items.length - state.offset) });
  }
  else if (state.items) {
    label = i18n.t('activities.collection-limit.more.button.textContent', { count: Math.min(state.batch, state.items.length - state.offset) });
    title = ` title="${fragmentFromString(i18n.t('activities.collection-limit.textContent', { url, total: state.items.length, checked: state.offset })).textContent}"`;
  }
  else {
    label = i18n.t('activities.collection-pending.button.textContent', { count: state.batch });
  }

  const aside = document.getElementById('document-activities') || initializeActivities({ includeButtonMore: true });
  const info = aside.querySelector('div.info');
  if (!info.querySelector('section.load-more-activities')) {
    sanitizeInsertAdjacentHTML(info, 'beforeend', `<section aria-labelledby="load-more-activities-label" class="load-more-activities"><h3 id="load-more-activities-label">${i18n.t('activities.collection-pending.textContent')}</h3><ul></ul></section>`);
  }
  const list = info.querySelector('section.load-more-activities ul');
  list.querySelector(`button.load-more-activities[data-url="${CSS.escape(url)}"]`)?.parentNode.remove();
  const indexOption = state.unindexed && state.options.indexKinds?.length
    ? `<label><input${state.options.indexing === false ? '' : ' checked=""'} class="index-activities" type="checkbox" /> <span data-i18n="activities.unindexed.index.label">${i18n.t('activities.unindexed.index.label.textContent')}</span></label>`
    : '';
  sanitizeInsertAdjacentHTML(list, 'beforeend', `<li><button class="load-more-activities" data-url="${url}"${title} type="button">${Icon['.fas.fa-inbox']}<span><span>${label}</span><span>${url.replace(/^https?:\/\//, '')}</span></span></button>${indexOption}</li>`);
}

document.addEventListener('click', (e) => {
  const button = e.target.closest?.('button.load-more-activities');
  if (!button) return;
  const url = button.dataset.url;
  const state = collectionScans.get(url);
  if (!state || (state.items && state.offset >= state.items.length)) return;
  const group = button.closest('section.load-more-activities');
  const indexing = button.parentNode.querySelector('input.index-activities');
  if (indexing) state.options.indexing = indexing.checked;
  button.parentNode.remove();
  if (!group.querySelector('li')) group.remove();
  showActivitiesSources(url, { ...state.options, more: true });
});

async function showActivitiesSourcesUncached(url, options = {}) {
  // Containers are only scanned on request; inbox notifications still arrive on their own
  if (!options.more) {
    if (collectionScans.has(url)) return;
    const state = { items: null, offset: 0, batch: Config.CollectionItemsLimit, options };
    collectionScans.set(url, state);
    offerActivities(url, state);
    return;
  }

  const state = collectionScans.get(url);

  try {
    // Retry the container listing; rate limiting can return it empty under load
    state.items = state.items || await withReadRetry(() => getItemsList(url));
  }
  catch (error) {
    console.log(url + ' has no activities.');
    return;
  }

  // Until servers can be queried (e.g. SPARQL) the cap keeps requests under rate limits and the UI responsive
  const queue = state.items.slice(state.offset, state.offset + state.batch);
  state.offset += queue.length;
  state.batch = nextBatchSize(state.batch);

  // Cap concurrency to avoid tripping the storage server's rate limiter
  const concurrency = Math.min(Config.CollectionItemsConcurrency, queue.length);
  let cursor = 0;

  const worker = async () => {
    while (cursor < queue.length) {
      const iri = queue[cursor++];
      try { await showActivities(iri, options); } catch (e) {}
    }
  };

  await Promise.all(Array.from({ length: concurrency }, worker));

  queue.forEach(iri => getAnnotationIndexItems([iri]).filter(item => item.context).forEach(item => {
    const visibility = options.visibilityFromAccess ? Config.Activity[iri].Visibility : options.visibility;
    showAnnotation(item.iri, Config.Activity[iri].Graph, { targetAnnotation: item.target, visibility })
      .catch(e => console.log(item.iri + ': reply could not be shown', e));
  }));

  if (state.options.indexKinds?.length && state.options.indexing !== false) {
    state.options.indexKinds.forEach(kind => {
      const items = getAnnotationIndexItems(queue.filter(iri => Config.Activity[iri]?.Visibility === kind));
      if (!items.length) return;
      addToAnnotationIndex(kind, items, url)
        .catch(e => console.log('Could not index annotations:', e));
    });
  }

  if (state.offset < state.items.length) offerActivities(url, state);
}

// export function getActivities(url, options) {
//   url = url || currentLocation();
//   url = stripFragmentFromString(url);

//   switch (options['activityType']) {
//     default:
//     case 'instanceContainer':
//       // console.log(getItemsList(url))
//       return getItemsList(url);
//     case 'instance':
//       return showActivities(url);
//   }
// }

// Bounded gate for activity/notification reads; slots release before recursive calls
let activityReadsActive = 0;
const activityReadsQueue = [];

function activityReadsDrain() {
  while (activityReadsActive < Config.CollectionItemsConcurrency && activityReadsQueue.length) {
    activityReadsActive++;
    activityReadsQueue.shift()();
  }
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Retry with backoff on any rejection; 429s often surface as opaque network failures
async function withReadRetry(fn, attempts = 3) {
  var delay = 600;
  for (var i = 0; ; i++) {
    try {
      return await fn();
    } catch (error) {
      var status = error?.response?.status ?? error?.status;
      if (i >= attempts - 1 || (status >= 400 && status < 500 && status !== 408 && status !== 429)) { throw error; }
      var retryAfter = Number(error?.response?.headers?.get?.('Retry-After'));
      var wait = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : delay;
      await sleep(wait);
      delay *= 2;
    }
  }
}

function gatedGetResourceOnlyRDF(url, options) {
  return new Promise(resolve => {
    activityReadsQueue.push(resolve);
    activityReadsDrain();
  }).then(() =>
    withReadRetry(() => getResourceOnlyRDF(url, options)).finally(() => {
      activityReadsActive--;
      activityReadsDrain();
    })
  );
}

// Per-URL in-flight dedup; entries clear on settle so a later scan still refreshes
const showActivitiesInFlight = new Map();
const showActivitiesSourcesInFlight = new Map();

export function showActivities(url, options = {}) {
  if (Config.Activity[url] || Config.Notification[url]) {
    return Promise.reject([]);
  }
  if (showActivitiesInFlight.has(url)) {
    return showActivitiesInFlight.get(url);
  }
  const p = showActivitiesUncached(url, options)
    .finally(() => showActivitiesInFlight.delete(url));
  showActivitiesInFlight.set(url, p);
  return p;
}

export function showActivitiesSources(url, options = {}) {
  if (showActivitiesSourcesInFlight.has(url)) {
    return showActivitiesSourcesInFlight.get(url);
  }
  const p = showActivitiesSourcesUncached(url, options)
    .finally(() => showActivitiesSourcesInFlight.delete(url));
  showActivitiesSourcesInFlight.set(url, p);
  return p;
}

function showActivitiesUncached(url, options = {}) {
  if (Config.Activity[url] || Config.Notification[url]) {
    return Promise.reject([]);
  }

  var documentURL = Config.DocumentURL;
  var preferredTargetIRI = getPreferredTargetIRI(documentURL);

  var documentTypes = Config.ActivitiesObjectTypes.concat(Object.keys(Config.ResourceType));

  return gatedGetResourceOnlyRDF(url)
    //TODO: Needs throws handled from functions calling showActivities
    // .catch(e => {
    //   // return [];
    //   throw e;
    // })
    .then(({ graph: g, response }) => {
      // console.log(g)
      if (!g) return;

      if (options.notification) {
        Config.Notification[url] = {};
        Config.Notification[url]['Activities'] = [];
        Config.Notification[url]['Graph'] = g;
      }
      else {
        Config.Activity[url] = {};
        Config.Activity[url]['Graph'] = g;
        Config.Activity[url]['Visibility'] = getAccessVisibility(response);
        if (options.visibilityFromAccess) {
          options = { ...options, visibility: Config.Activity[url]['Visibility'] };
        }
      }

      var currentPathURL = getPathURL(documentURL);

      var subjectsReferences = [];
      var subjects = [];
      g.out().quads().forEach(t => {
        subjects.push(t.subject.value);
      });
      subjects = uniqueArray(subjects);

      const subjectPromises = subjects.map(i => {
        var s = g.node(rdf.namedNode(i));
        var types = getGraphTypes(s);

        if (types.length) {
          var resourceTypes = types;

          var language = getGraphLanguage(s);
          var license = getGraphLicense(s);
          var rights = getGraphRights(s);

          //XXX: May need to be handled in a similar way to to as:Anounce/Create?
          if ((resourceTypes.includes(ns.as.Like.value) ||
              resourceTypes.includes(ns.as.Dislike.value)) && !resourceTypes.includes(ns.oa.Annotation.value)){
            var object = s.out(ns.as.object).values;
            if (object.length && getPathURL(object.values[0]) == currentPathURL) {
              var context = s.out(ns.as.context).values;
              if (context.length) {
                subjectsReferences.push(context[0]);
                return showActivities(context[0])
                  .then(iri => iri)
                  .catch(e => console.log(context[0] + ': context is unreachable', e));
              }
              else {
                var iri = s.term.value;
                var targetIRI = object[0];
                // var motivatedBy = 'oa:assessing';
                var id = generateAttributeId(iri);
                var refId = 'r-' + id;
                var refLabel = id;

                var bodyValue = (resourceTypes.includes(ns.as.Like.value)) ? 'Liked' : 'Disliked';
                var motivatedBy = bodyValue.slice(0, -1);

                var noteData = {
                  "type": bodyValue === 'Liked' ? 'approve' : 'disapprove',
                  "mode": "read",
                  "motivatedBy": motivatedBy,
                  "id": id,
                  "refId": refId,
                  "refLabel": refLabel,
                  "iri": iri, //but don't pass this to createNoteDataHTML?
                  "creator": {},
                  "target": {
                    "iri": targetIRI
                  }
                };

                var bodyObject = {
                  "value": bodyValue
                }

                if (language) {
                  noteData["language"] = language;
                  bodyObject["language"] = language;
                }
                if (license) {
                  noteData["rights"] = noteData["license"] = license;
                  bodyObject["rights"] = bodyObject["license"] = license;
                }

                noteData["body"] = [bodyObject];

                var actor = s.out(ns.as.actor).values;
                if (actor.length) {
                  noteData['creator'] = {
                    'iri': actor[0]
                  }
                  var a = g.node(rdf.namedNode(noteData['creator']['iri']));
                  var actorName = getAgentName(a);
                  var actorImage = getGraphImage(a);

                  if (typeof actorName != 'undefined') {
                    noteData['creator']['name'] = actorName;
                  }
                  if (typeof actorImage != 'undefined') {
                    noteData['creator']['image'] = actorImage;
                  }
                }
                else if (resourceTypes.includes(ns.as.Dislike.value)) {
                  noteData['creator'] = {
                    'name': 'Anonymous Coward'
                  }
                }

                var datetime = getGraphDate(s);
                if (datetime){
                  noteData['datetime'] = datetime;
                }

                noteData['visibility'] = options.visibility;
                return addNoteToActivities(noteData);
              }
            }
          }
          else if (resourceTypes.includes(ns.as.Relationship.value)) {
            if (s.out(ns.as.subject).values.length && s.out(ns.as.relationship).values.length && s.out(ns.as.object).values.length && getPathURL(s.out(ns.as.object).values[0]) == currentPathURL) {
              var subject = s.out(ns.as.subject).values[0];
              subjectsReferences.push(subject);
              return showActivities(subject)
                .then(iri => iri)
                .catch(e => console.log(subject + ': subject is unreachable', e));
            }
          }
          else if (resourceTypes.includes(ns.as.Announce.value) || resourceTypes.includes(ns.as.Create.value)) {
            var o = {};

            var object = s.out(ns.as.object).values.length ? s.out(ns.as.object).values[0] : undefined;
            //TODO: if no object, leave.

            var target = s.out(ns.as.target).values.length ? s.out(ns.as.target).values[0] : undefined;

            var objectGraph = s.node(rdf.namedNode(object));
            var inReplyTo = objectGraph.out(ns.as.inReplyTo).values.length && objectGraph.out(ns.as.inReplyTo).values[0];

            if (object && (target || inReplyTo)) {
              var targetPathURL = getPathURL(target) || getPathURL(inReplyTo);

              if (targetPathURL == currentPathURL) {
                o['targetInOriginalResource'] = true;
              }
              else if (preferredTargetIRI && targetPathURL == getPathURL(preferredTargetIRI)) {
                o['targetInPreferredIRI'] = true;
              }
              else if (Config.Resource[documentURL].graph.out(ns.owl.sameAs).values.length && Config.Resource[documentURL].graph.out(ns.owl.sameAs).values[0] == targetPathURL) {
                o['targetInSameAs'] = true;
              }
              else if (s.out(ns.as.context).values[0] && getPathURL(s.out(ns.as.context).values[0]) == currentPathURL) {
                o['targetAnnotation'] = inReplyTo || target;
              }

              if (o['targetInOriginalResource'] || o['targetInPreferredIRI'] || o['targetInSameAs'] || o['targetAnnotation']) {
                subjectsReferences.push(object);

                if (options.notification) {
                  Config.Notification[url]['Activities'].push(object);
                }

                if (object.startsWith(url)) {
                  return showAnnotation(object, s, o);
                }
                else {
                  s = s.node(rdf.namedNode(object));
                  var citation = {};

                  // if (target.startsWith(currentPathURL)) {
                    Object.keys(Config.Citation).forEach(citationCharacterization => {
                      var citedEntity = s.out(rdf.namedNode(citationCharacterization)).values;
                      // if(citedEntity) {
                        citedEntity.forEach(cE => {
                          if(cE.startsWith(currentPathURL)) {
                            o['objectCitingEntity'] = true;
                            citation = {
                              'citingEntity': object,
                              'citationCharacterization': citationCharacterization,
                              'citedEntity': target || inReplyTo
                            }
                          }
                        })
                      // }
                    })
                  // }

                  if (o['objectCitingEntity']) {
                    return showCitations(citation, s);
                  }
                  else {
                    return showActivities(object, o)
                      .then(iri => iri)
                      .catch(e => {
                        // console.log(object + ': object is unreachable', e)
                      });
                  }
                }
              }
            }
          }
          // else if (resourceTypes.indexOf('http://purl.org/spar/cito/Citation')) {
            //TODO:
            // var iri = s.iri().toString();
            // return showCitations(iri, s)
          // }
          else if(resourceTypes.includes(ns.as.Add.value)) {
            var object = s.out(ns.as.object).values.length ? s.out(ns.as.object).values[0] : undefined;
            var target = s.out(ns.as.target).values.length ? s.out(ns.as.target).values[0] : undefined;
            var origin = s.out(ns.as.origin).values.length ? s.out(ns.as.origin).values[0] : undefined;


            if (object && (target || origin)) {
              var targetPathURL = getPathURL(target);
              var originPathURL = getPathURL(origin);
// console.log('pathURLs: ', targetPathURL, originPathURL);
              if (targetPathURL == currentPathURL || originPathURL == currentPathURL) {
                subjectsReferences.push(object);
// console.log('object:', object);
// console.log('target:', target);
// console.log('origin:', origin);

                if (object.startsWith(url)) {
                  return showAnnotation(object, s);
                }
                else {
                  return showActivities(object)
                    .then(iri => iri)
                    .catch(e => console.log(object + ': object is unreachable', e));
                }
              }
            }
          }
          else if (resourceTypes.includes(ns.oa.Annotation.value) && !subjectsReferences.includes(i)) {
            // oa:hasTarget may be an IRI or a blank node with oa:hasSource
            var targetPtr = s.out(ns.oa.hasTarget);
            var hasTargetValue = targetPtr.values[0];
            if (hasTargetValue) {
              var hasSourceValue = targetPtr.out(ns.oa.hasSource).values[0];
              var urlToCheck = hasSourceValue || hasTargetValue;
              var targetPathURL;
              try { targetPathURL = getPathURL(urlToCheck); } catch(e) {}
              if (targetPathURL === currentPathURL) {
                return showAnnotation(i, s);
              }
              if (options.targetAnnotation && options.targetAnnotation === hasTargetValue) {
                return showAnnotation(i, s, { targetAnnotation: hasTargetValue, visibility: options.visibility });
              }
            }
          }
          else if (!subjectsReferences.includes(i) && documentTypes.some(item => resourceTypes.includes(item)) && s.out(ns.as.inReplyTo).values.length && s.out(ns.as.inReplyTo).values[0] && getPathURL(s.out(ns.as.inReplyTo).values[0]) == currentPathURL) {
              subjectsReferences.push(i);
            return showAnnotation(i, s);
          }
          else if (resourceTypes.includes(ns.bookmark.Bookmark.value) && s.out(ns.bookmark.recalls).values.length && getPathURL(s.out(ns.bookmark.recalls).values[0]) == currentPathURL ) {
            var iri = s.term.value;
            var targetIRI = s.out(ns.bookmark.recalls).values[0];
            var motivatedBy = 'bookmark:Bookmark';
            var id = generateAttributeId(iri);
            var refId = 'r-' + id;
            var refLabel = id;

            var bodyValue = 'Bookmarked';

            var noteData = {
              "type": 'bookmark',
              "mode": "read",
              "motivatedBy": motivatedBy,
              "id": id,
              "refId": refId,
              "refLabel": refLabel,
              "iri": iri, //but don't pass this to createNoteDataHTML?
              "creator": {},
              "target": {
                "iri": targetIRI
              },
              "body": [{ "value": bodyValue }]
            };

            var creator = options.agent;
            //TODO: Move to graph.js?
            Object.keys(Config.Actor.Property).some(key => {
              const { values } = s.out(rdf.namedNode(key));
              if (values.length) {
                creator = values[0];
                return true;
              }
            })

            if (creator){
              noteData['creator'] = {
                'iri': creator
              }
              var a = g.node(rdf.namedNode(noteData['creator']['iri']));
              var actorName = getAgentName(a);
              var actorImage = getGraphImage(a);

              if (typeof actorName != 'undefined') {
                noteData['creator']['name'] = actorName;
              }
              if (typeof actorImage != 'undefined') {
                noteData['creator']['image'] = actorImage;
              }
            }

            var datetime = getGraphDate(s);
            if (datetime) {
              noteData['datetime'] = datetime;
            }

            if (license) {
              noteData['license'] = license;
            }

            if (rights) {
              noteData['rights'] = rights;
            }

            noteData['visibility'] = options.visibility;
            return addNoteToActivities(noteData);
          }
          else {
            // console.log(i + ' has unrecognised types: ' + resourceTypes);
            // return Promise.reject({'message': 'Unrecognised types ' + resourceTypes});
          }
        }
        else {
          // console.log('Skipping ' + i + ': No type.');
          // return Promise.reject({'message': 'Activity has no type. What to do?'});
        }
      }).filter(Boolean);
      return Promise.allSettled(subjectPromises);
    }
    // ,
    // function(reason) {
    //   console.log(url + ': is unreachable. ' + reason);
    //   return reason;
    // }
  );
}

const fetchedContacts = new Set();

export function showContactsActivities(onComplete, options = {}) {
  var aside = document.querySelector('#document-activities');

  if (options.refresh) {
    fetchedContacts.clear();
  }

  var showProgress = function() {
    var info = aside.querySelector('div.info');
    var progressOld = info.querySelector('.progress');
    var progressNew = fragmentFromString(`<div class="progress" data-i18n="panel.activities.progress.checking">${Icon[".fas.fa-circle-notch.fa-spin.fa-fw"].replace(' fa-fw', '')} ${i18n.t('panel.activities.progress.checking.textContent')}</div>`);

    if (progressOld) {
      info.replaceChild(progressNew, progressOld)
    }
    else {
      info.appendChild(progressNew);
    }
  }

  var removeProgress = function() {
    var info = aside.querySelector('div.info');
    var progressOld = info.querySelector('.progress');
    info.removeChild(progressOld);
    initializeButtonMore(aside);
  }

  var promises = [];
  promises.push(...processAgentActivities(Config.User, options), showUserInboxActivities());

  showProgress();

  // Cap concurrency so a large foaf:knows list doesn't fan out into hundreds of parallel fetches and lock the tab.
  const CONTACT_CONCURRENCY = 5;

  var runContactsBounded = async (items, fn) => {
    let cursor = 0;
    var workers = Array.from({ length: Math.min(CONTACT_CONCURRENCY, items.length) }, async () => {
      while (cursor < items.length) {
        var i = cursor++;
        try { await fn(items[i]); } catch {}
      }
    });
    await Promise.all(workers);
  };

  // A stored TypeIndex may predate the contact's annotation index
  var processContacts = (contacts) =>
    runContactsBounded(contacts, async (url) => {
      Config.User['Contacts'] = Config.User['Contacts'] || {};
      var subject = Config.User.Contacts[url];
      if (!fetchedContacts.has(url) || !subject?.Graph) {
        subject = await getSubjectInfo(url, { noCache: options.refresh });
        if (!subject.Graph) return;
        Config.User.Contacts[url] = subject;
        fetchedContacts.add(url);
      }
      await Promise.allSettled(processAgentActivities(subject, options));
    });

  function getContactsAndActivities() {
    if (!Config.User.IRI) return Promise.resolve();

    // Re-read the profile so newly added contacts are included
    return getUserContacts(Config.User.IRI).then(c => {
      var known = Object.keys(Config.User.Contacts || {});
      var contacts = uniqueArray(c.concat(known));
      // Drop http: contacts on https: pages, mixed content blocks them
      var pageIsHttps = window.location.protocol === 'https:';
      var filtered = pageIsHttps ? contacts.filter(iri => !iri.toLowerCase().startsWith('http:')) : contacts;
      return processContacts(filtered);
    });
  }

  getContactsAndActivities()
    .then(() => Promise.allSettled(promises))
    .then(() => {
      removeProgress();
      onComplete?.();
    })
    .catch(() => {
      removeProgress();
      onComplete?.();
    });
}

export function processAgentActivities(agent, options = {}) {
  if (Object.values(agent.TypeIndex || {}).some(v => v && Object.keys(v).length)) {
    return processAgentTypeIndex(agent, options);
  }
  else if (agent.Graph && (agent.PublicTypeIndex?.length || agent.PrivateTypeIndex?.length) && !agent.typeIndexAttempted) {
    // Guard prevents infinite recursion when an unreadable TypeIndex returns 0 entries.
    agent.typeIndexAttempted = true;
    return [getAgentTypeIndex(agent.Graph, { noCache: options.refresh })
      .then(typeIndexes => {
        var keys = Object.keys(typeIndexes);
        if (keys.length === 0) return;
        agent.TypeIndex = agent.TypeIndex || {};
        keys.forEach(typeIndexType => {
          agent.TypeIndex[typeIndexType] = typeIndexes[typeIndexType];
        });
        return Promise.all(processAgentActivities(agent, options));
      })
      .catch(() => {})];
  }

  return [Promise.resolve()];

  //TODO: Need proper filtering of storage/outbox matching an object of interest
  // else {
  //   return processAgentStorageOutbox(agent)
  // }
}

export function processAgentTypeIndex(agent, options = {}) {
  var promises = [];
  var documentTypes = Config.ActivitiesObjectTypes.concat(Object.keys(Config.ResourceType));

  // Keep public and private registrations apart so each item's visibility is carried through discovery (see addNoteToActivities / the *-item marker) instead of lost in a merge.
  var registries = [
    ['public', agent.TypeIndex[ns.solid.publicTypeIndex.value] || {}],
    ['private', agent.TypeIndex[ns.solid.privateTypeIndex.value] || {}]
  ];

  var recognisedTypes = [];
  var annotationSources = {};

  registries.forEach(([visibility, registrations]) => {
    annotationSources[visibility] = { instances: [], containers: [] };

    Object.values(registrations).forEach(typeRegistration => {
      var forClass = typeRegistration[ns.solid.forClass.value];
      var instance = typeRegistration[ns.solid.instance.value];
      var instanceContainer = typeRegistration[ns.solid.instanceContainer.value];

      if (documentTypes.includes(forClass)) {
        recognisedTypes.push(forClass);

        // Annotation indexes and stores are read together so the index can be compared with the stores
        if (forClass === ns.oa.Annotation.value) {
          if (instance) annotationSources[visibility].instances.push(instance);
          if (instanceContainer) annotationSources[visibility].containers.push(instanceContainer);
          return;
        }

        if (instance) {
          promises.push(showActivities(instance, { excludeMarkup: true, agent: agent.IRI, visibility }));
        }

        if (instanceContainer) {
          promises.push(showActivitiesSources(instanceContainer, { activityType: 'instanceContainer', agent: agent.IRI, visibility }));
        }
      }
    });

  });

  if (Object.values(annotationSources).some(({ instances, containers }) => instances.length || containers.length)) {
    promises.push(showAnnotationSources(agent, annotationSources, options));
  }

  //       TODO: Need proper filtering of storage/outbox matching an object of interest
  //       if (recognisedTypes.length == 0) {
  // console.log(agent, recognisedTypes);
  //         promises.push(processAgentStorageOutbox(agent));
  //       }

  // console.log(promises)
  return promises;
}

export function processAgentStorageOutbox(agent) {
  var promises = [];

  if (agent.Storage && agent.Storage.length) {
    if (agent.Outbox && agent.Outbox.length) {
      if (agent.Storage[0] === agent.Outbox[0]) {
        promises.push(showActivitiesSources(agent.Outbox[0]));
      }
      else {
        promises.push(showActivitiesSources(agent.Storage[0]));
        promises.push(showActivitiesSources(agent.Outbox[0]));
      }
    }
    else {
      promises.push(showActivitiesSources(agent.Storage[0]))
    }
  }
  else if (agent.Outbox && agent.Outbox.length) {
    promises.push(showActivitiesSources(agent.Outbox[0]));
  }

  return promises;
}

//XXX: To be deprecated
export async function positionInteraction(noteIRI, containerNode, options) {
  containerNode = containerNode || getDocumentContentNode(document);

  if (Config.Activity[noteIRI]) {
    return Promise.reject();
  }

  Config.Activity[noteIRI] = {};

  let g;
  try {
    ({ graph: g } = await getResourceGraph(noteIRI));
  } catch {
    return;
  }
  if (!g) return;
  showAnnotation(noteIRI, g, containerNode, options);
}

// Finds the TextQuoteSelector within a typed Selector, following oa:refinedBy
function textQuoteFromSelector(selector) {
  if (!selector) { return undefined; }
  if (selector.type === 'TextQuoteSelector') { return selector; }
  if (selector.refinedBy) { return textQuoteFromSelector(selector.refinedBy); }
  return undefined;
}

// Marks the passage at creation time without waiting on the re-fetch path; idempotent
const referenceSelector = 'span.ref[typeof~="http://purl.org/dc/dcmitype/Text"] > mark + sup[class^="ref-"]';
let referenceLayoutFrame = null;
let referenceLayoutObserved = null;

function layoutAnnotationReferences() {
  referenceLayoutFrame = null;
  var containerNode = selectArticleNode(document);
  if (!containerNode) return;

  var sups = Array.from(containerNode.querySelectorAll(referenceSelector));
  sups.forEach(sup => sup.style.removeProperty('translate'));

  var placed = [];
  sups.map(sup => ({ sup, rect: sup.getBoundingClientRect() }))
    .filter(({ rect }) => rect.width)
    .sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left)
    .forEach(({ sup, rect }) => {
      var left = rect.left;
      var overlapping;
      while ((overlapping = placed.find(p => rect.top < p.bottom && rect.bottom > p.top && left < p.right && left + rect.width > p.left))) {
        left = overlapping.right + 2;
      }
      if (left !== rect.left) {
        sup.style.translate = `${left - rect.left}px 0`;
      }
      placed.push({ top: rect.top, bottom: rect.bottom, left, right: left + rect.width });
    });
}

export function scheduleAnnotationReferencesLayout() {
  var containerNode = selectArticleNode(document);
  if (containerNode && referenceLayoutObserved !== containerNode && typeof ResizeObserver !== 'undefined') {
    referenceLayoutObserved = containerNode;
    new ResizeObserver(() => scheduleAnnotationReferencesLayout()).observe(containerNode);
  }
  if (referenceLayoutFrame === null) {
    referenceLayoutFrame = requestAnimationFrame(layoutAnnotationReferences);
  }
}

export function markAnnotationTarget(noteIRI, selector, options = {}) {
  if (!noteIRI || !selector) { return null; }

  var containerNode = selectArticleNode(document);
  if (!containerNode) { return null; }

  // The annotation link now lives on the reference marker, so detect an existing mark by it.
  if (containerNode.querySelector('[resource="' + noteIRI + '"]')) { return null; }

  var motivatedBy = options.motivatedBy || 'oa:replying';
  var id = options.id || generateAttributeId(noteIRI);
  var refLabel = options.refLabel || getReferenceLabel(motivatedBy);
  var docRefType = '<sup class="ref-annotation"><a href="#' + id + '" rel="cito:hasReplyFrom" resource="' + noteIRI + '">' + refLabel + '</a></sup>';

  var markOptions = { 'annotationUrl': noteIRI, 'id': 'r-' + id, 'className': 'ref do', 'reference': docRefType, 'excludeMatchesIn': '#document-activities', 'ignoreSelector': 'sup' };

  // RangeSelector marks the resolved range; TextQuoteSelector marks every match
  var isTextQuote = selector.type === 'TextQuoteSelector' || (!selector.type && selector.exact);
  if (isTextQuote && !selector.exact) { return null; }

  var mark = isTextQuote
    ? applyMarksFromTextQuote(containerNode, { exact: selector.exact, prefix: selector.prefix, suffix: selector.suffix }, markOptions)
    : applyMarkFromSelector(containerNode, selector, markOptions);
  scheduleAnnotationReferencesLayout();
  return mark;
}

const showAnnotationInFlight = new Map();

// Re-entrancy guard, registered before the call because the body recurses before its first await - mindblown.
export function showAnnotation(noteIRI, g, options) {
  if (showAnnotationInFlight.has(noteIRI)) {
    return showAnnotationInFlight.get(noteIRI);
  }
  let resolve, reject;
  const p = new Promise((res, rej) => { resolve = res; reject = rej; });
  showAnnotationInFlight.set(noteIRI, p);
  showAnnotationUncached(noteIRI, g, options)
    .finally(() => showAnnotationInFlight.delete(noteIRI))
    .then(resolve, reject);
  return p;
}

async function showAnnotationUncached(noteIRI, g, options) {
  // Search within the content node so the notifications panel is excluded
  var containerNode = selectArticleNode(document);
  options = options || {};

  var documentURL = Config.DocumentURL;

  var note = g.node(rdf.namedNode(noteIRI));
  if (note.out(ns.as.object).values.length) {
    note = g.node(rdf.namedNode(note.out(ns.as.object).values[0]));
  }
  // console.log(noteIRI)
  // console.log(note.toString())
  // console.log(note)

  var id = generateAttributeId(noteIRI);
  var refId = 'r-' + id;
  var refLabel = id;

  var inboxIRI = note.out(ns.ldp.inbox).values.length ? note.out(ns.ldp.inbox).values[0] : undefined;
  var asInboxIRI = note.out(ns.as.inbox).values.length ? note.out(ns.as.inbox).values[0] : undefined;
  inboxIRI = inboxIRI || asInboxIRI;
  if (inboxIRI) {
    // console.log('inboxIRI:')
    // console.log(inboxIRI)
    // console.log('Config.Inbox:')
    // console.log(Config.Inbox)
    // console.log('Config.Notification:')
    // console.log(Config.Notification)
    // console.log('Config.Activity:')
    // console.log(Config.Activity)
    if (Config.Inbox[inboxIRI]) {
      Config.Inbox[inboxIRI]['Notifications'].forEach(notification => {
        // console.log(notification)
        if (Config.Notification[notification]) {
          if (Config.Notification[notification]['Activities']) {
            Config.Notification[notification]['Activities'].forEach(activity => {
              // console.log('   ' + activity)
              if (!document.querySelector('[about="' + activity + '"]') && Config.Activity[activity] && Config.Activity[activity]['Graph']) {
                showAnnotation(activity, Config.Activity[activity]['Graph']);
              }
            })
          }
        }
        else {
          showActivities(notification, { notification: true });
        }
      });
    }
    else {
      showNotificationSources(inboxIRI);
    }
  }

  var datetime = getGraphDate(note);

  // console.log(datetime);
  //TODO: Create a helper function to look for annotater, e.g., getGraphAnnotatedBy
  var annotatedBy =
    (note.out(ns.schema.creator).values.length) ? note.out(ns.schema.creator) :
    (note.out(ns.dcterms.creator).values.length) ? note.out(ns.dcterms.creator) :
    (note.out(ns.as.creator).values.length) ? note.out(ns.as.creator) :
    undefined;

  var annotatedByIRI;
  // console.log(annotatedBy);
  if (annotatedBy) {
    annotatedByIRI = annotatedBy.values[0];
    // console.log(annotatedByIRI);
    annotatedBy = g.node(rdf.namedNode(annotatedByIRI));
    // console.log(annotatedBy);

    var annotatedByName = getAgentName(annotatedBy);
    // console.log(annotatedByName);
    var annotatedByImage = getGraphImage(annotatedBy);
    // console.log(annotatedByImage);
    var annotatedByURL = annotatedBy.out(ns.schema.url).values[0];
  }

  var motivatedBy = 'oa:replying';

  //XXX: Is this used? Probably. Fix bodyValue
  var bodyValue = note.out(ns.schema.description).values[0] || note.out(ns.dcterms.description).values[0] || note.out(ns.as.content).values[0];

  var types = getGraphTypes(note);
  // console.log(types);
  var resourceTypes = [];
  types.forEach(type => {
    resourceTypes.push(type);
    // console.log(type);
  });

  if (resourceTypes.includes(ns.oa.Annotation.value)) {
    bodyValue = note.out(ns.oa.bodyValue).values[0] || bodyValue;
    var hasBody = note.out(ns.oa.hasBody).values;

    if (hasBody.length) {
      var noteLanguage = getGraphLanguage(note);
      var noteLicense = getGraphLicense(note);
      var noteRights = getGraphRights(note);

      var bodyObjects = [];
      // console.log(note.oahasBody)
      // console.log(note.oahasBody._array)
      hasBody.forEach(bodyIRI => {
        // console.log(bodyIRI);
        var bodyObject = {
          "id": bodyIRI
        };

        var body = g.node(rdf.namedNode(bodyIRI));

        if (body) {
          // console.log(body.toString());

          var bodyTypes = getGraphTypes(body);
          if (bodyTypes.length) {
            bodyObject['type'] = bodyTypes;
          }

          var rdfValue = body.out(ns.rdf.value).values;
          if (rdfValue.length) {
            bodyObject['value'] = rdfValue[0];
          }

          var hasPurpose = body.out(ns.oa.hasPurpose).values;
          if (hasPurpose.length) {
            // console.log(body.oahasPurpose)
            bodyObject['purpose'] = hasPurpose[0];
          }

          //TODO: Revisit format and language when there is a hasPurpose (e.g., describing, tagging)

          var bodyFormat = body.out(ns.dcelements.format).values[0] || body.out(ns.dcterms.format).values[0];
          if (bodyFormat) {
            bodyObject['format'] = bodyFormat;
          }

          var bodyLanguage = getGraphLanguage(body) || noteLanguage;
          if (bodyLanguage) {
            // console.log(bodyLanguage)
            bodyObject['language'] = bodyLanguage;
          }

          var bodyLicense = getGraphLicense(body) || noteLicense;
          if (bodyLicense) {
            // console.log(bodyLicense)
            bodyObject['license'] = bodyLicense;
          }

          var bodyRights = getGraphRights(body) || noteRights;
          if (bodyRights) {
          // console.log(bodyRights)
            bodyObject['rights'] = bodyRights;
          }
        }
        bodyObjects.push(bodyObject);
      })

      const encryptedBodyItems = bodyObjects.filter(b => b.value && isJWE(b.value));
      if (encryptedBodyItems.length) {
        if (isUnlocked()) {
          for (const b of encryptedBodyItems) {
            try {
              b.value = await decryptWithSession(b.value);
            } catch(e) {
              console.error('showAnnotation: body decrypt failed', e);
            }
          }
        } else {
          if (!pendingEncryptedAnnotations.some(p => p.noteIRI === noteIRI)) {
            pendingEncryptedAnnotations.push({ noteIRI, g, options });
          }
          if (encryptionNeededHandler && !document.getElementById('encryption-unlock')) {
            encryptionNeededHandler();
          }
          return;
        }
      }
      // console.log(bodyObjects)
    }

    // console.log(documentURL)
    // Pointer chaining so blank-node targets are traversed correctly
    var targetPtr = note.out(ns.oa.hasTarget);
    var hasTarget = targetPtr.values[0];
    var targetIRI = hasTarget;
    // console.log(targetIRI);

    var source = targetPtr.out(ns.oa.hasSource).values[0];
    // oa:hasTarget may be a blank node with oa:hasSource pointing to the document
    var targetOrSource = source || hasTarget;

    if (options.targetAnnotation) {
      if (hasTarget !== options.targetAnnotation) return;

      var responseData = {
        "type": resourceTypes.includes(ns.as.Like.value) ? 'approve' : resourceTypes.includes(ns.as.Dislike.value) ? 'disapprove' : 'comment',
        "mode": "read",
        "motivatedBy": note.out(ns.oa.motivatedBy).values[0],
        "id": id,
        "refId": refId,
        "iri": noteIRI,
        "creator": {},
        "target": {
          "iri": hasTarget
        }
      };
      var responseTypes = [ns.as.Like.value, ns.as.Dislike.value].filter(type => resourceTypes.includes(type));
      if (responseTypes.length) responseData["types"] = responseTypes;
      if (bodyValue) responseData["bodyValue"] = bodyValue;
      if (bodyObjects) responseData["body"] = bodyObjects;
      if (annotatedByIRI) responseData.creator["iri"] = annotatedByIRI;
      if (annotatedByName) responseData.creator["name"] = annotatedByName;
      if (annotatedByImage) responseData.creator["image"] = annotatedByImage;
      if (annotatedByURL) responseData.creator["url"] = annotatedByURL;
      if (noteLanguage) responseData["language"] = noteLanguage;
      if (noteLicense) responseData["license"] = noteLicense;
      if (noteRights) responseData["rights"] = noteRights;
      if (datetime) responseData["datetime"] = datetime;
      if (options.visibility) responseData["visibility"] = options.visibility;

      addAnnotationResponse(responseData);
      return noteIRI;
    }

    // anyTarget is for pages that are not the annotated document, e.g., the workspace
    if (!options.anyTarget && targetOrSource && !(targetOrSource.startsWith(documentURL) || 'targetInPreferredIRI' in options || 'targetInSameAs' in options)){
      return;
    }
    // console.log(source);
    // console.log(note.oamotivatedBy);
    var motivatedBy = note.out(ns.oa.motivatedBy).values[0];
    if (motivatedBy) {
      refLabel = getReferenceLabel(motivatedBy);
    }

    // Resolve the typed selector tree via @dokieli/web-annotation
    var exact, prefix, suffix, selector;
    var parsedAnnotation = await parseAnnotationFromGraph(g, note.value || noteIRI);
    var parsedSelector = parsedAnnotation?.target?.selector;

    var textQuote = textQuoteFromSelector(parsedSelector);
    if (textQuote) {
      exact = textQuote.exact;
      prefix = textQuote.prefix;
      suffix = textQuote.suffix;
    }

    if (parsedSelector?.type === 'FragmentSelector' && parsedSelector.value
        && parsedSelector.conformsTo && parsedSelector.conformsTo.endsWith('://tools.ietf.org/html/rfc3987')) {
      var fragment = parsedSelector.value;
      fragment = (fragment.indexOf('#') == 0) ? getFragmentFromString(fragment) : fragment;

      if (fragment !== '') {
        containerNode = document.getElementById(fragment) || selectArticleNode(document);
      }
    }

    if ([exact, prefix, suffix].some(v => v && isJWE(v))) {
      if (isUnlocked()) {
        const dec = async v => (v && isJWE(v)) ? decryptWithSession(v) : v;
        [exact, prefix, suffix] = await Promise.all([dec(exact), dec(prefix), dec(suffix)]);
      } else {
        if (!pendingEncryptedAnnotations.some(p => p.noteIRI === noteIRI)) {
          pendingEncryptedAnnotations.push({ noteIRI, g, options });
        }
        if (encryptionNeededHandler && !document.getElementById('encryption-unlock')) {
          encryptionNeededHandler();
        }
        return;
      }
    }

    // console.log(exact);
    // console.log(prefix);
    // console.log(suffix);
    // console.log('----')
    var docRefType = '<sup class="ref-annotation"><a href="#' + id + '" rel="cito:hasReplyFrom" resource="' + noteIRI + '">' + refLabel + '</a></sup>';

    var containerNodeTextContent = getTextContentExcludingSups(containerNode);
    //XXX: Seems better?
    // var containerNodeTextContent = fragmentFromString(getDocument(containerNode)).textContent.trim();

    // console.log(containerNodeTextContent);
    // console.log(prefix + exact + suffix);
    var selectorIndex = containerNodeTextContent.indexOf((prefix || '') + (exact || '') + (suffix || ''));
    // console.log(selectorIndex);
    if (selectorIndex >= 0 && !options.anyTarget) {
      selector =  {
        "prefix": prefix,
        "exact": exact,
        "suffix": suffix
      };

      // Exclude sup reference markers so offsets match getTextContentExcludingSups
      var markOptions = { 'annotationUrl': noteIRI, 'id': refId, 'className': 'ref do', 'reference': docRefType, 'excludeMatchesIn': '#document-activities', 'ignoreSelector': 'sup' };
      // Don't re-mark if the passage was already marked at creation time (detect by the reference link).
      var existingMark = containerNode.querySelector('[resource="' + noteIRI + '"]');
      var selectedParentNode = existingMark
        ? existingMark.closest('[id]')
        : (textQuote
          ? applyMarksFromTextQuote(containerNode, selector, markOptions)
          : (parsedSelector ? applyMarkFromSelector(containerNode, parsedSelector, markOptions) : null));

      scheduleAnnotationReferencesLayout();

      var parentNodeWithId = selectedParentNode?.closest('[id]');
      targetIRI = (parentNodeWithId) ? documentURL + '#' + parentNodeWithId.id : documentURL;
      // console.log(parentNodeWithId, targetIRI)
      var noteData = {
        "type": 'comment',
        "mode": "read",
        "motivatedBy": motivatedBy,
        "id": id,
        "refId": refId,
        "iri": noteIRI, //e.g., https://example.org/path/to/article
        "creator": {},
        "target": {
          "iri": targetIRI,
          "source": source,
          "selector": {
            "exact": exact,
            "prefix": prefix,
            "suffix": suffix
          }
          //TODO: state
        }
      }
      if (bodyValue) {
        noteData["bodyValue"] = bodyValue;
      }
      if (bodyObjects) {
        noteData["body"] = bodyObjects;
      }
      if (annotatedByIRI) {
        noteData.creator["iri"] = annotatedByIRI;
      }
      if (annotatedByName) {
        noteData.creator["name"] = annotatedByName;
      }
      if (annotatedByImage) {
        noteData.creator["image"] = annotatedByImage;
      }
      if (annotatedByURL) {
        noteData.creator["url"] = annotatedByURL;
      }
      if (noteLanguage) {
        noteData["language"] = noteLanguage;
      }
      if (noteLicense) {
        noteData["license"] = noteLicense;
      }
      if (noteRights) {
        noteData["rights"] = noteRights;
      }
      if (inboxIRI) {
        noteData["inbox"] = inboxIRI;
      }
      if (datetime){
        noteData["datetime"] = datetime;
      }
      if (options.nanopub) {
        noteData["nanopub"] = options.nanopub;
      }

      await addNoteToActivities(noteData);

      // var asideNode = fragmentFromString(asideNote);
      // var parentSection = getClosestSectionNode(selectedParentNode);
      // parentSection.appendChild(asideNode);
      // XXX: Keeping this comment around for emergency
      // selectedParentNode.parentNode.insertBefore(asideNode, selectedParentNode.nextSibling);

      //Perhaps return something more useful?
      return noteIRI;
    }

    //XXX: Annotation without a selection
    else {
      noteData = {
        "type": 'comment',
        "mode": "read",
        "motivatedBy": motivatedBy,
        "id": id,
        "refId": refId,
        "refLabel": refLabel,
        "iri": noteIRI,
        "creator": {},
        "target": {
          "iri": targetIRI
        }
      };
      if (bodyValue) {
        noteData["bodyValue"] = bodyValue;
      }
      if (bodyObjects) {
        noteData["body"] = bodyObjects;
      }
      if (annotatedByIRI) {
        noteData.creator["iri"] = annotatedByIRI;
      }
      if (annotatedByName) {
        noteData.creator["name"] = annotatedByName;
      }
      if (annotatedByImage) {
        noteData.creator["image"] = annotatedByImage;
      }
      if (noteLanguage) {
        noteData["language"] = noteLanguage;
      }
      if (noteLicense) {
        noteData["license"] = noteLicense;
      }
      if (noteRights) {
        noteData["rights"] = noteRights;
      }
      if (inboxIRI) {
        noteData["inbox"] = inboxIRI;
      }
      if (datetime){
        noteData["datetime"] = datetime;
      }
      if (options.nanopub) {
        noteData["nanopub"] = options.nanopub;
      }
      // Off the annotated document, show the quoted text with the note
      if (options.anyTarget) {
        // A blank node target has no address of its own, so link the document it is part of
        if (source && !isHttpOrHttpsProtocol(targetIRI)) noteData.target.iri = source;
        else if (source) noteData.target.source = source;
        if (exact) noteData.target.selector = { type: 'TextQuoteSelector', exact, prefix, suffix };
      }
      // console.log(noteData)
      await (options.onNote || addNoteToActivities)(noteData);
    }
  }
  //TODO: Refactor
  else if (note.out(ns.as.inReplyTo).values[0] || note.out(ns.sioc.replyof).values[0]) {
    var inReplyTo, inReplyToRel;
    if (note.out(ns.as.inReplyTo).values[0]) {
      inReplyTo = note.out(ns.as.inReplyTo).values[0];
      inReplyToRel = 'as:inReplyTo';
    }
    else if (note.out(ns.sioc.reply_of).values[0]) {
      inReplyTo = note.out(ns.sioc.reply_of).values[0];
      inReplyToRel = 'sioc:reply_of';
    }

    if (inReplyTo && inReplyTo.includes(documentURL)) {
      noteData = {
        "type": 'comment',
        "mode": "read",
        "motivatedBy": motivatedBy,
        "id": id,
        "refId": refId,
        "refLabel": refLabel,
        "iri": noteIRI,
        "creator": {},
        "target": {
          'iri': inReplyTo,
          'rel': inReplyToRel
        }
      };
      if (bodyValue) {
        noteData["bodyValue"] = bodyValue;
      }
      if (bodyObjects) {
        noteData["body"] = bodyObjects;
      }
      if (annotatedByIRI) {
        noteData.creator["iri"] = annotatedByIRI;
      }
      if (annotatedByName) {
        noteData.creator["name"] = annotatedByName;
      }
      if (annotatedByImage) {
        noteData.creator["image"] = annotatedByImage;
      }
      if (noteLanguage) {
        noteData["language"] = noteLanguage;
      }
      if (noteLicense) {
        noteData["license"] = noteLicense;
      }
      if (noteRights) {
        noteData["rights"] = noteRights;
      }
      if (inboxIRI) {
        noteData["inbox"] = inboxIRI;
      }
      if (datetime){
        noteData["datetime"] = datetime;
      }
      await addNoteToActivities(noteData);
    }
    else {
      console.log(noteIRI + ' is not an oa:Annotation, as:inReplyTo, sioc:reply_of');
    }
  }
}
