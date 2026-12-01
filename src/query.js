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

// SPARQL over the user's data: sent to a SPARQL endpoint when the storage has one, otherwise run in the browser over index documents
import { QueryEngine } from '@comunica/query-sparql-rdfjs';
import { RdfStore } from 'rdf-stores';
import Config from './config.js';
import { getTypeRegistrations } from './activity.js';
import { getLinkRelation, getResourceGraph, getResourceOnlyRDF } from './graph.js';
import { DocumentClass, PeopleRoles } from './searchIndex.js';
import { getDeviceStorageItem, setDeviceStorageItem } from './storage.js';
import { isJWE } from './crypto.js';
import { forceTrailingSlash, stripFragmentFromString } from './uri.js';
import { turtleString } from './util.js';

const ns = Config.ns;
const SDEndpoint = 'http://www.w3.org/ns/sparql-service-description#endpoint';
const TagSeparator = '\u001f';
const PairSeparator = '\u001e';
// How many index entries are matched against text in the browser
const CandidateLimit = 500;
// Annotation texts kept on this device, by annotation, for this long
const TextsKey = 'DO.SearchTexts';
const TextsFreshFor = 24 * 60 * 60 * 1000;
const TextsKeptFor = 7 * 24 * 60 * 60 * 1000;
const ReadConcurrency = 6;

let engine;
// Index documents as read, by URL, until the cache is cleared
const indexQuads = new Map();
let indexStore;

if (typeof window !== 'undefined') {
  window.addEventListener('dokieli:index-changed', e => invalidateQueryCache(e.detail?.url));
}

function getEngine() {
  engine ||= new QueryEngine();
  return engine;
}

// Signed in requests go through the session, so private data can be read
function queryFetch(input, init) {
  const session = Config['Session'];
  return session?.isActive ? session.authFetch(new Request(input, init)) : fetch(input, init);
}

// SPARQL 1.1 Protocol: the query in the body, results as SPARQL JSON
async function selectFromEndpoint(query, endpoint) {
  const response = await queryFetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/sparql-query', 'Accept': 'application/sparql-results+json' },
    body: query
  });
  if (!response.ok) {
    const error = new Error(`${response.status} ${response.statusText}`);
    error.status = response.status;
    throw error;
  }
  const json = await response.json();
  return (json.results?.bindings || []).map(binding => Object.fromEntries(Object.entries(binding).map(([variable, term]) => [variable, term.value])));
}

// Read with dokieli's own fetching and parsing; a document that cannot be read is left out
async function getIndexQuads(url) {
  if (!indexQuads.has(url)) {
    indexQuads.set(url, getResourceOnlyRDF(url, { noCache: true })
      .then(({ graph: g }) => Array.from(g?.dataset || []))
      .catch(e => {
        console.log(url + ': index could not be read', e);
        indexQuads.delete(url);
        return [];
      }));
  }
  return indexQuads.get(url);
}

// Sources are index document URLs, RDF/JS datasets, or { type: 'sparql', value: endpoint }; resolves an array of plain objects keyed by variable name
export async function selectQuery(query, sources) {
  if (!sources?.length) return [];
  const endpoint = sources.find(source => source?.type === 'sparql');
  if (endpoint) return selectFromEndpoint(query, endpoint.value);

  const store = await getStore(sources);
  const bindingsStream = await getEngine().queryBindings(query, { sources: [store] });
  const bindings = await bindingsStream.toArray();
  return bindings.map(binding => Object.fromEntries(Array.from(binding, ([variable, term]) => [variable.value, term.value])));
}

function createStore(lists) {
  const store = RdfStore.createDefault();
  lists.forEach(list => list.forEach(quad => store.addQuad(quad)));
  return store;
}

async function getStore(sources) {
  const urls = sources.filter(source => typeof source === 'string');
  const datasets = sources.filter(source => typeof source !== 'string').map(dataset => Array.from(dataset));
  if (datasets.length) return createStore([...await Promise.all(urls.map(getIndexQuads)), ...datasets]);

  const key = [...urls].sort().join(' ');
  if (indexStore?.key !== key) {
    const current = { key };
    current.store = Promise.all(urls.map(getIndexQuads)).then(lists => {
      if (indexStore === current && !urls.every(url => indexQuads.has(url))) indexStore = undefined;
      return createStore(lists);
    });
    indexStore = current;
  }
  return indexStore.store;
}

// Index documents change as the user saves; without a URL every one is read again
export function invalidateQueryCache(url) {
  if (url) indexQuads.delete(url);
  else indexQuads.clear();
  indexStore = undefined;
}

// The storage description may give a SPARQL endpoint, with void:sparqlEndpoint or sd:endpoint
const endpoints = new Map();
export function getSPARQLEndpoint(storageURL = Config.User.Storage?.[0]) {
  if (!storageURL) return Promise.resolve();
  storageURL = forceTrailingSlash(storageURL);
  if (!endpoints.has(storageURL)) {
    endpoints.set(storageURL, (async () => {
      const [description] = await getLinkRelation(ns.solid.storageDescription.value, storageURL);
      if (!description) return;
      const { graph: g } = await getResourceGraph(new URL(description, storageURL).href);
      const quad = Array.from(g?.dataset || []).find(q => [ns.void.sparqlEndpoint.value, SDEndpoint].includes(q.predicate.value) && q.object.termType === 'NamedNode');
      return quad?.object.value;
    })().catch(() => undefined));
  }
  return endpoints.get(storageURL);
}

// The user's annotation indexes, public and private, and their documents index
export function getIndexSources() {
  const typeIndex = Config.User.TypeIndex;
  return [...new Set([
    ...['public', 'private'].flatMap(kind => getTypeRegistrations(typeIndex, kind, ns.oa.Annotation.value, ns.solid.instance.value)),
    ...getTypeRegistrations(typeIndex, 'private', DocumentClass, ns.solid.instance.value)
  ])];
}

export async function getSearchSources() {
  const endpoint = await getSPARQLEndpoint();
  return endpoint ? [{ type: 'sparql', value: endpoint }] : getIndexSources();
}

// Matches index entries and the documents and annotations themselves, so the same query runs over an endpoint
export function buildSearchQuery({ text, types = ['document', 'annotation'], from, to, author, tags = [], within, limit = 50 } = {}) {
  const lower = value => `LCASE(${turtleString(value)})`;
  const filters = [];

  if (text?.trim()) {
    const q = lower(text.trim());
    filters.push(`(CONTAINS(LCASE(CONCAT(COALESCE(?title, ""), " ", COALESCE(?text, ""), " ", STR(?item))), ${q}) || EXISTS { ?item schema:keywords ?k . FILTER(CONTAINS(LCASE(STR(?k)), ${q})) })`);
  }
  // Every tag, each matched whole, ignoring case
  tags.map(tag => tag.trim()).filter(Boolean).forEach(tag => filters.push(`EXISTS { ?item schema:keywords ?t . FILTER(LCASE(STR(?t)) = ${lower(tag)}) }`));
  if (/^https?:\/\/[^\s<>"{}|\\^`]+$/.test(within || '')) filters.push(`STRSTARTS(STR(?item), ${turtleString(within)})`);
  if (from && !isNaN(Date.parse(from))) filters.push(`?date >= "${new Date(from).toISOString()}"^^xsd:dateTime`);
  if (to && !isNaN(Date.parse(to))) filters.push(`?date <= "${new Date(to).toISOString()}"^^xsd:dateTime`);
  if (/^https?:\/\/[^\s<>"{}|\\^`]+$/.test(author || '')) filters.push(`?creator = <${author}>`);

  const branches = [];
  if (types.includes('document')) {
    branches.push(`{ ?item a schema:CreativeWork . BIND("document" AS ?type)
      OPTIONAL { ?item dcterms:title ?dt } OPTIONAL { ?item schema:name ?sn }
      OPTIONAL { ?item dcterms:modified ?dm } OPTIONAL { ?item schema:dateModified ?sm }
      BIND(COALESCE(?dt, ?sn) AS ?title) BIND(COALESCE(?dm, ?sm) AS ?date) }`);
  }
  if (types.includes('annotation')) {
    branches.push(`{ ?item a oa:Annotation . BIND("annotation" AS ?type)
      OPTIONAL { ?item oa:hasTarget ?target }
      OPTIONAL { ?item oa:motivatedBy ?motivation }
      OPTIONAL { ?item oa:hasBody/rdf:value ?bv }
      OPTIONAL { ?item dcterms:created ?dc } OPTIONAL { ?item as:published ?ap }
      BIND(?bv AS ?body) BIND(COALESCE(?dc, ?ap) AS ?date) }`);
  }
  if (!branches.length) return;

  // Each role as "IRI<RS>name" pairs; IF keeps an unbound person from making the whole list an error
  const peopleWhere = PeopleRoles.map(role => `OPTIONAL { ?item schema:${role} ?${role} . OPTIONAL { ?${role} schema:name ?${role}Name } }`).join('\n  ');
  const peopleSelect = PeopleRoles.map(role => `(GROUP_CONCAT(DISTINCT IF(BOUND(?${role}), CONCAT(STR(?${role}), "${PairSeparator}", COALESCE(STR(?${role}Name), "")), ""); separator="${TagSeparator}") AS ?${role}s)`).join(' ');

  return `PREFIX as: <${ns.as('').value}>
PREFIX dcterms: <${ns.dcterms('').value}>
PREFIX oa: <${ns.oa('').value}>
PREFIX rdf: <${ns.rdf('').value}>
PREFIX schema: <${ns.schema('').value}>
PREFIX xsd: <${ns.xsd('').value}>
SELECT ?item (SAMPLE(?type) AS ?kind) (SAMPLE(?title) AS ?name) (SAMPLE(?text) AS ?summary) (MAX(?date) AS ?datetime) (SAMPLE(?target) AS ?about) (SAMPLE(?creator) AS ?author) (SAMPLE(?motivation) AS ?motivatedBy) (GROUP_CONCAT(DISTINCT STR(?tg); separator="${TagSeparator}") AS ?tags) ${peopleSelect}
WHERE {
  ${branches.join('\n  UNION\n  ')}
  OPTIONAL { ?item dcterms:description ?description }
  OPTIONAL { ?item dcterms:creator ?creator }
  OPTIONAL { ?item schema:keywords ?tg }
  ${peopleWhere}
  BIND(COALESCE(?description, ?body) AS ?text)
  ${filters.length ? `FILTER(${filters.join(' && ')})` : ''}
}
GROUP BY ?item
ORDER BY DESC(?datetime)
LIMIT ${Math.max(1, Math.min(500, parseInt(limit, 10) || 50))}`;
}

function toResult(row) {
  return {
    iri: row.item,
    kind: row.kind,
    title: row.name,
    text: row.summary,
    datetime: row.datetime,
    target: row.about,
    creator: row.author,
    motivation: row.motivatedBy,
    tags: row.tags ? row.tags.split(TagSeparator).filter(Boolean) : [],
    // e.g., { editor: [{ uri, name }], author: [], contributor: [] }
    people: Object.fromEntries(PeopleRoles.map(role => [role, (row[`${role}s`] || '').split(TagSeparator).filter(Boolean).map(pair => {
      const [uri, name] = pair.split(PairSeparator);
      return { uri, name: name || undefined };
    })]))
  };
}

const plainText = value => (value && !isJWE(value)) ? value.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : '';

// The comment, quoted text, tags and date, from the annotation's own statements, since older index entries may not have them; encrypted text is left out
function getAnnotationDetails(iri, quads) {
  const values = (subject, predicate) => quads.filter(q => q.subject.value === subject && q.predicate.value === predicate).map(q => q.object);
  const motivation = values(iri, ns.oa.motivatedBy.value)[0]?.value;
  const isTag = body => motivation === ns.oa.tagging.value || values(body.value, ns.oa.hasPurpose.value).some(purpose => purpose.value === ns.oa.tagging.value);
  const bodyValues = body => body.termType === 'Literal' ? [body.value] : values(body.value, ns.rdf.value.value).map(v => v.value);
  const bodies = values(iri, ns.oa.hasBody.value);
  const text = [
    ...bodies.filter(body => !isTag(body)).flatMap(bodyValues),
    ...values(iri, ns.oa.bodyValue.value).map(v => v.value)
  ].map(plainText).filter(Boolean).join(' ');
  const tags = bodies.filter(isTag).flatMap(bodyValues).map(plainText).filter(Boolean);
  const quote = quads.filter(q => q.predicate.value === ns.oa.exact.value).map(q => plainText(q.object.value)).filter(Boolean).join(' ');
  const created = (values(iri, ns.dcterms.created.value)[0] || values(iri, ns.as.published.value)[0])?.value;
  return { text, quote, tags, created };
}

// Reads annotations that are not on this device, are older than a day, or were kept before tags were, a few at a time
async function getAnnotationDetailsList(iris) {
  const stored = await getDeviceStorageItem(TextsKey).catch(() => undefined);
  const cache = stored?.user === Config.User.IRI ? stored : { user: Config.User.IRI, items: {} };
  const now = Date.now();
  const missing = iris.filter(iri => !(cache.items[iri]?.tags && now - cache.items[iri].at < TextsFreshFor));

  for (let i = 0; i < missing.length; i += ReadConcurrency) {
    await Promise.all(missing.slice(i, i + ReadConcurrency).map(async iri => {
      try {
        const { graph: g } = await getResourceOnlyRDF(stripFragmentFromString(iri));
        cache.items[iri] = { ...getAnnotationDetails(iri, Array.from(g?.dataset || [])), at: now };
      }
      catch (e) {
        // Unreadable now, e.g., offline; an older copy is still used
      }
    }));
  }

  if (missing.length) {
    Object.keys(cache.items).forEach(iri => { if (now - cache.items[iri].at > TextsKeptFor) delete cache.items[iri]; });
    setDeviceStorageItem(TextsKey, cache).catch(() => {});
  }
  return cache.items;
}

async function addAnnotationDetails(results) {
  const details = await getAnnotationDetailsList(results.filter(r => r.kind === 'annotation').map(r => r.iri));
  results.forEach(r => {
    const d = r.kind === 'annotation' && details[r.iri];
    if (!d) return;
    r.text ||= d.text;
    r.quote = d.quote;
    r.tags = [...new Set([...r.tags, ...(d.tags || [])])];
    r.datetime ||= d.created;
  });
  return results;
}

const matchesText = (result, q) => [result.title, result.text, result.quote, result.iri, result.target, ...result.tags].some(value => value?.toLowerCase().includes(q));
const matchesTags = (result, tags) => tags.every(tag => result.tags.some(t => t.toLowerCase() === tag));
const inRange = (result, from, to) => {
  const time = Date.parse(result.datetime || '');
  if (isNaN(time)) return !from && !to;
  return (!from || time >= Date.parse(from)) && (!to || time <= Date.parse(to));
};

// Results as { iri, kind, title, text, quote, datetime, target, creator, motivation, tags, people }
// An endpoint filters itself; index entries only point to things, so text, tag and date are matched here, with each annotation's details read from the annotation
export async function search(options = {}) {
  const sources = options.sources || await getSearchSources();
  if (!sources.length) return [];
  const limit = options.limit || 50;
  const text = options.text?.trim().toLowerCase();
  const tags = (options.tags || []).map(tag => tag.trim().toLowerCase()).filter(Boolean);
  const { from, to } = options;

  if (sources.some(source => source?.type === 'sparql')) {
    const query = buildSearchQuery(options);
    return query ? (await selectQuery(query, sources)).map(toResult) : [];
  }

  const filtering = !!(text || tags.length || from || to);
  const query = buildSearchQuery({ ...options, text: undefined, tags: undefined, from: undefined, to: undefined, limit: filtering ? CandidateLimit : limit });
  if (!query) return [];
  const candidates = await addAnnotationDetails((await selectQuery(query, sources)).map(toResult));
  if (!filtering) return candidates;
  return candidates
    .filter(result => (!text || matchesText(result, text)) && (!tags.length || matchesTags(result, tags)) && inRange(result, from, to))
    .sort((a, b) => (b.datetime || '').localeCompare(a.datetime || ''))
    .slice(0, limit);
}
