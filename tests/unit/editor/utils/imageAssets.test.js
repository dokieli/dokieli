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
import Config from '../../../../src/config.js';
import { registerBlobAsset, rewriteBlobImagesToRelative, uploadBlobAssets, keepUploadedBlobAssets, resolveAuthenticatedImages, restoreResolvedImageSources } from '../../../../src/editor/utils/imageAssets.js';
import { ImageResizeView } from '../../../../src/editor/nodeviews/imageResize.js';
import { schema } from '../../../../src/editor/schema/base.js';
import { EditorState } from 'prosemirror-state';

const showAssetFolderNotAllowed = vi.fn();
vi.mock('../../../../src/ui/assetFolderAccess.js', () => ({ showAssetFolderNotAllowed: (...args) => showAssetFolderNotAllowed(...args) }));

vi.mock('../../../../src/graph.js', async (importOriginal) => ({
  ...(await importOriginal()),
  getLinkRelationFromHead: vi.fn(async () => ['diagram.png.meta'])
}));

describe('uploadBlobAssets', () => {
  it('asks to add the images it was not allowed to save, and to change the folder when it cannot tell', async () => {
    const refused = Object.assign(new Error('Forbidden'), { status: 403 });
    const head = vi.fn(async url => {
      if (url.endsWith('/trip/') || url.endsWith('.png') && url.includes('old')) return new Response(null, { status: 200 });
      if (url.includes('hidden')) throw Object.assign(new Error('Forbidden'), { status: 403 });
      throw Object.assign(new Error('Not found'), { status: 404 });
    });
    Config.Storage = { ...Config.Storage, head, put: vi.fn(async () => { throw refused; }) };
    registerBlobAsset('blob:https://alice.example/4', { name: 'map.png', type: 'image/png', arrayBuffer: async () => new ArrayBuffer(1) });
    registerBlobAsset('blob:https://alice.example/6', { name: 'old.png', type: 'image/png', arrayBuffer: async () => new ArrayBuffer(1) });
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
    const root = document.createElement('div');
    root.innerHTML = '<img src="blob:https://alice.example/4" /><img src="blob:https://alice.example/6" /><img src="blob:https://alice.example/gone" />';

    const results = await uploadBlobAssets('https://bob.example/notes/trip.html', rewriteBlobImagesToRelative(root, 'https://bob.example/notes/trip.html'));

    await vi.waitFor(() => expect(showAssetFolderNotAllowed).toHaveBeenCalled());
    const [error] = showAssetFolderNotAllowed.mock.calls.at(-1);
    expect(error.documentURL).toBe('https://bob.example/notes/trip.html');
    expect(error.changes).toEqual({ create: ['https://bob.example/notes/trip/media/images/map.png'], update: ['https://bob.example/notes/trip/media/images/old.png'], folder: false });
    expect(results[2].status).toBe('rejected');

    showAssetFolderNotAllowed.mockClear();
    registerBlobAsset('blob:https://alice.example/7', { name: 'hidden.png', type: 'image/png', arrayBuffer: async () => new ArrayBuffer(1) });
    root.innerHTML = '<img src="blob:https://alice.example/7" />';
    await uploadBlobAssets('https://bob.example/notes/trip.html', rewriteBlobImagesToRelative(root, 'https://bob.example/notes/trip.html'));
    await vi.waitFor(() => expect(showAssetFolderNotAllowed).toHaveBeenCalled());
    expect(showAssetFolderNotAllowed.mock.calls[0][0].changes).toEqual({ create: [], update: [], folder: true });
    vi.restoreAllMocks();
  });

  it('describes each uploaded image with its alt and caption in its describedby resource', async () => {
    const put = vi.fn(async () => new Response(null, { status: 201 }));
    const patch = vi.fn(async () => new Response(null, { status: 205 }));
    Config.Storage = { ...Config.Storage, head: vi.fn(async () => new Response(null, { status: 200 })), put, patchWithConneg: patch };

    const root = document.createElement('div');
    root.innerHTML = '<img src="blob:https://alice.example/1" alt="A very handsome daddy <3" title="He says &quot;hi&quot;" />';
    registerBlobAsset('blob:https://alice.example/1', { name: 'diagram.png', type: 'image/png', arrayBuffer: async () => new ArrayBuffer(1) });

    const mapping = rewriteBlobImagesToRelative(root, 'https://alice.example/docs/page.html');
    await uploadBlobAssets('https://alice.example/docs/page.html', mapping);

    expect(root.querySelector('img').getAttribute('src')).toBe('page/media/images/diagram.png');
    expect(put.mock.calls[0][0]).toBe('https://alice.example/docs/page/media/images/diagram.png');
    expect(patch).toHaveBeenCalledWith('https://alice.example/docs/page/media/images/diagram.png.meta', {
      insert: '<https://alice.example/docs/page/media/images/diagram.png> <http://purl.org/dc/terms/title> "A very handsome daddy <3" ;\n  <http://purl.org/dc/terms/description> "He says \\"hi\\"" .\n'
    });
  });
});

describe('resolveAuthenticatedImages', () => {
  const signIn = get => {
    Config.Session = { isActive: true };
    Config.User = { ...Config.User, Storage: ['https://alice.example/'] };
    Config.Storage = { ...Config.Storage, get };
    globalThis.URL.createObjectURL = vi.fn(() => 'blob:https://alice.example/resolved');
  };

  it('shows images on the signed-in storage that do not load without signing in, and saves their address', async () => {
    const get = vi.fn(async () => new Response('png', { status: 200 }));
    signIn(get);
    const root = document.createElement('div');
    root.innerHTML = '<img src="https://alice.example/docs/media/images/bike.png" alt="A bike" />';
    root.querySelectorAll('img').forEach(img => Object.defineProperty(img, 'complete', { value: true }));

    await resolveAuthenticatedImages(root);

    expect(get).toHaveBeenCalledWith('https://alice.example/docs/media/images/bike.png', { 'Accept': 'image/*' });
    expect(root.querySelector('img').getAttribute('src')).toBe('blob:https://alice.example/resolved');
    rewriteBlobImagesToRelative(root);
    expect(root.querySelector('img').getAttribute('src')).toBe('https://alice.example/docs/media/images/bike.png');
  });

  it('gives the editor the address of an image shown from the signed-in storage', async () => {
    signIn(vi.fn(async () => new Response('png', { status: 200 })));
    const root = document.createElement('div');
    root.innerHTML = '<img src="https://alice.example/docs/media/images/car.png" />';
    root.querySelectorAll('img').forEach(img => Object.defineProperty(img, 'complete', { value: true }));

    await resolveAuthenticatedImages(root);
    expect(root.querySelector('img').getAttribute('src')).toBe('blob:https://alice.example/resolved');

    restoreResolvedImageSources(root);
    expect(root.querySelector('img').getAttribute('src')).toBe('https://alice.example/docs/media/images/car.png');
  });

  it('shows the editor image from the signed-in storage and keeps its address in the node', async () => {
    signIn(vi.fn(async () => new Response('png', { status: 200 })));
    const node = { type: 'img', attrs: { originalAttributes: { src: 'https://alice.example/docs/media/images/van.png' } } };
    const imagePrototype = Object.getPrototypeOf(document.createElement('img'));
    vi.spyOn(imagePrototype, 'complete', 'get').mockReturnValue(true);
    const view = new ImageResizeView(node, {}, () => 0);
    vi.restoreAllMocks();

    await vi.waitFor(() => expect(view.img.getAttribute('src')).toBe('blob:https://alice.example/resolved'));
    expect(node.attrs.originalAttributes.src).toBe('https://alice.example/docs/media/images/van.png');
  });

  it('leaves images that load without signing in, and images elsewhere', async () => {
    const get = vi.fn();
    signIn(get);
    const root = document.createElement('div');
    root.innerHTML = '<img src="https://alice.example/public.png" /><img src="https://bob.example/private.png" />';
    root.querySelectorAll('img').forEach(img => Object.defineProperty(img, 'complete', { value: true }));
    Object.defineProperty(root.querySelector('img'), 'naturalWidth', { value: 10 });

    await resolveAuthenticatedImages(root);

    expect(get).not.toHaveBeenCalled();
  });
});

describe('keepUploadedBlobAssets', () => {
  it('gives the images in the editor their saved address, so shared editing does not keep the local copy', () => {
    registerBlobAsset('blob:https://alice.example/5', { name: 'boat.png', type: 'image/png' });
    const img = schema.nodes.img.create({ originalAttributes: { alt: 'A boat', src: 'blob:https://alice.example/5' } });
    let state = EditorState.create({ schema, doc: schema.nodes.doc.create(null, schema.nodes.p.create(null, img)) });
    Config.Editor = { editorView: { get state() { return state; }, dispatch: tr => { state = state.apply(tr); } } };
    Config.DocumentURL = 'https://alice.example/notes/trip.html';
    const root = document.createElement('div');
    root.innerHTML = '<img src="blob:https://alice.example/5" />';

    keepUploadedBlobAssets(rewriteBlobImagesToRelative(root, Config.DocumentURL), [{ status: 'fulfilled' }], Config.DocumentURL);

    expect(state.doc.firstChild.firstChild.attrs.originalAttributes).toEqual({ alt: 'A boat', src: 'trip/media/images/boat.png' });
  });

  it('keeps showing uploaded images and saves them at their uploaded address next time', () => {
    registerBlobAsset('blob:https://alice.example/2', { name: 'cat.png', type: 'image/png' });
    registerBlobAsset('blob:https://alice.example/3', { name: 'dog.png', type: 'image/png' });
    const root = document.createElement('div');
    root.innerHTML = '<img src="blob:https://alice.example/2" /><img src="blob:https://alice.example/3" />';
    const mapping = rewriteBlobImagesToRelative(root);

    keepUploadedBlobAssets(mapping, [{ status: 'fulfilled' }, { status: 'rejected' }]);

    root.innerHTML = '<img src="blob:https://alice.example/2" /><img src="blob:https://alice.example/3" />';
    const again = rewriteBlobImagesToRelative(root);
    expect(root.querySelectorAll('img')[0].getAttribute('src')).toBe('media/images/cat.png');
    expect(again.map(({ relativePath }) => relativePath)).toEqual(['media/images/dog.png']);
  });
});
