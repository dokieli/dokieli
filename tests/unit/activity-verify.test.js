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

// verifyNotification must only trust a key the sender's own profile lists for
// assertion, named by the proof, and controlled by the sender.
import { describe, test, expect, vi, beforeAll } from 'vitest';
import rdf from 'rdf-ext';
import { Parser } from 'n3';
import { verifyNotification } from 'src/activity.js';
import { createProof } from 'src/data-integrity.js';
import { generateEd25519Keypair, ed25519PublicKeyToMultibase } from 'src/crypto.js';

const profiles = vi.hoisted(() => ({ turtle: '' }));

vi.mock('src/graph.js', async (importOriginal) => {
  const original = await importOriginal();
  const rdfExt = (await import('rdf-ext')).default;
  const { Parser: N3Parser } = await import('n3');
  return {
    ...original,
    getResourceGraph: vi.fn(async (url) => {
      const dataset = rdfExt.dataset(new N3Parser({ baseIRI: url }).parse(profiles.turtle));
      return { graph: rdfExt.grapoi({ dataset, term: rdfExt.namedNode(url) }) };
    })
  };
});

const ACTOR = 'https://alice.example/profile/card#me';
const PROFILE = 'https://alice.example/profile/card';
const KEY = `${PROFILE}#key-ed`;
const SEC = 'https://w3id.org/security#';

const CTX = {
  '@version': 1.1,
  id: '@id', type: '@type',
  as: 'https://www.w3.org/ns/activitystreams#', sec: SEC, xsd: 'http://www.w3.org/2001/XMLSchema#',
  Create: 'as:Create',
  actor: { '@id': 'as:actor', '@type': '@id' },
  object: { '@id': 'as:object', '@type': '@id' },
  summary: 'as:summary',
  DataIntegrityProof: 'sec:DataIntegrityProof',
  cryptosuite: { '@id': 'sec:cryptosuite', '@type': 'sec:cryptosuiteString' },
  created: { '@id': 'http://purl.org/dc/terms/created', '@type': 'xsd:dateTime' },
  verificationMethod: { '@id': 'sec:verificationMethod', '@type': '@id' },
  proofPurpose: { '@id': 'sec:proofPurpose', '@type': '@vocab' },
  assertionMethod: 'sec:assertionMethod',
  proofValue: { '@id': 'sec:proofValue', '@type': 'sec:multibase' }
};

function notification() {
  return {
    '@context': CTX,
    id: 'https://alice.example/outbox/m1',
    type: 'Create',
    actor: ACTOR,
    object: 'https://alice.example/outbox/m1#note',
    summary: 'hello'
  };
}

function profileTurtle(multibase, { controller = ACTOR, listKey = KEY } = {}) {
  const controllerLine = controller ? `<${listKey}> <${SEC}controller> <${controller}> .` : '';
  return `
<${ACTOR}> <${SEC}assertionMethod> <${listKey}> .
<${listKey}> a <${SEC}Multikey> .
${controllerLine}
<${listKey}> <${SEC}publicKeyMultibase> "${multibase}" .
`;
}

describe('verifyNotification', () => {
  let kp, multibase;

  beforeAll(async () => {
    kp = await generateEd25519Keypair();
    multibase = await ed25519PublicKeyToMultibase(kp.publicKey);
  });

  async function signed(verificationMethod = KEY) {
    return createProof(notification(), { privateKey: kp.privateKey, verificationMethod, created: '2026-12-26T10:00:00Z' });
  }

  test('verifies when the profile lists the named key and the controller matches', async () => {
    profiles.turtle = profileTurtle(multibase);
    const result = await verifyNotification(await signed());
    expect(result.verified).toBe(true);
    expect(result.signer).toBe(ACTOR);
  });

  test('rejects a proof naming a key the profile does not list for assertion', async () => {
    profiles.turtle = profileTurtle(multibase);
    const result = await verifyNotification(await signed(`${PROFILE}#key-unlisted`));
    expect(result.verified).toBe(false);
    expect(result.reason).toBe('no-key');
  });

  test('rejects a key published without a controller', async () => {
    profiles.turtle = profileTurtle(multibase, { controller: null });
    const result = await verifyNotification(await signed());
    expect(result.verified).toBe(false);
    expect(result.reason).toBe('controller-mismatch');
  });

  test('rejects a key controlled by someone other than the actor', async () => {
    profiles.turtle = profileTurtle(multibase, { controller: 'https://mallory.example/#me' });
    const result = await verifyNotification(await signed());
    expect(result.verified).toBe(false);
    expect(result.reason).toBe('controller-mismatch');
  });

  test('rejects a tampered notification', async () => {
    profiles.turtle = profileTurtle(multibase);
    const doc = await signed();
    doc.summary = 'tampered';
    const result = await verifyNotification(doc);
    expect(result.verified).toBe(false);
    expect(result.signer).toBeUndefined();
  });

  test('rejects a proof set and a proof without a verification method', async () => {
    profiles.turtle = profileTurtle(multibase);
    const doc = await signed();
    expect((await verifyNotification({ ...doc, proof: [doc.proof] })).reason).toBe('unsupported-proof-set');
    const { verificationMethod: _vm, ...bareProof } = doc.proof;
    expect((await verifyNotification({ ...doc, proof: bareProof })).reason).toBe('no-verification-method');
  });
});
