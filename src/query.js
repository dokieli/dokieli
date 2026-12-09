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

// Search over the user's data: sent to a SPARQL endpoint when the storage has one, otherwise matched in the browser over index documents
import rdf from 'rdf-ext';
import Config from './config.js';
import { getTypeRegistrations } from './activity.js';
import { getLinkRelation, getResourceGraph, getResourceOnlyRDF } from './graph.js';
import { getGraphContributorsRole } from './doc.js';
import { DocumentClass, PeopleRoles, isSafeIRI } from './searchIndex.js';
import { getDeviceStorageItem, setDeviceStorageItem } from './storage.js';
import { isJWE } from './crypto.js';
import { forceTrailingSlash, getPathURL, stripFragmentFromString } from './uri.js';
import { turtleString } from './util.js';

const ns = Config.ns;
const SDEndpoint = 'http://www.w3.org/ns/sparql-service-description#endpoint';
const MaxGetURLLength = 8000;
const TagSeparator = '\u001f';
const PairSeparator = '\u001e';
// How many index entries are matched against text in the browser
const CandidateLimit = 500;
// Annotation texts kept on this device, by annotation, for this long
const TextsKey = 'DO.SearchTexts';
const TextsFreshFor = 24 * 60 * 60 * 1000;
const TextsKeptFor = 7 * 24 * 60 * 60 * 1000;
const ReadConcurrency = 6;

const refusedEndpoints = new Set();

// Index documents as read, by URL, until the cache is cleared
const indexQuads = new Map();
let indexGraph;

if (typeof window !== 'undefined') {
  window.addEventListener('dokieli:index-changed', e => invalidateQueryCache(e.detail?.url));
}

// Signed in requests go through the session, so private data can be read
function queryFetch(input, init) {
  const session = Config['Session'];
  return session?.isActive ? session.authFetch(new Request(input, init)) : fetch(input, init);
}

// SPARQL 1.1 Protocol: the query in the body, results as SPARQL JSON
async function requestEndpoint(query, endpoint) {
  query = query.replace(/\s+/g, ' ').trim();
  const url = `${endpoint}${endpoint.includes('?') ? '&' : '?'}query=${encodeURIComponent(query)}`;
  const accept = { 'Accept': 'application/sparql-results+json' };
  const response = url.length <= MaxGetURLLength
    ? await queryFetch(url, { headers: accept })
    : await queryFetch(endpoint, { method: 'POST', headers: { ...accept, 'Content-Type': 'application/sparql-query' }, body: query });
  if (!response.ok) {
    if ([401, 403, 404, 405].includes(response.status)) refusedEndpoints.add(endpoint);
    const error = new Error(`${response.status} ${response.statusText}`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

async function selectFromEndpoint(query, endpoint) {
  const json = await requestEndpoint(query, endpoint);
  return (json.results?.bindings || []).map(binding => Object.fromEntries(Object.entries(binding).map(([variable, term]) => [variable, term.value])));
}

const graphModes = new Map();
function getGraphMode(endpoint) {
  if (!graphModes.has(endpoint)) {
    graphModes.set(endpoint, requestEndpoint('ASK { ?s ?p ?o }', endpoint).then(json => (json.boolean ? 'default' : 'named')).catch(() => 'any'));
  }
  return graphModes.get(endpoint);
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

function graphFromQuads(lists) {
  const dataset = rdf.dataset();
  lists.forEach(list => list.forEach(quad => dataset.add(quad)));
  return rdf.grapoi({ dataset });
}

async function getIndexGraph(sources) {
  const urls = sources.filter(source => typeof source === 'string');
  const datasets = sources.filter(source => typeof source !== 'string' && source?.type !== 'sparql').map(dataset => Array.from(dataset));
  if (datasets.length) return graphFromQuads([...await Promise.all(urls.map(getIndexQuads)), ...datasets]);

  const key = [...urls].sort().join(' ');
  if (indexGraph?.key !== key) {
    const current = { key };
    current.graph = Promise.all(urls.map(getIndexQuads)).then(lists => {
      // Drop the cache if a source failed to load, so the next search retries it
      if (indexGraph === current && !urls.every(url => indexQuads.has(url))) indexGraph = undefined;
      return graphFromQuads(lists);
    });
    indexGraph = current;
  }
  return indexGraph.graph;
}

function firstValue(node, ...predicates) {
  for (const predicate of predicates) {
    const value = node.out(predicate).values[0];
    if (value !== undefined) return value;
  }
}

function getItemPeople(node) {
  return Object.fromEntries(PeopleRoles.map(role => {
    const people = getGraphContributorsRole(node, { role }) || [];
    return [role, people.map(({ uri, name }) => ({ uri, name }))];
  }));
}

function documentResult(node, iri) {
  return {
    iri,
    kind: 'document',
    title: firstValue(node, ns.dcterms.title, ns.schema.name),
    text: node.out(ns.dcterms.description).values[0],
    datetime: firstValue(node, ns.dcterms.modified, ns.schema.dateModified),
    creator: node.out(ns.dcterms.creator).values[0],
    tags: node.out(ns.schema.keywords).values,
    types: node.out(ns.rdf.type).values,
    people: getItemPeople(node)
  };
}

function annotationResult(node, iri) {
  return {
    iri,
    kind: 'annotation',
    text: node.out(ns.dcterms.description).values[0] || node.out(ns.oa.hasBody).out(ns.rdf.value).values[0],
    datetime: firstValue(node, ns.dcterms.created, ns.as.published),
    target: node.out(ns.oa.hasTarget).values[0],
    creator: node.out(ns.dcterms.creator).values[0],
    tags: node.out(ns.schema.keywords).values,
    people: getItemPeople(node)
  };
}

function subjectsOfType(g, type) {
  const subjects = new Set();
  for (const quad of g.dataset.match(null, ns.rdf.type, type)) {
    if (quad.subject.termType === 'NamedNode') subjects.add(quad.subject.value);
  }
  return subjects;
}

async function selectLocal(options, sources) {
  const g = await getIndexGraph(sources);
  if (!g) return [];

  const types = options.types || ['document', 'annotation'];
  const within = isSafeIRI(options.within) ? options.within : undefined;
  const template = isSafeIRI(options.template) ? options.template : undefined;
  const author = options.author?.trim();
  const byAuthor = result => [{ uri: result.creator }, ...(result.people.author || [])].some(person => isSafeIRI(author)
    ? person.uri === author
    : [person.uri, person.name].some(value => value?.toLowerCase().includes(author.toLowerCase())));

  const results = [];
  if (types.includes('document')) {
    for (const iri of subjectsOfType(g, rdf.namedNode(DocumentClass))) {
      results.push(documentResult(g.node(rdf.namedNode(iri)), iri));
    }
  }
  if (types.includes('annotation')) {
    for (const iri of subjectsOfType(g, ns.oa.Annotation)) {
      results.push(annotationResult(g.node(rdf.namedNode(iri)), iri));
    }
  }

  const limit = Math.max(1, Math.min(500, parseInt(options.limit, 10) || 50));
  return results
    .filter(result => (!within || result.iri.startsWith(within)) && (!template || result.types?.includes(template)) && (!author || byAuthor(result)))
    .sort((a, b) => (b.datetime || '').localeCompare(a.datetime || ''))
    .slice(0, limit);
}

// Index documents change as the user saves; without a URL every one is read again
export function invalidateQueryCache(url) {
  if (url) indexQuads.delete(url);
  else {
    indexQuads.clear();
    graphModes.clear();
  }
  indexGraph = undefined;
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

export async function hasSPARQLEndpoint(storageURL) {
  const endpoint = await getSPARQLEndpoint(storageURL);
  return !!endpoint && !refusedEndpoints.has(endpoint);
}

export async function getSearchSources() {
  const endpoint = await getSPARQLEndpoint();
  return endpoint && !refusedEndpoints.has(endpoint) ? [{ type: 'sparql', value: endpoint }] : getIndexSources();
}

function inGraphs(pattern, mode, graph = 'g') {
  if (mode === 'default') return `{ ${pattern} }`;
  if (mode === 'named') return `{ GRAPH ?${graph} { ${pattern} } }`;
  return `{ { ${pattern} } UNION { GRAPH ?${graph} { ${pattern} } } }`;
}

const PrefixNames = ['as', 'dcelements', 'dcterms', 'foaf', 'ldp', 'oa', 'prov', 'pso', 'rdf', 'rdfs', 'schema', 'skos', 'vcard', 'xsd'];

function withPrefixes(query) {
  const used = PrefixNames.filter(prefix => query.includes(`${prefix}:`));
  return used.map(prefix => `PREFIX ${prefix}: <${ns[prefix]('').value}>\n`).join('') + query;
}

// Groups in order of preference; the properties in a group are equals
const Properties = {
  title: [['schema:name', 'dcterms:title', 'dcelements:title'], ['as:name', 'skos:prefLabel'], ['foaf:name', 'vcard:fn', 'rdfs:label']],
  description: [['schema:description', 'dcterms:description', 'dcelements:description'], ['as:summary', 'skos:definition']],
  date: [['schema:dateModified', 'as:updated', 'dcterms:modified'], ['schema:datePublished', 'as:published', 'dcterms:issued'], ['schema:dateCreated', 'dcterms:created'], ['dcterms:date', 'prov:generatedAtTime']],
  created: [['dcterms:created', 'schema:dateCreated'], ['as:published']],
  creator: [['schema:creator', 'dcterms:creator'], ['schema:author', 'as:author']]
};

const Paths = {
  bodyText: 'oa:hasBody/rdf:value|oa:bodyValue|oa:hasBody',
  quote: 'oa:hasTarget/(oa:hasSelector|oa:refinedBy|oa:hasStartSelector|oa:hasEndSelector)*/oa:exact'
};

const HTMLResource = '<http://www.w3.org/ns/iana/media-types/text/html#Resource>';

const anyOf = groups => groups.flat().join('|');

const inBraces = pattern => `{ ${pattern} }`;

// Each OPTIONAL has to stand where its subject is already bound, so `place` says which graphs it reads
function firstOf(subject, groups, variable, place = inBraces) {
  const perGroup = groups.map((group, i) => `OPTIONAL ${place(`${subject} ${group.join('|')} ?${variable}${i}`)}`);
  const inOrder = groups.map((_, i) => `?${variable}${i}`);
  return `${perGroup.join(' ')} BIND(COALESCE(${inOrder.join(', ')}) AS ?${variable})`;
}

const optional = (pattern, place = inBraces) => `OPTIONAL ${place(pattern)}`;
const exists = (pattern, filter) => `EXISTS { ${pattern}${filter ? ` FILTER(${filter})` : ''} }`;
const startsWith = (variable, iri) => `STRSTARTS(STR(${variable}), ${turtleString(iri)})`;
const lowercase = value => `LCASE(${turtleString(value)})`;
const withoutMarkup = variable => `REPLACE(REPLACE(STR(${variable}), "<[^>]*>", " "), "\\\\s+", " ")`;
const withoutQueryAndFragment = variable => `REPLACE(STR(${variable}), "[?#].*$", "")`;
const limitOf = (limit, fallback) => Math.max(1, Math.min(500, parseInt(limit, 10) || fallback));

function tagOf(variable) {
  const keyword = `{ ?item schema:keywords ?${variable} }`;
  const taggingBody = `{ ?item oa:hasBody ?${variable}Body . ?${variable}Body oa:hasPurpose oa:tagging ; rdf:value ?${variable} }`;
  const taggingAnnotation = `{ ?item oa:motivatedBy oa:tagging ; oa:hasBody/rdf:value ?${variable} }`;
  return [keyword, taggingBody, taggingAnnotation].join(' UNION ');
}

function targetOf(subject, variable) {
  return `${subject} oa:hasTarget ?${variable}Ref . OPTIONAL { ?${variable}Ref oa:hasSource ?${variable}Source } BIND(COALESCE(?${variable}Source, ?${variable}Ref) AS ?${variable})`;
}

const unavailable = (endpoint, cause) => Object.assign(new Error(`${endpoint}: ${cause.message}`, { cause }), { unavailable: true });

// Null means the indexes are read instead; a failing endpoint throws
async function selectFromStorageEndpoint(buildQuery, storage = Config.User.Storage?.[0]) {
  const endpoint = await getSPARQLEndpoint(storage);
  if (!endpoint || refusedEndpoints.has(endpoint)) return null;
  try {
    return await selectFromEndpoint(buildQuery(await getGraphMode(endpoint)), endpoint);
  }
  catch (e) {
    if (refusedEndpoints.has(endpoint)) return null;
    throw unavailable(endpoint, e);
  }
}

export async function selectRecentDocuments(limit) {
  const storage = Config.User.Storage?.[0];
  if (!storage) return null;

  const htmlDocument = `?container ldp:contains ?doc . ?doc a ${HTMLResource} . OPTIONAL { ?doc dcterms:modified ?date }`;
  const status = '?part pso:withStatus ?withStatus';
  const abstract = '?abstractOf schema:abstract ?abstract';

  // The inner SELECT finds the newest documents; titles, types and the abstract or description are then read for those alone
  const rows = await selectFromStorageEndpoint(mode => {
    const inDocumentGraphs = pattern => inGraphs(pattern, mode, 'gt');
    return withPrefixes(`
SELECT ?doc ?modified (SAMPLE(?name) AS ?title) (SAMPLE(SUBSTR(STR(COALESCE(?abstract, ?description)), 1, 4000)) AS ?summary) (GROUP_CONCAT(DISTINCT STR(?type); separator="${TagSeparator}") AS ?types) (SAMPLE(?withStatus) AS ?status)
WHERE {
  {
    SELECT ?doc (MAX(STR(?date)) AS ?modified)
    WHERE {
      ${inGraphs(htmlDocument, mode, 'gc')}
      FILTER(${startsWith('?doc', forceTrailingSlash(storage))})
    }
    GROUP BY ?doc
    ORDER BY DESC(?modified)
    LIMIT ${limitOf(limit, 4)}
  }
  ${firstOf('?doc', Properties.title, 'name', inDocumentGraphs)}
  ${firstOf('?doc', Properties.description, 'description', inDocumentGraphs)}
  ${optional('?doc a ?type', inDocumentGraphs)}
  OPTIONAL { ${inGraphs(abstract, mode, 'gt')} FILTER(STRSTARTS(STR(?abstractOf), STR(?doc))) }
  OPTIONAL { ${inGraphs(status, mode, 'gs')} FILTER(STRSTARTS(STR(?part), STR(?doc))) }
}
GROUP BY ?doc ?modified
ORDER BY DESC(?modified)`);
  });

  return rows && rows.map(row => ({
    iri: row.doc,
    modified: row.modified || '',
    title: row.title,
    summary: previewOf(row.summary),
    types: row.types ? row.types.split(TagSeparator).filter(Boolean) : [],
    publicationStatus: row.status,
    loaded: true
  }));
}

// The start of the article as [{ text, heading }], without its title, document details, table of contents and buttons
function previewOf(markup) {
  if (!markup || isJWE(markup)) return;
  const body = new DOMParser().parseFromString(markup, 'text/html').body;
  body.querySelectorAll('h1, details, nav, button').forEach(node => node.remove());

  const parts = [];
  const walker = body.ownerDocument.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  let length = 0;
  while (length < 300 && walker.nextNode()) {
    const heading = !!walker.currentNode.parentElement.closest('h2, h3, h4, h5, h6');
    if (parts.at(-1)?.heading !== heading) parts.push({ text: '', heading });
    parts.at(-1).text += walker.currentNode.nodeValue;
    length += walker.currentNode.nodeValue.length;
  }
  const preview = parts.map(part => ({ ...part, text: part.text.replace(/\s+/g, ' ').trim() })).filter(part => part.text);
  return preview.length ? preview : undefined;
}

export async function selectOwnAnnotations(limit) {
  const storage = Config.User.Storage?.[0];
  if (!storage) return null;
  const inbox = Config.User.Inbox?.[0];

  const annotation = `?annotation a oa:Annotation . ${firstOf('?annotation', Properties.created, 'd')}`;
  const places = [startsWith('?annotation', forceTrailingSlash(storage))];
  if (inbox) places.push(`!${startsWith('?annotation', forceTrailingSlash(inbox))}`);

  const rows = await selectFromStorageEndpoint(mode => withPrefixes(`
SELECT ?annotation (MAX(STR(?d)) AS ?date)
WHERE {
  ${inGraphs(annotation, mode)}
  FILTER(${places.join(' && ')})
}
GROUP BY ?annotation
ORDER BY DESC(?date)
LIMIT ${limitOf(limit, 10)}`));

  return rows && [...new Set(rows.map(row => stripFragmentFromString(row.annotation)))];
}

export async function selectInboxItems(inbox, limit) {
  if (!isSafeIRI(inbox)) return null;

  const contained = `<${forceTrailingSlash(inbox)}> ldp:contains ?item`;
  const activityDate = '?activity as:published|as:updated|dcterms:created ?d';

  const rows = await selectFromStorageEndpoint(mode => withPrefixes(`
SELECT ?item (MAX(STR(?d)) AS ?date)
WHERE {
  ${inGraphs(contained, mode, 'gc')}
  OPTIONAL { ${inGraphs(activityDate, mode, 'gd')} FILTER(STRSTARTS(STR(?activity), STR(?item))) }
}
GROUP BY ?item
ORDER BY DESC(?date)
LIMIT ${limitOf(limit, 10)}`));

  return rows && rows.map(row => row.item);
}

export async function selectDocumentAnnotations(documentURLs, storage, { exclude } = {}) {
  const documents = [...new Set(documentURLs.filter(isSafeIRI).map(url => turtleString(getPathURL(url))))].join(', ');
  if (!documents || !isSafeIRI(storage)) return null;

  const annotation = `?annotation a oa:Annotation . ${targetOf('?annotation', 'target')}`;
  const repliedTo = `?target a oa:Annotation . ${targetOf('?target', 'parentTarget')}`;
  const isOnDocument = variable => `${withoutQueryAndFragment(variable)} IN (${documents})`;
  const places = [startsWith('?annotation', forceTrailingSlash(storage))];
  if (isSafeIRI(exclude)) places.push(`!${startsWith('?annotation', forceTrailingSlash(exclude))}`);

  const rows = await selectFromStorageEndpoint(mode => withPrefixes(`
SELECT DISTINCT ?annotation ?target ?parent
WHERE {
  ${inGraphs(annotation, mode)}
  FILTER(${places.join(' && ')})
  OPTIONAL { ${inGraphs(repliedTo, mode, 'gp')} FILTER(${isOnDocument('?parentTarget')}) BIND(?target AS ?parent) }
  FILTER(${isOnDocument('?target')} || BOUND(?parent))
}
LIMIT ${CandidateLimit}`), storage);

  return rows && rows.map(row => ({ iri: row.annotation, target: row.target, reply: !!row.parent }));
}

// Cheapest first, since the first match is enough; descriptions hold whole articles, so markup is only stripped from short values
function textConditions(text) {
  const q = lowercase(text);
  const contains = variable => `CONTAINS(LCASE(STR(${variable})), ${q})`;
  const containsWithoutMarkup = variable => `CONTAINS(LCASE(${withoutMarkup(variable)}), ${q})`;
  return {
    address: contains('?item'),
    title: exists(`?item ${anyOf(Properties.title)} ?label`, containsWithoutMarkup('?label')),
    comment: exists(`?item ${Paths.bodyText} ?bodyText`, `isLiteral(?bodyText) && ${containsWithoutMarkup('?bodyText')}`),
    quote: exists(`?item ${Paths.quote} ?quoteText`, contains('?quoteText')),
    tag: exists(tagOf('textTag'), contains('?textTag')),
    description: exists(`?item ${anyOf(Properties.description)} ?descriptionText`, contains('?descriptionText'))
  };
}

function searchConditions({ text, tags, template, from, to, author }) {
  const isDate = value => value && !isNaN(Date.parse(value));
  const dateTime = value => `"${new Date(value).toISOString()}"^^xsd:dateTime`;
  const patterns = [];
  const filters = [];
  const dateRange = [];

  if (isSafeIRI(template)) patterns.push(`?item a <${template}> .`);

  if (isSafeIRI(author)) {
    patterns.push(`?item ${anyOf(Properties.creator)} <${author}> .`);
  }
  else if (author?.trim()) {
    const whoAndName = 'CONCAT(STR(?who), " ", STR(COALESCE(?whoName, "")))';
    filters.push(exists(`?item ${anyOf(Properties.creator)} ?who OPTIONAL { ?who ${anyOf(Properties.title)} ?whoName }`, `CONTAINS(LCASE(${whoAndName}), ${lowercase(author.trim())})`));
  }

  tags.map(tag => tag.trim()).filter(Boolean).forEach(tag => {
    filters.push(exists(tagOf('wantedTag'), `LCASE(STR(?wantedTag)) = ${lowercase(tag)}`));
  });

  if (isDate(from)) dateRange.push(`?date >= ${dateTime(from)}`);
  if (isDate(to)) dateRange.push(`?date <= ${dateTime(to)}`);

  const textMatch = text?.trim() ? [`(${Object.values(textConditions(text.trim())).join(' || ')})`] : [];

  return { patterns: patterns.join(' '), filters, dateRange, textMatch };
}

const filter = conditions => conditions.length ? `FILTER(${conditions.join(' && ')})` : '';

// Each role as "IRI<PairSeparator>name" pairs; IF keeps an unbound person from making the whole list an error
function peopleColumn(role) {
  const pair = `CONCAT(STR(?${role}), "${PairSeparator}", COALESCE(STR(?${role}Name), ""))`;
  return `(GROUP_CONCAT(DISTINCT IF(BOUND(?${role}), ${pair}, ""); separator="${TagSeparator}") AS ?${role}s)`;
}

// The inner SELECT finds the newest matches; the details are then read for those alone, so a large storage stays quick
export function buildSearchQuery({ text, types = ['document', 'annotation'], template, from, to, author, tags = [], within, scope, graphs = 'any', limit = 50 } = {}) {
  const places = [within, scope].filter(isSafeIRI).map(place => startsWith('?item', place));
  const inPlace = filter(places);
  const { patterns, filters, dateRange, textMatch } = searchConditions({ text, tags, template, from, to, author });

  // With a graph per resource, the document is the graph's own name
  const anyDocument = graphs === 'named'
    ? `{ ?g a schema:CreativeWork } UNION { ?g ${anyOf([Properties.title[0], Properties.description[0]])} ?anyText } BIND(?g AS ?item)`
    : `{ ?item a schema:CreativeWork } UNION { ?item ${anyOf([Properties.title[0], Properties.description[0]])} ?anyText } FILTER(!CONTAINS(STR(?item), "#"))`;

  const kinds = {
    document: {
      dates: Properties.date,
      candidate: `{
      ${anyDocument}
      ${patterns}
      ${inPlace}
      FILTER NOT EXISTS { ?item a oa:Annotation }
      BIND("document" AS ?type)
    }`
    },
    annotation: {
      dates: Properties.created,
      candidate: `{
      ?item a oa:Annotation .
      ${patterns}
      ${inPlace}
      BIND("annotation" AS ?type)
    }`
    }
  };
  const wanted = Object.keys(kinds).filter(kind => types.includes(kind));
  if (!wanted.length) return;

  const candidates = wanted.map(kind => kinds[kind].candidate).join(' UNION ');
  const dates = wanted.map(kind => firstOf('?item', kinds[kind].dates, `${kind}Date`)).join('\n    ');
  const dateOfKind = wanted.length > 1 ? 'IF(?type = "document", ?documentDate, ?annotationDate)' : `?${wanted[0]}Date`;

  // Dates are only read for what is left: before the text when they narrow the search, else after it
  const beforeDates = dateRange.length ? filters : [...filters, ...textMatch];
  const afterDates = dateRange.length ? [...dateRange, ...textMatch] : [];
  const matches = `{ ${candidates} ${filter(beforeDates)} }
    ${dates}
    BIND(${dateOfKind} AS ?date)
    ${filter(afterDates)}`;

  const inItemGraphs = pattern => inGraphs(pattern, graphs);
  const details = [
    firstOf('?item', Properties.title, 'title', inItemGraphs),
    firstOf('?item', Properties.description, 'description', inItemGraphs),
    firstOf('?item', Properties.creator, 'creator', inItemGraphs),
    optional(targetOf('?item', 'target'), inItemGraphs),
    optional(`?item ${Paths.bodyText} ?body FILTER(isLiteral(?body))`, inItemGraphs),
    optional(`?item ${Paths.quote} ?quote`, inItemGraphs),
    optional(tagOf('tag'), inItemGraphs),
    ...PeopleRoles.map(role => optional(`?item schema:${role} ?${role} . OPTIONAL { ?${role} schema:name ?${role}Name }`, inItemGraphs))
  ];

  const columns = [
    '?item',
    '(SAMPLE(?found) AS ?kind)',
    '(SAMPLE(?title) AS ?name)',
    '(SAMPLE(SUBSTR(STR(?text), 1, 2000)) AS ?summary)',
    '(SAMPLE(?quote) AS ?quoted)',
    '(SAMPLE(?latest) AS ?datetime)',
    '(SAMPLE(?target) AS ?about)',
    '(SAMPLE(?creator) AS ?author)',
    `(GROUP_CONCAT(DISTINCT STR(?tag); separator="${TagSeparator}") AS ?tags)`,
    ...PeopleRoles.map(peopleColumn)
  ];

  const resultLimit = limitOf(limit, 50);

  return withPrefixes(`
SELECT ${columns.join(' ')}
WHERE {
  {
    SELECT ?item ?g (SAMPLE(?type) AS ?found) (MAX(?date) AS ?latest)
    WHERE { ${inGraphs(matches, graphs)} }
    GROUP BY ?item ?g
    ORDER BY DESC(?latest)
    LIMIT ${resultLimit}
  }
  ${details.join('\n  ')}
  BIND(COALESCE(?description, ?body) AS ?text)
}
GROUP BY ?item
ORDER BY DESC(MAX(?latest))
LIMIT ${resultLimit}`);
}

function toResult(row) {
  return {
    iri: row.item,
    kind: row.kind,
    title: row.name,
    text: summaryOf(row.summary, row.name),
    quote: plainText(row.quoted) || undefined,
    datetime: row.datetime,
    target: row.about,
    creator: row.author,
    tags: row.tags ? row.tags.split(TagSeparator).filter(Boolean) : [],
    // e.g., { editor: [{ uri, name }], author: [] }
    people: Object.fromEntries(PeopleRoles.map(role => [role, (row[`${role}s`] || '').split(TagSeparator).filter(Boolean).map(pair => {
      const [uri, name] = pair.split(PairSeparator);
      return { uri, name: name || undefined };
    })]))
  };
}

function summaryOf(summary, title) {
  const text = plainText(summary);
  return (title && text.startsWith(title) ? text.slice(title.length).trim() : text) || undefined;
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

const matchesText = (result, q) => [result.title, result.iri, result.target].some(value => value?.toLowerCase().includes(q));
const matchesTags = (result, tags) => tags.every(tag => result.tags.some(t => t.toLowerCase() === tag));
const inRange = (result, from, to) => {
  const time = Date.parse(result.datetime || '');
  if (isNaN(time)) return !from && !to;
  return (!from || time >= Date.parse(from)) && (!to || time <= Date.parse(to));
};

// Results as { iri, kind, title, text, quote, datetime, target, creator, tags, people }
// Without an endpoint, text only matches titles and addresses, and only the annotations shown are read
export async function search(options = {}) {
  let sources = options.sources || await getSearchSources();
  const limit = options.limit || 50;
  const text = options.text?.trim().toLowerCase();
  const tags = (options.tags || []).map(tag => tag.trim().toLowerCase()).filter(Boolean);
  const { from, to } = options;

  const endpoint = sources.find(source => source?.type === 'sparql');
  if (endpoint) {
    const storage = Config.User.Storage?.[0];
    try {
      const query = buildSearchQuery({ ...options, scope: storage && forceTrailingSlash(storage), graphs: await getGraphMode(endpoint.value) });
      return query ? (await selectFromEndpoint(query, endpoint.value)).map(toResult) : [];
    }
    catch (e) {
      if (!refusedEndpoints.has(endpoint.value)) throw unavailable(endpoint.value, e);
      sources = getIndexSources();
    }
  }
  if (!sources.length) return [];

  const candidates = await selectLocal({ ...options, limit: CandidateLimit }, sources);
  const results = candidates
    .filter(result => (!text || matchesText(result, text)) && (!tags.length || matchesTags(result, tags)) && inRange(result, from, to))
    .slice(0, limit);
  return addAnnotationDetails(results);
}
