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

import { CompactEncrypt, compactDecrypt, FlattenedEncrypt, flattenedDecrypt, GeneralEncrypt, generalDecrypt, calculateJwkThumbprint, decodeProtectedHeader } from 'jose';

const CURVE = 'P-256';
const ENC = 'A256GCM';
const PBES2_ALG = 'PBES2-HS512+A256KW';
const PBES2_ITERATIONS = 600000;
// Applies when a new passphrase is chosen; existing shorter ones still unlock
export const PASSPHRASE_MIN_LENGTH = 16;

// Extractable so the private JWK can be exported during keystore creation. kid is the RFC 7638 JWK thumbprint.
export async function generateEncryptionKeypair() {
  const { publicKey, privateKey } = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: CURVE },
    true,
    ['deriveBits']
  );
  const jwk = await crypto.subtle.exportKey('jwk', publicKey);
  const kid = await calculateJwkThumbprint(jwk);
  return { publicKey, privateKey, kid };
}

// nanopub verifies RSASSA-PKCS1-v1_5 with SHA-256 and does not constrain the key size
export async function generateSigningKeypair() {
  const { publicKey, privateKey } = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify']
  );
  const jwk = await crypto.subtle.exportKey('jwk', publicKey);
  const kid = await calculateJwkThumbprint(jwk);
  return { publicKey, privateKey, kid };
}

// Ed25519 for Data Integrity (eddsa-rdfc-2022) assertions; separate from the RSA nanopub key
export async function generateEd25519Keypair() {
  const { publicKey, privateKey } = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', publicKey);
  const kid = await calculateJwkThumbprint(jwk);
  return { publicKey, privateKey, kid };
}

// use is not a thumbprint member, so kid is unaffected
export async function exportPublicKeyJWK(publicKey, kid) {
  const jwk = await crypto.subtle.exportKey('jwk', publicKey);
  const use = (jwk.kty === 'RSA' || jwk.kty === 'OKP') ? 'sig' : 'enc';
  return kid ? { ...jwk, use, kid } : { ...jwk, use };
}

export async function exportPrivateKeyJWK(privateKey, kid) {
  const jwk = await crypto.subtle.exportKey('jwk', privateKey);
  return kid ? { ...jwk, kid } : jwk;
}

function algorithmFor(jwk) {
  if (jwk?.kty === 'RSA') return { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  if (jwk?.kty === 'OKP') return { name: 'Ed25519' };
  return { name: 'ECDH', namedCurve: CURVE };
}

export async function importPublicKeyJWK(jwk) {
  const usages = (jwk?.kty === 'RSA' || jwk?.kty === 'OKP') ? ['verify'] : [];
  return crypto.subtle.importKey('jwk', jwk, algorithmFor(jwk), true, usages);
}

// Signing keys are extractable because nanopub-js takes the key as base64
export async function importPrivateKeyJWK(jwk, extractable = false) {
  const usages = (jwk?.kty === 'RSA' || jwk?.kty === 'OKP') ? ['sign'] : ['deriveBits'];
  return crypto.subtle.importKey('jwk', jwk, algorithmFor(jwk), extractable, usages);
}

export async function exportPrivateKeyBase64(privateKey) {
  return toBase64(await crypto.subtle.exportKey('pkcs8', privateKey));
}

export async function exportPublicKeyBase64(publicKey) {
  return toBase64(await crypto.subtle.exportKey('spki', publicKey));
}

function toBase64(buffer) {
  return btoa(String.fromCharCode(...new Uint8Array(buffer)));
}

function toPEM(buffer, label) {
  const base64 = toBase64(buffer);
  return `-----BEGIN ${label}-----\n${base64.match(/.{1,64}/g).join('\n')}\n-----END ${label}-----\n`;
}

function fromPEM(pem) {
  const base64 = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

// PKCS#8 does not name the algorithm, so try key agreement then signing
async function importPKCS8(pem) {
  const der = fromPEM(pem);
  try {
    return await crypto.subtle.importKey('pkcs8', der, { name: 'ECDH', namedCurve: CURVE }, true, ['deriveBits']);
  } catch {
    return crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, true, ['sign']);
  }
}

export async function privateKeyPEMToJWK(pem) {
  const jwk = await crypto.subtle.exportKey('jwk', await importPKCS8(pem));
  const publicKeyJWK = jwk.kty === 'RSA'
    ? { e: jwk.e, ext: true, key_ops: [], kty: jwk.kty, n: jwk.n, use: 'sig' }
    : { crv: jwk.crv, ext: true, key_ops: [], kty: jwk.kty, use: 'enc', x: jwk.x, y: jwk.y };
  const kid = await calculateJwkThumbprint(publicKeyJWK);
  return { privateKeyJWK: { ...jwk, kid }, publicKeyJWK: { ...publicKeyJWK, kid } };
}

// Extractable: this key is handed to the user
export async function privateKeyJWKToPEM(privateKeyJWK) {
  const usages = privateKeyJWK?.kty === 'RSA' ? ['sign'] : ['deriveBits'];
  const key = await crypto.subtle.importKey('jwk', privateKeyJWK, algorithmFor(privateKeyJWK), true, usages);
  return toPEM(await crypto.subtle.exportKey('pkcs8', key), 'PRIVATE KEY');
}

export async function publicKeyJWKToPEM(publicKeyJWK) {
  const key = await importPublicKeyJWK(publicKeyJWK);
  return toPEM(await crypto.subtle.exportKey('spki', key), 'PUBLIC KEY');
}

// Returns a flattened JWE JSON object: an encrypted JWK per RFC 7517 section 7
export async function wrapPrivateKeyJWK(privateKeyJWK, passphrase) {
  return new FlattenedEncrypt(new TextEncoder().encode(JSON.stringify(privateKeyJWK)))
    .setProtectedHeader({ alg: PBES2_ALG, enc: ENC, cty: 'jwk+json' })
    .setKeyManagementParameters({ p2c: PBES2_ITERATIONS })
    .encrypt(new TextEncoder().encode(passphrase));
}

// maxPBES2Count must exceed PBES2_ITERATIONS; jose's default cap is 10000
export async function unwrapPrivateKeyJWK(jwe, passphrase) {
  const { plaintext } = await flattenedDecrypt(jwe, new TextEncoder().encode(passphrase), {
    keyManagementAlgorithms: [PBES2_ALG],
    contentEncryptionAlgorithms: [ENC],
    maxPBES2Count: 1000000
  });
  return JSON.parse(new TextDecoder().decode(plaintext));
}

// No kid headers: recipient entries stay anonymous so the document does not leak who has access; decryption relies on trial unwrap
export async function encryptContent(plaintext, recipientPublicKeys) {
  const data = new TextEncoder().encode(plaintext);

  if (recipientPublicKeys.length === 1) {
    return new CompactEncrypt(data)
      .setProtectedHeader({ alg: 'ECDH-ES', enc: ENC })
      .encrypt(recipientPublicKeys[0]);
  }

  const ge = new GeneralEncrypt(data).setProtectedHeader({ enc: ENC });
  for (const pubKey of recipientPublicKeys) {
    ge.addRecipient(pubKey).setUnprotectedHeader({ alg: 'ECDH-ES+A256KW' });
  }
  return JSON.stringify(await ge.encrypt());
}

export async function decryptContent(jwe, privateKey) {
  const trimmed = typeof jwe === 'string' ? jwe.trim() : jwe;
  if (typeof trimmed === 'string' && trimmed.startsWith('{')) {
    const { plaintext } = await generalDecrypt(JSON.parse(trimmed), privateKey);
    return new TextDecoder().decode(plaintext);
  }
  const { plaintext } = await compactDecrypt(trimmed, privateKey);
  return new TextDecoder().decode(plaintext);
}

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function base58btcDecode(str) {
  let value = 0n;
  for (const ch of str) {
    const idx = BASE58_ALPHABET.indexOf(ch);
    if (idx === -1) throw new Error('Invalid base58btc character');
    value = value * 58n + BigInt(idx);
  }
  const bytes = [];
  while (value > 0n) {
    bytes.unshift(Number(value & 0xffn));
    value >>= 8n;
  }
  for (const ch of str) {
    if (ch !== '1') break;
    bytes.unshift(0);
  }
  return new Uint8Array(bytes);
}

function base58btcEncode(bytes) {
  let value = 0n;
  for (const b of bytes) value = (value << 8n) | BigInt(b);
  let out = '';
  while (value > 0n) {
    out = BASE58_ALPHABET[Number(value % 58n)] + out;
    value /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = '1' + out;
  }
  return out;
}

// Multikey (multibase base58btc) for an Ed25519 public key: multicodec ed25519-pub (0xed01) + 32 raw bytes
export async function ed25519PublicKeyToMultibase(publicKey) {
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', publicKey));
  return 'z' + base58btcEncode(new Uint8Array([0xed, 0x01, ...raw]));
}

// multibase base58btc, for a Data Integrity proofValue
export function multibaseBase58Encode(bytes) {
  return 'z' + base58btcEncode(bytes);
}

export function multibaseBase58Decode(str) {
  if (typeof str !== 'string' || !str.startsWith('z')) throw new Error('Unsupported multibase prefix');
  return base58btcDecode(str.slice(1));
}

const P256_P = BigInt('0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff');
const P256_B = BigInt('0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b');

function modPow(base, exp, mod) {
  let result = 1n;
  base %= mod;
  while (exp > 0n) {
    if (exp & 1n) result = (result * base) % mod;
    base = (base * base) % mod;
    exp >>= 1n;
  }
  return result;
}

function bytesToBigInt(bytes) {
  let value = 0n;
  for (const b of bytes) value = (value << 8n) | BigInt(b);
  return value;
}

function bigIntTo32Bytes(value) {
  const bytes = new Uint8Array(32);
  for (let i = 31; i >= 0; i--) {
    bytes[i] = Number(value & 0xffn);
    value >>= 8n;
  }
  return bytes;
}

function bytesToBase64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// p % 4 == 3, so sqrt(c) = c^((p+1)/4)
function decompressP256(compressed) {
  const x = bytesToBigInt(compressed.subarray(1));
  if (x >= P256_P) return null;
  const y2 = (((modPow(x, 3n, P256_P) - 3n * x % P256_P) % P256_P + P256_P) % P256_P + P256_B) % P256_P;
  const y = modPow(y2, (P256_P + 1n) / 4n, P256_P);
  if ((y * y) % P256_P !== y2) return null;
  const yParity = BigInt(compressed[0] & 1);
  return { x, y: (y & 1n) === yParity ? y : P256_P - y };
}

// Decodes a multibase base58btc Multikey to a JWK: Ed25519 (0xed01) or p256-pub (0x8024); null otherwise
export function multikeyToJWK(multibase) {
  if (typeof multibase !== 'string' || !multibase.startsWith('z')) return null;
  let data;
  try {
    data = base58btcDecode(multibase.slice(1));
  } catch {
    return null;
  }
  if (data.length < 2) return null;

  if (data[0] === 0xed && data[1] === 0x01) {
    const key = data.subarray(2);
    if (key.length !== 32) return null;
    return { kty: 'OKP', crv: 'Ed25519', x: bytesToBase64url(key) };
  }

  if (data[0] === 0x80 && data[1] === 0x24) {
    const key = data.subarray(2);
    let x, y;
    if (key.length === 33 && (key[0] === 2 || key[0] === 3)) {
      const point = decompressP256(key);
      if (!point) return null;
      ({ x, y } = point);
    } else if (key.length === 65 && key[0] === 4) {
      x = bytesToBigInt(key.subarray(1, 33));
      y = bytesToBigInt(key.subarray(33));
    } else {
      return null;
    }
    return {
      kty: 'EC',
      crv: CURVE,
      x: bytesToBase64url(bigIntTo32Bytes(x)),
      y: bytesToBase64url(bigIntTo32Bytes(y))
    };
  }

  return null;
}

export function getJWEKids(jwe) {
  const kids = new Set();
  let obj = jwe;
  if (typeof jwe === 'string' && jwe.trim().startsWith('{')) {
    try { obj = JSON.parse(jwe); } catch {}
  }
  try {
    const header = decodeProtectedHeader(obj);
    if (header?.kid) kids.add(header.kid);
  } catch {}
  if (obj && typeof obj === 'object') {
    if (obj.header?.kid) kids.add(obj.header.kid);
    if (Array.isArray(obj.recipients)) {
      obj.recipients.forEach(r => { if (r?.header?.kid) kids.add(r.header.kid); });
    }
  }
  return [...kids];
}

export function isJWE(content) {
  if (typeof content !== 'string') return false;
  const trimmed = content.trim();
  if (/^[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]*\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+$/.test(trimmed)) {
    return true;
  }
  try {
    const parsed = JSON.parse(trimmed);
    return typeof parsed === 'object' && parsed !== null
      && 'ciphertext' in parsed && 'protected' in parsed;
  } catch {
    return false;
  }
}
