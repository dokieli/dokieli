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

export function initializePanelResize(panel, { widthProperty, resizingClass, side = 'right', minWidth = 240, maxWidth } = {}) {
  const resizer = panel.querySelector('.resizer');
  if (!resizer) return;

  const root = document.documentElement;

  resizer.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const max = maxWidth || window.innerWidth * 0.9;
    const left = panel.getBoundingClientRect().left;

    root.classList.add(resizingClass);
    resizer.classList.add('active');
    resizer.setPointerCapture(e.pointerId);

    const onMove = (ev) => {
      const width = side === 'left' ? ev.clientX - left : window.innerWidth - ev.clientX;
      root.style.setProperty(widthProperty, Math.min(max, Math.max(minWidth, width)) + 'px');
    };

    const onUp = () => {
      root.classList.remove(resizingClass);
      resizer.classList.remove('active');
      resizer.removeEventListener('pointermove', onMove);
      resizer.removeEventListener('pointerup', onUp);
    };

    resizer.addEventListener('pointermove', onMove);
    resizer.addEventListener('pointerup', onUp);
  });

  resizer.addEventListener('dblclick', () => {
    root.style.removeProperty(widthProperty);
  });
}
