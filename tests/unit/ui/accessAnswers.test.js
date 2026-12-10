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

const inbox = 'https://me.example/inbox/';
const now = new Date().toISOString();
const old = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

const resources = {
  [inbox]: `@prefix ldp: <http://www.w3.org/ns/ldp#>. @prefix dc: <http://purl.org/dc/terms/>. @prefix xsd: <http://www.w3.org/2001/XMLSchema#>.
<${inbox}> ldp:contains <${inbox}accepted>, <${inbox}again>, <${inbox}rewritten>, <${inbox}old>, <${inbox}note>.
<${inbox}again> dc:modified "${now}"^^xsd:dateTime.
<${inbox}rewritten> dc:modified "${now}"^^xsd:dateTime.
<${inbox}accepted> dc:modified "${now}"^^xsd:dateTime.
<${inbox}old> dc:modified "${old}"^^xsd:dateTime.
<${inbox}note> dc:modified "${now}"^^xsd:dateTime.`,
  [`${inbox}accepted`]: `@prefix as: <https://www.w3.org/ns/activitystreams#>.
<#a> a as:Accept; as:object <https://friend.example/inbox/request>; as:target <https://friend.example/notes/article/>; as:summary "<img src=x onerror=alert(1)>".`,
  [`${inbox}again`]: `@prefix as: <https://www.w3.org/ns/activitystreams#>.
<#a> a as:Accept; as:object <https://friend.example/inbox/request2>; as:target <https://friend.example/notes/article/>.`,
  [`${inbox}rewritten`]: `@prefix as: <https://www.w3.org/ns/activitystreams#>. @prefix xsd: <http://www.w3.org/2001/XMLSchema#>.
<#a> a as:Accept; as:object <https://friend.example/inbox/r3>; as:target <https://friend.example/long-ago.html>; as:updated "${old}"^^xsd:dateTime.`,
  [`${inbox}old`]: `@prefix as: <https://www.w3.org/ns/activitystreams#>.
<#a> a as:Accept; as:object <https://friend.example/inbox/r2>; as:target <https://friend.example/old.html>.`,
  [`${inbox}note`]: `@prefix as: <https://www.w3.org/ns/activitystreams#>.
<#a> a as:Announce; as:object <https://friend.example/x>.`
};

vi.mock('../../../src/graph.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getResourceGraph: vi.fn(async url => ({ graph: await actual.getGraphFromData(resources[url.split('#')[0]], { subjectURI: url.split('#')[0], contentType: 'text/turtle' }) }))
  };
});

vi.mock('../../../src/userInbox.js', () => ({
  onUserInboxItem: vi.fn(),
  watchUserInbox: vi.fn(async () => {})
}));

const showActionMessage = vi.fn();
const removeActionMessage = vi.fn();

vi.mock('../../../src/ui/assetFolderAccess.js', () => ({
  takeAssetFolderMessage: vi.fn(url => url === 'https://friend.example/notes/article/' ? 'cannot-save' : undefined)
}));
vi.mock('../../../src/doc.js', () => ({
  addMessageToLog: vi.fn(),
  removeActionMessage: (...args) => removeActionMessage(...args),
  showActionMessage: (...args) => showActionMessage(...args)
}));

describe('answers to access requests', () => {
  it('shows recent answers waiting in the inbox once per document, with their target, and not ones answered long ago', async () => {
    Config.User = { ...Config.User, IRI: 'https://me.example/profile#me', Inbox: [inbox] };
    const { watchAccessAnswers } = await import('../../../src/ui/accessAnswers.js');

    await watchAccessAnswers();
    await watchAccessAnswers();

    expect(showActionMessage).toHaveBeenCalledTimes(1);
    const { content, type } = showActionMessage.mock.calls[0][1];
    expect(type).toBe('success');
    expect(content).toContain('href="https://friend.example/notes/article/"');
    expect(content).not.toContain('onerror');
    expect(removeActionMessage).toHaveBeenCalledWith('cannot-save');
    const shown = localStorage.getItem('dokieli:shown-access-answers');
    [`${inbox}accepted`, `${inbox}again`, `${inbox}rewritten`, `${inbox}note`].forEach(item => expect(shown).toContain(item));
    expect(shown).not.toContain(`${inbox}old`);
  });
});
