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

import { ACL, RDF_TYPE, modeIRI, namedNode, quad, toTurtle } from '@dokieli/web-access-control';
import Config from './config.js';
import { getLinkRelationFromHead } from './graph.js';
import { getACLContext } from './wac.js';
import { getBaseURL } from './uri.js';
import { generateUUID } from './util.js';

export class AssetFolderAccessError extends Error {
  constructor(documentURL, folderURL, cause, missing = false) {
    super('Cannot save in ' + folderURL, { cause });
    this.name = 'AssetFolderAccessError';
    this.documentURL = documentURL;
    this.folderURL = folderURL;
    this.missing = missing;
    this.changes = { create: [], update: [], folder: false };
  }
}

export function assetFolderPath(documentURL) {
  let name;
  try {
    name = new URL(documentURL).pathname.split('/').pop();
  }
  catch {
    return '';
  }
  const stem = name.replace(/\.[^.]+$/, '');
  return ((stem && stem !== name) ? stem : (name || 'index') + '_files') + '/';
}

export function assetFolderURL(documentURL) {
  const path = assetFolderPath(documentURL);
  return path ? getBaseURL(new URL(documentURL).href.split(/[?#]/)[0]) + path : getBaseURL(documentURL);
}

function hasFolders(url) {
  return !Config.Storage?.backend?.('gitforge')?.matches(new URL(url).host);
}

export async function resourceStatus(url) {
  try {
    await Config.Storage.head(url);
    return 200;
  }
  catch (error) {
    return error?.status ?? error?.response?.status ?? error?.cause?.response?.status ?? 0;
  }
}

export function folderAccessQuads(authorizations, folderURL, aclURL) {
  const folder = namedNode(folderURL);
  const quads = [];
  authorizations.forEach(authorization => {
    const rule = namedNode(`${aclURL}#${generateUUID()}`);
    quads.push(
      quad(rule, namedNode(RDF_TYPE), namedNode(ACL + 'Authorization')),
      quad(rule, namedNode(ACL + 'accessTo'), folder),
      quad(rule, namedNode(ACL + 'default'), folder)
    );
    authorization.mode.forEach(mode => quads.push(quad(rule, namedNode(ACL + 'mode'), namedNode(modeIRI(mode)))));
    ['agent', 'agentClass', 'agentGroup', 'origin'].forEach(property => {
      authorization[property].forEach(iri => quads.push(quad(rule, namedNode(ACL + property), namedNode(iri))));
    });
    authorization.condition.forEach(condition => {
      const conditionNode = namedNode(`${aclURL}#${generateUUID()}`);
      quads.push(quad(rule, namedNode(ACL + 'condition'), conditionNode));
      Object.entries(condition.properties).forEach(([predicate, objects]) => {
        objects.forEach(value => quads.push(quad(conditionNode, namedNode(predicate), namedNode(value))));
      });
    });
  });
  return quads;
}

async function copyDocumentAccess(documentURL, folderURL) {
  const ctx = await getACLContext(documentURL);
  const [acl] = await getLinkRelationFromHead('acl', folderURL);
  const aclURL = new URL(acl, folderURL).href;
  await Config.Storage.put(aclURL, toTurtle(folderAccessQuads(ctx.authorizations, folderURL, aclURL)), 'text/turtle');
}

const folders = new Map();

export function ensureAssetFolder(documentURL) {
  const folderURL = assetFolderURL(documentURL);
  if (!hasFolders(folderURL)) return Promise.resolve(folderURL);
  if (!folders.has(folderURL)) {
    folders.set(folderURL, createAssetFolder(documentURL, folderURL).catch(error => {
      folders.delete(folderURL);
      throw error;
    }));
  }
  return folders.get(folderURL);
}

async function createAssetFolder(documentURL, folderURL) {
  const status = await resourceStatus(folderURL);
  if (status >= 200 && status < 300) return folderURL;
  if (status !== 404) throw new AssetFolderAccessError(documentURL, folderURL);

  try {
    await Config.Storage.put(folderURL, '', 'text/turtle');
  }
  catch (error) {
    throw new AssetFolderAccessError(documentURL, folderURL, error, true);
  }

  try {
    await copyDocumentAccess(documentURL, folderURL);
  }
  catch (error) {
    await Config.Storage.delete(folderURL).catch(() => {});
    throw new AssetFolderAccessError(documentURL, folderURL, error, true);
  }

  return folderURL;
}

export function isDocumentURL(url) {
  if (url && url === (Config.DocumentURL || '').split('#')[0]) return true;
  let name;
  try {
    name = new URL(url).pathname.split('/').pop();
  }
  catch {
    return false;
  }
  return !!name && (!/\.[^.]+$/.test(name) || /\.(x?html?|md)$/i.test(name));
}

export async function syncAssetFolderAccess(documentURL) {
  if (!isDocumentURL(documentURL)) return;
  const folderURL = assetFolderURL(documentURL);
  if (!hasFolders(folderURL) || (await resourceStatus(folderURL)) === 404) return;
  await copyDocumentAccess(documentURL, folderURL)
    .catch(error => console.log('Could not give ' + folderURL + ' the access of ' + documentURL, error));
}
