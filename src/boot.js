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

// Startup shared by the document menu and the workspace
import Config from './config.js';
import { getDeviceStorageItem } from './storage.js';
import { sanitizeObject } from './utils/sanitization.js';
import { generateDataURI } from './uri.js';
import { Icon } from './ui/icons.js';
import { SolidStorage, GitForgeStorage, HttpStorage, initStorage } from './storage/backend.js';

const GIT_FORGE_HOSTS_KEY = 'DO.Config.GitForge.hosts';
const HTTP_ORIGINS_KEY = 'DO.Config.Http.origins';

export async function initStorageBackend() {
  if (Config.Storage) return;

  const solid = new SolidStorage();
  const gitforge = new GitForgeStorage();
  const http = new HttpStorage();

  gitforge.addHost('github.com', {
    apiBase: 'https://api.github.com',
    rawHost: 'raw.githubusercontent.com',
    provider: 'github',
  });

  const persistedForge = await getDeviceStorageItem(GIT_FORGE_HOSTS_KEY);
  if (persistedForge && typeof persistedForge === 'object') {
    for (const [host, cfg] of Object.entries(persistedForge)) {
      gitforge.addHost(host, cfg);
    }
  }

  const persistedHttp = await getDeviceStorageItem(HTTP_ORIGINS_KEY);
  if (persistedHttp && typeof persistedHttp === 'object') {
    for (const [origin, cfg] of Object.entries(persistedHttp)) {
      http.addOrigin(origin, cfg);
    }
  }

  const router = initStorage({
    default: solid,
    backends: { solid, gitforge, http },
  });

  Object.defineProperty(Config, 'Storage', {
    value: router,
    writable: false,
    configurable: false,
    enumerable: true,
  });
}

export function initServiceWorker() {
  if ('serviceWorker' in navigator && !Config.WebExtensionEnabled) {
    fetch('/service-worker.js', { method: 'HEAD' })
      .then(res => {
        if (!res.ok) return;
        return navigator.serviceWorker.register('/service-worker.js', { scope: '/' });
      })
      .then(registration => {
        if (registration) console.log('Service Worker registered');
      })
      .catch(() => {
        // SW not available on this domain, silently skip
      });
  }
}

// Same posture as initServiceWorker: probe the host, silently skip if absent
export function initWebManifest() {
  if (Config.WebExtensionEnabled) return;
  if (document.querySelector('link[rel="manifest"]')) return;

  fetch('/app.webmanifest', { method: 'HEAD' })
    .then(res => {
      if (!res.ok) return;
      const link = document.createElement('link');
      link.rel = 'manifest';
      link.href = '/app.webmanifest';
      link.crossOrigin = 'use-credentials';
      link.className = 'do';
      document.head.appendChild(link);
    })
    .catch(() => {});
}

export function initInstallPrompt() {
  if (Config.WebExtensionEnabled) return;

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    Config.InstallPrompt = e;
  });

  window.addEventListener('appinstalled', () => {
    Config.InstallPrompt = null;
    document.getElementById('install-app')?.remove();
  });
}

export function initUser() {
  getDeviceStorageItem('DO.Config.User').then(user => {
    if (user && 'object' in user) {
      // user.object.describes.Role = (Config.User.IRI && user.object.describes.Role) ? user.object.describes.Role : 'social';

      // Restore user info only, do not fetch profile or TypeIndex here. Auth (restoreSession) runs in parallel and may not have completed yet, so any authenticated fetch here gets a 401. The dokieli:auth-ready event fires after initAuth completes and triggers setUserInfo + afterSetUserInfo with a live session.
      Config.User = { Keys: { Encryption: { Enabled: false, KeyId: null }, Signing: { Enabled: false, KeyId: null }, DataIntegrity: { Enabled: false, KeyId: null } }, ...sanitizeObject(user.object.describes) };
    }
  })
}

export function initIcons() {
  Config['IconBase64'] = Config['IconBase64'] || {};
  Config.IconBase64['.fas.fa-user-secret'] = generateDataURI('image/svg+xml', 'base64', Icon['.fas.fa-user-secret']);
  Config.IconBase64['.fas.fa-globe'] = generateDataURI('image/svg+xml', 'base64', Icon['.fas.fa-globe']);
  Config.IconBase64['.fas.fa-people-group'] = generateDataURI('image/svg+xml', 'base64', Icon['.fas.fa-people-group']);
}

