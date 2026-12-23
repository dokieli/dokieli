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

import rdf from 'rdf-ext';
import Config from '../config.js';
import { i18n } from '../i18n.js';
import { stripFragmentFromString } from '../uri.js';

const SHOWN_KEY = 'dokieli:shown-access-answers';
const RECENT = 7 * 24 * 60 * 60 * 1000;

let watching = null;
let shown = null;

function shownAnswers() {
  if (!shown) {
    try {
      shown = new Set(JSON.parse(localStorage.getItem(SHOWN_KEY) || '[]'));
    }
    catch {
      shown = new Set();
    }
  }
  return shown;
}

function markShown(item) {
  const answers = shownAnswers();
  answers.add(item);
  try {
    localStorage.setItem(SHOWN_KEY, JSON.stringify([...answers].slice(-200)));
  }
  catch {}
}

export function watchAccessAnswers() {
  if (!Config.User.IRI || !Config.User.Inbox?.[0]) return Promise.resolve();
  if (!watching) {
    watching = (async () => {
      const { onUserInboxItem, watchUserInbox } = await import('../userInbox.js');
      onUserInboxItem(item => showAnswer(item));
      await watchUserInbox();
      await showRecentAnswers(Config.User.Inbox[0]);
    })().catch(error => {
      watching = null;
      console.log('Could not look for answers to access requests:', error);
    });
  }
  return watching;
}

async function showRecentAnswers(inbox) {
  const { getResourceGraph } = await import('../graph.js');
  const { graph } = await getResourceGraph(inbox, { 'Accept': 'text/turtle', 'Cache-Control': 'no-cache' }, { noCache: true });
  const since = Date.now() - RECENT;
  const items = graph.node(rdf.namedNode(inbox)).out(Config.ns.ldp.contains).values.filter(item => {
    const modified = Date.parse(graph.node(rdf.namedNode(item)).out(Config.ns.dcterms.modified).values[0]);
    return modified >= since && !shownAnswers().has(item);
  });
  for (const item of items) {
    await showAnswer(item);
  }
}

export async function readAnswer(url) {
  const { getResourceGraph } = await import('../graph.js');
  const ns = Config.ns;
  const { graph: { dataset } } = await getResourceGraph(url);
  for (const type of ['Accept', 'Reject']) {
    for (const { subject } of dataset.match(null, ns.rdf.type, ns.as[type])) {
      const target = [...dataset.match(subject, ns.as.target, null)][0]?.object.value;
      const object = [...dataset.match(subject, ns.as.object, null)][0]?.object.value;
      const date = [...dataset.match(subject, ns.as.updated, null), ...dataset.match(subject, ns.as.published, null)][0]?.object.value;
      if (target && object) return { accepted: type === 'Accept', target, date };
    }
  }
  return null;
}

function escapeHTML(text) {
  return String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

const answered = new Set();

async function showAnswer(item) {
  if (shownAnswers().has(item)) return;
  let answer;
  try {
    answer = await readAnswer(item);
  }
  catch {
    return;
  }
  if (shownAnswers().has(item)) return;
  markShown(item);
  if (!answer) return;

  // The listing's date is when the server last wrote the item, which can be long after the answer
  if (Date.parse(answer.date) < Date.now() - RECENT) return;
  const answerTo = `${answer.accepted} ${answer.target}`;
  if (answered.has(answerTo)) return;
  answered.add(answerTo);

  const target = escapeHTML(answer.target);
  const { addMessageToLog, removeActionMessage, showActionMessage } = await import('../doc.js');
  if (answer.accepted) {
    const { takeAssetFolderMessage } = await import('./assetFolderAccess.js');
    removeActionMessage(takeAssetFolderMessage(answer.target));
    if (stripFragmentFromString(Config.DocumentURL || '') === answer.target) {
      const { mayEditNow } = await import('../collab.js');
      await mayEditNow(answer.target).catch(() => {});
      const { takeEditNotAllowedMessage } = await import('./editAccess.js');
      removeActionMessage(takeEditNotAllowedMessage());
    }
  }

  const key = answer.accepted ? 'access-request.reply.allowed' : 'access-request.reply.declined';
  const type = answer.accepted ? 'success' : 'info';
  addMessageToLog({ content: i18n.t(`${key}.textContent`, { document: answer.target }), type }, Config.MessageLog, { notification: true });
  const text = i18n.t(`${key}.textContent`, { document: `<a href="${target}" rel="noopener" target="_blank">${target}</a>`, interpolation: { escapeValue: false } });
  showActionMessage(document.body, { content: `<span>${text}</span>`, type, timer: null });
}
