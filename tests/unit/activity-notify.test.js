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

// Caller matrix for notifyInbox: a statements-only notification must keep its body
// in every serialisation the inbox negotiates, whether or not a signing key is unlocked.
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { notifyInbox } from 'src/activity.js';
import Config from 'src/config.js';

const captured = vi.hoisted(() => ({ posts: [], acceptPost: null, keyMaterial: null }));

vi.mock('@dokieli/notifications', async (importOriginal) => ({
  ...(await importOriginal()),
  getAcceptPost: vi.fn(async () => captured.acceptPost),
  postNotification: vi.fn(async (inbox, data, options) => {
    captured.posts.push({ inbox, data, options });
    return new Response(null, { status: 201 });
  })
}));

vi.mock('src/keystore.js', async (importOriginal) => ({
  ...(await importOriginal()),
  getDataIntegritySigningKey: vi.fn(() => captured.keyMaterial)
}));

const INBOX = 'https://bob.example/inbox/';
const OBJECT = 'https://alice.example/outbox/abc';
const CONTENT = 'Hello from the caller matrix';
const statements = `<dl about="${OBJECT}"><dt>Content</dt><dd property="https://www.w3.org/ns/activitystreams#content">${CONTENT}</dd></dl>`;

function send() {
  return notifyInbox({ type: ['as:Create'], inbox: INBOX, object: OBJECT, to: 'https://csarven.example/#i', statements });
}

describe('notifyInbox keeps statements bodies', () => {
  beforeEach(() => {
    captured.posts.length = 0;
    captured.acceptPost = null;
    captured.keyMaterial = null;
    Config.User.IRI = 'https://alice.example/profile/card#me';
  });

  test('statements survive to a JSON-LD inbox', async () => {
    captured.acceptPost = ['application/ld+json'];
    await send();
    const { data, options } = captured.posts[0];
    expect(options.contentType).toContain('application/ld+json');
    expect(data).toContain(CONTENT);
  });

  test('statements survive to a JSON-LD inbox when a signing key is unlocked', async () => {
    captured.acceptPost = ['application/ld+json'];
    captured.keyMaterial = { privateKey: {}, verificationMethod: 'https://alice.example/profile/card#key-x' };
    await send();
    const { data, options } = captured.posts[0];
    expect(options.contentType).toContain('application/ld+json');
    expect(data).toContain(CONTENT);
  });

  test('statements survive to an HTML inbox', async () => {
    captured.acceptPost = ['text/html'];
    await send();
    const { data, options } = captured.posts[0];
    expect(options.contentType).toContain('text/html');
    expect(data).toContain(CONTENT);
  });

  test('a note activity sends its body as model JSON-LD', async () => {
    captured.acceptPost = ['application/ld+json'];
    const note = { id: 'https://alice.example/annotations/a1', motivatedBy: 'oa:replying', body: [{ value: 'Reply body text' }], target: { source: 'https://doc.example/' } };
    await notifyInbox({ type: ['as:Create'], inbox: INBOX, object: note.id, to: 'https://csarven.example/#i', note });
    const { data, options } = captured.posts[0];
    expect(options.contentType).toContain('application/ld+json');
    expect(data).toContain('Reply body text');
  });

  test('the JSON-LD body is the same with and without an unlocked key', async () => {
    // as:updated carries the send time; everything else must be identical
    const stripUpdated = body => JSON.parse(body).filter(node => !node['https://www.w3.org/ns/activitystreams#updated']);
    captured.acceptPost = ['application/ld+json'];
    await send();
    const without = captured.posts[0].data;
    captured.keyMaterial = { privateKey: {}, verificationMethod: 'https://alice.example/profile/card#key-x' };
    await send();
    const withKey = captured.posts[1].data;
    expect(stripUpdated(withKey)).toEqual(stripUpdated(without));
  });
});
