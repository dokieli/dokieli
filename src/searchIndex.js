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

// An index of the user's documents for search and the workspace, in their storage and readable by them only
import Config from './config.js';
import { getTypeRegistrations, addTypeRegistration } from './activity.js';
import rdf from 'rdf-ext';
import { getResourceOnlyRDF, getGraphFromData } from './graph.js';
import { getGraphContributorsRole } from './doc.js';
import { getDeviceStorageItem, setDeviceStorageItem } from './storage.js';
import { ensureSettingsDocument } from './wac.js';
import { forceTrailingSlash, stripFragmentFromString } from './uri.js';
import { notifyIndexChanged, turtleString } from './util.js';

const ns = Config.ns;
export const DocumentClass = ns.schema.CreativeWork.value;
const IndexedKey = 'DO.DocumentIndex';
// Who made a document, in the order results show them: editors, else authors, else contributors
export const PeopleRoles = ['editor', 'author', 'contributor'];
// A document saved again keeps its entry for this long unless its title, people or template changed
const RefreshAfter = 5 * 60 * 1000;

let entries;
let writes = Promise.resolve();

export function getDocumentIndexURL() {
  return getTypeRegistrations(Config.User.TypeIndex, 'private', DocumentClass, ns.solid.instance.value)[0];
}

export function isSafeIRI(iri) {
  return typeof iri === 'string' && /^https?:\/\/[^\s<>"{}|\\^`]+$/.test(iri);
}

// Only documents in the user's own storage are listed
function isOwnDocument(url) {
  return isSafeIRI(url) && (Config.User.Storage || []).some(root => url.startsWith(forceTrailingSlash(root)));
}

async function ensureDocumentIndex() {
  const linked = getDocumentIndexURL();
  if (linked) return linked;
  const root = Config.User.Storage?.[0];
  if (!root) return;
  const url = forceTrailingSlash(root) + 'settings/documents.ttl';
  await ensureSettingsDocument(url, '', false);
  await addTypeRegistration('private', ns.solid.instance.value, url, DocumentClass);
  return url;
}

function termToTurtle(term) {
  if (term.termType === 'NamedNode') return `<${term.value}>`;
  if (term.language) return `${turtleString(term.value)}@${term.language}`;
  if (term.datatype && term.datatype.value !== ns.xsd.string.value) return `${turtleString(term.value)}^^<${term.datatype.value}>`;
  return turtleString(term.value);
}

// The statements about each document as written, so an entry can be replaced with one PATCH
async function getEntries(indexURL, { refresh } = {}) {
  if (entries && !refresh) return entries;
  entries = new Map();
  try {
    const { graph: g } = await getResourceOnlyRDF(indexURL, { noCache: true });
    Array.from(g?.dataset || []).forEach(q => {
      if (q.subject.termType !== 'NamedNode' || q.object.termType === 'BlankNode') return;
      const statements = entries.get(q.subject.value) || [];
      statements.push(`<${q.subject.value}> <${q.predicate.value}> ${termToTurtle(q.object)} .\n`);
      entries.set(q.subject.value, statements);
    });
  }
  catch (e) {
    // A new index is empty
  }
  return entries;
}

// Pointers with the title and the people, like the annotation index keeps the target; the content stays in the document
function entryStatements({ url, title, modified, format, people = {}, types = [] }) {
  const s = `<${url}>`;
  const statements = [`${s} a <${DocumentClass}> .\n`, ...types.filter(type => type in Config.ResourceType).map(type => `${s} a <${type}> .\n`)];
  if (title?.trim()) statements.push(`${s} <${ns.dcterms.title.value}> ${turtleString(title.trim())} .\n`);
  PeopleRoles.forEach(role => (people[role] || []).forEach(person => {
    if (isSafeIRI(person.uri)) statements.push(`${s} <${ns.schema[role].value}> <${person.uri}> .\n`);
  }));
  if (modified && !isNaN(Date.parse(modified))) statements.push(`${s} <${ns.dcterms.modified.value}> "${new Date(modified).toISOString()}"^^<${ns.xsd.dateTime.value}> .\n`);
  if (isSafeIRI(Config.User.IRI)) statements.push(`${s} <${ns.dcterms.creator.value}> <${Config.User.IRI}> .\n`);
  if (format) statements.push(`${s} <${ns.dcterms.format.value}> ${turtleString(format)} .\n`);
  return statements;
}

// One write at a time, none where an endpoint indexes the storage; a PATCH that no longer matches the index reads it again and retries once
function queueWrite(write) {
  writes = writes.catch(() => {}).then(async () => {
    const { hasSPARQLEndpoint } = await import('./query.js');
    if (await hasSPARQLEndpoint()) return;
    const indexURL = await ensureDocumentIndex();
    if (!indexURL) return;
    try {
      await write(indexURL, await getEntries(indexURL));
    }
    catch (e) {
      if (![409, 422].includes(e?.status)) throw e;
      await write(indexURL, await getEntries(indexURL, { refresh: true }));
    }
  });
  return writes;
}

// Adds or replaces entries for documents, e.g., [{ url, title, modified }]; with onlyNew, listed documents are kept as they are
export function addToDocumentIndex(items, { onlyNew = false } = {}) {
  items = items.filter(item => isOwnDocument(item.url));
  if (!items.length || !Config.User.IRI) return Promise.resolve();

  return queueWrite(async (indexURL, current) => {
    const remove = [];
    const insert = [];
    const changed = [];
    items.forEach(item => {
      const before = current.get(item.url) || [];
      if (onlyNew && before.length) return;
      const after = entryStatements(item);
      if (before.length === after.length && after.every(statement => before.includes(statement))) return;
      remove.push(...before);
      insert.push(...after);
      changed.push([item.url, after]);
    });

    // A person's name is kept once, under their own IRI, and replaced when it changes
    const names = new Map();
    items.forEach(item => PeopleRoles.forEach(role => (item.people?.[role] || []).forEach(person => {
      if (isSafeIRI(person.uri) && person.name?.trim()) names.set(person.uri, person.name.trim());
    })));
    names.forEach((name, uri) => {
      const statements = current.get(uri) || [];
      const before = statements.filter(statement => statement.startsWith(`<${uri}> <${ns.schema.name.value}> `));
      const after = `<${uri}> <${ns.schema.name.value}> ${turtleString(name)} .\n`;
      if (before.length === 1 && before[0] === after) return;
      remove.push(...before);
      insert.push(after);
      changed.push([uri, [...statements.filter(statement => !before.includes(statement)), after]]);
    });
    if (!insert.length) return;

    await Config.Storage.patchWithConneg(indexURL, { delete: remove.join('') || undefined, insert: insert.join('') });
    notifyIndexChanged(indexURL);
    changed.forEach(([url, after]) => current.set(url, after));
  });
}

export function removeFromDocumentIndex(url) {
  url = stripFragmentFromString(url);
  if (!isOwnDocument(url) || !getDocumentIndexURL()) return Promise.resolve();
  return queueWrite(async (indexURL, current) => {
    const before = current.get(url);
    if (!before?.length) return;
    await Config.Storage.patchWithConneg(indexURL, { delete: before.join('') });
    notifyIndexChanged(indexURL);
    current.delete(url);
  });
}

// Editors, authors and contributors with their names, and the document's types, from its own statements
async function getDocumentDetails(url, html) {
  try {
    const g = await getGraphFromData(html, { contentType: 'text/html', subjectURI: url });
    const node = g.node(rdf.namedNode(url));
    return {
      people: Object.fromEntries(PeopleRoles.map(role => [role, (getGraphContributorsRole(node, { role }) || []).filter(person => isSafeIRI(person.uri)).map(({ uri, name }) => ({ uri, name }))])),
      types: node.out(ns.rdf.type).values.filter(type => type in Config.ResourceType)
    };
  }
  catch (e) {
    return {};
  }
}

function getTitle(html, format) {
  if (format === 'text/markdown') return (html.match(/^#\s+(.+)$/m)?.[1] || '').trim();
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return (doc.querySelector('main h1, article h1, h1')?.textContent || doc.title || '').replace(/\s+/g, ' ').trim();
}

// After a document is saved to the user's storage; repeated saves only write when the title, people or template changed, or five minutes later
export async function indexSavedDocument(url, html, { format = 'text/html' } = {}) {
  url = stripFragmentFromString(url);
  if (!isOwnDocument(url) || typeof html !== 'string') return;

  const title = getTitle(html, format);
  const { people = {}, types = [] } = format === 'text/markdown' ? {} : await getDocumentDetails(url, html);
  const peopleKey = JSON.stringify({ people, types });
  const stored = await getDeviceStorageItem(IndexedKey);
  const indexed = stored?.user === Config.User.IRI ? stored : { user: Config.User.IRI, documents: {} };
  const last = indexed.documents[url];
  if (last && last.title === title && last.people === peopleKey && Date.now() - last.at < RefreshAfter) return;

  const modified = new Date().toISOString();
  await addToDocumentIndex([{ url, title, modified, format, people, types }]);
  indexed.documents[url] = { title, people: peopleKey, at: Date.now() };
  await setDeviceStorageItem(IndexedKey, indexed);
}
