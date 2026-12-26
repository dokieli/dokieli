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

// Cross-checks dokieli's eddsa-rdfc-2022 against the Digital Bazaar reference libraries.
// Dev-only: the @digitalbazaar/* packages are devDependencies. Offline and deterministic:
// contexts are served from bundled copies, so no network is touched.
import { describe, test, expect } from 'vitest';
import { securityLoader } from '@digitalbazaar/security-document-loader';
import * as multikeyCtx from '@digitalbazaar/multikey-context';
import * as Ed25519Multikey from '@digitalbazaar/ed25519-multikey';
import { cryptosuite as eddsa } from '@digitalbazaar/eddsa-rdfc-2022-cryptosuite';
import { DataIntegrityProof } from '@digitalbazaar/data-integrity';
import jsigs from 'jsonld-signatures';

import { createProof, verifyProof } from '../../src/data-integrity.js';
import { generateEd25519Keypair, ed25519PublicKeyToMultibase, multikeyToJWK, multibaseBase58Decode } from '../../src/crypto.js';

const { purposes: { AssertionProofPurpose } } = jsigs;

const V2 = 'https://www.w3.org/ns/credentials/v2';
const MK = 'https://w3id.org/security/multikey/v1';
const CTRL = 'https://example.org/issuer';
const VM = CTRL + '#key-1';
const CREATED = '2026-12-26T10:00:00Z';
const DOC = { '@context': [V2, { ex: 'https://example.org/#' }], 'ex:message': 'Test' };

const b64url = u8 => Buffer.from(u8).toString('base64url');

function envFor(publicKeyMultibase) {
  const vmDoc = { '@context': MK, id: VM, type: 'Multikey', controller: CTRL, publicKeyMultibase };
  const controllerDoc = { '@context': V2, id: CTRL, assertionMethod: [vmDoc] };
  const l = securityLoader();
  l.addStatic(MK, multikeyCtx.CONTEXT);
  l.addStatic(VM, vmDoc);
  l.addStatic(CTRL, controllerDoc);
  return { documentLoader: l.build(), controllerDoc };
}

describe('data-integrity.js interop with @digitalbazaar/eddsa-rdfc-2022-cryptosuite', () => {
  test('Digital Bazaar verifies a document dokieli signed', async () => {
    const { publicKey, privateKey } = await generateEd25519Keypair();
    const { documentLoader, controllerDoc } = envFor(await ed25519PublicKeyToMultibase(publicKey));

    const signed = await createProof(structuredClone(DOC), { privateKey, verificationMethod: VM, created: CREATED, documentLoader });
    const result = await jsigs.verify(structuredClone(signed), {
      suite: new DataIntegrityProof({ cryptosuite: eddsa }),
      purpose: new AssertionProofPurpose({ controller: controllerDoc }),
      documentLoader
    });

    expect(result.verified).toBe(true);
  });

  test('dokieli verifies a document Digital Bazaar signed', async () => {
    const keyPair = await Ed25519Multikey.generate({ controller: CTRL, id: VM });
    const { publicKeyMultibase } = await keyPair.export({ publicKey: true });
    const { documentLoader } = envFor(publicKeyMultibase);

    const signed = await jsigs.sign(structuredClone(DOC), {
      suite: new DataIntegrityProof({ signer: keyPair.signer(), cryptosuite: eddsa, date: CREATED }),
      purpose: new AssertionProofPurpose(),
      documentLoader
    });
    const publicKey = await crypto.subtle.importKey('jwk', multikeyToJWK(publicKeyMultibase), { name: 'Ed25519' }, true, ['verify']);
    const result = await verifyProof(structuredClone(signed), { publicKey, documentLoader });

    expect(result.verified).toBe(true);
  });

  test('dokieli and Digital Bazaar produce the same proofValue for the same key and input', async () => {
    const keyPair = await Ed25519Multikey.generate({ controller: CTRL, id: VM });
    const { publicKeyMultibase, secretKeyMultibase } = await keyPair.export({ publicKey: true, secretKey: true });
    const { documentLoader } = envFor(publicKeyMultibase);

    // ed25519-multikey secret holds the 32-byte seed followed by the 32-byte public key, after the 0x8026 prefix
    const jwk = {
      kty: 'OKP', crv: 'Ed25519',
      d: b64url(multibaseBase58Decode(secretKeyMultibase).slice(2, 34)),
      x: b64url(multibaseBase58Decode(publicKeyMultibase).slice(2)),
      key_ops: ['sign'], ext: true
    };
    const privateKey = await crypto.subtle.importKey('jwk', jwk, { name: 'Ed25519' }, false, ['sign']);

    const dokieliSigned = await createProof(structuredClone(DOC), { privateKey, verificationMethod: VM, created: CREATED, documentLoader });
    const dbSigned = await jsigs.sign(structuredClone(DOC), {
      suite: new DataIntegrityProof({ signer: keyPair.signer(), cryptosuite: eddsa, date: CREATED }),
      purpose: new AssertionProofPurpose(),
      documentLoader
    });

    expect(dokieliSigned.proof.proofValue).toBe(dbSigned.proof.proofValue);
  });
});
