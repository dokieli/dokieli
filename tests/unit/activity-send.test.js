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

// postSignedMessage delivery protocol: outbox copy first, same bytes to the inbox,
// rollback on refusal, the ACL only after delivery, content normalised before signing.
import { describe, test, expect, vi, beforeAll, beforeEach } from 'vitest';
import { postSignedMessage } from 'src/activity.js';
import { verifyProof } from 'src/data-integrity.js';
import { generateEd25519Keypair } from 'src/crypto.js';
import Config from 'src/config.js';

const captured = vi.hoisted(() => ({ calls: [], acceptPost: null, inboxStatus: 201, material: null }));

// Minimal offline contexts covering exactly the terms the signed message uses
const CONTEXTS = {
  'https://www.w3.org/ns/activitystreams': { '@context': {
    '@version': 1.1, id: '@id', type: '@type',
    as: 'https://www.w3.org/ns/activitystreams#', xsd: 'http://www.w3.org/2001/XMLSchema#',
    Create: 'as:Create', Note: 'as:Note',
    actor: { '@id': 'as:actor', '@type': '@id' },
    object: { '@id': 'as:object', '@type': '@id' },
    to: { '@id': 'as:to', '@type': '@id' },
    content: 'as:content',
    published: { '@id': 'as:published', '@type': 'xsd:dateTime' }
  } },
  'https://w3id.org/security/data-integrity/v2': { '@context': {
    '@version': 1.1, id: '@id', type: '@type',
    sec: 'https://w3id.org/security#', xsd: 'http://www.w3.org/2001/XMLSchema#',
    proof: { '@id': 'sec:proof', '@type': '@id', '@container': '@graph' },
    DataIntegrityProof: 'sec:DataIntegrityProof',
    cryptosuite: { '@id': 'sec:cryptosuite', '@type': 'sec:cryptosuiteString' },
    created: { '@id': 'http://purl.org/dc/terms/created', '@type': 'xsd:dateTime' },
    verificationMethod: { '@id': 'sec:verificationMethod', '@type': '@id' },
    proofPurpose: { '@id': 'sec:proofPurpose', '@type': '@vocab' },
    assertionMethod: 'sec:assertionMethod',
    proofValue: { '@id': 'sec:proofValue', '@type': 'sec:multibase' }
  } }
};
const loader = { load: async (url) => {
  const doc = CONTEXTS[url];
  if (!doc) throw new Error('no fixture for ' + url);
  return doc;
} };

vi.mock('@dokieli/notifications', async (importOriginal) => ({
  ...(await importOriginal()),
  getAcceptPost: vi.fn(async () => captured.acceptPost),
  postNotification: vi.fn(async (inbox, data, options) => {
    if (captured.inboxStatus >= 400) { const e = new Error('refused'); e.status = captured.inboxStatus; throw e; }
    captured.calls.push({ op: 'post', inbox, data, options });
    return new Response(null, { status: captured.inboxStatus });
  })
}));

vi.mock('src/keystore.js', async (importOriginal) => ({
  ...(await importOriginal()),
  getDataIntegritySigningKey: vi.fn(() => captured.material)
}));

vi.mock('src/wac.js', async (importOriginal) => ({
  ...(await importOriginal()),
  setMessageResourceACL: vi.fn(async (url, owner, reader) => { captured.calls.push({ op: 'acl', url, owner, reader }); })
}));

vi.mock('src/graph.js', async (importOriginal) => ({
  ...(await importOriginal()),
  jsonldDocumentLoader: { load: (url) => loader.load(url) }
}));

const INBOX = 'https://bob.example/inbox/';
const TO = 'https://bob.example/profile#i';
const OUTBOX = 'https://alice.example/outbox/';
const OWNER = 'https://alice.example/profile/card#me';

describe('postSignedMessage', () => {
  let kp;
  beforeAll(async () => {
    kp = await generateEd25519Keypair();
  });

  beforeEach(() => {
    captured.calls.length = 0;
    captured.acceptPost = ['application/ld+json'];
    captured.inboxStatus = 201;
    captured.material = { privateKey: kp.privateKey, verificationMethod: `${OWNER.split('#')[0]}#key-test` };
    Config.User.IRI = OWNER;
    Config.User.Outbox = [OUTBOX];
    Config.Storage = {
      put: vi.fn(async (url, data, contentType, links, options) => { captured.calls.push({ op: 'put', url, data, contentType, options }); }),
      delete: vi.fn(async (url) => { captured.calls.push({ op: 'delete', url }); })
    };
  });

  test('stores the outbox copy, delivers the same bytes, then sets the ACL', async () => {
    await postSignedMessage({ inbox: INBOX, to: TO, text: 'Hello protocol' });

    expect(captured.calls.map(c => c.op)).toEqual(['put', 'post', 'acl']);
    const [put, post, acl] = captured.calls;
    expect(put.url.startsWith(OUTBOX)).toBe(true);
    expect(put.options.headers['If-None-Match']).toBe('*');
    expect(put.contentType).toBe('application/ld+json');
    expect(post.data).toBe(put.data);
    expect(acl.url).toBe(put.url);
    expect(acl.owner).toBe(OWNER);
    expect(acl.reader).toBe(TO);

    const signed = JSON.parse(put.data);
    expect(signed.id).toBe(put.url);
    expect(signed.proof.id).toBe(`${put.url}#proof`);
    const result = await verifyProof(signed, { publicKey: kp.publicKey, documentLoader: loader });
    expect(result.verified).toBe(true);
  });

  test('normalises the content before signing', async () => {
    await postSignedMessage({ inbox: INBOX, to: TO, text: 'a b and x &amp; y' });
    const signed = JSON.parse(captured.calls[0].data);
    expect(signed.object.content).toBe('a b and x & y');
    const result = await verifyProof(signed, { publicKey: kp.publicKey, documentLoader: loader });
    expect(result.verified).toBe(true);
  });

  // Delivery collapses one level of entity text per pass; only the fixed point survives unchanged
  test('normalises entity text to a fixed point before signing', async () => {
    await postSignedMessage({ inbox: INBOX, to: TO, text: 'x &amp;amp; y' });
    const signed = JSON.parse(captured.calls[0].data);
    expect(signed.object.content).toBe('x & y');
  });

  test('rolls the outbox copy back when the inbox refuses, without touching the ACL', async () => {
    captured.inboxStatus = 403;
    await expect(postSignedMessage({ inbox: INBOX, to: TO, text: 'Hello' })).rejects.toThrow();

    expect(captured.calls.map(c => c.op)).toEqual(['put', 'delete']);
    expect(captured.calls[1].url).toBe(captured.calls[0].url);
  });

  test('delivers HTML+RDFa when the inbox prefers it, same bytes to outbox and inbox', async () => {
    captured.acceptPost = ['text/html'];
    await postSignedMessage({ inbox: INBOX, to: TO, text: 'Hello HTML' });

    const [put, post] = captured.calls;
    expect(put.contentType).toBe('text/html');
    expect(put.data.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(put.data).toContain('sec:proofValue');
    expect(post.data).toBe(put.data);
  });

  test('refuses to send without an unlocked signing key', async () => {
    captured.material = null;
    await expect(postSignedMessage({ inbox: INBOX, to: TO, text: 'Hello' })).rejects.toThrow(/No Data Integrity key/);
    expect(captured.calls).toEqual([]);
  });
});
