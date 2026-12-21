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

import { describe, it, expect } from 'vitest';
import { showAsTabs } from '../../src/doc.js';

describe('showAsTabs', () => {
  it('leaves .tabs elements without a nav li and figure structure alone', () => {
    document.body.innerHTML = `
      <div class="tabs" id="generic-tabs">
        <nav><a href="#panel">Panel</a></nav>
        <section id="panel">Custom UI</section>
      </div>
      <div class="tabs" id="list-tabs">
        <nav><ul><li><a href="#details">Details</a></li></ul></nav>
        <section id="details">No figure here</section>
      </div>`;

    expect(() => showAsTabs()).not.toThrow();
    expect(document.querySelector('#generic-tabs li.selected')).toBeNull();
    expect(document.querySelector('#list-tabs li.selected')).toBeNull();
  });

  it('initializes and switches a nav li + figure tab group', () => {
    document.body.innerHTML = `
      <div class="tabs" id="dokieli-tabs">
        <nav>
          <ul>
            <li><a href="#one">One</a></li>
            <li><a href="#two">Two</a></li>
          </ul>
        </nav>
        <figure id="one">First</figure>
        <figure id="two">Second</figure>
      </div>`;

    showAsTabs();

    expect(document.querySelector('#dokieli-tabs nav li.selected a').getAttribute('href')).toBe('#one');
    expect(document.querySelector('#dokieli-tabs figure.selected').id).toBe('one');

    document.querySelector('#dokieli-tabs nav a[href="#two"]')
      .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

    expect(document.querySelector('#dokieli-tabs nav li.selected a').getAttribute('href')).toBe('#two');
    expect(document.querySelector('#dokieli-tabs figure.selected').id).toBe('two');
  });
});
