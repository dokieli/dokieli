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
import Config from '../src/config.js';
import { getGraphLabel, getGraphTypes, getResourceGraph, isActorType } from '../src/graph.js';
import { i18n } from '../src/i18n.js';
import { errorKeyFor } from '../src/ui/resourceBrowser.js';
import { nameOf } from '../src/ui/storageBrowser.js';
import { getPrefixedNameFromIRI, stripFragmentFromString } from '../src/uri.js';
import { removeChildren } from '../src/utils/html.js';
import { htmlEncode, sanitizeInsertAdjacentHTML } from '../src/utils/sanitization.js';
import { getViewParams, setTitle } from './index.js';
import { storageURL } from './storages.js';

const ns = Config.ns;
const MaxDepth = 4;
const resources = new Map();

const t = key => htmlEncode(i18n.t(`${key}.textContent`));
const attribute = value => htmlEncode(value ?? '', { mode: 'attribute' });

function readResource(url) {
  const reading = getResourceGraph(url, { 'Accept': 'text/turtle, application/ld+json' }, { noCache: true, noProxy: true })
    .then(({ graph }) => ({ graph }))
    .catch(rejected => ({ status: rejected?.response?.status ?? 0 }));
  resources.set(url, reading);
  return reading;
}

function isAgent(graph, iri) {
  const node = graph.node(rdf.namedNode(iri));
  return node.out(ns.solid.oidcIssuer).values.length > 0 || getGraphTypes(node).some(isActorType);
}

function getProfileSubject(graph, href) {
  const url = stripFragmentFromString(href);
  const candidates = new Set(href !== url ? [href] : []);
  graph.node(rdf.namedNode(url)).out(ns.foaf.primaryTopic).values.forEach(iri => candidates.add(iri));
  for (const { subject } of graph.dataset) {
    if (subject.termType === 'NamedNode' && subject.value.startsWith(`${url}#`)) candidates.add(subject.value);
  }
  return [...candidates].find(iri => isAgent(graph, iri));
}

export async function getResourceParams(href) {
  const url = stripFragmentFromString(href);
  await Config.AuthReady;
  const { graph } = await readResource(url);
  const profile = graph && getProfileSubject(graph, href);
  return new URLSearchParams(profile ? { profile } : { resource: url });
}

export function initResource() {
  showResource();
  document.addEventListener('dokieli:location', () => { if (document.body.dataset.view === 'resource') showResource(); });
}

function termHTML(term) {
  const label = getPrefixedNameFromIRI(term.value);
  return `<a href="${attribute(term.value)}">${htmlEncode(label)}</a>`;
}

function objectHTML(dataset, predicate, object, seen) {
  if (object.termType === 'NamedNode') {
    return `<dd><a href="${attribute(object.value)}" rel="${attribute(predicate.value)}">${htmlEncode(getPrefixedNameFromIRI(object.value))}</a></dd>`;
  }
  if (object.termType === 'BlankNode') {
    if (seen.has(object.value) || seen.size >= MaxDepth) return '';
    const rows = rowsHTML(dataset, object, new Set([...seen, object.value]));
    return rows ? `<dd><dl>${rows}</dl></dd>` : '';
  }
  const language = object.language ? ` lang="${attribute(object.language)}" xml:lang="${attribute(object.language)}"` : '';
  const value = htmlEncode(object.value);
  const date = object.datatype?.value === ns.xsd.dateTime.value && !isNaN(new Date(object.value));
  return `<dd${language} property="${attribute(predicate.value)}">${date ? `<time datetime="${attribute(object.value)}">${value}</time>` : value}</dd>`;
}

function rowsHTML(dataset, subject, seen = new Set()) {
  const predicates = new Map();
  for (const quad of dataset.match(subject)) {
    if (!predicates.has(quad.predicate.value)) predicates.set(quad.predicate.value, { predicate: quad.predicate, objects: [] });
    predicates.get(quad.predicate.value).objects.push(quad.object);
  }
  return [...predicates.values()].map(({ predicate, objects }) => {
    const values = objects.map(object => objectHTML(dataset, predicate, object, seen)).join('');
    return values ? `<dt>${termHTML(predicate)}</dt>${values}` : '';
  }).join('');
}

function getAnnotationURL(node) {
  if (!getGraphTypes(node).includes(ns.oa.Annotation.value)) return;
  const target = node.out(ns.oa.hasTarget);
  const documentURL = stripFragmentFromString(target.out(ns.oa.hasSource).value || (target.term?.termType === 'NamedNode' ? target.value : ''));
  if (!/^https?:/.test(documentURL || '')) return;
  const url = new URL('../', document.baseURI);
  url.hash = new URLSearchParams({ open: documentURL, annotation: node.term.value }).toString();
  return url.href;
}

function subjectHTML(graph, subject, url, index) {
  const rows = rowsHTML(graph.dataset, subject);
  if (!rows) return '';
  const node = graph.node(subject);
  const named = subject.termType === 'NamedNode';
  const iri = subject.value;
  const label = getGraphLabel(node) || (!named ? `_:${iri}` : iri === url ? nameOf(url) : iri.startsWith(`${url}#`) ? iri.slice(url.length) : iri);
  const annotationURL = getAnnotationURL(node);
  const open = annotationURL ? `<p><a href=""${attribute(annotationURL)}">${htmlEncode(i18n.t('workspace.open-annotation.a.title'))}</a></p>` : '';
  return `
    <section${named ? ` about="${attribute(iri)}"` : ''} aria-labelledby="resource-subject-${index}">
      <h2 id="resource-subject-${index}">${htmlEncode(label)}</h2>
      ${open}
      <dl>${rows}</dl>
    </section>`;
}

async function showResource() {
  const view = document.getElementById('resource-view');
  const node = view?.querySelector(':scope > div');
  const url = getViewParams().get('resource');
  if (!node || !url) return;

  const state = `${url} ${Config.User.IRI}`;
  node.dataset.shown = state;
  const heading = view.querySelector(':scope > h1');
  heading.textContent = nameOf(url);
  setTitle();

  const { graph, status } = await (resources.get(url) || readResource(url));
  if (node.dataset.shown !== state) return;
  removeChildren(node);

  const folder = url.replace(/[^/]*$/, '');
  const address = `<a href="${attribute(url)}">${htmlEncode(url)}</a>`;
  sanitizeInsertAdjacentHTML(node, 'beforeend', `<p><span data-i18n="storage.details.folder">${t('storage.details.folder')}</span> <a href="${attribute(storageURL(folder))}">${htmlEncode(folder)}</a></p>`);

  if (!graph) {
    const reason = status ? t(`browser.error.${errorKeyFor(status)}.p`) : '';
    sanitizeInsertAdjacentHTML(node, 'beforeend', `<p><span data-i18n="resource.not-read">${t('resource.not-read')}</span> ${address}${reason ? ` ${reason}` : ''}</p>`);
    return;
  }

  const subjects = new Map();
  const nested = new Set();
  for (const { subject, object } of graph.dataset) {
    subjects.set(subject.value, subject);
    if (object.termType === 'BlankNode') nested.add(object.value);
  }
  nested.forEach(id => subjects.delete(id));
  const first = [window.location.href, url].filter(iri => subjects.has(iri));
  const ordered = [...new Set([...first, ...subjects.keys()])].map(iri => subjects.get(iri));
  const label = ordered.length ? getGraphLabel(graph.node(ordered[0])) : '';
  if (label) {
    heading.textContent = label;
    setTitle();
  }

  sanitizeInsertAdjacentHTML(node, 'beforeend', ordered.map((subject, index) => subjectHTML(graph, subject, url, index)).join('') || `<p data-i18n="resource.empty">${t('resource.empty')}</p>`);
}
