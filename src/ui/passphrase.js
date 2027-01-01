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

import { Icon } from './icons.js';
import { i18n } from '../i18n.js';
import { domSanitize } from '../utils/sanitization.js';

// The toggle must directly follow its input; the passphrase match styling relies on that adjacency
export function getPassphraseToggleHTML() {
  const label = i18n.t('encryption.show-passphrase.title');
  const icon = Icon['.fas.fa-eye'].replace('<svg ', '<svg aria-hidden="true" ');
  return `<button type="button" class="toggle-passphrase" data-i18n="encryption.show-passphrase" aria-pressed="false" aria-label="${label}" title="${label}">${icon}</button>`;
}

export function initPassphraseToggles(container) {
  container.querySelectorAll('button.toggle-passphrase').forEach(button => {
    button.addEventListener('click', () => {
      const input = button.previousElementSibling;
      if (input?.nodeName !== 'INPUT') return;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      button.setAttribute('aria-pressed', String(show));
      const baseKey = show ? 'encryption.hide-passphrase' : 'encryption.show-passphrase';
      button.setAttribute('data-i18n', baseKey);
      const label = i18n.t(`${baseKey}.title`);
      button.setAttribute('aria-label', label);
      button.setAttribute('title', label);
      const icon = Icon[show ? '.fas.fa-eye-slash' : '.fas.fa-eye'].replace('<svg ', '<svg aria-hidden="true" ');
      button.setHTMLUnsafe(domSanitize(icon));
      input.focus();
    });
  });
}
