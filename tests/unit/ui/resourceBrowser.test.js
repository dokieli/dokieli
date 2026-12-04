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

import { describe, it, expect, vi, afterEach } from 'vitest';
import Config from '../../../src/config.js';
import { createContainer, errorKeyFor } from '../../../src/ui/resourceBrowser.js';

describe('resource browser helpers', () => {
  const storage = Config.Storage;

  afterEach(() => {
    Config.Storage = storage;
    Config.User.IRI = undefined;
  });

  it('names the error for a status, telling a refused new folder name apart', () => {
    expect(errorKeyFor(403)).toBe('request-forbidden');
    expect(errorKeyFor(412)).toBe('precondition-failed');
    expect(errorKeyFor(412, 'createContainer')).toBe('precondition-failed-create-container-name');
    expect(errorKeyFor(401)).toBe('unauthenticated');
    Config.User.IRI = 'https://me.example/profile/card#me';
    expect(errorKeyFor(401)).toBe('invalid-credentials');
    expect(errorKeyFor(undefined)).toBe('default');
  });

  it('creates a folder with its title, only when it is not there yet', async () => {
    const patchWithConneg = vi.fn().mockResolvedValue({});
    Config.Storage = { patchWithConneg };
    const url = await createContainer('https://me.example/media', 'field notes');
    expect(url).toBe('https://me.example/media/field%20notes/');
    const [target, patch, options] = patchWithConneg.mock.calls[0];
    expect(target).toBe(url);
    expect(patch.insert).toContain('"""field notes"""');
    expect(options.headers['If-None-Match']).toBe('*');
  });

  it('puts an HTML folder description when the storage refuses the patch', async () => {
    const putWithConneg = vi.fn().mockResolvedValue({});
    Config.Storage = { patchWithConneg: vi.fn().mockRejectedValue(new Error('no')), putWithConneg };
    const url = await createContainer('https://me.example/', 'drafts/');
    expect(url).toBe('https://me.example/drafts/');
    const [, data, options] = putWithConneg.mock.calls[0];
    expect(data).toContain('drafts');
    expect(options.headers['Content-Type']).toBe('text/html');
  });

  it('passes on a refusal to create the folder', async () => {
    const error = Object.assign(new Error('forbidden'), { response: { status: 403 } });
    Config.Storage = { patchWithConneg: vi.fn().mockRejectedValue(error), putWithConneg: vi.fn().mockRejectedValue(error) };
    await expect(createContainer('https://me.example/', 'x')).rejects.toBe(error);
  });
});
