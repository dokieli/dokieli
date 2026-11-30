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

const deviceStorage = new Map();
vi.mock('../../src/graph.js', async (importOriginal) => ({
  ...(await importOriginal()),
  getResourceOnlyRDF: vi.fn(async () => ({ graph: undefined }))
}));
vi.mock('../../src/wac.js', async (importOriginal) => ({
  ...(await importOriginal()),
  ensureSettingsDocument: vi.fn(async () => true)
}));
vi.mock('../../src/storage.js', async (importOriginal) => ({
  ...(await importOriginal()),
  getDeviceStorageItem: vi.fn(async key => deviceStorage.get(key)),
  setDeviceStorageItem: vi.fn(async (key, value) => { deviceStorage.set(key, value); })
}));

const { default: Config } = await import('../../src/config.js');
const { addToDocumentIndex, indexSavedDocument, removeFromDocumentIndex, DocumentClass } = await import('../../src/searchIndex.js');

const root = 'https://alice.example/';
const indexURL = `${root}settings/documents.ttl`;
const ns = Config.ns;

describe('document index', () => {
  let previous;
  let patch;

  beforeEach(() => {
    previous = { User: Config.User, Storage: Config.Storage };
    patch = vi.fn(async () => new Response(null, { status: 205 }));
    Config.Storage = { patchWithConneg: patch };
    Config.User = {
      IRI: `${root}profile/card#me`,
      Storage: [root],
      TypeIndex: {
        [ns.solid.privateTypeIndex.value]: {
          [`${root}settings/privateTypeIndex.ttl#documents`]: { [ns.solid.forClass.value]: DocumentClass, [ns.solid.instance.value]: indexURL }
        }
      }
    };
    deviceStorage.clear();
  });

  afterEach(() => {
    Config.User = previous.User;
    Config.Storage = previous.Storage;
  });

  it('adds, skips unchanged, and replaces changed entries', async () => {
    const url = `${root}notes/new-${Date.now()}.html`;
    await addToDocumentIndex([{ url, title: 'First "draft"', modified: '2026-11-20T10:00:00Z' }]);
    expect(patch).toHaveBeenCalledTimes(1);
    const [patchedURL, first] = patch.mock.calls[0];
    expect(patchedURL).toBe(indexURL);
    expect(first.delete).toBeUndefined();
    expect(first.insert).toContain(`<${url}> a <${DocumentClass}> .`);
    expect(first.insert).toContain('"First \\"draft\\""');
    expect(first.insert).toContain(`<${Config.User.IRI}>`);

    await addToDocumentIndex([{ url, title: 'First "draft"', modified: '2026-11-20T10:00:00Z' }]);
    expect(patch).toHaveBeenCalledTimes(1);

    await addToDocumentIndex([{ url, title: 'Second', modified: '2026-11-21T10:00:00Z' }]);
    expect(patch).toHaveBeenCalledTimes(2);
    const second = patch.mock.calls[1][1];
    expect(second.delete).toContain('"First \\"draft\\""');
    expect(second.insert).toContain('"Second"');

    await addToDocumentIndex([{ url, title: 'From a listing' }], { onlyNew: true });
    expect(patch).toHaveBeenCalledTimes(2);

    await removeFromDocumentIndex(url);
    expect(patch.mock.calls[2][1].delete).toContain('"Second"');
  });

  it('leaves out documents that are not in the user storage', async () => {
    await addToDocumentIndex([{ url: 'https://bob.example/paper.html', title: 'Not mine' }]);
    expect(patch).not.toHaveBeenCalled();
  });

  it('indexes a saved document by its heading only, once until it changes', async () => {
    const url = `${root}notes/saved-${Date.now()}.html`;
    const html = '<html><head><title>Tab</title></head><body><main><article><h1>Paper   title</h1><section id="abstract"><p>Short summary.</p></section></article></main></body></html>';
    await indexSavedDocument(url, html);
    expect(patch).toHaveBeenCalledTimes(1);
    expect(patch.mock.calls[0][1].insert).toContain('"Paper title"');
    expect(patch.mock.calls[0][1].insert).not.toContain('Short summary');

    await indexSavedDocument(url, html);
    expect(patch).toHaveBeenCalledTimes(1);

    await indexSavedDocument(url, html.replace('Paper   title', 'New title'));
    expect(patch).toHaveBeenCalledTimes(2);
  });

  it('keeps the editors, authors and contributors, with each name once and replaced when it changes', async () => {
    const url = `${root}notes/people-${Date.now()}.html`;
    const html = name => `<html><body about="" prefix="schema: http://schema.org/"><main><article><h1>With people</h1>
      <dl><dt>Editors</dt><dd><span rel="schema:editor"><a about="https://bob.example/#i" href="https://bob.example/" typeof="schema:Person"><span property="schema:name">${name}</span></a></span></dd></dl>
      <dl><dt>Authors</dt><dd><span rel="schema:author"><a about="https://carol.example/#i" href="https://carol.example/" typeof="schema:Person"><span property="schema:name">Carol</span></a></span></dd></dl>
      </article></main></body></html>`;
    await indexSavedDocument(url, html('Bob'));
    const first = patch.mock.calls[0][1].insert;
    expect(first).toContain(`<${url}> <http://schema.org/editor> <https://bob.example/#i> .`);
    expect(first).toContain(`<${url}> <http://schema.org/author> <https://carol.example/#i> .`);
    expect(first).toContain('<https://bob.example/#i> <http://schema.org/name> "Bob" .');

    await indexSavedDocument(url, html('Robert'));
    const second = patch.mock.calls[1][1];
    expect(second.delete).toContain('"Bob"');
    expect(second.insert).toContain('<https://bob.example/#i> <http://schema.org/name> "Robert" .');
  });
});
