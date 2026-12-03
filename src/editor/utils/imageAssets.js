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

import Config from '../../config.js';
import { getBaseURL } from '../../uri.js';
import { getLinkRelationFromHead } from '../../graph.js';
import { turtleString } from '../../util.js';
import { AssetFolderAccessError, assetFolderPath, assetFolderURL, ensureAssetFolder, resourceStatus } from '../../assetFolder.js';

const blobAssets = new Map();

export function registerBlobAsset(blobURL, file) {
  if (!blobURL || !file) return;
  blobAssets.set(blobURL, { kind: 'upload', file });
}

export function registerAuthResolvedBlob(blobURL, originalSrc) {
  if (!blobURL || !originalSrc) return;
  blobAssets.set(blobURL, { kind: 'auth', originalSrc });
}

export function getBlobAsset(blobURL) {
  return blobAssets.get(blobURL);
}

export function keepUploadedBlobAssets(mapping, results, storageIRI) {
  const saved = new Map();
  mapping.forEach(({ blobURL, relativePath }, i) => {
    if (results[i]?.status !== 'fulfilled') return;
    const address = storageIRI && storageIRI !== Config.DocumentURL ? getBaseURL(storageIRI) + relativePath : relativePath;
    registerAuthResolvedBlob(blobURL, address);
    resolvedImages.set(new URL(address, storageIRI || document.baseURI).href, Promise.resolve(blobURL));
    saved.set(blobURL, address);
  });
  useSavedImageAddresses(saved);
}

function useSavedImageAddresses(saved) {
  const view = Config.Editor?.editorView;
  if (!saved.size || !view || view.isDestroyed) return;
  const tr = view.state.tr;
  view.state.doc.descendants((node, pos) => {
    const attributes = node.attrs?.originalAttributes;
    if (node.type.name === 'img' && saved.has(attributes?.src)) {
      tr.setNodeMarkup(pos, null, { ...node.attrs, originalAttributes: { ...attributes, src: saved.get(attributes.src) } });
    }
  });
  if (tr.docChanged) view.dispatch(tr);
}

export function hasUploadTarget() {
  return Boolean(Config?.User?.IRI || Config?.Session?.isActive);
}

function sanitizeFilename(name) {
  const safe = (name || 'image')
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9._-]/g, '')
    .replace(/^-+|-+$/g, '');
  return safe || 'image';
}

function splitExt(name) {
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return { stem: name, ext: '' };
  return { stem: name.slice(0, dot), ext: name.slice(dot) };
}

const TYPE_TO_EXT = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/svg+xml': '.svg',
  'image/avif': '.avif',
  'image/bmp': '.bmp',
  'image/tiff': '.tiff'
};

function extFromType(type) {
  if (!type) return '';
  return TYPE_TO_EXT[type.toLowerCase()] || '';
}

export function describeBlobAsset(blobURL) {
  const entry = blobAssets.get(blobURL);
  if (entry?.kind !== 'upload') return null;
  const file = entry.file;
  if (!file) return null;
  return { name: file.name || '', type: file.type || '' };
}

export function rewriteBlobImagesToRelative(rootEl, documentURL) {
  restoreResolvedImageSources(rootEl);
  const folder = assetFolderPath(documentURL);
  const used = new Set();
  const mapping = [];
  const imgs = rootEl.querySelectorAll('img[src^="blob:"]');
  for (const img of imgs) {
    const src = img.getAttribute('src');
    const file = blobAssets.get(src)?.file;
    const storedName = img.getAttribute('data-original-filename') || '';
    const storedType = img.getAttribute('data-content-type') || '';
    const baseName = sanitizeFilename(file?.name || storedName || 'image');
    let { stem, ext } = splitExt(baseName);
    if (!ext) ext = extFromType(file?.type || storedType);
    const finalBase = `${stem}${ext}`;
    let candidate = `${folder}media/images/${finalBase}`;
    let n = 1;
    while (used.has(candidate)) {
      n += 1;
      candidate = `${folder}media/images/${stem}-${n}${ext}`;
    }
    used.add(candidate);
    const alt = img.getAttribute('alt') || '';
    const caption = img.getAttribute('title') || '';
    img.setAttribute('src', candidate);
    img.removeAttribute('data-original-filename');
    img.removeAttribute('data-content-type');
    mapping.push({ blobURL: src, relativePath: candidate, file, contentType: file?.type || storedType || '', alt, caption });
  }
  return mapping;
}

// Default in-document target path for an inserted image file, e.g.
// "media/images/diagram.png". This is what goes into the image form's URL field
// and into the <img src> — a relative, collaboratively-resolvable location — not
// a browser-local blob: URL.
export function defaultImageTargetPath(file) {
  const baseName = sanitizeFilename(file?.name || 'image');
  let { stem, ext } = splitExt(baseName);
  if (!ext) ext = extFromType(file?.type);
  return assetFolderURL(Config.DocumentURL) + `media/images/${stem}${ext || ''}`;
}

// A src that is not an absolute URL (nor data:/blob:) — a relative path.
export function isRelativeTargetPath(src) {
  return typeof src === 'string' && src.length > 0 && !/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(src);
}

// True when we should upload the chosen file to `src`: a relative path, or an
// absolute URL under the current document's container. (Not gated on sign-in —
// whether the PUT is allowed is the storage backend's call, same as saving.)
export function isUploadableTarget(src) {
  if (!src) return false;
  if (isRelativeTargetPath(src)) return true;
  const base = getBaseURL(Config.DocumentURL);
  return typeof base === 'string' && src.startsWith(base);
}

export async function describeImage(url, { alt, caption } = {}) {
  const ns = Config.ns;
  const statements = [];
  if (alt) statements.push(`<${ns.dcterms.title.value}> ${turtleString(alt)}`);
  if (caption) statements.push(`<${ns.dcterms.description.value}> ${turtleString(caption)}`);
  if (!statements.length) return;
  const [describedBy] = await getLinkRelationFromHead('describedby', url);
  await Config.Storage.patchWithConneg(new URL(describedBy, url).href, { insert: `<${url}> ${statements.join(' ;\n  ')} .\n` });
}

function describeUploadedImage(url, description) {
  return describeImage(url, description).catch(e => console.log('Could not describe ' + url, e));
}

// PUT an image file to `pathOrURL` (relative paths resolve against the document).
export async function uploadImageFile(pathOrURL, file, options = {}, description = {}) {
  const target = isRelativeTargetPath(pathOrURL)
    ? getBaseURL(Config.DocumentURL) + pathOrURL
    : pathOrURL;
  const inAssetFolder = assetFolderPath(Config.DocumentURL) && target.startsWith(assetFolderURL(Config.DocumentURL));
  const unsaved = Config.Editor?.['new'] || Config.DocumentAction === 'new';
  const offer = error => {
    if (inAssetFolder && !unsaved) offerToSave(Config.DocumentURL, [target], error);
    throw error;
  };
  if (inAssetFolder) {
    await ensureAssetFolder(Config.DocumentURL).catch(offer);
  }
  const buffer = await file.arrayBuffer();
  const contentType = file.type || 'application/octet-stream';
  const response = await Config.Storage.put(target, buffer, contentType, null, options).catch(error => {
    if (isNotAllowed(error)) offer(error);
    throw error;
  });
  await describeUploadedImage(target, description);
  return response;
}

export async function uploadBlobAssets(storageIRI, mapping, options = {}) {
  if (!mapping.length) return [];
  const baseURL = getBaseURL(storageIRI);
  const targets = mapping.map(({ relativePath }) => baseURL + relativePath);
  const blobs = await Promise.all(mapping.map(({ blobURL, file }) => file || fetch(blobURL).then(r => r.blob()).catch(() => null)));
  const available = targets.filter((target, i) => blobs[i]);
  if (!available.length) return mapping.map(() => ({ status: 'rejected', reason: new Error('No longer available') }));
  try {
    await ensureAssetFolder(storageIRI);
  }
  catch (error) {
    offerToSave(storageIRI, available, error);
    return [];
  }
  const tasks = mapping.map(async ({ contentType, alt, caption }, i) => {
    const blob = blobs[i];
    if (!blob) throw new Error('No longer available: ' + mapping[i].blobURL);
    const buffer = await blob.arrayBuffer();
    const resolvedType = blob.type || contentType || 'application/octet-stream';
    const response = await Config.Storage.put(targets[i], buffer, resolvedType, null, options);
    await describeUploadedImage(targets[i], { alt, caption });
    return response;
  });
  const results = await Promise.allSettled(tasks);
  const refused = targets.filter((target, i) => results[i].status === 'rejected' && isNotAllowed(results[i].reason));
  if (refused.length) offerToSave(storageIRI, refused);
  return results;
}

function isNotAllowed(error) {
  const status = error?.status ?? error?.response?.status;
  return status === 401 || status === 403;
}

async function changesTo(files) {
  const statuses = await Promise.all(files.map(resourceStatus));
  if (statuses.some(status => status !== 404 && (status < 200 || status >= 300))) {
    return { create: [], update: [], folder: true };
  }
  return {
    create: files.filter((file, i) => statuses[i] === 404),
    update: files.filter((file, i) => statuses[i] !== 404),
    folder: false
  };
}

export async function offerToSave(documentURL, files, error) {
  if (error && !(error instanceof AssetFolderAccessError) && !isNotAllowed(error)) {
    console.log('Could not save the images and files of the document:', error);
    return;
  }
  const notAllowed = error instanceof AssetFolderAccessError ? error : new AssetFolderAccessError(documentURL, assetFolderURL(documentURL), error);
  notAllowed.changes = notAllowed.missing ? { create: files, update: [], folder: false } : await changesTo(files);
  const { showAssetFolderNotAllowed } = await import('../../ui/assetFolderAccess.js');
  showAssetFolderNotAllowed(notAllowed);
}

function isSignedInStorage(url) {
  if (!Config.Session?.isActive) return false;
  const origin = new URL(url).origin;
  return [...(Config.User?.Storage || []), Config.DocumentURL].some(location => {
    try { return new URL(location).origin === origin; } catch { return false; }
  });
}

function loadsWithoutSignIn(img) {
  if (img.complete) return Promise.resolve(img.naturalWidth > 0);
  return new Promise(resolve => {
    img.addEventListener('load', () => resolve(true), { once: true });
    img.addEventListener('error', () => resolve(false), { once: true });
  });
}

const resolvedImages = new Map();

async function resolveImage(img, original) {
  if (!original || original.startsWith('blob:') || original.startsWith('data:')) return null;
  let absolute;
  try {
    absolute = new URL(original, document.baseURI).href;
  } catch {
    return null;
  }
  const gitforge = Config.Storage?.backend?.('gitforge');
  let fetchImage;
  if (gitforge?.matches(new URL(absolute).host)) {
    fetchImage = () => gitforge.get(absolute);
  }
  else if (isSignedInStorage(absolute) && (resolvedImages.has(absolute) || !(await loadsWithoutSignIn(img)))) {
    fetchImage = () => Config.Storage.get(absolute, { 'Accept': 'image/*' });
  }
  if (!fetchImage) return null;
  if (!resolvedImages.has(absolute)) {
    resolvedImages.set(absolute, fetchImage()
      .then(async response => {
        if (!response.ok) return null;
        const blobURL = URL.createObjectURL(await response.blob());
        registerAuthResolvedBlob(blobURL, original);
        return blobURL;
      })
      .catch(() => null)
      .then(blobURL => {
        if (!blobURL) resolvedImages.delete(absolute);
        return blobURL;
      }));
  }
  return resolvedImages.get(absolute);
}

export async function showResolvedImage(img) {
  const original = img.getAttribute('src');
  const blobURL = await resolveImage(img, original);
  if (blobURL && img.getAttribute('src') === original) img.setAttribute('src', blobURL);
}

export async function resolveAuthenticatedImages(rootEl) {
  await Promise.all(Array.from(rootEl.querySelectorAll('img[src]')).map(showResolvedImage));
}

export function restoreResolvedImageSources(rootEl) {
  rootEl.querySelectorAll('img[src^="blob:"]').forEach(img => {
    const entry = blobAssets.get(img.getAttribute('src'));
    if (entry?.kind === 'auth') img.setAttribute('src', entry.originalSrc);
  });
}
