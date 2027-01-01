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

// Key state matrix: an existing user gains the Data Integrity key later without
// disturbing the nanopub key, and locking clears every purpose.
import { describe, test, expect, vi, beforeEach } from 'vitest';
import {
  createKeystore,
  unlockKeystore,
  lockKeystore,
  isUnlocked,
  hasKeystore,
  getSessionKid,
  getDataIntegritySigningKey,
  isDataIntegrityKeyPublished,
  isKeyPublished,
  publishDataIntegrityKey,
  removeKey,
  ASSERTION,
  DATA_INTEGRITY,
  KEY_AGREEMENT
} from 'src/keystore.js';
import Config from 'src/config.js';
import { patchResourceWithAcceptPatch } from 'src/fetcher.js';
import { getResourceGraph } from 'src/graph.js';

const mocks = vi.hoisted(() => ({ store: new Map() }));

vi.mock('src/storage.js', () => ({
  getEncryptedKeystore: vi.fn(async (purpose = 'keyAgreement') => mocks.store.get(purpose) ?? null),
  setEncryptedKeystore: vi.fn(async (doc, purpose = 'keyAgreement') => { mocks.store.set(purpose, doc); }),
  removeEncryptedKeystore: vi.fn(async (purpose = 'keyAgreement') => { mocks.store.delete(purpose); }),
  updateDeviceStorageProfile: vi.fn(),
}));

vi.mock('src/fetcher.js', () => ({
  getResource: vi.fn(),
  getResourceHead: vi.fn(),
  putResource: vi.fn(),
  postResource: vi.fn(),
  patchResourceWithAcceptPatch: vi.fn(),
}));

vi.mock('src/graph.js', () => ({
  getResourceGraph: vi.fn(),
  getLinkRelationFromHead: vi.fn(),
}));

vi.mock('src/wac.js', async (importOriginal) => ({
  ...(await importOriginal()),
  getACLContext: vi.fn(),
  cachedACLContext: vi.fn(),
}));

const PASSPHRASE = 'correct horse battery staple';

describe('keystore purposes', () => {
  beforeEach(() => {
    mocks.store.clear();
    lockKeystore();
    Config.User.IRI = 'https://alice.example/profile/card#me';
  });

  test('creating one purpose leaves the others absent', async () => {
    await createKeystore(PASSPHRASE, ASSERTION);
    expect(await hasKeystore(ASSERTION)).toBe(true);
    expect(await hasKeystore(DATA_INTEGRITY)).toBe(false);
    expect(await hasKeystore(KEY_AGREEMENT)).toBe(false);
  });

  test('the Data Integrity key can be added later without replacing the nanopub key', async () => {
    await createKeystore(PASSPHRASE, ASSERTION);
    const nanopubKid = getSessionKid(ASSERTION);

    await createKeystore(PASSPHRASE, DATA_INTEGRITY);
    expect(getSessionKid(ASSERTION)).toBe(nanopubKid);
    expect(await hasKeystore(ASSERTION)).toBe(true);
    expect(await hasKeystore(DATA_INTEGRITY)).toBe(true);
    expect(mocks.store.get('assertion').publicKeyJwk.kid).toBe(nanopubKid);
  });

  // Four PBKDF2 passes at 600k iterations; slow under a loaded full-suite run
  test('one unlock covers both signing purposes', async () => {
    await createKeystore(PASSPHRASE, ASSERTION);
    await createKeystore(PASSPHRASE, DATA_INTEGRITY);
    lockKeystore();
    expect(isUnlocked(ASSERTION)).toBe(false);
    expect(isUnlocked(DATA_INTEGRITY)).toBe(false);

    await unlockKeystore(PASSPHRASE);
    expect(isUnlocked(ASSERTION)).toBe(true);
    expect(isUnlocked(DATA_INTEGRITY)).toBe(true);
  }, 30000);

  test('locking clears the Data Integrity session and leaves it usable', async () => {
    await createKeystore(PASSPHRASE, DATA_INTEGRITY);
    expect(getDataIntegritySigningKey()).not.toBe(null);

    lockKeystore();
    expect(isUnlocked(DATA_INTEGRITY)).toBe(false);
    expect(getDataIntegritySigningKey()).toBe(null);
  });

  test('creating a key announces dokieli:keys so open views can refresh', async () => {
    const events = [];
    const listener = e => events.push(e.detail);
    document.addEventListener('dokieli:keys', listener);
    try {
      await createKeystore(PASSPHRASE, DATA_INTEGRITY);
    } finally {
      document.removeEventListener('dokieli:keys', listener);
    }
    expect(events).toHaveLength(1);
    expect(events[0].purpose).toBe(DATA_INTEGRITY);
    expect(events[0].kid).toBe(getSessionKid(DATA_INTEGRITY));
  });

  test('the signing key names its verification method under the WebID profile document', async () => {
    await createKeystore(PASSPHRASE, DATA_INTEGRITY);
    const material = getDataIntegritySigningKey();
    expect(material.verificationMethod).toBe(`https://alice.example/profile/card#key-${getSessionKid(DATA_INTEGRITY)}`);
  });

  test('publication state follows what the profile graph lists for assertion', async () => {
    expect(isDataIntegrityKeyPublished()).toBe(false);

    await createKeystore(PASSPHRASE, DATA_INTEGRITY);
    const keyIRI = `https://alice.example/profile/card#key-${getSessionKid(DATA_INTEGRITY)}`;
    try {
      Config.User.Graph = { out: () => ({ values: [] }) };
      expect(isDataIntegrityKeyPublished()).toBe(false);

      Config.User.Graph = { out: () => ({ values: ['https://alice.example/profile/card#key-other', keyIRI] }) };
      expect(isDataIntegrityKeyPublished()).toBe(true);

      lockKeystore();
      expect(isDataIntegrityKeyPublished()).toBe(false);
    } finally {
      delete Config.User.Graph;
    }
  });

  test('publishing the Data Integrity key announces dokieli:keys so the buttons catch up', async () => {
    await createKeystore(PASSPHRASE, DATA_INTEGRITY);
    const previousSession = Config.Session;
    Config.Session = { isActive: true };
    patchResourceWithAcceptPatch.mockResolvedValue({ status: 200 });
    getResourceGraph.mockResolvedValue({ graph: null });
    const events = [];
    const listener = e => events.push(e.detail);
    document.addEventListener('dokieli:keys', listener);
    try {
      await publishDataIntegrityKey();
    } finally {
      document.removeEventListener('dokieli:keys', listener);
      Config.Session = previousSession;
    }
    expect(events).toHaveLength(1);
    expect(events[0].published).toBe(`https://alice.example/profile/card#key-${getSessionKid(DATA_INTEGRITY)}`);
  });

  test('removing a key announces dokieli:keys so the buttons can fall back', async () => {
    const events = [];
    const listener = e => events.push(e.detail);
    document.addEventListener('dokieli:keys', listener);
    try {
      await removeKey({ kid: 'k1', iri: null, stored: false });
    } finally {
      document.removeEventListener('dokieli:keys', listener);
    }
    expect(events).toHaveLength(1);
    expect(events[0].removed).toBe('k1');
  });

  test('each purpose is published only under its own profile relation', async () => {
    await createKeystore(PASSPHRASE, ASSERTION);
    await createKeystore(PASSPHRASE, KEY_AGREEMENT);
    const assertionIRI = `https://alice.example/profile/card#key-${getSessionKid(ASSERTION)}`;
    const agreementIRI = `https://alice.example/profile/card#key-${getSessionKid(KEY_AGREEMENT)}`;
    try {
      Config.User.Graph = { out: rel => ({ values: rel.value === Config.ns.sec.assertionMethod.value ? [assertionIRI] : [agreementIRI] }) };
      expect(isKeyPublished(ASSERTION)).toBe(true);
      expect(isKeyPublished(KEY_AGREEMENT)).toBe(true);

      // The agreement key listed for assertion, and the other way round, count as unpublished
      Config.User.Graph = { out: rel => ({ values: rel.value === Config.ns.sec.assertionMethod.value ? [agreementIRI] : [assertionIRI] }) };
      expect(isKeyPublished(ASSERTION)).toBe(false);
      expect(isKeyPublished(KEY_AGREEMENT)).toBe(false);
    } finally {
      delete Config.User.Graph;
    }
  });
});
