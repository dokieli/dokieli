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

import { describe, it, expect, afterEach } from 'vitest';
import Config from '../../../src/config.js';
import { composeFileName, targetServesByExtension } from '../../../src/ui/storageBrowser.js';

describe('storage browser filename', () => {
  const storage = Config.Storage;

  afterEach(() => {
    Config.Storage = storage;
  });

  const withBackend = (name) => { Config.Storage = { for: () => (name ? { name } : null) }; };

  describe('targetServesByExtension', () => {
    it('is true only for a forge target, which serves files by extension', () => {
      withBackend('gitforge');
      expect(targetServesByExtension('https://forge.example/me/repo/test')).toBe(true);
    });

    it('is false for an HTTP write target, e.g. an authenticated Solid pod the router dispatches through the http backend', () => {
      withBackend('http');
      expect(targetServesByExtension('https://pod.example/test')).toBe(false);
    });

    it('is false for a content-negotiating (Solid) target', () => {
      withBackend('solid');
      expect(targetServesByExtension('https://pod.example/test')).toBe(false);
    });

    it('is false when storage is unavailable or the backend is unknown', () => {
      Config.Storage = undefined;
      expect(targetServesByExtension('https://pod.example/test')).toBe(false);
      withBackend(null);
      expect(targetServesByExtension('https://pod.example/test')).toBe(false);
    });
  });

  describe('composeFileName', () => {
    it('appends the format extension when the target serves by extension', () => {
      expect(composeFileName('test', 'html', { forceExtension: true })).toBe('test.html');
      expect(composeFileName('test', 'md', { forceExtension: true })).toBe('test.md');
    });

    it('re-derives the extension from the format, replacing a typed one', () => {
      expect(composeFileName('test.html', 'md', { forceExtension: true })).toBe('test.md');
      expect(composeFileName('notes.markdown', 'html', { forceExtension: true })).toBe('notes.html');
    });

    it('keeps the name exactly as typed for a content-negotiating target', () => {
      expect(composeFileName('test', 'html', { forceExtension: false })).toBe('test');
      expect(composeFileName('test.html', 'md', { forceExtension: false })).toBe('test.html');
    });

    it('defaults to keeping the name as typed when no option is given', () => {
      expect(composeFileName('test', 'html')).toBe('test');
    });

    it('trims and dash-joins whitespace', () => {
      expect(composeFileName('  my file  ', 'html', { forceExtension: false })).toBe('my-file');
      expect(composeFileName('my file', 'html', { forceExtension: true })).toBe('my-file.html');
    });

    it('returns an empty string for an empty or missing name', () => {
      expect(composeFileName('', 'html', { forceExtension: true })).toBe('');
      expect(composeFileName('   ', 'html', { forceExtension: false })).toBe('');
      expect(composeFileName(undefined, 'html')).toBe('');
    });
  });
});
