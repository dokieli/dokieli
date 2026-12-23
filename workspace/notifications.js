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

// The bell in the header: notifications that need follow-up, e.g., access requests and their answers
import Config from '../src/config.js';
import { i18n } from '../src/i18n.js';
import { loadMessageLog, clearMessageLog, getDeviceStorageItem, setDeviceStorageItem } from '../src/storage.js';
import { removeChildren } from '../src/utils/html.js';
import { htmlEncode, sanitizeInsertAdjacentHTML } from '../src/utils/sanitization.js';
import { Icon } from '../src/ui/icons.js';
import { getTimeHTML } from './time.js';

const SeenKey = 'DO.MessageLogSeen';
const ShownLimit = 20;
// The kind of message is shown by its icon, which is named for assistive technology
const TypeIcons = {
  info: '.fas.fa-circle-info',
  success: '.fas.fa-check',
  warning: '.fas.fa-triangle-exclamation',
  error: '.fas.fa-circle-exclamation'
};
let seen = '';

export async function initNotifications() {
  const node = document.getElementById('workspace-notifications');
  if (!node) return;
  const button = node.querySelector(':scope > button');
  const panel = node.querySelector(':scope > div');

  seen = (await getDeviceStorageItem(SeenKey).catch(() => '')) || '';
  updateCount();

  button.addEventListener('click', () => (panel.hidden ? open() : close()));
  panel.querySelector('button.clear').addEventListener('click', async () => {
    await clearMessageLog();
    render();
    updateCount();
  });

  // Outside clicks and Escape close it
  document.addEventListener('click', e => {
    if (!panel.hidden && !node.contains(e.target)) close();
  });
  node.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !panel.hidden) {
      close();
      button.focus();
    }
  });

  // New messages from this page, and from documents in other tabs when coming back to this one
  document.addEventListener('dokieli:message', () => (panel.hidden ? updateCount() : render()));
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible') return;
    await reloadLog();
    updateCount();
  });

  async function open() {
    await reloadLog();
    render();
    panel.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    markSeen();
  }

  function close() {
    panel.hidden = true;
    button.setAttribute('aria-expanded', 'false');
  }
}

async function reloadLog() {
  Config.MessageLog.length = 0;
  await loadMessageLog();
}

function notifications() {
  return Config.MessageLog.filter(m => m.notification);
}

function render() {
  const panel = document.querySelector('#workspace-notifications > div');
  const list = panel.querySelector('ul');
  const empty = panel.querySelector('p');
  removeChildren(list);

  const messages = notifications().slice(0, ShownLimit);
  empty.hidden = messages.length > 0;
  panel.querySelector('button.clear').disabled = !messages.length;

  const items = messages.map(m => {
    const type = ['error', 'info', 'success', 'warning'].includes(m.type) ? m.type : 'info';
    const unread = (m.dateTime || '') > seen ? ' unread' : '';
    const name = htmlEncode(i18n.t(`workspace.notifications.${type}.aria-label`));
    const icon = `<span aria-label="${name}" class="message-type" role="img" title="${name}">${Icon[TypeIcons[type]].replace('<svg ', '<svg aria-hidden="true" ')}</span>`;
    return `<li class="${type}-message${unread}">${icon}<p>${m.content}</p>${getTimeHTML(m.dateTime)}</li>`;
  });
  sanitizeInsertAdjacentHTML(list, 'beforeend', items.join(''));
}

function updateCount() {
  const count = notifications().filter(m => (m.dateTime || '') > seen).length;
  const badge = document.querySelector('#workspace-notifications > button > span');
  badge.hidden = !count;
  badge.textContent = count > 99 ? '99+' : String(count);
}

function markSeen() {
  seen = notifications()[0]?.dateTime || seen;
  setDeviceStorageItem(SeenKey, seen).catch(() => {});
  updateCount();
}
