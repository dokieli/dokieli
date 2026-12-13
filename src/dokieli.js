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

// The document menu: embedded in documents, and the base of the extension
import DO, { startDokieli } from './do.js';
import Config from './config.js';
import { init } from './init.js';
import { showUserIdentityInput } from './auth.js';
import { getDocumentContentNode } from './utils/html.js';
import { showDocumentMenu, handleDocumentDoClick } from './dialog.js';
import { updateUILanguage } from './actions.js';
import { getButtonStates } from './ui/buttons.js';
import { saveUserNameWithMessage } from './profile.js';

Object.assign(DO.U, {
  // WebExtension aliases
  getContentNode: function(node) {
    return getDocumentContentNode(document);
  },

  showDocumentMenu: function() {
    return showDocumentMenu();
  },

  showUserIdentityInput: function() {
    return showUserIdentityInput();
  },

  updateUILanguage: function(lang) {
    return updateUILanguage(lang);
  },

  getButtonStates: function() {
    return getButtonStates();
  },

  saveUserName: async function(name) {
    if (!Config.AuthReady) {
      await new Promise(resolve => document.addEventListener('dokieli:auth-ready', resolve, { once: true }));
    }
    return (await saveUserNameWithMessage(name)) ? Config.User.Name : null;
  },

  menuClick: function(className) {
    if (!className) return;

    if (className === 'editor-enable') return Config.Editor.toggleEditor('author');
    if (className === 'editor-disable') return Config.Editor.toggleEditor('social');

    const wrapper = document.createElement('div');
    wrapper.style.display = 'none';
    const b = document.createElement('button');
    b.className = className;
    b.type = 'button';
    wrapper.appendChild(b);
    wrapper.addEventListener('click', e => {
      e.stopPropagation();
      handleDocumentDoClick(e);
    });
    document.body.appendChild(wrapper);
    b.click();
    wrapper.remove();
  }
});

startDokieli(() => init());

export default DO
