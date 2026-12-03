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

import { describe, it, expect, vi } from 'vitest';
import Config from '../../../src/config.js';
import { readAccessRequest, watchInbox } from '../../../src/ui/accessRequests.js';

const request = files => `@prefix as: <https://www.w3.org/ns/activitystreams#>.
<#request> a as:Request; as:actor <https://bob.example/profile#me>; as:object <#intent>.
<#intent> a as:Create; as:actor <https://bob.example/profile#me>; ${files.map(file => `as:object <${file}>`).join('; ')}; as:context <https://alice.example/notes/trip.html>.`;

const resources = {
  'https://alice.example/inbox/save': request(['https://alice.example/notes/trip/media/images/map.png', 'https://alice.example/notes/trip/media/css/basic.css']),
  'https://alice.example/inbox/change': `@prefix as: <https://www.w3.org/ns/activitystreams#>.
<#request> a as:Request; as:actor <https://bob.example/profile#me>; as:object <#files>.
<#files> a as:Update; as:object <https://alice.example/notes/trip/media/images/map.png>.
<#folder> a as:Update; as:object <https://alice.example/notes/trip/>.`,
  'https://alice.example/inbox/': `@prefix ldp: <http://www.w3.org/ns/ldp#>. <https://alice.example/inbox/> ldp:contains <https://alice.example/inbox/save>.`,
  'https://alice.example/inbox/elsewhere': request(['https://alice.example/notes/other.png'])
};

vi.mock('../../../src/graph.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getResourceGraph: vi.fn(async url => {
      if (!resources[url]) throw new Error('Not found');
      return { graph: await actual.getGraphFromData(resources[url], { subjectURI: url, contentType: 'text/turtle' }) };
    })
  };
});

vi.mock('../../../src/wac.js', () => ({ getACLContext: vi.fn(async () => { throw new Error('No ACL'); }) }));
vi.mock('../../../src/collab.js', () => ({ findSubscriptionService: vi.fn(async () => null) }));
vi.mock('../../../src/activity.js', () => ({ notifyInbox: vi.fn() }));
vi.mock('../../../src/doc.js', () => ({
  addMessageToLog: vi.fn(),
  showActionMessage: (node, { content }) => {
    node.insertAdjacentHTML('beforeend', `<li id="request-message">${content}</li>`);
    return 'request-message';
  }
}));

describe('requests to save files for a document', () => {
  it('are read as asking to read and write the files in the folder of the document', async () => {
    const result = await readAccessRequest('https://alice.example/inbox/save', 'https://alice.example/notes/trip.html');

    expect(result).toMatchObject({ agent: 'https://bob.example/profile#me', modes: ['Read', 'Write'], folder: true });
    expect(result.changes).toEqual({ create: ['https://alice.example/notes/trip/media/images/map.png', 'https://alice.example/notes/trip/media/css/basic.css'], update: [], folder: false });
  });

  it('read changes to existing files and to the folder as such', async () => {
    const result = await readAccessRequest('https://alice.example/inbox/change', 'https://alice.example/notes/trip.html');

    expect(result.changes).toEqual({ create: [], update: ['https://alice.example/notes/trip/media/images/map.png'], folder: true });
  });

  it('are left alone when a file is outside the folder of the document', async () => {
    expect(await readAccessRequest('https://alice.example/inbox/elsewhere', 'https://alice.example/notes/trip.html')).toBeNull();
  });

  it('can be ignored, which removes them from the inbox without answering', async () => {
    const remove = vi.fn(async () => new Response(null, { status: 205 }));
    Config.Storage = { ...Config.Storage, delete: remove };
    Config.DocumentURL = 'https://alice.example/notes/trip.html';
    const { notifyInbox } = await import('../../../src/activity.js');

    await watchInbox('https://alice.example/inbox/', 'https://alice.example/notes/trip.html');
    document.querySelector('#request-message .access-request-ignore').click();

    await vi.waitFor(() => expect(remove).toHaveBeenCalledWith('https://alice.example/inbox/save'));
    expect(notifyInbox).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(document.querySelector('#request-message button')).toBeNull());
  });
});
