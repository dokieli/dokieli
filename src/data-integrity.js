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

import jsonld from 'jsonld';
import { multibaseBase58Encode, multibaseBase58Decode } from './crypto.js';

// W3C Data Integrity proofs. Sign is Ed25519 (eddsa-rdfc-2022); verify also accepts ECDSA P-256 (ecdsa-rdfc-2019).
const VERIFY_ALGORITHMS = { 'eddsa-rdfc-2022': 'Ed25519', 'ecdsa-rdfc-2019': 'ECDSA' };

function cryptosuiteForKey(privateKey) {
  return privateKey?.algorithm?.name === 'ECDSA' ? 'ecdsa-rdfc-2019' : 'eddsa-rdfc-2022';
}

function signAlgorithmFor(cryptosuite) {
  return cryptosuite === 'ecdsa-rdfc-2019' ? { name: 'ECDSA', hash: 'SHA-256' } : 'Ed25519';
}

// jsonld wants a (url) => {contextUrl, documentUrl, document} function; graph.js's loader is an rdf-ext style object with .load, so accept either
function toJsonldLoader(loader) {
  if (!loader || typeof loader === 'function') return loader;
  return async (url) => ({ contextUrl: null, documentUrl: url, document: await loader.load(url) });
}

async function canonicalize(doc, { documentLoader, safe = true } = {}) {
  const options = { algorithm: 'RDFC-1.0', format: 'application/n-quads', safe };
  const loader = toJsonldLoader(documentLoader);
  if (loader) options.documentLoader = loader;
  return jsonld.canonize(doc, options);
}

async function sha256(input) {
  const data = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  return new Uint8Array(await crypto.subtle.digest('SHA-256', data));
}

// hashData is SHA-256(canonical proof config) followed by SHA-256(canonical document), in that order
async function hashData(unsecuredDocument, proofConfig, options) {
  const proofConfigHash = await sha256(await canonicalize(proofConfig, options));
  const transformedHash = await sha256(await canonicalize(unsecuredDocument, options));
  const out = new Uint8Array(proofConfigHash.length + transformedHash.length);
  out.set(proofConfigHash, 0);
  out.set(transformedHash, proofConfigHash.length);
  return out;
}

export async function createProof(unsecuredDocument, options = {}) {
  const { privateKey, verificationMethod, proofPurpose = 'assertionMethod', created, domain, challenge, id } = options;
  if (!privateKey || !verificationMethod) {
    throw new Error('createProof requires a privateKey and a verificationMethod');
  }

  const cryptosuite = options.cryptosuite || cryptosuiteForKey(privateKey);
  const proofConfig = {
    '@context': unsecuredDocument['@context'],
    ...(id ? { id } : {}),
    type: 'DataIntegrityProof',
    cryptosuite,
    created: created || new Date().toISOString(),
    verificationMethod,
    proofPurpose
  };
  if (domain) proofConfig.domain = domain;
  if (challenge) proofConfig.challenge = challenge;

  const { proof: _existingProof, ...unsecured } = unsecuredDocument;
  const data = await hashData(unsecured, proofConfig, options);
  const signature = new Uint8Array(await crypto.subtle.sign(signAlgorithmFor(cryptosuite), privateKey, data));

  const { '@context': _ctx, ...proof } = proofConfig;
  proof.proofValue = multibaseBase58Encode(signature);
  return { ...unsecuredDocument, proof };
}

export async function verifyProof(securedDocument, options = {}) {
  const { publicKey } = options;
  const proof = securedDocument.proof;

  if (!proof) return { verified: false, reason: 'no-proof' };
  // A proof set or chain needs every member checked; rejecting beats overstating
  if (Array.isArray(proof)) return { verified: false, reason: 'unsupported-proof-set' };
  if (proof.type !== 'DataIntegrityProof') return { verified: false, reason: 'unsupported-proof-type' };
  const algorithm = VERIFY_ALGORITHMS[proof.cryptosuite];
  if (!algorithm) return { verified: false, reason: 'unsupported-cryptosuite' };
  if (proof.proofPurpose !== 'assertionMethod') return { verified: false, reason: 'unsupported-proof-purpose' };
  if (typeof proof.verificationMethod !== 'string' || !proof.verificationMethod) return { verified: false, reason: 'no-verification-method' };
  if (!publicKey) return { verified: false, reason: 'no-key' };

  const { proofValue, '@context': _pc, ...proofOptions } = proof;
  if (typeof proofValue !== 'string') return { verified: false, reason: 'invalid-proof-value' };
  let signature;
  try {
    signature = multibaseBase58Decode(proofValue);
  } catch {
    return { verified: false, reason: 'invalid-proof-value' };
  }

  const proofConfig = { '@context': securedDocument['@context'], ...proofOptions };
  const { proof: _omit, ...unsecured } = securedDocument;
  const data = await hashData(unsecured, proofConfig, options);

  const verifyAlgorithm = algorithm === 'ECDSA' ? { name: 'ECDSA', hash: 'SHA-256' } : 'Ed25519';
  let verified = false;
  try {
    verified = await crypto.subtle.verify(verifyAlgorithm, publicKey, signature, data);
  }
  catch {
    return { verified: false, reason: 'key-mismatch', cryptosuite: proof.cryptosuite, verificationMethod: proof.verificationMethod };
  }
  return {
    verified,
    reason: verified ? undefined : 'signature-mismatch',
    cryptosuite: proof.cryptosuite,
    verificationMethod: proof.verificationMethod
  };
}
