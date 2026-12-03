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

import { describe, it, expect, vi, beforeEach } from 'vitest';
import Config from '../../src/config.js';
import { AssetFolderAccessError, assetFolderPath, assetFolderURL, ensureAssetFolder, syncAssetFolderAccess } from '../../src/assetFolder.js';

const ACL = 'http://www.w3.org/ns/auth/acl#';

vi.mock('../../src/graph.js', async (importOriginal) => ({
  ...(await importOriginal()),
  getLinkRelationFromHead: vi.fn(async () => ['.acl'])
}));

vi.mock('../../src/wac.js', () => ({
  getACLContext: vi.fn(async () => ({
    authorizations: [
      { id: 'a', blankNode: false, accessTo: [], default: [], agent: ['https://alice.example/profile#me'], agentClass: [], agentGroup: [], mode: ['Read', 'Write', 'Control'], origin: [], condition: [] },
      { id: 'b', blankNode: false, accessTo: [], default: [], agent: ['https://bob.example/profile#me'], agentClass: [], agentGroup: [], mode: ['Read', 'Write'], origin: [], condition: [] }
    ]
  }))
}));

const error = status => Object.assign(new Error(String(status)), { status });

function storage(headStatus, overrides = {}) {
  Config.Storage = {
    head: vi.fn(async () => { if (headStatus !== 200) throw error(headStatus); return new Response(null); }),
    put: vi.fn(async () => new Response(null, { status: 201 })),
    delete: vi.fn(async () => new Response(null, { status: 205 })),
    ...overrides
  };
  return Config.Storage;
}

describe('asset folder', () => {
  beforeEach(() => vi.clearAllMocks());

  it('is named after the document, next to it', () => {
    expect(assetFolderPath('https://alice.example/notes/article.html')).toBe('article/');
    expect(assetFolderURL('https://alice.example/notes/article.html#intro')).toBe('https://alice.example/notes/article/');
    expect(assetFolderPath('https://alice.example/notes/article')).toBe('article_files/');
  });

  it('is created with the access of the document', async () => {
    const { put } = storage(404);

    await ensureAssetFolder('https://alice.example/notes/one.html');

    expect(put.mock.calls[0].slice(0, 1)).toEqual(['https://alice.example/notes/one/']);
    const [aclURL, turtle] = put.mock.calls[1];
    expect(aclURL).toBe('https://alice.example/notes/one/.acl');
    expect(turtle).toContain(`<${ACL}accessTo> <https://alice.example/notes/one/>`);
    expect(turtle).toContain(`<${ACL}default> <https://alice.example/notes/one/>`);
    expect(turtle).toContain('<https://bob.example/profile#me>');
    expect(turtle).toContain(`<${ACL}Control>`);
  });

  it('is removed again when it cannot be given the access of the document', async () => {
    const { put, delete: remove } = storage(404);
    put.mockImplementation(async url => { if (url.endsWith('.acl')) throw error(403); return new Response(null, { status: 201 }); });

    await expect(ensureAssetFolder('https://alice.example/notes/two.html')).rejects.toBeInstanceOf(AssetFolderAccessError);
    expect(remove).toHaveBeenCalledWith('https://alice.example/notes/two/');
  });

  it('cannot be used when it cannot be created', async () => {
    const { put } = storage(404);
    put.mockRejectedValue(error(403));

    await expect(ensureAssetFolder('https://alice.example/notes/three.html')).rejects.toMatchObject({ folderURL: 'https://alice.example/notes/three/' });
  });

  it('keeps the access of the document when it exists', async () => {
    const { put } = storage(200);
    await syncAssetFolderAccess('https://alice.example/notes/four.html');
    expect(put.mock.calls[0][0]).toBe('https://alice.example/notes/four/.acl');

    storage(404);
    await syncAssetFolderAccess('https://alice.example/notes/five.html');
    expect(Config.Storage.put).not.toHaveBeenCalled();
  });
});
