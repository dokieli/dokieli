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

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const base = 'https://alice.example/';
const endpointURL = `${base}sparql`;

vi.mock('../../src/graph.js', async (importOriginal) => {
  const rdf = (await import('rdf-ext')).default;
  const { Parser } = await import('n3');
  return {
    ...(await importOriginal()),
    getLinkRelation: vi.fn(async () => ['/.well-known/solid']),
    getResourceGraph: vi.fn(async url => {
      const dataset = rdf.dataset(new Parser({ baseIRI: url }).parse(`<https://alice.example/> <http://rdfs.org/ns/void#sparqlEndpoint> <https://alice.example/sparql> .`));
      return { graph: rdf.grapoi({ dataset }) };
    })
  };
});

const Config = (await import('../../src/config.js')).default;
const { search, buildSearchQuery, getSearchSources, invalidateQueryCache, selectRecentDocuments, selectOwnAnnotations, selectInboxItems, selectDocumentAnnotations } = await import('../../src/query.js');

const literal = value => ({ type: 'literal', value });
const uri = value => ({ type: 'uri', value });

function endpoint(rows = [], { status, defaultGraph = false } = {}) {
  return vi.fn(async url => {
    if (status) return new Response('', { status });
    const query = new URL(url).searchParams.get('query');
    if (query.startsWith('ASK')) return new Response(JSON.stringify({ boolean: defaultGraph }));
    return new Response(JSON.stringify({ results: { bindings: rows } }), { headers: { 'Content-Type': 'application/sparql-results+json' } });
  });
}

const sentQuery = fetch => new URL(fetch.mock.calls.at(-1)[0]).searchParams.get('query');
const sources = [{ type: 'sparql', value: endpointURL }];

describe('SPARQL endpoint', () => {
  beforeEach(() => {
    invalidateQueryCache();
    Config.User.Storage = [base];
    Config.User.Inbox = [`${base}inbox/`];
  });
  afterEach(() => vi.unstubAllGlobals());

  it('reads search results, with HTML turned into plain text and tags and people split', async () => {
    vi.stubGlobal('fetch', endpoint([
      { item: uri(`${base}annotations/1`), kind: literal('annotation'), summary: literal('A <em>research</em> point'), quoted: literal('a closing quote'), datetime: literal('2026-11-25T09:00:00Z'), about: uri('https://other.example/article'), tags: literal('Solid\u001fLinked Data'), authors: literal(`${base}profile/card#me\u001eAlice\u001f`) },
      { item: uri(`${base}a.html`), kind: literal('document'), name: literal('Linked Research notes'), tags: literal('') },
      { item: uri(`${base}b.html`), kind: literal('document'), name: literal('Field notes'), summary: literal('<h1 property="schema:name">Field notes</h1><p>Birds seen today</p>'), tags: literal('') }
    ]));
    const [annotation, doc, described] = await search({ text: 'research', sources });
    expect(annotation).toMatchObject({ kind: 'annotation', text: 'A research point', quote: 'a closing quote', target: 'https://other.example/article', tags: ['Solid', 'Linked Data'] });
    expect(annotation.people.author).toEqual([{ uri: `${base}profile/card#me`, name: 'Alice' }]);
    expect(doc).toMatchObject({ iri: `${base}a.html`, kind: 'document', title: 'Linked Research notes', text: undefined, tags: [] });
    expect(described.text).toBe('Birds seen today');
  });

  it('sends searches with GET, kept to the storage, in named graphs when the default graph is empty', async () => {
    const fetch = endpoint();
    vi.stubGlobal('fetch', fetch);
    await search({ text: 'research', sources });
    const [url, init] = fetch.mock.calls.at(-1);
    expect(init?.method).toBeUndefined();
    expect(url.length).toBeLessThan(8000);
    const query = sentQuery(fetch);
    expect(query).toContain(`STRSTARTS(STR(?item), "${base}")`);
    expect(query).toContain('GRAPH ?g');
  });

  it('leaves out named graphs when the endpoint keeps everything in the default graph', async () => {
    const fetch = endpoint([], { defaultGraph: true });
    vi.stubGlobal('fetch', fetch);
    await search({ text: 'research', sources });
    expect(sentQuery(fetch)).not.toContain('GRAPH ?g');
  });

  it('matches comments, quotes, tags, titles and descriptions, which include a document\'s whole article', () => {
    const query = buildSearchQuery({ text: 'Research', graphs: 'named' });
    ['schema:description', 'oa:bodyValue', 'oa:exact ?quoteText', 'schema:keywords', 'dcterms:title', 'LCASE("Research")'].forEach(part => expect(query).toContain(part));
    ['schema:text', 'schema:hasPart'].forEach(part => expect(query).not.toContain(part));
  });

  it('reads each detail where the item is already known, so another subject in the graph is not taken for it', () => {
    const query = buildSearchQuery({ text: 'research', graphs: 'named' });
    const details = query.slice(query.indexOf('LIMIT'));
    expect(details).toContain('OPTIONAL { GRAPH ?g { ?item foaf:name|vcard:fn|rdfs:label ?title2 } }');
    expect(details).toContain('OPTIONAL { GRAPH ?g { ?item oa:hasTarget ?targetRef . OPTIONAL { ?targetRef oa:hasSource ?targetSource }');
    expect(details).not.toContain('GRAPH ?g { OPTIONAL');
  });

  it('finds the matches first and reads the details of only those', () => {
    const query = buildSearchQuery({ text: 'research', graphs: 'named', limit: 20 });
    const end = query.indexOf('LIMIT 20');
    expect(query.slice(query.indexOf('SELECT ?item ?g'), end)).toContain('?descriptionText');
    expect(query.slice(query.indexOf('SELECT ?item ?g'), end)).not.toContain('schema:editor');
    expect(query.slice(end)).toContain('schema:editor');
  });

  it('lists a document once, not also its sections', () => {
    expect(buildSearchQuery({ types: ['document'] })).toMatch(/\} FILTER\(!CONTAINS\(STR\(\?item\), "#"\)\)/);
  });

  it('picks candidates by template and by author WebID, and filters by an author given as text', () => {
    expect(buildSearchQuery({ template: 'http://purl.org/ontology/bibo/Slideshow' })).toContain('?item a <http://purl.org/ontology/bibo/Slideshow> .');
    expect(buildSearchQuery({ author: `${base}profile/card#me` })).toContain(`<${base}profile/card#me> .`);
    expect(buildSearchQuery({ author: 'Bob' })).toContain('LCASE("Bob")');
  });

  it('takes the graph\'s own name as the document where each resource has its graph', () => {
    const query = buildSearchQuery({ types: ['document'], graphs: 'named' });
    expect(query).toContain('{ ?g a schema:CreativeWork }');
    expect(query).toContain('BIND(?g AS ?item)');
    expect(query).not.toContain('"#"');
  });

  it('checks the description last, and the other filters before the text', () => {
    const query = buildSearchQuery({ text: 'research', tags: ['solid'], author: 'Bob' });
    const position = part => query.indexOf(part);
    expect(position('?descriptionText')).toBeGreaterThan(position('?textTag'));
    expect(position('?wantedTag')).toBeLessThan(position('?label'));
    expect(position('LCASE("Bob")')).toBeLessThan(position('?label'));
  });

  it('reads dates after the text is matched, or before it when the search has a date range', () => {
    const position = (query, part) => query.indexOf(part);
    const anytime = buildSearchQuery({ text: 'research' });
    expect(position(anytime, '?documentDate0')).toBeGreaterThan(position(anytime, '?descriptionText'));
    const ranged = buildSearchQuery({ text: 'research', from: '2026-11-01' });
    expect(position(ranged, '?documentDate0')).toBeLessThan(position(ranged, '?date >= '));
    expect(position(ranged, '?date >= ')).toBeLessThan(position(ranged, '?descriptionText'));
  });

  it('does not count annotations as documents', () => {
    expect(buildSearchQuery({ types: ['document'] })).toContain('FILTER NOT EXISTS { ?item a oa:Annotation }');
  });

  it('lists the most recent documents with their titles and status', async () => {
    vi.stubGlobal('fetch', endpoint([
      { doc: uri(`${base}a.html`), modified: literal('2026-11-20T10:00:00Z'), title: literal('Linked Research notes'), summary: literal('<h1 property="schema:name">Linked Research notes</h1><h2>Notes</h2><p>First findings</p>'), types: literal('http://schema.org/CreativeWork\u001fhttp://purl.org/ontology/bibo/Slideshow') },
      { doc: uri(`${base}b.html`), modified: literal('2026-10-01T10:00:00Z'), title: literal('Shopping list'), status: uri('http://purl.org/spar/pso/published') }
    ]));
    expect(await selectRecentDocuments(4)).toEqual([
      { iri: `${base}a.html`, modified: '2026-11-20T10:00:00Z', title: 'Linked Research notes', summary: [{ text: 'Notes', heading: true }, { text: 'First findings', heading: false }], types: ['http://schema.org/CreativeWork', 'http://purl.org/ontology/bibo/Slideshow'], publicationStatus: undefined, loaded: true },
      { iri: `${base}b.html`, modified: '2026-10-01T10:00:00Z', title: 'Shopping list', summary: undefined, types: [], publicationStatus: 'http://purl.org/spar/pso/published', loaded: true }
    ]);
  });

  it('lists the storage owner\'s annotations without those in the inbox', async () => {
    const fetch = endpoint([{ annotation: uri(`${base}annotations/1#a`) }, { annotation: uri(`${base}annotations/1#b`) }]);
    vi.stubGlobal('fetch', fetch);
    expect(await selectOwnAnnotations(10)).toEqual([`${base}annotations/1`]);
    expect(sentQuery(fetch)).toContain(`!STRSTARTS(STR(?annotation), "${base}inbox/")`);
  });

  it('lists inbox items in the order the endpoint gives', async () => {
    vi.stubGlobal('fetch', endpoint([{ item: uri(`${base}inbox/n1`) }, { item: uri(`${base}inbox/n2`) }]));
    expect(await selectInboxItems(`${base}inbox/`, 10)).toEqual([`${base}inbox/n1`, `${base}inbox/n2`]);
  });

  it('finds the user\'s annotations on a document and replies to them, without the inbox', async () => {
    const fetch = endpoint([
      { annotation: uri(`${base}annotations/1#a`), target: uri('https://bob.example/paper#intro') },
      { annotation: uri(`${base}annotations/2#r`), target: uri(`${base}annotations/1#a`), parent: uri(`${base}annotations/1#a`) }
    ]);
    vi.stubGlobal('fetch', fetch);
    expect(await selectDocumentAnnotations(['https://bob.example/paper?view=1#intro'], base, { exclude: `${base}inbox/` })).toEqual([
      { iri: `${base}annotations/1#a`, target: 'https://bob.example/paper#intro', reply: false },
      { iri: `${base}annotations/2#r`, target: `${base}annotations/1#a`, reply: true }
    ]);
    const query = sentQuery(fetch);
    expect(query).toContain('IN ("https://bob.example/paper")');
    expect(query).toContain(`!STRSTARTS(STR(?annotation), "${base}inbox/")`);
  });

  it('says the endpoint is unavailable when it fails, instead of reading the indexes', async () => {
    vi.stubGlobal('fetch', endpoint([], { status: 502 }));
    await expect(search({ text: 'research', sources })).rejects.toMatchObject({ unavailable: true });
    await expect(selectRecentDocuments(4)).rejects.toMatchObject({ unavailable: true });
    await expect(selectDocumentAnnotations(['https://bob.example/paper'], base)).rejects.toMatchObject({ unavailable: true });
    expect(await getSearchSources()).toEqual(sources);
  });

  it('falls back to the index documents when the endpoint refuses, and does not ask it again', async () => {
    const refused = endpoint([], { status: 403 });
    vi.stubGlobal('fetch', refused);
    expect(await search({ text: 'research', sources })).toEqual([]);
    expect(await getSearchSources()).toEqual([]);
    expect(await selectRecentDocuments(4)).toBeNull();
    expect(refused).toHaveBeenCalledTimes(2);
  });
});
