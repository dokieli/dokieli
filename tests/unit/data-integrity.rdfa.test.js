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

// A signed message served as HTML+RDFa must carry a signature a recipient can verify from the parsed triples alone, after the same formatter other payloads go through.
import { describe, test, expect, beforeAll } from 'vitest';
import jsonld from 'jsonld';
import { RdfaParser } from 'rdfa-streaming-parser';
import { createProof } from '../../src/data-integrity.js';
import { signedActivityToHTML } from '../../src/activity.js';
import { formatHTMLString, normalizeTextContent } from '../../src/utils/normalization.js';
import { generateEd25519Keypair, multibaseBase58Decode } from '../../src/crypto.js';

const SEC = 'https://w3id.org/security#';
const AS = 'https://www.w3.org/ns/activitystreams#';
const XSD = 'http://www.w3.org/2001/XMLSchema#';
const DCT = 'http://purl.org/dc/terms/';
const RDF = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';

// Inline context so canonicalisation needs no network; terms match the real AS2 and security expansions, and content carries the rdf:HTML the serializer emits.
const CTX = {
  '@version': 1.1,
  id: '@id', type: '@type',
  as: AS, sec: SEC, xsd: XSD, rdf: RDF, dcterms: DCT,
  Create: 'as:Create', Note: 'as:Note',
  actor: { '@id': 'as:actor', '@type': '@id' },
  object: { '@id': 'as:object', '@type': '@id' },
  to: { '@id': 'as:to', '@type': '@id' },
  content: { '@id': 'as:content', '@type': 'rdf:HTML' },
  published: { '@id': 'as:published', '@type': 'xsd:dateTime' },
  DataIntegrityProof: 'sec:DataIntegrityProof',
  cryptosuite: { '@id': 'sec:cryptosuite', '@type': 'sec:cryptosuiteString' },
  created: { '@id': 'dcterms:created', '@type': 'xsd:dateTime' },
  verificationMethod: { '@id': 'sec:verificationMethod', '@type': '@id' },
  proofPurpose: { '@id': 'sec:proofPurpose', '@type': '@vocab' },
  assertionMethod: 'sec:assertionMethod'
};

const BASE = 'https://alice.example/outbox/m1';
const VM = 'https://alice.example/card#key-1';
const CREATED = '2026-12-26T10:00:00Z';

function unsignedDoc(content) {
  return {
    '@context': CTX,
    id: BASE, type: 'Create', actor: 'https://alice.example/card#me',
    object: { id: `${BASE}#note`, type: 'Note', content },
    to: 'https://bob.example/card#me', published: '2026-12-26T09:00:00Z',
    'dcterms:license': { id: 'https://creativecommons.org/publicdomain/zero/1.0/' }
  };
}

function parse(html) {
  return new Promise((resolve, reject) => {
    const quads = [];
    const parser = new RdfaParser({ baseIRI: BASE, contentType: 'text/html' });
    parser.on('data', q => quads.push(q));
    parser.on('error', reject);
    parser.on('end', () => resolve(quads));
    parser.write(html);
    parser.end();
  });
}

function nquad(t) {
  if (t.termType === 'NamedNode') return `<${t.value}>`;
  if (t.termType === 'BlankNode') return `_:${t.value}`;
  const v = t.value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t');
  if (t.language) return `"${v}"@${t.language}`;
  if (t.datatype && t.datatype.value !== `${XSD}string`) return `"${v}"^^<${t.datatype.value}>`;
  return `"${v}"`;
}
const toNQuads = quads => quads.map(q => `${nquad(q.subject)} ${nquad(q.predicate)} ${nquad(q.object)} .`).join('\n') + '\n';
const canonFromNQuads = nq => jsonld.canonize(nq, { algorithm: 'RDFC-1.0', inputFormat: 'application/n-quads', format: 'application/n-quads' });
const canonFromDoc = obj => jsonld.canonize(obj, { algorithm: 'RDFC-1.0', format: 'application/n-quads' });
const sha256 = async s => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));

describe('signedActivityToHTML', () => {
  let kp;
  beforeAll(async () => { kp = await generateEd25519Keypair(); });

  test('parses back to the exact datatypes and IRI-valued terms', async () => {
    const doc = unsignedDoc('Hello');
    const signed = await createProof(doc, { privateKey: kp.privateKey, verificationMethod: VM, created: CREATED, id: `${BASE}#proof` });
    const quads = await parse(formatHTMLString(signedActivityToHTML(signed)));
    const object = (s, p) => quads.find(q => q.subject.value === s && q.predicate.value === p)?.object;

    expect(object(BASE, `${RDF}type`)?.value).toBe(`${AS}Create`);
    expect(object(BASE, `${AS}actor`)?.value).toBe('https://alice.example/card#me');
    expect(object(BASE, `${AS}to`)?.value).toBe('https://bob.example/card#me');
    expect(object(BASE, `${AS}object`)?.value).toBe(`${BASE}#note`);
    expect(object(BASE, `${DCT}license`)?.value).toBe('https://creativecommons.org/publicdomain/zero/1.0/');
    const published = object(BASE, `${AS}published`);
    expect(published.datatype.value).toBe(`${XSD}dateTime`);
    expect(object(`${BASE}#note`, `${RDF}type`)?.value).toBe(`${AS}Note`);
    const content = object(`${BASE}#note`, `${AS}content`);
    expect(content.value).toBe('Hello');
    expect(content.datatype.value).toBe(`${RDF}HTML`);

    expect(object(BASE, `${SEC}proof`)?.value).toBe(`${BASE}#proof`);
    expect(object(`${BASE}#proof`, `${RDF}type`)?.value).toBe(`${SEC}DataIntegrityProof`);
    const cryptosuite = object(`${BASE}#proof`, `${SEC}cryptosuite`);
    expect(cryptosuite.value).toBe('eddsa-rdfc-2022');
    expect(cryptosuite.datatype.value).toBe(`${SEC}cryptosuiteString`);
    const created = object(`${BASE}#proof`, `${DCT}created`);
    expect(created.value).toBe(CREATED);
    expect(created.datatype.value).toBe(`${XSD}dateTime`);
    expect(object(`${BASE}#proof`, `${SEC}proofPurpose`)?.value).toBe(`${SEC}assertionMethod`);
    expect(object(`${BASE}#proof`, `${SEC}verificationMethod`)?.value).toBe(VM);
    const proofValue = object(`${BASE}#proof`, `${SEC}proofValue`);
    expect(proofValue.value).toBe(signed.proof.proofValue);
    expect(proofValue.datatype.value).toBe(`${SEC}multibase`);
  });

  test('HTML-derived triples canonicalise to the same bytes the JSON-LD proof was computed over', async () => {
    const doc = unsignedDoc('Hello');
    const signed = await createProof(doc, { privateKey: kp.privateKey, verificationMethod: VM, created: CREATED, id: `${BASE}#proof` });
    const quads = await parse(formatHTMLString(signedActivityToHTML(signed)));

    const proofId = `${BASE}#proof`;
    const docQuads = quads.filter(q => q.subject.value !== proofId && !(q.subject.value === BASE && q.predicate.value === `${SEC}proof`));
    const proofQuads = quads.filter(q => q.subject.value === proofId && q.predicate.value !== `${SEC}proofValue`);

    const docCanonHTML = await canonFromNQuads(toNQuads(docQuads));
    const docCanonJSONLD = await canonFromDoc(unsignedDoc('Hello'));
    expect(docCanonHTML).toBe(docCanonJSONLD);

    const proofConfig = { '@context': CTX, id: proofId, type: 'DataIntegrityProof', cryptosuite: 'eddsa-rdfc-2022', created: CREATED, verificationMethod: VM, proofPurpose: 'assertionMethod' };
    const proofCanonHTML = await canonFromNQuads(toNQuads(proofQuads));
    const proofCanonJSONLD = await canonFromDoc(proofConfig);
    expect(proofCanonHTML).toBe(proofCanonJSONLD);
  });

  test('message text with markup characters survives the escape round trip', async () => {
    const message = 'He said "a < b" & more';
    const doc = unsignedDoc(message);
    const signed = await createProof(doc, { privateKey: kp.privateKey, verificationMethod: VM, created: CREATED, id: `${BASE}#proof` });
    const quads = await parse(formatHTMLString(signedActivityToHTML(signed)));

    expect(quads.find(q => q.subject.value === `${BASE}#note` && q.predicate.value === `${AS}content`).object.value).toBe(message);

    const proofId = `${BASE}#proof`;
    const docQuads = quads.filter(q => q.subject.value !== proofId && !(q.subject.value === BASE && q.predicate.value === `${SEC}proof`));
    expect(await canonFromNQuads(toNQuads(docQuads))).toBe(await canonFromDoc(unsignedDoc(message)));
  });

  test('the proof verifies against the public key using only HTML-derived data', async () => {
    const doc = unsignedDoc('Hello');
    const signed = await createProof(doc, { privateKey: kp.privateKey, verificationMethod: VM, created: CREATED, id: `${BASE}#proof` });
    const quads = await parse(formatHTMLString(signedActivityToHTML(signed)));

    const proofId = `${BASE}#proof`;
    const proofValue = quads.find(q => q.subject.value === proofId && q.predicate.value === `${SEC}proofValue`).object.value;
    const docQuads = quads.filter(q => q.subject.value !== proofId && !(q.subject.value === BASE && q.predicate.value === `${SEC}proof`));
    const proofQuads = quads.filter(q => q.subject.value === proofId && q.predicate.value !== `${SEC}proofValue`);

    const hashData = new Uint8Array([
      ...await sha256(await canonFromNQuads(toNQuads(proofQuads))),
      ...await sha256(await canonFromNQuads(toNQuads(docQuads)))
    ]);
    const verified = await crypto.subtle.verify('Ed25519', kp.publicKey, multibaseBase58Decode(proofValue), hashData);
    expect(verified).toBe(true);
  });

  // The postSignedMessage pipeline: normalise, sign, render, format. Both representations must carry the identical literal and verify.
  const CORPUS = [
    ['plain text', 'Hello world', 'Hello world'],
    ['non breaking space', 'a\u00A0b', 'a b'],
    ['literal entity text', 'x &amp; y', 'x & y'],
    ['markup characters', '<b>x</b> & "quotes"', '<b>x</b> & "quotes"'],
    ['multiple lines', 'line1\nline2', 'line1\nline2'],
    ['unicode', 'café ✓ Ünïcode', 'café ✓ Ünïcode']
  ];

  test.each(CORPUS)('signed content ships identically in JSON-LD and HTML+RDFa: %s', async (_label, raw, expected) => {
    const content = normalizeTextContent(raw);
    expect(content).toBe(expected);
    expect(normalizeTextContent(content)).toBe(content);

    const signed = await createProof(unsignedDoc(content), { privateKey: kp.privateKey, verificationMethod: VM, created: CREATED, id: `${BASE}#proof` });
    const quads = await parse(formatHTMLString(signedActivityToHTML(signed)));

    expect(quads.find(q => q.subject.value === `${BASE}#note` && q.predicate.value === `${AS}content`).object.value).toBe(content);

    const proofId = `${BASE}#proof`;
    const proofValue = quads.find(q => q.subject.value === proofId && q.predicate.value === `${SEC}proofValue`).object.value;
    const docQuads = quads.filter(q => q.subject.value !== proofId && !(q.subject.value === BASE && q.predicate.value === `${SEC}proof`));
    const proofQuads = quads.filter(q => q.subject.value === proofId && q.predicate.value !== `${SEC}proofValue`);

    expect(await canonFromNQuads(toNQuads(docQuads))).toBe(await canonFromDoc(unsignedDoc(content)));

    const hashData = new Uint8Array([
      ...await sha256(await canonFromNQuads(toNQuads(proofQuads))),
      ...await sha256(await canonFromNQuads(toNQuads(docQuads)))
    ]);
    expect(await crypto.subtle.verify('Ed25519', kp.publicKey, multibaseBase58Decode(proofValue), hashData)).toBe(true);
  });
});
