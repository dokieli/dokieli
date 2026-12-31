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

import { describe, test, expect, beforeAll } from 'vitest';
import { createProof, verifyProof } from '../../src/data-integrity.js';
import { generateEd25519Keypair } from '../../src/crypto.js';

// Inline context so canonicalisation needs no network. Terms map to the real AS2 and security IRIs.
const CTX = {
  '@version': 1.1,
  id: '@id',
  type: '@type',
  sec: 'https://w3id.org/security#',
  as: 'https://www.w3.org/ns/activitystreams#',
  xsd: 'http://www.w3.org/2001/XMLSchema#',
  Announce: 'as:Announce',
  actor: { '@id': 'as:actor', '@type': '@id' },
  object: { '@id': 'as:object', '@type': '@id' },
  target: { '@id': 'as:target', '@type': '@id' },
  summary: 'as:summary',
  DataIntegrityProof: 'sec:DataIntegrityProof',
  cryptosuite: 'sec:cryptosuite',
  created: { '@id': 'http://purl.org/dc/terms/created', '@type': 'xsd:dateTime' },
  verificationMethod: { '@id': 'sec:verificationMethod', '@type': '@id' },
  proofPurpose: { '@id': 'sec:proofPurpose', '@type': '@vocab' },
  assertionMethod: 'sec:assertionMethod',
  domain: 'sec:domain',
  challenge: 'sec:challenge'
};

const VM = 'https://alice.example/card#ed25519';
const CREATED = '2026-12-25T10:00:00Z';

function notification() {
  return {
    '@context': CTX,
    id: 'urn:uuid:3f2b8c7a',
    type: 'Announce',
    actor: 'https://alice.example/card#me',
    object: 'https://alice.example/post',
    target: 'https://bob.example/inbox/',
    summary: 'hello'
  };
}

describe('data-integrity', () => {
  let kp, other;

  beforeAll(async () => {
    kp = await generateEd25519Keypair();
    other = await generateEd25519Keypair();
  });

  test('round-trips sign then verify (eddsa-rdfc-2022)', async () => {
    const signed = await createProof(notification(), { privateKey: kp.privateKey, verificationMethod: VM, created: CREATED });
    expect(signed.proof.type).toBe('DataIntegrityProof');
    expect(signed.proof.cryptosuite).toBe('eddsa-rdfc-2022');
    expect(signed.proof.proofPurpose).toBe('assertionMethod');
    expect(signed.proof.proofValue.startsWith('z')).toBe(true);

    const result = await verifyProof(signed, { publicKey: kp.publicKey });
    expect(result.verified).toBe(true);
  });

  test('fails when the document is tampered', async () => {
    const signed = await createProof(notification(), { privateKey: kp.privateKey, verificationMethod: VM, created: CREATED });
    signed.summary = 'tampered';
    const result = await verifyProof(signed, { publicKey: kp.publicKey });
    expect(result.verified).toBe(false);
  });

  test('fails with the wrong public key', async () => {
    const signed = await createProof(notification(), { privateKey: kp.privateKey, verificationMethod: VM, created: CREATED });
    const result = await verifyProof(signed, { publicKey: other.publicKey });
    expect(result.verified).toBe(false);
  });

  test('rejects an unsupported cryptosuite', async () => {
    const signed = await createProof(notification(), { privateKey: kp.privateKey, verificationMethod: VM, created: CREATED });
    signed.proof.cryptosuite = 'eddsa-jcs-2022';
    const result = await verifyProof(signed, { publicKey: kp.publicKey });
    expect(result.verified).toBe(false);
    expect(result.reason).toBe('unsupported-cryptosuite');
  });

  test('rejects a non-assertionMethod proof purpose', async () => {
    const signed = await createProof(notification(), { privateKey: kp.privateKey, verificationMethod: VM, created: CREATED });
    signed.proof.proofPurpose = 'authentication';
    const result = await verifyProof(signed, { publicKey: kp.publicKey });
    expect(result.verified).toBe(false);
    expect(result.reason).toBe('unsupported-proof-purpose');
  });

  test('rejects a proof set rather than overstate what was checked', async () => {
    const signed = await createProof(notification(), { privateKey: kp.privateKey, verificationMethod: VM, created: CREATED });
    signed.proof = [signed.proof];
    const result = await verifyProof(signed, { publicKey: kp.publicKey });
    expect(result.verified).toBe(false);
    expect(result.reason).toBe('unsupported-proof-set');
  });

  test('rejects a proof that names no verification method', async () => {
    const signed = await createProof(notification(), { privateKey: kp.privateKey, verificationMethod: VM, created: CREATED });
    delete signed.proof.verificationMethod;
    const result = await verifyProof(signed, { publicKey: kp.publicKey });
    expect(result.verified).toBe(false);
    expect(result.reason).toBe('no-verification-method');
  });

  // Ed25519 is deterministic: same bytes signed, same proofValue
  test('signs over the document without any embedded proof', async () => {
    const base = await createProof(notification(), { privateKey: kp.privateKey, verificationMethod: VM, created: CREATED });
    const resigned = await createProof(base, { privateKey: kp.privateKey, verificationMethod: VM, created: CREATED });
    expect(resigned.proof.proofValue).toBe(base.proof.proofValue);
  });

  test('returns verified false, not an exception, when the key cannot run the algorithm', async () => {
    const signed = await createProof(notification(), { privateKey: kp.privateKey, verificationMethod: VM, created: CREATED });
    const rsa = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
    const result = await verifyProof(signed, { publicKey: rsa.publicKey });
    expect(result.verified).toBe(false);
    expect(result.reason).toBe('key-mismatch');
  });

  // Profile keys import for ECDH, not ECDSA, so accepting the suite would overstate what can be checked
  test('rejects an ecdsa-rdfc-2019 (P-256) proof as unsupported', async () => {
    const ec = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const signed = await createProof(notification(), { privateKey: ec.privateKey, verificationMethod: 'https://alice.example/card#p256', created: CREATED });
    expect(signed.proof.cryptosuite).toBe('ecdsa-rdfc-2019');
    const result = await verifyProof(signed, { publicKey: ec.publicKey });
    expect(result.verified).toBe(false);
    expect(result.reason).toBe('unsupported-cryptosuite');
  });
});
