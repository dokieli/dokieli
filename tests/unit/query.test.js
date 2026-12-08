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

import { describe, it, expect, vi, afterEach } from 'vitest';
import { Parser } from 'n3';

const deviceStorage = new Map();
const annotations = {};
vi.mock('../../src/graph.js', async (importOriginal) => {
  const rdf = (await import('rdf-ext')).default;
  return {
    ...(await importOriginal()),
    getResourceOnlyRDF: vi.fn(async url => {
      if (!annotations[url]) throw new Error('404');
      const dataset = rdf.dataset(new Parser({ baseIRI: url }).parse(annotations[url]));
      return { graph: rdf.grapoi({ dataset }) };
    })
  };
});
vi.mock('../../src/storage.js', async (importOriginal) => ({
  ...(await importOriginal()),
  getDeviceStorageItem: vi.fn(async key => deviceStorage.get(key)),
  setDeviceStorageItem: vi.fn(async (key, value) => { deviceStorage.set(key, value); })
}));

const { buildSearchQuery, search } = await import('../../src/query.js');
const { getResourceOnlyRDF } = await import('../../src/graph.js');

const base = 'https://alice.example/';
const index = `
@prefix dcterms: <http://purl.org/dc/terms/> .
@prefix oa: <http://www.w3.org/ns/oa#> .
@prefix schema: <http://schema.org/> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .

<${base}notes/a.html> a schema:CreativeWork ;
  dcterms:title "Linked Research notes" ;
  schema:editor <https://bob.example/#i>, <https://dan.example/#i> ;
  schema:author <https://carol.example/#i> ;
  dcterms:modified "2026-11-20T10:00:00.000Z"^^xsd:dateTime ;
  dcterms:creator <${base}profile/card#me> .

<${base}notes/b.html> a schema:CreativeWork ;
  dcterms:title "Shopping list" ;
  dcterms:modified "2026-10-01T10:00:00.000Z"^^xsd:dateTime .

<https://bob.example/#i> schema:name "Bob" .
<https://carol.example/#i> schema:name "Carol" .

<${base}annotations/1> a oa:Annotation ;
  oa:hasTarget <https://bob.example/paper#intro> ;
  oa:hasTarget <https://bob.example/paper> ;
  dcterms:created "2026-11-25T09:00:00.000Z"^^xsd:dateTime ;
  schema:keywords "open-science", "solid" .

<${base}annotations/2> a oa:Annotation ;
  oa:hasTarget <https://bob.example/other> ;
  dcterms:created "2026-11-24T09:00:00.000Z"^^xsd:dateTime .

<${base}annotations/3> a oa:Annotation ;
  oa:hasTarget <https://bob.example/old> .
`;

// The annotations themselves hold the text: a comment, a quote in a nested selector, a tag body, and an encrypted comment
annotations[`${base}annotations/1`] = `
@prefix oa: <http://www.w3.org/ns/oa#> .
@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
<> a oa:Annotation ;
  oa:hasBody [ rdf:value "<p>Great point about <em>research</em></p>" ], [ oa:hasPurpose oa:tagging ; rdf:value "tagonly" ] ;
  oa:hasTarget [ oa:hasSource <https://bob.example/paper> ; oa:hasSelector [ oa:refinedBy [ oa:exact "a strong closing quote" ] ] ] .
`;
// An older entry: the index has no tags or date, the annotation has both
annotations[`${base}annotations/3`] = `
@prefix oa: <http://www.w3.org/ns/oa#> .
@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
@prefix dcterms: <http://purl.org/dc/terms/> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
<> a oa:Annotation ; dcterms:created "2026-09-01T09:00:00.000Z"^^xsd:dateTime ;
  oa:hasBody [ rdf:value "Old note" ], [ oa:hasPurpose oa:tagging ; rdf:value "Archive" ] .
`;
annotations[`${base}annotations/2`] = `
@prefix oa: <http://www.w3.org/ns/oa#> .
@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
<> a oa:Annotation ;
  oa:hasBody [ rdf:value "eyJhbGciOiJFQ0RILUVTIn0.ZW5j.aXY.Y2lwaGVy.dGFn" ] .
`;

const sources = [new Parser({ baseIRI: `${base}settings/documents.ttl` }).parse(index)];

describe('search query', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends the query to a SPARQL endpoint', async () => {
    const fetch = vi.fn().mockImplementation(async () => new Response(JSON.stringify({
      head: { vars: ['item', 'kind', 'name', 'tags'] },
      results: { bindings: [{ item: { type: 'uri', value: `${base}notes/a.html` }, kind: { type: 'literal', value: 'document' }, name: { type: 'literal', value: 'Notes' }, tags: { type: 'literal', value: '' } }] }
    }), { headers: { 'Content-Type': 'application/sparql-results+json' } }));
    vi.stubGlobal('fetch', fetch);

    const results = await search({ text: 'notes', sources: [{ type: 'sparql', value: `${base}sparql` }] });
    expect(results).toEqual([expect.objectContaining({ iri: `${base}notes/a.html`, kind: 'document', title: 'Notes', tags: [] })]);
    const [url, init] = fetch.mock.calls.at(-1);
    expect(url.startsWith(`${base}sparql?query=`)).toBe(true);
    expect(init.method).toBeUndefined();
    expect(new URL(url).searchParams.get('query')).toContain('CONTAINS');
  });

  it('returns no query without types', () => {
    expect(buildSearchQuery({ types: [] })).toBeUndefined();
  });

  it('escapes the search text', () => {
    expect(buildSearchQuery({ text: 'a "b" \\ c' })).toContain('"a \\"b\\" \\\\ c"');
  });

  it('matches the text against titles and addresses only, newest first, and reads the annotations shown for their details', async () => {
    expect((await search({ text: 'RESEARCH', sources })).map(r => r.iri)).toEqual([`${base}notes/a.html`]);
    expect(await search({ text: 'closing quote', sources })).toEqual([]);
    const results = await search({ text: 'bob.example/paper', sources });
    expect(results.map(r => r.iri)).toEqual([`${base}annotations/1`]);
    expect(results[0]).toMatchObject({ kind: 'annotation', text: 'Great point about research', quote: 'a strong closing quote' });
    expect(results[0].tags.sort()).toEqual(['open-science', 'solid', 'tagonly']);
    const [document] = await search({ text: 'notes/a', sources });
    expect(document).toMatchObject({ kind: 'document', title: 'Linked Research notes', creator: `${base}profile/card#me` });
  });

  it('reads each annotation shown once, and leaves out encrypted text', async () => {
    getResourceOnlyRDF.mockClear();
    deviceStorage.clear();
    const [encrypted] = await search({ text: 'bob.example/other', sources });
    expect(encrypted.iri).toBe(`${base}annotations/2`);
    expect(encrypted.text).toBe('');
    await search({ types: ['annotation'], sources });
    expect(getResourceOnlyRDF).toHaveBeenCalledTimes(3);
  });

  it('lists one result per annotation with several targets', async () => {
    const results = await search({ types: ['annotation'], sources });
    expect(results.map(r => r.iri)).toEqual([`${base}annotations/1`, `${base}annotations/2`, `${base}annotations/3`]);
  });

  it('filters by type, tag and date', async () => {
    expect((await search({ types: ['document'], sources })).map(r => r.iri)).toEqual([`${base}notes/a.html`, `${base}notes/b.html`]);
    expect((await search({ tags: ['Solid'], sources })).map(r => r.iri)).toEqual([`${base}annotations/1`]);
    expect(await search({ text: 'solid', sources })).toEqual([]);
    expect((await search({ from: '2026-11-01', to: '2026-11-22', sources })).map(r => r.iri)).toEqual([`${base}notes/a.html`]);
    expect((await search({ text: 'research', types: ['document'], sources })).map(r => r.iri)).toEqual([`${base}notes/a.html`]);
  });

  it('filters by author', async () => {
    expect((await search({ author: `${base}profile/card#me`, sources })).map(r => r.iri)).toEqual([`${base}notes/a.html`]);
  });

  it('returns the people of each document, with names where the index has them', async () => {
    const [a, b] = await search({ types: ['document'], sources });
    expect(a.people.editor.sort((x, y) => x.uri.localeCompare(y.uri))).toEqual([{ uri: 'https://bob.example/#i', name: 'Bob' }, { uri: 'https://dan.example/#i', name: undefined }]);
    expect(a.people.author).toEqual([{ uri: 'https://carol.example/#i', name: 'Carol' }]);
    expect(a.people.contributor).toEqual([]);
    expect(b.people).toEqual({ editor: [], author: [], contributor: [] });
  });

  it('filters by the tags and dates in the index, and shows those only the annotation has once it is read', async () => {
    expect(await search({ tags: ['archive'], sources })).toEqual([]);
    expect(await search({ from: '2026-08-01', to: '2026-09-30', sources })).toEqual([]);
    const old = (await search({ types: ['annotation'], sources })).find(r => r.iri === `${base}annotations/3`);
    expect(old).toMatchObject({ text: 'Old note', tags: ['Archive'], datetime: '2026-09-01T09:00:00.000Z' });
  });

  it('matches results that have all of several tags, each whole, and limits results to a folder', async () => {
    expect((await search({ tags: ['open-science', 'Solid'], sources })).map(r => r.iri)).toEqual([`${base}annotations/1`]);
    expect(await search({ tags: ['solid', 'Archive'], sources })).toEqual([]);
    expect(await search({ tags: ['arch'], sources })).toEqual([]);
    expect((await search({ within: `${base}notes/`, sources })).map(r => r.iri)).toEqual([`${base}notes/a.html`, `${base}notes/b.html`]);
    const query = buildSearchQuery({ tags: ['a"b', 'C'] });
    expect(query).toContain('= LCASE("a\\"b"))');
    expect(query).toContain('= LCASE("C"))');
  });

  it('keeps one store over the index documents until one of them changes, and tries an unreadable one again', async () => {
    const indexURL = `${base}settings/documents-kept.ttl`;
    const missingURL = `${base}settings/missing.ttl`;
    annotations[indexURL] = index;
    const reads = url => getResourceOnlyRDF.mock.calls.filter(([u]) => u === url).length;
    getResourceOnlyRDF.mockClear();

    expect(await search({ types: ['document'], sources: [indexURL] })).toHaveLength(2);
    expect(await search({ types: ['document'], sources: [indexURL] })).toHaveLength(2);
    expect(reads(indexURL)).toBe(1);

    annotations[indexURL] = index.replace(`<${base}notes/b.html> a schema:CreativeWork`, `<${base}notes/b.html> a schema:Thing`);
    window.dispatchEvent(new CustomEvent('dokieli:index-changed', { detail: { url: indexURL } }));
    expect(await search({ types: ['document'], sources: [indexURL] })).toHaveLength(1);
    expect(reads(indexURL)).toBe(2);

    await search({ types: ['document'], sources: [indexURL, missingURL] });
    await search({ types: ['document'], sources: [indexURL, missingURL] });
    expect(reads(missingURL)).toBe(2);
    expect(reads(indexURL)).toBe(2);
  });
});
