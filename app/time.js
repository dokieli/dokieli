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

import Config from '../src/config.js';
import { htmlEncode } from '../src/utils/sanitization.js';

// e.g., "12 minutes ago", with the full date and time as its title
export function getTimeHTML(datetime) {
  return datetime ? `<time datetime="${htmlEncode(datetime)}" title="${htmlEncode(formatDateTime(datetime))}">${htmlEncode(formatRelativeTime(datetime))}</time>` : '';
}

export function formatRelativeTime(datetime) {
  const seconds = (new Date(datetime) - Date.now()) / 1000;
  const units = [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]];
  try {
    const rtf = new Intl.RelativeTimeFormat(Config.User.UI?.Language || undefined, { numeric: 'auto' });
    const [unit, size] = units.find(([, size]) => Math.abs(seconds) >= size) || ['second', 1];
    return rtf.format(Math.round(seconds / size), unit);
  }
  catch {
    return formatDateTime(datetime);
  }
}

export function formatDateTime(datetime) {
  try {
    return new Intl.DateTimeFormat(Config.User.UI?.Language || undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(datetime));
  }
  catch {
    return datetime;
  }
}
